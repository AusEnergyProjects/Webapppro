import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as jsx from 'react/jsx-runtime';
import ts from 'typescript';
import { activeOffice, officeLinks } from '../src/lib/office.ts';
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

function setup(online, memberId, office = {}) {
  const calls = [];
  let cursor = 0;
  const state = [];
  const source = readFileSync(new URL('../src/components/trade-tools.tsx', import.meta.url), 'utf8');
  const dependencies = {
    'react/jsx-runtime': jsx,
    'expo-router': { router: { push: path => calls.push(path) } }, '@/lib/office': { activeOffice },
    react: { useState: () => { const index = cursor++; return [state[index], value => { state[index] = value; }]; } },
    'react-native': { StyleSheet: { create: value => value }, Alert: { alert: title => calls.push(title) } },
    '@expo/vector-icons/MaterialCommunityIcons': {},
    'expo-web-browser': { openBrowserAsync: async url => calls.push(url) },
    '@/components/gems-products': {}, '@/lib/theme': { colours: {}, spacing: {}, radius: {} },
    '@/lib/config': { API_BASE_URL: 'https://tlink.test' },
    '@/lib/satellite-measure': { openSatelliteMeasure: async (job, key) => calls.push([job, key]) },
    '@/providers/app-provider': { useApp: () => ({ user: { memberId, localOwnerKey: 'business-a' }, sync: { online }, ...office }) },
  };
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } });
  const exports = {};
  new Function('require', 'exports', outputText)(id => {
    assert.ok(id in dependencies, id);
    return dependencies[id];
  }, exports);
  return { buttons: props => { cursor = 0; return exports.JobToolsButton(props).props.children; }, calls };
}

function officeContext(role = 'owner') {
  return {
    access: { status: 'approved' },
    businesses: [{ ownerUid: 'private-id', role, memberId: 'tech', businessName: 'Test Co' }],
    user: { authMode: 'firebase', ownerId: 'private-id', memberId: 'tech', localOwnerKey: 'business-a' },
  };
}

test('business shortcuts use the active role and send no credentials, business IDs or job details to the browser', async () => {
  for (const role of ['owner', 'member']) {
    const app = officeContext(role);
    const { calls, buttons } = setup(true, '', app);
    const show = () => buttons({ completed: false, toggleCompleted() {} });
    show()[3].props.onPress();
    assert.deepEqual(calls, ['/business']);
    const owner = role === 'owner';
    const paths = officeLinks({ isOwner: owner, canManageTeam: owner, permissions: { canViewLeads: owner, canRunReports: owner } });
    const queries = owner ? ['', '?workspace=schedule', '?workspace=tasks', '?workspace=leads', '?workspace=map',
      '?workspace=team', '?workspace=finance&financeView=reports', '?workspace=finance&financeView=quotes',
      '?workspace=finance&financeView=invoices', '?workspace=account'] : ['', '?workspace=schedule', '?workspace=tasks', '?workspace=profile'];
    assert.deepEqual(paths.map(link => link.path), queries.map(query => '/direct-trade/' + (owner ? 'dashboard' : 'team') + query));
    app.user.ownerId = 'other-company';
    assert.ok(!show()[3]);
  }
});

test('business shortcuts stay closed for PIN, manual, mismatched, unapproved and switching sessions', () => {
  for (const block of [
    app => { app.user.authMode = 'field_pin'; }, app => { app.businesses[0].manualOnly = true; },
    app => { app.user.memberId = 'different'; }, app => { app.access.status = 'revoked'; },
    app => { app.choosingBusiness = true; }, app => { app.businesses = []; },
  ]) {
    const app = officeContext('member');
    block(app);
    assert.ok(!setup(true, '', app).buttons({ completed: false, toggleCompleted() {} })[3]);
  }
  const { buttons, calls } = setup(false, '', officeContext());
  const show = () => buttons({ completed: false, toggleCompleted() {} });
  assert.equal(show()[3].props.disabled, true);
  assert.deepEqual(calls, []);
  assert.ok(!buttons({ job: { id: 'test' } })[3]);
});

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
