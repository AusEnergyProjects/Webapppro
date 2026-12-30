import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';

function load(path, dependencies) {
  const source = readFileSync(new URL('../src/' + path, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { fileName: path, compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } });
  const exports = {};
  new Function('require', 'exports', compiled.outputText)(id => {
    assert.ok(Object.hasOwn(dependencies, id), id);
    return dependencies[id];
  }, exports);
  return exports;
}

test('only an approved, selected workspace opens directly on the tab stack', () => {
  let hidden, changeState;
  const session = { user: { localOwnerKey: 'sample' }, access: { status: 'approved' }, loading: false, choosingBusiness: false };
  const { default: Root } = load('app/_layout.tsx', {
    'react/jsx-runtime': jsx, react: { lazy: () => 'Creditex',
      useState: initial => [hidden ?? initial(), value => { hidden = value; }], useEffect: effect => effect() },
    'react-native': { View: 'View', Platform: { OS: 'android' },
      AppState: { currentState: 'active', addEventListener: (_, listener) => { changeState = listener; return { remove() {} }; } } },
    'expo-router': { Stack: { Screen: 'Screen', Protected: 'Protected' } }, 'expo-status-bar': {},
    '@/lib/background': {}, '@/lib/shift-location': {}, '@/lib/notifications': {}, '@/lib/theme': { colours: {} },
    '@/components/dashboard-app-update': {}, '@/components/business-banner': {}, '@/components/notification-navigation': {},
    '@/providers/app-provider': { useApp: () => session }, '@/providers/native-team-call-provider': {},
    '@/components/work-time-tracking': {}, '@/providers/native-workspace-provider': { useNativeWorkspace: () => ({ workspace: 'trade' }) },
  });
  const surface = () => Root().props.children.props;
  const workspace = surface().children.props.children.type();
  assert.equal(surface().style.opacity, 1);
  for (const state of ['inactive', 'background']) {
    changeState(state);
    assert.equal(surface().style.opacity, 0);
    assert.equal(surface().pointerEvents, 'none');
    assert.equal(surface().accessibilityElementsHidden, true);
    assert.equal(surface().importantForAccessibility, 'no-hide-descendants');
  }
  changeState('active');
  assert.equal(surface().style.opacity, 1);
  assert.equal(surface().pointerEvents, 'auto');
  const navigation = workspace.props.children.props.children.props.children.type;
  const routes = () => navigation().props.children.at(-1).props.children
    .filter(group => group.props.guard).flatMap(group => [group.props.children].flat()).map(route => route.props.name);
  assert.equal(routes()[0], '(tabs)');
  assert.equal(routes().includes('index'), false);
  const approved = { ...session };
  for (const blocked of [{ user: null }, { loading: true }, { choosingBusiness: true },
    { access: { status: 'checking' } }, { access: { status: 'denied' } }]) {
    Object.assign(session, approved, blocked);
    assert.deepEqual(routes(), ['index']);
  }
});

test('a PIN user is warned about losing local work and needing another PIN, cancel does not log out', () => {
  const alerts = [];
  const { confirmSignOut } = load('lib/confirm-sign-out.ts', {
    'react-native': { Alert: { alert: (...args) => alerts.push(args) } },
  });
  let signedOut = 0;
  for (const authMode of ['field_pin', 'firebase']) {
    confirmSignOut({ authMode }, () => signedOut++);
    const [, warning, actions] = alerts.at(-1);
    assert.match(warning, /offline work/);
    assert.equal(warning.includes('new PIN'), authMode === 'field_pin');
    assert.equal(actions[0].style, 'cancel');
    actions[0].onPress?.();
    assert.equal(signedOut, 0);
    assert.equal(actions[1].style, 'destructive');
  }
  alerts[1][2][1].onPress();
  assert.equal(signedOut, 1);
});

test('the two sign-in choices precede the fields, clear secrets when switching and do not share form state', async () => {
  let i = 0;
  const state = [];
  const session = { loading: false, user: null, sync: { online: true }, access: { status: 'signed_out' },
    openingDay: null, setOpeningDay: day => { session.openingDay = day; } };
  const { default: Login } = load('app/index.tsx', {
    'react/jsx-runtime': jsx, react: { useState(value) {
      const key = i++;
      if (!(key in state)) state[key] = value;
      return [state[key], next => { state[key] = next; }];
    }, useRef: () => ({ current: null }) },
    'react-native': { StyleSheet: { create: styles => styles }, Keyboard: { dismiss() {} },
      View: 'View', Text: 'Text', TextInput: 'Input', Pressable: 'Pressable', Image: 'Image' },
    'expo-application': {}, 'expo-router': { Redirect: 'Redirect' }, '@expo/vector-icons/MaterialCommunityIcons': {},
    '@/components/schedule-week': { ScheduleWeek: 'Calendar' },
    '@/components/authenticator-challenge': { AuthenticatorChallenge: 'Challenge' },
    '@/lib/authenticator-sign-in': { beginEmailSignIn: async () => ({ hints: [{ factorId: 'totp', uid: 'factor' }] }) },
    '@/components/screen': { Screen: 'Screen' }, '@/components/field-button': { FieldButton: 'Button' },
    '@/lib/auth': {}, '@/lib/config': {}, '@/lib/updates': {}, '@/lib/confirm-sign-out': {},
    '@/lib/theme': { colours: {}, spacing: {}, radius: {} }, '../../assets/images/icon.png': {},
    '@/providers/native-workspace-provider': { useNativeWorkspace: () => ({}) },
    '@/providers/app-provider': { useApp: () => session },
  });
  function walk(element) {
    if (Array.isArray(element)) return element.flatMap(walk);
    if (!element?.props) return [];
    return [element, ...walk(element.props.children)];
  }
  const render = () => { i = 0; return walk(Login()); };
  const inputs = () => render().filter(node => node.type === 'Input').map(node => node.props);
  const tabs = () => render().filter(node => node.props.accessibilityRole === 'tab');
  assert.deepEqual(tabs().map(tab => tab.props.children.props.children), ['Field PIN', 'Business email']);
  assert.ok(render().findIndex(node => node.props.accessibilityRole === 'tab') < render().findIndex(node => node.type === 'Input'));
  assert.deepEqual(inputs().map(input => input.testID), ['field-name', 'field-pin']);
  inputs()[0].onChangeText('Sam');
  inputs()[1].onChangeText('00123a45');
  assert.equal(inputs()[1].value, '001234');
  tabs()[1].props.onPress();
  assert.deepEqual(inputs().map(input => input.accessibilityLabel), ['Work email', 'Password']);
  assert.equal(inputs()[1].secureTextEntry, true);
  inputs()[1].onChangeText('synthetic');
  tabs()[0].props.onPress();
  assert.deepEqual(inputs().map(input => input.value), ['Sam', '']);
  tabs()[1].props.onPress();
  assert.equal(inputs()[1].value, '');
  inputs()[0].onChangeText('someone@example.test');
  inputs()[1].onChangeText('temporary');
  render().find(node => node.type === 'Button' && node.props.children === 'Sign in').props.onPress();
  await new Promise(resolve => setImmediate(resolve));
  const challenge = render().find(node => node.type === 'Challenge');
  assert.equal(challenge.props.resolver.hints[0].uid, 'factor');
  assert.deepEqual(tabs(), []);
  assert.deepEqual(inputs(), []);
  assert.equal(render().some(node => node.type === 'Redirect'), false);
  challenge.props.close();
  assert.equal(inputs()[1].value, '');
  session.loading = true;
  const opening = render()[0];
  assert.equal(opening.props.day, null);
  opening.props.selectDay(new Date(2027, 0, 3));
  session.loading = false;
  session.user = { displayName: 'Example team member' };
  session.access.status = 'checking';
  assert.equal(render()[0].type, opening.type);
  session.access.status = 'denied';
  assert.equal(render().some(node => node.type === 'Redirect'), false);
  session.access.status = 'approved';
  assert.equal(render()[0].props.href, '/(tabs)/work');
  assert.deepEqual(session.openingDay, new Date(2027, 0, 3));
});
