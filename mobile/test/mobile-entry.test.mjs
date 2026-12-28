import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';
import * as schedule from '../src/lib/schedule.ts';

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

test('the two sign-in choices precede the fields, clear secrets when switching and do not share form state', () => {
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
    '@/lib/schedule': schedule,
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
  session.openingJobs = [
    { id: '1', title: 'Boiler inspection', workNumber: 'TLJ-1', stage: 'scheduled', scheduledStart: '2027-01-03' },
    { id: '2', title: 'Another day', workNumber: 'TLJ-2', stage: 'scheduled', scheduledStart: '2027-01-04' },
  ];
  const transition = render();
  assert.ok(transition.some(n => n.props.children === 'Boiler inspection'));
  assert.ok(!transition.some(n => n.props.children === 'Another day'));
  assert.equal(transition.find(n => n.type === 'Redirect').props.href, '/(tabs)/work');
  session.access.status = 'checking';
  assert.ok(!render().some(n => n.props.children === 'Boiler inspection'));
});
