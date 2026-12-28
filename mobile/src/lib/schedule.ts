import type { FieldJob } from './types';

type ScheduledJob = { appointmentStartsAt?: string; scheduledStart?: string; stage: string; lifecycleStatus?: string; appointmentStatus?: string };

type SearchableJob = {
  workNumber: string; title: string; protectedJob: boolean; siteArea?: string;
  customerName?: string; customerPhone?: string; customerEmail?: string; serviceAddress?: string;
};

const streetTypes = [
  ['road', 'rd'], ['street', 'st'], ['avenue', 'ave'], ['drive', 'dr'], ['lane', 'ln'],
  ['court', 'ct'], ['place', 'pl'], ['crescent', 'cres'], ['highway', 'hwy'], ['parade', 'pde'],
  ['terrace', 'tce'], ['boulevard', 'blvd'], ['circuit', 'cct'], ['close', 'cl'],
];

// Use the same search terms as the online register, including domestic and
// international forms of Australian phone numbers, even when working offline.
export function matchesJobSearch(job: SearchableJob, query: string): boolean {
  const normalized = query.trim().toLowerCase().replace(/['’]/g, '');
  if (!normalized) return true;
  const fields = [job.workNumber, job.workNumber?.replaceAll('-', ''), job.title, job.siteArea];
  if (!job.protectedJob) fields.push(job.customerName, job.customerPhone?.replace(/\D/g, ''), job.customerEmail, job.serviceAddress);
  const text = fields.filter(Boolean).join(' ').toLowerCase().replace(/['’]/g, '');
  const digits = /^[+\d\s().-]+$/.test(normalized) ? normalized.replace(/\D/g, '') : '';
  if (digits.length >= 6) {
    return text.includes(digits) || (/^0[23478]/.test(digits) && text.includes('61' + digits.slice(1)))
      || (/^61[23478]/.test(digits) && text.includes('0' + digits.slice(2)));
  }
  const words = normalized.split(/\s+/).flatMap(part => part.includes('@') ? [part] : part.split(/[,./-]+/)).filter(Boolean);
  return words.length > 0 && words.every(word => text.includes(word)
    || streetTypes.some(pair => pair.includes(word) && pair.some(alias => text.includes(alias))));
}

export function addDays(value: Date, days: number) {
  const next = new Date(value);
  next.setDate(next.getDate() + days);
  return next;
}

export function startOfWeek(value: Date) {
  const day = value.getDay() || 7;
  return addDays(new Date(value.getFullYear(), value.getMonth(), value.getDate()), 1 - day);
}

export function localWorkDate(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

// A work order can carry a calendar date without a visit time. Parsing it as
// midnight UTC would move the day or invent a local time on the worker's phone.
const dateOnly = /^\d{4}-\d{2}-\d{2}$/;

function scheduleDate(value: string) {
  return new Date(dateOnly.test(value) ? `${value}T12:00:00` : value);
}

export function effectiveJobStart(job: ScheduledJob): string {
  if (['no_show', 'cancelled'].includes(job.lifecycleStatus || job.stage)
    || ['no_show', 'cancelled'].includes(job.stage)) return '';
  return [job.appointmentStartsAt, job.scheduledStart]
    .find((value) => value && (dateOnly.test(value)
      ? localWorkDate(scheduleDate(value)) === value : Number.isFinite(Date.parse(value)))) || '';
}

export function dayLabel(value: string, now = new Date()) {
  if (!value) return 'Date to be arranged';
  const date = scheduleDate(value);
  const today = date.toDateString() === now.toDateString();
  if (dateOnly.test(value)) {
    const day = today ? 'Today' : date.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' });
    return `${day} · Time to confirm`;
  }
  if (today) return `Today, ${date.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' })}`;
  return date.toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

export function scheduledJobsByDay<T extends ScheduledJob>(jobs: readonly T[]) {
  const days = new Map<string, T[]>();
  for (const job of jobs) {
    const start = effectiveJobStart(job);
    if (!start) continue;
    const key = dateOnly.test(start) ? start : localWorkDate(new Date(start));
    const day = days.get(key) ?? [];
    day.push(job);
    days.set(key, day);
  }
  const order = (start: string) => dateOnly.test(start) ? Number.MAX_SAFE_INTEGER : Date.parse(start);
  days.forEach(day => day.sort((a, b) => order(effectiveJobStart(a)) - order(effectiveJobStart(b))));
  return days;
}

export function isVisibleScheduleJob(job: ScheduledJob): boolean {
  return job.stage !== 'cancelled' && job.lifecycleStatus !== 'cancelled';
}

export function isFinishedJob(job: ScheduledJob): boolean {
  return job.stage === 'completed' || job.lifecycleStatus === 'completed' || job.lifecycleStatus === 'audited';
}

// A day off should still show the worker's open jobs, clearly separated from
// today's visits. Limit these extra cards on both sides of the sync handover.
export function otherOpenJobs<T extends ScheduledJob>(jobs: readonly T[]): T[] {
  return jobs.filter(job => isVisibleScheduleJob(job) && !isFinishedJob(job)).slice(0, 3);
}

export function completedJobs<T extends ScheduledJob & { completedAt: string; updatedAt: string }>(jobs: readonly T[]) {
  return jobs.filter(job => isVisibleScheduleJob(job) && isFinishedJob(job))
    .sort((a, b) => (b.completedAt || b.updatedAt).localeCompare(a.completedAt || a.updatedAt));
}

type AgendaJob = Pick<FieldJob, 'stage' | 'lifecycleStatus' | 'appointmentStatus' | 'scheduledStart'
  | 'appointmentStartsAt' | 'appointmentEndsAt' | 'scheduledEnd' | 'tasks'>;

export function dailyAgenda<T extends AgendaJob>(jobs: readonly T[], now: Date) {
  const today = localWorkDate(now);
  const due: { job: T; reason: string; order: number }[] = [];
  let next: T | undefined;
  let nextTime = Infinity;
  for (const job of jobs) {
    if (!isVisibleScheduleJob(job) || isFinishedJob(job)) continue;
    const missed = job.stage === 'no_show' || job.lifecycleStatus === 'no_show';
    const activeVisit = !['completed', 'cancelled', 'no_show'].includes(job.appointmentStatus);
    const value = effectiveJobStart(job);
    const start = scheduleDate(value).getTime();
    const endValue = value === job.appointmentStartsAt ? job.appointmentEndsAt : job.scheduledEnd;
    const timed = !dateOnly.test(value);
    const end = timed && !dateOnly.test(endValue) ? Date.parse(endValue) : NaN;
    const unfinished = activeVisit && Number.isFinite(start) && (end > start
      ? end <= now.getTime() : localWorkDate(new Date(start)) < today);
    if (activeVisit && timed && start >= now.getTime() && start < nextTime) {
      nextTime = start;
      next = job;
    }
    const reasons: string[] = [];
    if (missed) reasons.push('Reschedule');
    else if (unfinished) reasons.push('Visit still open');
    let tasks = 0;
    let firstDue = Infinity;
    for (const task of job.tasks) {
      if (task.status !== 'pending' || !task.dueAt) continue;
      const date = new Date(task.dueAt);
      if (!Number.isFinite(date.getTime()) || localWorkDate(date) > today) continue;
      tasks++;
      firstDue = Math.min(firstDue, date.getTime());
    }
    if (tasks) reasons.push(`${tasks} ${tasks === 1 ? 'task' : 'tasks'} due`);
    if (reasons.length) due.push({
      job, reason: reasons.join(' · '), order: missed ? -Infinity : Math.min(unfinished ? start : Infinity, firstDue),
    });
  }
  return { next, due: due.sort((a, b) => a.order - b.order) };
}

export function closeOutJobs(jobs: readonly FieldJob[], now: Date) {
  const day = localWorkDate(now);
  const today = scheduledJobsByDay(jobs).get(day) || [];
  const done = new Set(completedJobs(jobs).map(job => job.id));
  const visits = new Set(today.map(job => job.id));
  const attention = new Map(dailyAgenda(jobs, now).due.map(({ job, reason }) => [job.id, { job, reason }]));
  for (const job of jobs) {
    if (!isVisibleScheduleJob(job) || done.has(job.id)) continue;
    if (!visits.has(job.id) && !attention.has(job.id)) continue;
    const detail = [];
    const forms = job.forms.filter(form => form.status === 'draft').length;
    if (forms) detail.push(forms === 1 ? '1 unfinished form' : forms + ' unfinished forms');
    if (job.openIssues) detail.push(job.openIssues === 1 ? '1 open issue' : job.openIssues + ' open issues');
    if (detail.length) {
      const reason = [attention.get(job.id)?.reason, ...detail].filter(Boolean).join(' · ');
      attention.set(job.id, { job, reason });
    }
  }
  return { visits: today.length, finished: today.filter(job => done.has(job.id) || job.appointmentStatus === 'completed').length,
    attention: [...attention.values()] };
}

export function isUnscheduledJob(job: ScheduledJob): boolean {
  return !effectiveJobStart(job)
    && !['completed', 'cancelled', 'audited'].includes(job.lifecycleStatus || job.stage)
    && !['completed', 'cancelled'].includes(job.stage);
}
