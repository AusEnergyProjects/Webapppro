import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import * as dates from '../src/lib/schedule.ts';

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const database = read('../src/lib/database.ts');
const schedule = read('../src/app/(tabs)/work.tsx');
const jobDetails = read('../src/app/job/[id].tsx');

test('slow sign-in explains the wait, shows offline help immediately and clears its timer on exit', () => {
  const login = read('../src/app/index.tsx');
  const source = login.slice(login.indexOf('function AccessCheck('), login.indexOf('export default function SignInScreen'));
  const compiled = ts.transpileModule(source, {
    compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  let delayed = false, dispose, tick;
  const scope = {
    React: { createElement: (_type, _props, ...children) => children.filter(Boolean).join(' ') },
    useState: () => [delayed, value => { delayed = value; }],
    useEffect: fn => { dispose ??= fn(); },
    setTimeout: (callback, ms) => { assert.equal(ms, 4000); tick = callback; return 42; },
    clearTimeout: id => { assert.equal(id, 42); tick = null; },
    View: 'view', Text: 'text', Image: 'image', ActivityIndicator: 'indicator', styles: {}, colours: {}, tlinkIcon: {},
  };
  const render = Function(...Object.keys(scope), compiled + '\nreturn AccessCheck;')(...Object.values(scope));
  assert.equal(render({ online: true }), 'Checking your access');
  assert.match(render({ online: false }), /offline.*Reconnect/);
  tick();
  assert.match(render({ online: true }), /Still waiting.*connection/);
  dispose();
  assert.equal(tick, null);
});

test('only pulling the schedule starts its spinner and it clears on success or failure', async () => {
  const source = schedule.slice(schedule.indexOf('function BusinessSchedule('), schedule.indexOf('function NewActions('));
  const compiled = ts.transpileModule(source, {
    compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const state = [], alerts = [];
  let cursor = 0, calls = 0, finish;
  const sync = { online: true, running: true, message: 'Syncing' };
  const scope = {
    ...dates,
    React: { createElement: (type, props, ...children) => ({ type, props, children }) },
    useApp: () => ({ jobs: [], sync, access: { status: 'approved' }, user: { authMode: 'field_pin' },
      syncNow: () => { calls++; return new Promise((resolve, reject) => { finish = { resolve, reject }; }); } }),
    useState(initial) {
      const i = cursor++;
      if (!(i in state)) state[i] = typeof initial === 'function' ? initial() : initial;
      return [state[i], next => { state[i] = next; }];
    },
    useMemo: fn => fn(), useCallback: fn => fn, useEffect() {}, useFocusEffect() {},
    Alert: { alert: title => alerts.push(title) }, styles: {}, colours: {},
    SafeAreaView: 'safe', KeyboardAwareScrollView: 'scroll', RefreshControl: 'refresh', View: 'view',
    MaterialCommunityIcons: 'icon', TextInput: 'input', Text: 'text', Pressable: 'button', JobToolsButton: 'tools',
  };
  const render = Function(...Object.keys(scope), compiled + '\nreturn BusinessSchedule;')(...Object.values(scope));
  function refresh() {
    cursor = 0;
    return render().children[0].props.refreshControl.props;
  }
  assert.equal(refresh().refreshing, false);
  await refresh().onRefresh();
  assert.equal(calls, 0);
  sync.running = false;
  const pending = refresh().onRefresh();
  assert.equal(refresh().refreshing, true);
  await refresh().onRefresh();
  assert.equal(calls, 1);
  finish.resolve();
  await pending;
  assert.equal(refresh().refreshing, false);
  const failed = refresh().onRefresh();
  finish.reject(new Error('offline'));
  await failed;
  assert.equal(refresh().refreshing, false);
  assert.deepEqual(alerts, ['Could not refresh the schedule']);
});

test('completed jobs remain in the local schedule while cancelled jobs stay hidden', () => {
  assert.match(database, /SELECT payload FROM jobs\s+WHERE stage <> 'cancelled'/);
  assert.match(database, /json_extract\(payload, '\$\.lifecycleStatus'\)[\s\S]*<> 'cancelled'/);
  assert.doesNotMatch(database, /stage NOT IN \('completed', 'cancelled'\)/);
});

test('schedule cards use field-friendly lifecycle labels', () => {
  assert.match(schedule, /backlog: 'Unscheduled'/);
  assert.match(schedule, /ready: 'Unscheduled'/);
  assert.match(schedule, /scheduled: 'Scheduled'/);
  assert.match(schedule, /in_progress: 'Partial'/);
  assert.match(schedule, /blocked: 'Partial'/);
  assert.match(schedule, /completed: 'Completed'/);
  assert.match(schedule, /cancelled: 'Cancelled'/);
  assert.match(schedule, /JOB_STAGE_LABELS\[value\]/);
  assert.match(schedule, /job\.lifecycleStatus \|\| job\.stage/);
  assert.match(schedule, /Audited \| \$\{outcome\}/);
  assert.match(jobDetails, /const serverStatus = job\.lifecycleStatus \|\| job\.stage/);
  assert.doesNotMatch(jobDetails, /completionQueued/);
  assert.match(jobDetails, /activityRecords\.some\(\(record\) => record\.status !== 'not_started' \|\| record\.lifecycleStatus === 'partial'\)/);
  assert.match(jobDetails, /lifecycleLabel\(job, activityRecords\)/);
  assert.match(jobDetails, /job\.auditOutcome/);
});

test('a locally finished activity is immediately complete on job details', () => {
  assert.match(jobDetails, /listLocallyFinishedActivityIntentIds\(workOrderId\)/);
  assert.match(jobDetails, /activityIntentComplete\([\s\S]{0,180}locallyFinishedActivityIntentIds/);
  assert.match(jobDetails, /onReturnToJob=\{\(\) => \{ setActiveFormId\(null\); void load\(\); \}\}/,
    'returning from Done must refresh the durable local completion before rendering the row');
  assert.match(jobDetails, /<Text style=\{styles\.cardTitle\}>Forms<\/Text>/);
  assert.match(jobDetails, /JobFormManagement forms=\{jobForms\}/);
});
