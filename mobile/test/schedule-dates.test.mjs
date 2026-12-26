import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const code = ts.transpileModule(fs.readFileSync(new URL('../src/lib/schedule.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const exports = {};
new Function('exports', code)(exports);
const { dailyAgenda, dayLabel, scheduledJobsByDay, addDays, startOfWeek, effectiveJobStart, isUnscheduledJob, isVisibleScheduleJob, matchesJobSearch, localWorkDate } = exports;

test('moving a week keeps the selected weekday and local calendar day across month and year boundaries', () => {
  for (const date of [new Date(2026, 11, 31, 15), new Date(2026, 9, 4), new Date(2027, 3, 4)]) {
    for (const direction of [-7, 7]) {
      const changed = addDays(date, direction);
      assert.equal(changed.getDay(), date.getDay());
      assert.equal(startOfWeek(changed).getDay(), 1);
      assert.equal(localWorkDate(addDays(startOfWeek(changed), (changed.getDay() + 6) % 7)), localWorkDate(changed));
      assert.equal(localWorkDate(addDays(changed, -direction)), localWorkDate(date));
    }
  }
  assert.equal(localWorkDate(addDays(new Date(2026, 11, 31), 7)), '2027-01-07');
});

test('schedule uses the actual appointment consistently and falls back only to a valid job date', () => {
  const job = { stage: 'scheduled', appointmentStartsAt: '2026-09-10T02:00:00Z', scheduledStart: '2026-09-09T01:00:00Z' };
  assert.equal(effectiveJobStart(job), job.appointmentStartsAt);
  assert.equal(effectiveJobStart({ ...job, appointmentStartsAt: 'bad' }), job.scheduledStart);
  assert.equal(effectiveJobStart({ ...job, appointmentStartsAt: '', scheduledStart: 'bad' }), '');
});
test('undated active assignments are reachable while terminal work does not fill the unscheduled list', () => {
  for (const stage of ['backlog', 'ready', 'in_progress', 'blocked']) assert.equal(isUnscheduledJob({ stage }), true);
  for (const stage of ['completed', 'cancelled']) assert.equal(isUnscheduledJob({ stage }), false);
  assert.equal(isUnscheduledJob({ stage: 'in_progress', lifecycleStatus: 'audited' }), false);
  assert.equal(isUnscheduledJob({ stage: 'ready', scheduledStart: '2026-09-09T01:00:00Z' }), false);
});

test('a no-show leaves the appointment date and stays ready for rescheduling even with an old cached date', () => {
  const job = { stage: 'no_show', scheduledStart: '2026-09-09T01:00:00Z', appointmentStartsAt: '2026-09-09T01:00:00Z' };
  assert.equal(effectiveJobStart(job), '');
  assert.equal(isUnscheduledJob(job), true);
  assert.equal(isVisibleScheduleJob(job), true);
  assert.equal(effectiveJobStart({ ...job, stage: 'in_progress', lifecycleStatus: 'no_show' }), '');
});

test('cancelled jobs disappear from schedule and search immediately after a confirmed server change', () => {
  const job = { stage: 'cancelled', appointmentStartsAt: '2026-09-09T01:00:00Z' };
  assert.equal(effectiveJobStart(job), '');
  assert.equal(isUnscheduledJob(job), false);
  assert.equal(isVisibleScheduleJob(job), false);
  assert.equal(isVisibleScheduleJob({ stage: 'in_progress', lifecycleStatus: 'cancelled' }), false);
  assert.equal(isVisibleScheduleJob({ stage: 'completed' }), true);
});

test('completed searches handle Australian contact formats and punctuation offline', () => {
  const job = { workNumber: 'TL-510', stage: 'completed', title: 'Maintenance', protectedJob: false,
    customerName: 'Zoe O’Neill', serviceAddress: '4/1275 Heidelberg-Kinglake Road Cottles Bridge VIC',
    customerEmail: 'zoe+field@example.com', customerPhone: '+61 (412) 345-678' };
  for (const term of ['TL510', "O'Neill", 'oneill zoe', '0412 345 678', '+61 412 345 678', 'zoe+field@example.com',
    '1275 heidelberg kinglake rd, cottles bridge', '4/1275 heidelberg-kinglake road', 'VIC Zoe']) {
    assert.equal(matchesJobSearch(job, term), true, term);
  }
  for (const term of ['zoe%', '0412345670', '1275 sydney', 'zoe@example.com']) assert.equal(matchesJobSearch(job, term), false, term);
  assert.equal(matchesJobSearch({ ...job, customerPhone: '(03) 9876 5432' }, '+61 3 9876 5432'), true);
  assert.equal(matchesJobSearch({ ...job, customerName: '', customerPhone: '', serviceAddress: '', customerEmail: '' }, 'oneill'), false);
  for (const term of ['0412345678', 'oneill', '1275', 'zoe+field@example.com']) {
    assert.equal(matchesJobSearch({ ...job, protectedJob: true }, term), false, term);
  }
});

test('job search finds downloaded work by multiple words regardless of appointment date', () => {
  const job = { workNumber: 'TL-204', title: 'Switchboard repair', protectedJob: false, customerName: 'Jane Smith', serviceAddress: '14 Queen Street Ballarat', siteArea: 'VIC', customerEmail: 'jane@example.com', customerPhone: '0412345678' };
  for (const query of [' jane BALLARAT ', 'tl-204', 'switchboard smith', 'jane@example.com', '0412345678', '']) assert.equal(matchesJobSearch(job, query), true, query);
  for (const query of ['jane melbourne', 'tl-999']) assert.equal(matchesJobSearch(job, query), false, query);
  const protectedJob = { ...job, protectedJob: true };
  for (const query of ['jane', 'queen', '0412345678', 'example.com']) assert.equal(matchesJobSearch(protectedJob, query), false, query);
  assert.equal(matchesJobSearch(protectedJob, 'tl-204 vic'), true);
});

const today = new Date(2026, 11, 18, 11);
const at = (day, hour) => new Date(2026, 11, day, hour).toISOString();
const visit = (id, patch = {}) => ({
  id, stage: 'scheduled', scheduledStart: at(18, 9), scheduledEnd: at(18, 10),
  appointmentStartsAt: '', appointmentEndsAt: '', appointmentStatus: '', tasks: [], ...patch,
});
const pending = dueAt => ({ status: 'pending', dueAt });

test('date-only jobs stay on the booked day without inventing a next visit or finish time', () => {
  const morning = new Date(2026, 11, 18, 0);
  const date = '2026-12-18';
  const fallback = visit('date', { appointmentStartsAt: 'bad', scheduledStart: date, scheduledEnd: date });
  const dateVisit = visit('partial', { appointmentStartsAt: date, appointmentEndsAt: date });
  const confirmed = visit('booked', { appointmentStartsAt: at(18, 15), appointmentEndsAt: at(18, 16), scheduledStart: date });
  assert.equal(isUnscheduledJob(fallback), false);
  assert.equal(dayLabel(effectiveJobStart(fallback), morning), 'Today · Time to confirm');
  assert.match(dayLabel(effectiveJobStart(dateVisit), new Date(2026, 11, 17)), /18 Dec · Time to confirm$/);
  assert.deepEqual(dailyAgenda([fallback, dateVisit], morning), { next: undefined, due: [] });
  assert.deepEqual(dailyAgenda([fallback, dateVisit], new Date(2026, 11, 18, 23)), { next: undefined, due: [] });
  assert.equal(dailyAgenda([fallback, dateVisit, confirmed], morning).next, confirmed);
  assert.match(dayLabel(effectiveJobStart(confirmed), morning), /^Today, /);
  const days = scheduledJobsByDay([fallback, dateVisit, confirmed, visit('undated', { scheduledStart: '' })]);
  assert.deepEqual([...days.keys()], [date]);
  assert.deepEqual(days.get(date), [confirmed, fallback, dateVisit]);
});

test('a date-only end cannot close a timed visit early, and an invalid date falls back to a real time', () => {
  const booked = visit('early', { appointmentStartsAt: at(18, 8), appointmentEndsAt: '2026-12-18' });
  assert.deepEqual(dailyAgenda([booked], new Date(2026, 11, 18, 18)).due, []);
  assert.equal(dailyAgenda([booked], new Date(2026, 11, 19)).due[0].job, booked);
  const fallback = visit('timed', { appointmentStartsAt: '2026-02-30', scheduledStart: at(18, 17) });
  assert.equal(effectiveJobStart(fallback), fallback.scheduledStart);
  assert.equal(dailyAgenda([fallback], today).next, fallback);
});

test('the next visit follows appointment time across days without changing the schedule order', () => {
  const tomorrow = visit('later', { scheduledStart: at(19, 9), scheduledEnd: at(19, 10) });
  const next = visit('next', { appointmentStartsAt: at(18, 12), appointmentEndsAt: at(18, 13) });
  const live = visit('current', { scheduledEnd: at(18, 12) });
  const jobs = [tomorrow, live, next];
  const result = dailyAgenda(jobs, today);
  assert.equal(result.next, next);
  assert.deepEqual(result.due, []);
  assert.equal(dailyAgenda(jobs, new Date(at(18, 14))).next, tomorrow);
  assert.deepEqual(jobs, [tomorrow, live, next]);
});

test('to do shows one row per job, with missed visits first and only unfinished tasks due by local midnight', () => {
  const open = visit('open', { tasks: [pending(at(18, 23)), pending(at(17, 20)), pending(at(19, 0)),
    pending(''), pending('invalid'), { status: 'done', dueAt: at(18, 8) }] });
  const missed = visit('missed', { lifecycleStatus: 'no_show', appointmentStartsAt: at(19, 11) });
  const unscheduled = visit('todo', { scheduledStart: '', tasks: [pending(at(18, 22))] });
  const { due, next } = dailyAgenda([open, unscheduled, missed], today);
  assert.equal(next, undefined);
  assert.deepEqual(due.map(({ job, reason }) => [job.id, reason]), [
    ['missed', 'Reschedule'], ['open', 'Visit still open · 2 tasks due'], ['todo', '1 task due'],
  ]);
});

test('closed visits, cancelled work and audited jobs never become open visits or next stops', () => {
  for (const patch of [{ stage: 'cancelled' }, { lifecycleStatus: 'cancelled' }, { stage: 'completed' },
    { lifecycleStatus: 'completed' }, { lifecycleStatus: 'audited' }, { appointmentStatus: 'completed' }, { appointmentStatus: 'cancelled' }]) {
    assert.deepEqual(dailyAgenda([visit('past', patch), visit('future', { ...patch, scheduledStart: at(19, 8) })], today), { due: [], next: undefined });
  }
});

test('an unknown end time waits until tomorrow and a real overnight appointment stays open until its end', () => {
  const unknown = visit('unknown', { appointmentStartsAt: at(18, 8), appointmentEndsAt: '' });
  const overnight = visit('overnight', { scheduledStart: at(18, 8), scheduledEnd: at(19, 2) });
  const jobs = [unknown, overnight];
  assert.deepEqual(dailyAgenda(jobs, today).due, []);
  assert.deepEqual(dailyAgenda(jobs, new Date(at(19, 0))).due.map(item => item.job.id), ['unknown']);
  assert.equal(dailyAgenda(jobs, new Date(at(19, 2))).due.length, 2);
});

test('time entries use the worker local calendar day including around midnight', () => {
  for (const [year, month, day, hour] of [[2026, 8, 10, 0], [2026, 8, 10, 23], [2027, 0, 1, 0]]) {
    const date = new Date(year, month, day, hour, 5);
    assert.equal(localWorkDate(date), `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
  }
});
