import * as crews from "../src/lib/trade-crews.ts";
import * as delegation from "../src/lib/trade-team-delegation.ts";
import * as recentSignIn from "../src/lib/privileged-sign-in.ts";
import * as jobCollaboration from "../src/lib/trade-job-collaboration.ts";
import * as teamPresence from "../src/lib/trade-team-presence.ts";
import { mfaErrorResponse } from "./helpers/admin-response-fixture.mjs";
import assert from "node:assert/strict";
import { certificateTestDependency, installCreditexTrainingFixture } from "./helpers/creditex-training-fixture.mjs";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import { createHash } from "node:crypto";
import ts from "typescript";

const source = fs.readFileSync(new URL("../src/app/api/trade-team/route.ts", import.meta.url), "utf8");

class Statement {
  constructor(database, sql, values = []) { this.database = database; this.sql = sql; this.values = values; }
  bind(...values) { return new Statement(this.database, this.sql, values); }
  async first() { return this.database.prepare(this.sql).get(...this.values) || null; }
  async all() { return { results: this.database.prepare(this.sql).all(...this.values) }; }
  runSync() {
    const result = this.database.prepare(this.sql).run(...this.values);
    return { success: true, meta: { changes: Number(result.changes) } };
  }
  async run() { return this.runSync(); }
}

function d1(database) {
  return {
    prepare: (sql) => new Statement(database, sql),
    async batch(statements) {
      database.exec("BEGIN");
      try {
        const results = statements.map((statement) => statement.runSync());
        database.exec("COMMIT");
        return results;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

const managerAccess = {
  ownerUid: "owner-1", actorUid: "manager-uid", memberId: "manager-1", businessName: "Installer",
  displayName: "Delegated Manager", isOwner: false, canManageTeam: true, canEditTeamPermissions: false,
  canCreateJobs: false, canManageJobs: false, canAssignJobs: false, jobScope: "team",
  canViewCustomers: false, canManageCustomers: false, canViewQuotes: false, canManageQuotes: false,
  canSendQuotes: false, canViewInvoices: false, canManageInvoices: false, canViewPriceBook: false,
  canManagePriceBook: false, canApplyDiscounts: false, scheduleScope: "team", canRescheduleJobs: false,
  canViewFieldEvidence: false, canManageFieldEvidence: false, canManageForms: false, canRunReports: false, canSearchCustomers: false,
  canViewLeads: false, canManageLeads: false,
};

function loadRoute(database, aborted, currentAccess = managerAccess, { sent = [], deliveryStatus = "sent", beforeBatch } = {}) {
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    fileName: "src/app/api/trade-team/route.ts",
  }).outputText;
  const moduleRecord = { exports: {} }; const databaseBinding = d1(database);
  if (beforeBatch) {
    const batch = databaseBinding.batch;
    databaseBinding.batch = async statements => { beforeBatch(statements); return batch(statements); };
  }
  const mocks = {
    "@/lib/trade-crews": crews,
    "@/lib/trade-team-delegation": delegation,
    "@/lib/privileged-sign-in": recentSignIn,
    "@/lib/trade-team-presence": teamPresence,
    "@/lib/trade-job-collaboration": jobCollaboration, "./trade-job-collaboration": jobCollaboration,
    "../../../../db": { getD1: () => databaseBinding },
    "@/lib/admin-server": { mfaErrorResponse, adminJson: (value, status = 200) => Response.json(value, { status }),
      cleanAdminText: (value, maximum) => String(value || "").trim().slice(0, maximum), sameOrigin: () => true },
    "@/lib/firebase-server": { requireFirebaseIdentity: async () => ({ uid: "manager-uid" }) },
    "@/lib/trade-team-invitation-server": {
      TradeTeamInvitationError: class extends Error {},
      acceptTradeTeamInvitation: async () => { throw new Error("Invitation acceptance is outside this lifecycle fixture"); },
      tradeTeamInviteTokenHash: async (token) => createHash("sha256").update(token).digest("base64url"),
    },
    "@/lib/trade-team-invitation-email": {
      sendTradeTeamInvitationEmail: async (input) => {
        const saved = database.prepare("SELECT team_member_id FROM trade_team_invites WHERE id = ?").get(input.inviteId);
        assert.ok(saved, "invitation must be committed before email dispatch");
        assert.equal(database.prepare("SELECT email FROM trade_team_members WHERE id = ?").get(saved.team_member_id).email, input.email);
        sent.push(input);
        return { status: deliveryStatus, message: `Invitation ${deliveryStatus}` };
      },
    },
    "@/lib/trade-team-server": { requireInstallerTeamAccess: async () => currentAccess,
      canManageTeam: (value) => value.isOwner || value.canManageTeam,
      canAssignJob: () => false, assignedJob: async () => { throw new Error("not used"); } },
    "@/lib/trade-team-sync-server": { guardedOnlineChildMutationBatch: async () => {}, guardedOnlineJobMutationBatch: async () => {},
      jobSyncChangeStatements: () => [], nextJobRevision: (value) => Number(value) + 1 },
    "@/lib/trade-mobile-device-revocation": { abortMemberDeviceUploads: async (ownerUid, memberId) => aborted.push({ ownerUid, memberId }) },
    "@/lib/trade-team-lifecycle-policy.mjs": { memberLifecycleDecision: (access, target) => {
      if (target.memberUid === access.ownerUid) return { allowed: false, reason: "owner_protected" };
      if (target.memberId === access.memberId || target.memberUid === access.actorUid) return { allowed: false, reason: "self_protected" };
      return { allowed: true };
    } },
    "@/lib/trade-field-access-policy.mjs": {
      normalizeFieldAccessName: (value) => String(value || "").normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("en-AU").slice(0, 160),
    },
    "@/lib/trade-rental-schema-guards": {
      ensureTradeRentalSchemaGuards: async () => {},
    },
    "@/lib/trade-rental-assignment-server": {
      isRentalInspectionAssignmentConflict: () => false,
      rentalInspectionAssignmentStatements: () => [],
    },
  };
  const require = (specifier) => {
    if (Object.hasOwn(mocks, specifier)) return mocks[specifier];
    const dependency = certificateTestDependency(specifier); if (dependency) return dependency;
    throw new Error(`Unexpected module dependency: ${specifier}`);
  };
  new Function("require", "module", "exports", output)(require, moduleRecord, moduleRecord.exports);
  return moduleRecord.exports;
}

function fixture() {
  const database = new DatabaseSync(":memory:");
  const permissionColumns = ["can_view_leads", "can_manage_leads", "can_create_jobs", "can_manage_jobs", "can_assign_jobs", "can_view_customers",
    "can_manage_customers", "can_view_quotes", "can_manage_quotes", "can_send_quotes", "can_send_sms", "can_view_invoices",
    "can_manage_invoices", "can_view_price_book", "can_manage_price_book", "can_apply_discounts",
    "can_reschedule_jobs", "can_manage_team", "can_edit_team_permissions", "can_view_field_evidence",
    "can_manage_field_evidence", "can_manage_forms", "can_receive_customer_qa_notifications", "can_run_reports", "can_search_customers"];
  database.exec(`
    CREATE TABLE trade_team_members (
      id text PRIMARY KEY, owner_uid text NOT NULL, member_uid text NOT NULL, email text NOT NULL,
      display_name text NOT NULL, first_name text NOT NULL, last_name text NOT NULL, phone text NOT NULL,
      field_username text NOT NULL DEFAULT '', field_username_normalized text NOT NULL DEFAULT '',
      schedule_colour text NOT NULL DEFAULT 'emerald', capabilities text NOT NULL, role text NOT NULL, ${permissionColumns.map((column) => `${column} integer NOT NULL DEFAULT 0`).join(", ")},
      job_scope text NOT NULL, schedule_scope text NOT NULL, status text NOT NULL,
      invited_at text NOT NULL, accepted_at text NOT NULL, last_active_at text NOT NULL,
      created_at text NOT NULL, updated_at text NOT NULL
    );
    CREATE TABLE trade_team_invites (id text PRIMARY KEY, team_member_id text NOT NULL, owner_uid text NOT NULL,
      token_hash text NOT NULL, expires_at text NOT NULL, consumed_at text NOT NULL, created_at text NOT NULL);
    CREATE TABLE trade_mobile_devices (id text PRIMARY KEY, owner_uid text NOT NULL, member_id text NOT NULL,
      status text NOT NULL, push_token text NOT NULL, push_token_updated_at text NOT NULL, revoked_at text NOT NULL,
      revoked_by_uid text NOT NULL, updated_at text NOT NULL,
      voip_push_token text NOT NULL DEFAULT '', native_call_capable integer NOT NULL DEFAULT 0);
    CREATE TABLE trade_field_access_codes (id text PRIMARY KEY, owner_uid text NOT NULL, team_member_id text NOT NULL,
      status text NOT NULL, updated_at text NOT NULL);
    CREATE TABLE trade_field_sessions (id text PRIMARY KEY, owner_uid text NOT NULL, team_member_id text NOT NULL,
      status text NOT NULL, revoked_at text NOT NULL, updated_at text NOT NULL);
    CREATE TABLE trade_team_member_files (id text PRIMARY KEY, owner_uid text NOT NULL, team_member_id text NOT NULL,
      status text NOT NULL, created_at text NOT NULL, owner_private integer NOT NULL DEFAULT 0);
    CREATE TABLE trade_team_member_credentials (id text PRIMARY KEY, owner_uid text NOT NULL, team_member_id text NOT NULL,
      credential_type text NOT NULL, name text NOT NULL, credential_number text NOT NULL, issuer text NOT NULL,
      jurisdiction text NOT NULL, expires_at text NOT NULL, status text NOT NULL, file_id text NOT NULL,
      created_at text NOT NULL, updated_at text NOT NULL);
    CREATE TABLE trade_team_member_events (id text PRIMARY KEY, owner_uid text NOT NULL, team_member_id text NOT NULL,
      actor_uid text NOT NULL, entity_type text NOT NULL, entity_id text NOT NULL, event_type text NOT NULL,
      metadata text NOT NULL, created_at text NOT NULL);
    CREATE TABLE trade_accounts (firebase_uid text PRIMARY KEY, capabilities text NOT NULL, brand_theme_key text NOT NULL DEFAULT 'emerald_navy');
    CREATE TABLE trade_work_orders (id text PRIMARY KEY, firebase_uid text NOT NULL, assignee_member_id text NOT NULL);
  `);
  database.exec(fs.readFileSync(new URL("../drizzle/0231_trade_crews.sql", import.meta.url), "utf8"));
  database.exec(fs.readFileSync(new URL("../drizzle/0269_trade_access_roles.sql", import.meta.url), "utf8"));
  const columns = permissionColumns.join(", ");
  database.exec(fs.readFileSync(new URL("../drizzle/0219_trade_team_presence.sql", import.meta.url), "utf8"));
  const zeros = permissionColumns.map(() => "0").join(", ");
  const insertMember = (id, memberUid, status, updatedAt, manageTeam = 0) => {
    const values = permissionColumns.map((column) => column === "can_manage_team" ? manageTeam : 0).join(", ");
    database.exec(`INSERT INTO trade_team_members
      (id, owner_uid, member_uid, email, display_name, first_name, last_name, phone, capabilities, role,
       ${columns}, job_scope, schedule_scope, status, invited_at, accepted_at, last_active_at, created_at, updated_at)
      VALUES ('${id}', 'owner-1', '${memberUid}', '${id}@test.invalid', '${id}', '', '', '', '[]', 'field',
       ${values || zeros}, 'team', 'team', '${status}', '', '', '', '2026-08-12T00:00:00.000Z', '${updatedAt}')`);
  };
  insertMember("owner-member", "owner-1", "active", "2026-08-12T00:00:00.000Z", 1);
  insertMember("manager-1", "manager-uid", "active", "2026-08-12T00:00:00.000Z", 1);
  insertMember("target-1", "target-uid", "active", "2026-08-12T00:00:00.000Z");
  database.exec(`
    INSERT INTO trade_accounts (firebase_uid, capabilities) VALUES ('owner-1', '[]');
    INSERT INTO trade_mobile_devices VALUES ('device-1', 'owner-1', 'target-1', 'active', 'push-secret', '', '', '', '2026-08-12T00:00:00.000Z', 'private-voip-token', 1);
    INSERT INTO trade_field_access_codes VALUES ('field-code-1', 'owner-1', 'target-1', 'active', '2026-08-12T00:00:00.000Z');
    INSERT INTO trade_field_sessions VALUES ('field-session-1', 'owner-1', 'target-1', 'active', '', '2026-08-12T00:00:00.000Z');
    INSERT INTO trade_team_invites VALUES ('invite-1', 'target-1', 'owner-1', 'hash', '2026-09-12T00:00:00.000Z', '', '2026-08-12T00:00:00.000Z');
    INSERT INTO trade_team_member_files VALUES ('file-1', 'owner-1', 'target-1', 'active', '2026-08-12T00:00:00.000Z', 0);
    INSERT INTO trade_team_member_credentials VALUES ('credential-1', 'owner-1', 'target-1', 'licence', 'Licence', 'L1', 'Issuer', 'VIC', '', 'active', 'file-1', '2026-08-12T00:00:00.000Z', '2026-08-12T00:00:00.000Z');
    INSERT INTO trade_work_orders VALUES ('job-1', 'owner-1', 'target-1');
  `);
  installCreditexTrainingFixture(database, { qualified: false });
  return database;
}

async function patch(route, body) {
  return route.PATCH(new Request("https://test/api/trade-team", {
    method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }));
}

for (const [requestedCapability, storedCapability] of [
  ["minimum-rental-standards", "rental-inspection"],
  ["rental-inspection", "minimum-rental-standards"],
]) {
  test(`team filters include saved ${storedCapability} when requesting ${requestedCapability}`, async (t) => {
    const database = fixture(); t.after(() => database.close());
    database.prepare("UPDATE trade_team_members SET capabilities=? WHERE id='target-1'").run(JSON.stringify([storedCapability, "controls", "mounting-hardware"]));
    const before = database.prepare("SELECT capabilities FROM trade_team_members WHERE id='target-1'").get().capabilities;
    const route = loadRoute(database, [], { ...managerAccess, canAssignJobs: true });
    const response = await route.GET(new Request(`https://test/api/trade-team?capability=${requestedCapability}&assigneeCapability=${requestedCapability}`));
    assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
    const payload = await response.json();
    assert.deepEqual(payload.members.map(member => member.id), ["target-1"]);
    assert.deepEqual(payload.members[0].capabilities, ["minimum-rental-standards", "controls", "mounting-hardware"]);
    assert.equal(payload.roster.total, 1);
    assert.deepEqual(payload.assignees.map(member => member.id).sort(), ["owner-member", "target-1"]);
    assert.equal(payload.assigneeRoster.total, 2);
    assert.deepEqual(payload.assignees.find(member => member.id === "target-1").capabilities, ["minimum-rental-standards", "controls", "mounting-hardware"]);
    assert.equal(database.prepare("SELECT capabilities FROM trade_team_members WHERE id='target-1'").get().capabilities, before);
  });
}

test("roster search accepts domestic or international phone formatting and treats symbols literally", async t => {
  const database = fixture(); t.after(() => database.close());
  database.exec(`UPDATE trade_team_members SET phone='+61412345678', email='t_eam@test.invalid' WHERE id='target-1';
    UPDATE trade_team_members SET phone='(03) 9000 1000' WHERE id='manager-1';`);
  const route = loadRoute(database, []);
  const search = async value => {
    const response = await route.GET(new Request("https://test/api/trade-team?search=" + encodeURIComponent(value)));
    assert.equal(response.status, 200);
    return (await response.json()).members.map(member => member.id);
  };
  for (const value of ["0412 345 678", "+61 (412) 345-678", "0412", "T_Eam", "_"]) assert.deepEqual(await search(value), ["target-1"]);
  assert.deepEqual(await search("+61 3 9000 1000"), ["manager-1"]);
  assert.deepEqual(await search("%"), []);
});

test("document review pages use only the active business's shared, active, dated records", async t => {
  const database = fixture(); t.after(() => database.close());
  const route = loadRoute(database, []);
  const roster = async (params, api = route) => {
    const response = await api.GET(new Request("https://test/api/trade-team?" + params));
    assert.equal(response.status, 200);
    return response.json();
  };
  const date = days => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const insert = database.prepare(`INSERT INTO trade_team_member_files
    (id, owner_uid, team_member_id, status, created_at, owner_private, expires_at) VALUES (?, ?, ?, ?, '', ?, ?)`);
  insert.run("private", "owner-1", "owner-member", "active", 1, date(-10));
  insert.run("deleted", "owner-1", "owner-member", "deleted", 0, date(-10));
  insert.run("foreign", "owner-2", "owner-member", "active", 0, date(-10));
  insert.run("invalid", "owner-1", "owner-member", "active", 0, "2026-02-30");
  insert.run("current", "owner-1", "owner-member", "active", 0, date(31));
  insert.run("expiring", "owner-1", "manager-1", "active", 0, date(30));
  insert.run("today", "owner-1", "target-1", "active", 0, date(0));
  insert.run("expired", "owner-1", "target-1", "active", 0, date(-1));
  const first = await roster("status=documents&pageSize=1");
  assert.equal(first.roster.total, 2);
  assert.equal(first.roster.totalPages, 2);
  assert.deepEqual(first.members.map(m => [m.id, m.fileExpiryStatus]), [["manager-1", "expiring"]]);
  const second = await roster("status=documents&pageSize=1&page=2");
  assert.deepEqual(second.members.map(m => [m.id, m.fileExpiryStatus]), [["target-1", "expired"]]);
  const all = await roster("status=all");
  assert.equal(all.members.find(m => m.id === "owner-member").fileExpiryStatus, "current");
  assert.equal((await roster("status=documents&search=target")).roster.total, 1);
  const unprivileged = loadRoute(database, [], { ...managerAccess, canManageTeam: false, canAssignJobs: true });
  const hidden = await roster("status=documents", unprivileged);
  assert.equal(hidden.roster.total, 0);
  assert.deepEqual(hidden.members, []);
  assert.ok(hidden.assignees.length && hidden.assignees.every(m => !("fileExpiryStatus" in m)));
  database.exec("UPDATE trade_team_members SET status='suspended' WHERE id='manager-1'; DELETE FROM trade_team_member_files WHERE id = 'expired'");
  const active = await roster("status=documents");
  assert.deepEqual(active.members.map(m => [m.id, m.fileExpiryStatus]), [["target-1", "expiring"]]);
});

test("access reviews include active members and the owner, excluding inactive or other business records", async t => {
  const database = fixture(); t.after(() => database.close());
  const route = loadRoute(database, []);
  const members = async status => {
    const response = await route.GET(new Request("https://test/api/trade-team?status=" + status));
    return (await response.json()).members.map(m => m.id);
  };
  assert.deepEqual(await members("team_managers"), ["manager-1", "owner-member"]);
  assert.deepEqual(await members("access_managers"), ["owner-member"]);
  database.exec(`UPDATE trade_team_members SET member_uid='' WHERE id='target-1';
    UPDATE trade_team_members SET can_edit_team_permissions=1 WHERE id='manager-1'`);
  assert.deepEqual(await members("not_joined"), ["target-1"]);
  assert.deepEqual(await members("access_managers"), ["manager-1", "owner-member"]);
  database.exec(`INSERT INTO trade_crews (owner_uid,id,name,lead_member_id,created_at,updated_at)
      VALUES ('owner-1','crew-a','Test crew','manager-1','','');
    INSERT INTO trade_crew_members VALUES ('owner-1','crew-a','manager-1','');
    UPDATE trade_team_members SET job_scope='own',schedule_scope='own',can_view_field_evidence=1,can_manage_field_evidence=1 WHERE id='target-1'`);
  assert.deepEqual(await members("access_managers"), ["owner-member"]);
  assert.deepEqual(await members("team_managers"), ["owner-member"]);
  assert.deepEqual(await members("extended_access"), ["manager-1"]);
  const leader = (await (await route.GET(new Request("https://test/api/trade-team?status=extended_access"))).json()).members[0];
  assert.equal(leader.crewPosition, "lead");
  database.exec("UPDATE trade_team_members SET can_view_price_book=1 WHERE id='target-1'");
  assert.deepEqual(await members("extended_access"), ["manager-1","target-1"]);
  database.exec(`UPDATE trade_team_members SET last_active_at='2026-12-01' WHERE id='target-1';
    UPDATE trade_team_members SET status='archived' WHERE id='manager-1';
    UPDATE trade_team_members SET owner_uid='other' WHERE id='owner-member'`);
  assert.deepEqual(await members("not_joined"), []);
  assert.deepEqual(await members("access_managers"), []);
});

test('team payload inherits only the authorised employer theme without changing permissions', async () => {
  const database = fixture();
  try {
    database.prepare("UPDATE trade_accounts SET brand_theme_key='violet_sunset' WHERE firebase_uid='owner-1'").run();
    database.prepare("INSERT INTO trade_accounts(firebase_uid,capabilities,brand_theme_key) VALUES ('manager-uid','[]','amber_ink')").run();
    const before = database.prepare('SELECT * FROM trade_team_members ORDER BY id').all();
    const route = loadRoute(database, [], managerAccess);
    const response = await route.GET(new Request('https://test/api/trade-team?ownerUid=manager-uid&brandThemeKey=amber_ink'));
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.access.brandThemeKey, 'violet_sunset');
    assert.equal(result.access.permissions.canManageTeam, true);
    assert.equal(result.access.permissions.canEditTeamPermissions, false);
    assert.equal(result.access.permissions.canViewCustomers, false);
    assert.equal(result.access.permissions.canManageQuotes, false);
    assert.deepEqual(database.prepare('SELECT * FROM trade_team_members ORDER BY id').all(), before);
    assert.equal(database.prepare('SELECT COUNT(*) count FROM trade_team_member_events').get().count, 0);
  } finally { database.close(); }
});

test('team payload canonicalises an absent or unknown employer theme to the production default', async () => {
  const database = fixture();
  try {
    const route = loadRoute(database, [], managerAccess);
    for (const value of ['', 'arbitrary-css-value', 'VIOLET_SUNSET']) {
      database.prepare('UPDATE trade_accounts SET brand_theme_key=? WHERE firebase_uid=?').run(value, managerAccess.ownerUid);
      const response = await route.GET(new Request('https://test/api/trade-team'));
      assert.equal(response.status, 200); assert.equal((await response.json()).access.brandThemeKey, 'emerald_navy');
    }
  } finally { database.close(); }
});

test("general roster document totals exclude owner-private onboarding files", async () => {
  const database = fixture();
  try {
    database.exec("INSERT INTO trade_team_member_files(id,owner_uid,team_member_id,status,created_at,owner_private) VALUES ('private-contract', 'owner-1', 'target-1', 'active', '2026-08-12T00:00:00.000Z', 1)");
    for (const access of [managerAccess, { ...managerAccess, actorUid: "owner-1", memberId: "owner-member", isOwner: true }]) {
      const route = loadRoute(database, [], access);
      const response = await route.GET(new Request("https://test/api/trade-team"));
      const result = await response.json();
      assert.equal(response.status, 200, result.error);
      assert.equal(result.members.find(member => member.id === "target-1").fileCount, 1);
      assert.doesNotMatch(JSON.stringify(result), /private-contract/);
    }
  } finally { database.close(); }
});

async function post(route, body) {
  return route.POST(new Request("https://test/api/trade-team", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }));
}

test("management grants require a recent business sign-in and only the owner sees the scoped alert", async t => {
  const database = fixture(); t.after(() => database.close());
  const now = Math.floor(Date.now() / 1000);
  const owner = { ...managerAccess, actorUid: "owner-1", memberId: "owner-member", isOwner: true };
  const stale = loadRoute(database, [], { ...owner, identity: { authTime: now - 3600 } });
  const grant = { action: "update_member", memberId: "target-1", expectedUpdatedAt: "2026-08-12T00:00:00.000Z",
    permissions: { canEditTeamPermissions: true }, authTime: now };
  const denied = await patch(stale, grant);
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).code, "RECENT_AUTH_REQUIRED");
  const pin = loadRoute(database, [], { ...managerAccess, canEditTeamPermissions: true, fieldSessionId: "session" });
  const pinDenied = await patch(pin, grant);
  assert.equal(pinDenied.status, 403);
  assert.equal((await pinDenied.json()).code, "BUSINESS_SIGN_IN_REQUIRED");
  assert.equal(database.prepare("SELECT count(*) n FROM trade_team_member_events").get().n, 0);
  assert.equal(database.prepare("SELECT status FROM trade_field_access_codes").get().status, "active");

  const fresh = loadRoute(database, [], { ...owner, identity: { authTime: now } });
  const accepted = await patch(fresh, grant);
  const saved = await accepted.json();
  assert.equal(accepted.status, 200, saved.error);
  const target = saved.members.find(member => member.id === "target-1");
  assert.equal(target.permissions.canManageTeam, true);
  assert.equal(target.recentManagementAccess, target.updatedAt);
  const roster = async route => (await (await route.GET(new Request("https://test/api/trade-team"))).json()).members;
  assert.ok((await roster(loadRoute(database, []))).every(member => !("recentManagementAccess" in member)));

  database.exec("UPDATE trade_team_member_events SET created_at = '2020-01-01T00:00:00.000Z'");
  assert.ok((await roster(fresh)).every(member => !("recentManagementAccess" in member)));
  database.exec("UPDATE trade_team_member_events SET owner_uid='other-business', created_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')");
  assert.ok((await roster(fresh)).every(member => !("recentManagementAccess" in member)));
  const revoked = await patch(stale, { ...grant, permissions: { canManageTeam: false }, expectedUpdatedAt: target.updatedAt });
  assert.equal(revoked.status, 200);
  assert.equal(database.prepare("SELECT can_edit_team_permissions FROM trade_team_members WHERE id='target-1'").get().can_edit_team_permissions, 0);
});

test("ordinary team work continues while stale sessions cannot create, invite or reinstate managers", async t => {
  const database = fixture(); t.after(() => database.close());
  const sent = [];
  const stale = loadRoute(database, [], { ...managerAccess, actorUid: "owner-1", memberId: "owner-member",
    isOwner: true, identity: { authTime: 0 } }, { sent });
  const expectedUpdatedAt = "2026-08-12T00:00:00.000Z";
  const base = { displayName: "New person", email: "new@example.test", canManageTeam: true };
  for (const action of ["add_member", "invite_member"]) {
    const response = await post(stale, { ...base, action });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, "RECENT_AUTH_REQUIRED");
  }
  database.exec("UPDATE trade_team_members SET member_uid='', can_manage_team=1 WHERE id='target-1'");
  const reissued = await post(stale, { action: "reissue_invite", memberId: "target-1", expectedUpdatedAt });
  assert.equal(reissued.status, 403);
  assert.equal(sent.length, 0);
  database.exec("UPDATE trade_team_members SET status='archived' WHERE id='target-1'");
  const restored = await patch(stale, { action: "restore_member", memberId: "target-1", expectedUpdatedAt });
  assert.equal(restored.status, 403);
  assert.equal(database.prepare("SELECT count(*) n FROM trade_team_member_events").get().n, 0);
  const added = await post(stale, { action: "add_member", displayName: "Field worker", permissions: { canViewFieldEvidence: true } });
  assert.equal(added.status, 201, JSON.stringify(await added.json()));
});

test("roster shows the selected call status within its business and no online status for inactive people", async () => {
  const database = fixture();
  try {
    database.exec("INSERT INTO trade_team_presence VALUES ('owner-1','target-1','busy','2026-09-30T08:00:00Z'),('other-owner','target-1','offline','2026-09-30T08:00:00Z')");
    const route = loadRoute(database, []);
    const result = await route.GET(new Request("https://test/api/trade-team"));
    assert.equal(result.status, 200);
    const body = await result.json();
    assert.equal(body.members.find(member => member.id === "target-1").presence, "busy");
    assert.equal(body.members.find(member => member.id === "owner-member").presence, "online");
    database.exec("UPDATE trade_team_members SET status='suspended' WHERE id='target-1'");
    const inactive = await (await route.GET(new Request("https://test/api/trade-team"))).json();
    assert.equal(inactive.members.find(member => member.id === "target-1").presence, null);
  } finally { database.close(); }
});

test("saving canonical personal services independently creates exact training todos without business approval", async () => {
  const database = fixture(); installCreditexTrainingFixture(database, { qualified: false });
  database.exec("ALTER TABLE trade_team_member_files ADD COLUMN category TEXT NOT NULL DEFAULT 'licence'");
  const route = loadRoute(database, []);
  const response = await patch(route, { action: "update_member", memberId: "target-1", capabilities: ["heating-cooling"], expectedUpdatedAt: "2026-08-12T00:00:00.000Z" });
  const saved = await response.json(); assert.equal(response.status, 200, saved.error);
  assert.equal(database.prepare("SELECT capabilities FROM trade_team_members WHERE id='target-1'").get().capabilities, '["heating-cooling"]');
  assert.equal(database.prepare("SELECT capabilities FROM trade_accounts WHERE firebase_uid='owner-1'").get().capabilities, '[]');
  const training = certificateTestDependency('trade-training-server');
  const onboarding = certificateTestDependency('creditex-onboarding-server');
  const loaded = { exports: {} };
  const output = ts.transpileModule(fs.readFileSync('src/app/api/trade-training/route.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const dependencies = { '../../../../db': { getD1: () => d1(database) }, '@/lib/admin-server': { mfaErrorResponse,}, '@/lib/bounded-json-request': {},
    '@/lib/creditex-onboarding-api': { creditexJson: (body, status = 200) => Response.json(body, { status }), creditexApiError: error => Response.json({ code: error.code }, { status: error.status || 503 }) },
    '@/lib/creditex-onboarding-server': onboarding, '@/lib/trade-training-server': training,
    '@/lib/training-questionnaire-store': certificateTestDependency('training-questionnaire-store'),
    '@/lib/trade-team-server': { requireInstallerTeamAccess: async () => managerAccess } };
  new Function('require', 'module', 'exports', output)(name => { assert.ok(dependencies[name], name); return dependencies[name]; }, loaded, loaded.exports);
  const trainingResponse = await loaded.exports.GET(new Request('https://test/api/trade-training?memberId=target-1'));
  const todo = await trainingResponse.json(); assert.equal(trainingResponse.status, 200);
  assert.ok(todo.modules.some(module => module.id === 'veu-6' && module.serviceCategory === 'heating-cooling' && module.businessServiceEnabled === false && module.status === 'required' && module.assessmentAvailable === true));
  const eligibility = await training.getCertificateActivityEligibility(d1(database), { ownerUid: 'owner-1', actorMemberId: 'manager-1', assignedMemberId: 'target-1', activityTemplateIds: ['veu-6'] });
  assert.equal(eligibility.eligible, false);
  const updatedAt = database.prepare("SELECT updated_at FROM trade_team_members WHERE id='target-1'").get().updated_at;
  const invalid = await patch(route, { action: 'update_member', memberId: 'target-1', capabilities: ['invented-service'], expectedUpdatedAt: updatedAt });
  assert.equal(invalid.status, 400);
  assert.equal(database.prepare("SELECT capabilities FROM trade_team_members WHERE id='target-1'").get().capabilities, '["heating-cooling"]');
  database.close();
});

test("delegated Team add creates an editable unique TLink username without requiring an office login", async () => {
  const database = fixture(); const sent = []; const route = loadRoute(database, [], managerAccess, { sent });
  const response = await post(route, { action: "add_member", firstName: "Jane", lastName: "Worker",
    displayName: "Jane Worker", fieldUsername: "Jane Field", phone: "0412 111 222" });
  const payload = await response.json();
  assert.equal(response.status, 201, payload.error);
  assert.equal(payload.ok, true);
  const created = database.prepare(`SELECT email, field_username, field_username_normalized, status
    FROM trade_team_members WHERE id = ?`).get(payload.createdMemberId);
  assert.equal(created.email, "");
  assert.equal(created.field_username, "Jane Field");
  assert.equal(created.field_username_normalized, "jane field");
  assert.equal(created.status, "active");
  assert.equal(sent.length, 0, "members without an email do not trigger an invitation email");
});

test("adding a member emails the persisted invitation and reissuing preserves access while replacing its token", async () => {
  const database = fixture(); const sent = [];
  try {
    const ownerAccess = { ...managerAccess, isOwner: true, actorUid: "owner-1", memberId: "owner-member" };
    const route = loadRoute(database, [], ownerAccess, { sent });
    const added = await post(route, { action: "add_member", displayName: "Alex Worker", fieldUsername: "Alex Worker",
      email: "Alex@Example.com", permissions: { canViewQuotes: true, canViewInvoices: true, jobScope: "own" } });
    const payload = await added.json();
    assert.equal(added.status, 201, payload.error);
    assert.ok(payload.createdMemberId);
    assert.equal(payload.delivery.status, "sent");
    assert.equal(sent.length, 1);
    assert.equal(sent[0].email, "alex@example.com");
    assert.equal(sent[0].businessName, "Installer");
    assert.equal(sent[0].inviteUrl, payload.invite.inviteUrl);
    const original = database.prepare("SELECT * FROM trade_team_invites WHERE team_member_id = ?").get(payload.createdMemberId);
    const originalToken = new URL(sent[0].inviteUrl).searchParams.get("invite");
    assert.equal(original.id, sent[0].inviteId);
    assert.equal(original.token_hash, createHash("sha256").update(originalToken).digest("base64url"));
    const before = database.prepare("SELECT can_view_quotes, can_view_invoices, job_scope, updated_at FROM trade_team_members WHERE id = ?").get(payload.createdMemberId);
    assert.equal(before.can_view_quotes, 1);
    assert.equal(before.can_view_invoices, 1);
    assert.equal(before.job_scope, "own");
    const reissued = await post(route, { action: "reissue_invite", memberId: payload.createdMemberId, expectedUpdatedAt: before.updated_at });
    const fresh = await reissued.json();
    assert.equal(reissued.status, 201, fresh.error);
    assert.equal(sent.length, 2);
    assert.notEqual(sent[1].inviteUrl, sent[0].inviteUrl);
    assert.equal(sent[1].email, "alex@example.com");
    assert.equal(database.prepare("SELECT count(*) count FROM trade_team_invites WHERE team_member_id = ?").get(payload.createdMemberId).count, 1);
    assert.equal(database.prepare("SELECT id FROM trade_team_invites WHERE id = ?").get(original.id), undefined);
    const after = database.prepare("SELECT can_view_quotes, can_view_invoices, job_scope FROM trade_team_members WHERE id = ?").get(payload.createdMemberId);
    assert.deepEqual({ ...after }, { can_view_quotes: 1, can_view_invoices: 1, job_scope: "own" });
    const events = database.prepare("SELECT metadata FROM trade_team_member_events WHERE team_member_id = ? AND event_type = 'member.invitation_email'").all(payload.createdMemberId);
    assert.equal(events.length, 2);
    assert.equal(JSON.parse(events[0].metadata).status, "sent");
    assert.ok(events.every(event => !event.metadata.includes(originalToken)), "audit metadata must not contain the bearer token");
  } finally { database.close(); }
});

for (const invitationState of ["expired", "absent"]) {
  test(`portal re-invite renews an ${invitationState} invitation without recreating the member or changing their records`, async () => {
    const database = fixture(); const sent = [];
    try {
      database.exec(`UPDATE trade_team_members SET member_uid = '', email = 'saved@example.com',
        first_name = 'Saved', last_name = 'Member', display_name = 'Saved Member', phone = '+61400111222',
        field_username = 'Saved Field', field_username_normalized = 'saved field', schedule_colour = 'rose',
        can_view_quotes = 1, can_view_invoices = 1, job_scope = 'own', service_states = '["VIC"]'
        WHERE id = 'target-1';
        UPDATE trade_team_invites SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = 'invite-1';
        INSERT INTO trade_team_member_events VALUES ('historic-event', 'owner-1', 'target-1', 'owner-1',
          'member', 'target-1', 'member.created', '{}', '2026-08-12T00:00:00.000Z');`);
      if (invitationState === "absent") database.exec("DELETE FROM trade_team_invites WHERE id = 'invite-1'");
      const before = database.prepare("SELECT * FROM trade_team_members WHERE id = 'target-1'").get();
      const historyTables = ["trade_work_orders", "trade_team_member_files", "trade_team_member_credentials",
        "trade_mobile_devices", "trade_field_access_codes", "trade_field_sessions"];
      const history = historyTables.map(table => database.prepare(`SELECT * FROM ${table} ORDER BY id`).all());
      // A delegated team manager can resend without permission-edit rights or the original form fields.
      const route = loadRoute(database, [], managerAccess, { sent });
      const started = Date.now();
      const response = await post(route, { action: "reissue_invite", memberId: "target-1", expectedUpdatedAt: before.updated_at });
      const payload = await response.json();
      assert.equal(response.status, 201, payload.error);
      assert.equal(payload.invite.memberId, "target-1");
      assert.equal(payload.createdMemberId, undefined);
      assert.equal(payload.invite.expiresInDays, 7);
      assert.equal(sent.length, 1);
      assert.equal(sent[0].email, before.email);
      assert.equal(sent[0].displayName, before.display_name);
      assert.equal(sent[0].inviteUrl, payload.invite.inviteUrl);
      const link = new URL(payload.invite.inviteUrl);
      assert.equal(link.pathname, "/direct-trade/team");
      assert.match(link.searchParams.get("invite"), /^[A-Za-z0-9_-]{43}$/);
      const invites = database.prepare("SELECT * FROM trade_team_invites WHERE team_member_id = 'target-1'").all();
      assert.equal(invites.length, 1);
      assert.notEqual(invites[0].id, "invite-1");
      assert.equal(invites[0].consumed_at, "");
      assert.equal(invites[0].token_hash, createHash("sha256").update(link.searchParams.get("invite")).digest("base64url"));
      assert.equal(database.prepare("SELECT id FROM trade_team_invites WHERE token_hash = 'hash'").get(), undefined);
      assert.ok(Date.parse(invites[0].expires_at) >= started + 7 * 24 * 60 * 60 * 1000);
      assert.ok(Date.parse(invites[0].expires_at) <= Date.now() + 7 * 24 * 60 * 60 * 1000);
      const after = database.prepare("SELECT * FROM trade_team_members WHERE id = 'target-1'").get();
      assert.ok(after.invited_at);
      assert.notEqual(after.updated_at, before.updated_at);
      assert.deepEqual({ ...after, invited_at: before.invited_at, updated_at: before.updated_at }, { ...before });
      assert.equal(database.prepare("SELECT count(*) count FROM trade_team_members").get().count, 3);
      assert.deepEqual(historyTables.map(table => database.prepare(`SELECT * FROM ${table} ORDER BY id`).all()), history);
      assert.ok(database.prepare("SELECT id FROM trade_team_member_events WHERE id = 'historic-event'").get());
      assert.ok(database.prepare("SELECT id FROM trade_team_member_events WHERE team_member_id = 'target-1' AND event_type = 'member.invitation_reissued'").get());
    } finally { database.close(); }
  });
}

for (const denied of [
  { name: "another business's member", sql: "UPDATE trade_team_members SET owner_uid = 'owner-2' WHERE id = 'target-1'", status: 404 },
  { name: "a bound login", sql: "UPDATE trade_team_members SET member_uid = 'already-bound' WHERE id = 'target-1'", status: 409 },
  { name: "suspended access", sql: "UPDATE trade_team_members SET status = 'suspended' WHERE id = 'target-1'", status: 409 },
  { name: "a missing login email", sql: "UPDATE trade_team_members SET email = '' WHERE id = 'target-1'", status: 400 },
  { name: "a stale member revision", expectedUpdatedAt: "2000-01-01T00:00:00.000Z", status: 409 },
  { name: "missing team-management permission", access: { ...managerAccess, canManageTeam: false }, status: 403 },
  { name: "team-management permission revoked after access lookup", sql: "UPDATE trade_team_members SET can_manage_team = 0 WHERE id = 'manager-1'", status: 409 },
]) {
  test(`portal re-invite rejects ${denied.name} without modifying records or sending email`, async () => {
    const database = fixture(); const sent = [];
    try {
      database.exec("UPDATE trade_team_members SET member_uid = '' WHERE id = 'target-1'");
      if (denied.sql) database.exec(denied.sql);
      const tables = ["trade_team_members", "trade_team_invites", "trade_team_member_events"];
      const snapshot = () => tables.map(table => database.prepare(`SELECT * FROM ${table} ORDER BY id`).all());
      const before = snapshot();
      const route = loadRoute(database, [], denied.access || managerAccess, { sent });
      const response = await post(route, { action: "reissue_invite", memberId: "target-1",
        expectedUpdatedAt: denied.expectedUpdatedAt || "2026-08-12T00:00:00.000Z" });
      const payload = await response.json();
      assert.equal(response.status, denied.status, payload.error);
      assert.equal(payload.ok, false);
      assert.equal(sent.length, 0);
      assert.deepEqual(snapshot(), before);
    } finally { database.close(); }
  });
}

for (const deliveryStatus of ["failed", "unknown"]) {
  test(`invitation email ${deliveryStatus} keeps the member and assigned permissions available for resend`, async () => {
    const database = fixture(); const sent = [];
    try {
      const ownerAccess = { ...managerAccess, isOwner: true, actorUid: "owner-1", memberId: "owner-member" };
      const route = loadRoute(database, [], ownerAccess, { sent, deliveryStatus });
      const response = await post(route, { action: "add_member", displayName: "Email Worker", email: "worker@example.com",
        permissions: { canViewQuotes: true } });
      const payload = await response.json();
      assert.equal(response.status, 201, payload.error);
      assert.equal(payload.delivery.status, deliveryStatus);
      assert.equal(sent.length, 1);
      const member = database.prepare("SELECT status, member_uid, can_view_quotes FROM trade_team_members WHERE id = ?").get(payload.createdMemberId);
      assert.deepEqual({ ...member }, { status: "active", member_uid: "", can_view_quotes: 1 });
      assert.ok(database.prepare("SELECT id FROM trade_team_invites WHERE team_member_id = ? AND consumed_at = ''").get(payload.createdMemberId));
      const event = database.prepare("SELECT metadata FROM trade_team_member_events WHERE team_member_id = ? AND event_type = 'member.invitation_email'").get(payload.createdMemberId);
      assert.equal(JSON.parse(event.metadata).status, deliveryStatus);
    } finally { database.close(); }
  });
}

test("changing a pending member email invalidates its previous invitation without changing access", async () => {
  const database = fixture(); const sent = [];
  try {
    const ownerAccess = { ...managerAccess, isOwner: true, actorUid: "owner-1", memberId: "owner-member" };
    const route = loadRoute(database, [], ownerAccess, { sent });
    const added = await post(route, { action: "add_member", displayName: "Email Worker", email: "old@example.com",
      permissions: { canViewQuotes: true } });
    const payload = await added.json(); assert.equal(added.status, 201, payload.error);
    const revision = database.prepare("SELECT updated_at FROM trade_team_members WHERE id = ?").get(payload.createdMemberId).updated_at;
    const changed = await patch(route, { action: "update_member", memberId: payload.createdMemberId,
      email: "new@example.com", expectedUpdatedAt: revision });
    const changedPayload = await changed.json(); assert.equal(changed.status, 200, changedPayload.error);
    assert.equal(database.prepare("SELECT count(*) count FROM trade_team_invites WHERE team_member_id = ?").get(payload.createdMemberId).count, 0);
    const member = database.prepare("SELECT email, member_uid, can_view_quotes FROM trade_team_members WHERE id = ?").get(payload.createdMemberId);
    assert.deepEqual({ ...member }, { email: "new@example.com", member_uid: "", can_view_quotes: 1 });
    assert.equal(sent.length, 1, "editing an email does not silently resend the prior invitation");
  } finally { database.close(); }
});

test('team service regions validate explicit subsets, preserve omitted values and allow inheritance', async () => {
  const database = fixture(); const route = loadRoute(database, []);
  database.exec(`UPDATE trade_accounts SET service_states='["VIC","NSW"]' WHERE firebase_uid='owner-1'`);
  const currentRevision = () => database.prepare("SELECT updated_at FROM trade_team_members WHERE id='target-1'").get().updated_at;
  const update = serviceStates => patch(route, { action: 'update_member', memberId: 'target-1', serviceStates, expectedUpdatedAt: currentRevision() });
  for (const invalid of [[], ['WA'], ['invalid'], ['VIC', 'vic'], ['VIC', 1], 'VIC']) {
    const response = await update(invalid); assert.equal(response.status, 400);
    assert.equal((await response.json()).code, 'MEMBER_SERVICE_STATES_INVALID');
    assert.equal(database.prepare("SELECT service_states FROM trade_team_members WHERE id='target-1'").get().service_states, null);
  }
  let response = await update(['VIC']); let body = await response.json();
  assert.equal(response.status, 200, body.error); assert.deepEqual(body.businessServiceStates, ['NSW', 'VIC']);
  let member = body.members.find(person => person.id === 'target-1');
  assert.deepEqual(member.assignedServiceStates, ['VIC']); assert.deepEqual(member.serviceStates, ['VIC']);
  response = await patch(route, { action: 'update_member', memberId: 'target-1', firstName: 'Updated', expectedUpdatedAt: currentRevision() });
  assert.equal(response.status, 200); assert.equal(database.prepare("SELECT service_states FROM trade_team_members WHERE id='target-1'").get().service_states, '["VIC"]');
  response = await update(null); body = await response.json(); assert.equal(response.status, 200, body.error);
  member = body.members.find(person => person.id === 'target-1');
  assert.equal(member.assignedServiceStates, null); assert.deepEqual(member.serviceStates, ['NSW', 'VIC']);
  const created = await post(route, { action: 'add_member', firstName: 'Vic', lastName: 'Installer', fieldUsername: 'Vic Installer', serviceStates: ['VIC'] });
  const added = await created.json(); assert.equal(created.status, 201, added.error);
  assert.equal(database.prepare('SELECT service_states FROM trade_team_members WHERE id=?').get(added.createdMemberId).service_states, '["VIC"]');
  const owner = body.members.find(person => person.isOwner);
  assert.equal(owner.assignedServiceStates, null); assert.deepEqual(owner.serviceStates, ['NSW', 'VIC']);
  const ownerAttempt = await patch(route, { action: 'update_member', memberId: 'owner-member', serviceStates: ['VIC'], expectedUpdatedAt: owner.updatedAt });
  assert.equal(ownerAttempt.status, 400); assert.equal((await ownerAttempt.json()).code, 'OWNER_SERVICE_STATES_INHERIT');
  assert.throws(() => database.exec(`UPDATE trade_team_members SET service_states='[]' WHERE id='target-1'`), /CHECK constraint failed/);
  database.close();
});

test("delegated Team PATCH lifecycle is stale-safe, bounded, destructive only on suspension, and retains history", async () => {
  const database = fixture(); const aborted = []; const route = loadRoute(database, aborted);
  const stale = await patch(route, { action: "update_member", memberId: "target-1", status: "suspended",
    expectedUpdatedAt: "2026-08-11T00:00:00.000Z" });
  assert.equal(stale.status, 409);
  assert.equal(database.prepare("SELECT status FROM trade_team_members WHERE id='target-1'").get().status, "active");
  assert.equal(database.prepare("SELECT status FROM trade_mobile_devices").get().status, "active");
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_team_member_events").get().count, 0);

  const self = await patch(route, { action: "update_member", memberId: "manager-1", status: "suspended",
    expectedUpdatedAt: "2026-08-12T00:00:00.000Z" });
  assert.equal(self.status, 403);
  const owner = await patch(route, { action: "update_member", memberId: "owner-member", status: "suspended",
    expectedUpdatedAt: "2026-08-12T00:00:00.000Z" });
  assert.equal(owner.status, 409);

  const suspended = await patch(route, { action: "update_member", memberId: "target-1", status: "suspended",
    expectedUpdatedAt: "2026-08-12T00:00:00.000Z" });
  assert.equal(suspended.status, 200);
  const suspendedAt = database.prepare("SELECT updated_at FROM trade_team_members WHERE id='target-1'").get().updated_at;
  assert.equal(database.prepare("SELECT status FROM trade_team_members WHERE id='target-1'").get().status, "suspended");
  assert.equal(database.prepare("SELECT status FROM trade_mobile_devices").get().status, "revoked");
  assert.equal(database.prepare("SELECT push_token FROM trade_mobile_devices").get().push_token, "");
  assert.deepEqual({ ...database.prepare("SELECT voip_push_token, native_call_capable FROM trade_mobile_devices").get() },
    { voip_push_token: "", native_call_capable: 0 });
  assert.equal(database.prepare("SELECT status FROM trade_field_access_codes").get().status, "revoked");
  assert.equal(database.prepare("SELECT status FROM trade_field_sessions").get().status, "revoked");
  assert.notEqual(database.prepare("SELECT revoked_at FROM trade_field_sessions").get().revoked_at, "");
  assert.notEqual(database.prepare("SELECT consumed_at FROM trade_team_invites").get().consumed_at, "");
  assert.deepEqual(aborted, [{ ownerUid: "owner-1", memberId: "target-1" }]);

  const reactivated = await patch(route, { action: "update_member", memberId: "target-1", status: "active", expectedUpdatedAt: suspendedAt });
  assert.equal(reactivated.status, 200);
  assert.equal(database.prepare("SELECT status FROM trade_team_members WHERE id='target-1'").get().status, "active");
  assert.equal(database.prepare("SELECT status FROM trade_mobile_devices").get().status, "revoked");
  assert.equal(database.prepare("SELECT push_token FROM trade_mobile_devices").get().push_token, "");
  assert.deepEqual({ ...database.prepare("SELECT voip_push_token, native_call_capable FROM trade_mobile_devices").get() },
    { voip_push_token: "", native_call_capable: 0 });
  assert.equal(database.prepare("SELECT status FROM trade_field_access_codes").get().status, "revoked");
  assert.equal(database.prepare("SELECT status FROM trade_field_sessions").get().status, "revoked");
  assert.notEqual(database.prepare("SELECT consumed_at FROM trade_team_invites").get().consumed_at, "");
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_work_orders WHERE id='job-1'").get().count, 1);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_team_member_files WHERE id='file-1'").get().count, 1);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_team_member_credentials WHERE id='credential-1'").get().count, 1);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_team_member_events WHERE team_member_id='target-1'").get().count, 2);

  const profileRevision = database.prepare("SELECT updated_at FROM trade_team_members WHERE id='target-1'").get().updated_at;
  const normalisedPhone = await patch(route, { action: "update_member", memberId: "target-1", phone: "0412 345 678", expectedUpdatedAt: profileRevision });
  assert.equal(normalisedPhone.status, 200);
  assert.equal(database.prepare("SELECT phone FROM trade_team_members WHERE id='target-1'").get().phone, "+61412345678");
  const phoneRevision = database.prepare("SELECT updated_at FROM trade_team_members WHERE id='target-1'").get().updated_at;
  const rejectedPhone = await patch(route, { action: "update_member", memberId: "target-1", phone: "0412 call me", expectedUpdatedAt: phoneRevision });
  assert.equal(rejectedPhone.status, 400);
  assert.equal(database.prepare("SELECT phone, updated_at FROM trade_team_members WHERE id='target-1'").get().phone, "+61412345678");
  assert.equal(database.prepare("SELECT updated_at FROM trade_team_members WHERE id='target-1'").get().updated_at, phoneRevision);

  database.exec("UPDATE trade_field_access_codes SET status = 'active' WHERE id = 'field-code-1'");
  const renamed = await patch(route, { action: "update_member", memberId: "target-1", fieldUsername: "John Smith",
    expectedUpdatedAt: phoneRevision });
  assert.equal(renamed.status, 200);
  const username = database.prepare("SELECT field_username, field_username_normalized FROM trade_team_members WHERE id='target-1'").get();
  assert.equal(username.field_username, "John Smith");
  assert.equal(username.field_username_normalized, "john smith");
  assert.equal(database.prepare("SELECT status FROM trade_field_access_codes WHERE id='field-code-1'").get().status, "revoked");
});

test("the owner can set their own TLink username while owner lifecycle and permissions stay protected", async () => {
  const database = fixture();
  const ownerAccess = {
    ...managerAccess,
    actorUid: "owner-1",
    memberId: "owner-member",
    displayName: "Owner",
    isOwner: true,
    canEditTeamPermissions: true,
  };
  const route = loadRoute(database, [], ownerAccess);
  const saved = await patch(route, {
    action: "update_member",
    memberId: "owner-member",
    fieldUsername: "James",
    expectedUpdatedAt: "2026-08-12T00:00:00.000Z",
  });
  const savedPayload = await saved.json();
  assert.equal(saved.status, 200, savedPayload.error);
  const owner = database.prepare(`SELECT field_username, field_username_normalized, status, updated_at
    FROM trade_team_members WHERE id = 'owner-member'`).get();
  assert.equal(owner.field_username, "James");
  assert.equal(owner.field_username_normalized, "james");
  assert.equal(owner.status, "active");

  const suspended = await patch(route, {
    action: "update_member",
    memberId: "owner-member",
    status: "suspended",
    expectedUpdatedAt: owner.updated_at,
  });
  assert.equal(suspended.status, 409);
  assert.equal(database.prepare("SELECT status FROM trade_team_members WHERE id='owner-member'").get().status, "active");

  const permissions = await patch(route, {
    action: "update_member",
    memberId: "owner-member",
    canManageTeam: false,
    expectedUpdatedAt: owner.updated_at,
  });
  assert.equal(permissions.status, 403);
  assert.equal(database.prepare("SELECT can_manage_team FROM trade_team_members WHERE id='owner-member'").get().can_manage_team, 1);
});

test("SMS access is explicit, owner-grantable, independently revocable and cannot be escalated by a delegated manager", async () => {
  const database = fixture();
  try {
    const memberId = "target-1";
    const change = (route, canSendSms) => patch(route, { action: "update_member", memberId,
      expectedUpdatedAt: database.prepare("SELECT updated_at FROM trade_team_members WHERE id=?").get(memberId).updated_at,
      permissions: { canSendSms } });
    assert.equal(database.prepare("SELECT can_send_sms FROM trade_team_members WHERE id=?").get(memberId).can_send_sms, 0);
    const ownerRoute = loadRoute(database, [], { ...managerAccess, isOwner: true, actorUid: "owner-1", memberId: "owner-member" });
    const enabled = await change(ownerRoute, true); assert.equal(enabled.status, 200, JSON.stringify(await enabled.json()));
    assert.equal(database.prepare("SELECT can_send_sms FROM trade_team_members WHERE id=?").get(memberId).can_send_sms, 1);
    assert.equal((await change(ownerRoute, false)).status, 200);
    assert.equal(database.prepare("SELECT can_send_sms FROM trade_team_members WHERE id=?").get(memberId).can_send_sms, 0);
    database.exec("UPDATE trade_team_members SET can_edit_team_permissions=1 WHERE id='manager-1'");
    const managerRoute = loadRoute(database, [], { ...managerAccess, canEditTeamPermissions: true, canSendSms: false });
    assert.equal((await change(managerRoute, true)).status, 403);
    assert.equal(database.prepare("SELECT can_send_sms FROM trade_team_members WHERE id=?").get(memberId).can_send_sms, 0);
    assert.ok(database.prepare("SELECT metadata FROM trade_team_member_events WHERE team_member_id=?").all(memberId).some(row => JSON.parse(row.metadata).permissionsAfter?.canSendSms === true));
  } finally { database.close(); }
});

test("archiving revokes access, preserves identity and history, and only appears in Archived team", async () => {
  const database = fixture();
  try {
    const aborted = [];
    const route = loadRoute(database, aborted);
    const saved = { ...database.prepare("SELECT * FROM trade_team_members WHERE id='target-1'").get() };
    const history = ["trade_work_orders", "trade_team_member_files", "trade_team_member_credentials"].map(table =>
      ({ table, rows: database.prepare(`SELECT * FROM ${table}`).all() }));
    const result = await patch(route, { action: "archive_member", memberId: "target-1", expectedUpdatedAt: saved.updated_at,
      displayName: "Must not rewrite identity", canManageTeam: true, fieldUsername: "must-not-change" });
    const payload = await result.json();
    assert.equal(result.status, 200, payload.error);
    assert.equal(payload.members.some(member => member.id === "target-1"), false);
    const archived = { ...database.prepare("SELECT * FROM trade_team_members WHERE id='target-1'").get() };
    assert.deepEqual(archived, { ...saved, status: "archived", updated_at: archived.updated_at });
    assert.deepEqual({ ...database.prepare("SELECT status,push_token,voip_push_token,native_call_capable FROM trade_mobile_devices").get() },
      { status: "revoked", push_token: "", voip_push_token: "", native_call_capable: 0 });
    assert.equal(database.prepare("SELECT status FROM trade_field_access_codes").get().status, "revoked");
    assert.equal(database.prepare("SELECT status FROM trade_field_sessions").get().status, "revoked");
    assert.ok(database.prepare("SELECT revoked_at FROM trade_field_sessions").get().revoked_at);
    assert.ok(database.prepare("SELECT consumed_at FROM trade_team_invites").get().consumed_at);
    assert.deepEqual(aborted, [{ ownerUid: "owner-1", memberId: "target-1" }]);
    for (const { table, rows } of history) assert.deepEqual(database.prepare(`SELECT * FROM ${table}`).all(), rows);
    assert.equal(database.prepare("SELECT event_type FROM trade_team_member_events").get().event_type, "member.archived");

    // Inactive people remain in the ordinary roster until explicitly archived.
    database.exec("UPDATE trade_team_members SET status='suspended' WHERE id='manager-1'");
    const owner = loadRoute(database, [], { ...managerAccess, actorUid: "owner-1", memberId: "owner-member", isOwner: true });
    const ordinary = await (await owner.GET(new Request("https://test/api/trade-team"))).json();
    assert.equal(ordinary.members.some(member => member.id === "manager-1"), true);
    assert.equal(ordinary.members.some(member => member.id === "target-1"), false);
    const past = await (await owner.GET(new Request("https://test/api/trade-team?status=archived"))).json();
    assert.deepEqual(past.members.map(member => member.id), ["target-1"]);
    assert.equal(past.members[0].fileCount, 1);
    assert.equal(past.members[0].presence, null);
    assert.equal(past.roster.total, 1);
    assert.equal(past.assignees.some(member => member.id === "target-1"), false);
    const filtered = await (await owner.GET(new Request("https://test/api/trade-team?status=archived&search=not-present"))).json();
    assert.equal(filtered.roster.total, 0);
  } finally { database.close(); }
});

test("form authoring is explicitly granted, independently revoked and audited through Team", async () => {
  const database = fixture();
  try {
    const owner = loadRoute(database, [], { ...managerAccess, isOwner: true, actorUid: "owner-1", memberId: "owner-member", canManageForms: true });
    const change = (route, memberId, permissions) => patch(route, { action: "update_member", memberId,
      expectedUpdatedAt: database.prepare("SELECT updated_at FROM trade_team_members WHERE id=?").get(memberId).updated_at, permissions });
    assert.equal(database.prepare("SELECT can_manage_forms FROM trade_team_members WHERE id='target-1'").get().can_manage_forms, 0);
    const enabled = await change(owner, "target-1", { canManageForms: true });
    const payload = await enabled.json(); assert.equal(enabled.status, 200, payload.error);
    assert.equal(payload.members.find(member => member.id === "target-1").permissions.canManageForms, true);
    const saved = database.prepare("SELECT can_manage_forms,can_manage_jobs,can_view_field_evidence,can_manage_field_evidence FROM trade_team_members WHERE id='target-1'").get();
    assert.deepEqual({ ...saved }, { can_manage_forms: 1, can_manage_jobs: 0, can_view_field_evidence: 0, can_manage_field_evidence: 0 });
    assert.equal((await change(owner, "target-1", { canManageForms: false })).status, 200);
    assert.equal(database.prepare("SELECT can_manage_forms FROM trade_team_members WHERE id='target-1'").get().can_manage_forms, 0);
    assert.ok(database.prepare("SELECT metadata FROM trade_team_member_events WHERE team_member_id='target-1'").all().some(row => JSON.parse(row.metadata).permissionsAfter?.canManageForms === true));
    const manager = loadRoute(database, [], { ...managerAccess, canEditTeamPermissions: true, canManageForms: false });
    database.exec("UPDATE trade_team_members SET can_edit_team_permissions=1 WHERE id='manager-1'");
    assert.equal((await change(manager, "target-1", { canManageForms: true })).status, 403);
    assert.equal((await change(manager, "manager-1", { canManageForms: true })).status, 403);
    assert.equal((await change(owner, "target-1", { canManageForms: "true" })).status, 400);
  } finally { database.close(); }
});

test("authoring delegation checks the live grant before a teammate mutation", async () => {
  const database = fixture();
  try {
    database.exec("UPDATE trade_team_members SET can_edit_team_permissions=1,can_manage_forms=1 WHERE id='manager-1'");
    const manager = loadRoute(database, [], { ...managerAccess, canEditTeamPermissions: true, canManageForms: true }, {
      beforeBatch: () => database.exec("UPDATE trade_team_members SET can_manage_forms=0 WHERE id='manager-1'"),
    });
    const response = await patch(manager, { action: "update_member", memberId: "target-1", expectedUpdatedAt: "2026-08-12T00:00:00.000Z", permissions: { canManageForms: true } });
    assert.equal(response.status, 409);
    assert.equal(database.prepare("SELECT can_manage_forms FROM trade_team_members WHERE id='target-1'").get().can_manage_forms, 0);
    assert.equal(database.prepare("SELECT count(*) count FROM trade_team_member_events").get().count, 0);
  } finally { database.close(); }
});

test("archived staff cannot be silently reactivated, edited or reinvited", async () => {
  const database = fixture();
  try {
    database.exec("UPDATE trade_team_members SET status='archived', member_uid='' WHERE id='target-1'");
    const sent = []; const route = loadRoute(database, [], managerAccess, { sent });
    const body = { memberId: "target-1", expectedUpdatedAt: "2026-08-12T00:00:00.000Z" };
    for (const action of ["update_member", "archive_member"]) {
      assert.equal((await patch(route, { ...body, action, status: "active", displayName: "Changed" })).status, 409);
    }
    for (const action of ["reissue_invite", "invite_member"]) {
      const response = await post(route, { ...body, action, email: "target-1@test.invalid", displayName: "Changed" });
      assert.equal(response.status, 409, JSON.stringify(await response.json()));
    }
    assert.equal(database.prepare("SELECT status FROM trade_team_members WHERE id='target-1'").get().status, "archived");
    assert.equal(database.prepare("SELECT display_name FROM trade_team_members WHERE id='target-1'").get().display_name, "target-1");
    assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_team_member_events").get().count, 0);
    assert.equal(sent.length, 0);
  } finally { database.close(); }
});

test("archive enforces revision, owner, self, permission and business boundaries", async () => {
  const database = fixture();
  try {
    const route = loadRoute(database, []);
    const change = (handler, memberId, expectedUpdatedAt = "2026-08-12T00:00:00.000Z") =>
      patch(handler, { action: "archive_member", memberId, expectedUpdatedAt });
    assert.equal((await change(route, "target-1", "stale")).status, 409);
    assert.equal((await change(route, "owner-member")).status, 409);
    assert.equal((await change(route, "manager-1")).status, 403);
    const staff = loadRoute(database, [], { ...managerAccess, canManageTeam: false });
    assert.equal((await change(staff, "target-1")).status, 403);
    const otherBusiness = loadRoute(database, [], { ...managerAccess, ownerUid: "owner-2", isOwner: true });
    assert.equal((await change(otherBusiness, "target-1")).status, 404);
    const crossTenant = await (await otherBusiness.GET(new Request("https://test/api/trade-team?status=archived"))).json();
    assert.deepEqual(crossTenant.members, []);
    assert.equal(database.prepare("SELECT status FROM trade_team_members WHERE id='target-1'").get().status, "active");
    assert.equal(database.prepare("SELECT status FROM trade_mobile_devices").get().status, "active");
    assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_team_member_events").get().count, 0);
  } finally { database.close(); }
});

test("archive rechecks the manager at commit and rolls back a failed access revocation", async () => {
  for (const failure of ["manager_revoked", "revocation_failure"]) {
    const database = fixture(); const aborted = [];
    try {
      if (failure === "revocation_failure") database.exec(`CREATE TRIGGER fail_device_revocation BEFORE UPDATE ON trade_mobile_devices
        BEGIN SELECT RAISE(ABORT, 'test revocation failure'); END;`);
      const route = loadRoute(database, aborted, managerAccess, { beforeBatch: failure === "manager_revoked"
        ? () => database.exec("UPDATE trade_team_members SET can_manage_team=0 WHERE id='manager-1'") : undefined });
      const result = await patch(route, { action: "archive_member", memberId: "target-1", expectedUpdatedAt: "2026-08-12T00:00:00.000Z" });
      assert.equal(result.status, failure === "manager_revoked" ? 409 : 500);
      assert.equal(database.prepare("SELECT status FROM trade_team_members WHERE id='target-1'").get().status, "active");
      assert.equal(database.prepare("SELECT status FROM trade_mobile_devices").get().status, "active");
      assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_team_member_events").get().count, 0);
      assert.deepEqual(aborted, []);
    } finally { database.close(); }
  }
});

for (const actor of ["owner", "manager"]) {
  for (const linkedLogin of [true, false]) {
    test(`${actor} reinstates an archived ${linkedLogin ? "linked" : "roster-only"} member without reviving old credentials`, async () => {
      const database = fixture(); const aborted = []; const sent = [];
      try {
        database.exec(`UPDATE trade_team_members SET can_manage_team=1, can_edit_team_permissions=1, can_view_quotes=1,
          field_username='Saved Name', field_username_normalized='saved name' WHERE id='target-1'`);
        if (!linkedLogin) database.exec("UPDATE trade_team_members SET member_uid='' WHERE id='target-1'");
        const access = actor === "owner"
          ? { ...managerAccess, actorUid: "owner-1", memberId: "owner-member", isOwner: true }
          : managerAccess;
        const route = loadRoute(database, aborted, { ...access, identity: { authTime: Math.floor(Date.now() / 1000) } }, { sent });
        const original = { ...database.prepare("SELECT * FROM trade_team_members WHERE id='target-1'").get() };
        const archive = await patch(route, { action: "archive_member", memberId: "target-1", expectedUpdatedAt: original.updated_at });
        assert.equal(archive.status, 200, JSON.stringify(await archive.json()));
        const archived = database.prepare("SELECT * FROM trade_team_members WHERE id='target-1'").get();
        const retainedTables = ["trade_work_orders", "trade_team_member_files", "trade_team_member_credentials",
          "trade_mobile_devices", "trade_field_access_codes", "trade_field_sessions", "trade_team_invites"];
        const retained = retainedTables.map(table => database.prepare(`SELECT * FROM ${table} ORDER BY id`).all());

        // Restoring is lifecycle-only: even a supplied profile or permission edit is ignored.
        const restored = await patch(route, { action: "restore_member", memberId: "target-1", expectedUpdatedAt: archived.updated_at,
          status: "archived", displayName: "Must not change", fieldUsername: "Must not change", permissions: { canManageTeam: false, canSendSms: true } });
        const body = await restored.json();
        assert.equal(restored.status, 200, body.error);
        const member = { ...database.prepare("SELECT * FROM trade_team_members WHERE id='target-1'").get() };
        assert.deepEqual(member, { ...original, updated_at: member.updated_at });
        assert.equal(body.members.find(member => member.id === "target-1").status, "active");
        assert.equal(body.members.find(member => member.id === "target-1").hasLogin, linkedLogin);
        assert.equal(body.members.find(member => member.id === "target-1").invitePending, false);
        assert.deepEqual(retainedTables.map(table => database.prepare(`SELECT * FROM ${table} ORDER BY id`).all()), retained);
        assert.equal(database.prepare("SELECT status FROM trade_mobile_devices").get().status, "revoked");
        assert.equal(database.prepare("SELECT status FROM trade_field_access_codes").get().status, "revoked");
        assert.equal(database.prepare("SELECT status FROM trade_field_sessions").get().status, "revoked");
        assert.ok(database.prepare("SELECT consumed_at FROM trade_team_invites").get().consumed_at);
        assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_team_members").get().count, 3);
        assert.deepEqual(aborted, [{ ownerUid: "owner-1", memberId: "target-1" }]);
        assert.equal(sent.length, 0);
        const event = database.prepare("SELECT actor_uid,metadata FROM trade_team_member_events WHERE event_type='member.restored'").get();
        assert.equal(event.actor_uid, access.actorUid);
        assert.deepEqual(JSON.parse(event.metadata), { previousStatus: "archived", status: "active" });

        const owner = loadRoute(database, [], { ...managerAccess, actorUid: "owner-1", memberId: "owner-member", isOwner: true });
        const roster = await (await owner.GET(new Request("https://test/api/trade-team"))).json();
        assert.ok(roster.assignees.some(member => member.id === "target-1"));
        assert.ok(roster.members.some(member => member.id === "target-1"));
        const past = await (await owner.GET(new Request("https://test/api/trade-team?status=archived"))).json();
        assert.equal(past.members.some(member => member.id === "target-1"), false);
        assert.equal((await patch(route, { action: "restore_member", memberId: "target-1", expectedUpdatedAt: member.updated_at })).status, 409);
        assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_team_member_events WHERE event_type='member.restored'").get().count, 1);
      } finally { database.close(); }
    });
  }
}

for (const denied of [
  { name: "stale revision", expectedUpdatedAt: "stale", status: 409 },
  { name: "missing revision", expectedUpdatedAt: "", status: 409 },
  { name: "active member", sql: "UPDATE trade_team_members SET status='active' WHERE id='target-1'", status: 409 },
  { name: "suspended member", sql: "UPDATE trade_team_members SET status='suspended' WHERE id='target-1'", status: 409 },
  { name: "owner account", sql: "UPDATE trade_team_members SET member_uid='owner-1' WHERE id='target-1'", status: 409 },
  { name: "self account", sql: "UPDATE trade_team_members SET member_uid='manager-uid' WHERE id='target-1'", status: 403 },
  { name: "another business", access: { ...managerAccess, ownerUid: "owner-2", isOwner: true }, status: 404 },
  { name: "missing team permission", access: { ...managerAccess, canManageTeam: false }, status: 403 },
]) {
  test(`reinstatement rejects ${denied.name} without changes or audit`, async () => {
    const database = fixture(); const aborted = [];
    try {
      database.exec("UPDATE trade_team_members SET status='archived' WHERE id='target-1'");
      if (denied.sql) database.exec(denied.sql);
      const tables = ["trade_team_members", "trade_team_member_events", "trade_mobile_devices", "trade_field_sessions", "trade_team_invites"];
      const snapshot = () => tables.map(table => database.prepare(`SELECT * FROM ${table} ORDER BY id`).all());
      const before = snapshot();
      const route = loadRoute(database, aborted, denied.access || managerAccess);
      const response = await patch(route, { action: "restore_member", memberId: "target-1",
        expectedUpdatedAt: denied.expectedUpdatedAt ?? "2026-08-12T00:00:00.000Z" });
      assert.equal(response.status, denied.status, JSON.stringify(await response.json()));
      assert.deepEqual(snapshot(), before);
      assert.deepEqual(aborted, []);
    } finally { database.close(); }
  });
}

for (const race of ["manager_revoked", "member_changed", "already_restored_same_timestamp", "audit_failure"]) {
  test(`reinstatement handles ${race} atomically without a false restored event`, async () => {
    const database = fixture(); const aborted = [];
    try {
      database.exec("UPDATE trade_team_members SET status='archived' WHERE id='target-1'");
      if (race === "audit_failure") database.exec(`CREATE TRIGGER fail_restore_audit BEFORE INSERT ON trade_team_member_events
        WHEN NEW.event_type='member.restored' BEGIN SELECT RAISE(ABORT, 'test audit failure'); END;`);
      let concurrentMember;
      const beforeBatch = statements => {
        if (race === "manager_revoked") database.exec("UPDATE trade_team_members SET can_manage_team=0 WHERE id='manager-1'");
        if (race === "member_changed") database.exec("UPDATE trade_team_members SET display_name='New details', updated_at='new-revision' WHERE id='target-1'");
        if (race === "already_restored_same_timestamp") database.prepare("UPDATE trade_team_members SET status='active', updated_at=? WHERE id='target-1'")
          .run(statements[0].values[1]);
        concurrentMember = { ...database.prepare("SELECT * FROM trade_team_members WHERE id='target-1'").get() };
      };
      const route = loadRoute(database, aborted, managerAccess, { beforeBatch });
      const response = await patch(route, { action: "restore_member", memberId: "target-1", expectedUpdatedAt: "2026-08-12T00:00:00.000Z" });
      assert.equal(response.status, race === "audit_failure" ? 500 : 409);
      assert.deepEqual({ ...database.prepare("SELECT * FROM trade_team_members WHERE id='target-1'").get() }, concurrentMember);
      assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_team_member_events").get().count, 0);
      assert.deepEqual(aborted, []);
    } finally { database.close(); }
  });
}


test("new staff start without customer Q&A notifications even when granted quote access", async () => {
  const database = fixture();
  try {
    const route = loadRoute(database, [], { ...managerAccess, isOwner: true, actorUid: "owner-1", memberId: "owner-member" });
    for (const action of ["add_member", "invite_member"]) {
      const response = await post(route, { action, displayName: action, fieldUsername: action,
        email: action + "@example.test", permissions: { canViewQuotes: true, canManageQuotes: true } });
      const payload = await response.json();
      assert.equal(response.status, 201, payload.error);
      const row = database.prepare("SELECT * FROM trade_team_members WHERE email=?").get(action + "@example.test");
      assert.equal(row.can_receive_customer_qa_notifications, 0);
      assert.equal(row.can_view_quotes, 1);
      assert.equal(payload.members.find(member => member.id === row.id).permissions.canReceiveCustomerQaNotifications, false);
    }
  } finally { database.close(); }
});

test("owner can independently grant and revoke customer Q&A notifications with an audit trail", async () => {
  const database = fixture();
  try {
    const route = loadRoute(database, [], { ...managerAccess, isOwner: true, actorUid: "owner-1", memberId: "owner-member" });
    const change = body => patch(route, { action: "update_member", memberId: "target-1",
      expectedUpdatedAt: database.prepare("SELECT updated_at FROM trade_team_members WHERE id='target-1'").get().updated_at, ...body });
    const response = await change({ permissions: { canReceiveCustomerQaNotifications: true } });
    const payload = await response.json();
    assert.equal(response.status, 200, payload.error);
    assert.equal(payload.access.permissions.canReceiveCustomerQaNotifications, true);
    assert.equal(payload.members.find(member => member.id === "target-1").permissions.canReceiveCustomerQaNotifications, true);
    const granted = database.prepare("SELECT * FROM trade_team_members WHERE id='target-1'").get();
    assert.equal(granted.can_receive_customer_qa_notifications, 1);
    for (const key of ["can_view_quotes", "can_manage_quotes", "can_view_customers", "can_manage_customers"]) assert.equal(granted[key], 0, key);
    assert.equal((await change({ displayName: "Updated name" })).status, 200);
    assert.equal(database.prepare("SELECT can_receive_customer_qa_notifications flag FROM trade_team_members WHERE id='target-1'").get().flag, 1);
    assert.equal((await change({ permissions: { canReceiveCustomerQaNotifications: false } })).status, 200);
    assert.equal(database.prepare("SELECT can_receive_customer_qa_notifications flag FROM trade_team_members WHERE id='target-1'").get().flag, 0);
    const events = database.prepare("SELECT metadata FROM trade_team_member_events WHERE team_member_id='target-1'").all().map(row => JSON.parse(row.metadata));
    assert.ok(events.some(event => event.permissionsAfter?.canReceiveCustomerQaNotifications === true));
    assert.ok(events.some(event => event.permissionsBefore?.canReceiveCustomerQaNotifications === true && event.permissionsAfter?.canReceiveCustomerQaNotifications === false));
  } finally { database.close(); }
});

test("customer Q&A notification permission rejects malformed input and delegated escalation", async () => {
  const database = fixture();
  try {
    database.exec("UPDATE trade_team_members SET can_edit_team_permissions=1 WHERE id='manager-1'");
    const route = loadRoute(database, [], { ...managerAccess, canEditTeamPermissions: true, canReceiveCustomerQaNotifications: false });
    for (const value of [1, "true", null]) {
      const response = await patch(route, { action: "update_member", memberId: "target-1", expectedUpdatedAt: "2026-08-12T00:00:00.000Z",
        permissions: { canReceiveCustomerQaNotifications: value } });
      assert.equal(response.status, 400);
    }
    const denied = await patch(route, { action: "update_member", memberId: "target-1", expectedUpdatedAt: "2026-08-12T00:00:00.000Z",
      permissions: { canReceiveCustomerQaNotifications: true } });
    assert.equal(denied.status, 403);
    assert.equal(database.prepare("SELECT can_receive_customer_qa_notifications flag FROM trade_team_members WHERE id='target-1'").get().flag, 0);
    assert.equal(database.prepare("SELECT COUNT(*) n FROM trade_team_member_events").get().n, 0);
  } finally { database.close(); }
});

for (const revocation of ["can_receive_customer_qa_notifications=0", "can_edit_team_permissions=0", "status='suspended'"]) {
  test("customer Q&A permission grant checks live authority in its transaction: " + revocation, async () => {
    const database = fixture();
    try {
      database.exec("UPDATE trade_team_members SET can_edit_team_permissions=1,can_receive_customer_qa_notifications=1 WHERE id='manager-1'");
      const before = { ...database.prepare("SELECT * FROM trade_team_members WHERE id='target-1'").get() };
      const route = loadRoute(database, [], { ...managerAccess, canEditTeamPermissions: true, canReceiveCustomerQaNotifications: true }, {
        beforeBatch: () => database.exec("UPDATE trade_team_members SET " + revocation + " WHERE id='manager-1'"),
      });
      const response = await patch(route, { action: "update_member", memberId: "target-1", expectedUpdatedAt: before.updated_at,
        permissions: { canReceiveCustomerQaNotifications: true } });
      assert.ok([403, 409].includes(response.status), await response.text());
      assert.deepEqual({ ...database.prepare("SELECT * FROM trade_team_members WHERE id='target-1'").get() }, before);
      assert.equal(database.prepare("SELECT COUNT(*) n FROM trade_team_member_events").get().n, 0);
    } finally { database.close(); }
  });
}


test("delegated managers cannot redirect a stronger login, even when their authority changes before the write", async t => {
  const database = fixture(); t.after(() => database.close());
  database.exec("UPDATE trade_team_members SET member_uid='', can_view_invoices=1 WHERE id='target-1'");
  const row = () => database.prepare("SELECT * FROM trade_team_members WHERE id='target-1'").get();
  const saved = row();
  const edit = {action:"update_member",memberId:"target-1",expectedUpdatedAt:saved.updated_at,email:"somebody@example.com"};
  const limited = loadRoute(database, []);
  assert.equal((await patch(limited,edit)).status,403);
  assert.equal((await patch(limited,{...edit,email:saved.email,fieldUsername:"another"})).status,403);
  assert.equal((await post(limited,{...edit,action:"invite_member",displayName:"Test User"})).status,403);
  assert.deepEqual(row(),saved);
  database.exec("UPDATE trade_team_members SET can_view_invoices=1 WHERE id='manager-1'");
  const manager = loadRoute(database, [], {...managerAccess,canViewInvoices:true}, {
    beforeBatch: () => database.exec("UPDATE trade_team_members SET can_view_invoices=0 WHERE id='manager-1'"),
  });
  assert.equal((await patch(manager,edit)).status,409);
  assert.deepEqual(row(),saved);
  database.exec("UPDATE trade_team_members SET can_view_invoices=0 WHERE id='target-1'");
  assert.equal((await patch(limited,edit)).status,200);
  assert.equal(row().email,edit.email);
});

test("custom roles stay inside the business and retain an individual quote add-on without granting invoices or prices", async t => {
  const database = fixture(); t.after(() => database.close());
  const owner = loadRoute(database, [], { ...managerAccess, isOwner: true, actorUid: "owner-1", memberId: "owner-member" });
  const other = loadRoute(database, [], { ...managerAccess, isOwner: true, ownerUid: "owner-2", actorUid: "owner-2", memberId: "other" });
  const limited = loadRoute(database, [], managerAccess);
  const list = route => route.GET(new Request("https://test/api/trade-team?view=access_roles"));
  const roster = async () => (await (await owner.GET(new Request("https://test/api/trade-team"))).json()).members;
  const member = async () => (await roster()).find(m => m.id === "target-1");
  const base = { ...(await member()).permissions, jobScope:"own",scheduleScope:"own",canViewFieldEvidence:true,canManageFieldEvidence:true };
  const create = {action:"save_access_role",name:"Service subcontractor",permissions:base};
  assert.equal((await list(limited)).status, 403);
  assert.equal((await post(limited, create)).status, 403);
  for (const permissions of [{...base,canViewPriceBook:"yes"}, {...base,role:"owner"}, {}, []]) {
    assert.equal((await post(owner, {...create,permissions})).status, 400);
  }
  const saved = await post(owner, create);
  assert.equal(saved.status, 200);
  const role = (await saved.json()).roles[0];
  assert.equal(role.name, create.name);
  const ref = {accessRoleId:role.id,accessRoleRevision:role.revision};
  assert.equal((await post(owner, {...create,name:create.name.toUpperCase()})).status, 409);
  assert.deepEqual((await (await list(other)).json()).roles, []);
  assert.equal((await post(other, {...create,...ref})).status, 409);
  assert.equal((await post(other, create)).status, 200);
  const delegate = loadRoute(database, [], { ...managerAccess, canEditTeamPermissions:true });
  assert.equal((await post(delegate, {...create,...ref})).status, 403);
  const apply = async reference => patch(owner, {action:"update_member",memberId:"target-1",expectedUpdatedAt:(await member()).updatedAt,
    permissions:{...base, canViewQuotes:true,canManageQuotes:true,canSendQuotes:true},...reference});
  assert.equal((await apply(ref)).status, 200);
  const assigned = await member();
  assert.equal(database.prepare("SELECT status FROM trade_field_access_codes WHERE team_member_id='target-1'").get().status,"revoked");
  assert.deepEqual(assigned.accessRole, role);
  assert.equal(assigned.permissions.canSendQuotes,true);
  assert.equal(assigned.permissions.canViewInvoices,false);
  assert.equal(assigned.permissions.canViewPriceBook,false);
  assert.equal(assigned.permissions.canSearchCustomers,false);
  assert.equal(assigned.permissions.jobScope,"own");
  assert.equal((await member()).accessRole.permissions.canSendQuotes,false);
  assert.equal((await (await list(owner)).json()).roles[0].permissions.canSendQuotes,false);
  const updated = await post(owner, {...create,...ref,permissions:{...base,canViewInvoices:true}});
  assert.equal(updated.status,200);
  assert.equal((await apply(ref)).status,409);
  assert.equal((await post(owner,{...create,...ref})).status,409);
  assert.deepEqual(await member(),assigned);
  assert.equal((await post(owner,{action:"remove_access_role",...ref,accessRoleRevision:2})).status,200);
  assert.deepEqual((await (await list(owner)).json()).roles,[]);
  assert.deepEqual(await member(),assigned);
  assert.equal((await (await list(other)).json()).roles.length,1);
});

test("all 25 switches and both scopes persist independently, and removing a prerequisite clears its dependents", async t => {
  const database = fixture(); t.after(() => database.close());
  database.exec("UPDATE trade_team_members SET first_name='Different', job_scope='own',schedule_scope='own' WHERE id='target-1'");
  const owner = loadRoute(database, [], { ...managerAccess, isOwner: true, actorUid: "owner-1", memberId: "owner-member",
    identity: { authTime: Math.floor(Date.now() / 1000) } });
  const manager = loadRoute(database, [], { ...managerAccess, canEditTeamPermissions: true, jobScope: "own", scheduleScope: "own" });
  database.exec("UPDATE trade_team_members SET can_edit_team_permissions=1, job_scope='own',schedule_scope='own' WHERE id='manager-1'");
  const row = () => database.prepare("SELECT * FROM trade_team_members WHERE id='target-1'").get();
  const change = (permissions, route = owner, extra = {}) => patch(route, { action: "update_member", memberId: "target-1",
    expectedUpdatedAt: row().updated_at, permissions, ...extra });
  const columns = Object.keys(row()).filter(column => column.startsWith("can_"));
  assert.equal(columns.length, 25);
  const keyOf = column => column.replace(/_([a-z])/g, (_, char) => char.toUpperCase());
  const required = {
    canManageLeads: "canViewLeads", canManageCustomers: "canViewCustomers", canManageQuotes: "canViewQuotes",
    canSendQuotes: "canManageQuotes", canManageInvoices: "canViewInvoices", canManagePriceBook: "canViewPriceBook",
    canEditTeamPermissions: "canManageTeam", canManageFieldEvidence: "canViewFieldEvidence",
  };
  for (const column of columns) {
    const key = keyOf(column);
    if (!managerAccess[key] && key !== "canEditTeamPermissions") {
      assert.equal((await change({ [key]: true }, manager)).status, 403, key);
    }
    const response = await change({ [key]: true });
    assert.equal(response.status, 200, key);
    const saved = (await response.json()).members.find(m => m.id === "target-1").permissions;
    const allowed = [key];
    while (required[allowed.at(-1)]) allowed.push(required[allowed.at(-1)]);
    const record = row();
    for (const field of columns) {
      assert.equal(record[field], Number(allowed.includes(keyOf(field))), key + " affects " + field);
      assert.equal(saved[keyOf(field)], Boolean(record[field]), field);
    }
    if (!managerAccess[key] && key !== "canEditTeamPermissions") {
      assert.equal((await change({ [key]: false }, manager)).status, 403, key);
    }
    assert.equal((await change({ [allowed.at(-1)]: false })).status, 200, key);
    const cleared = row();
    assert.ok(columns.every(field => cleared[field] === 0), key);
  }
  for (const key of ["jobScope", "scheduleScope"]) {
    assert.equal((await change({ [key]: "team" }, manager)).status, 403);
    assert.equal((await change({ [key]: "team" })).status, 200);
    assert.equal(row()[key === "jobScope" ? "job_scope" : "schedule_scope"], "team");
    assert.equal((await change({ [key]: "own" }, manager)).status, 403);
    assert.equal((await change({ [key]: "own" })).status, 200);
  }
  assert.equal(row().display_name, "target-1");
  assert.equal(row().field_username, "");
  for (const invalid of [null, [], false, {canViewQuotes:false,canSendQuotes:true}, {canViewLeads:0}, {jobScope:"all"}]) {
    assert.equal((await change(invalid)).status, 400);
  }
  assert.equal((await change({canManageTeam:false}, owner, {canManageTeam:true})).status, 400);
  assert.equal((await change({canManageTeam:true}, manager, {memberId:"owner-member",
    expectedUpdatedAt:database.prepare("SELECT updated_at FROM trade_team_members WHERE id='owner-member'").get().updated_at})).status, 403);
});

test("Lead access is explicitly grantable, independently revocable and not implied by quote or team management", async () => {
  const database = fixture();
  try {
    const owner = loadRoute(database, [], { ...managerAccess, isOwner: true, actorUid: "owner-1", memberId: "owner-member", canViewLeads: true, canManageLeads: true });
    const change = (route, permissions) => patch(route, { action: "update_member", memberId: "target-1",
      expectedUpdatedAt: database.prepare("SELECT updated_at FROM trade_team_members WHERE id='target-1'").get().updated_at, permissions });
    let response = await change(owner, { canViewLeads: true });
    assert.equal(response.status, 200);
    let target = (await response.json()).members.find(member => member.id === "target-1");
    assert.equal(target.permissions.canViewLeads, true); assert.equal(target.permissions.canManageLeads, false);
    response = await change(owner, { canManageLeads: true }); assert.equal(response.status, 200);
    target = (await response.json()).members.find(member => member.id === "target-1");
    assert.equal(target.permissions.canViewLeads, true); assert.equal(target.permissions.canManageLeads, true);
    response = await change(owner, { canViewLeads: false, canManageLeads: false }); assert.equal(response.status, 200);
    const saved = database.prepare("SELECT can_view_leads,can_manage_leads,can_view_customers,can_manage_quotes FROM trade_team_members WHERE id='target-1'").get();
    assert.deepEqual({ ...saved }, { can_view_leads: 0, can_manage_leads: 0, can_view_customers: 0, can_manage_quotes: 0 });
    assert.ok(database.prepare("SELECT metadata FROM trade_team_member_events WHERE team_member_id='target-1'").all()
      .some(row => JSON.parse(row.metadata).permissionsAfter?.canManageLeads === true));
    const manager = loadRoute(database, [], { ...managerAccess, canEditTeamPermissions: true, canViewLeads: false, canManageLeads: false });
    database.exec("UPDATE trade_team_members SET can_edit_team_permissions=1 WHERE id='manager-1'");
    assert.equal((await change(manager, { canViewLeads: true })).status, 403);
    assert.equal((await change(manager, { canManageLeads: true })).status, 403);
    assert.equal((await change(owner, { canViewLeads: "true" })).status, 400);
  } finally { database.close(); }
});

test("delegated Lead permission grants recheck the actor's current grants within the mutation batch", async () => {
  const database = fixture();
  try {
    database.exec("UPDATE trade_team_members SET can_edit_team_permissions=1,can_view_leads=1,can_manage_leads=1 WHERE id='manager-1'");
    const manager = loadRoute(database, [], { ...managerAccess, canEditTeamPermissions: true, canViewLeads: true, canManageLeads: true }, {
      beforeBatch: () => database.exec("UPDATE trade_team_members SET can_manage_leads=0 WHERE id='manager-1'"),
    });
    const response = await patch(manager, { action: "update_member", memberId: "target-1", expectedUpdatedAt: "2026-08-12T00:00:00.000Z", permissions: { canManageLeads: true } });
    assert.equal(response.status, 409);
    assert.equal(database.prepare("SELECT can_manage_leads FROM trade_team_members WHERE id='target-1'").get().can_manage_leads, 0);
    assert.equal(database.prepare("SELECT COUNT(*) n FROM trade_team_member_events").get().n, 0);
  } finally { database.close(); }
});
