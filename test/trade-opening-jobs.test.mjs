import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, afterEach, beforeEach, test } from "node:test";
import ts from "typescript";
import { migratedDataforceSqlite } from "./helpers/trade-dataforce-database.mjs";
import * as collaboration from "../src/lib/trade-job-collaboration.ts";
import * as lifecycle from "../src/lib/trade-job-lifecycle.ts";
import * as permissions from "../src/lib/trade-field-permissions.ts";

const source = name => readFileSync(new URL("../src/" + name + ".ts", import.meta.url), "utf8");
function compile(code, dependencies) {
  const js = ts.transpileModule(code, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const exports = {};
  new Function("exports", "require", js)(exports, name => {
    assert.ok(Object.hasOwn(dependencies, name), name);
    return dependencies[name];
  });
  return exports;
}

// Execute the actual full-sync cohort, so a future scope or ordering change
// cannot silently diverge from what the first screen shows.
const sync = source("app/api/trade-team/sync/route");
const cohort = compile(`
  import { jobMemberSql } from "./collaboration";
  ${sync.match(/const MAX_SYNC_JOBS = \d+;/)[0]}
  ${sync.slice(sync.indexOf("function syncJobCancelledSql"), sync.indexOf("type OfflineAction"))}
  export { ACCESSIBLE_JOB_COHORT_SQL };
`, { "./collaboration": collaboration }).ACCESSIBLE_JOB_COHORT_SQL;
const { sqlite } = migratedDataforceSqlite();
after(() => sqlite.close());
const queries = [];
const db = { getD1: () => ({ prepare(sql) {
  queries.push(sql);
  const statement = sqlite.prepare(sql);
  return { bind: (...args) => ({
    first: async () => statement.get(...args),
    all: async () => ({ results: statement.all(...args) }),
  }) };
} }) };
const mobile = compile(source("lib/trade-mobile-server"), {
  "../../db": db, "cloudflare:workers": { env: { AEA_MOBILE_MIN_IOS_VERSION: "1.2.0" } },
});
const preview = compile(source("lib/trade-opening-jobs"), {
  "../../db": db, "./trade-mobile-server": mobile, "./trade-job-lifecycle": lifecycle,
  "./trade-job-collaboration": collaboration,
});
let access;
let manual;
const route = compile(source("app/api/field/access/route"), {
  "../../../../../db": db, "@/lib/trade-opening-jobs": preview,
  "@/lib/admin-server": { mfaErrorResponse: () => null },
  "@/lib/trade-field-permissions": permissions,
  "@/lib/trade-team-server": { requireInstallerTeamAccess: async () => {
    if (!access) throw new Error("AUTH_REQUIRED");
    return access;
  } },
  "@/lib/creditex-manual-field-server": {
    requireManualFieldMember: async () => { if (!manual) throw new Error("AUTH_REQUIRED"); return { displayName: "Test" }; },
    hasManualFieldAssignment: async () => true,
  },
});
const headers = { "x-aea-device-id": "device-1", "x-aea-platform": "ios", "x-aea-app-version": "1.3.8" };
async function read(overrides = {}, query = "?openingJobs=1") {
  const response = await route.GET(new Request("https://app.test/api/field/access" + query, {
    headers: { ...headers, ...overrides },
  }));
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  return response.json();
}

function addJob(id, member = "me", stage = "scheduled", business = "owner") {
  sqlite.prepare(`INSERT INTO trade_work_orders
    (id,firebase_uid,partner_type,work_number,title,site_area,service_category,stage,assignee_member_id,created_at,updated_at)
    VALUES (?,?,'installer',?,?,'Private address','electrical',?,?,'',?)`)
    .run(id, business, "J-" + id, "Job " + id, stage, member, id);
  sqlite.prepare(`INSERT INTO trade_crm_job_details
    (id,work_order_id,firebase_uid,customer_source,description,created_at,updated_at)
    VALUES (?,?,?,'trade_owned','Private notes','','')`).run("detail-" + id, id, business);
}

beforeEach(() => {
  manual = false;
  queries.length = 0;
  access = { memberId: "me", actorUid: "worker", ownerUid: "owner", isOwner: false,
    canViewFieldEvidence: true, jobScope: "own", displayName: "Worker", businessName: "Team" };
  sqlite.exec(`BEGIN;
    INSERT INTO trade_team_members(id,owner_uid,member_uid,email,display_name,status,invited_at,created_at,updated_at,can_view_field_evidence,job_scope)
      VALUES('me','owner','worker','me@example.test','Worker','active','','','',1,'own'),
            ('other','owner','other','other@example.test','Other','active','','','',1,'own');
    INSERT INTO trade_mobile_devices(id,owner_uid,actor_uid,member_id,device_id,platform,app_version,registered_at,last_seen_at,updated_at)
      VALUES('device','owner','worker','me','device-1','ios','1.2.0','','','');`);
  addJob("own");
  addJob("elsewhere", "me", "scheduled", "another");
  addJob("unassigned", "other");
});
afterEach(() => sqlite.exec("ROLLBACK"));

async function verifiedCards() {
  const result = await read();
  assert.equal(result.ok, true);
  assert.ok(Array.isArray(result.openingJobs));
  const ids = sqlite.prepare(cohort).all(access.ownerUid, access.jobScope, access.memberId).map(job => job.id);
  assert.deepEqual(result.openingJobs.map(job => job.id), ids);
  return result.openingJobs;
}

test("field access defaults to no preview, opt-in is read-only and returns only bounded card fields", async () => {
  const ordinary = await read({}, "");
  assert.equal("openingJobs" in ordinary, false);
  assert.equal(queries.length, 0);
  const cards = await verifiedCards();
  assert.deepEqual(cards, [{ id: "own", title: "Job own", workNumber: "J-own", scheduledStart: "",
    stage: "scheduled", appointmentStartsAt: "", lifecycleStatus: "scheduled" }]);
  assert.equal(queries.length, 2);
  assert.ok(queries.every(sql => !/\b(INSERT|UPDATE|DELETE)\b/i.test(sql)));
  assert.equal(sqlite.prepare("SELECT app_version FROM trade_mobile_devices").get().app_version, "1.2.0");
  sqlite.exec("UPDATE trade_work_orders SET title=printf('%500s', 'long')");
  assert.equal((await verifiedCards())[0].title.length, 160);
});

test("field cards follow the primary worker plus collaborating visits, redact protected titles and exclude lost jobs", async () => {
  for (const stage of ["cancelled", "imported", "completed", "blocked"]) addJob(stage, "me", stage);
  for (const id of ["lost", "lead", "private", "archived"]) addJob(id);
  sqlite.exec(`UPDATE trade_work_orders SET source_type='opportunity' WHERE id='lead';
    UPDATE trade_work_orders SET record_status='archived' WHERE id='archived';
    UPDATE trade_crm_job_details SET customer_source='platform_private' WHERE work_order_id='private';
    UPDATE trade_crm_job_details SET pipeline_stage='lost' WHERE work_order_id='lost';
    INSERT INTO trade_crm_appointments(id,work_order_id,firebase_uid,assignee_member_id,title,starts_at,status,created_at,updated_at)
      VALUES ('visit','unassigned','owner','me','','2026-11-07T08:00','scheduled','',''),
        ('hidden','own','owner','other','','2026-11-07T16:00','scheduled','','');`);
  const cards = await verifiedCards();
  assert.equal(cards.length, 6);
  const find = id => cards.find(card => card.id === id);
  assert.equal(find("lead").title, "electrical job");
  assert.equal(find("private").title, "electrical job");
  assert.equal(find("blocked").lifecycleStatus, "partial");
  assert.equal(find("completed").lifecycleStatus, "completed");
  assert.equal(find("unassigned").appointmentStartsAt, "2026-11-07T08:00");
  assert.equal(find("own").appointmentStartsAt, "");
  sqlite.exec("UPDATE trade_crm_appointments SET status='cancelled'");
  assert.equal((await verifiedCards()).some(card => card.id === "unassigned"), false);
});

test("scope is omitted on unregistered, revoked, incompatible, changed or denied access without changing normal permissions", async () => {
  const ordinary = await read({}, "");
  for (const change of [{ "x-aea-device-id": "" }, { "x-aea-device-id": "unknown-1" }, { "x-aea-platform": "" },
    { "x-aea-platform": "android" }, { "x-aea-app-version": "1.0.0" }, { "x-aea-app-version": "" }]) {
    assert.deepEqual(await read(change), ordinary);
  }
  const worker = access;
  for (const change of [{ jobScope: "unsupported" }, { canViewFieldEvidence: false }, { actorUid: "other" },
    { ownerUid: "another" }, { memberId: "other" }, { supportWorkOrderId: "own" }, { jobScope: "team" }]) {
    access = { ...worker, ...change };
    assert.deepEqual(await read(), await read({}, ""));
  }
  access = worker;
  sqlite.exec("UPDATE trade_team_members SET can_view_field_evidence=0 WHERE id='me'");
  assert.deepEqual(await read(), ordinary);
  sqlite.exec("UPDATE trade_team_members SET can_view_field_evidence=1; UPDATE trade_mobile_devices SET status='revoked'");
  assert.deepEqual(await read(), ordinary);
  access = null;
  assert.equal((await read()).ok, false);
  manual = true;
  const result = await read();
  assert.equal(result.mode, "creditex_manual");
  assert.equal("openingJobs" in result, false);
});

test("PIN cards require a matching active field session through the final read", async () => {
  access = { ...access, actorUid: "field-member:me", fieldSessionId: "session" };
  sqlite.exec(`UPDATE trade_mobile_devices SET actor_uid='field-member:me';
    INSERT INTO trade_field_sessions(id,owner_uid,team_member_id,token_hash,device_id,platform,app_version,expires_at,last_seen_at,created_at,updated_at)
      VALUES('session','owner','me',lower(hex(zeroblob(32))),'device-1','ios','1.3.8',
        strftime('%Y-%m-%dT%H:%M:%fZ','now','+1 hour'),datetime('now'),datetime('now'),datetime('now'));`);
  assert.equal((await verifiedCards()).length, 1);
  sqlite.exec("UPDATE trade_field_sessions SET status='revoked'");
  assert.equal("openingJobs" in await read(), false);
});

test("crew lead visibility follows active membership even if access was checked before a crew change", async () => {
  sqlite.exec(`INSERT INTO trade_crews(id,owner_uid,name,lead_member_id,created_at,updated_at) VALUES ('crew','owner','Crew','me','','');
    INSERT INTO trade_crew_members VALUES ('owner','crew','me',''), ('owner','crew','other','');
    UPDATE trade_team_members SET job_scope='team' WHERE id='me'`);
  access = { ...access, jobScope: "team" };
  assert.equal("openingJobs" in await read(), false);
  access = { ...access, jobScope: "own", crewId: "crew", crewLead: true };
  assert.equal((await verifiedCards()).length, 2);
  sqlite.exec("UPDATE trade_team_members SET status='archived' WHERE id='other'");
  assert.equal((await verifiedCards()).length, 1);
});

test("a verified empty schedule stays distinct from denied access and team access matches the 500 job cap", async () => {
  sqlite.exec("UPDATE trade_work_orders SET assignee_member_id='other'");
  assert.deepEqual(await verifiedCards(), []);
  access = { ...access, jobScope: "team" };
  sqlite.exec("UPDATE trade_team_members SET job_scope='team' WHERE id='me'");
  for (let i = 0; i < 503; i++) addJob("done" + i, "other", "completed");
  const cards = await verifiedCards();
  assert.equal(cards.length, 500);
  assert.equal(cards[0].stage, "scheduled");
  assert.equal(cards[1].stage, "scheduled");
  assert.equal(cards[2].stage, "completed");
});
