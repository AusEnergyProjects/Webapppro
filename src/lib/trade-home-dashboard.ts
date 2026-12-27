import type { BusinessReport, ReportPreset } from "./trade-business-reports.ts";

export const HOME_REVENUE_PERIODS = [
  { value: "weekly", label: "This week", preset: "weekly", previous: false },
  { value: "last_week", label: "Last week", preset: "weekly", previous: true },
  { value: "monthly", label: "This month", preset: "monthly", previous: false },
  { value: "last_month", label: "Last month", preset: "monthly", previous: true },
  { value: "quarterly", label: "This quarter", preset: "quarterly", previous: false },
  { value: "last_quarter", label: "Last quarter", preset: "quarterly", previous: true },
  { value: "fytd", label: "This financial year", preset: "fytd", previous: false },
  { value: "last_financial_year", label: "Last financial year", preset: "fytd", previous: true },
] as const satisfies ReadonlyArray<{ value: string; label: string; preset: ReportPreset; previous: boolean }>;
export type HomeRevenuePeriod = typeof HOME_REVENUE_PERIODS[number]["value"];

export type HomeJobReference = { id: string; workNumber: string; title: string; protected: boolean };
export type HomeAppointment = {
  id: string; appointmentType: string; title: string; startsAt: string; endsAt: string;
  assigneeLabel: string; unassigned: boolean; status: string; job: HomeJobReference;
};
export type HomeTask = { id: string; title: string; dueAt: string; status: string; job: HomeJobReference };
export type HomeIssue = { id: string; body: string; createdAt: string; job: HomeJobReference };
export type HomeRecordCheck = {
  job: HomeJobReference; pastBooking: string; unfinishedForms: number; quoteUntil: string;
};
export type HomeWorkloadWeek = {
  weekStart: string; weekEnd: string; jobs: number; visits: number; bookedMinutes: number; missingDurations: number;
};
export type HomeDashboard = {
  generatedAt: string; today: string; timeZone: string;
  metrics: {
    openJobs: number; waitingJobs: number; awaitingSchedule: number; todayJobs: number; todayVisits: number;
    thisWeekJobs: number; thisWeekVisits: number; nextWeekJobs: number; nextWeekVisits: number;
    overdueTasks: number; openIssues: number;
  };
  /** Includes completed visits in the current week; cancelled and imported visits are excluded. */
  workload: HomeWorkloadWeek[];
  workStages: Record<string, number>;
  /** Preview lists are capped; metrics and workload are full database aggregates. */
  upcomingAppointments: HomeAppointment[]; overdueTasks: HomeTask[]; openIssues: HomeIssue[];
  recordChecks: { total: number; items: HomeRecordCheck[] };
  /** Period invoicing and completed-job profitability retain their separate report accounting bases. */
  financial: BusinessReport | null;
};
export type HomeDashboardResponse = { ok: true; dashboard: HomeDashboard };

/** The schedule preview is already scoped and ordered by start time. Compare
 * its local clock with the server snapshot, even when the viewer is interstate. */
export function homeAgenda({ upcomingAppointments, generatedAt, today, timeZone }: HomeDashboard) {
  const clock = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone,
  }).format(new Date(generatedAt));
  const now = `${today}T${clock}`;
  const active: HomeAppointment[] = [];
  const scheduled: HomeAppointment[] = [];
  const earlier: HomeAppointment[] = [];
  for (const visit of upcomingAppointments) {
    if (visit.startsAt.slice(0, 10) !== today) continue;
    if (visit.status !== "scheduled") active.push(visit);
    else if (visit.startsAt > now) scheduled.push(visit);
    else if (visit.startsAt === now || visit.endsAt > now) active.push(visit);
    else earlier.push(visit);
  }
  // Keep one next booking visible on quiet days. The full schedule is always available.
  if (!scheduled.length) {
    const next = upcomingAppointments.find(visit => visit.startsAt.slice(0, 10) > today);
    if (next) scheduled.push(next);
  }
  return [
    ...active.map(visit => ({
      visit, label: visit.status === "in_progress" ? "In progress" : visit.status === "arrived" ? "On site" : visit.status === "en_route" ? "On the way" : "Scheduled now",
    })),
    ...scheduled.map((visit, index) => ({ visit, label: index === 0 ? "Next" : "Later today" })),
    ...earlier.map(visit => ({ visit, label: "Earlier today" })),
  ];
}
