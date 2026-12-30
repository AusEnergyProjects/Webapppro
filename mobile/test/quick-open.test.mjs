import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const compile = name => ts.transpileModule(
  readFileSync(new URL('../src/lib/' + name + '.ts', import.meta.url), 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } },
).outputText;
const sync = compile('sync');
function load(code, modules) {
  const api = {};
  new Function('exports', 'require', code)(api, name => {
    assert.ok(Object.hasOwn(modules, name), name);
    return modules[name];
  });
  return api;
}
const flush = () => new Promise(resolve => setImmediate(resolve));
class ApiError extends Error {
  constructor(message, status, code) { super(message); this.status = status; this.code = code; }
}
const failure = code => new ApiError(code, 403, code);
const empty = { actions: 0, uploads: 0, conflicts: 0 };
const page = { changes: [{ entityId: 'removed', operation: 'delete' }], hasMore: false,
  bootstrap: false, serverTime: 'now', safetyChecks: [{ job: 'safety' }], nextCursor: 'v1:21' };

function fixture({ cursor = 'v1:20', mode = 'trade_team', pending = empty, openingRows,
  register = async () => {}, download = async () => page } = {}) {
  const events = [], writes = [], requests = [], retirement = [];
  const api = load(sync, {
    'react-native': { DeviceEventEmitter: { emit: (name, event) => { retirement.push([name, event.ownerKey]); } } },
    '@/lib/shift-location': { stopShiftOutside: async () => retirement.push('location') },
    '@/lib/auth': { firebaseAuth: { currentUser: { uid: 'user' } }, firebaseSignOut: async () => events.push('signed-out') },
    '@/lib/field-session': { getFieldPrincipal: async () => null, clearFieldSession: async () => {} },
    '@/lib/business-session': { getBusinessSession: async () => ({ principal: { localOwnerKey: 'owner' } }), clearBusinessSession: async () => {} },
    '@/lib/config': { APP_VERSION: '1.3.8', MOBILE_PLATFORM: 'android' },
    '@/lib/api': { ApiError, apiRequest: async (path, init, user, options) => {
      if (path.startsWith('/api/field/access')) {
        requests.push({ path, cache: init.cache });
        return { mode, openingJobs: openingRows };
      }
      if (path.endsWith('/devices')) {
        events.push('register');
        assert.equal(options.expectedBusinessKey, 'owner');
        writes.push(JSON.parse(init.body));
        return register();
      }
      assert.match(path, /\/sync\?/);
      events.push('get');
      requests.push({ query: new URLSearchParams(path.split('?')[1]), owner: options.expectedBusinessKey });
      return download(requests.length);
    } },
    '@/lib/database': {
      purgeLocalData: async owner => retirement.push(['cache', owner]),
      prepareLocalDataOwner: async () => {}, purgeExpiredAddresses: async () => {},
      getSetting: async key => key === 'sync_cursor_' + mode ? cursor : '',
      setSetting: async key => { if (key === 'sync_cursor_' + mode) events.push('cursor'); },
      queueCounts: async () => pending, queuedActions: async () => { events.push('actions'); return []; },
      applyChanges: async () => events.push('apply'),
    },
    '@/lib/device': { getDeviceId: async () => 'phone', forgetPushToken: async () => {},
      revokeDeviceNotifications: async () => retirement.push('notifications') },
    '@/lib/device-registration': { persistDeviceRegistration: async post => post({ deviceId: 'phone', pushToken: 'sample' }) },
    '@/lib/uploads': { processUploadQueue: async () => events.push('upload') },
    '@/lib/rental-save-queue': { purgeDeletedRentalJob: async () => events.push('purge'), processRentalSaveQueue: async () => events.push('rental') },
    '@/lib/activity-form-completion': { processActivityFormCompletionQueue: async () => events.push('forms') },
  });
  return { events, writes, requests, retirement, verify: api.verifyFieldAccess, run: () => api.runSync([mode]), revoke: api.revokedSignOut };
}

test('the opening schedule requests only the new read-only view and keeps minimal fields in memory', async () => {
  const card = { id: 'job', title: 'Pump service', workNumber: 'TL-1', scheduledStart: '2026-12-28',
    appointmentStartsAt: '', lifecycleStatus: 'scheduled', stage: 'scheduled' };
  const f = fixture({ openingRows: [{ ...card, customerPhone: 'private', serviceAddress: 'private' },
    { ...card, id: 'cancelled', lifecycleStatus: 'cancelled' }] });
  assert.equal((await f.verify('owner')).openingJobs, undefined);
  assert.deepEqual((await f.verify('owner', undefined, true)).openingJobs, [card]);
  assert.deepEqual(f.requests, [{ path: '/api/field/access', cache: 'no-store' },
    { path: '/api/field/access?openingJobs=1', cache: 'no-store' }]);
  assert.deepEqual(f.events, []);
  assert.deepEqual(f.writes, []);
  for (const openingRows of [null, {}, [{ id: 'a' }], [card, card], [null], Array(501).fill(card),
    [{ ...card, id: 'x'.repeat(181) }], [{ ...card, title: 'x'.repeat(161) }]]) {
    assert.equal((await fixture({ openingRows }).verify('owner', undefined, true)).openingJobs, undefined);
  }
  assert.equal((await fixture({ mode: 'creditex_manual', openingRows: [card] })
    .verify('owner', undefined, true)).openingJobs, undefined);
});

test('a clean returning device overlaps registration and download, then applies removals before moving the cursor', async () => {
  const registration = Promise.withResolvers();
  const h = fixture({ register: () => registration.promise });
  const refreshing = h.run();
  await flush();
  assert.deepEqual(h.events, ['register', 'get']);
  assert.deepEqual(h.writes, [{ deviceId: 'phone', pushToken: 'sample', registrationOnly: true }]);
  assert.equal(h.requests[0].owner, 'owner');
  assert.equal(h.requests[0].query.get('cursor'), 'v1:20');
  assert.equal(h.requests[0].query.get('includeSafetyPreview'), '1');
  registration.resolve();
  const result = await refreshing;
  assert.deepEqual(h.events, ['register', 'get', 'purge', 'apply', 'cursor']);
  assert.deepEqual(result.safetyPreview, { ownerKey: 'owner', records: page.safetyChecks });
});

test('first installation and queued changes preserve ordered registration, file uploads and action submission', async () => {
  for (const input of [{ cursor: '' }, ...Object.keys(empty).map(key => ({ pending: { ...empty, [key]: 1 } }))]) {
    const registration = Promise.withResolvers();
    const h = fixture({ ...input, register: () => registration.promise });
    const syncing = h.run();
    await flush();
    assert.deepEqual(h.events, ['register']);
    registration.resolve();
    await syncing;
    assert.deepEqual(h.events, ['register', 'forms', 'rental', 'upload', 'actions', 'get', 'purge', 'apply', 'cursor']);
  }
});

test('Creditex keeps its own ordered device contract and never requests trade registration options', async () => {
  const h = fixture({ mode: 'creditex_manual' });
  await h.run();
  assert.deepEqual(h.writes, [{ deviceId: 'phone', pushToken: 'sample' }]);
  assert.deepEqual(h.events, ['register', 'upload', 'actions', 'get', 'apply', 'cursor']);
});

test('neither an offline registration nor access denial can apply a concurrent page or advance the cursor', async () => {
  for (const side of ['register', 'download']) {
    const h = fixture({ [side]: async () => { throw failure('BUSINESS_CHANGED'); } });
    await assert.rejects(h.run(), { code: 'BUSINESS_CHANGED' });
    assert.deepEqual(h.events, ['register', 'get']);
  }
});

test('revocation on either channel retires authentication without applying local changes or retrying', async () => {
  for (const side of ['register', 'download']) {
    const h = fixture({ [side]: async () => { throw failure('DEVICE_REVOKED'); } });
    await assert.rejects(h.run(), { code: 'DEVICE_REVOKED' });
    assert.deepEqual(h.events, ['register', 'get', 'signed-out']);
    assert.deepEqual(h.retirement, ['location', 'notifications', ['cache', 'owner'], ['tlink:device-revoked', 'owner']]);
  }
});

test('remote sign-out is limited to the current owner and requires an explicit device refusal', async () => {
  const stale = fixture();
  await stale.revoke('another-business');
  assert.deepEqual(stale.events, []);
  assert.deepEqual(stale.retirement, []);
  for (const error of [new ApiError('offline', 503, 'DEVICE_REVOKED'), failure('JOB_NOT_ASSIGNED'), failure('MFA_REQUIRED')]) {
    const h = fixture({ download: async () => { throw error; } });
    await assert.rejects(h.run(), error);
    assert.deepEqual(h.retirement, []);
  }
});

test('registration can resolve one missing device response, never a repeated refusal', async () => {
  for (const recover of [true, false]) {
    const h = fixture({ download: async n => {
      if (recover && n === 2) return page;
      throw failure('DEVICE_NOT_REGISTERED');
    } });
    if (recover) await h.run();
    else await assert.rejects(h.run(), { code: 'DEVICE_NOT_REGISTERED' });
    assert.deepEqual(h.events, ['register', 'get', 'get', ...(recover ? ['purge', 'apply', 'cursor'] : [])]);
  }
});

test('only the first page refreshes the device, later pages keep the business binding', async () => {
  const h = fixture({ download: async n => ({ ...page, changes: [], hasMore: n === 1, nextCursor: 'v1:' + (20 + n) }) });
  await h.run();
  assert.deepEqual(h.events, ['register', 'get', 'apply', 'cursor', 'get', 'apply', 'cursor']);
  assert.equal(h.requests[1].owner, 'owner');
  assert.equal(h.requests[1].query.get('cursor'), 'v1:21');
  assert.equal(h.requests[1].query.has('includeSafetyPreview'), false);
});

test('concurrent startup headers share one device ID, but storage is checked again after unlock', async () => {
  let stored, reads = 0, created = 0, locked = true;
  const device = load(compile('device'), {
    'expo-application': {}, 'expo-device': {}, 'expo-notifications': {}, 'react-native': {},
    '@/lib/config': {}, '@/lib/native-system-calls': {}, 'expo-crypto': { randomUUID: () => ++created },
    'expo-secure-store': {
      getItemAsync: async () => { reads++; if (locked) throw new Error('Locked'); return stored; },
      setItemAsync: async (_, value) => { stored = value; },
    },
  });
  await assert.rejects(Promise.all([device.getDeviceId(), device.getDeviceId()]), /Locked/);
  locked = false;
  assert.deepEqual(await Promise.all([device.getDeviceId(), device.getDeviceId()]), ['aea-1', 'aea-1']);
  assert.equal(await device.getDeviceId(), 'aea-1');
  assert.equal(reads, 3);
  assert.equal(created, 1);
});
