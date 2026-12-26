import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import * as locations from '../src/lib/locate-team.ts';

const { readTeamLocations, expireTeamLocations, teamDirections } = locations;
const now = 1_800_000_000_000;
const point = { lat: -37.81, lng: 144.96, accuracy: 6, capturedAt: now - 30_000 };
const share = { id: 'a', name: 'Alex', crew: 'West', vehicle: null, endsAt: now + 900_000, expiresAt: now + 900_000, point };
const state = { manager: true, now, mine: null, shares: [share] };
const parse = shares => readTeamLocations({ ...state, shares }, now, now);

test('only a server-confirmed manager can receive locations and shift controls', () => {
  for (const manager of [false, 'true', undefined, 1]) {
    assert.throws(() => readTeamLocations({ ...state, manager }, now, now));
  }
  for (const row of [null, { ...share, id: '' }, { ...share, name: {} }, { ...share, endsAt: NaN }]) {
    assert.throws(() => parse([row]));
  }
  assert.deepEqual(parse([]), []);
  const [mine] = readTeamLocations({ ...state, mine: { id: 'a' } }, now, now);
  assert.equal(mine.own, true);
  const url = new URL(teamDirections(mine, now));
  assert.equal(url.origin, 'https://www.google.com');
  assert.deepEqual([...url.searchParams], [['api', '1'], ['destination', '-37.81,144.96']]);
});

test('missing, old, inaccurate or malformed GPS fixes never become directions', () => {
  for (const update of [{ lat: NaN }, { lng: -181 }, { lat: 91 }, { lat: 0, lng: 0 }, { lat: '1&destination=x' },
    { accuracy: 151 }, { accuracy: Infinity }, { accuracy: 0 }, { capturedAt: now - 120_000 }, { capturedAt: now + 15_001 }, null]) {
    const [waiting] = parse([{ ...share, point: update && { ...point, ...update } }]);
    assert.equal(waiting.point, null);
    assert.equal(teamDirections(waiting, now), null);
  }
  const [vehicle] = parse([{ ...share, vehicle: 'Van', point: { ...point, accuracy: null } }]);
  assert.ok(teamDirections(vehicle, now));
});

test('server time controls freshness despite client clock skew, network latency or a late tap', () => {
  const local = now - 3600_000;
  const shifts = readTeamLocations(state, local, local + 2000);
  assert.ok(teamDirections(shifts[0], local + 89_999));
  assert.equal(teamDirections(shifts[0], local + 90_000), null);
  assert.equal(expireTeamLocations(shifts, local + 90_000)[0].point, null);
  assert.equal(readTeamLocations(state, local, local + 90_000)[0].point, null);
  assert.deepEqual(expireTeamLocations(shifts, local + 900_000), []);
  assert.deepEqual(parse([{ ...share, endsAt: now }, { ...share, expiresAt: now }]), []);
  const [short] = parse([{ ...share, expiresAt: now + 2000 }]);
  assert.equal(teamDirections(short, now + 2000), null);
});

const source = readFileSync(new URL('../src/components/locate-team.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
} }).outputText;
const settle = () => new Promise(resolve => setImmediate(resolve));

function screen() {
  const workspace = { user: { localOwnerKey: 'office', authMode: 'firebase' }, access: { status: 'approved' }, sync: { online: true } };
  const calls = [], slots = [], effects = [], timers = new Map(), ownStops = [];
  let index, listener, tree;
  const react = {
    useState(initial) {
      const i = index++;
      if (!(i in slots)) slots[i] = initial;
      return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }];
    },
    useRef(initial) { return slots[index++] ||= { current: initial }; },
    useCallback(fn) { return fn; },
    useEffect(fn, deps) {
      const i = index++;
      if (!effects[i] || deps.some((dep, j) => dep !== effects[i].deps[j])) {
        effects[i]?.cleanup?.();
        effects[i] = { cleanup: fn(), deps };
      }
    },
  };
  const app = { currentState: 'active', addEventListener: (_, fn) => { listener = fn; return { remove() {} }; } };
  const jsx = (type, props) => ({ type, props });
  const request = (path, init) => new Promise(resolve => calls.push({ path, init, resolve }));
  const deps = {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx }, 'expo-router': { useFocusEffect: fn => react.useEffect(fn, []) },
    'react-native': { View: 'View', Text: 'Text', AppState: app, StyleSheet: { create: x => x } },
    '@/lib/theme': { colours: {}, spacing: {}, radius: {} }, '@/components/field-button': { FieldButton: 'button' },
    '@/providers/app-provider': { useApp: () => workspace }, '@/lib/use-business-api': { useBusinessApi: () => request },
    '@/lib/locate-team': locations, '@/lib/shift-location': { stopShift: async (...args) => ownStops.push(args) },
  };
  const exports = {};
  new Function('require', 'exports', 'setTimeout', 'clearTimeout', compiled)(id => deps[id], exports,
    (fn, ms) => { timers.set(fn, ms); return fn; }, fn => timers.delete(fn));
  function render() {
    index = 0;
    const node = exports.LocateTeam();
    tree = typeof node?.type === 'function' ? node.type(node.props) : node;
    effects.splice(index).forEach(effect => effect.cleanup?.());
    return JSON.stringify(tree);
  }
  function nodes(node) {
    if (!node || typeof node !== 'object') return [];
    return Array.isArray(node) ? node.flatMap(nodes) : [node, ...nodes(node.props?.children)];
  }
  return { workspace, render, calls, ownStops, timers,
    press(label) { nodes(tree).find(n => n.type === 'button' && n.props.children === label).props.onPress(); },
    background() { app.currentState = 'background'; listener('background'); render(); },
  };
}

test('field PIN, pending approval, switching, offline or background access cannot load or retain positions', async () => {
  const h = screen();
  h.workspace.user.authMode = 'field_pin'; h.render(); h.render();
  h.workspace.user.authMode = 'firebase'; h.workspace.access.status = 'pending'; h.render();
  h.workspace.access.status = 'approved'; h.workspace.choosingBusiness = true; h.render();
  h.workspace.choosingBusiness = false; h.workspace.sync.online = false; h.render();
  assert.equal(h.calls.length, 0);
  h.workspace.sync.online = true; h.render();
  assert.equal(h.calls[0].path, '/api/trade-fleet');
  h.background();
  assert.ok(h.calls[0].init.signal.aborted);
  h.calls[0].resolve(state); await settle();
  assert.equal(h.timers.size, 0);
  assert.doesNotMatch(h.render(), /Alex/);
});

test('manager must confirm a stop, then the list refreshes and never posts coordinates', async () => {
  const h = screen();
  h.render(); h.render();
  h.calls[0].resolve(state); await settle();
  assert.match(h.render(), /Alex/);
  assert.ok([...h.timers.values()].includes(15_000));
  h.press('Stop sharing'); h.render(); h.press('Cancel'); h.render();
  assert.equal(h.calls.length, 1);
  h.press('Stop sharing'); h.render(); h.press('Confirm stop'); h.render();
  assert.equal(h.calls[1].init.method, 'POST');
  assert.deepEqual(JSON.parse(h.calls[1].init.body), { action: 'stop', id: share.id });
  h.calls[1].resolve({}); await settle(); h.render();
  h.calls[2].resolve({ ...state, shares: [] }); await settle();
  assert.match(h.render(), /Nobody is sharing/);
  h.background(); assert.equal(h.timers.size, 0);
});

test('own shift stop uses the local task cleanup path', async () => {
  const h = screen();
  h.render(); h.render(); h.calls[0].resolve({ ...state, mine: { id: 'a' } }); await settle(); h.render();
  h.press('Stop sharing'); h.render(); h.press('Confirm stop'); await settle(); h.render();
  assert.deepEqual(h.ownStops, [['office', 'a']]);
  assert.ok(h.calls.every(call => !call.init.method));
});
