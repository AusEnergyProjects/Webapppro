import type { TradeMapPosition } from "./trade-record-map.ts";

export const phoneLeaseMs = 120_000;
export const shiftHours = [1, 4, 8, 12];
export type FleetPosition = TradeMapPosition & { capturedAt: number; accuracy: number | null };
export type FleetShare = { id: string; name: string; crew: string | null; vehicle: string | null;
  endsAt: number; expiresAt: number; background: boolean; point: FleetPosition | null };
export type FleetVehicle = { id: string; name: string; serial?: string; lastContact?: number | null };
export type FleetState = { now: number; manager: boolean; business: string;
  mine: Pick<FleetShare, "id" | "endsAt" | "expiresAt" | "vehicle" | "background"> | null; shares: FleetShare[]; vehicles: FleetVehicle[] };
export type FleetTarget = TradeMapPosition & { label: string; approximate?: boolean };

export function validCoordinates(lat: unknown, lng: unknown) {
  return typeof lat === "number" && typeof lng === "number" && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
    && (lat !== 0 || lng !== 0);
}

export function rankFleet(shares: FleetShare[], now: number, target?: FleetTarget) {
  return shares.filter(share => share.expiresAt > now).map(share => {
    const point = share.point;
    const fresh = !!point && now - point.capturedAt < 120_000;
    // Only rank recent, usable fixes. An approximate job pin is explicitly labelled by the caller.
    let km: number | null = null;
    if (target && point && fresh && (point.accuracy === null || point.accuracy <= 150)) {
      const rad = Math.PI / 180;
      const a = Math.sin((point.lat - target.lat) * rad / 2) ** 2 +
        Math.cos(target.lat * rad) * Math.cos(point.lat * rad) * Math.sin((point.lng - target.lng) * rad / 2) ** 2;
      km = 12742 * Math.asin(Math.sqrt(Math.min(1, a)));
    }
    return { ...share, fresh, km };
  }).sort((a, b) => (a.km ?? Infinity) - (b.km ?? Infinity) || Number(b.fresh) - Number(a.fresh) || a.name.localeCompare(b.name));
}
