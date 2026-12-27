import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as jsx from 'react/jsx-runtime';
import ts from 'typescript';

import * as office from '../src/lib/office.ts';

const source = readFileSync(new URL('../src/app/business.tsx', import.meta.url), 'utf8');
const script = ts.transpileModule(source, { compilerOptions: {
  jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
} }).outputText;
function descendants(element) {
  if (Array.isArray(element)) return element.flatMap(descendants);
  return element?.props ? [element, ...descendants(element.props.children)] : [];
}

async function mount(access) {
  const state = [], requests = [];
  let cursor, focus, effect, listener, row;
  const deps = {
    'react/jsx-runtime': jsx,
    react: {
      useState(value) {
        const index = cursor++;
        if (!(index in state)) state[index] = value;
        return [state[index], update => { state[index] = typeof update === 'function' ? update(state[index]) : update; }];
      },
      useCallback: value => value, useEffect: callback => { effect = callback; },
    },
    'expo-router': { useFocusEffect: callback => { focus = callback; } },
    'react-native': { AppState: { currentState: 'active', addEventListener(_name, callback) { listener = callback; return { remove() {} }; } },
      Pressable: 'press', View: 'view', Text: 'text' },
    '@/providers/app-provider': { useApp: () => ({ jobs: [], sync: { online: true } }) },
    '@/lib/office': office, '@/lib/theme': { colours: {} },
    '@/components/office-controls': { Choice: 'tab', styles: {} }, '@/components/field-button': { FieldButton: 'button' },
    '@/lib/use-business-api': { useBusinessApi: () => async path => {
      requests.push(path);
      return { access, items: [row], pagination: { hasNext: false } };
    } },
  };
  const { Office, Records } = new Function('require', 'exports', script + '\nreturn { Office, Records };')(id => deps[id] || {}, {});
  const render = () => { cursor = 0; return descendants(Office({ owner: false, memberId: access.memberId, name: 'Example' })); };
  const records = () => render().find(element => element.type === Records);
  const tick = () => new Promise(resolve => setImmediate(resolve));
  render(); focus(); await tick();
  return {
    render, records, requests, lock: () => listener('background'),
    async rows(tab, item) {
      render().find(element => element.type === 'tab' && element.props.label === tab).props.onPress();
      const props = records().props;
      const start = cursor;
      row = item;
      Records(props); effect(); await tick(); cursor = start;
      return descendants(Records(props));
    },
  };
}
const actor = { isOwner: false, memberId: 'worker', permissions: {
  jobScope: 'own', canViewQuotes: true, canSearchCustomers: true, canViewCustomers: true,
} };

test('customers and quotes hand off just the job number to scoped search and clear it when locked', async () => {
  const workNumber = 'TL-123';
  for (const [tab, item] of [['Customers', { customerNumber: 'C1', latestJobNumber: workNumber, displayName: 'Private' }],
    ['Quotes', { quoteNumber: 'Q1', workNumber, title: 'Example', status: 'accepted', totalCents: null }]]) {
    const screen = await mount(actor);
    const row = await screen.rows(tab, { ...item, id: 'private' });
    const shortcut = row.find(el => ['button', 'press'].includes(el.type) && JSON.stringify(el.props.children).includes('Find '));
    shortcut.props.onPress();
    const linked = screen.records().props;
    assert.equal(linked.register, 'jobs');
    assert.equal(linked.search, workNumber);
    assert.equal(screen.requests.length, 2);
    screen.lock();
    assert.equal(screen.records(), undefined);
  }
});

test('only team managers see Team and Locate team, and protected quotes have no job or quote shortcut', async () => {
  const tabs = screen => screen.render().filter(el => el.type === 'tab').map(el => el.props.label);
  const worker = await mount(actor);
  assert.deepEqual(tabs(worker), ['Jobs', 'Customers', 'Quotes', 'More tools']);
  assert.deepEqual(tabs(await mount({ ...actor, canManageTeam: true })),
    ['Jobs', 'Customers', 'Quotes', 'Team', 'Locate team', 'More tools']);
  const row = await worker.rows('Quotes', { id: 'two', quoteNumber: 'Q2', workNumber: 'TL-2', title: 'Protected job', status: 'draft', totalCents: null });
  assert.doesNotMatch(JSON.stringify(row), /Find job|Open quote/);
});
