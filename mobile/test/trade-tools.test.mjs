import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as jsx from 'react/jsx-runtime';
import ts from 'typescript';
import { completedJobs, matchesJobSearch } from '../src/lib/schedule.ts';

test('completed jobs are recent first, exclude cancellations and respect protected searches', () => {
  const jobs = [
    { id: 'first', stage: 'completed', completedAt: '2026-12-01', updatedAt: '2026-12-22' },
    { id: 'second', stage: 'invoiced', lifecycleStatus: 'audited', completedAt: '', updatedAt: '2026-12-17',
      protectedJob: true, customerName: 'Private contact', serviceAddress: 'Test Street' },
    { id: 'third', stage: 'pending', lifecycleStatus: 'completed', completedAt: '2026-12-03' },
    { stage: 'open' }, { stage: 'cancelled', lifecycleStatus: 'completed' }, { stage: 'completed', lifecycleStatus: 'cancelled' },
  ];
  const results = completedJobs(jobs);
  assert.deepEqual(results.map(job => job.id), ['second', 'third', 'first']);
  assert.equal(jobs[0].id, 'first');
  assert.equal(matchesJobSearch(results[0], 'Private contact'), false);
});

function setup(online, memberId) {
  const calls = [];
  const source = readFileSync(new URL('../src/components/trade-tools.tsx', import.meta.url), 'utf8');
  const dependencies = {
    'react/jsx-runtime': jsx,
    react: { useState: () => [undefined, () => {}] },
    'react-native': { StyleSheet: { create: value => value }, Alert: { alert: title => calls.push(title) } },
    '@expo/vector-icons/MaterialCommunityIcons': {},
    'expo-web-browser': { openBrowserAsync: async url => calls.push(url) },
    '@/components/gems-products': {}, '@/lib/theme': { colours: {}, spacing: {}, radius: {} },
    '@/lib/config': { API_BASE_URL: 'https://tlink.test' },
    '@/lib/satellite-measure': { openSatelliteMeasure: async (job, key) => calls.push([job, key]) },
    '@/providers/app-provider': { useApp: () => ({ user: { memberId, localOwnerKey: 'business-a' }, sync: { online } }) },
  };
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } });
  const exports = {};
  new Function('require', 'exports', outputText)(id => {
    assert.ok(id in dependencies, id);
    return dependencies[id];
  }, exports);
  return { buttons: props => exports.JobToolsButton(props).props.children, calls };
}

test('job opens live rebates without sending job details and binds measurements to the current business', () => {
  const { buttons, calls } = setup(true, 'member');
  const job = { serviceAddress: 'Example street' };
  const [rebate, measure] = buttons({ job });
  rebate.props.onPress();
  measure.props.onPress();
  assert.deepEqual(calls, ['https://tlink.test/direct-trade/dashboard/rebates', [job, 'business-a']]);
  assert.equal(buttons({ job: { fieldLane: 'creditex_manual' } })[1], null);
  assert.equal(setup(true, '').buttons({ job })[1], null);
});

test('offline phone opens completed jobs, live tools explain the connection requirement', () => {
  const { buttons, calls } = setup(false, 'member');
  let toggled = false;
  const [rebate, measure, completed] = buttons({ completed: false, toggleCompleted() { toggled = true; } });
  rebate.props.onPress();
  measure.props.onPress();
  completed.props.onPress();
  assert.equal(toggled, true);
  assert.deepEqual(calls, ['Connection needed', 'Connection needed']);
});
