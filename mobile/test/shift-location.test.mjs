import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import * as schedule from '../src/lib/shift-schedule.ts';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const source = ts.transpileModule(read('src/lib/shift-location.ts'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const field = 'field:business:member';
const office = 'firebase:manager:business:owner';
const time = 1_800_000_000_000;
const fix = (timestamp, accuracy = 6) => ({ timestamp, coords: { latitude: -37.81, longitude: 144.96, accuracy } });
const settle = () => new Promise(resolve => setImmediate(resolve));

function harness(platform = 'android') {
  const state = {
    plan: null, trips: [], finished: [], reminders: [], clock: time, foreground: true, background: true, notifications: true, status: 200, registered: false,
    calls: [], sends: [], permissions: [], writes: [], events: [], starts: 0, store: null, app: { currentState: 'active' },
  };
  const grant = async key => { state.permissions.push(key); return { granted: state[key] }; };
  const dependencies = {
    'expo-crypto': { randomUUID: () => 'trip-' + (state.finished.length + 1) },
    '@/lib/shift-schedule': schedule,
    '@/lib/shift-mileage': {
      trackMileage: async (...args) => state.trips.push(args),
      finishMileage: async (...args) => state.finished.push(args),
      clearMileageOutside: async owner => { state.keep = owner; },
    },
    '@/lib/shift-reminders': { updateShiftReminders: async (...args) => { state.reminders.push(args); return true; } },
    'expo-task-manager': { defineTask: (name, task) => { state.task = task; state.name = name; } },
    'expo-location': {
      Accuracy: { High: 4 },
      hasServicesEnabledAsync: async () => true,
      requestForegroundPermissionsAsync: () => grant('foreground'),
      requestBackgroundPermissionsAsync: () => grant('background'),
      getForegroundPermissionsAsync: async () => ({ granted: state.foreground }),
      getBackgroundPermissionsAsync: async () => ({ granted: state.background }),
      startLocationUpdatesAsync: async (name, options) => {
        assert.equal(name, state.name);
        state.options = options;
        state.registered = true;
        if (state.failRegistration) throw new Error('native failure');
      },
      hasStartedLocationUpdatesAsync: async name => name === state.name && state.registered,
      stopLocationUpdatesAsync: async name => { assert.equal(name, state.name); state.registered = false; },
      getCurrentPositionAsync: async () => { if (!state.firstFix) throw new Error('No fix'); return state.firstFix; },
    },
    'expo-notifications': {
      getPermissionsAsync: async () => ({ granted: state.notifications }),
      requestPermissionsAsync: () => grant('notifications'),
    },
    'expo-secure-store': {
      AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 9,
      getItemAsync: async key => {
        if (state.failRead) throw new Error('locked');
        return key.includes('schedule') ? state.plan : state.store;
      },
      setItemAsync: async (_key, value, options) => {
        assert.deepEqual(options, { keychainAccessible: 9 });
        if (_key.includes('schedule')) {
          if (state.failPlanWrite) throw new Error('locked');
          state.plan = value;
          return;
        }
        state.store = value; state.writes.push(JSON.parse(value));
      },
      deleteItemAsync: async key => {
        if (key.includes('schedule')) { state.plan = null; return; }
        if (state.failDelete) throw new Error('locked');
        state.store = null;
      },
    },
    'react-native': { AppState: state.app, Platform: { OS: platform }, DeviceEventEmitter: { emit: (...args) => state.events.push(args) } },
    '@/lib/config': { API_BASE_URL: 'https://example.test' },
    '@/lib/api': { apiRequest: async (url, init, user, options) => {
      const body = init.body ? JSON.parse(init.body) : null;
      state.calls.push({ url, body, user, options });
      if (!body) return { ok: true, business: 'Sample company', mine: state.remote ?? null };
      if (body.action === 'stop') return { ok: true };
      state.starts++;
      if (state.holdStart) await state.holdStart;
      return { ok: true, id: 'shift-' + state.starts, token: 'private-token-' + state.starts,
        endsAt: body.endsAt ?? state.clock + body.hours * 3_600_000 + 500 };
    } },
  };
  const api = {};
  const send = async (url, options) => {
    const body = JSON.parse(options.body);
    state.sends.push({ url, headers: options.headers, credentials: options.credentials, body });
    if (state.offline) throw new Error('offline');
    if (body.action === 'point' && state.holdPoint) return state.holdPoint;
    return { status: state.status, ok: state.status === 200, json: async () => ({ ok: true }) };
  };
  new Function('require', 'exports', 'Date', 'fetch', source)(key => {
    assert.ok(key in dependencies, 'Unexpected dependency ' + key);
    return dependencies[key];
  }, api, { now: () => state.clock }, send);
  const deliver = (...locations) => state.task({ data: { locations }, error: null });
  return { state, api, deliver };
}

test('native location is isolated to the new runtime and configured before the router mounts', () => {
  const { expo } = JSON.parse(read('app.json'));
  assert.equal(expo.version, '1.3.8');
  assert.equal(JSON.parse(read('package.json')).version, expo.version);
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.version, expo.version);
  assert.equal(lock.packages[''].version, expo.version);
  assert.deepEqual(expo.runtimeVersion, { policy: 'appVersion' });
  assert.equal(expo.android.runtimeVersion, undefined);
  const [, plugin] = expo.plugins.find(item => item[0] === 'expo-location');
  assert.equal(plugin.isIosBackgroundLocationEnabled, true);
  assert.match(plugin.locationAlwaysAndWhenInUsePermission, /managers.*background.*locked/);
  assert.equal(plugin.isAndroidBackgroundLocationEnabled, false);
  assert.equal(plugin.isAndroidForegroundServiceEnabled, true);
  assert.match(read('src/app/_layout.tsx'), /^import '@\/lib\/shift-location';/m);
});

test('Android starts visibly on consent, then posts a fresh fix while locked with only the restricted token', async () => {
  const { api, state, deliver } = harness();
  assert.deepEqual(await api.localShift(field), null);
  assert.equal((await api.getShiftStatus(field)).business, 'Sample company');
  assert.equal(state.registered, false);
  assert.deepEqual(state.permissions, []);
  const active = await api.startShift(field, 12);
  assert.deepEqual(active, { id: 'shift-1', endsAt: time + 12 * 3_600_000 });
  assert.deepEqual(state.calls[1], { url: '/api/trade-fleet/mobile', body: { action: 'start', consent: true, hours: 12 },
    user: undefined, options: { expectedBusinessKey: field } });
  assert.deepEqual(state.permissions, ['foreground']);
  assert.match(state.options.foregroundService.notificationTitle, /sharing your location/);
  assert.equal(state.options.foregroundService.killServiceOnDestroy, true);
  assert.equal(state.options.timeInterval, 30_000);
  assert.equal(state.registered, true);
  state.app.currentState = 'background';
  state.clock += 65_000;
  await deliver(fix(time - 1), fix(time), fix(state.clock + 1), fix(state.clock, 0), fix(state.clock, null),
    { timestamp: state.clock, coords: { latitude: -91, longitude: 114, accuracy: 10 } });
  assert.equal(state.sends.length, 0);
  await deliver(fix(time + 10_000), fix(state.clock), fix(time + 60_000));
  await deliver(fix(state.clock));
  assert.deepEqual(state.sends, [{
    url: 'https://example.test/api/trade-fleet/mobile/fix', credentials: 'omit',
    headers: { Authorization: 'Bearer private-token-1', 'Content-Type': 'application/json' },
    body: { action: 'point', id: active.id, lat: -37.81, lng: 144.96, accuracy: 6, capturedAt: state.clock },
  }]);
  state.app.currentState = 'active';
  assert.deepEqual(await api.localShift(field), active);
  assert.deepEqual(state.writes, [{ ...active, owner: field, token: 'private-token-1', startedAt: time }]);
  assert.equal(state.calls.length, 2, 'no business credentials while locked');
});

test('iOS asks incrementally, keeps a visible indicator and forwards the first fresh result once', async () => {
  const { api, state, deliver } = harness('ios');
  state.firstFix = fix(time);
  await api.startShift(office, 8);
  await settle();
  assert.deepEqual(state.permissions, ['foreground', 'background']);
  assert.equal(state.options.showsBackgroundLocationIndicator, true);
  assert.equal(state.options.pausesUpdatesAutomatically, false);
  assert.equal(state.options.foregroundService, undefined);
  await deliver(fix(time));
  assert.equal(state.sends.length, 1);
  assert.equal(state.calls[0].options.expectedBusinessKey, office);
  state.background = false;
  assert.equal(await api.localShift(office), null);
  assert.equal(state.registered, false);
  assert.equal(state.store, null);
  assert.equal(state.sends.at(-1).body.action, 'stop');
});

test('denied permission or a hidden start never contacts the server or registers a task', async () => {
  for (const [platform, permission] of [['ios', 'foreground'], ['ios', 'background'], ['android', 'notifications'], ['android', null]]) {
    const { api, state } = harness(platform);
    if (permission) state[permission] = false;
    else state.app.currentState = 'background';
    await assert.rejects(api.startShift(office, 4));
    assert.equal(state.calls.length, 0);
    assert.equal(state.store, null);
    assert.equal(state.registered, false);
  }
});

test('a failed native registration rolls back the token and server shift', async () => {
  const { api, state } = harness();
  state.failRegistration = true;
  await assert.rejects(api.startShift(field, 4), /native failure/);
  assert.equal(state.registered, false);
  assert.equal(state.store, null);
  assert.deepEqual(state.sends[0].body, { action: 'stop', id: 'shift-1' });
});

test('expiry is enforced at every wake-up even while offline or stationary', async () => {
  for (const path of ['locked', 'foreground', 'stationary']) {
    const { api, state, deliver } = harness();
    await api.startShift(field, 1);
    state.clock += 3_600_000;
    state.offline = true;
    if (path === 'locked') { state.app.currentState = 'background'; await deliver(fix(state.clock)); }
    else if (path === 'stationary') await api.expireShift();
    else assert.equal(await api.localShift(field), null);
    assert.equal(state.registered, false);
    assert.equal(state.store, null);
    assert.equal(state.sends.length, 0);
  }
});

test('terminal responses revoke immediately, bad or disconnected points are discarded without replay', async () => {
  for (const status of [401, 403, 409, 410, 400, 503, 0]) {
    const { api, state, deliver } = harness();
    await api.startShift(field, 1);
    state.status = status;
    state.offline = !status;
    await deliver(fix(time));
    const retry = [400, 503, 0].includes(status);
    assert.equal(state.registered, retry);
    assert.equal(Boolean(state.store), retry);
    state.clock += 30_000;
    state.status = 200;
    state.offline = false;
    await deliver(fix(state.clock, 11));
    assert.equal(state.sends.length, retry ? 2 : 1);
    if (retry) assert.equal(state.sends.at(-1).body.accuracy, 11);
  }
});

test('stop removes the local token even offline, with scoped recovery for a remote shift', async () => {
  const { api, state, deliver } = harness();
  const active = await api.startShift(field, 1);
  state.offline = true;
  await api.stopShift(field, active.id);
  assert.equal(state.registered, false);
  assert.equal(state.store, null);
  await deliver(fix(time));
  assert.equal(state.sends.length, 1);
  assert.deepEqual(state.calls.at(-1).body, { action: 'stop', id: active.id });
  assert.equal(state.calls.at(-1).options.expectedBusinessKey, field);
  await api.stopShift(office, 'remote-shift');
  assert.deepEqual(state.calls.at(-1).body, { action: 'stop', id: 'remote-shift' });
  assert.equal(state.calls.at(-1).options.expectedBusinessKey, office);
});

test('an offline pending workspace can stop only the current device shift without account requests', async () => {
  for (const [platform, scope] of [['android', field], ['ios', office]]) {
    const { api, state, deliver } = harness(platform);
    const active = await api.startShift(scope, 4);
    await settle();
    const requests = state.calls.length;
    const permissions = [...state.permissions];
    state.offline = true;
    assert.deepEqual(await api.localShift(null), active);
    assert.equal(await api.stopShift(null, 'previous-shift'), 'changed');
    assert.equal(state.registered, true);
    assert.equal(state.sends.length, 0);
    assert.equal(await api.stopShift(null, active.id), 'device-only');
    assert.equal(state.registered, false);
    assert.equal(state.store, null);
    assert.equal(await api.localShift(null), null);
    await deliver(fix(time));
    assert.deepEqual(state.sends.map(item => item.body), [{ action: 'stop', id: active.id }]);
    assert.equal(state.calls.length, requests);
    assert.deepEqual(state.permissions, permissions);
  }
});

test('loading, business chooser and pending verification expose only a local stop control', async () => {
  const { api, state } = harness();
  await api.startShift(field, 1);
  await settle();
  let workspace;
  const slots = [];
  let position = 0, mounted = false;
  const jsx = (type, props) => ({ type, props });
  const dependencies = {
    'react/jsx-runtime': { jsx, jsxs: jsx },
    react: {
      useCallback: callback => callback,
      useRef: current => ({ current }),
      useEffect: effect => { if (!mounted) effect(); },
      useState(initial) {
        const i = position++;
        if (!(i in slots)) slots[i] = initial;
        return [slots[i], next => { slots[i] = next; }];
      },
    },
    'react-native': {
      StyleSheet: { create: styles => styles }, Platform: { OS: 'android' },
      AppState: { currentState: 'active', addEventListener: () => ({}) },
      DeviceEventEmitter: { addListener: () => ({}) }, Text: 'Text', View: 'View', Pressable: 'Pressable',
    },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' }, 'expo-router': { usePathname: () => '/work' },
    '@expo/vector-icons/MaterialCommunityIcons': {}, '@/lib/theme': { colours: {}, radius: {}, spacing: {} },
    '@/providers/app-provider': { useApp: () => workspace }, '@/components/team-presence': {},
    '@/components/shift-schedule-form': {}, '@/lib/shift-schedule': schedule, '@/components/field-button': {}, '@/lib/shift-location': api,
  };
  function component(name) {
    const compiled = ts.transpileModule(read('src/components/' + name + '.tsx'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    const exports = {};
    new Function('require', 'exports', 'requestAnimationFrame', compiled)(id => dependencies[id], exports, fn => fn());
    return exports;
  }
  const sharing = component('shift-sharing');
  dependencies['@/components/shift-sharing'] = sharing;
  const { BusinessBanner } = component('business-banner');
  function render() {
    position = 0;
    const wrapper = BusinessBanner();
    assert.equal(wrapper.type, sharing.ShiftSharing);
    assert.equal(wrapper.props.owner, null);
    const tree = wrapper.type(wrapper.props);
    mounted = true;
    return tree;
  }
  workspace = { user: null, loading: true, access: { status: 'checking' } };
  render(); await settle();
  const user = { localOwnerKey: field, businessName: 'Private company' };
  for (workspace of [
    { user, access: { status: 'pending' } },
    { user, choosingBusiness: true, access: { status: 'approved' } },
    { user: null, access: { status: 'signed_out' } },
  ]) {
    const tree = render();
    assert.doesNotMatch(JSON.stringify(tree), /Private company|private-token|Start sharing|Share location for/);
    assert.match(JSON.stringify(tree), /Stop sharing location/);
  }
  state.failDelete = true;
  render().props.children.props.children[1].props.onPress();
  await settle();
  assert.match(JSON.stringify(render()), /Could not verify the stop/);
  assert.equal(state.registered, false, 'native updates stop even if key deletion failed');
  state.failDelete = false;
  state.offline = true;
  render().props.children.props.children[1].props.onPress();
  await settle();
  assert.match(JSON.stringify(render()), /Sharing stopped on this phone/);
  assert.equal(state.calls.length, 1, 'only the initial approved start used the business API');
  assert.equal(state.store, null);
});

test('a late start is cancelled by logout and a late rejection cannot invalidate another business', async () => {
  const { api, state, deliver } = harness();
  let ready;
  state.holdStart = new Promise(resolve => { ready = resolve; });
  const starting = api.startShift(field, 1);
  await settle();
  await api.stopShiftOutside();
  ready();
  await assert.rejects(starting, /Keep this business open/);
  assert.deepEqual(state.sends[0].body, { action: 'stop', id: 'shift-1' });
  assert.equal(state.registered, false);

  await api.startShift(field, 4);
  await api.stopShiftOutside(field);
  assert.equal(state.registered, true);
  state.holdPoint = new Promise(resolve => { ready = resolve; });
  const old = deliver(fix(time));
  await settle();
  await api.stopShiftOutside(office);
  assert.equal(state.registered, false);
  const next = await api.startShift(office, 8);
  ready({ status: 403 });
  await old;
  assert.deepEqual(await api.localShift(office), next);
});

test('transient location errors do not fabricate fixes, revoked access and interrupted native tasks end sharing', async () => {
  for (const mode of ['revoked', 'interrupted']) {
    const { state, api } = harness('ios');
    await api.startShift(field, 4);
    await state.task({ error: { code: 'unavailable' } });
    assert.equal(state.sends.length, 0);
    if (mode === 'revoked') {
      state.foreground = false;
      await state.task({ error: { code: 'denied' } });
    } else {
      state.registered = false;
      assert.equal(await api.localShift(field), null);
    }
    assert.equal(state.registered, false);
    assert.equal(state.store, null);
    assert.deepEqual(state.sends[0].body, { action: 'stop', id: 'shift-1' });
  }
});

const monday = (h, m = 0, day = 4) => new Date(2027, 0, day, h, m).getTime();
const weekdays = { days: [1, 2, 3, 4, 5], start: 420, end: 1140, share: false, mileage: true };

test('local work week has inclusive starts, exclusive finishes and a same-day 12 hour limit', () => {
  const { shiftWindow, scheduleError, clockLabel } = schedule;
  assert.equal(clockLabel(0), '12:00 am');
  assert.equal(clockLabel(720), '12:00 pm');
  assert.equal(shiftWindow(weekdays, monday(6, 59)), null);
  assert.deepEqual(shiftWindow(weekdays, monday(7)), { day: 20270104, endsAt: monday(19) });
  assert.equal(shiftWindow(weekdays, monday(19)), null);
  assert.equal(shiftWindow(weekdays, monday(9, 0, 9)), null);
  for (const change of [{ end: 1141 }, { start: 1140 }, { days: [] }, { days: [7] },
    { days: [1, 1] }, { start: -1 }, { start: 421.5 }, { mileage: false }, { share: 'yes' }]) {
    assert.ok(scheduleError({ ...weekdays, ...change }));
    assert.equal(shiftWindow({ ...weekdays, ...change }, monday(8)), null);
  }
});

test('private mileage starts only in the approved foreground, works offline and never calls the fleet API', async () => {
  const { state, api, deliver } = harness();
  state.clock = monday(6);
  state.offline = true;
  assert.equal(await api.startScheduledShift(field), null);
  await api.setShiftSchedule(field, weekdays);
  assert.equal(await api.startScheduledShift(field), null);
  state.clock = monday(9);
  state.app.currentState = 'background';
  assert.equal(await api.startScheduledShift(field), null);
  state.app.currentState = 'active';
  assert.equal(await api.startScheduledShift(office), null);
  const first = await api.startScheduledShift(field);
  assert.equal(first.endsAt, monday(19));
  assert.equal(first.localOnly, true);
  assert.match(state.options.foregroundService.notificationTitle, /mileage/);
  state.clock += 10_000;
  await deliver(fix(state.clock));
  assert.deepEqual(state.trips[0], [field, first.mileageId, monday(9), monday(19), [fix(state.clock)]]);
  assert.equal(await api.stopShift(null, first.id), 'confirmed');
  assert.deepEqual(state.finished, [[field, first.mileageId]]);
  assert.equal((await api.scheduleStatus(field)).paused, true);
  assert.equal(await api.startScheduledShift(field), null);
  await api.setShiftSchedule(field, weekdays);
  const second = await api.startScheduledShift(field);
  assert.notEqual(first.id, second.id);
  state.clock = monday(19);
  await deliver(fix(state.clock));
  assert.equal(state.trips.length, 1);
  assert.equal(state.finished.length, 2);
  assert.equal(state.registered, false);
  assert.deepEqual(state.calls, []);
  assert.deepEqual(state.sends, []);
});

test('a sick day stays paused across restores, starts tomorrow, and logout cancels the schedule and reminders', async () => {
  const { state, api } = harness();
  state.clock = monday(6);
  await api.setShiftSchedule(field, weekdays);
  await api.setShiftSchedule(field, weekdays, true);
  state.clock = monday(10);
  await api.stopShiftOutside(field);
  assert.equal(await api.startScheduledShift(field), null);
  state.clock = monday(7, 0, 5);
  assert.equal((await api.scheduleStatus(field)).paused, false);
  assert.ok(await api.startScheduledShift(field));
  await api.stopShiftOutside(office);
  assert.equal(state.registered, false);
  assert.equal(state.plan, null);
  assert.equal(state.keep, office);
  assert.equal(state.reminders.at(-1)[0], null);
  await api.setShiftSchedule(office, weekdays);
  await api.setShiftSchedule(office, null);
  assert.equal(await api.startScheduledShift(office), null);
});

test('stopping an overlapping manual shift pauses today until explicitly re-enabled', async () => {
  for (const owner of [field, null]) {
    const { state, api } = harness();
    const plan = { ...weekdays, share: true };
    state.clock = monday(6);
    await api.setShiftSchedule(field, plan);
    const manual = await api.startShift(field, 4);
    state.clock = monday(8);
    await api.stopShift(owner, manual.id);
    assert.equal(state.registered, false);
    assert.deepEqual(await api.scheduleStatus(field), { plan, paused: true });
    assert.equal(await api.startScheduledShift(field), null);
    assert.equal(state.starts, 1);
    await api.setShiftSchedule(field, plan);
    assert.equal((await api.startScheduledShift(field)).endsAt, monday(19));
  }
});

test('manual revocation or interruption in scheduled hours cannot restart tracking until the next day', async () => {
  for (const cause of ['manager', 'permission', 'interrupted']) {
    const { state, api, deliver } = harness('ios');
    state.clock = monday(6);
    await api.setShiftSchedule(office, { ...weekdays, share: true });
    await api.startShift(office, 4);
    state.clock = monday(8);
    if (cause === 'manager') {
      state.status = 410;
      await deliver(fix(state.clock));
      state.status = 200;
    } else {
      if (cause === 'permission') state.background = false;
      else state.registered = false;
      assert.equal(await api.localShift(office), null);
      state.background = true;
    }
    assert.equal(state.registered, false);
    assert.equal(await api.startScheduledShift(office), null);
    assert.equal(state.starts, 1);
    state.clock = monday(8, 0, 5);
    assert.equal((await api.scheduleStatus(office)).paused, false);
    assert.ok(await api.startScheduledShift(office));
  }
});

test('a manual stop leaves a future window or a different business schedule untouched', async () => {
  for (const owner of [field, office]) {
    const { state, api } = harness();
    state.clock = monday(6);
    await api.setShiftSchedule(field, weekdays);
    const manual = await api.startShift(owner, 4);
    state.clock = owner === field ? monday(6, 45) : monday(8);
    await api.stopShift(owner, manual.id);
    assert.deepEqual(await api.scheduleStatus(field), { plan: weekdays, paused: false });
    state.clock = monday(9);
    assert.equal((await api.startScheduledShift(field)).localOnly, true);
  }
});

test('locked storage cannot leave the service running or lose an overlapping manual stop', async () => {
  for (const failure of ['failRead', 'failPlanWrite', 'failDelete']) {
    const { state, api, deliver } = harness();
    state.clock = monday(6);
    await api.setShiftSchedule(field, { ...weekdays, share: true });
    const manual = await api.startShift(field, 4);
    state.clock = monday(8);
    state[failure] = true;
    await assert.rejects(api.stopShift(field, manual.id), /locked/);
    assert.equal(state.registered, false);
    state[failure] = false;
    assert.equal(await api.startScheduledShift(field), null);
    await deliver(fix(state.clock));
    assert.equal(state.sends.some(item => item.body.action === 'point'), false);
    assert.equal(await api.localShift(field), null);
    assert.equal((await api.scheduleStatus(field)).paused, true);
    assert.equal(await api.startScheduledShift(field), null);
  }
});

test('scheduled sharing has a hard cutoff, no duplicate start, and manager revocation stops both channels today', async () => {
  const { state, api, deliver } = harness('ios');
  state.clock = monday(9, 45);
  await api.setShiftSchedule(office, { ...weekdays, share: true });
  const starts = await Promise.all([api.startScheduledShift(office), api.startScheduledShift(office)]);
  assert.equal(starts.filter(Boolean).length, 1);
  assert.equal(state.calls.length, 1);
  assert.deepEqual(state.calls[0].body, { action: 'start', consent: true, endsAt: monday(19) });
  await deliver(fix(state.clock));
  state.clock += 5_000;
  await deliver(fix(state.clock));
  assert.equal(state.trips.length, 2);
  assert.equal(state.sends.length, 1);
  state.status = 410;
  state.clock += 31_000;
  await deliver(fix(state.clock));
  assert.equal(state.registered, false);
  assert.equal(state.finished.length, 1);
  assert.equal(await api.startScheduledShift(office), null);
});

test('permission denial, interrupted tracking and a late network response cannot restart tracking silently', async () => {
  const { state, api } = harness();
  state.clock = monday(10);
  state.foreground = false;
  await assert.rejects(api.setShiftSchedule(field, weekdays), /Allow location/);
  assert.equal(state.plan, null);
  state.foreground = true;
  await api.setShiftSchedule(field, weekdays);
  await api.startScheduledShift(field);
  state.registered = false;
  assert.equal(await api.localShift(field), null);
  assert.equal(await api.startScheduledShift(field), null);
  await api.setShiftSchedule(field, { ...weekdays, share: true, mileage: false });
  let release;
  state.holdStart = new Promise(resolve => { release = resolve; });
  const started = api.startScheduledShift(field);
  await settle();
  await api.setShiftSchedule(field, null);
  release();
  await assert.rejects(started, /Keep this business open/);
  assert.deepEqual(state.sends.at(-1).body, { action: 'stop', id: 'shift-1' });
  assert.equal(state.registered, false);
});
