import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/app/(tabs)/sync.tsx', import.meta.url), 'utf8');
const output = ts.transpileModule(source, { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
} }).outputText;
const job = { id: 'job', fieldLane: 'trade_team', workNumber: 'J-15', complianceIntents: [{ id: 'intent', activityTitle: 'Heat pump' }],
  forms: [{ id: 'form', revision: 7 }] };
const action = { id: 'old', status: 'conflict', field_lane: 'trade_team', work_order_id: 'job',
  payload: JSON.stringify({ type: 'save_job_form', workOrderId: 'job', formId: 'form', baseRevision: 1 }) };
const flush = () => new Promise(resolve => setImmediate(resolve));

async function screen({ assigned = job, local = job, activity = [], problems = [], uploads = [] } = {}) {
  const state = [], events = [], exports = {};
  let cursor, focus;
  const jsx = (type, props) => ({ type, ...props });
  const modules = {
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    react: {
      useCallback: callback => callback, useRef: value => ({ current: value }),
      useState(value) { const index = cursor++; return [state[index] ?? value, next => { state[index] = next; }]; },
    },
    'react-native': { StyleSheet: { create: value => value }, Alert: { alert: title => events.push(title) }, Text: 'Text', View: 'View' },
    'expo-crypto': { randomUUID: () => 'new' },
    'expo-router': { useFocusEffect: callback => { focus = callback; }, router: { push: route => events.push(route) } },
    '@expo/vector-icons/MaterialCommunityIcons': { default: 'Icon' },
    '@/components/field-button': { FieldButton: 'Button' }, '@/components/screen': { Screen: 'Screen' },
    '@/lib/theme': { colours: {}, radius: {}, spacing: {} },
    '@/lib/database': {
      getJob: async () => local, listPendingActivityCompletions: async () => activity,
      listProblemActions: async () => problems, listProblemUploads: async () => uploads,
      discardAction: () => events.push('discarded'), retryConflict: async (_, updated) => events.push(updated),
    },
    '@/providers/app-provider': { useApp: () => ({ sync: { online: true }, jobs: [assigned], syncNow: async () => {}, refreshLocal: async () => {} }) },
    '@/lib/rental-save-queue': { listPendingRentalSaves: async () => [], subscribeAllRentalSaves: () => () => {} },
  };
  new Function('exports', 'require', output)(exports, name => { assert.ok(name in modules, name); return modules[name]; });
  cursor = 0;
  exports.default();
  const cleanup = focus();
  await flush();
  cursor = 0;
  const view = exports.default();
  const button = (node, label) => {
    if (Array.isArray(node)) return node.map(child => button(child, label)).find(Boolean);
    if (!node || typeof node !== 'object') return;
    return node.type === 'Button' && node.children === label ? node : button(node.children, label);
  };
  return { events, cleanup, text: JSON.stringify(view), tap: async label => {
    const target = button(view, label);
    assert.ok(target, label);
    target.onPress();
    await flush();
  } };
}

test('Sync opens the assigned activity that stopped and hides errors belonging to an unavailable job', async () => {
  const activity = [{ workOrderId: 'job', intentId: 'intent', error: 'Review this answer', retrying: 0 }];
  const assigned = await screen({ activity });
  assert.match(assigned.text, /Review this answer/);
  assert.doesNotMatch(assigned.text, /No sync issues/);
  await assigned.tap('Open form');
  assert.deepEqual(assigned.events, [{ pathname: '/job/[id]', params: { id: 'job', reviewActivity: 'intent' } }]);
  assigned.cleanup();
  const other = await screen({ activity, assigned: { ...job, fieldLane: 'creditex_manual' } });
  assert.doesNotMatch(other.text, /No sync issues|Open form|Review this answer/);
  assert.match(other.text, /check the assignment/);
  other.cleanup();
});

test('Apply to latest retains work when the record vanishes or changes lane and only retries an available form', async () => {
  for (const local of [null, { ...job, forms: [] }, { ...job, fieldLane: 'creditex_manual' }, job]) {
    const view = await screen({ problems: [action], local });
    await view.tap('Apply to latest');
    assert.equal(view.events.length, 1);
    if (local === job) assert.deepEqual(view.events[0], { ...JSON.parse(action.payload), clientActionId: 'act-new', baseRevision: 7 });
    else assert.match(view.events[0], /^(Job|Record) unavailable$/);
    view.cleanup();
  }
});

test('rejected evidence links back to the assigned job for recapture', async () => {
  const view = await screen({ uploads: [{ id: 'upload', work_order_id: job.id, field_lane: job.fieldLane, file_name: 'photo.jpg' }] });
  await view.tap('Open job');
  assert.deepEqual(view.events, [{ pathname: '/job/[id]', params: { id: 'job' } }]);
  view.cleanup();
});
