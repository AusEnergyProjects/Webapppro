import type { TeamAccess } from "./trade-team-server.ts";
import { phoneLeaseMs, shiftHours, validCoordinates, type FleetPosition, type FleetState, type FleetVehicle } from "./trade-fleet.ts";

type Actor = Pick<TeamAccess, "ownerUid" | "actorUid" | "memberId" | "isOwner" | "canManageTeam" | "businessName" | "fieldSessionId" | "supportWorkOrderId">;

export class FleetError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export async function clearExpiredFleetShares(db: D1Database, now: number) {
  await db.prepare("DELETE FROM trade_fleet_shares WHERE expires_at <= ?").bind(now).run();
}

function managerAccess(actor: Actor) {
  if (actor.fieldSessionId || actor.supportWorkOrderId) throw new FleetError("Use your trade web account to share location.", 403);
  return actor.isOwner || actor.canManageTeam;
}

export async function fleetState(db: D1Database, actor: Actor, now: number): Promise<FleetState> {
  const manager = managerAccess(actor);
  const { ownerUid, memberId, actorUid } = actor;
  const [vehicles, active] = await db.batch([
    db.prepare(manager
      ? "SELECT id, name, serial, last_contact AS lastContact FROM trade_fleet_vehicles WHERE owner_uid = ? ORDER BY name"
      : "SELECT id, name FROM trade_fleet_vehicles WHERE owner_uid = ? ORDER BY name").bind(ownerUid),
    db.prepare(`SELECT s.id, s.member_id, m.display_name, c.name AS crew, v.name AS vehicle,
        s.ends_at, s.expires_at, s.lat, s.lng, s.captured_at, s.accuracy
      FROM trade_fleet_shares s
      JOIN trade_team_members m ON m.owner_uid = s.owner_uid AND m.id = s.member_id AND m.member_uid = s.actor_uid AND m.status = 'active'
      LEFT JOIN trade_crew_members cm ON cm.owner_uid = s.owner_uid AND cm.member_id = s.member_id
      LEFT JOIN trade_crews c ON c.owner_uid = cm.owner_uid AND c.id = cm.crew_id
      LEFT JOIN trade_fleet_vehicles v ON v.owner_uid = s.owner_uid AND v.id = s.vehicle_id
      WHERE s.owner_uid = ? AND s.expires_at > ? AND (? = 1 OR (s.member_id = ? AND s.actor_uid = ?))`)
      .bind(ownerUid, now, Number(manager), memberId, actorUid),
  ]);
  const state: FleetState = { now, manager, business: actor.businessName, mine: null, shares: [], vehicles: [] };
  for (const row of vehicles.results) {
    const vehicle: FleetVehicle = { id: String(row.id), name: String(row.name) };
    if (manager) {
      vehicle.serial = String(row.serial);
      vehicle.lastContact = row.lastContact === null ? null : Number(row.lastContact);
    }
    state.vehicles.push(vehicle);
  }
  for (const row of active.results) {
    const session = { id: String(row.id), vehicle: row.vehicle ? String(row.vehicle) : null,
      endsAt: Number(row.ends_at), expiresAt: Number(row.expires_at) };
    if (row.member_id === memberId) state.mine = session;
    if (manager) state.shares.push({ ...session, name: String(row.display_name), crew: row.crew ? String(row.crew) : null,
      point: row.captured_at === null ? null : {
        capturedAt: Number(row.captured_at), lat: Number(row.lat), lng: Number(row.lng),
        accuracy: row.accuracy === null ? null : Number(row.accuracy),
      } });
  }
  return state;
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

async function tokenHash(token: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}

export async function updateFleet(db: D1Database, actor: Actor, body: unknown, now: number) {
  const manager = managerAccess(actor);
  const { ownerUid, memberId, actorUid } = actor;
  if (!object(body)) throw new FleetError("Choose a location action.");
  const id = typeof body.id === "string" ? body.id : "";
  if (body.action === "pair" || body.action === "unpair") {
    if (!manager) throw new FleetError("Team management access required.", 403);
    if (body.action === "unpair") {
      await db.prepare("DELETE FROM trade_fleet_vehicles WHERE owner_uid = ? AND id = ?").bind(ownerUid, id).run();
      return {};
    }
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const serial = typeof body.serial === "string" ? body.serial.trim() : "";
    if (!name || name.length > 64 || !/^[1-9]\d{0,11}$/.test(serial) || body.authorised !== true)
      throw new FleetError("Confirm authorisation and enter the vehicle name and numeric Bolt2 serial.");
    const token = crypto.randomUUID() + crypto.randomUUID();
    const result = await db.prepare(`INSERT INTO trade_fleet_vehicles (id, owner_uid, name, serial, token_hash)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`)
      .bind(crypto.randomUUID(), ownerUid, name, serial, await tokenHash(token)).run();
    if (!result.meta.changes) throw new FleetError("That vehicle name or serial is already paired.", 409);
    return { token };
  }
  if (body.action === "start") {
    const vehicle = body.vehicleId;
    if (body.consent !== true || typeof body.hours !== "number" || !shiftHours.includes(body.hours)
      || (vehicle !== null && (typeof vehicle !== "string" || !vehicle))) throw new FleetError("Choose your source and shift length and confirm sharing.");
    const shareId = crypto.randomUUID();
    const endsAt = now + body.hours * 3600_000;
    const expiresAt = vehicle ? endsAt : now + phoneLeaseMs;
    const [, created] = await db.batch([
      db.prepare("DELETE FROM trade_fleet_shares WHERE owner_uid = ? AND expires_at <= ?").bind(ownerUid, now),
      db.prepare(`INSERT INTO trade_fleet_shares (id, owner_uid, member_id, actor_uid, vehicle_id, started_at, ends_at, expires_at)
        SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ? IS NULL OR EXISTS
          (SELECT 1 FROM trade_fleet_vehicles WHERE owner_uid = ? AND id = ?)
        ON CONFLICT DO NOTHING`).bind(shareId, ownerUid, memberId, actorUid, vehicle, now, endsAt, expiresAt, vehicle, ownerUid, vehicle),
    ]);
    if (!created.meta.changes) throw new FleetError("Already sharing or vehicle unavailable. Refresh and check your shift.", 409);
    return { id: shareId, endsAt, expiresAt };
  }
  if (body.action === "stop" && id) {
    await db.prepare(`DELETE FROM trade_fleet_shares WHERE owner_uid = ? AND id = ?
      AND (? = 1 OR (member_id = ? AND actor_uid = ?))`).bind(ownerUid, id, Number(manager), memberId, actorUid).run();
    return {};
  }
  if (body.action === "point" && id) {
    const { lat, lng, accuracy, capturedAt } = body;
    if (!validCoordinates(lat, lng) || typeof accuracy !== "number" || !Number.isFinite(accuracy) || accuracy <= 0
      || typeof capturedAt !== "number" || !Number.isSafeInteger(capturedAt) || capturedAt < now - 60_000 || capturedAt > now + 15_000)
      throw new FleetError("No recent location. Check your device clock and GPS.");
    const updated = await db.prepare(`UPDATE trade_fleet_shares SET lat = ?, lng = ?, accuracy = ?, captured_at = ?, expires_at = MIN(ends_at, ?)
      WHERE owner_uid = ? AND member_id = ? AND actor_uid = ? AND id = ? AND vehicle_id IS NULL
      AND expires_at > ? AND (captured_at IS NULL OR captured_at < ?)`)
      .bind(lat, lng, accuracy, capturedAt, now + phoneLeaseMs, ownerUid, memberId, actorUid, id, now, capturedAt).run();
    if (!updated.meta.changes) throw new FleetError("Sharing has ended or the fix is outdated. Check your shift.", 409);
    return {};
  }
  throw new FleetError("Choose a valid location action.");
}

// Digital Matter HTTPS JSON connector. Use GPS time, never the upload time of buffered fixes.
export function boltFix(records: unknown[], now: number) {
  let newest: FleetPosition | null = null;
  for (const record of records) {
    if (!object(record) || !Array.isArray(record.Fields)) continue;
    for (const field of record.Fields) {
      if (!object(field) || field.FType !== 0 || field.GpsStat !== 3 || typeof field.GpsUTC !== "string"
        || !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(field.GpsUTC)
        || typeof field.Lat !== "number" || typeof field.Long !== "number" || !validCoordinates(field.Lat, field.Long)) continue;
      const date = field.GpsUTC.replace(" ", "T");
      const capturedAt = Date.parse(date + "Z");
      if (!Number.isFinite(capturedAt) || capturedAt > now + 15_000 || new Date(capturedAt).toISOString().slice(0,19) !== date
        || (newest && capturedAt <= newest.capturedAt)) continue;
      newest = { lat: field.Lat, lng: field.Long, capturedAt, accuracy: null };
    }
  }
  return newest;
}

export async function receiveBolt(db: D1Database, authorization: string, read: () => Promise<unknown>, now: number) {
  const token = /^Bearer ([a-f0-9-]{72})$/i.exec(authorization)?.[1];
  const invalid = new FleetError("Check device credentials.", 401);
  if (!token) throw invalid;
  const hash = await tokenHash(token);
  const vehicle = await db.prepare("SELECT owner_uid, id, serial FROM trade_fleet_vehicles WHERE token_hash = ?")
    .bind(hash).first<{ owner_uid: string; id: string; serial: string }>();
  if (!vehicle) throw invalid;
  const payload = await read();
  if (!object(payload) || !Array.isArray(payload.Records)) throw new FleetError("Expected a Device Manager JSON payload.");
  if (payload.SerNo !== Number(vehicle.serial) && payload.SerNo !== vehicle.serial) throw invalid;
  const queries = [db.prepare("UPDATE trade_fleet_vehicles SET last_contact = ? WHERE id = ? AND owner_uid = ? AND token_hash = ?")
    .bind(now, vehicle.id, vehicle.owner_uid, hash)];
  const fix = boltFix(payload.Records, now);
  if (fix) queries.push(db.prepare(`UPDATE trade_fleet_shares SET lat = ?, lng = ?, captured_at = ?
    WHERE owner_uid = ? AND vehicle_id = ? AND started_at <= ? AND expires_at > ? AND ends_at > ?
    AND (captured_at IS NULL OR captured_at < ?) AND EXISTS (SELECT 1 FROM trade_team_members m
      WHERE m.id = trade_fleet_shares.member_id AND m.owner_uid = trade_fleet_shares.owner_uid
      AND m.member_uid = trade_fleet_shares.actor_uid AND m.status = 'active')`)
    .bind(fix.lat, fix.lng, fix.capturedAt, vehicle.owner_uid, vehicle.id, fix.capturedAt, now, fix.capturedAt, fix.capturedAt));
  await db.batch(queries);
}
