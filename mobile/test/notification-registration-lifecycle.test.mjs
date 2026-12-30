import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const source = ts.createSourceFile('app-provider.tsx', readFileSync(new URL('../src/providers/app-provider.tsx', import.meta.url), 'utf8'),
  ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const callbacks = new Map(); const effects = [];
function visit(node) {
  if (ts.isVariableDeclaration(node) && node.initializer && ts.isCallExpression(node.initializer)
    && node.initializer.expression.getText(source) === 'useCallback') callbacks.set(node.name.getText(source), node.initializer.arguments[0].getText(source));
  if (ts.isCallExpression(node) && node.expression.getText(source) === 'useEffect') effects.push(node.arguments[0].getText(source));
  ts.forEachChild(node, visit);
}
visit(source);
const compile = code => ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const settle = () => new Promise(resolve => setImmediate(resolve));
const principal = { localOwnerKey: 'firebase:alex:business-a:member-a', authMode: 'firebase', ownerId: 'business-a', memberId: 'member-a' };
const identity = { uid: 'alex', email: 'alex@example.test' };
const business = { ownerUid: 'business-a', memberId: 'member-a', businessName: 'Synthetic business', role: 'member' };
const syncLibrary = {};
new Function('require', 'exports', compile(readFileSync(new URL('../src/lib/sync.ts', import.meta.url), 'utf8')))(
  name => name === '@/lib/api' ? { ApiError: class extends Error {} } : {}, syncLibrary);
const businessSession = {};
new Function('require', 'exports', compile(readFileSync(new URL('../src/lib/business-session.ts', import.meta.url), 'utf8')))(
  () => ({}), businessSession);

function harness(overrides = {}) {
  const state = { events: [], requests: [], registrations: [], invalidations: 0, nativeEnabled: true, serverToken: '', modes: ['trade_team'], sync: {}, tokenListener: null };
  const refs = { lastNetwork: { current: null }, switching: { current: false }, authGeneration: { current: 1 }, notificationRegistrations: { current: new Set() }, localWrites: { current: 0 } };
  const dependencies = {
    ...refs, signedIn: true, access: { status: 'approved' }, user: principal,
    APP_VERSION: '1.0.2', MOBILE_PLATFORM: 'ios', firebaseAuth: { currentUser: identity },
    checkingAccess: { status: 'checking' }, approvedAccess: { status: 'approved' }, signedOutAccess: { status: 'signed_out' }, emptySync: {},
    ApiError: class extends Error {}, readFieldAccess: syncLibrary.readFieldAccess,
    isDeviceRevocation: syncLibrary.isDeviceRevocation, matchesFieldAccess: syncLibrary.matchesFieldAccess,
    accessStateForServerError: (_status, code) => ({ status: 'denied', code }),
    DeviceEventEmitter: { emit: event => { assert.equal(event, 'tlink:call-identity-invalidated'); state.invalidations++; } },
    networkVerificationRequired: { status: 'network_verification_required' },
    deviceRegistration: async options => { state.registrations.push(options); return { pushToken: 'message-token', voipPushToken: 'call-token', nativeCallCapable: true }; },
    resolveFieldAccessModes: async () => state.modes,
    isSyncInProgress: () => false,
    apiRequest: async (path, init = {}, _user, options) => {
      const body = init.body ? JSON.parse(init.body) : {};
      state.requests.push({ path, body, options, method: init.method });
      if (path.endsWith('/devices')) { state.serverToken = body.pushToken || ''; state.events.push(body.pushToken ? 'registered' : 'cleared'); }
      return { ok: true };
    },
    disableNativeCalls: async () => { state.events.push('native-disabled'); state.nativeEnabled = false; },
    stopShiftOutside: async () => {},
    handleAccessError: async () => false,
    unregisterBackgroundSync: async () => {}, registerBackgroundSync: async () => {}, waitForActiveSync: async () => {},
    getFieldSessionToken: async () => '', getFieldPrincipal: async () => null,
    getDeviceId: async () => 'synthetic-device', getDeviceName: () => 'Synthetic phone',
    forgetPushToken: async () => {}, purgeLocalData: async () => {}, clearFieldSession: async () => {},
    clearBusinessSession: async () => { state.events.push('session-cleared'); }, firebaseSignOut: async () => { state.events.push('signed-out'); },
    queueCounts: async () => ({ actions: 0, uploads: 0, conflicts: 0 }), pauseBusinessSession: () => {},
    setUser: value => { state.user = value; }, setAccess: value => { state.access = value; }, setJobs: () => {},
    setLoading: () => {}, setChoosingBusiness: () => {}, setBusinessError: () => {},
    setSync: value => { state.sync = typeof value === 'function' ? value(state.sync) : value; },
    loadBusinesses: async () => { state.events.push('businesses-loaded'); }, syncNow: async () => {},
    setBusinesses: choices => { state.businesses = choices; },
    businessPrincipal: () => principal, verifiedBusinessPrincipal: businessSession.verifiedBusinessPrincipal, legacyLocalWork: async () => null,
    getBusinessSession: async () => ({ business, principal }), prepareLocalDataOwner: async () => {}, saveBusinessSession: async () => {},
    NetInfo: { addEventListener: () => () => {} },
    Notifications: {
      unregisterForNotificationsAsync: async () => {}, dismissAllNotificationsAsync: async () => {}, clearLastNotificationResponseAsync: async () => {},
      addNotificationResponseReceivedListener: () => ({ remove() {} }), addPushTokenListener: callback => { state.pushListener = callback; return { remove() {} }; },
    },
    AppState: { currentState: 'active', addEventListener: (_name, callback) => { state.foreground = callback; return { remove() {} }; } },
    subscribeNativeCallToken: callback => { state.tokenListener = callback; return () => { state.tokenListener = null; }; },
    getRememberedPushToken: async () => 'cached-message-token', notificationDeviceState: async () => ({ granted: true, muted: false }), rememberPushToken: async () => {},
    requestNotificationPermissionOnce: async () => false,
    onAuthStateChanged: (_auth, callback) => { state.authCallback = callback; return () => {}; },
    ...overrides,
  };
  const registrationExports = {};
  const registrationSource = readFileSync(new URL('../src/lib/device-registration.ts', import.meta.url), 'utf8');
  new Function('require', 'exports', compile(registrationSource))(id => {
    assert.equal(id, '@/lib/device');
    return { deviceRegistration: options => dependencies.deviceRegistration(options) };
  }, registrationExports);
  Object.assign(dependencies, registrationExports);
  const names = ['stopNotificationRegistration', 'registerNotificationDevice', 'signOut', 'openBusinessChooser', 'activateBusiness'];
  const bodies = names.map(name => { assert.ok(callbacks.has(name), name); return `const ${name} = ${callbacks.get(name)};`; }).join('\n');
  const auth = effects.find(code => code.includes('onAuthStateChanged'));
  const revocation = effects.find(code => code.includes('tlink:device-revoked'));
  const tokens = effects.find(code => code.includes('Notifications.addPushTokenListener'));
  const permission = effects.find(code => code.includes('requestNotificationPermissionOnce'));
  assert.ok(auth && tokens && permission);
  const api = new Function(...Object.keys(dependencies), compile(`${bodies}
    return { ${names.join(',')}, revocationEffect: ${revocation}, authEffect: ${auth}, tokenEffect: ${tokens}, permissionEffect: ${permission} };`))(...Object.values(dependencies));
  api.discover = new Function(...Object.keys(dependencies), 'activateBusiness', compile(`return ${callbacks.get('loadBusinesses')};`))(
    ...Object.values(dependencies), api.activateBusiness);
  return { state, ...refs, api, dependencies };
}

test('a headless device revocation closes only the active workspace before local teardown finishes', async () => {
  const work = deferred(), records = [], loading = [];
  let listener;
  const h = harness({
    DeviceEventEmitter: {
      addListener: (event, callback) => { assert.equal(event, 'tlink:device-revoked'); listener = callback; return { remove() {} }; },
      emit: event => assert.equal(event, 'tlink:call-identity-invalidated'),
    },
    setLoading: value => loading.push(value),
    setJobs: value => records.push(value),
  });
  const cleanup = h.api.revocationEffect();
  listener({ ownerKey: 'different', retirement: work.promise });
  assert.equal(h.authGeneration.current, 1);
  assert.deepEqual(records, []);
  listener({ ownerKey: principal.localOwnerKey, retirement: work.promise });
  assert.equal(h.authGeneration.current, 2);
  assert.equal(h.state.access.status, 'signed_out');
  assert.equal(h.state.user, null);
  assert.deepEqual(h.state.businesses, []);
  assert.deepEqual(records, [[]]);
  assert.deepEqual(loading, [true]);
  work.resolve(false);
  await settle();
  assert.match(h.state.access.message, /could not finish/);
  assert.deepEqual(loading, [true, false]);
  cleanup();
});

test('sign-out and business switching retire the shift before identity or device changes', async () => {
  for (const action of ['signOut', 'openBusinessChooser']) {
    const stopping = deferred();
    const h = harness({ stopShiftOutside: async keep => {
      assert.equal(keep, undefined);
      h.state.events.push('shift-stopping');
      await stopping.promise;
      h.state.events.push('shift-stopped');
    } });
    const switching = h.api[action]();
    await settle();
    assert.deepEqual(h.state.events, ['shift-stopping']);
    assert.equal(h.state.requests.length, 0);
    stopping.resolve();
    await switching;
    assert.deepEqual(h.state.events.slice(0, 2), ['shift-stopping', 'shift-stopped']);
    assert.ok(h.state.events.includes(action === 'signOut' ? 'session-cleared' : 'businesses-loaded'));
  }
});

test('business activation retains only a shift owned by the selected principal', async () => {
  const order = [];
  const h = harness({
    stopShiftOutside: async key => { order.push(key); },
    prepareLocalDataOwner: async () => { order.push('prepared'); },
    saveBusinessSession: async () => { order.push('activated'); },
  });
  await h.api.activateBusiness(identity, business);
  assert.deepEqual(order, [principal.localOwnerKey, 'prepared', 'activated']);
});

test('sign-out drains an already sent registration before disabling native calls and clearing server tokens', async () => {
  const request = deferred(); let h;
  h = harness({ apiRequest: async (path, init) => {
    const body = JSON.parse(init.body || '{}');
    if (body.pushToken) { h.state.events.push('registration-started'); await request.promise; h.state.serverToken = body.pushToken; h.state.events.push('registered'); }
    else if (path.endsWith('/devices')) { h.state.serverToken = ''; h.state.events.push('cleared'); }
    return { ok: true };
  } });
  const registering = h.api.registerNotificationDevice(); await settle();
  const logout = h.api.signOut(); await settle();
  assert.ok(h.state.invalidations > 0, 'call session is stopped before account credentials can change');
  assert.deepEqual(h.state.events, ['registration-started']);
  request.resolve(); await Promise.all([registering, logout]);
  assert.ok(h.state.events.indexOf('registered') < h.state.events.indexOf('native-disabled'));
  assert.ok(h.state.events.indexOf('native-disabled') < h.state.events.indexOf('cleared'));
  assert.equal(h.state.serverToken, ''); assert.equal(h.state.nativeEnabled, false);
  assert.equal(h.notificationRegistrations.current.size, 0);
});

test('business switching waits for delayed device preparation, then disables it without posting old-scope tokens', async () => {
  const prepare = deferred(); let h;
  h = harness({ deviceRegistration: async () => { await prepare.promise; h.state.nativeEnabled = true; h.state.events.push('native-enabled'); return { pushToken: 'stale-token' }; } });
  const registration = h.api.registerNotificationDevice(); await settle();
  const switching = h.api.openBusinessChooser(); await settle(); assert.equal(h.state.requests.length, 0);
  prepare.resolve(); await Promise.all([registration, switching]);
  assert.equal(h.state.nativeEnabled, false); assert.equal(h.state.serverToken, '');
  assert.equal(h.state.requests.length, 1); assert.equal(h.state.requests[0].body.nativeCallCapable, false);
  assert.ok(h.state.events.indexOf('native-enabled') < h.state.events.indexOf('native-disabled'));
});

test('one failed lane cannot let another pending registration escape the sign-out barrier', async () => {
  const manual = deferred(); let h;
  h = harness({ resolveFieldAccessModes: async () => ['trade_team', 'creditex_manual'], apiRequest: async (path, init) => {
    const body = JSON.parse(init.body || '{}');
    if (body.pushToken && path.includes('trade-team')) throw new Error('Trade registration unavailable');
    if (body.pushToken) { await manual.promise; h.state.events.push('manual-registered'); }
    else h.state.events.push('cleared');
    return { ok: true };
  } });
  const registration = h.api.registerNotificationDevice(); await settle();
  const logout = h.api.signOut(); await settle(); assert.equal(h.state.events.includes('native-disabled'), false);
  manual.resolve(); await Promise.all([registration, logout]);
  assert.ok(h.state.events.indexOf('manual-registered') < h.state.events.indexOf('native-disabled'));
});

test('access-error recovery removes its own registration before waiting on the barrier', { timeout: 1000 }, async () => {
  let h; h = harness({ apiRequest: async () => { throw new Error('Access denied'); }, handleAccessError: async () => {
    h.switching.current = true; await h.api.stopNotificationRegistration(); return true;
  } });
  await h.api.registerNotificationDevice(); assert.equal(h.notificationRegistrations.current.size, 0); assert.equal(h.state.nativeEnabled, false);
});

test('normal registration pins its authorised business and skips work while changing identity', async () => {
  const h = harness(); await h.api.registerNotificationDevice();
  assert.equal(h.state.requests[0].options.expectedBusinessKey, principal.localOwnerKey);
  h.switching.current = true; await h.api.registerNotificationDevice(); assert.equal(h.state.requests.length, 1);
});

test('business discovery overlaps background shutdown but activation waits for previous sync', async () => {
  const stopping = deferred(), draining = deferred();
  const calls = [];
  const h = harness({
    unregisterBackgroundSync: () => stopping.promise,
    waitForActiveSync: () => { calls.push('drain'); return draining.promise; },
    apiRequest: async (path, _init, user) => {
      assert.equal(user, identity);
      calls.push(path);
      return { businesses: [business] };
    },
    syncNow: async () => { calls.push('sync'); },
  });
  const loading = h.api.discover(identity);
  await settle();
  assert.deepEqual(calls, ['/api/trade-businesses']);
  assert.equal(h.state.businesses, undefined);
  stopping.resolve(); await settle();
  assert.deepEqual(calls, ['/api/trade-businesses', 'drain']);
  assert.equal(h.state.user, undefined);
  draining.resolve(); await loading;
  assert.deepEqual(calls, ['/api/trade-businesses', 'drain', 'sync']);
  assert.equal(h.state.user, principal);
});

test('a returning worker checks membership and field access in one read without opening early', async () => {
  const discovery = deferred(), draining = deferred(), events = [];
  const h = harness({
    apiRequest: async (...args) => { events.push(args); return discovery.promise; },
    waitForActiveSync: () => draining.promise,
    syncNow: async launch => { events.push(launch); },
  });
  const restoring = h.api.discover(identity, principal.localOwnerKey);
  await settle();
  assert.deepEqual(events, [['/api/trade-businesses?restoreAccess=1', { cache: 'no-store' }, identity,
    { operation: 'restore-access', expectedBusinessKey: principal.localOwnerKey }]]);
  const card = { id: 'sample', workNumber: 'TL-1', title: 'Approved job', stage: 'scheduled',
    lifecycleStatus: 'scheduled', scheduledStart: '', appointmentStartsAt: '' };
  const verified = { ownerUid: business.ownerUid, memberId: business.memberId, isOwner: false,
    mode: 'trade_team', modes: ['trade_team'], fieldUsername: '', openingJobs: [card] };
  discovery.resolve({ businesses: [business], requiresSelection: false,
    access: { ...verified, openingJobs: [{ ...card, privateNotes: 'not for preview' }] } });
  await settle();
  assert.equal(h.state.user, undefined);
  assert.equal(h.state.businesses, undefined);
  draining.resolve();
  await restoring;
  assert.equal(events.length, 2);
  assert.deepEqual(events[1], { key: principal.localOwnerKey, generation: 1, result: { status: 'fulfilled', value: verified } });
  assert.equal(h.state.access.status, 'checking');
});

test('a returning business starts discovery during shift cleanup but cannot activate if cleanup fails', async () => {
  const cleanup = deferred(), attempts = [], errors = [];
  const h = harness({
    apiRequest: async path => { attempts.push(path); return { businesses: [business] }; },
    setBusinessError: message => { if (message) errors.push(message); },
    saveBusinessSession: async () => attempts.push('session'),
  });
  const task = h.api.discover(identity, principal.localOwnerKey, cleanup.promise);
  await settle();
  assert.deepEqual(attempts, ['/api/trade-businesses?restoreAccess=1']);
  assert.equal(h.state.user, undefined);
  assert.equal(h.state.businesses, undefined);
  cleanup.reject(new Error('Shift could not be retired'));
  await task;
  assert.deepEqual(errors, ['Shift could not be retired']);
  assert.deepEqual(attempts, ['/api/trade-businesses?restoreAccess=1']);
  assert.equal(h.state.access.status, 'checking');
});

test('only current matching launch permissions enter the first secure write, never the job preview', async () => {
  for (const scenario of ['current', 'stale', 'different role', 'other key', 'other member', 'denied']) {
    const writes = [], order = [];
    const h = harness({
      prepareLocalDataOwner: async () => order.push('storage'),
      saveBusinessSession: async (_uid, _business, value) => { writes.push(value); order.push('session'); },
      syncNow: async () => order.push('sync'),
    });
    const value = { ownerUid: business.ownerUid, memberId: scenario === 'other member' ? 'changed' : business.memberId,
      isOwner: scenario === 'different role', displayName: 'Current name', permissions: { canViewCustomers: true },
      openingJobs: [{ id: 'never-persist-this' }] };
    await h.api.activateBusiness(identity, business, {
      key: scenario === 'other key' ? 'other' : principal.localOwnerKey, generation: scenario === 'stale' ? 0 : 1,
      result: scenario === 'denied' ? { status: 'rejected', reason: new Error('denied') } : { status: 'fulfilled', value },
    });
    assert.deepEqual(order, ['storage', 'session', 'sync']);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].permissions?.canViewCustomers, scenario === 'current' ? true : undefined);
    assert.equal(writes[0].openingJobs, undefined);
    assert.equal(writes[0].memberId, business.memberId);
  }
});

test('a chooser, new business or changed identity cannot use the previous business check', async () => {
  for (const scenario of ['multiple', 'new', 'different member', 'wrong owner', 'wrong role', 'legacy', 'changed sign-in', 'manual only']) {
    const access = deferred(), checks = [];
    const h = harness({
      apiRequest: () => access.promise,
      syncNow: async launch => { checks.push(launch); },
    });
    const task = h.api.discover(identity, scenario === 'new' ? 'other-key' : principal.localOwnerKey);
    await settle();
    if (scenario === 'changed sign-in') h.authGeneration.current++;
    const businesses = scenario === 'multiple' ? [business, { ...business, ownerUid: 'another' }] : scenario === 'manual only' ? [] : [business];
    access.resolve({ businesses, access: scenario === 'legacy' ? undefined : {
      ownerUid: scenario === 'wrong owner' ? 'another' : business.ownerUid, mode: 'trade_team',
      memberId: scenario === 'different member' ? 'another' : business.memberId, isOwner: scenario === 'wrong role' } });
    await task;
    assert.deepEqual(checks, ['multiple', 'changed sign-in'].includes(scenario) ? [] : [undefined], scenario);
  }
});

test('a combined restore denial cannot become approval through discovery, MFA or a different access lane', async () => {
  for (const code of ['FIELD_ACCESS_REQUIRED', 'AUTH_REQUIRED', 'MFA_REQUIRED', 'NETWORK_TIMEOUT', 'manual', 'denied']) {
    const attempts = [], checks = [];
    const h = harness({
      apiRequest: async path => {
        attempts.push(path);
        if (path === '/api/trade-businesses') return { businesses: [business] };
        if (['manual', 'denied'].includes(code)) return { businesses: [business], access: {
          ...business, isOwner: false, mode: code === 'manual' ? 'creditex_manual' : 'trade_team', ok: code !== 'denied' } };
        throw Object.assign(new h.dependencies.ApiError(code), {
          status: code === 'AUTH_REQUIRED' ? 401 : code === 'NETWORK_TIMEOUT' ? 408 : 403, code });
      },
      syncNow: async launch => { checks.push(launch); },
    });
    await h.api.discover(identity, principal.localOwnerKey);
    assert.equal(h.state.access.status, 'checking');
    if (['FIELD_ACCESS_REQUIRED', 'AUTH_REQUIRED'].includes(code)) {
      assert.deepEqual(attempts, ['/api/trade-businesses?restoreAccess=1', '/api/trade-businesses']);
      assert.equal(checks.length, 1);
      assert.equal(checks[0].result.status, 'rejected');
      assert.equal(checks[0].result.reason.code, code);
    } else {
      assert.deepEqual(attempts, ['/api/trade-businesses?restoreAccess=1']);
      assert.deepEqual(checks, []);
      assert.equal(h.state.user, undefined);
    }
  }
});

test('the one-time launch check cannot replace storage approval, suppress denial or authorise a future sync', async () => {
  const verified = { ownerUid: business.ownerUid, memberId: business.memberId, isOwner: false, modes: ['trade_team'] };
  const events = [];
  const h = harness({
    networkAvailable: async () => true,
    verifyFieldAccess: async () => { events.push('verify'); return verified; },
    prepareLocalDataOwner: async () => { events.push('owner'); },
    setAccess: access => events.push(access.status),
    runSync: async () => { events.push('sync'); return {}; },
    handleAccessError: async () => { events.push('denied'); return true; },
    listJobs: async () => [],
  });
  const sync = new Function(...Object.keys(h.dependencies), compile(`return ${callbacks.get('syncNow')};`))(...Object.values(h.dependencies));
  const launch = { key: principal.localOwnerKey, generation: 1, result: { status: 'fulfilled', value: verified } };
  await sync(launch);
  assert.deepEqual(events.splice(0), ['owner', 'approved', 'sync']);
  await sync({ ...launch, result: { status: 'rejected', reason: new Error('Revoked') } });
  assert.deepEqual(events.splice(0), ['denied']);
  for (const stale of [undefined, { ...launch, key: 'someone-else' }, { ...launch, generation: 0 }]) {
    await sync(stale);
    assert.deepEqual(events.splice(0), ['verify', 'owner', 'approved', 'sync']);
  }
});

test('opening cards wait for the active member and storage, then retire when the full sync settles', async () => {
  for (const scenario of ['field', 'office', 'other member', 'locked', 'manual only', 'failure', 'changed']) {
    const field = scenario !== 'office';
    const owner = field ? { ...principal, localOwnerKey: 'field:business-a:member-a', authMode: 'field_pin' } : principal;
    const preview = [{ id: 'j1', title: 'Heat pump' }];
    const verify = { modes: scenario === 'manual only' ? ['creditex_manual'] : ['trade_team'],
      memberId: scenario === 'other member' ? 'new' : owner.memberId, ownerUid: owner.ownerId, isOwner: false, openingJobs: preview };
    const prepared = deferred(), download = deferred(), records = [];
    const h = harness({
      networkAvailable: async () => true, getFieldPrincipal: async () => field ? owner : null,
      verifyFieldAccess: async (key, _, opening) => {
        assert.equal(key, owner.localOwnerKey); assert.equal(opening, true); return verify;
      },
      prepareLocalDataOwner: async () => prepared.promise,
      runSync: () => download.promise, listJobs: async () => [{ id: 'j1', tasks: [] }],
      setJobs: values => records.push(...values),
    });
    if (scenario === 'locked') h.dependencies.AppState.currentState = 'background';
    const sync = new Function(...Object.keys(h.dependencies), compile(`return ${callbacks.get('syncNow')};`))(...Object.values(h.dependencies));
    const task = sync(field ? undefined : { key: owner.localOwnerKey, generation: 1, result: { status: 'fulfilled', value: verify } }, false, true);
    await settle();
    assert.equal(h.state.sync.opening, undefined);
    if (scenario === 'changed') h.authGeneration.current++;
    prepared.resolve(); await settle();
    if (['field', 'office', 'failure'].includes(scenario)) {
      assert.deepEqual(h.state.sync.opening, { ownerKey: owner.localOwnerKey, jobs: preview });
      assert.equal(h.state.access.status, 'approved');
    } else assert.equal(h.state.sync.opening, undefined);
    if (['other member', 'manual only'].includes(scenario)) assert.equal(h.state.access.status, 'denied');
    assert.deepEqual(records, []);
    if (scenario === 'failure') download.reject(new Error('Offline'));
    else download.resolve({ queuedActions: 0, queuedUploads: 0 });
    await task;
    assert.equal(h.state.sync.opening, undefined);
    if (scenario === 'field' || scenario === 'office') assert.deepEqual(records, [{ id: 'j1', tasks: [] }]);
  }
});

test('access verification keeps member and owner authority separate, including compliance-only accounts', () => {
  const member = { ownerUid: principal.ownerId, memberId: principal.memberId, isOwner: false, modes: ['trade_team'] };
  const manual = { modes: ['creditex_manual'] };
  const matches = syncLibrary.matchesFieldAccess;
  assert.equal(matches(principal, business, member), true);
  for (const mismatch of [{ ownerUid: 'different' }, { isOwner: true }, { memberId: '' }, { memberId: 'another' }]) {
    assert.equal(matches(principal, business, { ...member, ...mismatch }), false);
  }
  assert.equal(matches(principal, { ...business, role: 'owner' }, { ...member, isOwner: true, memberId: 'first-record' }), true);
  assert.equal(matches(principal, { ...business, manualOnly: true }, manual), true);
  assert.equal(matches(principal, { ...business, manualOnly: true }, member), false);
  assert.equal(matches({ ...principal, authMode: 'field_pin' }, undefined, manual), false);
});

test('failed discovery cannot offer a retry before sync stops or activate a fallback business', async () => {
  const draining = deferred(), errors = [];
  const h = harness({
    waitForActiveSync: () => draining.promise,
    apiRequest: async () => { throw new Error('Access unavailable'); },
    setBusinessError: message => { if (message) errors.push(message); },
  });
  const loading = h.api.discover(identity);
  await settle();
  assert.deepEqual(errors, []);
  draining.resolve(); await loading;
  assert.deepEqual(errors, ['Access unavailable']);
  assert.equal(h.state.user, undefined);
  assert.equal(h.state.businesses, undefined);
});

test('a discovery response from a previous sign-in cannot activate or unlock a different session', async () => {
  const response = deferred(), loading = [];
  const h = harness({ apiRequest: () => response.promise, setLoading: value => loading.push(value) });
  const obsolete = h.api.discover(identity);
  h.authGeneration.current++;
  response.resolve({ businesses: [business] }); await obsolete;
  assert.equal(h.state.businesses, undefined);
  assert.equal(h.state.user, undefined);
  assert.deepEqual(loading, [true]);
});

test('sign-in and approval ignore replays of the network snapshot but sync after reconnection', async () => {
  let calls = 0, listener;
  const network = { isConnected: true, isInternetReachable: true };
  const options = {
    lastNetwork: { current: null },
    NetInfo: { addEventListener: callback => { listener = callback; callback(network); return () => {}; } },
    syncNow: async () => { calls++; },
  };
  harness({ ...options, signedIn: false }).api.tokenEffect()();
  const h = harness(options);
  await h.api.activateBusiness(identity, business);
  h.api.tokenEffect()();
  const cleanup = h.api.tokenEffect();
  assert.equal(calls, 1);
  listener({ ...network });
  assert.equal(calls, 1);
  listener({ isConnected: false, isInternetReachable: false });
  assert.equal(h.state.sync.online, false);
  listener(network);
  assert.equal(h.state.sync.online, true);
  assert.equal(calls, 2);
  cleanup();
});

test('failed business switch restarts device sync on the original business', async () => {
  let syncs = 0;
  const h = harness({
    apiRequest: async () => { throw new Error('Could not release old device'); },
    syncNow: async () => { syncs++; },
  });
  await h.api.openBusinessChooser();
  assert.equal(h.switching.current, false);
  assert.equal(h.state.access.status, 'approved');
  assert.equal(syncs, 1);
});

test('approved launch leaves device registration to sync unless permission may have changed', async () => {
  const h = harness({ isSyncInProgress: () => true });
  const cleanup = h.api.permissionEffect(); await settle();
  assert.equal(h.state.registrations.length, 0);
  h.state.foreground('active'); await settle();
  assert.equal(h.state.registrations.length, 1);
  cleanup();
  const prompted = harness({ requestNotificationPermissionOnce: async () => true });
  const dispose = prompted.api.permissionEffect(); await settle();
  assert.equal(prompted.state.registrations.length, 1);
  dispose();
});

test('one active event refreshes the device through one normal sync without a duplicate settings write', async () => {
  const listeners = new Set();
  let syncs = 0;
  const h = harness({
    AppState: { currentState: 'active', addEventListener: (_, listener) => {
      listeners.add(listener); return { remove: () => listeners.delete(listener) };
    } },
    syncNow: async () => {
      syncs++;
      await h.dependencies.persistDeviceRegistration(registration =>
        h.dependencies.apiRequest('/api/trade-team/devices', { method: 'POST', body: JSON.stringify(registration) }));
    },
  });
  const stopPermissions = h.api.permissionEffect(), stopTokens = h.api.tokenEffect();
  await settle();
  for (const listener of listeners) listener('background');
  assert.equal(syncs, 0);
  for (const listener of listeners) listener('active');
  await settle();
  assert.equal(syncs, 1);
  assert.equal(h.state.registrations.length, 1);
  assert.equal(h.state.requests.length, 1);
  assert.equal(h.state.serverToken, 'message-token');
  stopTokens(); stopPermissions();
  assert.equal(listeners.size, 0);
});

test('same-business cold start retains pending system ringing while restoring the principal', async () => {
  const h = harness(); await h.api.activateBusiness(identity, business);
  assert.equal(h.state.nativeEnabled, true); assert.equal(h.state.events.includes('native-disabled'), false);
  assert.equal(h.state.user, principal);
});

test('an obsolete signed-out auth callback cannot disable the newer authenticated session', async () => {
  const oldRead = deferred(); let reads = 0;
  const h = harness({ getFieldPrincipal: () => ++reads === 1 ? oldRead.promise : Promise.resolve(null) });
  h.api.authEffect(); const obsolete = h.state.authCallback(null);
  await h.state.authCallback(identity); oldRead.resolve(null); await obsolete;
  assert.deepEqual(h.state.events, ['businesses-loaded']); assert.equal(h.state.nativeEnabled, true);
});

test('locked cold launch defers private workspace reads and retains native calls until unlock', async () => {
  let reads = 0;
  const h = harness({ getFieldPrincipal: async () => { reads++; return { ...principal, authMode: 'field_pin' }; } });
  h.dependencies.AppState.currentState = 'background';
  const cleanup = h.api.authEffect();
  await h.state.authCallback(null);
  assert.equal(reads, 0);
  assert.equal(h.state.nativeEnabled, true);
  h.dependencies.AppState.currentState = 'active';
  h.state.foreground('active'); await settle();
  assert.equal(reads, 1);
  assert.equal(h.state.user.memberId, principal.memberId);
  assert.equal(h.state.nativeEnabled, true);
  cleanup();
});

test('an obsolete failed private restore cannot overwrite a newer authenticated session', async () => {
  const oldRead = deferred(); let reads = 0;
  const h = harness({ getFieldPrincipal: () => ++reads === 1 ? oldRead.promise : Promise.resolve(null) });
  const cleanup = h.api.authEffect(); const obsolete = h.state.authCallback(null);
  await h.state.authCallback(identity); oldRead.reject(new Error('Keychain locked')); await obsolete;
  assert.equal(h.state.access?.status === 'network_verification_required', false);
  assert.equal(h.state.nativeEnabled, true);
  cleanup();
});

test('native token events reuse cached ordinary tokens and never reconfigure native registration recursively', async () => {
  let h; h = harness({ deviceRegistration: async options => {
    h.state.registrations.push(options);
    if (options?.refreshNativeCalls !== false) h.state.tokenListener?.();
    return { pushToken: options?.pushToken || 'initial-token', voipPushToken: 'call-token', nativeCallCapable: true };
  } });
  const cleanup = h.api.tokenEffect(); await h.api.registerNotificationDevice(); await settle();
  assert.deepEqual(h.state.registrations, [undefined, { pushToken: 'cached-message-token', refreshNativeCalls: false }]);
  cleanup(); assert.equal(h.state.tokenListener, null);
});

test('permission preparation never registers after its approved screen is disposed', async () => {
  const permission = deferred(); const h = harness({ requestNotificationPermissionOnce: () => permission.promise });
  const cleanup = h.api.permissionEffect(); cleanup(); permission.resolve(true); await settle();
  assert.equal(h.state.registrations.length, 0); assert.equal(h.state.requests.length, 0);
});

test('a failed first owner preparation cannot open SQLite from the sync error handler', async () => {
  let reads = 0;
  const h = harness({
    networkAvailable: async () => true,
    verifyFieldAccess: async () => ({ ownerUid: principal.ownerId, memberId: principal.memberId, isOwner: false, modes: ['trade_team'] }),
    prepareLocalDataOwner: async () => { throw new Error('secure storage locked'); },
    queueCounts: async () => { reads++; return { actions: 0, uploads: 0, conflicts: 0 }; },
  });
  const sync = new Function(...Object.keys(h.dependencies), compile(`return ${callbacks.get('syncNow')};`))(...Object.values(h.dependencies));
  await sync();
  assert.equal(h.state.sync.message, 'secure storage locked');
  assert.equal(reads, 0);
});

test('work saved after a running sync took its snapshot is sent by a fresh authorised pass only when still queued', async () => {
  for (const scenario of ['actions', 'uploads', 'late write', 'drained', 'update', 'changed', 'offline']) {
    const inFlight = deferred(), events = [];
    const h = harness({
      isSyncInProgress: () => true, waitForActiveSync: () => inFlight.promise,
      queueCounts: async () => ({ actions: scenario === 'late write' ? 1 : 0, uploads: 0, conflicts: 0 }),
      networkAvailable: async () => true,
      verifyFieldAccess: async () => { events.push('verify'); return { ownerUid: principal.ownerId, memberId: principal.memberId, isOwner: false, modes: ['trade_team'] }; },
      saveBusinessSession: async () => events.push('unexpected rewrite'),
      runSync: async () => { events.push('sync'); return {}; }, listJobs: async () => [],
    });
    const sync = new Function(...Object.keys(h.dependencies), compile(`return ${callbacks.get('syncNow')};`))(...Object.values(h.dependencies));
    const task = sync(undefined, true);
    await settle();
    assert.deepEqual(events, []);
    if (scenario === 'changed') h.authGeneration.current++;
    if (scenario === 'offline') inFlight.reject(new Error('Offline'));
    else inFlight.resolve({
      queuedActions: ['actions', 'changed', 'update'].includes(scenario) ? 1 : 0,
      queuedUploads: scenario === 'uploads' ? 1 : 0,
      updateRequired: scenario === 'update' ? 'current' : '',
    });
    await task;
    assert.deepEqual(events, ['actions', 'uploads', 'late write'].includes(scenario) ? ['verify', 'sync'] : [], scenario);
  }
});

test('an early read failure does not release activation while the previous shift is stopping', async () => {
  const cleanup = deferred();
  let released = false;
  const h = harness({
    stopShiftOutside: () => cleanup.promise,
    legacyLocalWork: async () => { throw new Error('Storage locked'); },
  });
  const activation = assert.rejects(h.api.activateBusiness(identity, business), /Storage locked/).then(() => { released = true; });
  await settle();
  assert.equal(released, false);
  cleanup.resolve();
  await activation;
  assert.equal(h.state.user, undefined);
});

test('an account change during parallel startup reads cannot switch the local owner or save stale credentials', async () => {
  const cleanup = deferred();
  const events = [];
  const h = harness({
    stopShiftOutside: () => cleanup.promise,
    prepareLocalDataOwner: async () => events.push('owner'),
    saveBusinessSession: async () => events.push('session'),
  });
  const activation = h.api.activateBusiness(identity, business);
  await settle();
  h.authGeneration.current++;
  cleanup.resolve();
  await activation;
  assert.deepEqual(events, []);
  assert.equal(h.state.user, undefined);
});
