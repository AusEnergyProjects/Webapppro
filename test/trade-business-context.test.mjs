import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import * as fieldPolicy from "../src/lib/trade-field-access-policy.mjs";
import ts from "typescript";

const root = fileURLToPath(new URL("../", import.meta.url));
const permissions = ["can_create_jobs", "can_manage_jobs", "can_assign_jobs", "can_view_customers",
  "can_manage_customers", "can_view_quotes", "can_manage_quotes", "can_send_quotes", "can_send_sms",
  "can_view_invoices", "can_manage_invoices", "can_view_price_book", "can_manage_price_book",
  "can_apply_discounts", "can_reschedule_jobs", "can_manage_team", "can_edit_team_permissions",
  "can_view_field_evidence", "can_manage_field_evidence", "can_run_reports", "can_search_customers",
  "can_view_leads", "can_manage_leads"];

class Statement {
  constructor(database, sql, values = [], calls = [], beforeRead) { this.database = database; this.sql = sql; this.values = values; this.calls = calls; this.beforeRead = beforeRead; }
  bind(...values) { return new Statement(this.database, this.sql, values, this.calls, this.beforeRead); }
  async first() { this.calls.push({ kind: "first", sql: this.sql }); await this.beforeRead?.("first", this.sql); return this.database.prepare(this.sql).get(...this.values) || null; }
  async all() { this.calls.push({ kind: "all", sql: this.sql }); await this.beforeRead?.("all", this.sql); return { results: this.database.prepare(this.sql).all(...this.values) }; }
  async run() { this.calls.push({ kind: "run", sql: this.sql }); return { success: true, meta: { changes: Number(this.database.prepare(this.sql).run(...this.values).changes) } }; }
}

function fixture(t, options = {}) {
  const database = new DatabaseSync(":memory:"); t.after(() => database.close());
  database.exec(`CREATE TABLE trade_accounts (firebase_uid TEXT PRIMARY KEY, email TEXT NOT NULL,
    business_name TEXT NOT NULL, partner_type TEXT NOT NULL DEFAULT 'installer', account_status TEXT NOT NULL DEFAULT 'active',
    abn TEXT NOT NULL, verified_abn TEXT NOT NULL, verification_status TEXT NOT NULL DEFAULT 'approved',
    verification_review_id TEXT NOT NULL, verification_reviewed_at TEXT NOT NULL, verification_reviewed_by_uid TEXT NOT NULL);
    CREATE TABLE trade_account_verification_reviews (id TEXT PRIMARY KEY, firebase_uid TEXT NOT NULL,
      abn TEXT NOT NULL, business_name TEXT NOT NULL, partner_type TEXT NOT NULL DEFAULT 'installer',
      decision TEXT NOT NULL DEFAULT 'approved', review_method TEXT NOT NULL DEFAULT 'official_abr_lookup',
      reviewed_at TEXT NOT NULL, reviewed_by_uid TEXT NOT NULL);
    CREATE TABLE trade_team_members (id TEXT PRIMARY KEY, owner_uid TEXT NOT NULL, member_uid TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL, display_name TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'field',
      status TEXT NOT NULL DEFAULT 'active', ${permissions.map(column => `${column} INTEGER NOT NULL DEFAULT 0`).join(",")},
      job_scope TEXT NOT NULL DEFAULT 'own', schedule_scope TEXT NOT NULL DEFAULT 'own',
      accepted_at TEXT NOT NULL DEFAULT '', invited_at TEXT NOT NULL DEFAULT '', last_active_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT '');`);
  database.exec(fs.readFileSync(new URL("../drizzle/0230_trade_manager_name.sql", import.meta.url), "utf8"));
  database.exec(fs.readFileSync(new URL("../drizzle/0231_trade_crews.sql", import.meta.url), "utf8"));
  database.exec(fs.readFileSync(new URL("../drizzle/0236_trade_form_authoring_permission.sql", import.meta.url), "utf8"));
  database.exec(fs.readFileSync(new URL("../drizzle/0246_trade_team_customer_qa_permission.sql", import.meta.url), "utf8"));
  const identity = { uid: "person-1", email: "person@example.invalid", emailVerified: true,
    authTime: 1, signInProvider: "password", ...options.identity };
  const calls = { identity: [], mfa: [], schema: [], d1: [] };
  const db = {
    prepare: sql => new Statement(database, sql, [], calls.d1, options.beforeRead),
    async batch(statements) {
      calls.d1.push({ kind: "batch", sql: statements.map(statement => statement.sql) });
      await options.beforeRead?.("batch", statements[0].sql);
      if (statements.some(statement => /^SELECT id FROM trade_team_members/.test(statement.sql))) options.beforeBatch?.();
      database.exec("BEGIN");
      try {
        const results = statements.map(statement => /^\s*SELECT/i.test(statement.sql)
          ? { success: true, results: database.prepare(statement.sql).all(...statement.values), meta: { changes: 0 } }
          : { success: true, results: [], meta: { changes: Number(database.prepare(statement.sql).run(...statement.values).changes) } });
        database.exec("COMMIT");
        return options.batchResult ? options.batchResult(results) : results;
      } catch (error) { database.exec("ROLLBACK"); throw error; }
    },
  };
  const cache = new Map();
  function load(relative) {
    const resolved = path.resolve(root, relative);
    if (cache.has(resolved)) return cache.get(resolved).exports;
    const source = fs.readFileSync(resolved, "utf8");
    const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, fileName: relative }).outputText;
    const moduleRecord = { exports: {} }; cache.set(resolved, moduleRecord);
    const dependencies = {
      "../../db": { getD1: () => db },
      "@/lib/trade-opening-jobs": { readOpeningJobs: options.readOpeningJobs ?? (async () => undefined) },
      "./firebase-server": { requireFirebaseIdentity: async () => {
        calls.identity.push(identity.uid);
        if (options.authError) throw new Error("AUTH_REQUIRED"); return identity;
      } },
      "./creditex-schema-guards": { ensureCreditexSchemaGuards: async () => { calls.schema.push("creditex"); await options.creditexGuard?.(); } },
      "./tlink-schema-guards": { ensureTlinkSchemaGuards: async () => { calls.schema.push("tlink"); await options.tlinkGuard?.(); } },
      "./trade-mfa-server": { hasTradeSecondFactor: actor => actor?.secondFactor === "totp" || actor?.secondFactor === "phone",
        // Keep this fixture's MFA boundary mocked; real policy reads are covered by trade-owner-access-batch.
        MYOB_MFA_REQUIRED_SQL: "SELECT 1 AS required WHERE ? = ?",
        enforceTradeMyobSecondFactor: async (actor, ownerUid, actorUid) => {
          calls.mfa.push({ actor, ownerUid, actorUid });
          if (options.mfaOwner === ownerUid && !actor?.secondFactor) throw Object.assign(new Error("MFA_REQUIRED"), { code: "MFA_REQUIRED" });
        }, requireTradeMyobSecondFactor: async (actor, ownerUid, actorUid) => {
        calls.mfa.push({ actor, ownerUid, actorUid });
        if (options.mfaOwner === ownerUid && !actor?.secondFactor) throw Object.assign(new Error("MFA_REQUIRED"), { code: "MFA_REQUIRED" });
      } },
      "./trade-team-permission-policy.mjs": { canAssignWithinScope: () => false },
      "./trade-field-access-policy.mjs": fieldPolicy,
      "@/lib/admin-server": { adminJson: (body, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } }), mfaErrorResponse: () => null },
    };
    const require = specifier => {
      if (specifier === "./trade-mfa-server" && options.realMfa) return load("src/lib/trade-mfa-server.ts");
      if (Object.hasOwn(dependencies, specifier)) return dependencies[specifier];
      if (specifier === "@/lib/firebase-server") return dependencies["./firebase-server"];
      if (specifier.startsWith("@/")) return load(`src/${specifier.slice(2)}.ts`);
      if (specifier.startsWith("./")) return load(path.relative(root, path.resolve(path.dirname(resolved), `${specifier}.ts`)));
      throw new Error(`Unexpected business-context dependency: ${specifier}`);
    };
    new Function("require", "module", "exports", output)(require, moduleRecord, moduleRecord.exports);
    return moduleRecord.exports;
  }
  let serial = 0;
  function owner(uid, name = uid) {
    const review = `review-${++serial}`; const reviewedAt = "2026-09-29T00:00:00.000Z";
    database.prepare(`INSERT INTO trade_accounts (firebase_uid,email,business_name,abn,verified_abn,verification_review_id,verification_reviewed_at,verification_reviewed_by_uid)
      VALUES (?, ?, ?, '51824753556','51824753556',?,?,'reviewer')`).run(uid, `${uid}@example.invalid`, name, review, reviewedAt);
    database.prepare(`INSERT INTO trade_account_verification_reviews (id,firebase_uid,abn,business_name,reviewed_at,reviewed_by_uid)
      VALUES (?,?,'51824753556',?,?,'reviewer')`).run(review, uid, name, reviewedAt);
  }
  function member(id, ownerUid, uid = identity.uid, values = {}) {
    database.prepare(`INSERT INTO trade_team_members (id,owner_uid,member_uid,email,display_name,can_view_quotes,can_manage_jobs)
      VALUES (?,?,?,?,?,1,1)`).run(id, ownerUid, uid, `${uid}@example.invalid`, `${id} name`);
    for (const [key, value] of Object.entries(values)) {
      assert.ok([...permissions, "status", "accepted_at", "job_scope"].includes(key));
      database.prepare(`UPDATE trade_team_members SET ${key}=? WHERE id=?`).run(value, id);
    }
  }
  function request(business, field = false) {
    const headers = { Authorization: field ? "TLinkField fixture" : "Bearer fixture" };
    if (business !== undefined) headers["X-TLink-Business"] = business;
    return new Request("https://test.invalid/api/trade-team", { headers });
  }
  return { database, identity, calls, owner, member, request,
    context: load("src/lib/trade-business-context-server.ts"),
    teams: load("src/lib/trade-team-server.ts"), route: load("src/app/api/trade-businesses/route.ts") };
}

test("a remote sign-out applies to the selected phone and business before permissions or opening jobs", async t => {
  const seen = [];
  const f = fixture(t, { readOpeningJobs: async (_, access) => { seen.push(access.ownerUid); return []; } });
  f.owner("employer");
  f.member("worker","employer");
  f.database.exec(`CREATE TABLE trade_mobile_devices(owner_uid TEXT, actor_uid TEXT, device_id TEXT, status TEXT);
    INSERT INTO trade_mobile_devices VALUES('employer','person-1','phone-a','revoked'),
      ('employer','another','phone-b','revoked')`);
  const native = (business, device = "phone-a") => {
    const headers = f.request(business).headers;
    headers.set("x-aea-device-id", device);
    return new Request("https://test.invalid/api/trade-businesses?restoreAccess=1", { headers });
  };
  const denied = await f.route.GET(native("employer"));
  assert.equal(denied.status,403);
  assert.equal((await denied.json()).code,"DEVICE_REVOKED");
  assert.deepEqual(seen,[]);
  await assert.rejects(f.teams.requireInstallerTeamAccess(native("employer")), {code:"DEVICE_REVOKED"});
  assert.equal((await f.teams.requireInstallerTeamAccess(f.request("employer"))).ownerUid,"employer");
  assert.equal((await f.route.GET(native("employer","phone-b"))).status,200);
  assert.deepEqual(seen,["employer"]);
  f.owner("second");
  f.member("second-worker","second");
  assert.equal((await f.teams.requireInstallerTeamAccess(native("second"))).ownerUid,"second");
  await assert.rejects(f.teams.requireInstallerTeamAccess(native("employer")), {code:"DEVICE_REVOKED"});
  await assert.rejects(f.teams.requireInstallerTeamAccess(native(undefined)), {code:"BUSINESS_SELECTION_REQUIRED"});
});

test("business choices include eligible own business and memberships, dedupe own row, exclude other people", async t => {
  const f = fixture(t); f.owner(f.identity.uid, "Own company"); f.owner("business-a", "Employer"); f.owner("other", "Unrelated");
  f.member("own-member", f.identity.uid); f.member("staff-a", "business-a"); f.member("other-staff", "other", "someone-else");
  assert.deepEqual((await f.context.listTradeBusinesses(f.identity)).map(business => ({ ...business })), [
    { ownerUid: f.identity.uid, businessName: "Own company", role: "owner", memberId: "own-member", displayName: "Own company" },
    { ownerUid: "business-a", businessName: "Employer", role: "member", memberId: "staff-a", displayName: "staff-a name" },
  ]);
});

test("manager name is available only on the owner's choice while member and business display names remain unchanged", async t => {
  const f = fixture(t); f.owner(f.identity.uid, "Own company"); f.owner("business-a", "Employer");
  f.member("staff-a", "business-a");
  f.database.prepare("UPDATE trade_accounts SET manager_name=? WHERE firebase_uid=?").run("James Morris", f.identity.uid);
  f.database.prepare("UPDATE trade_accounts SET manager_name=? WHERE firebase_uid=?").run("Employer manager", "business-a");
  const [owner, member] = await f.context.listTradeBusinesses(f.identity);
  assert.equal(owner.managerName, "James Morris");
  assert.equal(owner.displayName, "Own company");
  assert.equal(owner.businessName, "Own company");
  assert.equal(Object.hasOwn(member, "managerName"), false);
  assert.equal(member.displayName, "staff-a name");
  assert.equal(member.businessName, "Employer");
});

test("owner communications use their personal name and keep the business identity separate", async t => {
  const f = fixture(t); f.owner(f.identity.uid, "Own company");
  f.database.prepare("UPDATE trade_accounts SET manager_name=? WHERE firebase_uid=?").run("James Morris", f.identity.uid);
  const access = await f.teams.requireInstallerTeamAccess(f.request(f.identity.uid));
  assert.equal(access.displayName, "James Morris");
  assert.equal(access.businessName, "Own company");
  assert.equal(f.database.prepare("SELECT display_name FROM trade_team_members WHERE id=?").get(access.memberId).display_name, "James Morris");
  f.database.prepare("UPDATE trade_accounts SET manager_name='' WHERE firebase_uid=?").run(f.identity.uid);
  assert.equal((await f.teams.requireInstallerTeamAccess(f.request(f.identity.uid))).displayName, "Own company");
});

test("membership enumeration excludes revoked, unapproved, inactive, supplier and fabricated approvals", async t => {
  const f = fixture(t);
  for (const name of ["valid", "revoked", "pending", "inactive", "supplier", "unreviewed"]) { f.owner(name); f.member(`member-${name}`, name); }
  f.database.exec(`UPDATE trade_team_members SET status='suspended' WHERE owner_uid='revoked';
    UPDATE trade_accounts SET verification_status='pending' WHERE firebase_uid='pending';
    UPDATE trade_accounts SET account_status='suspended' WHERE firebase_uid='inactive';
    UPDATE trade_accounts SET partner_type='supplier' WHERE firebase_uid='supplier';
    UPDATE trade_account_verification_reviews SET partner_type='supplier' WHERE firebase_uid='supplier';
    DELETE FROM trade_account_verification_reviews WHERE firebase_uid='unreviewed'`);
  assert.deepEqual((await f.context.listTradeBusinesses(f.identity)).map(b => b.ownerUid), ["valid"]);
});

test("multiple eligible businesses require an explicit choice instead of latest acceptance", async t => {
  const f = fixture(t); f.owner("business-a"); f.owner("business-b");
  f.member("member-a", "business-a", f.identity.uid, { accepted_at: "2026-09-01" });
  f.member("member-b", "business-b", f.identity.uid, { accepted_at: "2026-09-29" });
  await assert.rejects(f.teams.requireInstallerTeamAccess(f.request()), { code: "BUSINESS_SELECTION_REQUIRED", status: 409 });
  assert.equal(f.calls.mfa.length, 0);
});

test("owner and staff permissions remain separate for the same identity", async t => {
  const f = fixture(t); f.owner(f.identity.uid, "Own company"); f.owner("business-a", "Employer");
  f.member("staff-a", "business-a", f.identity.uid, { can_manage_jobs: 0 });
  const staff = await f.teams.requireInstallerTeamAccess(f.request("business-a"));
  assert.equal(staff.ownerUid, "business-a"); assert.equal(staff.actorUid, f.identity.uid);
  assert.equal(staff.isOwner, false); assert.equal(staff.memberId, "staff-a"); assert.equal(staff.businessName, "Employer");
  assert.equal(staff.canManageJobs, false); assert.equal(staff.canManageTeam, false); assert.equal(staff.canViewQuotes, true);
  assert.equal(staff.canViewLeads, false); assert.equal(staff.canManageLeads, false);
  assert.equal(staff.canReceiveCustomerQaNotifications, false);
  const owner = await f.teams.requireInstallerTeamAccess(f.request(f.identity.uid));
  assert.equal(owner.ownerUid, f.identity.uid); assert.equal(owner.isOwner, true);
  assert.equal(owner.canManageJobs, true); assert.equal(owner.canManageTeam, true);
  assert.equal(owner.canViewLeads, true); assert.equal(owner.canManageLeads, true);
  assert.equal(owner.canReceiveCustomerQaNotifications, true);
  assert.notEqual(owner.memberId, staff.memberId);
  assert.equal(f.database.prepare("SELECT can_manage_team FROM trade_team_members WHERE id='staff-a'").get().can_manage_team, 0);
});

test("explicitly chosen membership uses that business's current permissions and MFA", async t => {
  const f = fixture(t, { mfaOwner: "business-b" }); f.owner("business-a"); f.owner("business-b");
  f.member("staff-a", "business-a"); f.member("staff-b", "business-b", f.identity.uid, { can_manage_jobs: 0 });
  assert.equal((await f.teams.requireInstallerTeamAccess(f.request("business-a"))).memberId, "staff-a");
  await assert.rejects(f.teams.requireInstallerTeamAccess(f.request("business-b")), { code: "MFA_REQUIRED" });
  assert.equal(f.calls.mfa.at(-1).ownerUid, "business-b");
  f.identity.secondFactor = "totp";
  const access = await f.teams.requireInstallerTeamAccess(f.request("business-b"));
  assert.equal(access.canManageJobs, false); assert.equal(access.memberId, "staff-b");
});

test("one eligible business remains compatible with clients sending no selector", async t => {
  const f = fixture(t); f.owner("business-a"); f.member("staff-a", "business-a");
  assert.equal((await f.teams.requireInstallerTeamAccess(f.request())).ownerUid, "business-a");
});

test("unrelated or stale selectors cannot fall back to another business", async t => {
  const f = fixture(t); f.owner("business-a"); f.owner("unrelated"); f.member("staff-a", "business-a");
  f.member("other-staff", "unrelated", "someone-else");
  for (const requested of ["unrelated", "missing", "", "business-a,business-b"]) {
    await assert.rejects(f.teams.requireInstallerTeamAccess(f.request(requested)), { code: "BUSINESS_ACCESS_REQUIRED", status: 403 });
  }
  f.database.exec("UPDATE trade_team_members SET status='suspended' WHERE id='staff-a'");
  await assert.rejects(f.teams.requireInstallerTeamAccess(f.request("business-a")), { code: "BUSINESS_ACCESS_REQUIRED" });
});

test("membership and owner approval are revalidated on every request", async t => {
  const f = fixture(t); f.owner("business-a"); f.member("staff-a", "business-a");
  await f.teams.requireInstallerTeamAccess(f.request("business-a"));
  f.database.exec("DELETE FROM trade_account_verification_reviews WHERE firebase_uid='business-a'");
  await assert.rejects(f.teams.requireInstallerTeamAccess(f.request("business-a")), { code: "BUSINESS_ACCESS_REQUIRED" });
});

function pinFixture(t, options = {}) {
  const f = fixture(t, { ...options, realMfa: true });
  f.owner("business-a"); f.member("worker", "business-a", "", { job_scope: "team", can_manage_team: 1 });
  for (const [file, table] of [["0027_handy_the_anarchist.sql", "trade_mobile_devices"],
    ["0161_trade_field_access_and_rental_scope.sql", "trade_field_sessions"]]) {
    const migration = fs.readFileSync(path.join(root, "drizzle", file), "utf8");
    f.database.exec(migration.split("--> statement-breakpoint").find(sql => sql.includes("CREATE TABLE `" + table + "`")));
  }
  f.database.exec(fs.readFileSync(path.join(root, "drizzle", "0162_trade_field_username.sql"), "utf8"));
  f.database.exec(`CREATE TABLE trade_crm_integrations (firebase_uid TEXT, provider TEXT);
    CREATE TABLE trade_crm_accounting_documents (firebase_uid TEXT, provider TEXT);
    CREATE TABLE myob_security_events (id TEXT, actor_uid TEXT, owner_uid TEXT, action TEXT, resource_id TEXT, outcome TEXT);
    INSERT INTO trade_crm_integrations VALUES ('business-b','myob');
    INSERT INTO trade_mobile_devices (id,owner_uid,actor_uid,member_id,device_id,platform,app_version,registered_at,last_seen_at,updated_at)
    VALUES ('device','business-a','field-member:worker','worker','phone-a','ios','1.3.8','now','now','now');`);
  const token = "fixture-field-session-token-000000000000000001";
  f.database.prepare(`INSERT INTO trade_field_sessions
    (id,owner_uid,team_member_id,token_hash,device_id,platform,app_version,expires_at,last_seen_at,created_at,updated_at)
    VALUES ('session','business-a','worker',?,'phone-a','ios','1.3.8',strftime('%Y-%m-%dT%H:%M:%fZ','now','+1 hour'),
      datetime('now'),datetime('now'),datetime('now'))`).run(createHash("sha256").update(token).digest("hex"));
  const access = business => {
    const request = f.request(business, true);
    request.headers.set("Authorization", "TLinkField " + token);
    request.headers.set("x-aea-device-id", "phone-a");
    return f.teams.requireInstallerTeamAccess(request);
  };
  return { ...f, access };
}

test("field PIN sessions stay locked to their issued business and check live MYOB policy with activity", async t => {
  const f = pinFixture(t);
  const access = await f.access();
  assert.equal(access.ownerUid, "business-a");
  assert.doesNotMatch(JSON.stringify(access), /requiresMfa|requires_mfa/);
  assert.deepEqual(f.calls.d1.map(call => call.kind), ["first", "first", "batch"]);
  assert.equal(f.calls.d1[2].sql.length, 3);
  assert.match(f.calls.d1[2].sql[2], /trade_crm_integrations[\s\S]+trade_crm_accounting_documents/);
  assert.equal((await f.access("business-a")).ownerUid, "business-a");
  await assert.rejects(f.access("business-b"), { code: "BUSINESS_ACCESS_REQUIRED" });
  f.database.exec("INSERT INTO trade_crm_accounting_documents VALUES ('business-a','myob')");
  await assert.rejects(f.access("business-b"), { code: "BUSINESS_ACCESS_REQUIRED" });
  assert.equal(f.database.prepare("SELECT COUNT(*) n FROM myob_security_events").get().n, 0);
  await assert.rejects(f.access("business-a"), { code: "MFA_REQUIRED" });
  assert.deepEqual(f.database.prepare("SELECT owner_uid,actor_uid,action,outcome FROM myob_security_events").all()
    .map(row => ({ ...row })), [{ owner_uid: "business-a", actor_uid: "field-member:worker", action: "access.denied", outcome: "denied" }]);
});

test("field access rejects missing or ambiguous policy results and both activity races", async t => {
  let corrupt;
  const f = pinFixture(t, { batchResult: results => { corrupt(results); return results; } });
  for (const rows of [undefined, [], [{}], [{ requires_mfa: "0" }], [{ requires_mfa: 2 }],
    [{ requires_mfa: 0 }, { requires_mfa: 1 }]]) {
    corrupt = batch => { batch[2].results = rows; };
    await assert.rejects(f.access(), /TRADE_ACCESS_UNAVAILABLE/);
  }
  corrupt = batch => { batch.pop(); };
  await assert.rejects(f.access(), /TRADE_ACCESS_UNAVAILABLE/);
  corrupt = batch => { batch[2].success = false; };
  await assert.rejects(f.access(), /TRADE_ACCESS_UNAVAILABLE/);
  for (const index of [0, 1]) {
    corrupt = batch => { batch[index].meta.changes = 0; };
    await assert.rejects(f.access(), /AUTH_REQUIRED/);
  }
});

test("field access retains live crew limits, device status and business approval", async t => {
  const f = pinFixture(t);
  assert.equal((await f.access()).canManageTeam, true);
  f.database.exec(`INSERT INTO trade_crews(id,owner_uid,name,company_name,lead_member_id,created_at,updated_at)
    VALUES ('crew','business-a','Sample','','worker','now','now');
    INSERT INTO trade_crew_members VALUES ('business-a','crew','worker','now');`);
  const scoped = await f.access();
  assert.equal(scoped.jobScope, "own");
  assert.equal(scoped.canManageTeam, false);
  f.database.exec("UPDATE trade_accounts SET verification_status='pending'");
  await assert.rejects(f.access(), /ABN_REVIEW_REQUIRED/);
  f.database.exec("UPDATE trade_mobile_devices SET status='revoked'");
  await assert.rejects(f.access(), /DEVICE_REVOKED/);
  f.database.exec("UPDATE trade_mobile_devices SET status='active'; UPDATE trade_field_sessions SET status='revoked'");
  await assert.rejects(f.access(), /AUTH_REQUIRED/);
});

test("businesses endpoint requires verified authentication and lists no private record data", async t => {
  const f = fixture(t); f.owner("business-a"); f.member("staff-a", "business-a");
  const response = await f.route.GET(f.request()); const result = await response.json();
  assert.equal(response.status, 200); assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.match(response.headers.get("Server-Timing"), /^identity;dur=\d+, businesses;dur=\d+$/);
  assert.equal(result.requiresSelection, false); assert.equal(result.businesses.length, 1);
  assert.deepEqual(Object.keys(result.businesses[0]).sort(), ["businessName", "displayName", "memberId", "ownerUid", "role"]);
  f.identity.emailVerified = false;
  assert.equal((await f.route.GET(f.request())).status, 403);
  const unauthenticated = fixture(t, { authError: true });
  assert.equal((await unauthenticated.route.GET(unauthenticated.request())).status, 401);
});

test("returning staff access reads permissions in the discovery snapshot and respects fresh crew restrictions", async t => {
  const seen = [];
  const f = fixture(t, { readOpeningJobs: async (_, access) => { seen.push(access); return []; } });
  f.owner("employer");
  f.member("worker", "employer", f.identity.uid, { job_scope: "team", can_manage_team: 1, can_manage_quotes: 1, can_send_quotes: 1 });
  const restore = async () => (await f.route.GET(new Request("https://test.invalid/api/trade-businesses?restoreAccess=1",
    { headers: f.request("employer").headers }))).json();
  const first = await restore();
  assert.equal(first.access.permissions.canSendQuotes, true);
  assert.deepEqual(f.calls.d1.map(call => call.kind), ["batch", "run"]);
  assert.equal(f.calls.d1[0].sql.length, 2);
  assert.deepEqual(f.calls.schema, ["creditex", "tlink"]);
  assert.equal(seen[0].jobScope, "team");
  assert.doesNotMatch(JSON.stringify(first), /requires_mfa|in_crew|verified_abn|member_uid|approval_review_exists/);
  f.database.exec(`INSERT INTO trade_crews(id,owner_uid,name,company_name,lead_member_id,created_at,updated_at)
    VALUES ('crew','employer','Sample','','worker','now','now');
    INSERT INTO trade_crew_members VALUES ('employer','crew','worker','now');`);
  assert.equal((await restore()).access.permissions.canSendQuotes, false);
  assert.equal(seen[1].canManageTeam, false);
  assert.equal(seen[1].jobScope, "own");
  assert.deepEqual(seen[1].crewMemberIds, ["worker"]);
  f.database.exec("UPDATE trade_accounts SET verification_status='pending'");
  assert.equal((await restore()).access, undefined);
  assert.equal(seen.length, 2);
});

test("restore enforces and audits the selected employer's live MYOB policy even after disconnection", async t => {
  let reads = 0;
  const f = fixture(t, { realMfa: true, readOpeningJobs: async () => { reads++; return []; } });
  f.owner("employer"); f.member("worker", "employer");
  f.database.exec(`CREATE TABLE trade_crm_integrations (firebase_uid TEXT, provider TEXT);
    CREATE TABLE trade_crm_accounting_documents (firebase_uid TEXT, provider TEXT);
    CREATE TABLE myob_security_events (id TEXT, actor_uid TEXT, owner_uid TEXT, action TEXT, resource_id TEXT, outcome TEXT);
    INSERT INTO trade_crm_integrations VALUES ('other','myob');`);
  const restore = () => f.route.GET(new Request("https://test.invalid/api/trade-businesses?restoreAccess=1",
    { headers: f.request("employer").headers }));
  assert.equal((await restore()).ok, true);
  f.database.exec("INSERT INTO trade_crm_accounting_documents VALUES ('employer','myob')");
  assert.equal((await restore()).ok, false);
  assert.equal(reads, 1);
  assert.equal(f.database.prepare("SELECT COUNT(*) AS n FROM myob_security_events WHERE owner_uid='employer' AND actor_uid='person-1' AND outcome='denied'").get().n, 1);
  f.identity.secondFactor = "totp";
  assert.equal((await restore()).ok, true);
  assert.equal(reads, 2);
});

test("a returning owner's schema guards overlap and finish before discovery and member repair", async t => {
  const creditex = deferred(), tlink = deferred();
  const f = fixture(t, { creditexGuard: () => creditex.promise, tlinkGuard: () => tlink.promise });
  f.owner(f.identity.uid); f.member("owner-member", f.identity.uid);
  const pending = f.teams.restoreInstallerBusiness(f.request(f.identity.uid), f.identity);
  assert.deepEqual(f.calls.schema, ["creditex", "tlink"]);
  assert.deepEqual(f.calls.d1, []);
  tlink.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.calls.d1, []);
  creditex.resolve();
  const { access } = await pending;
  assert.equal(access.isOwner, true);
  assert.equal(access.memberId, "owner-member");
  assert.equal(f.calls.d1[0].kind, "all");
});

test("a failed owner restore guard blocks discovery, member repair and opening jobs", async t => {
  let reads = 0;
  const f = fixture(t, { creditexGuard: async () => { throw new Error("Guard unavailable"); },
    readOpeningJobs: async () => { reads++; return []; } });
  f.owner(f.identity.uid);
  const response = await f.route.GET(new Request("https://test.invalid/api/trade-businesses?restoreAccess=1",
    { headers: f.request(f.identity.uid).headers }));
  assert.equal(response.status, 503);
  assert.deepEqual(f.calls.schema, ["creditex", "tlink"]);
  assert.deepEqual(f.calls.d1, []);
  assert.equal(reads, 0);
});

test("ordinary discovery with an owner selector keeps sequential schema checks", async t => {
  const creditex = deferred();
  const f = fixture(t, { creditexGuard: () => creditex.promise });
  f.owner(f.identity.uid);
  const pending = f.context.listTradeBusinesses(f.identity, f.request(f.identity.uid));
  assert.deepEqual(f.calls.schema, ["creditex"]);
  assert.deepEqual(f.calls.d1, []);
  creditex.resolve();
  assert.equal((await pending)[0].role, "owner");
  assert.deepEqual(f.calls.schema, ["creditex", "tlink"]);
});

test("returning staff waits for both database guard groups before discovery, including on a cold start", async t => {
  const creditex = deferred(), tlink = Promise.withResolvers();
  const f = fixture(t, { creditexGuard: () => creditex.promise, tlinkGuard: () => tlink.promise });
  f.owner("employer"); f.member("worker", "employer");
  const pending = f.teams.restoreInstallerBusiness(f.request("employer"), f.identity);
  assert.deepEqual(f.calls.schema, ["creditex", "tlink"]);
  assert.deepEqual(f.calls.d1, []);
  creditex.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.calls.d1, []);
  tlink.reject(new Error("TLink unavailable"));
  await assert.rejects(pending, /TLink unavailable/);
  assert.deepEqual(f.calls.d1, []);
});

test("returning staff access never reads jobs if schema checks fail or the person changes before discovery", async t => {
  let reads = 0;
  const options = { readOpeningJobs: async () => { reads++; return []; },
    creditexGuard: () => { throw new Error("guard unavailable"); } };
  const f = fixture(t, options);
  f.owner("employer"); f.member("worker", "employer");
  const restore = () => f.route.GET(new Request("https://test.invalid/api/trade-businesses?restoreAccess=1",
    { headers: f.request("employer").headers }));
  assert.equal((await restore()).status, 503);
  assert.deepEqual(f.calls.d1, []);
  options.creditexGuard = () => f.database.exec("UPDATE trade_team_members SET member_uid='another'");
  assert.equal((await (await restore()).json()).access, undefined);
  assert.equal(reads, 0);
});

test("a returning phone restores only a sole matching business with one discovery and fresh approval", async t => {
  const reads = [];
  const f = fixture(t, { readOpeningJobs: async (_request, access) => {
    reads.push(access.memberId);
    return [{ id: "job-a", title: "Sample title" }];
  } });
  const restore = async (business, field = false) => f.route.GET(new Request(
    "https://test.invalid/api/trade-businesses?restoreAccess=1", { headers: f.request(business, field).headers }));
  f.owner("business-a"); f.member("staff-a", "business-a");
  const response = await restore("business-a");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  const body = await response.json();
  assert.deepEqual(f.calls.identity, [f.identity.uid]);
  assert.equal(f.calls.schema.filter(check => check === "tlink").length, 1);
  assert.equal(body.access.ownerUid, "business-a");
  assert.equal(body.access.isOwner, false);
  assert.equal(body.access.memberId, "staff-a");
  assert.deepEqual(body.access.modes, ["trade_team"]);
  assert.deepEqual(body.access.openingJobs, [{ id: "job-a", title: "Sample title" }]);
  assert.equal(body.access.permissions.canSendQuotes, false);
  assert.deepEqual(Object.keys(body.access).sort(), ["businessName", "displayName", "fieldUsername", "isOwner",
    "memberId", "mode", "modes", "openingJobs", "ownerUid", "permissions"]);
  assert.equal((await restore(undefined)).status, 403);
  assert.equal((await restore("business-a", true)).status, 403);
  assert.equal((await (await restore("unrelated")).json()).access, undefined);
  f.owner("business-b"); f.member("staff-b", "business-b");
  const chooser = await (await restore("business-a")).json();
  assert.equal(chooser.requiresSelection, true);
  assert.equal(chooser.access, undefined);
  f.database.exec("UPDATE trade_team_members SET status='suspended' WHERE id='staff-a'");
  const changed = await (await restore("business-a")).json();
  assert.equal(changed.businesses[0].ownerUid, "business-b");
  assert.equal(changed.access, undefined);
  f.database.exec("UPDATE trade_accounts SET verified_abn='' WHERE firebase_uid='business-b'");
  const revoked = await (await restore("business-b")).json();
  assert.deepEqual(revoked.businesses, []);
  assert.equal(revoked.access, undefined);
  assert.deepEqual(reads, ["staff-a"]);
});

test("returning business access cannot read a title on cross-origin, MFA or duplicate membership failure", async t => {
  let reads = 0;
  const f = fixture(t, { mfaOwner: "business-a", readOpeningJobs: async () => { reads++; return []; } });
  f.owner("business-a"); f.member("staff-a", "business-a");
  const headers = f.request("business-a").headers;
  const restore = () => f.route.GET(new Request("https://test.invalid/api/trade-businesses?restoreAccess=1", { headers }));
  headers.set("Origin", "https://other.invalid");
  assert.equal((await restore()).status, 403);
  headers.delete("Origin");
  const denied = await restore();
  assert.equal(denied.ok, false);
  assert.doesNotMatch(await denied.text(), /openingJobs|staff-a/);
  f.member("another", "business-a");
  assert.equal((await restore()).status, 403);
  assert.equal(reads, 0);
});

test("business list reports selection required and allows empty onboarding accounts", async t => {
  const f = fixture(t); assert.deepEqual(await (await f.route.GET(f.request())).json(), { ok: true, businesses: [], requiresSelection: false });
  f.owner("business-a"); f.owner("business-b"); f.member("staff-a", "business-a"); f.member("staff-b", "business-b");
  const payload = await (await f.route.GET(f.request())).json();
  assert.equal(payload.requiresSelection, true); assert.equal(payload.businesses.length, 2);
});

test("duplicate active memberships within one business fail instead of picking arbitrary permissions", async t => {
  const f = fixture(t); f.owner("business-a"); f.member("staff-a", "business-a"); f.member("staff-duplicate", "business-a", f.identity.uid, { can_manage_jobs: 0 });
  await assert.rejects(f.teams.requireInstallerTeamAccess(f.request("business-a")), { code: "BUSINESS_ACCESS_REQUIRED" });
});

test("existing owner access combines current member validation and conditional repair in one D1 call", async t => {
  const f = fixture(t); f.owner(f.identity.uid, "Own company"); f.member("owner-member", f.identity.uid);
  const initial = await f.teams.requireInstallerTeamAccess(f.request(f.identity.uid));
  const revision = f.database.prepare("SELECT updated_at FROM trade_team_members WHERE id=?").get(initial.memberId).updated_at;
  f.calls.d1.length = 0; f.calls.mfa.length = 0; f.calls.identity.length = 0;
  for (let check = 0; check < 4; check++) {
    const access = await f.teams.requireInstallerTeamAccess(f.request(f.identity.uid));
    assert.equal(access.isOwner, true); assert.equal(access.actorUid, f.identity.uid);
    assert.equal(access.ownerUid, f.identity.uid); assert.equal(access.memberId, "owner-member");
    assert.equal(access.canManageQuotes, true); assert.equal(access.canManageForms, true);
  }
  assert.equal(f.calls.d1.length, 12);
  assert.equal(f.calls.d1.filter(call => call.kind === "batch").length, 8);
  assert.equal(f.calls.d1.filter(call => call.kind === "batch" && call.sql.some(sql => /^SELECT id FROM trade_team_members/.test(sql))).length, 4);
  assert.equal(f.calls.d1.filter(call => call.kind === "first" && /SELECT id FROM trade_team_members/.test(call.sql)).length, 0);
  assert.equal(f.calls.identity.length, 4); assert.equal(f.calls.mfa.length, 4);
  assert.ok(f.calls.mfa.every(call => call.actor.uid === f.identity.uid && call.ownerUid === f.identity.uid));
  assert.equal(f.database.prepare("SELECT updated_at FROM trade_team_members WHERE id=?").get(initial.memberId).updated_at, revision);
});

test("a deleted projected owner member falls back to a real bootstrap row rather than returning the stale actor", async t => {
  const options = {}, f = fixture(t, options); f.owner(f.identity.uid, "Own company"); f.member("deleted-owner-member", f.identity.uid);
  options.beforeBatch = () => { f.database.exec("DELETE FROM trade_team_members WHERE id='deleted-owner-member'"); options.beforeBatch = null; };
  const access = await f.teams.requireInstallerTeamAccess(f.request(f.identity.uid));
  assert.notEqual(access.memberId, "deleted-owner-member");
  const row = f.database.prepare("SELECT owner_uid,member_uid,status FROM trade_team_members WHERE id=?").get(access.memberId);
  assert.deepEqual({ ...row }, { owner_uid: f.identity.uid, member_uid: f.identity.uid, status: "active" });
  assert.equal(f.calls.d1.filter(call => call.kind === "batch" && call.sql.some(sql => /^SELECT id FROM trade_team_members/.test(sql))).length, 1);
  assert.equal(f.calls.d1.filter(call => call.kind === "first" && /SELECT id FROM trade_team_members/.test(call.sql)).length, 1);
});

test("a projected owner row relinked to another actor is left unchanged while fallback creates the correct actor", async t => {
  const options = {}, f = fixture(t, options); f.owner(f.identity.uid, "Own company"); f.member("relinked-owner-member", f.identity.uid);
  options.beforeBatch = () => {
    f.database.prepare("UPDATE trade_team_members SET member_uid=?,email=?,can_manage_team=0 WHERE id=?")
      .run("other-person", "other@example.invalid", "relinked-owner-member");
    options.beforeBatch = null;
  };
  const access = await f.teams.requireInstallerTeamAccess(f.request(f.identity.uid));
  assert.notEqual(access.memberId, "relinked-owner-member");
  const stale = f.database.prepare("SELECT member_uid,email,can_manage_team FROM trade_team_members WHERE id=?").get("relinked-owner-member");
  assert.deepEqual({ ...stale }, { member_uid: "other-person", email: "other@example.invalid", can_manage_team: 0 });
  assert.equal(f.database.prepare("SELECT member_uid FROM trade_team_members WHERE id=?").get(access.memberId).member_uid, f.identity.uid);
});

test("a projected member moved to another tenant is never repaired or returned as the owner actor", async t => {
  const options = {}, f = fixture(t, options); f.owner(f.identity.uid, "Own company"); f.owner("other-business"); f.member("moved-owner-member", f.identity.uid);
  options.beforeBatch = () => {
    f.database.prepare("UPDATE trade_team_members SET owner_uid=?,can_manage_team=0 WHERE id=?").run("other-business", "moved-owner-member");
    options.beforeBatch = null;
  };
  const access = await f.teams.requireInstallerTeamAccess(f.request(f.identity.uid));
  assert.notEqual(access.memberId, "moved-owner-member"); assert.equal(access.ownerUid, f.identity.uid);
  const moved = f.database.prepare("SELECT owner_uid,can_manage_team FROM trade_team_members WHERE id=?").get("moved-owner-member");
  assert.deepEqual({ ...moved }, { owner_uid: "other-business", can_manage_team: 0 });
  assert.equal(f.database.prepare("SELECT owner_uid FROM trade_team_members WHERE id=?").get(access.memberId).owner_uid, f.identity.uid);
});

test("unlinked owner-email roster rows retain the authoritative fallback repair instead of creating duplicate actors", async t => {
  const f = fixture(t); f.owner(f.identity.uid, "Own company"); f.member("owner-roster", f.identity.uid, "");
  f.database.prepare("UPDATE trade_team_members SET email=?,status='invited' WHERE id=?").run(f.identity.email, "owner-roster");
  const access = await f.teams.requireInstallerTeamAccess(f.request(f.identity.uid));
  assert.equal(access.memberId, "owner-roster");
  assert.equal(f.calls.d1.some(call => call.kind === "batch" && call.sql.some(sql => /^SELECT id FROM trade_team_members/.test(sql))), false);
  const roster = f.database.prepare("SELECT member_uid,status,can_manage_team FROM trade_team_members WHERE id=?").get(access.memberId);
  assert.deepEqual({ ...roster }, { member_uid: f.identity.uid, status: "active", can_manage_team: 1 });
  assert.equal(f.database.prepare("SELECT COUNT(*) AS count FROM trade_team_members WHERE owner_uid=?").get(f.identity.uid).count, 1);
});

test("owner email, current approval and second factor remain required before the batched member repair", async t => {
  for (const restriction of ["email", "approval", "account", "abn", "mfa"]) {
    const options = {}, f = fixture(t, options); f.owner(f.identity.uid, "Own company"); f.member("owner-member", f.identity.uid);
    await f.teams.requireInstallerTeamAccess(f.request(f.identity.uid));
    f.calls.d1.length = 0;
    if (restriction === "email") f.identity.emailVerified = false;
    if (restriction === "approval") f.database.exec("DELETE FROM trade_account_verification_reviews");
    if (restriction === "account") f.database.exec("UPDATE trade_accounts SET account_status='suspended'");
    if (restriction === "abn") f.database.exec("UPDATE trade_accounts SET abn='11111111111',verified_abn='11111111111'; UPDATE trade_account_verification_reviews SET abn='11111111111'");
    if (restriction === "mfa") options.mfaOwner = f.identity.uid;
    await assert.rejects(f.teams.requireInstallerTeamAccess(f.request(f.identity.uid)));
    assert.equal(f.calls.d1.some(call => call.kind === "batch" && call.sql.some(sql => /^SELECT id FROM trade_team_members/.test(sql))), false, restriction);
  }
});

test("staff access keeps fresh tenant membership, capability and MFA checks without owner batching", async t => {
  const f = fixture(t); f.owner(f.identity.uid, "Own company"); f.owner("employer"); f.member("staff-member", "employer");
  for (const permission of [0, 1, 0]) {
    f.database.prepare("UPDATE trade_team_members SET can_manage_quotes=? WHERE id=?").run(permission, "staff-member");
    const access = await f.teams.requireInstallerTeamAccess(f.request("employer"));
    assert.equal(access.isOwner, false); assert.equal(access.ownerUid, "employer"); assert.equal(access.memberId, "staff-member");
    assert.equal(access.canManageQuotes, Boolean(permission)); assert.equal(access.canManageTeam, false);
  }
  assert.equal(f.calls.d1.some(call => call.kind === "batch"), false);
  assert.ok(f.calls.mfa.every(call => call.ownerUid === "employer"));
  f.database.prepare("UPDATE trade_team_members SET status='suspended' WHERE id=?").run("staff-member");
  await assert.rejects(f.teams.requireInstallerTeamAccess(f.request("employer")), { code: "BUSINESS_ACCESS_REQUIRED" });
});

function deferred() {
  let resolve;
  const promise = new Promise(complete => { resolve = complete; });
  return { promise, resolve };
}

async function bounded(promise) {
  let timeout;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error("Expected access read did not start")), 2000);
    })]);
  } finally { clearTimeout(timeout); }
}

for (const secondFactor of [undefined, "totp", "phone"]) {
  test(`explicit own business overlaps both authoritative reads with ${secondFactor || "no"} second factor`, async t => {
    const selectionStarted = deferred(), verificationStarted = deferred();
    const releaseSelection = deferred(), releaseVerification = deferred();
    let selectionReleased = false, verificationReleased = false;
    const options = { identity: { secondFactor }, beforeRead: async (kind, sql) => {
      if (kind === "all" && sql.includes("AS ownerUid")) {
        selectionStarted.resolve(); await releaseSelection.promise;
      }
      if ((kind === "batch" || kind === "first") && /^SELECT account\.firebase_uid/.test(sql)) {
        verificationStarted.resolve(); await releaseVerification.promise;
      }
    }, beforeBatch: () => {
      assert.equal(selectionReleased, true, "no owner member repair before selection finishes");
      assert.equal(verificationReleased, true, "no owner member repair before verification finishes");
    } };
    const f = fixture(t, options); f.owner(f.identity.uid); f.member("owner-member", f.identity.uid);
    const pending = f.teams.requireInstallerTeamAccess(f.request(f.identity.uid));
    try {
      await bounded(Promise.all([selectionStarted.promise, verificationStarted.promise]));
      assert.equal(f.calls.d1.length, 2, "both fresh reads start while neither has completed");
      assert.equal(f.calls.d1.some(call => call.kind === "run"), false);
      selectionReleased = true; releaseSelection.resolve();
      verificationReleased = true; releaseVerification.resolve();
      const access = await pending;
      assert.equal(access.isOwner, true); assert.equal(access.ownerUid, f.identity.uid);
      assert.equal(access.memberId, "owner-member");
      assert.equal(f.calls.d1.length, 3, "same selection, verification and member-repair calls");
      assert.deepEqual(f.calls.schema, ["creditex", "creditex", "creditex", "tlink"]);
    } finally { releaseSelection.resolve(); releaseVerification.resolve(); await pending.catch(() => {}); }
  });
}

test("explicit own access completes cold schema initialization once before starting either read", async t => {
  const guardStarted = deferred(), releaseGuard = deferred();
  let ready = false, installing = false, installations = 0;
  const f = fixture(t, { creditexGuard: async () => {
    if (ready) return;
    assert.equal(installing, false, "canonical checks must not concurrently install cold guards");
    installing = true; installations += 1; guardStarted.resolve();
    await releaseGuard.promise; ready = true; installing = false;
  } });
  f.owner(f.identity.uid);
  const pending = f.teams.requireInstallerTeamAccess(f.request(f.identity.uid));
  try {
    await bounded(guardStarted.promise);
    assert.deepEqual(f.calls.schema, ["creditex"]);
    assert.deepEqual(f.calls.d1, []);
    releaseGuard.resolve();
    assert.equal((await pending).isOwner, true);
    assert.equal(installations, 1);
    assert.equal(f.calls.schema.filter(name => name === "creditex").length, 3,
      "preflight and both canonical functions retain their schema checks");
  } finally { releaseGuard.resolve(); await pending.catch(() => {}); }
});

test("concurrent own MFA denial is audited but selection rejection retains precedence and cannot repair members", async t => {
  const f = fixture(t, { realMfa: true });
  f.owner(f.identity.uid); f.member("owner-member", f.identity.uid);
  f.owner("employer"); f.member("staff-one", "employer"); f.member("staff-duplicate", "employer");
  f.database.exec(`CREATE TABLE trade_crm_integrations (firebase_uid TEXT, provider TEXT);
    CREATE TABLE trade_crm_accounting_documents (firebase_uid TEXT, provider TEXT);
    CREATE TABLE myob_security_events (id TEXT, actor_uid TEXT, owner_uid TEXT, action TEXT, resource_id TEXT, outcome TEXT);`);
  f.database.prepare("INSERT INTO trade_crm_integrations VALUES (?,'myob')").run(f.identity.uid);
  await assert.rejects(f.teams.requireInstallerTeamAccess(f.request(f.identity.uid)), {
    code: "BUSINESS_ACCESS_REQUIRED", status: 403,
    publicMessage: "Your team access needs checking. Ask the business administrator to review your membership.",
  });
  assert.deepEqual(f.database.prepare("SELECT actor_uid,owner_uid,action,outcome FROM myob_security_events").all().map(row => ({ ...row })), [{
    actor_uid: f.identity.uid, owner_uid: f.identity.uid, action: "access.denied", outcome: "denied",
  }]);
  assert.equal(f.database.prepare("SELECT role FROM trade_team_members WHERE id='owner-member'").get().role, "field");
  assert.equal(f.calls.d1.some(call => call.kind === "batch" && call.sql.some(sql => /^SELECT id FROM trade_team_members/.test(sql))), false);
});

test("own verification error is returned after successful selection without member repair", async t => {
  const f = fixture(t, { mfaOwner: "person-1" });
  f.owner(f.identity.uid); f.member("owner-member", f.identity.uid);
  await assert.rejects(f.teams.requireInstallerTeamAccess(f.request(f.identity.uid)), { code: "MFA_REQUIRED" });
  assert.equal(f.calls.d1.length, 2);
  assert.equal(f.database.prepare("SELECT role FROM trade_team_members WHERE id='owner-member'").get().role, "field");
});

test("default own-business selection remains sequential and adds no preparatory schema call", async t => {
  const selectionStarted = deferred(), verificationStarted = deferred(), releaseSelection = deferred();
  const f = fixture(t, { beforeRead: async (kind, sql) => {
    if (kind === "all" && sql.includes("AS ownerUid")) { selectionStarted.resolve(); await releaseSelection.promise; }
    if (kind === "batch" && /^SELECT account\.firebase_uid/.test(sql)) verificationStarted.resolve();
  } });
  f.owner(f.identity.uid);
  const pending = f.teams.requireInstallerTeamAccess(f.request());
  try {
    await bounded(selectionStarted.promise);
    assert.deepEqual(f.calls.d1.map(call => call.kind), ["all"]);
    assert.deepEqual(f.calls.schema, ["creditex", "tlink"]);
    releaseSelection.resolve();
    await bounded(verificationStarted.promise);
    assert.equal((await pending).isOwner, true);
    assert.equal(f.calls.schema.filter(name => name === "creditex").length, 2);
  } finally { releaseSelection.resolve(); await pending.catch(() => {}); }
});

test("malformed, foreign and unverified self selections retain their original rejection boundaries", async t => {
  const f = fixture(t); f.owner(f.identity.uid); f.member("owner-member", f.identity.uid);
  for (const header of ["", "owner,other", "has space", "x".repeat(129)]) {
    await assert.rejects(f.teams.requireInstallerTeamAccess(f.request(header)), { code: "BUSINESS_ACCESS_REQUIRED" });
    assert.deepEqual(f.calls.schema, []); assert.deepEqual(f.calls.d1, []);
  }
  await assert.rejects(f.teams.requireInstallerTeamAccess(f.request("foreign-business")), { code: "BUSINESS_ACCESS_REQUIRED" });
  assert.deepEqual(f.calls.d1.map(call => call.kind), ["all"]);
  assert.deepEqual(f.calls.schema, ["creditex", "tlink"]);
  f.calls.d1.length = 0; f.calls.schema.length = 0; f.identity.emailVerified = false;
  await assert.rejects(f.teams.requireInstallerTeamAccess(f.request(f.identity.uid)), {
    code: "EMAIL_VERIFICATION_REQUIRED", publicMessage: "Confirm your email address before opening your businesses.",
  });
  assert.deepEqual(f.calls.schema, []); assert.deepEqual(f.calls.d1, []);
});
