import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fleetState, updateFleet, receiveBolt, boltFix, clearExpiredFleetShares } from "../src/lib/trade-fleet-server.ts";
import { rankFleet, phoneLeaseMs } from "../src/lib/trade-fleet.ts";

const now = Date.UTC(2026, 10, 7, 1);
const driver = { ownerUid: "a", actorUid: "user", memberId: "driver", businessName: "Dispatch", canManageTeam: false };
const manager = { ...driver, actorUid: "boss", memberId: "boss", canManageTeam: true };
const other = { ...manager, ownerUid: "b", isOwner: true };
const coworker = { ...driver, actorUid: "other", memberId: "staff" };
const start = { action: "start", hours: 8, consent: true, vehicleId: null };
const pair = { action: "pair", name: "Van 5", serial: "173340", authorised: true };
const fix = { action: "point", capturedAt: now, lat: -37.814, lng: 144.96, accuracy: 10 };

function setup(t) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  sql.exec(`PRAGMA foreign_keys = ON;
    CREATE TABLE trade_team_members(owner_uid, id, member_uid, display_name, status);
    CREATE TABLE trade_crew_members(owner_uid, crew_id, member_id);
    CREATE TABLE trade_crews(owner_uid, id, name);
    INSERT INTO trade_team_members VALUES ('a','driver','user','Driver','active'), ('a','staff','other','Other','active');
    INSERT INTO trade_crew_members VALUES ('a','1','driver'), ('b','1','driver');
    INSERT INTO trade_crews VALUES ('a','1','Installers'), ('b','1','Private');`);
  sql.exec(readFileSync(new URL("../drizzle/0267_trade_fleet.sql", import.meta.url), "utf8"));
  const db = {
    prepare(query) {
      const stmt = sql.prepare(query);
      return { bind: (...args) => ({
        first: () => stmt.get(...args),
        run: () => /^SELECT/i.test(query.trim()) ? { results: stmt.all(...args) } : { meta: stmt.run(...args) },
      }) };
    },
    batch(statements) { return statements.map(stmt => stmt.run()); },
  };
  return {
    sql, db, write: (actor, input, at = now) => updateFleet(db, actor, input, at),
    state: (actor, at = now) => fleetState(db, actor, at),
    send: (token, payload, at = now) => receiveBolt(db, "Bearer " + token, async () => payload, at),
  };
}

test("no silent starts, cross-tenant visibility, support, field or ordinary staff manager access", async t => {
  const { write, state } = setup(t);
  await assert.rejects(write(driver, { ...start, consent: false }), { status: 400 });
  await assert.rejects(write(driver, { ...start, hours: 24 }), { status: 400 });
  await assert.rejects(state({ ...manager, fieldSessionId: "field" }), { status: 403 });
  await assert.rejects(state({ ...manager, supportWorkOrderId: "job" }), { status: 403 });
  await assert.rejects(write(driver, pair), { status: 403 });
  const { id } = await write(driver, { ...start, memberId: "staff", ownerUid: "b" });
  await assert.rejects(write(coworker, { ...fix, id }), { status: 409 });
  await write(driver, { ...fix, id });
  await write(other, { action: "stop", id });
  await write(coworker, { action: "stop", id });
  assert.equal((await state(driver)).mine.id, id);
  for (const actor of [driver, coworker, other]) assert.deepEqual((await state(actor)).shares, []);
  const { shares } = await state(manager);
  assert.equal(shares.length, 1);
  assert.equal(shares[0].crew, "Installers");
  assert.equal(shares[0].point.lat, fix.lat);
});

test("scheduled expiry deletes missed phone leases without deleting current shares", async t => {
  const { db, sql, write } = setup(t);
  await write(driver, start);
  await write(coworker, start, now + 1000);
  await clearExpiredFleetShares(db, now + phoneLeaseMs);
  assert.deepEqual(sql.prepare("SELECT member_id FROM trade_fleet_shares").all().map(row => row.member_id), ["staff"]);
});

test("phone sharing expires without updates, rejects bad fixes and cannot be revived or overwrite a replacement", async t => {
  const { sql, write, state } = setup(t);
  const { id } = await write(driver, start);
  await assert.rejects(write(driver, start), { status: 409 });
  for (const bad of [{ lat: 95 }, { lng: null }, { accuracy: -1 }, { capturedAt: now - 61_000 }, { capturedAt: now + 45_000 }])
    await assert.rejects(write(driver, { ...fix, id, ...bad }), { status: 400 });
  await write(driver, { ...fix, id });
  await assert.rejects(write(driver, { ...fix, id, capturedAt: now - 10 }), { status: 409 });
  assert.equal((await state(manager, now + phoneLeaseMs)).shares.length, 0);
  await assert.rejects(write(driver, { ...fix, id, capturedAt: now + phoneLeaseMs }, now + phoneLeaseMs), { status: 409 });
  const next = await write(driver, start, now + phoneLeaseMs);
  await write(driver, { action: "stop", id });
  assert.equal((await state(driver, now + phoneLeaseMs)).mine.id, next.id);
  await write(driver, { action: "stop", id: next.id });
  await assert.rejects(write(driver, { ...fix, id: next.id }), { status: 409 });
  assert.equal(sql.prepare("SELECT count(*) AS n FROM trade_fleet_shares").get().n, 0);
});

const gps = { FType: 0, Lat: -31.9478184, Long: 115.8195218, GpsUTC: "2026-11-07 01:00:00", GpsStat: 3 };
const data = (...fields) => ({ SerNo: 173340, Records: fields.map(field => ({ Fields: [field] })) });

test("Bolt2 requires a per-device token AND matching serial. No off-shift points, cross-tenant pairing or phone overrides", async t => {
  const { write, state, send, sql } = setup(t);
  const { token } = await write(manager, pair);
  const { vehicles } = await state(driver);
  const vehicleId = vehicles[0].id;
  assert.deepEqual(vehicles, [{ id: vehicleId, name: "Van 5" }]);
  assert.deepEqual((await state(other)).vehicles, []);
  assert.ok(!JSON.stringify(await state(manager)).includes(token));
  assert.notEqual(sql.prepare("SELECT token_hash FROM trade_fleet_vehicles").get().token_hash, token);
  await assert.rejects(write(manager, pair), { status: 409 });
  await assert.rejects(write(other, { ...start, vehicleId }), { status: 409 });
  await assert.rejects(send("a".repeat(72), data(gps)), { status: 401 });
  await assert.rejects(send(token, { ...data(gps), SerNo: 1 }), { status: 401 });
  await send(token, data(gps));
  assert.equal((await state(manager)).vehicles[0].lastContact, now);
  const { id } = await write(driver, { ...start, vehicleId });
  await assert.rejects(write(coworker, { ...start, vehicleId }), { status: 409 });
  await assert.rejects(write(driver, { ...fix, id }), { status: 409 });
  await send(token, data({ ...gps, GpsUTC: "2026-11-07 00:59:59" }));
  assert.equal((await state(manager)).shares[0].point, null);
  await send(token, data({ ...gps, GpsUTC: "2026-11-07 01:00:05" }, gps, { ...gps, GpsStat: 0 }));
  await send(token, data(gps));
  assert.equal((await state(manager)).shares[0].point.capturedAt, now + 5000);
  sql.exec("UPDATE trade_team_members SET status='inactive'");
  assert.deepEqual((await state(manager)).shares, []);
  await write(other, { action: "unpair", id: vehicleId });
  await write(manager, { action: "unpair", id: vehicleId });
  await assert.rejects(send(token, data(gps)), { status: 401 });
  assert.equal(sql.prepare("SELECT count(*) AS n FROM trade_fleet_shares").get().n, 0);
});

test("Digital Matter ignores invalid dates, non-GPS records, invalid fixes, zero and future coordinates", () => {
  for (const bad of [{ GpsStat: 0 }, { FType: 2 }, { GpsUTC: "2026-02-31 00:01:01" }, { Lat: 0, Long: 0 },
    { GpsUTC: "2026-11-07 01:05:00" }, { Long: 181 }, { Lat: "0" }])
    assert.equal(boltFix(data({ ...gps, ...bad }).Records, now), null);
});

test("nearest job ranks recent usable fixes only and excludes expired shares", () => {
  const share = (name, lat, changes = {}) => ({ name, expiresAt: now + 30_000, point: { ...fix, lat, ...changes } });
  const rows = rankFleet([share("Far", -37), share("Near", -37.99), share("Old", -38, { capturedAt: now - 130_000 }),
    share("Uncertain", -38, { accuracy: 300 }), { ...share("Ended", -38), expiresAt: now }], now, { lat: -38, lng: fix.lng });
  assert.deepEqual(rows.map(row => row.name), ["Near", "Far", "Uncertain", "Old"]);
  assert.ok(Math.abs(rows[0].km - 1.112) < 0.01);
  assert.equal(rows[2].km, null);
  assert.equal(rows[3].km, null);
});
