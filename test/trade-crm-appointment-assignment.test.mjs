import * as crewHelpers from "../src/lib/trade-crews.ts";
import * as energyServices from "../src/lib/energy-service-catalogue.mjs";
import { installEmptyTradeCrews } from "./helpers/trade-crews-fixture.mjs";
import { GnafDirectoryUnavailableError } from "../src/lib/gnaf-directory.ts";
import * as jobCollaboration from "../src/lib/trade-job-collaboration.ts";
import * as tradeFormLibrary from "../src/lib/trade-form-library.mjs";
import * as formActors from "../src/lib/trade-message-media-access.ts";
import { appointmentEndsAt } from "../src/lib/trade-schedule.ts";
import { mfaErrorResponse } from "./helpers/admin-response-fixture.mjs";
import { jobSalesOutcomeFixture } from "./helpers/trade-job-sales-outcome-fixture.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";
import { canAssignWithinScope } from "../src/lib/trade-team-permission-policy.mjs";
import * as tradeJobLifecycle from "../src/lib/trade-job-lifecycle.ts";
import * as tradeDataforceSource from "../src/lib/trade-dataforce-source.ts";
import * as tradeMapDataset from "../src/lib/trade-map-dataset-server.ts";
import * as tradeMapLocationCache from "../src/lib/trade-map-location-cache.ts";
import { ReportInputError } from "../src/lib/trade-business-reports.ts";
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
    if (/^\s*SELECT\b/i.test(this.sql)) return { success: true, results: this.database.prepare(this.sql).all(...this.values) };
    const result = this.database.prepare(this.sql).run(...this.values);
    return { success: true, meta: { changes: Number(result.changes) } };
  }

  async run() {
    return this.runSync();
  }
}

function testD1(database) {
  let beforeBatch = null;
  let batchCalls = 0;
  return {
    get batchCalls() {
      return batchCalls;
    },
    prepare(sql) {
      return new TestD1Statement(database, sql);
    },
    setBeforeBatch(callback) {
      beforeBatch = callback;
    },
    async batch(statements) {
      batchCalls += 1;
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

function loadTypescriptModule(path, mocks) {
  const output = ts.transpileModule(read(path), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: path,
  }).outputText;
  const moduleRecord = { exports: {} };
  const require = (specifier) => specifier === "@/lib/trade-form-job-progress" ? { reconcileTradeFormJobProgress: async () => ({ changed: false, stage: "in_progress", blockers: [] }) } : specifier === "@/lib/trade-crews" ? crewHelpers : Object.hasOwn(mocks, specifier) ? mocks[specifier] : (specifier.includes("trade-job-collaboration") ? jobCollaboration : certificateTestDependency(specifier)) || {};
  new Function("require", "module", "exports", output)(require, moduleRecord, moduleRecord.exports);
  return moduleRecord.exports;
}

function fixture() {
  const database = new DatabaseSync(":memory:");
  installEmptyTradeCrews(database);
  database.exec(`
    CREATE TABLE trade_accounts (
      firebase_uid text PRIMARY KEY NOT NULL,
      address_state text NOT NULL
    );
    CREATE TABLE trade_work_orders (
      id text PRIMARY KEY NOT NULL,
      firebase_uid text NOT NULL,
      partner_type text NOT NULL,
      source_type text NOT NULL,
      work_number text NOT NULL,
      title text NOT NULL,
      service_category text NOT NULL,
      record_status text NOT NULL,
      revision integer NOT NULL,
      stage text NOT NULL,
      site_area text NOT NULL,
      priority text NOT NULL,
      scheduled_start text NOT NULL,
      scheduled_end text NOT NULL,
      assignee_member_id text NOT NULL,
      assignee_label text NOT NULL,
      created_at text NOT NULL,
      updated_at text NOT NULL
    );
    CREATE TABLE trade_crm_job_details (
      work_order_id text PRIMARY KEY NOT NULL,
      firebase_uid text NOT NULL,
      crm_customer_id text NOT NULL,
      service_site_id text NOT NULL,
      customer_source text NOT NULL,
      pipeline_stage text NOT NULL,
      building_type text NOT NULL,
      description text NOT NULL,
      customer_reference text NOT NULL,
      next_action text NOT NULL,
      tags text NOT NULL,
      estimated_value_cents integer NOT NULL,
      quoted_value_cents integer NOT NULL,
      invoiced_value_cents integer NOT NULL,
      paid_value_cents integer NOT NULL,
      quote_status text NOT NULL,
      invoice_status text NOT NULL,
      payment_due_at text NOT NULL
      , updated_at text NOT NULL DEFAULT ''
      , accepted_disclosure_snapshot text NOT NULL DEFAULT '{}'
      , accepted_disclosure_sha256 text NOT NULL DEFAULT ''
      , accepted_disclosure_at text NOT NULL DEFAULT ''
    );
    CREATE TABLE trade_crm_quotes (
      id text PRIMARY KEY NOT NULL,
      work_order_id text NOT NULL,
      firebase_uid text NOT NULL,
      crm_customer_id text NOT NULL,
      current_version_number integer NOT NULL,
      status text NOT NULL
    );
    CREATE TABLE trade_crm_quote_versions (
      id text PRIMARY KEY NOT NULL,
      quote_id text NOT NULL,
      firebase_uid text NOT NULL,
      version_number integer NOT NULL,
      status text NOT NULL
    );
    CREATE TABLE trade_crm_quote_acceptances (
      quote_id text NOT NULL,
      quote_version_id text NOT NULL,
      work_order_id text NOT NULL,
      firebase_uid text NOT NULL,
      crm_customer_id text NOT NULL,
      decision text NOT NULL
    );
    CREATE TABLE trade_crm_customers (
      id text PRIMARY KEY NOT NULL,
      firebase_uid text NOT NULL,
      customer_number text NOT NULL,
      customer_type text DEFAULT 'residential' NOT NULL,
      business_name text NOT NULL,
      first_name text NOT NULL,
      last_name text NOT NULL,
      email text DEFAULT '' NOT NULL,
      phone text DEFAULT '' NOT NULL,
      record_status text NOT NULL,
      created_at text NOT NULL,
      updated_at text NOT NULL
    );
    CREATE TABLE trade_team_members (
      id text PRIMARY KEY NOT NULL,
      owner_uid text NOT NULL,
      member_uid text NOT NULL,
      display_name text NOT NULL,
      capabilities text NOT NULL,
      status text NOT NULL
    );
    CREATE TABLE trade_team_member_credentials (
      id text PRIMARY KEY NOT NULL,
      owner_uid text NOT NULL,
      team_member_id text NOT NULL,
      file_id text NOT NULL,
      rental_gate text NOT NULL,
      status text NOT NULL,
      credential_number text NOT NULL,
      jurisdiction text NOT NULL,
      credential_type text NOT NULL,
      expires_at text NOT NULL
    );
    CREATE TABLE trade_team_member_files (
      id text PRIMARY KEY NOT NULL,
      owner_uid text NOT NULL,
      team_member_id text NOT NULL,
      status text NOT NULL,
      expires_at text NOT NULL
    );
    CREATE TABLE trade_crm_appointments (
      id text PRIMARY KEY NOT NULL,
      work_order_id text NOT NULL,
      firebase_uid text NOT NULL,
      appointment_type text NOT NULL,
      title text NOT NULL,
      starts_at text NOT NULL,
      ends_at text NOT NULL,
      assignee_member_id text NOT NULL,
      assignee_label text NOT NULL,
      status text NOT NULL,
      notes text NOT NULL,
      created_at text NOT NULL,
      updated_at text NOT NULL
    );
    CREATE TABLE trade_team_unavailability (
      id text PRIMARY KEY NOT NULL,
      owner_uid text NOT NULL,
      team_member_id text NOT NULL,
      starts_at text NOT NULL,
      ends_at text NOT NULL
    );
    CREATE TABLE trade_crm_write_guards (
      id text PRIMARY KEY NOT NULL,
      firebase_uid text NOT NULL,
      operation_id text NOT NULL,
      step_number integer NOT NULL,
      verified integer NOT NULL,
      created_at text NOT NULL,
      CONSTRAINT trade_crm_write_guard_verified_check CHECK (verified = 1)
    );
    CREATE TABLE trade_work_order_tasks (
      id text PRIMARY KEY NOT NULL,
      work_order_id text NOT NULL,
      firebase_uid text NOT NULL,
      title text NOT NULL,
      due_at text NOT NULL,
      status text NOT NULL,
      completed_at text NOT NULL,
      created_at text NOT NULL
    );
    CREATE TABLE trade_crm_job_notes (
      id text PRIMARY KEY NOT NULL,
      work_order_id text NOT NULL,
      firebase_uid text NOT NULL,
      note_type text NOT NULL,
      body text NOT NULL,
      issue_status text NOT NULL,
      created_at text NOT NULL,
      updated_at text NOT NULL
    );
    CREATE TABLE trade_crm_service_sites (
      id text PRIMARY KEY NOT NULL,
      customer_id text NOT NULL,
      firebase_uid text NOT NULL,
      record_status text NOT NULL,
      is_primary integer NOT NULL,
      site_label text NOT NULL
    );
    CREATE TABLE trade_crm_customer_contacts (
      id text PRIMARY KEY NOT NULL,
      customer_id text NOT NULL,
      firebase_uid text NOT NULL,
      record_status text NOT NULL,
      first_name text NOT NULL,
      last_name text NOT NULL,
      email text NOT NULL,
      phone text NOT NULL
    );
    CREATE TABLE trade_crm_site_contacts (
      id text PRIMARY KEY NOT NULL,
      service_site_id text NOT NULL,
      customer_contact_id text NOT NULL,
      firebase_uid text NOT NULL,
      record_status text NOT NULL
    );
    CREATE TABLE trade_handover_packs (
      id text PRIMARY KEY NOT NULL,
      work_order_id text NOT NULL,
      firebase_uid text NOT NULL,
      status text NOT NULL,
      updated_at text NOT NULL
    );
    CREATE TABLE compliance_cases (
      id text PRIMARY KEY NOT NULL,
      work_order_id text NOT NULL,
      installer_uid text NOT NULL,
      case_number text NOT NULL,
      activity_date text NOT NULL,
      activity_snapshot text NOT NULL,
      status text NOT NULL,
      evidence_status text NOT NULL,
      created_at text NOT NULL,
      updated_at text NOT NULL
    );
    CREATE TABLE trade_work_order_compliance_intents (
      id text PRIMARY KEY NOT NULL,
      activity_template_id text NOT NULL DEFAULT '',
      work_order_id text NOT NULL,
      installer_uid text NOT NULL,
      status text NOT NULL,
      intent_key text NOT NULL,
      revision integer NOT NULL,
      created_at text NOT NULL
    );
    CREATE TABLE trade_work_order_events (
      id text PRIMARY KEY NOT NULL,
      work_order_id text NOT NULL,
      firebase_uid text NOT NULL,
      event_type text NOT NULL,
      summary text NOT NULL,
      created_at text NOT NULL
    );
    CREATE TABLE trade_team_sync_changes (
      sequence integer PRIMARY KEY AUTOINCREMENT NOT NULL,
      owner_uid text NOT NULL,
      audience_member_id text NOT NULL,
      entity_type text NOT NULL,
      entity_id text NOT NULL,
      operation text NOT NULL,
      revision integer NOT NULL,
      changed_at text NOT NULL
    );
    CREATE TABLE trade_mobile_push_outbox (
      id text PRIMARY KEY NOT NULL,
      owner_uid text NOT NULL,
      audience_member_id text NOT NULL,
      event_key text NOT NULL UNIQUE,
      event_type text NOT NULL,
      entity_type text NOT NULL,
      entity_id text NOT NULL,
      payload text NOT NULL,
      status text NOT NULL,
      attempts integer NOT NULL,
      next_attempt_at text NOT NULL,
      created_at text NOT NULL,
      updated_at text NOT NULL
    );
    INSERT INTO trade_accounts VALUES ('owner-1', 'VIC');
    INSERT INTO trade_crm_customers
      (id, firebase_uid, customer_number, business_name, first_name, last_name, record_status, created_at, updated_at)
      VALUES ('customer-1', 'owner-1', 'CUS-1', '', 'Alex', 'Customer', 'active', '2026-01-01', '2026-01-01');
    INSERT INTO trade_work_orders VALUES (
      'job-1', 'owner-1', 'installer', 'public_lead', 'JOB-1', 'Alex hot water', 'hot-water', 'active', 3, 'ready',
      '', 'standard', '', '', 'member-a', 'Assigned worker', '2026-01-01', '2026-01-01'
    );
    INSERT INTO trade_crm_job_details VALUES (
      'job-1', 'owner-1', 'customer-1', '', 'public_lead_released', 'quoting', 'not_sure',
      'Customer disclosed details', '', '', '[]', 0, 0, 0, 0, 'accepted', 'not_started', '', '',
      '{"contract":"tlink-public-lead-accepted-disclosure-v1"}',
      '${"a".repeat(64)}', '2026-01-01T00:00:00.000Z'
    );
    INSERT INTO trade_crm_quotes VALUES ('quote-1', 'job-1', 'owner-1', 'customer-1', 1, 'accepted');
    INSERT INTO trade_crm_quote_versions VALUES ('quote-version-1', 'quote-1', 'owner-1', 1, 'accepted');
    INSERT INTO trade_crm_quote_acceptances VALUES ('quote-1', 'quote-version-1', 'job-1', 'owner-1', 'customer-1', 'accepted');
    INSERT INTO trade_team_members VALUES (
      'member-a', 'owner-1', 'actor-1', 'Assigned worker', '["hot-water"]', 'active'
    );
    INSERT INTO trade_team_members VALUES (
      'member-b', 'owner-1', 'actor-2', 'Other worker', '["hot-water"]', 'active'
    );
    ALTER TABLE trade_team_members ADD COLUMN can_view_field_evidence integer NOT NULL DEFAULT 0;
    UPDATE trade_team_members SET can_view_field_evidence=1;
  `);
  database.exec(read("../drizzle/0223_trade_dataforce_migration.sql"));
  installCreditexTrainingFixture(database);
  return { database, d1: testD1(database) };
}

function access(overrides = {}) {
  return {
    ownerUid: "owner-1",
    actorUid: "actor-1",
    actorEmail: "worker@example.test",
    memberId: "member-a",
    displayName: "Assigned worker",
    businessName: "Installer business",
    isOwner: false,
    canCreateJobs: false,
    canManageJobs: false,
    canAssignJobs: false,
    jobScope: "own",
    canViewCustomers: false,
    canManageCustomers: false,
    canViewQuotes: false,
    canManageQuotes: false,
    canSendQuotes: false,
    canViewInvoices: false,
    canManageInvoices: false,
    canViewPriceBook: false,
    canManagePriceBook: false,
    canApplyDiscounts: false,
    scheduleScope: "team",
    canRescheduleJobs: true,
    canManageTeam: false,
    canEditTeamPermissions: false,
    canViewFieldEvidence: false,
    canManageFieldEvidence: false,
    canRunReports: false,
    canSearchCustomers: false,
    ...overrides,
  };
}

function crmRoute(d1, actorAccess, syncAppointment = async () => ({ connected: 1, synced: 1, failed: 0 }), reportLoader = async () => ({})) {
  class TradeAccessError extends Error {
    constructor(code) {
      super(code);
      this.code = code;
    }
  }
  class DomainError extends Error {}
  const adminJson = (body, status = 200) => Response.json(body, { status });
  const syncHelpers = loadTypescriptModule("../src/lib/trade-team-sync-server.ts", {});
  const jobRegisterHelpers = loadTypescriptModule("../src/lib/trade-crm-job-register.ts", {
    "./trade-job-lifecycle.ts": tradeJobLifecycle,
  });
  const registerSortHelpers = loadTypescriptModule("../src/lib/trade-crm-register-sort-sql.ts", {});
  const scheduleServerHelpers = loadTypescriptModule("../src/lib/trade-schedule-server.ts", {
    "../../db": { getD1: () => d1 },
  });
  const rentalCredentialHelpers = loadTypescriptModule("../src/lib/trade-rental-credentials.ts", {});
  return loadTypescriptModule("../src/app/api/trade-crm/route.ts", {
    "@/lib/trade-job-sales-outcome-server": jobSalesOutcomeFixture,
    "@/lib/trade-job-form-attachment-server": loadTypescriptModule("../src/lib/trade-job-form-attachment-server.ts", {
      "./trade-form-templates-server": loadTypescriptModule("../src/lib/trade-form-templates-server.ts", {
        "../../db": { getD1: () => d1 }, "@/lib/trade-form-library.mjs": tradeFormLibrary,
      }),
      "./trade-message-media-access": formActors,
    }),
    "@/lib/trade-business-reports-server": { loadBusinessReport: reportLoader },
    "@/lib/trade-business-reports": { ReportInputError },
    "../../../../db": { getD1: () => d1 },
    "@/lib/admin-server": { mfaErrorResponse,
      adminJson,
      cleanAdminText: (value, maximum) => typeof value === "string" ? value.trim().slice(0, maximum) : "",
      sameOrigin: () => true,
    },
    "@/lib/trade-access-server": { TradeAccessError },
    "@/lib/trade-team-server": {
      assignedJob: async (scope, id) => {
        const job = await d1.prepare(`SELECT id FROM trade_work_orders w WHERE id=? AND firebase_uid=? AND record_status='active' AND (?='team' OR ${jobCollaboration.jobMemberSql("w")})`).bind(id, scope.ownerUid, scope.jobScope, scope.memberId).first();
        if (!job) throw Error("JOB_NOT_FOUND");
        return job;
      },
      canAssignJob: (currentAccess, fromMemberId, toMemberId) => canAssignWithinScope(currentAccess, fromMemberId, toMemberId),
      canCreateJobs: (currentAccess) => currentAccess.isOwner || currentAccess.canCreateJobs,
      canManageJobs: (currentAccess) => currentAccess.isOwner || currentAccess.canManageJobs,
      requireInstallerTeamAccess: async () => actorAccess,
    },
    "@/lib/trade-team-sync-server": syncHelpers,
    "@/lib/trade-crm-job-register": jobRegisterHelpers,
    "@/lib/trade-dataforce-source": tradeDataforceSource,
    "@/lib/trade-map-dataset-server": tradeMapDataset,
    "@/lib/trade-map-location-cache": tradeMapLocationCache,
    "@/lib/tlink-schema-guards": { ensureTlinkSchemaGuards: async () => {} },
    "@/lib/gnaf-directory-server": { GnafDirectoryUnavailableError },
    "@/lib/trade-crm-register-sort-sql": registerSortHelpers,
    "@/lib/trade-calendar-sync-server": {
      syncCreatedAppointmentToConnectedCalendars: syncAppointment,
    },
    "@/lib/scheduled-activity-customer-documents-server": {
      currentScheduledActivityCustomerDocumentDelivery: async () => null,
      selectedScheduledActivityCustomerDocumentAppointment: async () => "",
    },
    "@/lib/trade-activity-forms-library": {
      activityConsumerDocuments: () => [],
    },
    "@/lib/trade-schedule": {
      appointmentEndsAt,
      assertAppointmentSlot: () => {},
      assertFutureAppointment: () => {},
      australiaLocalDateTime: () => "2099-01-01T00:00",
    },
    "@/lib/creditex-compliance-server": { ComplianceDomainError: DomainError },
    "@/lib/trade-compliance-intent": {
      CREDITEX_PARTNER_ORGANISATION_CODE: "",
      resolveTradeComplianceIntents: () => [],
      stableTradeComplianceIntentJson: () => "{}",
      TradeComplianceIntentError: DomainError,
    },
    "@/lib/trade-compliance-intent-replan-server": {
      isTradeComplianceIntentScheduleConflict: (error) => String(error?.message || error).includes("trade_crm_write_guard_verified_check"),
      plannedComplianceIntentReplanStatements: async () => [],
      previousTradeScheduleMutationGuardStatement: (database, input) => database.prepare(`INSERT INTO trade_crm_write_guards
        (id, firebase_uid, operation_id, step_number, verified, created_at) VALUES (?, ?, ?, 1, CASE WHEN changes() = 1 THEN 1 ELSE 0 END, ?)`)
        .bind(crypto.randomUUID(), input.ownerUid, `schedule-mutation:${crypto.randomUUID()}`, input.changedAt),
    },
    "@/lib/trade-rental-assignment-server": {
      isRentalInspectionAssignmentConflict: () => false,
      rentalInspectionAssignmentStatements: () => [],
    },
    "@/lib/trade-rental-credentials": rentalCredentialHelpers,
    "@/lib/trade-address-verification": {
      TradeAddressVerificationError: DomainError,
    },
    "@/lib/creditex-dataforce-job-csv": {
      projectInstallerWorkOrderToDataforceRecord: () => ({}),
    },
    "@/lib/energy-service-catalogue.mjs": {
      ...energyServices,
      ENERGY_SERVICE_IDS: ["hot-water"],
      ENERGY_SERVICE_LABELS: { "hot-water": "Hot water" },
    },
    "@/lib/trade-team-permission-policy.mjs": {
      canRescheduleWithinScope: () => true,
    },
    "@/lib/trade-job-lifecycle": { ...tradeJobLifecycle, creditexWholeJobLifecycleSql: () => 'NULL' },
    "@/lib/trade-schedule-server": scheduleServerHelpers,
  });
}

function appointmentRequest(assigneeMemberId, expectedRevision = 3, overrides = {}) {
  return new Request("https://example.test/api/trade-crm", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action: "create_appointment",
      workOrderId: "job-1",
      appointmentType: "site_visit",
      startsAt: "2099-01-02T10:00:00.000Z",
      durationMinutes: 60,
      assigneeMemberId,
      expectedRevision,
      ...overrides,
    }),
  });
}

test("business reports reject staff without reporting permission before querying metrics", async () => {
  const { d1 } = fixture(); let calls = 0;
  const { GET } = crmRoute(d1, access(), undefined, async () => { calls++; return {}; });
  const response = await GET(new Request("https://example.test/api/trade-crm?mode=reports"));
  assert.equal(response.status, 403); assert.equal(calls, 0);
});

test("business reports use authenticated owner and independent finance permissions", async () => {
  const { d1 } = fixture(); let received;
  const { GET } = crmRoute(d1, access({ canRunReports: true }), undefined, async (_db, uid, permissions, params, state) => { received = { uid, permissions, period: params.get('period'), state }; return { checked: true }; });
  const response = await GET(new Request("https://example.test/api/trade-crm?mode=reports&period=quarterly&ownerUid=foreign"));
  assert.equal(response.status, 200); assert.equal(received.uid, "owner-1"); assert.equal(received.permissions.canViewInvoices, false); assert.equal(received.permissions.canViewQuotes, false); assert.equal(received.period, "quarterly");
  assert.deepEqual((await response.json()).report, { checked: true });
});

test("report date validation is an actionable 400 rather than a server failure", async () => {
  const { d1 } = fixture();
  const { GET } = crmRoute(d1, access({ canRunReports: true }), undefined, async () => { throw new ReportInputError("Choose valid report dates."); });
  const response = await GET(new Request("https://example.test/api/trade-crm?mode=reports"));
  assert.equal(response.status, 400); assert.match((await response.json()).error, /valid report dates/);
});

test("create_appointment POST requires assignment permission when the draft assignee differs", async () => {
  const { database, d1 } = fixture();
  const { POST } = crmRoute(d1, access());

  const response = await POST(appointmentRequest("member-b"));
  assert.equal(response.status, 403);
  assert.match((await response.json()).error, /does not allow assigning/i);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_crm_appointments").get().count, 0);
});

test("create_appointment POST adds another worker and preserves the job lead", async () => {
  const { database, d1 } = fixture();
  const { POST } = crmRoute(d1, access({ isOwner: true, actorUid: "owner-1", canAssignJobs: true }));

  const response = await POST(appointmentRequest("member-b"));
  assert.equal(response.status, 201);
  const payload = await response.json();
  assert.equal(payload.ok, true);
  assert.equal(payload.revision, 4);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_crm_appointments").get().count, 1);
  assert.deepEqual({ ...database.prepare("SELECT assignee_member_id, assignee_label, revision FROM trade_work_orders WHERE id = 'job-1'").get() }, {
    assignee_member_id: "member-a",
    assignee_label: "Assigned worker",
    revision: 4,
  });
});

test("create_appointment lets an authorised own-scope worker claim an unassigned job for self", async () => {
  const { database, d1 } = fixture();
  database.prepare("UPDATE trade_work_orders SET assignee_member_id = '', assignee_label = '' WHERE id = 'job-1'").run();
  const workerAccess = access({ canAssignJobs: true, scheduleScope: "own" });

  const response = await crmRoute(d1, workerAccess).POST(appointmentRequest("member-a"));
  assert.equal(response.status, 201);
  assert.deepEqual({ ...database.prepare("SELECT assignee_member_id, revision FROM trade_work_orders WHERE id = 'job-1'").get() }, {
    assignee_member_id: "member-a",
    revision: 4,
  });
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_crm_appointments WHERE assignee_member_id = 'member-a'").get().count, 1);
});

for (const [jobCategory, memberCapability] of [
  ["rental-inspection", "minimum-rental-standards"],
  ["minimum-rental-standards", "rental-inspection"],
]) {
  test(`own-scope worker can claim ${jobCategory} work with saved ${memberCapability} service`, async (t) => {
    const { database, d1 } = fixture(); t.after(() => database.close());
    database.prepare("UPDATE trade_work_orders SET service_category=?, assignee_member_id='', assignee_label='' WHERE id='job-1'").run(jobCategory);
    database.prepare("UPDATE trade_team_members SET capabilities=? WHERE id='member-a'").run(JSON.stringify([memberCapability]));
    const response = await crmRoute(d1, access({ canAssignJobs: true, scheduleScope: "own" })).POST(appointmentRequest("member-a"));
    assert.equal(response.status, 201, JSON.stringify(await response.clone().json()));
    assert.equal(database.prepare("SELECT assignee_member_id FROM trade_work_orders WHERE id='job-1'").get().assignee_member_id, "member-a");
    assert.equal(database.prepare("SELECT assignee_member_id FROM trade_crm_appointments").get().assignee_member_id, "member-a");
  });
}

for (const capabilities of [[], ["hot-water"]]) {
  test(`rental self-assignment rejects ${capabilities.length ? "a different service" : "office-only staff"}`, async (t) => {
    const { database, d1 } = fixture(); t.after(() => database.close());
    database.prepare("UPDATE trade_work_orders SET service_category='minimum-rental-standards', assignee_member_id='', assignee_label='' WHERE id='job-1'").run();
    database.prepare("UPDATE trade_team_members SET capabilities=? WHERE id='member-a'").run(JSON.stringify(capabilities));
    const response = await crmRoute(d1, access({ canAssignJobs: true, scheduleScope: "own" })).POST(appointmentRequest("member-a"));
    assert.equal(response.status, 409);
    const { error } = await response.json();
    assert.match(error, /not enabled for this service category/i);
    assert.match(error, /choose another worker.*Services performed on site in Team/i);
    assert.doesNotMatch(error, /training|licence/i);
    assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_crm_appointments").get().count, 0);
    assert.equal(database.prepare("SELECT revision FROM trade_work_orders WHERE id='job-1'").get().revision, 3);
  });
}

test("rental self-assignment rolls back when service access is removed after the initial alias check", async (t) => {
  const { database, d1 } = fixture(); t.after(() => database.close());
  database.prepare("UPDATE trade_work_orders SET service_category='minimum-rental-standards', assignee_member_id='', assignee_label='' WHERE id='job-1'").run();
  database.prepare("UPDATE trade_team_members SET capabilities='[\"rental-inspection\"]' WHERE id='member-a'").run();
  d1.setBeforeBatch(() => database.prepare("UPDATE trade_team_members SET capabilities='[]' WHERE id='member-a'").run());
  const response = await crmRoute(d1, access({ canAssignJobs: true, scheduleScope: "own" })).POST(appointmentRequest("member-a"));
  assert.equal(response.status, 409, JSON.stringify(await response.clone().json()));
  assert.equal(d1.batchCalls, 1);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_crm_appointments").get().count, 0);
  assert.equal(database.prepare("SELECT revision FROM trade_work_orders WHERE id='job-1'").get().revision, 3);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_team_sync_changes").get().count, 0);
});

test("create_appointment does not let an own-scope worker assign an unassigned job to someone else", async () => {
  const { database, d1 } = fixture();
  database.prepare("UPDATE trade_work_orders SET assignee_member_id = '', assignee_label = '' WHERE id = 'job-1'").run();
  const workerAccess = access({ canAssignJobs: true, scheduleScope: "own" });

  const response = await crmRoute(d1, workerAccess).POST(appointmentRequest("member-b"));
  assert.equal(response.status, 403);
  assert.match((await response.json()).error, /does not allow appointment scheduling/i);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_crm_appointments").get().count, 0);
});

test("create_appointment POST adds another worker while the existing visit remains active", async () => {
  const { database, d1 } = fixture();
  database.prepare(`INSERT INTO trade_crm_appointments VALUES
    ('appointment-existing', 'job-1', 'owner-1', 'site_visit', 'Existing visit',
      '2099-01-03T10:00:00.000Z', '2099-01-03T11:00:00.000Z', 'member-a', 'Assigned worker',
      'scheduled', '', '2026-01-01', '2026-01-01')`).run();
  const response = await crmRoute(d1, access({ isOwner: true, actorUid: "owner-1", canAssignJobs: true }))
    .POST(appointmentRequest("member-b"));

  assert.equal(response.status, 201);
  assert.deepEqual({ ...database.prepare("SELECT assignee_member_id, revision FROM trade_work_orders WHERE id = 'job-1'").get() }, {
    assignee_member_id: "member-a",
    revision: 4,
  });
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_crm_appointments").get().count, 2);
});

test("create_appointment POST allows the current exact assignee without canAssignJobs", async () => {
  const { database, d1 } = fixture();
  const synced = [];
  const { POST } = crmRoute(d1, access(), async (ownerUid, appointmentId) => {
    synced.push({ ownerUid, appointmentId });
    return { connected: 1, synced: 1, failed: 0 };
  });

  const response = await POST(appointmentRequest("member-a"));
  assert.equal(response.status, 201);
  const payload = await response.json();
  assert.equal(payload.ok, true);
  assert.equal(payload.revision, 4);
  assert.deepEqual(payload.calendarSync, { connected: 1, synced: 1, failed: 0 });
  const row = database.prepare("SELECT id, work_order_id, assignee_member_id, assignee_label FROM trade_crm_appointments").get();
  assert.equal(row.work_order_id, "job-1");
  assert.equal(row.assignee_member_id, "member-a");
  assert.equal(row.assignee_label, "Assigned worker");
  assert.equal(database.prepare("SELECT revision FROM trade_work_orders WHERE id = 'job-1'").get().revision, 4);
  assert.deepEqual(synced, [{ ownerUid: "owner-1", appointmentId: row.id }]);
});

test("create_appointment POST bumps the job revision so the same displayed save cannot duplicate the booking", async () => {
  const { database, d1 } = fixture();
  const { POST } = crmRoute(d1, access());

  const first = await POST(appointmentRequest("member-a", 3));
  assert.equal(first.status, 201);
  const stale = await POST(appointmentRequest("member-a", 3));
  assert.equal(stale.status, 409);
  assert.match((await stale.json()).error, /changed elsewhere|refresh/i);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_crm_appointments").get().count, 1);
  assert.equal(database.prepare("SELECT revision FROM trade_work_orders WHERE id = 'job-1'").get().revision, 4);
});

for (const startsAt of ["2099-01-02T10:00:00.000Z", "2099-01-03T14:00:00.000Z"]) {
  test(`two workers can book the same job at ${startsAt} without replacing its lead or first visit`, async () => {
    const { database, d1 } = fixture();
    const route = crmRoute(d1, access({ isOwner: true, canAssignJobs: true }));
    assert.equal((await route.POST(appointmentRequest("member-a", 3))).status, 201);
    const leadBefore = { ...database.prepare("SELECT assignee_member_id,assignee_label,stage,scheduled_start,scheduled_end FROM trade_work_orders WHERE id='job-1'").get() };
    const firstVisit = { ...database.prepare("SELECT * FROM trade_crm_appointments").get() };
    const second = await route.POST(appointmentRequest("member-b", 4, { startsAt, appointmentType: "installation", notes: "Plumber: connect pipework" }));
    assert.equal(second.status, 201);
    assert.deepEqual({ ...database.prepare("SELECT assignee_member_id,assignee_label,stage,scheduled_start,scheduled_end FROM trade_work_orders WHERE id='job-1'").get() }, leadBefore);
    assert.deepEqual({ ...database.prepare("SELECT * FROM trade_crm_appointments WHERE id=?").get(firstVisit.id) }, firstVisit);
    const plumber = database.prepare("SELECT * FROM trade_crm_appointments WHERE assignee_member_id='member-b'").get();
    assert.equal(plumber.starts_at, startsAt);
    assert.equal(plumber.notes, "Plumber: connect pipework");
    assert.equal(database.prepare("SELECT revision FROM trade_work_orders WHERE id='job-1'").get().revision, 5);
  });
}

test("create_appointment POST rejects terminal jobs before any schedule write", async () => {
  const { database, d1 } = fixture();
  database.prepare("UPDATE trade_work_orders SET stage = 'completed' WHERE id = 'job-1'").run();

  const response = await crmRoute(d1, access()).POST(appointmentRequest("member-a"));
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /completed or cancelled jobs/i);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_crm_appointments").get().count, 0);
  assert.equal(d1.batchCalls, 0);
});

test("create_appointment waits for the current AEA quote version to be accepted", async () => {
  const { database, d1 } = fixture();
  database.exec("DELETE FROM trade_crm_quote_acceptances");
  const response = await crmRoute(d1, access()).POST(appointmentRequest("member-a"));

  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /customer.*accept.*current.*quote/i);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_crm_appointments").get().count, 0);
  assert.equal(d1.batchCalls, 0);
});

test("create_appointment atomically rejects acceptance replaced after the pre-check", async () => {
  const { database, d1 } = fixture();
  d1.setBeforeBatch(() => database.exec("DELETE FROM trade_crm_quote_acceptances"));
  const response = await crmRoute(d1, access()).POST(appointmentRequest("member-a"));

  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /customer.*accept.*current.*quote/i);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_crm_appointments").get().count, 0);
});

test("create_appointment rejects a saved assignee whose team membership became inactive", async () => {
  const { database, d1 } = fixture();
  database.prepare("UPDATE trade_team_members SET status = 'inactive' WHERE id = 'member-a'").run();
  const { POST } = crmRoute(d1, access());

  const response = await POST(appointmentRequest("member-a"));
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /available team member/i);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_crm_appointments").get().count, 0);
  assert.equal(d1.batchCalls, 0);
});

test("create_appointment atomically rejects a team member deactivated after the pre-check", async () => {
  const { database, d1 } = fixture();
  d1.setBeforeBatch(() => {
    database.prepare("UPDATE trade_team_members SET status = 'inactive' WHERE id = 'member-a'").run();
  });

  const response = await crmRoute(d1, access()).POST(appointmentRequest("member-a"));
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /changed|refresh/i);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_crm_appointments").get().count, 0);
  assert.equal(database.prepare("SELECT revision FROM trade_work_orders WHERE id = 'job-1'").get().revision, 3);
});

test("create_appointment permits the same worker to hold an overlapping appointment", async () => {
  const { database, d1 } = fixture();
  database.prepare(`INSERT INTO trade_crm_appointments VALUES
    ('appointment-existing', 'job-1', 'owner-1', 'site_visit', 'Existing visit',
      '2099-01-02T10:30:00.000Z', '2099-01-02T11:30:00.000Z', 'member-a', 'Assigned worker',
      'scheduled', '', '2026-01-01', '2026-01-01')`).run();
  const { POST } = crmRoute(d1, access());

  const response = await POST(appointmentRequest("member-a"));
  assert.equal(response.status, 201);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_crm_appointments").get().count, 2);
  assert.equal(d1.batchCalls, 1);
});

test("create_appointment allows different workers to be booked at the same time", async () => {
  const { database, d1 } = fixture();
  database.prepare(`INSERT INTO trade_crm_appointments VALUES
    ('appointment-other-worker', 'job-1', 'owner-1', 'site_visit', 'Other worker visit',
      '2099-01-02T10:00:00.000Z', '2099-01-02T11:00:00.000Z', 'member-b', 'Other worker',
      'scheduled', '', '2026-01-01', '2026-01-01')`).run();
  const { POST } = crmRoute(d1, access());

  const response = await POST(appointmentRequest("member-a"));
  assert.equal(response.status, 201);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_crm_appointments").get().count, 2);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_crm_appointments WHERE assignee_member_id = 'member-a'").get().count, 1);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_crm_appointments WHERE assignee_member_id = 'member-b'").get().count, 1);
});

test("create_appointment treats team unavailability as advisory and saves the booking", async () => {
  const { database, d1 } = fixture();
  database.prepare(`INSERT INTO trade_team_unavailability VALUES
    ('unavailable-1', 'owner-1', 'member-a', '2099-01-02T09:30:00.000Z', '2099-01-02T10:30:00.000Z')`).run();
  const { POST } = crmRoute(d1, access());

  const response = await POST(appointmentRequest("member-a"));
  assert.equal(response.status, 201);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_crm_appointments").get().count, 1);
  assert.equal(d1.batchCalls, 1);
});

test("create_appointment permits an overlap introduced while the booking is saved", async () => {
  const { database, d1 } = fixture();
  d1.setBeforeBatch(() => {
    database.prepare(`INSERT INTO trade_crm_appointments VALUES
      ('appointment-racing', 'job-1', 'owner-1', 'site_visit', 'Racing visit',
        '2099-01-02T10:30:00.000Z', '2099-01-02T11:30:00.000Z', 'member-a', 'Assigned worker',
        'scheduled', '', '2026-01-01', '2026-01-01')`).run();
  });
  const { POST } = crmRoute(d1, access());

  const response = await POST(appointmentRequest("member-a"));
  assert.equal(response.status, 201);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_crm_appointments").get().count, 2);
});

test("create_appointment permits unavailability introduced while the booking is saved", async () => {
  const { database, d1 } = fixture();
  d1.setBeforeBatch(() => {
    database.prepare(`INSERT INTO trade_team_unavailability VALUES
      ('unavailable-racing', 'owner-1', 'member-a', '2099-01-02T09:30:00.000Z', '2099-01-02T10:30:00.000Z')`).run();
  });
  const { POST } = crmRoute(d1, access());

  const response = await POST(appointmentRequest("member-a"));
  assert.equal(response.status, 201);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_crm_appointments").get().count, 1);
});

test("create_appointment atomically rejects a job reassigned after it was opened", async () => {
  const { database, d1 } = fixture();
  d1.setBeforeBatch(() => {
    database.prepare(`UPDATE trade_work_orders SET assignee_member_id = 'member-b', assignee_label = 'Other worker',
      revision = 4, updated_at = 'concurrent' WHERE id = 'job-1'`).run();
  });
  const { POST } = crmRoute(d1, access());

  const response = await POST(appointmentRequest("member-a"));
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /changed|refresh/i);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_crm_appointments").get().count, 0);
  assert.equal(database.prepare("SELECT assignee_member_id FROM trade_work_orders WHERE id = 'job-1'").get().assignee_member_id, "member-b");
});

test("job detail GET applies scheduleScope before loading appointment rows", async () => {
  const { database, d1 } = fixture();
  database.prepare("UPDATE trade_work_orders SET assignee_member_id = 'member-b', assignee_label = 'Other worker' WHERE id = 'job-1'").run();
  database.prepare(`INSERT INTO trade_crm_appointments VALUES
    ('appointment-other', 'job-1', 'owner-1', 'site_visit', 'Other worker visit',
      '2099-01-02T10:00:00.000Z', '2099-01-02T11:00:00.000Z', 'member-b', 'Other worker',
      'scheduled', 'Other worker private schedule note', '2026-01-01', '2026-01-01')`).run();
  const { GET } = crmRoute(d1, access({ jobScope: "team", scheduleScope: "own" }));

  const response = await GET(new Request("https://example.test/api/trade-crm?mode=detail&resource=job&id=job-1"));
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.job.assigneeMemberId, "member-b");
  assert.equal(payload.job.revision, 3);
  assert.equal(payload.job.scheduleReady, true);
  assert.deepEqual(payload.job.appointments, []);
  assert.equal(payload.job.customerDisplayName, "Alex Customer");
  assert.equal(payload.job.description, "Customer disclosed details");
});

test("job detail GET returns the revision required by Assign and add appointment", async () => {
  const { d1 } = fixture();
  const { GET, POST } = crmRoute(d1, access());

  const detailResponse = await GET(new Request("https://example.test/api/trade-crm?mode=detail&resource=job&id=job-1"));
  assert.equal(detailResponse.status, 200);
  const detail = await detailResponse.json();
  assert.equal(detail.job.revision, 3);
  assert.equal(d1.batchCalls, 1, "job panels share one database batch");

  const appointmentResponse = await POST(appointmentRequest("member-a", detail.job.revision));
  assert.equal(appointmentResponse.status, 201);
  assert.equal((await appointmentResponse.json()).ok, true);
});

test("job detail GET returns authoritative appointment assignee IDs within team schedule scope", async () => {
  const { database, d1 } = fixture();
  database.prepare(`INSERT INTO trade_crm_appointments VALUES
    ('appointment-self', 'job-1', 'owner-1', 'site_visit', 'Assigned worker visit',
      '2099-01-02T10:00:00.000Z', '2099-01-02T11:00:00.000Z', 'member-a', 'Assigned worker',
      'scheduled', 'Bring access equipment', '2026-01-01', '2026-01-01')`).run();
  const { GET } = crmRoute(d1, access());

  const response = await GET(new Request("https://example.test/api/trade-crm?mode=detail&resource=job&id=job-1"));
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.job.appointments.length, 1);
  assert.equal(payload.job.appointments[0].assigneeMemberId, "member-a");
  assert.equal(payload.job.appointments[0].notes, "Bring access equipment");
});

test("job detail GET only enables scheduling for the accepted current quote version", async () => {
  const { database, d1 } = fixture();
  database.prepare("UPDATE trade_crm_quotes SET current_version_number = 2 WHERE id = 'quote-1'").run();
  database.prepare("INSERT INTO trade_crm_quote_versions VALUES ('quote-version-2', 'quote-1', 'owner-1', 2, 'accepted')").run();
  const { GET } = crmRoute(d1, access());

  const response = await GET(new Request("https://example.test/api/trade-crm?mode=detail&resource=job&id=job-1"));
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.job.scheduleReady, false);
});

function updateJobRequest(expectedRevision, description = "Updated customer instructions") {
  return new Request("https://example.test/api/trade-crm", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action: "update_job",
      workOrderId: "job-1",
      expectedRevision,
      description,
    }),
  });
}

function crmMutationState(database) {
  return {
    job: { ...database.prepare(`SELECT stage, revision, updated_at
      FROM trade_work_orders WHERE id = 'job-1'`).get() },
    description: database.prepare(`SELECT description FROM trade_crm_job_details
      WHERE work_order_id = 'job-1'`).get().description,
    events: database.prepare("SELECT COUNT(*) count FROM trade_work_order_events").get().count,
    syncChanges: database.prepare("SELECT COUNT(*) count FROM trade_team_sync_changes").get().count,
  };
}

test("CRM update_job uses the displayed revision and rejects a stale second staff save", async () => {
  const { database, d1 } = fixture();
  const { PATCH } = crmRoute(d1, access({ canManageJobs: true }));
  const first = await PATCH(updateJobRequest(3, "First staff edit"));
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { ok: true, revision: 4 });
  assert.equal(database.prepare("SELECT description FROM trade_crm_job_details").get().description,
    "First staff edit");

  const stale = await PATCH(updateJobRequest(3, "Stale overwrite"));
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).code, "REVISION_CONFLICT");
  assert.equal(database.prepare("SELECT description FROM trade_crm_job_details").get().description,
    "First staff edit");
});

for (const completion of [{ stage: "completed" }, { pipelineStage: "complete" }]) {
  for (const race of [false, true]) {
    test(`manual job completion ${JSON.stringify(completion)} rejects an open worker visit${race ? " arriving during save" : ""}`, async () => {
      const { database, d1 } = fixture();
      const insertVisit = () => database.prepare(`INSERT INTO trade_crm_appointments VALUES
        ('plumber-visit','job-1','owner-1','site_visit','Plumber visit','2099-01-02T10:00','2099-01-02T11:00',
          'member-b','Other worker','scheduled','Connect pipework','2026-01-01','2026-01-01')`).run();
      if (race) d1.setBeforeBatch(insertVisit); else insertVisit();
      const before = crmMutationState(database);
      const response = await crmRoute(d1, access({ canManageJobs: true })).PATCH(new Request('https://example.test/api/trade-crm', {
        method: 'PATCH', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'update_job', workOrderId: 'job-1', expectedRevision: 3, description: 'Must not commit', ...completion }),
      }));
      assert.equal(response.status, 409);
      assert.deepEqual(crmMutationState(database), before);
      assert.equal(database.prepare("SELECT status FROM trade_crm_appointments WHERE id='plumber-visit'").get().status, 'scheduled');
    });
  }
}

test("CRM update_job rolls back details, events and sync when the job becomes terminal", async () => {
  const { database, d1 } = fixture();
  const { PATCH } = crmRoute(d1, access({ canManageJobs: true }));
  d1.setBeforeBatch(() => {
    database.prepare(`UPDATE trade_work_orders SET stage = 'completed', revision = 9,
      updated_at = 'concurrent' WHERE id = 'job-1'`).run();
  });
  const response = await PATCH(updateJobRequest(3, "Must roll back"));
  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, "REVISION_CONFLICT");
  assert.deepEqual(crmMutationState(database), {
    job: { stage: "completed", revision: 9, updated_at: "concurrent" },
    description: "Customer disclosed details",
    events: 0,
    syncChanges: 0,
  });
});

for (const terminalStage of ["completed", "cancelled"]) {
  test(`CRM update_job cannot reopen an initially ${terminalStage} job`, async () => {
    const { database, d1 } = fixture();
    database.prepare("UPDATE trade_work_orders SET stage = ? WHERE id = 'job-1'")
      .run(terminalStage);
    const before = crmMutationState(database);
    const response = await crmRoute(d1, access({ canManageJobs: true })).PATCH(
      updateJobRequest(3, "Must not write"),
    );
    assert.equal(response.status, 409);
    assert.deepEqual(crmMutationState(database), before);
  });
}

function programmeAppointmentFixture() {
  const value = fixture();
  value.database.exec(`ALTER TABLE trade_crm_appointments ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
    INSERT INTO trade_crm_appointments
      (id,work_order_id,firebase_uid,appointment_type,title,starts_at,ends_at,assignee_member_id,assignee_label,status,notes,created_at,updated_at)
    VALUES ('appointment-1','job-1','owner-1','installation','Programme installation',
      '2099-01-02T10:00:00.000Z','2099-01-02T11:00:00.000Z','member-b','Other worker','cancelled','','2026-01-01','2026-01-01');
    INSERT INTO trade_work_order_compliance_intents
      (id,activity_template_id,work_order_id,installer_uid,status,intent_key,revision,created_at)
    VALUES ('intent-1','veu-3','job-1','owner-1','planned','veu-3',1,'2026-01-01');`);
  return value;
}
function appointmentStatusRequest(status, appointmentId = 'appointment-1') {
  return new Request('https://example.test/api/trade-crm', { method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'update_appointment', appointmentId, status }) });
}
function appointmentStatusState(database) {
  return { ...database.prepare("SELECT status,revision,assignee_member_id FROM trade_crm_appointments WHERE id='appointment-1'").get() };
}
for (const status of ["cancelled", "no_show"]) {
  test(`a ${status} final visit atomically revokes collaborator detail access without changing the lead`, async () => {
    const { database, d1 } = programmeAppointmentFixture();
    database.prepare("UPDATE trade_crm_appointments SET status='scheduled' WHERE id='appointment-1'").run();
    const worker = crmRoute(d1, access({ memberId: "member-b", scheduleScope: "own" }));
    const getRequest = () => new Request("https://example.test/api/trade-crm?mode=detail&resource=job&id=job-1");
    assert.equal((await worker.GET(getRequest())).status, 200);
    const response = await crmRoute(d1, access({ isOwner: true })).PATCH(appointmentStatusRequest(status));
    assert.equal(response.status, 200);
    assert.equal((await worker.GET(getRequest())).status, 404);
    assert.deepEqual({ ...database.prepare("SELECT assignee_member_id,revision FROM trade_work_orders WHERE id='job-1'").get() }, { assignee_member_id: "member-a", revision: 4 });
    assert.ok(database.prepare("SELECT COUNT(*) count FROM trade_team_sync_changes WHERE entity_id='job-1' AND revision=4").get().count > 0);
  });
}

test("a completed visit preserves collaborator detail access", async () => {
  const { database, d1 } = programmeAppointmentFixture();
  database.prepare("UPDATE trade_crm_appointments SET status='completed' WHERE id='appointment-1'").run();
  const response = await crmRoute(d1, access({ memberId: "member-b", scheduleScope: "own" })).GET(new Request("https://example.test/api/trade-crm?mode=detail&resource=job&id=job-1"));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).job.assigneeMemberId, "member-a");
});

test("a removed own-scope collaborator cannot restore job access by reactivating a cancelled visit", async () => {
  const { database, d1 } = programmeAppointmentFixture();
  const response = await crmRoute(d1, access({ memberId: "member-b", scheduleScope: "own" })).PATCH(appointmentStatusRequest("scheduled"));
  assert.equal(response.status, 404);
  assert.equal(database.prepare("SELECT status FROM trade_crm_appointments WHERE id='appointment-1'").get().status, "cancelled");
  assert.equal(database.prepare("SELECT revision FROM trade_work_orders WHERE id='job-1'").get().revision, 3);
});
for (const memberId of ['member-a', 'member-b', 'training-owner-owner-1']) {
  test(`pending training for ${memberId} allows reactivation but blocks completing the visit`, async () => {
    const { database, d1 } = programmeAppointmentFixture();
    database.prepare("UPDATE trade_training_completions SET revoked_at='2026-09-18' WHERE module_id='veu-3' AND member_id=?").run(memberId);
    const route = crmRoute(d1, access());
    assert.equal((await route.PATCH(appointmentStatusRequest('scheduled'))).status, 200);
    assert.deepEqual(appointmentStatusState(database), { status: 'scheduled', revision: 2, assignee_member_id: 'member-b' });
    const before = certificateBookingMutationState(database);
    const response = await route.PATCH(appointmentStatusRequest('completed'));
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, 'ACTIVITY_TRAINING_REQUIRED');
    assert.deepEqual(certificateBookingMutationState(database), before);
  });
}
test('current completions for both actual workers allow appointment reactivation and completion', async () => {
  const { database, d1 } = programmeAppointmentFixture();
  const route = crmRoute(d1, access());
  assert.equal((await route.PATCH(appointmentStatusRequest('scheduled'))).status, 200);
  assert.deepEqual(appointmentStatusState(database), { status: 'scheduled', revision: 2, assignee_member_id: 'member-b' });
  assert.equal((await route.PATCH(appointmentStatusRequest('completed'))).status, 200);
  assert.deepEqual(appointmentStatusState(database), { status: 'completed', revision: 3, assignee_member_id: 'member-b' });
});
for (const status of ['cancelled', 'no_show']) {
  test(`appointment ${status} remains available after training revocation`, async () => {
    const { database, d1 } = programmeAppointmentFixture();
    database.exec("UPDATE trade_training_completions SET revoked_at='2026-09-18'");
    const response = await crmRoute(d1, access()).PATCH(appointmentStatusRequest(status));
    assert.equal(response.status, 200);
    assert.equal(appointmentStatusState(database).status, status);
  });
}
for (const [change, sql] of [
  ['assigned technician deactivated', "UPDATE trade_team_members SET status='inactive' WHERE id='member-b'"],
  ['service capability removed', "UPDATE trade_team_members SET capabilities='[]' WHERE id='member-b'"],
  ['quote acceptance withdrawn', "DELETE FROM trade_crm_quote_acceptances WHERE quote_id='quote-1'"],
]) {
  test(`appointment reactivation rolls back with ${change} at commit`, async () => {
    const { database, d1 } = programmeAppointmentFixture();
    const before = certificateBookingMutationState(database);
    d1.setBeforeBatch(() => database.exec(sql));
    const response = await crmRoute(d1, access({ isOwner: true })).PATCH(appointmentStatusRequest('scheduled'));
    assert.equal(response.status, 409, JSON.stringify(await response.json()));
    assert.equal(d1.batchCalls, 1);
    assert.deepEqual(certificateBookingMutationState(database), before);
  });
}

const visitChanges = [
  ['job reassigned', "UPDATE trade_work_orders SET assignee_member_id='member-b',revision=revision+1 WHERE id='job-1'"],
  ['appointment reassigned', "UPDATE trade_crm_appointments SET assignee_member_id='member-a',revision=revision+1 WHERE id='appointment-1'"],
  ['appointment became active', "UPDATE trade_crm_appointments SET status='in_progress',revision=revision+1 WHERE id='appointment-1'"],
];
const trainingChanges = [
  ['completion revoked', "UPDATE trade_training_completions SET revoked_at='2026-09-18' WHERE module_id='veu-3' AND member_id='member-b'"],
  ['course withdrawn', "UPDATE trade_training_module_reviews SET status='withdrawn' WHERE module_id='veu-3'"],
];
for (const status of ['scheduled', 'completed']) {
  const changes = status === 'completed' ? [...visitChanges, ...trainingChanges] : visitChanges;
  for (const [name, mutate] of changes) {
    test(`marking appointment ${status} rolls back when ${name} before its batch`, async () => {
      const { database, d1 } = programmeAppointmentFixture();
      if (status === 'completed') database.exec("UPDATE trade_crm_appointments SET status='scheduled' WHERE id='appointment-1'");
      let concurrent;
      d1.setBeforeBatch(() => { database.exec(mutate); concurrent = certificateBookingMutationState(database); });
      const response = await crmRoute(d1, access()).PATCH(appointmentStatusRequest(status));
      assert.equal(response.status, 409);
      assert.equal((await response.json()).code, 'CREDITEX_ELIGIBILITY_CHANGED');
      assert.deepEqual(certificateBookingMutationState(database), concurrent);
    });
  }
}

test('office staff can reactivate an appointment for a trained technician without taking installation training', async () => {
  const { database, d1 } = programmeAppointmentFixture();
  database.exec("INSERT INTO trade_team_members (id,owner_uid,member_uid,display_name,capabilities,status) VALUES ('member-c','owner-1','actor-3','Booking staff','[]','active')");
  const response = await crmRoute(d1, access({ memberId: 'member-c', actorUid: 'actor-3', jobScope: 'team' }))
    .PATCH(appointmentStatusRequest('scheduled'));
  assert.equal(response.status, 200);
  assert.equal(appointmentStatusState(database).status, 'scheduled');
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_training_completions WHERE member_id='member-c'").get().count, 0);
});
test('office staff can reactivate but cannot complete a visit when the assigned technician lacks a current pass', async () => {
  const { database, d1 } = programmeAppointmentFixture();
  database.exec("INSERT INTO trade_team_members (id,owner_uid,member_uid,display_name,capabilities,status) VALUES ('member-c','owner-1','actor-3','Booking staff','[]','active')");
  database.exec("UPDATE trade_training_completions SET revoked_at='2026-09-19' WHERE module_id='veu-3' AND member_id='member-b'");
  const route = crmRoute(d1, access({ memberId: 'member-c', actorUid: 'actor-3', jobScope: 'team' }));
  assert.equal((await route.PATCH(appointmentStatusRequest('scheduled'))).status, 200);
  assert.equal(appointmentStatusState(database).status, 'scheduled');
  const before = certificateBookingMutationState(database);
  const response = await route.PATCH(appointmentStatusRequest('completed'));
  assert.equal(response.status, 403);
  assert.equal((await response.json()).code, 'ACTIVITY_TRAINING_REQUIRED');
  assert.deepEqual(certificateBookingMutationState(database), before);
});
for (const jobStage of ['completed','cancelled']) {
  test(`appointment status cannot reactivate an already ${jobStage} job`, async () => {
    const { database, d1 } = programmeAppointmentFixture();
    database.prepare("UPDATE trade_work_orders SET stage=? WHERE id='job-1'").run(jobStage);
    const response = await crmRoute(d1, access()).PATCH(appointmentStatusRequest('scheduled'));
    assert.equal(response.status, 409);
    assert.equal(appointmentStatusState(database).status, 'cancelled');
  });
}


function nationalCertificateBookingFixture(siteState = 'VIC') {
  const f = fixture();
  f.database.exec(`ALTER TABLE trade_crm_appointments ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
    UPDATE trade_accounts SET service_states='["VIC","NSW"]',capabilities='["hot-water"]';
    UPDATE trade_team_members SET service_states='["VIC"]' WHERE id='member-a';`);
  f.database.prepare(`INSERT INTO trade_work_order_compliance_intents
    (id,activity_template_id,work_order_id,installer_uid,status,intent_key,revision,created_at,site_jurisdiction)
    VALUES ('national-intent','sres-ashp','job-1','owner-1','planned','sres-ashp',1,'2026-01-01',?)`).run(siteState);
  return f;
}
function certificateBookingMutationState(database) {
  return {
    job: { ...database.prepare("SELECT * FROM trade_work_orders WHERE id='job-1'").get() },
    appointments: database.prepare('SELECT * FROM trade_crm_appointments ORDER BY id').all().map(row => ({ ...row })),
    events: database.prepare('SELECT * FROM trade_work_order_events ORDER BY id').all().map(row => ({ ...row })),
    sync: database.prepare('SELECT * FROM trade_team_sync_changes ORDER BY sequence').all().map(row => ({ ...row })),
    pushes: database.prepare('SELECT * FROM trade_mobile_push_outbox ORDER BY id').all().map(row => ({ ...row })),
  };
}

async function bookNationalVisit(route, database) {
  const response = await route.POST(appointmentRequest('member-a'));
  const result = await response.json();
  assert.equal(response.status, 201, JSON.stringify(result));
  assert.equal(result.ok, true);
  const visits = database.prepare('SELECT id,status,assignee_member_id FROM trade_crm_appointments').all();
  assert.deepEqual(visits.map(row => ({ ...row })), [{ id: result.id, status: 'scheduled', assignee_member_id: 'member-a' }]);
  return result.id;
}

test('a VIC-only technician can book but cannot complete an NSW national certificate visit', async () => {
  const { database, d1 } = nationalCertificateBookingFixture('NSW');
  try {
    const route = crmRoute(d1, access());
    const id = await bookNationalVisit(route, database);
    const before = certificateBookingMutationState(database);
    const batches = d1.batchCalls;
    const response = await route.PATCH(appointmentStatusRequest('completed', id));
    const result = await response.json();
    assert.equal(response.status, 403);
    assert.equal(result.code, 'MEMBER_SERVICE_REGION_REQUIRED');
    assert.match(result.error, /technician who works in the job location/);
    assert.equal(d1.batchCalls, batches, 'wrong-region completion rejected before any mutation batch');
    assert.deepEqual(certificateBookingMutationState(database), before);
  } finally { database.close(); }
});

test('the same trained VIC-only technician can book and complete a national certificate appointment at a VIC site', async () => {
  const { database, d1 } = nationalCertificateBookingFixture('VIC');
  try {
    const route = crmRoute(d1, access());
    const id = await bookNationalVisit(route, database);
    assert.equal((await route.PATCH(appointmentStatusRequest('completed', id))).status, 200);
    assert.equal(database.prepare('SELECT status FROM trade_crm_appointments WHERE id=?').get(id).status, 'completed');
  } finally { database.close(); }
});

test('a missing national-activity pass allows booking and names the required module when completion is attempted', async () => {
  const { database, d1 } = nationalCertificateBookingFixture('VIC');
  try {
    database.exec("DELETE FROM trade_training_completions WHERE member_id='member-a' AND module_id='sres-ashp'");
    const route = crmRoute(d1, access());
    const id = await bookNationalVisit(route, database);
    const before = certificateBookingMutationState(database);
    const batches = d1.batchCalls;
    const response = await route.PATCH(appointmentStatusRequest('completed', id));
    const result = await response.json();
    const course = certificateTestDependency('creditex-training-curriculum').TRAINING_MODULES.find(item => item.id === 'sres-ashp');
    assert.equal(response.status, 403);
    assert.equal(result.code, 'ACTIVITY_TRAINING_REQUIRED');
    assert.ok(result.error.includes(course.title));
    assert.match(result.error, /Complete training before starting rebate work/);
    assert.match(result.error, /^Change not saved\./);
    assert.match(result.error, /Tasks & training, then My training/);
    assert.deepEqual(result.trainingModules, [{ id: course.id, title: course.title }]);
    assert.equal(d1.batchCalls, batches);
    assert.deepEqual(certificateBookingMutationState(database), before);
  } finally { database.close(); }
});

test('national certificate completion rolls back when technician coverage changes after the initial check', async () => {
  const { database, d1 } = nationalCertificateBookingFixture('VIC');
  try {
    const route = crmRoute(d1, access());
    const id = await bookNationalVisit(route, database);
    const before = certificateBookingMutationState(database);
    d1.setBeforeBatch(() => database.exec(`UPDATE trade_team_members SET service_states='["NSW"]' WHERE id='member-a'`));
    const response = await route.PATCH(appointmentStatusRequest('completed', id));
    assert.equal(response.status, 409);
    assert.deepEqual(certificateBookingMutationState(database), before);
    assert.equal(database.prepare("SELECT service_states FROM trade_team_members WHERE id='member-a'").get().service_states, '["NSW"]', 'the concurrent region update remains saved');
  } finally { database.close(); }
});

function paymentFixture() {
  const f = fixture();
  f.database.exec("CREATE TABLE trade_crm_accounting_documents (firebase_uid TEXT,work_order_id TEXT,document_type TEXT,paid_amount_cents INTEGER);");
  f.database.exec("UPDATE trade_work_orders SET stage='completed',assignee_member_id='member-a'; UPDATE trade_crm_job_details SET invoice_status='issued',invoiced_value_cents=11000,paid_value_cents=0;");
  return f;
}
function paymentRequest(overrides = {}) {
  return new Request("https://example.test/api/trade-crm", {method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({action:"record_invoice_payment",workOrderId:"job-1",expectedRevision:3,paidValueCents:11000,expectedInvoicedValueCents:11000,expectedPaidValueCents:0,expectedInvoiceStatus:"issued",...overrides})});
}
test("customer payment is recorded on completed work without changing compliance or quote", async () => {
  const {database,d1}=paymentFixture();
  const before=database.prepare("SELECT pipeline_stage,quote_status FROM trade_crm_job_details").get();
  const response=await crmRoute(d1,access({canManageInvoices:true})).PATCH(paymentRequest());
  assert.equal(response.status,200,JSON.stringify(await response.json()));
  assert.equal(database.prepare("SELECT stage FROM trade_work_orders").get().stage,"completed");
  assert.deepEqual(database.prepare("SELECT pipeline_stage,quote_status FROM trade_crm_job_details").get(),before);
  assert.deepEqual({...database.prepare("SELECT paid_value_cents,invoice_status FROM trade_crm_job_details").get()},{paid_value_cents:11000,invoice_status:"paid"});
  assert.equal(database.prepare("SELECT count(*) n FROM trade_work_order_events WHERE event_type='invoice_payment_recorded'").get().n,1);
  assert.equal(database.prepare("SELECT revision FROM trade_work_orders").get().revision,4);
});
test("customer partial payment and correcting an unpaid balance are recorded independently", async()=>{
  for(const [paid,status] of [[2500,"part_paid"],[0,"issued"]]) {
    const {database,d1}=paymentFixture();
    assert.equal((await crmRoute(d1,access({isOwner:true})).PATCH(paymentRequest({paidValueCents:paid}))).status,200);
    assert.equal(database.prepare("SELECT invoice_status FROM trade_crm_job_details").get().invoice_status,status);
  }
});
test("customer payment rejects invalid amounts, stale balances and unavailable invoices",async()=>{
  for(const paidValueCents of [-1,0.5,11001,"100",null]) {
    const {d1}=paymentFixture();assert.equal((await crmRoute(d1,access({isOwner:true})).PATCH(paymentRequest({paidValueCents}))).status,400);
  }
  for(const invoiceStatus of ["not_started","draft","void","credited"]) {
    const {database,d1}=paymentFixture();database.prepare("UPDATE trade_crm_job_details SET invoice_status=?").run(invoiceStatus);
    assert.equal((await crmRoute(d1,access({isOwner:true})).PATCH(paymentRequest({expectedInvoiceStatus:invoiceStatus}))).status,400);
  }
  const {d1}=paymentFixture();assert.equal((await crmRoute(d1,access({isOwner:true})).PATCH(paymentRequest({expectedPaidValueCents:100}))).status,409);
});
test("customer payment enforces permissions, business ownership, assignment and customer protection",async()=>{
  for(const scope of [{},{canManageInvoices:true,ownerUid:"other"},{canManageInvoices:true,memberId:"other"}]) {
    const {database,d1}=paymentFixture();const result=await crmRoute(d1,access(scope)).PATCH(paymentRequest());
    assert.ok(result.status===403||result.status===404,result.status);
    assert.equal(database.prepare("SELECT paid_value_cents FROM trade_crm_job_details").get().paid_value_cents,0);
  }
  for(const change of ["UPDATE trade_work_orders SET source_type='opportunity'","UPDATE trade_work_orders SET stage='cancelled'","UPDATE trade_work_orders SET record_status='archived'"]) {
    const {database,d1}=paymentFixture();database.exec(change);const result=await crmRoute(d1,access({isOwner:true})).PATCH(paymentRequest());
    assert.ok(result.status>=400);assert.equal(database.prepare("SELECT paid_value_cents FROM trade_crm_job_details").get().paid_value_cents,0);
  }
});
test("customer payment cannot erase provider-confirmed payment or race an accounting refresh",async()=>{
  const f=paymentFixture();f.database.exec("INSERT INTO trade_crm_accounting_documents VALUES ('owner-1','job-1','invoice',5000)");
  assert.equal((await crmRoute(f.d1,access({isOwner:true})).PATCH(paymentRequest({paidValueCents:0}))).status,400);
  for(const change of ["UPDATE trade_crm_job_details SET paid_value_cents=3000", "UPDATE trade_work_orders SET revision=9", "INSERT INTO trade_crm_accounting_documents VALUES ('owner-1','job-1','invoice',11000)"]) {
    const {database,d1}=paymentFixture();d1.setBeforeBatch(()=>database.exec(change));
    const response=await crmRoute(d1,access({isOwner:true})).PATCH(paymentRequest({paidValueCents:5000}));
    assert.equal(response.status,409);
    assert.equal(database.prepare("SELECT count(*) n FROM trade_work_order_events WHERE event_type='invoice_payment_recorded'").get().n,0);
    assert.equal(database.prepare("SELECT stage FROM trade_work_orders").get().stage,"completed");
  }
});

test('Imported job edits preserve history and only explicit activation clears the operational schedule', async () => {
  const {database,d1}=fixture();
  database.exec("ALTER TABLE trade_crm_service_sites ADD COLUMN created_at TEXT DEFAULT ''; UPDATE trade_work_orders SET source_type='import',stage='imported',scheduled_start='2020-01-01T09:00',scheduled_end='2020-01-01T10:00'; UPDATE trade_crm_job_details SET pipeline_stage='imported';");
  database.prepare(`INSERT INTO trade_crm_appointments VALUES ('job-1:visit','job-1','owner-1','site_visit','Original visit','2020-01-01T09:00','2020-01-01T10:00','','Original worker','imported','Original history','2020','2020')`).run();
  const {PATCH}=crmRoute(d1,access({canManageJobs:true}));
  const request=body=>new Request('https://example.test/api/trade-crm',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({action:'update_job',workOrderId:'job-1',expectedRevision:3,...body})});
  for(const body of [{stage:'completed',pipelineStage:'complete'},{stage:'backlog',pipelineStage:'enquiry'},{stage:'scheduled'}]) {
    assert.equal((await PATCH(request(body))).status,409);
    assert.equal(database.prepare("SELECT stage FROM trade_work_orders").get().stage,'imported');
  }
  assert.equal((await PATCH(request({description:'A useful customer note'}))).status,200);
  assert.equal(database.prepare("SELECT stage FROM trade_work_orders").get().stage,'imported');
  assert.equal(database.prepare("SELECT pipeline_stage FROM trade_crm_job_details").get().pipeline_stage,'imported');
  assert.equal((await PATCH(request({activateImported:true,stage:'backlog',pipelineStage:'enquiry',expectedRevision:4}))).status,200);
  assert.deepEqual({...database.prepare("SELECT stage,scheduled_start,scheduled_end,revision FROM trade_work_orders").get()},{stage:'backlog',scheduled_start:'',scheduled_end:'',revision:5});
  assert.equal(database.prepare("SELECT pipeline_stage FROM trade_crm_job_details").get().pipeline_stage,'enquiry');
  assert.deepEqual({...database.prepare("SELECT status,starts_at,notes FROM trade_crm_appointments").get()},{status:'imported',starts_at:'2020-01-01T09:00',notes:'Original history'});
  assert.equal(database.prepare("SELECT COUNT(*) n FROM trade_work_order_events WHERE event_type='import_activated'").get().n,1);
  assert.ok(database.prepare("SELECT payload FROM trade_mobile_push_outbox").all().every(row=>JSON.parse(row.payload).reason==='sync_required'));
});
