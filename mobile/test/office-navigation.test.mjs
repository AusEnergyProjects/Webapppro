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

const commercial = ts.transpileModule(readFileSync(new URL('../src/components/field-commercial-workspace.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

// Keep both the workspace and its editor mounted, as they are when the phone locks.
function documentScreen(kind) {
  const hooks = [], calls = [];
  let cursor, listener, confirm, tree;
  const app = { currentState: 'active', addEventListener(_, callback) { listener = callback; return { remove() {} }; } };
  const react = {
    useState(initial) {
      const i = cursor++;
      if (!(i in hooks)) hooks[i] = typeof initial === 'function' ? initial() : initial;
      return [hooks[i], update => { hooks[i] = typeof update === 'function' ? update(hooks[i]) : update; }];
    },
    useCallback(fn, deps) {
      const i = cursor++;
      if (!hooks[i] || deps.some((value, j) => hooks[i].deps[j] !== value)) hooks[i] = { fn, deps };
      return hooks[i].fn;
    },
    useEffect(fn, deps) {
      const i = cursor++;
      if (!hooks[i] || deps.some((value, j) => hooks[i].deps[j] !== value)) {
        hooks[i]?.cleanup?.();
        hooks[i] = { cleanup: fn(), deps };
      }
    },
  };
  const request = (path, init) => new Promise((resolve, reject) => calls.push({ path, init, resolve, reject }));
  const deps = {
    react, 'react/jsx-runtime': jsx,
    'expo-router': { useFocusEffect: fn => react.useEffect(fn, [fn]), useNavigation: () => ({}) },
    'expo-router/react-navigation': { usePreventRemove() {} },
    'react-native': { AppState: app, View: 'view', Text: 'text', StyleSheet: { create: x => x },
      Alert: { alert(_, message, buttons) { confirm = buttons.find(button => button.text === 'Confirm and send')?.onPress; } } },
    '@/lib/theme': { colours: {}, radius: {}, spacing: {} },
    '@/lib/use-business-api': { useBusinessApi: () => request },
    '../../../src/lib/trade-quote': { defaultTradeQuoteTotal: total => total, overallTradeQuoteDiscountKind: () => null,
      persistedOverallDiscountUnitPrice: () => '5.00' },
    './field-button': { FieldButton: 'button' }, './field-select': { FieldSelect: 'select' },
  };
  const exports = {};
  new Function('require', 'exports', commercial)(id => deps[id], exports);
  function render(workOrderId = 'sample', selected = kind) {
    cursor = 0;
    const element = exports.FieldCommercialWorkspace({ workOrderId, workNumber: 'TL-123', selected, online: true });
    tree = element.type(element.props);
    return JSON.stringify(tree);
  }
  const settle = async () => { await new Promise(resolve => setImmediate(resolve)); return render(); };
  return {
    calls, render, confirm: () => confirm(),
    state(value) { app.currentState = value; listener(value); return render(); },
    async reply(value) {
      const call = calls.at(-1);
      if (value instanceof Error) call.reject(value); else call.resolve(value);
      return settle();
    },
    press(label) { descendants(tree).find(n => n.type === 'button' && [].concat(n.props.children).join('') === label).props.onPress(); },
    edit() { descendants(tree).find(n => n.props.label === 'Description').props.onChange('Private unsaved line'); return render(); },
  };
}

const grants = { permissions: { canViewQuotes: true, canManageQuotes: true, canSendQuotes: true, canViewInvoices: true, canManageInvoices: true } };
const savedQuote = { access: grants.permissions, authorisedEmails: ['sample@example.test'], quote: {
  quoteNumber: 'Q-private', currentVersionNumber: 1, versions: [{ id: 'draft', versionNumber: 1, status: 'draft', updatedAt: 'v1',
    customerEmail: 'sample@example.test', items: [{ description: 'Private quote line', quantityMilli: 1000 }], totalCents: 500 }],
} };
const savedInvoice = { access: grants.permissions, invoice: { id: 'invoice', invoiceNumber: 'I-private', revision: 1,
  canCorrect: true, lines: [{ description: 'Private invoice line', unitPriceCentsExGst: 500 }], totalCents: 500 } };

test('switching the job, document kind or retry attempt starts with a new access check', async () => {
  for (const target of [['other', 'quote'], ['sample', 'invoice'], ['sample', 'quote']]) {
    const h = documentScreen('quote');
    h.render(); await h.reply(grants); await h.reply(savedQuote);
    if (target[0] === 'sample' && target[1] === 'quote') h.press('Reload saved record');
    assert.doesNotMatch(h.render(...target), /TL-123|Q-private|Private quote line/);
    assert.equal(h.calls.at(-1).path, '/api/field/access');
    assert.ok(h.calls[1].init.signal.aborted);
  }
});

test('commercial documents stay hidden on lock, revoked access and reassignment, including late replies and send confirmations', async () => {
  const h = documentScreen('quote');
  const hidden = text => assert.doesNotMatch(text, /TL-123|Q-private|Private quote line|sample@example|Review and send saved|Save draft/);
  hidden(h.render());
  assert.equal(h.calls[0].path, '/api/field/access');
  hidden(await h.reply(grants));
  assert.equal(h.calls[1].path, '/api/trade-quotes?workOrderId=sample');
  assert.match(await h.reply(savedQuote), /Q-private/);
  h.press('Review and send saved quote');
  hidden(h.state('background'));
  assert.ok(h.calls[1].init.signal.aborted);
  hidden(h.state('active'));
  hidden(await h.reply(grants));
  const pending = h.calls.at(-1);
  hidden(h.state('inactive'));
  hidden(h.state('active'));
  pending.resolve(savedQuote);
  assert.match(await h.reply({ permissions: { canViewQuotes: false } }), /no longer have access/);
  hidden(h.render());
  h.confirm();
  assert.equal(h.calls.length, 5);
  h.state('background'); h.state('active');
  hidden(await h.reply(grants));
  const revoked = await h.reply(new Error('This job is no longer assigned to you.'));
  hidden(revoked);
  assert.match(revoked, /no longer assigned/);
});

test('unsaved quote and invoice edits survive rechecks only against an authorised unchanged document', async () => {
  for (const [kind, saved] of [['quote', savedQuote], ['invoice', savedInvoice]]) {
    const h = documentScreen(kind);
    h.render(); await h.reply(grants); await h.reply(saved);
    assert.match(h.edit(), /Private unsaved line/);
    assert.doesNotMatch(h.state('background'), /Private unsaved line/);
    h.state('active');
    assert.doesNotMatch(await h.reply(new Error('Access check unavailable')), /Private unsaved line/);
    h.press('Check commercial access'); h.render();
    assert.doesNotMatch(await h.reply(grants), /Private unsaved line/);
    assert.match(await h.reply(saved), /Private unsaved line/);
    h.state('background'); h.state('active'); await h.reply(grants);
    const newer = structuredClone(saved);
    if (kind === 'quote') newer.quote.versions[0].updatedAt = 'v2';
    else newer.invoice.revision++;
    const changed = await h.reply(newer);
    assert.doesNotMatch(changed, /Private unsaved line|Save draft/);
    assert.match(changed, /Discard edits and reload/);
  }
});
