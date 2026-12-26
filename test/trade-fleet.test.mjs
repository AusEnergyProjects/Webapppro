import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fleetState, updateFleet, receiveBolt, boltFix, clearExpiredFleetShares, mobileShift, mobileFix } from "../src/lib/trade-fleet-server.ts";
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
    CREATE TABLE trade_field_sessions(id, owner_uid, team_member_id, status, expires_at);
    INSERT INTO trade_field_sessions VALUES ('session','a','driver','active','2030-01-01T00:00:00.000Z');
    CREATE TABLE trade_accounts(firebase_uid, business_name, partner_type, account_status, verification_status,
      abn, verified_abn, verification_review_id, verification_reviewed_by_uid, verification_reviewed_at);
    INSERT INTO trade_accounts VALUES ('a','Test','installer','active','approved','51824753556','51824753556','r','approver','2026');
    CREATE TABLE trade_account_verification_reviews (id, firebase_uid, abn, business_name, partner_type, decision,
      review_method, reviewed_by_uid, reviewed_at);
    INSERT INTO trade_account_verification_reviews VALUES ('r','a','51824753556','Test','installer','approved','official_abr_lookup','approver','2026');
    CREATE TABLE trade_crew_members(owner_uid, crew_id, member_id);
    CREATE TABLE trade_crews(owner_uid, id, name);
    INSERT INTO trade_team_members VALUES ('a','driver','user','Driver','active'), ('a','staff','other','Other','active');
    INSERT INTO trade_crew_members VALUES ('a','1','driver'), ('b','1','driver');
    INSERT INTO trade_crews VALUES ('a','1','Installers'), ('b','1','Private');`);
  sql.exec(readFileSync(new URL("../drizzle/0267_trade_fleet.sql", import.meta.url), "utf8"));
  sql.exec(readFileSync(new URL("../drizzle/0268_trade_fleet_mobile.sql", import.meta.url), "utf8"));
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

const field = { ...driver, actorUid: "field-member:driver", fieldSessionId: "session" };

test("an opted-in scheduled shift expires exactly at its chosen finish even on a late start", async t => {
  const { db, state } = setup(t);
  const endsAt = now + 37 * 60_000;
  const request = { action: "start", consent: true, endsAt };
  for (const invalid of [{ consent: false }, { hours: 1 }, { endsAt: now }, { endsAt: now - 1 },
    { endsAt: String(endsAt) }, { endsAt: endsAt + .1 }, { endsAt: now + 12 * 3600_000 + 1 }]) {
    await assert.rejects(mobileShift(db, field, now, { ...request, ...invalid }), { status: 400 });
  }
  const shift = await mobileShift(db, field, now, request);
  assert.equal(shift.endsAt, endsAt);
  const token = "Bearer " + shift.token;
  await mobileFix(db, token, { ...fix, id: shift.id, capturedAt: endsAt - 1 }, endsAt - 1);
  assert.equal((await state(manager, endsAt - 1)).shares.length, 1);
  assert.equal((await state(manager, endsAt)).shares.length, 0);
  await assert.rejects(mobileFix(db, token, { ...fix, id: shift.id, capturedAt: endsAt }, endsAt), { status: 410 });
});

test("a locked phone has one bounded, self-only shift with no history and no account credential", async t => {
  const { db, sql, state, write } = setup(t);
  for (const invalid of [{ consent: false }, { hours: 48 }, { action: "pair" }])
    await assert.rejects(mobileShift(db, field, now, { ...start, ...invalid }), { status: 400 });
  await assert.rejects(mobileShift(db, { ...field, supportWorkOrderId: "support" }, now, start), { status: 403 });
  const { id, token, endsAt } = await mobileShift(db, field, now, start);
  const auth = "Bearer " + token;
  const send = (at, values = {}) => mobileFix(db, auth, { ...fix, id, capturedAt: at, ...values }, at);
  assert.equal(endsAt, now + 8 * 3600_000);
  assert.match(token, /^mobile\.[a-f0-9-]{72}$/);
  assert.equal(JSON.stringify(sql.prepare("SELECT * FROM trade_fleet_shares").get()).includes(token), false);
  assert.deepEqual(await mobileShift(db, field, now), { ok: true, business: "Dispatch", mine: { id, endsAt, vehicle: null, background: true } });
  await assert.rejects(mobileShift(db, driver, now, start), { status: 409 });
  await assert.rejects(write(driver, { ...fix, id }), { status: 409 });
  await assert.rejects(mobileFix(db, "Bearer bogus", { ...fix, id }, now), { status: 401 });
  await assert.rejects(send(now, { id: "someone-else" }), { status: 410 });
  for (const invalid of [{ accuracy: -1 }, { lng: 181 }, { capturedAt: now - 60001 }, { capturedAt: now + 15001 }])
    await assert.rejects(send(now, invalid), { status: 400 });
  for (const other of [coworker, { ...field, ownerUid: "b" }, manager]) {
    await mobileShift(db, other, now, { action: "stop", id });
    assert.equal((await mobileShift(db, other, now)).mine, null);
  }
  await send(now);
  await send(now + 500, { lat: -38 });
  await send(now + 600, { capturedAt: now + 100 });
  assert.equal((await state(manager)).shares[0].point.lat, -38);
  assert.equal((await state({ ...manager, ownerUid: "other" })).shares.length, 0);
  const later = now + 600_000;
  assert.equal((await state(manager, later)).shares[0].point, null);
  await clearExpiredFleetShares(db, later);
  assert.equal(sql.prepare("SELECT lat FROM trade_fleet_shares").get().lat, null);
  await send(later);
  assert.equal((await state(manager, later)).shares[0].point.lat, fix.lat);
  await assert.rejects(send(endsAt), { status: 410 });
  const next = await mobileShift(db, driver, endsAt, start);
  await mobileFix(db, auth, { action: "stop", id: next.id }, endsAt);
  await mobileFix(db, "Bearer " + next.token, { ...fix, id: next.id, capturedAt: endsAt }, endsAt);
  await mobileFix(db, "Bearer " + next.token, { action: "stop", id: next.id }, endsAt);
  assert.equal(sql.prepare("SELECT COUNT(*) n FROM trade_fleet_shares").get().n, 0);
});

test("stopping on the web, withdrawing approval or revoking a field session disables the shift token", async t => {
  for (const revoke of ["manager", "UPDATE trade_accounts SET account_status='suspended'",
    "DELETE FROM trade_account_verification_reviews", "UPDATE trade_team_members SET status='inactive'",
    "UPDATE trade_field_sessions SET status='revoked'", "UPDATE trade_field_sessions SET expires_at='2025'"]) {
    const { db, sql, write } = setup(t);
    const { id, token } = await mobileShift(db, field, now, start);
    if (revoke === "manager") await write(manager, { action: "stop", id });
    else sql.exec(revoke);
    await assert.rejects(mobileFix(db, "Bearer " + token, { ...fix, id }, now), { status: 410 });
  }
});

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
