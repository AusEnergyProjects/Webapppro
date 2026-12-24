import * as jobCollaboration from "../src/lib/trade-job-collaboration.ts";
import * as crews from "../src/lib/trade-crews.ts";
import { mfaErrorResponse } from "./helpers/admin-response-fixture.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";
import { canAssignWithinScope, canRescheduleWithinScope } from "../src/lib/trade-team-permission-policy.mjs";
import { certificateTestDependency, installCreditexTrainingFixture } from './helpers/creditex-training-fixture.mjs';

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), "utf8");

class TestD1Statement {
  constructor(database, sql, values = []) {
    this.database = database;
    this.sql = sql;
    this.values = values;
  }

  bind(...values) {
    return new TestD1Statement(this.database, this.sql, values);
  }

  async first() {
    return this.database.prepare(this.sql).get(...this.values) || null;
  }

  async all() {
    return { results: this.database.prepare(this.sql).all(...this.values) };
  }

  runSync() {
    const result = this.database.prepare(this.sql).run(...this.values);
    return { success: true, meta: { changes: Number(result.changes) } };
  }

  async run() {
    return this.runSync();
  }
}

function testD1(database) {
  let beforeBatch = null;
  return {
    prepare(sql) {
      return new TestD1Statement(database, sql);
    },
    setBeforeBatch(callback) {
      beforeBatch = callback;
    },
    async batch(statements) {
      const callback = beforeBatch;
      beforeBatch = null;
      if (callback) callback();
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

function loadTypescriptModule(path, mocks = {}) {
  const output = ts.transpileModule(read(path), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: path,
  }).outputText;
  const moduleRecord = { exports: {} };
  const require = (specifier) => Object.hasOwn(mocks, specifier) ? mocks[specifier] : (specifier.includes("trade-crews") ? crews : specifier.includes("trade-job-collaboration") ? jobCollaboration : certificateTestDependency(specifier)) || {};
  new Function("require", "module", "exports", output)(require, moduleRecord, moduleRecord.exports);
  return moduleRecord.exports;
}

function fixture() {
  const database = new DatabaseSync(":memory:");
  database.exec(`
    CREATE TABLE trade_accounts (firebase_uid text PRIMARY KEY NOT NULL, address_state text NOT NULL);
    CREATE TABLE trade_rental_inspections (id text PRIMARY KEY, work_order_id text, firebase_uid text);
    CREATE TABLE trade_rental_inspection_modules (inspection_id text, firebase_uid text, module_key text, status text);
    CREATE TABLE trade_work_orders (
      id text PRIMARY KEY NOT NULL, firebase_uid text NOT NULL, partner_type text NOT NULL,
      source_type text NOT NULL, work_number text NOT NULL, title text NOT NULL,
      service_category text NOT NULL, site_area text NOT NULL, priority text NOT NULL,
      stage text NOT NULL, record_status text NOT NULL, scheduled_start text NOT NULL,
      scheduled_end text NOT NULL, assignee_member_id text NOT NULL, assignee_label text NOT NULL,
      revision integer NOT NULL, created_at text NOT NULL, updated_at text NOT NULL
    );
    CREATE TABLE trade_crm_job_details (
      work_order_id text PRIMARY KEY NOT NULL, firebase_uid text NOT NULL, crm_customer_id text NOT NULL,
      service_site_id text NOT NULL, customer_source text NOT NULL, quote_status text NOT NULL,
      quoted_value_cents integer NOT NULL, pipeline_stage text NOT NULL
    );
    CREATE TABLE trade_crm_quotes (
      id text PRIMARY KEY NOT NULL, work_order_id text NOT NULL, firebase_uid text NOT NULL,
      crm_customer_id text NOT NULL, current_version_number integer NOT NULL, status text NOT NULL
    );
    CREATE TABLE trade_crm_quote_versions (
      id text PRIMARY KEY NOT NULL, quote_id text NOT NULL, firebase_uid text NOT NULL,
      version_number integer NOT NULL, status text NOT NULL
    );
    CREATE TABLE trade_crm_quote_acceptances (
      quote_id text NOT NULL, quote_version_id text NOT NULL, work_order_id text NOT NULL,
      firebase_uid text NOT NULL, crm_customer_id text NOT NULL, decision text NOT NULL
    );
    CREATE TABLE trade_team_members (
      id text PRIMARY KEY NOT NULL, owner_uid text NOT NULL, member_uid text NOT NULL,
      email text NOT NULL, display_name text NOT NULL, capabilities text NOT NULL,
      schedule_colour text NOT NULL, status text NOT NULL
    );
    CREATE TABLE trade_team_working_hours (
      id text PRIMARY KEY NOT NULL, owner_uid text NOT NULL, team_member_id text NOT NULL,
      weekday integer NOT NULL, start_minute integer NOT NULL, end_minute integer NOT NULL,
      is_available integer NOT NULL, created_at text NOT NULL, updated_at text NOT NULL
    );
    CREATE TABLE trade_team_unavailability (
      id text PRIMARY KEY NOT NULL, owner_uid text NOT NULL, team_member_id text NOT NULL,
      starts_at text NOT NULL, ends_at text NOT NULL, reason text NOT NULL,
      created_by_uid text NOT NULL, created_at text NOT NULL, updated_at text NOT NULL
    );
    CREATE TABLE trade_crm_appointments (
      id text PRIMARY KEY NOT NULL, work_order_id text NOT NULL, firebase_uid text NOT NULL,
      appointment_type text NOT NULL, title text NOT NULL, starts_at text NOT NULL,
      ends_at text NOT NULL, assignee_member_id text NOT NULL, assignee_label text NOT NULL,
      status text NOT NULL, notes text NOT NULL, revision integer NOT NULL,
      created_at text NOT NULL, updated_at text NOT NULL
    );
    CREATE TABLE trade_crm_customers (
      id text PRIMARY KEY NOT NULL, firebase_uid text NOT NULL, first_name text NOT NULL,
      last_name text NOT NULL, business_name text NOT NULL, email text NOT NULL,
      phone text NOT NULL, record_status text NOT NULL
    );
    CREATE TABLE trade_crm_service_sites (
      id text PRIMARY KEY NOT NULL, firebase_uid text NOT NULL, site_label text NOT NULL,
      address_line_1 text NOT NULL, address_line_2 text NOT NULL, suburb text NOT NULL,
      address_state text NOT NULL, postcode text NOT NULL
    );
    CREATE TABLE trade_work_order_tasks (
      id text PRIMARY KEY NOT NULL, firebase_uid text NOT NULL, status text NOT NULL,
      completed_at text NOT NULL, revision integer NOT NULL, updated_at text NOT NULL
    );
    CREATE TABLE trade_crm_write_guards (
      id text PRIMARY KEY NOT NULL, firebase_uid text NOT NULL, operation_id text NOT NULL,
      step_number integer NOT NULL, verified integer NOT NULL, created_at text NOT NULL,
      CONSTRAINT trade_crm_write_guard_verified_check CHECK (verified = 1)
    );
    CREATE TABLE customer_project_arrival_proposals (
      id text PRIMARY KEY NOT NULL, crm_appointment_id text NOT NULL,
      preparation_acknowledged_at text NOT NULL, updated_at text NOT NULL
    );
    CREATE TABLE trade_work_order_events (
      id text PRIMARY KEY NOT NULL, work_order_id text NOT NULL, firebase_uid text NOT NULL,
      event_type text NOT NULL, summary text NOT NULL, created_at text NOT NULL
    );
    CREATE TABLE trade_team_sync_changes (
      sequence integer PRIMARY KEY AUTOINCREMENT NOT NULL, owner_uid text NOT NULL,
      audience_member_id text NOT NULL, entity_type text NOT NULL, entity_id text NOT NULL,
      operation text NOT NULL, revision integer NOT NULL, changed_at text NOT NULL
    );
    CREATE TABLE trade_mobile_push_outbox (
      id text PRIMARY KEY NOT NULL, owner_uid text NOT NULL, audience_member_id text NOT NULL,
      event_key text NOT NULL UNIQUE, event_type text NOT NULL, entity_type text NOT NULL,
      entity_id text NOT NULL, payload text NOT NULL, status text NOT NULL, attempts integer NOT NULL,
      next_attempt_at text NOT NULL, created_at text NOT NULL, updated_at text NOT NULL
    );

    INSERT INTO trade_accounts VALUES ('owner-1', 'VIC');
    INSERT INTO trade_team_members VALUES
      ('member-a', 'owner-1', 'actor-a', 'a@example.test', 'Worker A', '["hot-water"]', '#111111', 'active'),
      ('member-b', 'owner-1', 'actor-b', 'b@example.test', 'Worker B', '["hot-water"]', '#222222', 'active');
    ALTER TABLE trade_team_members ADD COLUMN can_view_field_evidence integer NOT NULL DEFAULT 0;
    UPDATE trade_team_members SET can_view_field_evidence=1;
    INSERT INTO trade_crm_customers VALUES
      ('customer-a', 'owner-1', 'Alex', 'Alpha', '', 'alex@example.test', '0400000001', 'active'),
      ('customer-b', 'owner-1', 'Blair', 'Beta', '', 'blair@example.test', '0400000002', 'active');
    INSERT INTO trade_crm_service_sites VALUES
      ('site-a', 'owner-1', 'Home', '1 Alpha Street', '', 'Melbourne', 'VIC', '3000'),
      ('site-b', 'owner-1', 'Home', '2 Beta Street', '', 'Melbourne', 'VIC', '3000');
    INSERT INTO trade_work_orders VALUES
      ('job-a', 'owner-1', 'installer', 'direct', 'JOB-A', 'Job A', 'hot-water', 'Melbourne', 'standard',
        'scheduled', 'active', '2099-01-05', '2099-01-05', 'member-a', 'Worker A', 3, '2026-01-01', '2026-01-01'),
      ('job-b', 'owner-1', 'installer', 'direct', 'JOB-B', 'Job B', 'hot-water', 'Melbourne', 'standard',
        'scheduled', 'active', '2099-01-05', '2099-01-05', 'member-a', 'Worker A', 3, '2026-01-01', '2026-01-01');
    INSERT INTO trade_crm_job_details VALUES
      ('job-a', 'owner-1', 'customer-a', 'site-a', 'trade_owned', 'accepted', 10000, 'scheduled'),
      ('job-b', 'owner-1', 'customer-b', 'site-b', 'trade_owned', 'accepted', 20000, 'scheduled');
    INSERT INTO trade_crm_appointments VALUES
      ('appointment-a', 'job-a', 'owner-1', 'site_visit', 'Job A visit', '2099-01-05T10:00', '2099-01-05T11:00',
        'member-a', 'Worker A', 'scheduled', 'Bring ladder', 1, '2026-01-01', '2026-01-01'),
      ('appointment-b', 'job-b', 'owner-1', 'site_visit', 'Job B visit', '2099-01-05T11:00', '2099-01-05T12:00',
        'member-a', 'Worker A', 'scheduled', 'Call on arrival', 1, '2026-01-01', '2026-01-01');
  `);
  database.exec(read('../drizzle/0055_appointment_rescheduling.sql'));
  installCreditexTrainingFixture(database);
  const crewMigration = read('../drizzle/0231_trade_crews.sql');
  const memberColumns = new Set(database.prepare('PRAGMA table_info(trade_team_members)').all().map(row => row.name));
  for (const name of ['job_scope','schedule_scope']) if (!memberColumns.has(name)) database.exec(`ALTER TABLE trade_team_members ADD COLUMN ${name} TEXT DEFAULT 'own'`);
  for (const name of new Set(crewMigration.match(/\bcan_[a-z_]+/g))) if (!memberColumns.has(name)) database.exec(`ALTER TABLE trade_team_members ADD COLUMN ${name} INTEGER DEFAULT 0`);
  database.exec(crewMigration);
  return { database, d1: testD1(database) };
}

function ownerAccess() {
  return {
    ownerUid: "owner-1", actorUid: "owner-1", actorEmail: "owner@example.test",
    memberId: "member-a", businessName: "Installer", isOwner: true,
    canAssignJobs: true, canViewCustomers: true, canViewQuotes: true,
    canRescheduleJobs: true, canManageTeam: true, jobScope: "team", scheduleScope: "team",
  };
}

function scheduleRoute(d1, notifications = [], synced = [], access = ownerAccess(), effects = {}) {
  const adminJson = (body, status = 200) => Response.json(body, { status });
  const scheduleHelpers = loadTypescriptModule("../src/lib/trade-schedule.ts");
  const syncHelpers = loadTypescriptModule("../src/lib/trade-team-sync-server.ts");
  const scheduleServerHelpers = loadTypescriptModule("../src/lib/trade-schedule-server.ts", {
    "../../db": { getD1: () => d1 },
  });
  return loadTypescriptModule("../src/app/api/trade-schedule/route.ts", {
    "../../../../db": { getD1: () => d1 },
    "@/lib/admin-server": { mfaErrorResponse,
      adminJson,
      cleanAdminText: (value, maximum) => typeof value === "string" ? value.trim().slice(0, maximum) : "",
      sameOrigin: () => true,
    },
    "@/lib/trade-team-server": {
      canAssignJob: (access, fromMemberId, toMemberId) => canAssignWithinScope(access, fromMemberId, toMemberId),
      canViewSchedule: () => true,
      requireInstallerTeamAccess: async () => access,
    },
    "@/lib/trade-team-sync-server": syncHelpers,
    "@/lib/trade-schedule": { ...scheduleHelpers, ...(effects.localNow ? { australiaLocalDateTime: () => effects.localNow } : {}) },
    "@/lib/appointment-rescheduling": { parsePreferredWindows: () => [] },
    "@/lib/direct-appointment-invite-server": { sendDirectAppointmentCalendarInvite: async () => { if (effects.email) await effects.email(); return {status: "accepted"}; } },
    "@/lib/appointment-notification-server": {
      queueAppointmentNotifications: async (notification) => notifications.push(notification),
    },
    "@/lib/trade-calendar-sync-server": {
      syncCreatedAppointmentToConnectedCalendars: async (ownerUid, appointmentId, options) => {
        synced.push({ ownerUid, appointmentId, options });
        return { connected: 1, attempted: 1, created: 0, updated: 1, unchanged: 0, synced: 1, failed: 0 };
      },
    },
    "@/lib/trade-compliance-intent-replan-server": {
      isTradeComplianceIntentScheduleConflict: (error) => String(error?.message || error).includes("trade_crm_write_guard_verified_check"),
      plannedComplianceIntentReplanStatements: async () => [],
      previousTradeScheduleMutationGuardStatement: (database, input) => database.prepare(`INSERT INTO trade_crm_write_guards
        (id, firebase_uid, operation_id, step_number, verified, created_at)
        VALUES (?, ?, ?, 1, CASE WHEN changes() = 1 THEN 1 ELSE 0 END, ?)`)
        .bind(crypto.randomUUID(), input.ownerUid, `schedule-mutation:${crypto.randomUUID()}`, input.changedAt),
    },
    "@/lib/trade-rental-assignment-server": {
      isRentalInspectionAssignmentConflict: () => false,
      rentalInspectionAssignmentStatements: () => [],
    },
    "@/lib/trade-team-permission-policy.mjs": { canRescheduleWithinScope },
    "@/lib/trade-schedule-server": scheduleServerHelpers,
  });
}

function batchRequest(changes) {
  return new Request("https://example.test/api/trade-schedule", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action: "save_schedule_changes",
      rangeStart: "2099-01-05",
      rangeWeeks: 1,
      changes,
    }),
  });
}

function scheduleMutationRequest(body) {
  return new Request("https://example.test/api/trade-schedule", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      rangeStart: "2099-01-05",
      rangeWeeks: 1,
      ...body,
    }),
  });
}

const swappedChanges = [
  { appointmentId: "appointment-a", expectedRevision: 1, memberId: "member-a", startsAt: "2099-01-05T11:00", durationMinutes: 60 },
  { appointmentId: "appointment-b", expectedRevision: 1, memberId: "member-a", startsAt: "2099-01-05T10:00", durationMinutes: 60 },
];

for (const [jobCategory, memberCapability] of [
  ["rental-inspection", "minimum-rental-standards"],
  ["minimum-rental-standards", "rental-inspection"],
]) {
  test(`schedule reassigns ${jobCategory} to a worker enabled for ${memberCapability}`, async (t) => {
    const { database, d1 } = fixture(); t.after(() => database.close());
    database.prepare("UPDATE trade_work_orders SET service_category=? WHERE id='job-a'").run(jobCategory);
    database.prepare("UPDATE trade_team_members SET capabilities=? WHERE id='member-b'").run(JSON.stringify([memberCapability]));
    const response = await scheduleRoute(d1).PATCH(batchRequest([{ ...swappedChanges[0], memberId: "member-b" }]));
    assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
    assert.equal(database.prepare("SELECT assignee_member_id FROM trade_crm_appointments WHERE id='appointment-a'").get().assignee_member_id, "member-b");
    assert.equal(database.prepare("SELECT revision FROM trade_crm_appointments WHERE id='appointment-a'").get().revision, 2);
  });
}

test("schedule rental reassignment still rejects office-only workers and service revocation during save", async (t) => {
  for (const concurrent of [false, true]) {
    await t.test(concurrent ? "revoked during save" : "office-only", async () => {
      const { database, d1 } = fixture();
      try {
        database.prepare("UPDATE trade_work_orders SET service_category='minimum-rental-standards' WHERE id='job-a'").run();
        database.prepare("UPDATE trade_team_members SET capabilities=? WHERE id='member-b'").run(concurrent ? '["rental-inspection"]' : '[]');
        let reachedBatch = false;
        if (concurrent) d1.setBeforeBatch(() => {
          reachedBatch = true;
          database.prepare("UPDATE trade_team_members SET capabilities='[]' WHERE id='member-b'").run();
        });
        const appointments = database.prepare("SELECT * FROM trade_crm_appointments ORDER BY id").all();
        const jobs = database.prepare("SELECT * FROM trade_work_orders ORDER BY id").all();
        const notifications = []; const synced = [];
        const response = await scheduleRoute(d1, notifications, synced).PATCH(batchRequest([{ ...swappedChanges[0], memberId: "member-b" }]));
        assert.equal(response.status, 409, JSON.stringify(await response.clone().json()));
        assert.equal(reachedBatch, concurrent);
        assert.deepEqual(database.prepare("SELECT * FROM trade_crm_appointments ORDER BY id").all(), appointments);
        assert.deepEqual(database.prepare("SELECT * FROM trade_work_orders ORDER BY id").all(), jobs);
        assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_crm_appointment_revisions").get().count, 0);
        assert.deepEqual(notifications, []); assert.deepEqual(synced, []);
      } finally { database.close(); }
    });
  }
});

function crewFixture() {
  const value = fixture();
  value.database.exec(`
    INSERT INTO trade_team_members(id,owner_uid,member_uid,email,display_name,capabilities,schedule_colour,status)
      VALUES ('member-c','owner-1','actor-c','c@example.test','Worker C','["hot-water"]','#333333','active');
    INSERT INTO trade_crews VALUES ('crew-a','owner-1','Crew A','Company A','member-a',1,'now','now');
    INSERT INTO trade_crew_members VALUES ('owner-1','crew-a','member-a','now'),('owner-1','crew-a','member-b','now');
    UPDATE trade_crm_appointments SET assignee_member_id='member-b',assignee_label='Worker B' WHERE id='appointment-b';
    UPDATE trade_work_orders SET assignee_member_id='member-b',assignee_label='Worker B' WHERE id='job-b';
  `);
  return { ...value, access: { ...ownerAccess(), isOwner: false, actorUid: 'actor-a',
    canManageTeam: false, canViewCustomers: false, canViewQuotes: false, jobScope: 'own', scheduleScope: 'own',
    crewId: 'crew-a', crewLead: true, crewMemberIds: ['member-a','member-b'] } };
}

test('crew schedule reads include active crew work and capacity without other workers, unassigned jobs or protected details', async t => {
  const f = crewFixture(); t.after(() => f.database.close());
  f.database.exec(`
    INSERT INTO trade_crm_appointments SELECT 'outside-crew',work_order_id,firebase_uid,appointment_type,title,starts_at,ends_at,
      'member-c','Worker C',status,notes,revision,created_at,updated_at FROM trade_crm_appointments WHERE id='appointment-a';
    INSERT INTO trade_crm_appointments SELECT 'foreign-owner',work_order_id,'foreign',appointment_type,title,starts_at,ends_at,
      assignee_member_id,assignee_label,status,notes,revision,created_at,updated_at FROM trade_crm_appointments WHERE id='appointment-a';
    INSERT INTO trade_team_unavailability VALUES
      ('crew-leave','owner-1','member-b','2099-01-06T09:00','2099-01-06T10:00','Medical appointment','actor-b','now','now'),
      ('outside-leave','owner-1','member-c','2099-01-06T09:00','2099-01-06T10:00','Private reason','actor-c','now','now');
  `);
  const request = () => new Request('https://example.test/api/trade-schedule?weekStart=2099-01-05');
  const response = await scheduleRoute(f.d1, [], [], f.access).GET(request());
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.appointments.map(item => item.id).sort(), ['appointment-a','appointment-b']);
  assert.deepEqual(result.members.map(item => item.id).sort(), ['member-a','member-b']);
  assert.deepEqual(result.availabilityMembers.map(item => item.id), ['member-a']);
  assert.deepEqual(result.unavailability.map(item => [item.id,item.reason]), [['crew-leave','Unavailable']]);
  assert.deepEqual(result.unassignedJobs, []);
  const crewVisit = result.appointments.find(item => item.id === 'appointment-b');
  assert.equal(crewVisit.addressLine1, '2 Beta Street'); assert.equal(crewVisit.notes, 'Call on arrival');
  assert.equal(crewVisit.serviceSiteId, 'site-b'); assert.equal(crewVisit.addressPostcode, '3000');
  assert.equal(crewVisit.customerEmail, ''); assert.equal(crewVisit.quotedValueCents, 0);
  f.database.exec("UPDATE trade_crm_job_details SET customer_source='platform_private' WHERE work_order_id='job-b'");
  const protectedVisit = (await (await scheduleRoute(f.d1, [], [], f.access).GET(request())).json()).appointments.find(item => item.id === 'appointment-b');
  assert.equal(protectedVisit.addressLine1, ''); assert.equal(protectedVisit.notes, '');
  assert.equal(protectedVisit.serviceSiteId, ''); assert.equal(protectedVisit.addressPostcode, '');
  const worker = (await (await scheduleRoute(f.d1, [], [], { ...f.access, crewLead: false, crewMemberIds: ['member-a'] }).GET(request())).json());
  assert.deepEqual(worker.appointments.map(item => item.id), ['appointment-a']);
  const owner = await (await scheduleRoute(f.d1).GET(request())).json();
  assert.equal(owner.appointments.length, 3);
});

test("schedule previews expose site and postcode only for accessible waiting jobs", async t => {
  const { database, d1 } = fixture(); t.after(() => database.close());
  database.exec(`
    UPDATE trade_crm_appointments SET status='cancelled';
    UPDATE trade_crm_job_details SET customer_source='platform_private' WHERE work_order_id='job-b';
  `);
  const request = new Request("https://example.test/api/trade-schedule?weekStart=2099-01-05");
  const { unassignedJobs } = await (await scheduleRoute(d1).GET(request)).json();
  const job = unassignedJobs.find(item => item.id === "job-a");
  assert.equal(job.addressPostcode, "3000");
  assert.equal(job.serviceSiteId, "site-a");
  assert.deepEqual(unassignedJobs.map(item => item.id), ["job-a"]);

  const restricted = { ...ownerAccess(), isOwner: false, memberId: "member-b", jobScope: "own" };
  const result = await (await scheduleRoute(d1, [], [], restricted).GET(request)).json();
  assert.equal(result.unassignedJobs[0].addressPostcode, "");
  assert.equal(result.unassignedJobs[0].serviceSiteId, "");
});

test('crew dispatch permits own crew targets and rejects cross-crew sources, targets and ordinary crew workers', async t => {
  for (const mode of ['allowed','target','source','worker','unassigned']) {
    const f = crewFixture(); t.after(() => f.database.close());
    if (mode === 'source') f.database.exec("UPDATE trade_crm_appointments SET assignee_member_id='member-c' WHERE id='appointment-a'");
    if (mode === 'unassigned') f.database.exec("UPDATE trade_work_orders SET assignee_member_id='' WHERE id='job-a'");
    const access = mode === 'worker' ? { ...f.access, crewLead: false, crewMemberIds: ['member-a'] } : f.access;
    const notifications = []; const synced = [];
    const request = mode === 'unassigned' ? scheduleMutationRequest({ action: 'schedule_job', workOrderId: 'job-a',
      expectedRevision: f.database.prepare("SELECT revision FROM trade_work_orders WHERE id='job-a'").get().revision,
      memberId: 'member-b', startsAt: '2099-01-06T10:00', durationMinutes: 60 }) : batchRequest([
      { ...swappedChanges[0], memberId: mode === 'target' ? 'member-c' : 'member-b' },
    ]);
    const response = await scheduleRoute(f.d1, notifications, synced, access).PATCH(request);
    assert.equal(response.status, mode === 'allowed' ? 200 : 403, `${mode}: ${JSON.stringify(await response.clone().json())}`);
    assert.equal(f.database.prepare("SELECT revision FROM trade_crm_appointments WHERE id='appointment-a'").get().revision, mode === 'allowed' ? 2 : 1);
    if (mode !== 'allowed') { assert.equal(notifications.length, 0); assert.equal(synced.length, 0); }
  }
});

test('crew dispatch rolls back when actor authority or source and target membership changes before commit', async t => {
  for (const mutation of [
    "DELETE FROM trade_crew_members WHERE member_id='member-a'",
    "DELETE FROM trade_crew_members WHERE member_id='member-b'",
    "UPDATE trade_team_members SET status='suspended' WHERE id='member-a'",
    "UPDATE trade_team_members SET status='suspended' WHERE id='member-b'",
    "UPDATE trade_crews SET lead_member_id='member-b' WHERE id='crew-a'",
    "DELETE FROM trade_crews WHERE id='crew-a'",
  ]) {
    const f = crewFixture(); t.after(() => f.database.close());
    f.d1.setBeforeBatch(() => f.database.exec(mutation));
    const notifications = []; const synced = [];
    const response = await scheduleRoute(f.d1, notifications, synced, f.access).PATCH(batchRequest([{ ...swappedChanges[0], memberId: 'member-b' }]));
    assert.equal(response.status, 409, `${mutation}: ${JSON.stringify(await response.clone().json())}`);
    assert.equal(f.database.prepare("SELECT revision FROM trade_crm_appointments WHERE id='appointment-a'").get().revision, 1);
    assert.equal(f.database.prepare('SELECT count(*) count FROM trade_crm_appointment_revisions').get().count, 0);
    assert.equal(notifications.length, 0); assert.equal(synced.length, 0);
  }
});

function attachCertificateIntent(database, activityTemplateId = 'veu-1') {
  database.prepare(`INSERT INTO trade_work_order_compliance_intents
    (id, installer_uid, work_order_id, activity_template_id, status) VALUES ('certificate-intent','owner-1','job-a',?,'planned')`)
    .run(activityTemplateId);
}

test('certificate appointment moves accept the exact approved business and individual activity passes', async () => {
  const { database, d1 } = fixture();
  attachCertificateIntent(database);
  const response = await scheduleRoute(d1).PATCH(batchRequest(swappedChanges));
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  assert.equal(database.prepare("SELECT starts_at FROM trade_crm_appointments WHERE id='appointment-a'").get().starts_at, '2099-01-05T11:00');
});

async function assertCertificateStillBlocked(d1, assignedMemberId) {
  const result = await certificateTestDependency('trade-training-server').getCertificateActivityEligibility(d1, {
    ownerUid: 'owner-1', actorMemberId: 'member-a', assignedMemberId, activityTemplateIds: ['veu-1'], serviceState: 'VIC',
  });
  assert.equal(result.eligible, false, 'appointment changes must not grant certificate eligibility');
  assert.ok(result.reasons.length);
}

for (const qualification of ['pending', 'revoked', 'wrong_activity', 'revoked_during_save']) {
  test(`batch rescheduling permits ${qualification} training while certificate work stays blocked`, async t => {
    const { database, d1 } = fixture(); t.after(() => database.close());
    attachCertificateIntent(database);
    const revoke = () => database.exec("UPDATE trade_training_completions SET revoked_at='2026-09-18T01:00:00Z', revocation_note='Revoked by reviewer' WHERE member_id='member-a' AND module_id='veu-1'");
    if (qualification === 'pending') database.exec("DELETE FROM trade_training_completions WHERE owner_uid='owner-1'");
    else if (qualification === 'wrong_activity') database.exec("DELETE FROM trade_training_completions WHERE member_id='member-a' AND module_id<>'veu-6'");
    else if (qualification === 'revoked_during_save') d1.setBeforeBatch(revoke);
    else revoke();
    const notifications = []; const synced = [];
    const response = await scheduleRoute(d1, notifications, synced).PATCH(batchRequest(swappedChanges));
    assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
    assert.equal(database.prepare("SELECT starts_at FROM trade_crm_appointments WHERE id='appointment-a'").get().starts_at, swappedChanges[0].startsAt);
    assert.equal(database.prepare('SELECT COUNT(*) count FROM trade_crm_appointment_revisions').get().count, 4);
    assert.equal(notifications.length, 2);
    assert.equal(synced.length, 2);
    await assertCertificateStillBlocked(d1, 'member-a');
  });
}

test('reassignment can book an active worker without giving them the qualified dispatcher’s certificate access', async t => {
  const { database, d1 } = fixture(); t.after(() => database.close());
  attachCertificateIntent(database);
  database.exec("UPDATE trade_training_completions SET revoked_at='2026-09-18T01:00:00Z' WHERE member_id='member-b' AND module_id='veu-1'");
  const response = await scheduleRoute(d1).PATCH(batchRequest([{ ...swappedChanges[0], memberId: 'member-b' }]));
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  assert.equal(database.prepare("SELECT assignee_member_id FROM trade_crm_appointments WHERE id='appointment-a'").get().assignee_member_id, 'member-b');
  await assertCertificateStillBlocked(d1, 'member-b');
});

test('dispatch can accept a customer change request before onboarding or training without approving either', async t => {
  const { database, d1 } = fixture(); t.after(() => database.close());
  attachCertificateIntent(database);
  database.exec(`
    DELETE FROM creditex_business_onboarding WHERE owner_uid='owner-1';
    DELETE FROM trade_training_completions WHERE owner_uid='owner-1';
    INSERT INTO trade_crm_appointment_reschedule_requests
      (id, appointment_id, work_order_id, firebase_uid, crm_customer_id, customer_firebase_uid, actor_email,
       requested_appointment_revision, original_starts_at, requested_at, created_at, updated_at)
    VALUES ('change-a','appointment-a','job-a','owner-1','customer-a','customer-uid','alex@example.test',
      1,'2099-01-05T10:00','2099-01-04','2099-01-04','2099-01-04');
    INSERT INTO trade_work_order_tasks VALUES ('change-a:review-task','owner-1','pending','',1,'2099-01-04');
  `);
  const notifications = []; const synced = [];
  const response = await scheduleRoute(d1, notifications, synced).PATCH(scheduleMutationRequest({
    action: 'review_reschedule_request', requestId: 'change-a', decision: 'accepted',
    memberId: 'member-b', expectedRequestRevision: 1, expectedAppointmentRevision: 1,
    startsAt: '2099-01-05T14:00', durationMinutes: 60,
  }));
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  assert.equal(database.prepare("SELECT status FROM trade_crm_appointment_reschedule_requests WHERE id='change-a'").get().status, 'accepted');
  assert.equal(database.prepare("SELECT starts_at FROM trade_crm_appointments WHERE id='appointment-a'").get().starts_at, '2099-01-05T14:00');
  assert.equal(database.prepare("SELECT status FROM trade_work_order_tasks WHERE id='change-a:review-task'").get().status, 'completed');
  assert.equal(notifications.length, 1);
  assert.equal(synced.length, 1);
  await assertCertificateStillBlocked(d1, 'member-b');
});

for (const action of ['schedule_job', 'schedule_appointment']) {
  const change = {
    action, workOrderId: 'job-a', appointmentId: 'appointment-a', expectedRevision: action === 'schedule_job' ? 3 : 1,
    memberId: 'member-b', startsAt: '2099-01-05T13:00', durationMinutes: 60,
  };
  test(`${action} saves an appointment during onboarding without granting program approval`, async t => {
    const { database, d1 } = fixture(); t.after(() => database.close());
    attachCertificateIntent(database);
    database.exec("DELETE FROM creditex_business_onboarding WHERE owner_uid='owner-1'");
    const response = await scheduleRoute(d1).PATCH(scheduleMutationRequest(change));
    assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
    assert.equal(database.prepare("SELECT assignee_member_id FROM trade_crm_appointments WHERE work_order_id='job-a' AND starts_at=?").get(change.startsAt).assignee_member_id, 'member-b');
    assert.equal(database.prepare("SELECT COUNT(*) n FROM creditex_business_onboarding WHERE owner_uid='owner-1'").get().n, 0);
    await assertCertificateStillBlocked(d1, 'member-b');
  });
  for (const member of ['member-a', 'member-b']) {
    test(`${action} still rolls back if ${member} is suspended during a booking`, async t => {
      const { database, d1 } = fixture(); t.after(() => database.close());
      attachCertificateIntent(database);
      const appointments = database.prepare('SELECT * FROM trade_crm_appointments ORDER BY id').all();
      const jobs = database.prepare('SELECT * FROM trade_work_orders ORDER BY id').all();
      d1.setBeforeBatch(() => database.prepare("UPDATE trade_team_members SET status='suspended' WHERE id=?").run(member));
      const notifications = []; const synced = [];
      const response = await scheduleRoute(d1, notifications, synced).PATCH(scheduleMutationRequest(change));
      assert.equal(response.status, 409, JSON.stringify(await response.clone().json()));
      assert.deepEqual(database.prepare('SELECT * FROM trade_crm_appointments ORDER BY id').all(), appointments);
      assert.deepEqual(database.prepare('SELECT * FROM trade_work_orders ORDER BY id').all(), jobs);
      assert.equal(database.prepare('SELECT COUNT(*) count FROM trade_crm_appointment_revisions').get().count, 0);
      assert.equal(database.prepare('SELECT COUNT(*) count FROM trade_work_order_events').get().count, 0);
      assert.equal(database.prepare('SELECT COUNT(*) count FROM trade_team_sync_changes').get().count, 0);
      assert.deepEqual(notifications, []); assert.deepEqual(synced, []);
    });
  }
}

test("save_schedule_changes atomically swaps two appointments and records every revision", async () => {
  const { database, d1 } = fixture();
  const notifications = [];
  const synced = [];
  const response = await scheduleRoute(d1, notifications, synced).PATCH(batchRequest(swappedChanges));

  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.ok, true);
  assert.deepEqual(payload.calendarSync, { connected: 1, attempted: 2, created: 0, updated: 2, unchanged: 0, synced: 2, failed: 0 });
  assert.deepEqual(database.prepare("SELECT id, starts_at, revision FROM trade_crm_appointments ORDER BY id").all().map((row) => ({ ...row })), [
    { id: "appointment-a", starts_at: "2099-01-05T11:00", revision: 2 },
    { id: "appointment-b", starts_at: "2099-01-05T10:00", revision: 2 },
  ]);
  assert.deepEqual(database.prepare("SELECT id, revision FROM trade_work_orders ORDER BY id").all().map((row) => ({ ...row })), [
    { id: "job-a", revision: 4 },
    { id: "job-b", revision: 4 },
  ]);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_crm_appointment_revisions").get().count, 4);
  assert.equal(notifications.length, 2);
  assert.deepEqual(synced.map((item) => item.appointmentId).sort(), ["appointment-a", "appointment-b"]);
  assert.ok(synced.every((item) => item.options?.force === true));
});

function sharedJobFixture() {
  const value = fixture();
  value.database.prepare("UPDATE trade_crm_appointments SET work_order_id='job-a', assignee_member_id='member-b',assignee_label='Worker B' WHERE id='appointment-b'").run();
  return value;
}

test("a batch moves two workers on the same job with one job revision and separate visit revisions", async () => {
  const { database, d1 } = sharedJobFixture();
  const response = await scheduleRoute(d1).PATCH(batchRequest([
    { ...swappedChanges[0], startsAt: "2099-01-06T10:00" },
    { ...swappedChanges[1], memberId: "member-b", startsAt: "2099-01-06T10:00" },
  ]));
  assert.equal(response.status, 200);
  assert.deepEqual({ ...database.prepare("SELECT assignee_member_id,revision,scheduled_start FROM trade_work_orders WHERE id='job-a'").get() },
    { assignee_member_id: "member-a", revision: 4, scheduled_start: "2099-01-06" });
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_crm_appointments WHERE work_order_id='job-a' AND revision=2 AND starts_at='2099-01-06T10:00'").get().count, 2);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_crm_appointment_revisions").get().count, 4);
});

for (const action of ["schedule_appointment", "save_schedule_changes"]) {
  test(`${action} moves a secondary worker independently without replacing the lead or lead time`, async () => {
    const { database, d1 } = sharedJobFixture();
    const change = { ...swappedChanges[1], memberId: "member-b", startsAt: "2099-01-07T14:00" };
    const request = action === "save_schedule_changes" ? batchRequest([change]) : scheduleMutationRequest({ action, ...change });
    const response = await scheduleRoute(d1).PATCH(request);
    assert.equal(response.status, 200);
    assert.deepEqual({ ...database.prepare("SELECT assignee_member_id,assignee_label,scheduled_start,revision FROM trade_work_orders WHERE id='job-a'").get() },
      { assignee_member_id: "member-a", assignee_label: "Worker A", scheduled_start: "2099-01-05", revision: 4 });
    assert.equal(database.prepare("SELECT starts_at FROM trade_crm_appointments WHERE id='appointment-a'").get().starts_at, "2099-01-05T10:00");
    assert.equal(database.prepare("SELECT starts_at FROM trade_crm_appointments WHERE id='appointment-b'").get().starts_at, "2099-01-07T14:00");
  });
}

for (const race of ["visit", "unavailability"]) {
  test(`the entire shared-job move rolls back when ${race} changes during save`, async () => {
    const { database, d1 } = sharedJobFixture();
    d1.setBeforeBatch(() => {
      if (race === "visit") database.prepare("UPDATE trade_crm_appointments SET revision=9 WHERE id='appointment-b'").run();
      else database.prepare("INSERT INTO trade_team_unavailability VALUES ('leave','owner-1','member-b','2099-01-06T09:00','2099-01-06T17:00','Leave','owner-1','2026-01-01','2026-01-01')").run();
    });
    const response = await scheduleRoute(d1).PATCH(batchRequest([
      { ...swappedChanges[0], startsAt: "2099-01-06T10:00" },
      { ...swappedChanges[1], memberId: "member-b", startsAt: "2099-01-06T10:00" },
    ]));
    assert.equal(response.status, 409);
    assert.equal(database.prepare("SELECT revision FROM trade_work_orders WHERE id='job-a'").get().revision, 3);
    assert.equal(database.prepare("SELECT starts_at FROM trade_crm_appointments WHERE id='appointment-a'").get().starts_at, "2099-01-05T10:00");
    assert.equal(database.prepare("SELECT starts_at FROM trade_crm_appointments WHERE id='appointment-b'").get().starts_at, "2099-01-05T11:00");
    assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_crm_appointment_revisions").get().count, 0);
  });
}

test("save_schedule_changes rolls back every requested move when one appointment changes concurrently", async () => {
  const { database, d1 } = fixture();
  d1.setBeforeBatch(() => {
    database.prepare("UPDATE trade_crm_appointments SET revision = 9, updated_at = 'concurrent' WHERE id = 'appointment-b'").run();
  });
  const response = await scheduleRoute(d1).PATCH(batchRequest(swappedChanges));

  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /changed|refresh/i);
  assert.deepEqual(database.prepare("SELECT id, starts_at, revision FROM trade_crm_appointments ORDER BY id").all().map((row) => ({ ...row })), [
    { id: "appointment-a", starts_at: "2099-01-05T10:00", revision: 1 },
    { id: "appointment-b", starts_at: "2099-01-05T11:00", revision: 9 },
  ]);
  assert.deepEqual(database.prepare("SELECT id, revision FROM trade_work_orders ORDER BY id").all().map((row) => ({ ...row })), [
    { id: "job-a", revision: 3 },
    { id: "job-b", revision: 3 },
  ]);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_crm_appointment_revisions").get().count, 0);
});

test("save_schedule_changes permits final overlaps for the same or different workers", async () => {
  const first = fixture();
  const sameWorker = await scheduleRoute(first.d1).PATCH(batchRequest([
    { ...swappedChanges[0], startsAt: "2099-01-05T10:30" },
    { ...swappedChanges[1], startsAt: "2099-01-05T10:30" },
  ]));
  assert.equal(sameWorker.status, 200);
  assert.equal(first.database.prepare("SELECT COUNT(DISTINCT starts_at) count FROM trade_crm_appointments").get().count, 1);

  const second = fixture();
  const differentWorkers = await scheduleRoute(second.d1).PATCH(batchRequest([
    { ...swappedChanges[0], startsAt: "2099-01-05T10:30", memberId: "member-a" },
    { ...swappedChanges[1], startsAt: "2099-01-05T10:30", memberId: "member-b" },
  ]));
  assert.equal(differentWorkers.status, 200);
  assert.equal(second.database.prepare("SELECT COUNT(DISTINCT starts_at) count FROM trade_crm_appointments").get().count, 1);
});

test("save_schedule_changes enforces a five-item request bound and unique appointment IDs", async () => {
  const tooMany = await scheduleRoute(fixture().d1).PATCH(batchRequest(Array.from({ length: 6 }, (_, index) => ({
    appointmentId: `appointment-${index}`,
    expectedRevision: 1,
    memberId: "member-a",
    startsAt: "2099-01-05T10:00",
    durationMinutes: 60,
  }))));
  assert.equal(tooMany.status, 400);

  const duplicate = await scheduleRoute(fixture().d1).PATCH(batchRequest([swappedChanges[0], swappedChanges[0]]));
  assert.equal(duplicate.status, 400);
});

test("legacy appointment and job scheduling reject terminal jobs before writing", async () => {
  const appointmentFixture = fixture();
  appointmentFixture.database.prepare("UPDATE trade_work_orders SET stage = 'completed' WHERE id = 'job-a'").run();
  const appointmentResponse = await scheduleRoute(appointmentFixture.d1).PATCH(scheduleMutationRequest({
    action: "schedule_appointment",
    appointmentId: "appointment-a",
    expectedRevision: 1,
    memberId: "member-a",
    startsAt: "2099-01-05T13:00",
    durationMinutes: 60,
  }));
  assert.equal(appointmentResponse.status, 409);
  assert.match((await appointmentResponse.json()).error, /completed or cancelled jobs/i);
  assert.equal(appointmentFixture.database.prepare("SELECT starts_at FROM trade_crm_appointments WHERE id = 'appointment-a'").get().starts_at, "2099-01-05T10:00");

  const jobFixture = fixture();
  jobFixture.database.prepare("UPDATE trade_work_orders SET stage = 'cancelled' WHERE id = 'job-a'").run();
  const jobResponse = await scheduleRoute(jobFixture.d1).PATCH(scheduleMutationRequest({
    action: "schedule_job",
    workOrderId: "job-a",
    expectedRevision: 3,
    memberId: "member-a",
    startsAt: "2099-01-05T13:00",
    durationMinutes: 60,
  }));
  assert.equal(jobResponse.status, 409);
  assert.match((await jobResponse.json()).error, /completed or cancelled jobs/i);
});

test("legacy schedule_appointment rolls back when its job becomes terminal after the pre-check", async () => {
  const { database, d1 } = fixture();
  d1.setBeforeBatch(() => {
    database.prepare("UPDATE trade_work_orders SET stage = 'completed', updated_at = 'concurrent' WHERE id = 'job-a'").run();
  });
  const response = await scheduleRoute(d1).PATCH(scheduleMutationRequest({
    action: "schedule_appointment",
    appointmentId: "appointment-a",
    expectedRevision: 1,
    memberId: "member-a",
    startsAt: "2099-01-05T13:00",
    durationMinutes: 60,
  }));

  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /changed|refresh/i);
  assert.deepEqual({ ...database.prepare("SELECT starts_at, revision FROM trade_crm_appointments WHERE id = 'appointment-a'").get() }, {
    starts_at: "2099-01-05T10:00",
    revision: 1,
  });
  assert.deepEqual({ ...database.prepare("SELECT stage, revision FROM trade_work_orders WHERE id = 'job-a'").get() }, {
    stage: "completed",
    revision: 3,
  });
});

test("an attached rental assessment prevents a second active appointment on a different primary service", async () => {
  const { database, d1 } = fixture();
  database.prepare("INSERT INTO trade_rental_inspections VALUES ('rental-a', 'job-a', 'owner-a')").run();
  const owner = database.prepare("SELECT firebase_uid FROM trade_work_orders WHERE id = 'job-a'").get().firebase_uid;
  database.prepare("UPDATE trade_rental_inspections SET firebase_uid = ?").run(owner);
  const response = await scheduleRoute(d1).PATCH(scheduleMutationRequest({ action: 'schedule_job', workOrderId: 'job-a',
    expectedRevision: 3, memberId: 'member-a', startsAt: '2099-01-05T13:00', durationMinutes: 60 }));
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /appointment/i);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_crm_appointments WHERE work_order_id = 'job-a'").get().count, 1);
});

test("schedule payload only projects operational and contact details to authorised viewers", async () => {
  const ownerFixture = fixture();
  const ownerResponse = await scheduleRoute(ownerFixture.d1).GET(
    new Request("https://example.test/api/trade-schedule?rangeStart=2099-01-05&rangeWeeks=1"),
  );
  const ownerAppointment = (await ownerResponse.json()).appointments.find((item) => item.id === "appointment-a");
  assert.equal(ownerAppointment.addressLine1, "1 Alpha Street");
  assert.equal(ownerAppointment.notes, "Bring ladder");
  assert.equal(ownerAppointment.customerEmail, "alex@example.test");
  assert.equal(ownerAppointment.customerPhone, "0400000001");

  const restrictedFixture = fixture();
  const restrictedAccess = {
    ...ownerAccess(),
    actorUid: "actor-b",
    memberId: "member-b",
    isOwner: false,
    canViewCustomers: false,
    canManageTeam: false,
    jobScope: "own",
    scheduleScope: "team",
  };
  const restrictedResponse = await scheduleRoute(restrictedFixture.d1, [], [], restrictedAccess).GET(
    new Request("https://example.test/api/trade-schedule?rangeStart=2099-01-05&rangeWeeks=1"),
  );
  const restrictedAppointment = (await restrictedResponse.json()).appointments.find((item) => item.id === "appointment-a");
  assert.equal(restrictedAppointment.addressLine1, "");
  assert.equal(restrictedAppointment.notes, "");
  assert.equal(restrictedAppointment.customerEmail, "");
  assert.equal(restrictedAppointment.customerPhone, "");

  const assignedFixture = fixture();
  const assignedAccess = {
    ...ownerAccess(),
    actorUid: "actor-a",
    memberId: "member-a",
    isOwner: false,
    canViewCustomers: false,
    canManageTeam: false,
    jobScope: "own",
    scheduleScope: "own",
  };
  const assignedResponse = await scheduleRoute(assignedFixture.d1, [], [], assignedAccess).GET(
    new Request("https://example.test/api/trade-schedule?rangeStart=2099-01-05&rangeWeeks=1"),
  );
  const assignedAppointment = (await assignedResponse.json()).appointments.find((item) => item.id === "appointment-a");
  assert.equal(assignedAppointment.addressLine1, "1 Alpha Street");
  assert.equal(assignedAppointment.notes, "Bring ladder");
  assert.equal(assignedAppointment.customerEmail, "");
  assert.equal(assignedAppointment.customerPhone, "");
});

test("schedule payload never projects protected AEA customer details", async () => {
  const { database, d1 } = fixture();
  database.prepare("UPDATE trade_work_orders SET source_type = 'opportunity' WHERE id = 'job-a'").run();
  database.prepare("UPDATE trade_crm_job_details SET customer_source = 'platform_private' WHERE work_order_id = 'job-a'").run();

  const response = await scheduleRoute(d1).GET(
    new Request("https://example.test/api/trade-schedule?rangeStart=2099-01-05&rangeWeeks=1"),
  );
  const appointment = (await response.json()).appointments.find((item) => item.id === "appointment-a");
  assert.equal(appointment.protectedJob, true);
  assert.equal(appointment.addressLine1, "");
  assert.equal(appointment.notes, "");
  assert.equal(appointment.customerEmail, "");
  assert.equal(appointment.customerPhone, "");
});

test('reschedule starts calendar sync while the customer email is still pending', async () => {
  const { d1 } = fixture();
  const notifications = [];
  const synced = [];
  let releaseEmail;
  let markEmailStarted;
  const emailPending = new Promise(resolve => { releaseEmail = resolve; });
  const emailStarted = new Promise(resolve => { markEmailStarted = resolve; });
  const route = scheduleRoute(d1, notifications, synced, ownerAccess(), {
    email: async () => { markEmailStarted(); await emailPending; },
  });
  const pending = route.PATCH(batchRequest(swappedChanges));
  await emailStarted;
  try {
    assert.equal(notifications.length, 2, 'both durable notifications must be queued first');
    assert.ok(synced.length > 0, 'calendar sync must not wait for the email provider');
  } finally {
    releaseEmail();
  }
  const result = await (await pending).json();
  assert.equal(result.customerEmails.length, 2);
  assert.equal(result.customerEmails[0].status, 'accepted');
  assert.equal(result.calendarSync.synced, 2);
});


test('mobile rescheduling preserves every selected weekday and uses its containing Monday for the schedule response', async () => {
  const cases = [
    ['2026-09-10', '2026-09-07'], // Thursday: yesterday to today from the reported failure.
    ['2026-09-11', '2026-09-07'],
    ['2026-09-12', '2026-09-07'],
    ['2026-09-13', '2026-09-07'],
    ['2026-09-14', '2026-09-14'], // Monday crosses into the next calendar week.
    ['2026-09-15', '2026-09-14'],
    ['2026-09-16', '2026-09-14'],
    ['2026-10-01', '2026-09-28'], // Month rollover.
    ['2027-01-01', '2026-12-28'], // Year rollover.
  ];
  for (const [day, monday] of cases) {
    const { database, d1 } = fixture();
    try {
      database.exec(`ALTER TABLE trade_work_orders ADD COLUMN source_reference TEXT NOT NULL DEFAULT '';
        ALTER TABLE trade_crm_customers ADD COLUMN updated_at TEXT NOT NULL DEFAULT 'before';
        UPDATE trade_crm_appointments SET starts_at='2026-09-09T09:00',ends_at='2026-09-09T10:00' WHERE id='appointment-a';
        UPDATE trade_work_orders SET scheduled_start='2026-09-09',scheduled_end='2026-09-09' WHERE id='job-a';`);
      const access=ownerAccess(); const notifications=[]; const synced=[]; const forwarded=[];
      const scheduler=scheduleRoute(d1,notifications,synced,access,{localNow:'2026-09-10T09:00'});
      const teams=loadTypescriptModule('../src/lib/trade-team-server.ts',{'../../db':{getD1:()=>d1}});
      const route=loadTypescriptModule('../src/app/api/field/appointment-actions/route.ts', {
        '../../../../../db':{getD1:()=>d1},
        '@/lib/admin-server':{ mfaErrorResponse,sameOrigin:()=>true,cleanAdminText:(value,max)=>String(value||'').trim().slice(0,max),adminJson:(body,status=200)=>Response.json(body,{status})},
        '@/lib/trade-team-server':{requireInstallerTeamAccess:async()=>access,assignedJob:teams.assignedJob,canAssignJob:canAssignWithinScope},
        '@/lib/trade-team-permission-policy.mjs':{canRescheduleWithinScope},
        '@/lib/trade-schedule':loadTypescriptModule('../src/lib/trade-schedule.ts'),
        '@/lib/trade-rental-credentials':loadTypescriptModule('../src/lib/trade-rental-credentials.ts'),
        '../../trade-schedule/route':{PATCH:async(request)=>{forwarded.push(await request.clone().json());return scheduler.PATCH(request);}},
      });
      const response=await route.PATCH(new Request('https://example.test/api/field/appointment-actions',{
        method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({workOrderId:'job-a',action:'reschedule',
          expectedRevision:3,appointmentId:'appointment-a',expectedAppointmentRevision:1,startsAt:`${day}T11:00`,durationMinutes:60,memberId:'member-b'})}));
      const result=await response.json();
      assert.equal(response.status,200,`${day}: ${JSON.stringify(result)}`);
      assert.equal(forwarded[0].weekStart,monday);
      assert.equal(forwarded[0].startsAt,`${day}T11:00`);
      assert.equal(result.jobPatch.appointmentStartsAt,`${day}T11:00`);
      assert.equal(result.jobPatch.appointmentEndsAt,`${day}T12:00`);
      assert.equal(result.jobPatch.assigneeMemberId,'member-b');
      assert.equal(result.jobPatch.revision,4);
      const saved=database.prepare("SELECT starts_at,ends_at,assignee_member_id FROM trade_crm_appointments WHERE id='appointment-a'").get();
      assert.deepEqual({...saved},{starts_at:`${day}T11:00`,ends_at:`${day}T12:00`,assignee_member_id:'member-b'});
      assert.equal(notifications.length,1);assert.equal(synced.length,1);
      assert.equal(result.email.status,'accepted');assert.equal(result.calendarSync.synced,1);
    } finally { database.close(); }
  }
});
