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
    View: 'view', Text: 'text', Screen: 'screen', ScheduleWeek: 'calendar', ActivityIndicator: 'indicator', styles: {}, colours: {},
  };
  const render = Function(...Object.keys(scope), compiled + '\nreturn AccessCheck;')(...Object.values(scope));
  assert.equal(render({ online: true }), 'Schedule Checking your access');
  assert.match(render({ online: false }), /offline.*Reconnect/);
  tick();
  assert.match(render({ online: true }), /Still waiting.*connection/);
  dispose();
  assert.equal(tick, null);
});

test('the opening week selects local dates without requesting or announcing any jobs before approval', () => {
  const module = read('../src/components/schedule-week.tsx');
  const fragment = module.slice(module.indexOf('export function ScheduleWeek('), module.indexOf('const styles')).replace('export ', '');
  const js = ts.transpileModule(fragment, {
    compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const buttons = [];
  const scope = {
    ...dates, React: { createElement(type, props) { if (type === 'button') buttons.push(props); return type; } },
    useMemo: fn => fn(), View: 'view', Pressable: 'button', MaterialCommunityIcons: 'icon', Text: 'text', colours: {}, styles: {},
  };
  const render = Function(...Object.keys(scope), js + '\nreturn ScheduleWeek;')(...Object.values(scope));
  let chosen = null;
  const now = new Date(2026, 11, 28);
  render({ selectedDate: now, selectDay: date => { chosen = date; } });
  const week = buttons.filter(button => button.accessibilityState);
  assert.equal(week.length, 7);
  assert.ok(week.every(button => !/job/.test(button.accessibilityLabel)));
  week[5].onPress();
  const day = dates.localWorkDate(chosen);
  assert.equal(day, '2027-01-02');
  buttons.length = 0;
  render({ selectedDate: chosen, scheduled: new Map([[day, [{}]]]) });
  assert.match(buttons.find(button => button.accessibilityState?.selected).accessibilityLabel, /Saturday.*1 job$/);
});

test('the first protected schedule takes the chosen day once and keeps it after clearing the pending choice', () => {
  const source = schedule.slice(schedule.indexOf('export default function WorkScreen('), schedule.indexOf('function NewActions('))
    .replace('export default ', '');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const choice = dates.addDays(new Date(), 8);
  const app = { openingDay: choice, setOpeningDay(value) { app.openingDay = value; },
    jobs: [], sync: { online: true, running: true }, access: { status: 'approved' }, user: { localOwnerKey: 'one', authMode: 'field_pin' } };
  const state = [];
  let cursor = 0, mounted, selected;
  const scope = {
    ...dates, React: { createElement(type, props) {
      if (typeof type === 'function') return type(props);
      if (type === 'calendar') selected = props.selectedDate;
      return type;
    } },
    useApp: () => app,
    useState(initial) {
      const i = cursor++;
      if (!(i in state)) state[i] = typeof initial === 'function' ? initial() : initial;
      return [state[i], next => { state[i] = next; }];
    },
    useMemo: fn => fn(), useCallback: fn => fn, useEffect: fn => { mounted ??= fn; }, useFocusEffect() {},
    styles: {}, colours: {}, SafeAreaView: 'safe', KeyboardAwareScrollView: 'scroll', RefreshControl: 'refresh', View: 'view',
    MaterialCommunityIcons: 'icon', TextInput: 'input', Text: 'text', Pressable: 'button', JobToolsButton: 'tools', ScheduleWeek: 'calendar',
  };
  const render = Function(...Object.keys(scope), compiled + '\nreturn WorkScreen;')(...Object.values(scope));
  render();
  assert.equal(selected, choice);
  mounted();
  assert.equal(app.openingDay, null);
  cursor = 0;
  render();
  assert.equal(selected, choice);
});

test('the opening list renders real dates and job titles without client data or editing controls', () => {
  const fragment = schedule.slice(schedule.indexOf('function OpeningSchedule('), schedule.indexOf('export default function WorkScreen('));
  const code = ts.transpileModule(fragment, { compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 } }).outputText;
  const scope = { ...dates, React: { createElement: (type, props, ...children) => {
    assert.notEqual(type, 'button', 'no actions from a partial record');
    return children.flat(Infinity).filter(Boolean).join(' ');
  } }, useState: n => [n], useMemo: fn => fn(), styles: {}, stageLabel: value => value, ScheduleWeek: 'calendar',
  View: 'view', Text: 'text', Pressable: 'button' };
  const render = Function(...Object.keys(scope), code + '\nreturn OpeningSchedule;')(...Object.values(scope));
  const date = new Date(2027, 0, 6, 10);
  const job = { id: 'first', stage: 'scheduled', title: 'Pump replacement', workNumber: 'TL-456',
    scheduledStart: '2027-01-06', customerName: 'Private name', serviceAddress: 'Private address' };
  const jobs = [job, { ...job, id: 'next', title: 'Check meter', scheduledStart: '2027-01-07' },
    { ...job, id: 'done', title: 'Finished', stage: 'completed', scheduledStart: '2027-01-03' }];
  const day = render({ jobs, date });
  assert.match(day, /TL-456.*Pump replacement/);
  assert.doesNotMatch(day, /Private|Check meter|Finished/);
  assert.match(render({ jobs, date: dates.addDays(date, 1) }), /Check meter/);
  const completed = render({ jobs, date, register: true, completed: true });
  assert.match(completed, /Finished/);
  assert.doesNotMatch(completed, /Pump replacement|Check meter/);
  const emptyDay = new Date();
  const previous = { ...job, scheduledStart: dates.localWorkDate(dates.addDays(emptyDay, -5)) };
  assert.match(render({ date: emptyDay, jobs: [previous] }), /Other open jobs.*Pump replacement/);
  assert.doesNotMatch(render({ date: dates.addDays(emptyDay, 2), jobs: [previous] }), /Pump replacement/);
});

test('the same three active jobs carry across an empty Today without completed or cancelled jobs', () => {
  const jobs = ['audited', 'cancelled', 'ready', 'in_progress', 'completed', 'scheduled', 'blocked']
    .map((lifecycleStatus, id) => ({ id, lifecycleStatus, stage: 'scheduled' }));
  assert.deepEqual(dates.otherOpenJobs(jobs).map(job => job.id), [2, 3, 5]);
  assert.deepEqual(dates.otherOpenJobs(jobs.map(job => ({...job, tasks: [], forms: []}))).map(job => job.id), [2, 3, 5]);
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
    MaterialCommunityIcons: 'icon', TextInput: 'input', Text: 'text', Pressable: 'button', JobToolsButton: 'tools', ScheduleWeek: 'calendar',
  };
  const render = Function(...Object.keys(scope), compiled + '\nreturn BusinessSchedule;')(...Object.values(scope));
  function refresh() {
    cursor = 0;
    return render({ day: null }).children[0].props.refreshControl.props;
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
