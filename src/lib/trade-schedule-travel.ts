import { postcodeDistanceKm } from "./postcode-distance.ts";
import { APPOINTMENT_DURATION_STEP_MINUTES } from "./trade-schedule.ts";

export const TRAVEL_PLANNING_KMH = 30;

type Interval = { startsAt: string; endsAt: string };
type Unavailable = Interval & { teamMemberId: string };
export type TravelSite = {
  serviceSiteId?: string;
  addressLine1?: string;
  addressLine2?: string;
  addressSuburb?: string;
  addressPostcode?: string;
  protectedJob?: boolean;
};

type Visit = TravelSite & Interval & {
  id: string;
  assigneeMemberId: string;
  assigneeLabel: string;
  workOrderId: string;
  workNumber: string;
  appointmentType: string;
  status: string;
};

export type TravelLeg = {
  from: Visit;
  to: Visit;
  gapMinutes: number;
  freeMinutes: number;
  allowanceMinutes: number | null;
  shortfallMinutes: number | null;
};

const siteVisits = new Set(["site_visit", "installation", "service", "work"]);
const normalise = (value?: string) => value?.trim().toLowerCase().replace(/\s+/g, " ") || "";

function sameSite(from: Visit, to: Visit) {
  if (from.workOrderId && from.workOrderId === to.workOrderId) return true;
  if (from.protectedJob || to.protectedJob) return false;
  if (from.serviceSiteId && from.serviceSiteId === to.serviceSiteId) return true;
  return Boolean(normalise(from.addressLine1) && normalise(from.addressSuburb))
    && normalise(from.addressLine1) === normalise(to.addressLine1)
    && normalise(from.addressLine2) === normalise(to.addressLine2)
    && normalise(from.addressSuburb) === normalise(to.addressSuburb)
    && normalise(from.addressPostcode) === normalise(to.addressPostcode);
}

function allowance(from: Visit, to: Visit) {
  const origin = normalise(from.addressPostcode);
  const destination = normalise(to.addressPostcode);
  if (from.protectedJob || to.protectedJob || !/^\d{4}$/.test(origin) || !/^\d{4}$/.test(destination)) return null;
  const km = postcodeDistanceKm(origin, destination);
  if (km === null) return null;
  const slots = Math.ceil(km * 60 / TRAVEL_PLANNING_KMH / APPOINTMENT_DURATION_STEP_MINUTES);
  return Math.max(1, slots) * APPOINTMENT_DURATION_STEP_MINUTES;
}

// Match the calendar's wall-clock arithmetic regardless of the dispatcher's time zone.
function minutesBetween(start: string, end: string) {
  return (Date.parse(`${end}:00Z`) - Date.parse(`${start}:00Z`)) / 60_000;
}

function freeMinutes(start: string, end: string, busy: Interval[]) {
  let cursor = start;
  let minutes = 0;
  for (const block of busy) {
    if (block.startsAt >= end) break;
    if (block.endsAt <= cursor) continue;
    if (block.startsAt > cursor) minutes += minutesBetween(cursor, block.startsAt);
    cursor = block.endsAt;
  }
  return minutes + (cursor < end ? minutesBetween(cursor, end) : 0);
}

export function scheduleTravelLegs(appointments: readonly Visit[], unavailable: readonly Unavailable[]) {
  const workers = new Map<string, { stops: Visit[]; busy: Interval[] }>();
  for (const item of appointments) {
    if (!item.assigneeMemberId || item.status === "cancelled") continue;
    const worker = workers.get(item.assigneeMemberId) || { stops: [], busy: [] };
    if (siteVisits.has(item.appointmentType)) worker.stops.push(item);
    if (item.endsAt > item.startsAt) worker.busy.push(item);
    workers.set(item.assigneeMemberId, worker);
  }
  for (const block of unavailable) workers.get(block.teamMemberId)?.busy.push(block);

  const trips: TravelLeg[] = [];
  const byStart = (a: Interval, b: Interval) => a.startsAt.localeCompare(b.startsAt);
  for (const { stops, busy } of workers.values()) {
    stops.sort(byStart);
    busy.sort(byStart);
    for (let i = 1; i < stops.length; i++) {
      const from = stops[i - 1];
      const to = stops[i];
      if (to.status === "completed" || from.endsAt <= from.startsAt || sameSite(from, to)
        || from.endsAt.slice(0, 10) !== to.startsAt.slice(0, 10)) continue;
      const gapMinutes = minutesBetween(from.endsAt, to.startsAt);
      if (!Number.isFinite(gapMinutes)) continue;
      const free = gapMinutes > 0 ? freeMinutes(from.endsAt, to.startsAt, busy) : 0;
      const allowanceMinutes = allowance(from, to);
      trips.push({
        from, to, gapMinutes, freeMinutes: free, allowanceMinutes,
        shortfallMinutes: allowanceMinutes === null ? null : Math.max(0, allowanceMinutes - free - Math.min(0, gapMinutes)),
      });
    }
  }
  return trips.sort((a, b) => byStart(a.to, b.to));
}

export function previewTravelLegs(appointments: readonly Visit[], unavailable: readonly Unavailable[], candidate: Visit) {
  const day = candidate.startsAt.slice(0, 10);
  const other = appointments.filter((item) => item.id !== candidate.id && item.assigneeMemberId === candidate.assigneeMemberId
    && (item.startsAt.startsWith(day) || item.endsAt.startsWith(day)));
  return scheduleTravelLegs([...other, candidate], unavailable)
    .filter(({ from, to }) => from.id === candidate.id || to.id === candidate.id);
}
