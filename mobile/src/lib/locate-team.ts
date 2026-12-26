// Matches the manager map's two-minute freshness window and 150 m accuracy threshold.
const freshnessMs = 120_000;

type Destination = { lat: number; lng: number; capturedAt: number; accuracy: number | null; validUntil: number };
export type TeamShift = {
  id: string;
  name: string;
  crew: string;
  vehicle: string;
  own: boolean;
  endsAt: number;
  expiresAt: number;
  point: Destination | null;
};

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function timestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 8.64e15;
}

function destination(value: unknown, now: number, requestedAt: number): Destination | null {
  if (!record(value)) return null;
  const { lat, lng, capturedAt, accuracy } = value;
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)
    || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)
    || !timestamp(capturedAt) || capturedAt > now + 15_000 || capturedAt <= now - freshnessMs
    || (accuracy !== null && (typeof accuracy !== 'number' || !Number.isFinite(accuracy) || accuracy <= 0 || accuracy > 150))) return null;
  return { lat, lng, capturedAt, accuracy, validUntil: requestedAt + freshnessMs - Math.max(0, now - capturedAt) };
}

// Use the server's clock for age and the start of the request for elapsed time.
// A slow response must never extend a location or shift beyond its lifetime.
export function readTeamLocations(value: unknown, requestedAt: number, receivedAt: number): TeamShift[] {
  if (record(value) && value.manager === false) throw new Error('Team management access is required to see locations.');
  const invalid = 'Could not verify team locations. Refresh and try again.';
  if (!record(value) || value.manager !== true || !timestamp(value.now) || !Array.isArray(value.shares)
    || !(value.mine === null || (record(value.mine) && typeof value.mine.id === 'string'))) throw new Error(invalid);
  const shifts: TeamShift[] = [];
  for (const share of value.shares) {
    if (!record(share) || typeof share.id !== 'string' || !share.id.trim() || typeof share.name !== 'string'
      || !share.name.trim() || !timestamp(share.endsAt) || !timestamp(share.expiresAt)) throw new Error(invalid);
    const expiresAt = requestedAt + (Math.min(share.endsAt, share.expiresAt) - value.now);
    if (expiresAt <= receivedAt) continue;
    const point = destination(share.point, value.now, requestedAt);
    shifts.push({
      id: share.id, name: share.name, own: value.mine?.id === share.id,
      crew: typeof share.crew === 'string' ? share.crew : '',
      vehicle: typeof share.vehicle === 'string' ? share.vehicle : '',
      endsAt: share.endsAt, expiresAt,
      point: point && point.validUntil > receivedAt ? point : null,
    });
  }
  return shifts.sort((a, b) => a.name.localeCompare(b.name));
}

export function expireTeamLocations(shifts: TeamShift[], now: number) {
  return shifts.filter(shift => shift.expiresAt > now).map(shift =>
    shift.point && shift.point.validUntil <= now ? { ...shift, point: null } : shift);
}

export function teamDirections({ expiresAt, point }: TeamShift, now: number) {
  if (!point || point.validUntil <= now || expiresAt <= now) return null;
  return 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(`${point.lat},${point.lng}`);
}
