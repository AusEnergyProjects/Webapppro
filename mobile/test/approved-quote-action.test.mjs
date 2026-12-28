import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as jsx from 'react/jsx-runtime';
import ts from 'typescript';

const source = readFileSync(new URL('../src/components/approved-quote-action.tsx', import.meta.url), 'utf8');
const code = ts.transpileModule(source, { compilerOptions: {
  jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
} }).outputText;
const tick = () => new Promise(resolve => setImmediate(resolve));
const job = { id: 'job', assigneeMemberId: 'worker', stage: 'scheduled' };
const sample = { id: 'approval', quoteNumber: 'Q-7', versionNumber: 1, expiresAt: new Date(Date.now() + 600000).toISOString() };
function flatten(node) {
  if (Array.isArray(node)) return node.flatMap(flatten);
  return node?.props ? [node, ...flatten(node.props.children)] : [];
}
function mount() {
  const state = [], requests = [];
  const app = { user: { memberId: 'worker', ownerId: 'owner', localOwnerKey: 'sample', authMode: 'field_pin' },
    businesses: [], sync: { online: true }, access: { status: 'approved' } };
  let cursor, focus, listener, approval = sample, idle;
  const deps = {
    'react/jsx-runtime': jsx,
    react: {
      useState(value) {
        const index = cursor++;
        if (!(index in state)) state[index] = value;
        return [state[index], update => { state[index] = update; }];
      },
      useCallback: value => value,
    },
    'expo-router': { useFocusEffect: callback => { focus = callback; } },
    'react-native': { AppState: { currentState: 'active', addEventListener(_name, callback) { listener = callback; return { remove() {} }; } },
      StyleSheet: { create: value => value }, View: 'view', Text: 'text' },
    '@/providers/app-provider': { useApp: () => app },
    '@/lib/theme': { colours: {}, spacing: {} },
    '@/components/field-button': { FieldButton: 'button' },
    '@/lib/use-business-api': { useBusinessApi: () => async (path, init) => {
      requests.push({ path, init });
      return init.body ? { ok: true } : { approval };
    } },
  };
  const exports = {};
  new Function('require', 'exports', 'requestIdleCallback', 'cancelIdleCallback', code)(
    key => deps[key], exports, callback => { idle = callback; return 1; }, () => { idle = undefined; });
  const container = changes => exports.ApprovedQuoteAction({ job: { ...job, ...changes } });
  const child = container();
  const render = () => { cursor = 0; return flatten(child.type(child.props)); };
  render();
  const cleanup = focus();
  return { app, container, render, requests, cleanup,
    change: state => listener(state), grant: next => { approval = next; },
    load: async () => { idle?.(); await tick(); },
    press: label => render().find(node => node.type === 'button' && node.props.children === label).props.onPress(),
  };
}

test('no action for protected, manual, unassigned, signed-out, offline or unverified contexts', () => {
  const ui = mount();
  for (const overrides of [{ protectedJob: true }, { fieldLane: 'creditex_manual' }, { stage: 'cancelled' }, { assigneeMemberId: 'other' }]) {
    assert.equal(ui.container(overrides), null);
  }
  ui.app.choosingBusiness = true;
  assert.equal(ui.container(), null);
  ui.app.choosingBusiness = false;
  ui.app.sync.online = false;
  assert.equal(ui.container(), null);
  ui.app.sync.online = true;
  ui.app.access.status = 'checking';
  assert.equal(ui.container(), null);
  ui.app.access.status = 'approved';
  ui.app.user = null;
  assert.equal(ui.container(), null);
  assert.equal(ui.requests.length, 0);
});

test('approval load is deferred, confirmation is explicit, and no editable quote or recipient is posted', async () => {
  const ui = mount();
  assert.equal(ui.requests.length, 0);
  assert.deepEqual(ui.render(), []);
  await ui.load();
  assert.equal(ui.requests[0].path, '/api/trade-quotes?approval=mine&workOrderId=job');
  ui.press('Send approved quote');
  ui.press('Cancel');
  assert.equal(ui.requests.length, 1);
  ui.press('Send approved quote');
  ui.press('Confirm email to saved recipient');
  await tick();
  assert.deepEqual(JSON.parse(ui.requests[1].init.body), {
    action: 'send_approved_quote', workOrderId: 'job', approvalId: 'approval', consentConfirmed: true,
  });
  assert.equal(ui.render().some(item => item.type === 'button'), false);
  assert.match(ui.render()[0].props.children, /submitted for delivery/);
});

test('background hides the grant immediately and return rechecks access including expiry and revocation', async () => {
  const ui = mount();
  await ui.load();
  ui.press('Send approved quote');
  ui.change('background');
  assert.deepEqual(ui.render(), []);
  ui.grant(null);
  ui.change('active');
  await ui.load();
  assert.deepEqual(ui.render(), []);
  ui.grant({ ...sample, expiresAt: '2020-02-01' });
  ui.change('active');
  await ui.load();
  assert.deepEqual(ui.render(), []);
  ui.cleanup();
  assert.equal(ui.requests.length, 3);
  assert.ok(ui.requests.every(item => item.init.signal.aborted));
});
