import { installEmptyTradeCrews } from "./helpers/trade-crews-fixture.mjs";
import { installFieldCorrectionFixture } from "./helpers/activity-field-corrections-fixture.mjs";
import { mfaErrorResponse } from "./helpers/admin-response-fixture.mjs";
import { certificateTestDependency, installCreditexTrainingFixture } from "./helpers/creditex-training-fixture.mjs";
import * as activityCompletion from "../src/lib/trade-activity-forms-completion.ts";
import * as fieldCompletionPolicy from "../src/lib/trade-field-completion-policy.ts";
import * as jobCollaboration from "../src/lib/trade-job-collaboration.ts";
import * as tradeJobLifecycle from "../src/lib/trade-job-lifecycle.ts";
import * as messageMediaAccess from "../src/lib/trade-message-media-access.ts";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";

class BoundedJsonRequestError extends Error {
  constructor(code, status) { super(code); this.code = code; this.status = status; }
}

const boundedJsonRequest = {
  BoundedJsonRequestError,
  readBoundedJsonRequest: async (request) => request.json(),
};

const tradeJobLifecycleDependency = {
  ...tradeJobLifecycle,
  tradeJobLifecycleStatusSql: (input) => tradeJobLifecycle.tradeJobLifecycleStatusSql({
    ...input,
    auditOutcomeSql: input.auditOutcomeSql || "NULL",
  }),
};

const source = fs.readFileSync(
  new URL("../src/app/api/trade-team/sync/route.ts", import.meta.url),
  "utf8",
);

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
  let beforeNextBatch = null;
  return {
    prepare(sql) {
      return new TestD1Statement(database, sql);
    },
    injectBeforeNextBatch(callback) {
      beforeNextBatch = callback;
    },
    async batch(statements) {
      if (beforeNextBatch) {
        const callback = beforeNextBatch;
        beforeNextBatch = null;
        callback();
      }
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

const syncHelperModule = { exports: {} };
const syncHelperCode = ts.transpileModule(fs.readFileSync(new URL("../src/lib/trade-team-sync-server.ts", import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
new Function("require", "module", "exports", syncHelperCode)((specifier) => {
  assert.equal(specifier, "./trade-job-collaboration.ts"); return jobCollaboration;
}, syncHelperModule, syncHelperModule.exports);

function loadRoute(mocks) {
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: "src/app/api/trade-team/sync/route.ts",
  }).outputText;
  const moduleRecord = { exports: {} };
  const require = (specifier) => {
    if (Object.hasOwn(mocks, specifier)) return mocks[specifier];
    if (specifier === "@/lib/trade-form-job-progress") return { reconcileTradeFormJobProgress: async () => ({ changed: false, stage: "in_progress", blockers: [] }) };
    if (specifier === "@/lib/trade-job-collaboration") return jobCollaboration;
    if (specifier === "@/lib/trade-message-media-access") return messageMediaAccess;
    if (specifier === "@/lib/trade-field-completion-policy") return fieldCompletionPolicy;
    if (specifier === "@/lib/trade-activity-forms-completion") return activityCompletion;
    if (specifier === "@/lib/trade-job-lifecycle") return tradeJobLifecycleDependency;
    if (specifier === "@/lib/bounded-json-request") {
      return boundedJsonRequest;
    }
    if (certificateTestDependency(specifier)) return certificateTestDependency(specifier);
    throw new Error(`Unexpected module dependency: ${specifier}`);
  };
  new Function("require", "module", "exports", output)(
    require,
    moduleRecord,
    moduleRecord.exports,
  );
  return moduleRecord.exports;
}

function syncDatabase(stage = "in_progress", revision = 5) {
  const database = new DatabaseSync(":memory:");
  installEmptyTradeCrews(database);
  database.exec(fs.readFileSync(new URL("../drizzle/0170_trade_activity_forms.sql", import.meta.url), "utf8"));
  installFieldCorrectionFixture(database);
  database.exec(`
    CREATE TABLE trade_work_orders (
      id text PRIMARY KEY NOT NULL,
      firebase_uid text NOT NULL,
      partner_type text NOT NULL,
      record_status text NOT NULL,
      work_number text NOT NULL DEFAULT '',
      title text NOT NULL DEFAULT '',
      service_category text NOT NULL DEFAULT '',
      site_area text NOT NULL DEFAULT '',
      stage text NOT NULL,
      priority text NOT NULL DEFAULT 'standard',
      scheduled_start text NOT NULL DEFAULT '',
      scheduled_end text NOT NULL DEFAULT '',
      assignee_member_id text NOT NULL DEFAULT 'member-1',
      assignee_label text NOT NULL DEFAULT 'Field technician',
      source_type text NOT NULL DEFAULT 'internal',
      revision integer NOT NULL,
      updated_at text NOT NULL
    );
    CREATE TABLE trade_work_order_compliance_intents (
      id text PRIMARY KEY NOT NULL,
      work_order_id text NOT NULL,
      intent_key text NOT NULL,
      installer_uid text NOT NULL,
      compliance_organisation_id text NOT NULL,
      program_template_id text NOT NULL,
      activity_template_id text NOT NULL,
      program_code text NOT NULL,
      registry_activity_code text NOT NULL,
      planned_start text NOT NULL,
      status text NOT NULL,
      intent_snapshot text NOT NULL,
      compliance_case_id text NOT NULL,
      created_at text NOT NULL
    );
    CREATE TABLE trade_work_order_tasks (
      id text PRIMARY KEY NOT NULL,
      work_order_id text NOT NULL,
      firebase_uid text NOT NULL,
      title text NOT NULL DEFAULT '',
      due_at text NOT NULL DEFAULT '',
      status text NOT NULL,
      completed_at text NOT NULL,
      revision integer NOT NULL,
      updated_at text NOT NULL,
      created_at text NOT NULL DEFAULT ''
    );
    CREATE TABLE trade_job_forms (
      id text PRIMARY KEY NOT NULL,
      work_order_id text NOT NULL,
      firebase_uid text NOT NULL,
      template_key text NOT NULL,
      template_version integer NOT NULL DEFAULT 1,
      template_name text NOT NULL DEFAULT '',
      jurisdiction text NOT NULL DEFAULT 'VIC',
      template_snapshot text NOT NULL,
      status text NOT NULL,
      revision integer NOT NULL,
      answers text NOT NULL,
      completed_by_uid text NOT NULL,
      completed_at text NOT NULL,
      updated_at text NOT NULL,
      created_at text NOT NULL DEFAULT ''
    );
    CREATE TABLE trade_crm_job_notes (
      id text PRIMARY KEY NOT NULL,
      work_order_id text NOT NULL,
      firebase_uid text NOT NULL,
      note_type text NOT NULL,
      issue_status text NOT NULL
    );
    CREATE TABLE trade_crm_job_plans (
      id text PRIMARY KEY NOT NULL,
      work_order_id text NOT NULL,
      firebase_uid text NOT NULL,
      status text NOT NULL DEFAULT 'active',
      completed_at text NOT NULL DEFAULT '',
      updated_at text NOT NULL DEFAULT ''
    );
    CREATE TABLE trade_crm_job_plan_phases (
      id text PRIMARY KEY NOT NULL,
      job_plan_id text NOT NULL,
      firebase_uid text NOT NULL,
      status text NOT NULL,
      completed_at text NOT NULL,
      updated_at text NOT NULL
    );
    CREATE TABLE trade_crm_job_plan_requirements (
      id text PRIMARY KEY NOT NULL,
      job_plan_id text NOT NULL,
      firebase_uid text NOT NULL,
      status text NOT NULL
    );
    CREATE TABLE trade_crm_photo_requests (
      id text PRIMARY KEY NOT NULL,
      work_order_id text NOT NULL,
      firebase_uid text NOT NULL,
      revision integer NOT NULL,
      requirements text NOT NULL,
      status text NOT NULL
    );
    CREATE TABLE trade_crm_job_media (
      id text PRIMARY KEY NOT NULL,
      work_order_id text NOT NULL,
      firebase_uid text NOT NULL,
      photo_request_id text NOT NULL,
      photo_requirement_id text NOT NULL,
      source text NOT NULL,
      category text NOT NULL DEFAULT '',
      file_name text NOT NULL DEFAULT '',
      content_type text NOT NULL DEFAULT '',
      size_bytes integer NOT NULL DEFAULT 0,
      caption text NOT NULL DEFAULT '',
      created_at text NOT NULL
    );
    CREATE TABLE trade_crm_photo_requirement_reviews (
      id text PRIMARY KEY NOT NULL,
      photo_request_id text NOT NULL,
      work_order_id text NOT NULL,
      firebase_uid text NOT NULL,
      request_revision integer NOT NULL,
      review_revision integer NOT NULL,
      photo_requirement_id text NOT NULL,
      status text NOT NULL,
      reason_code text NOT NULL,
      guidance text NOT NULL,
      reviewed_upload_count integer NOT NULL,
      created_at text NOT NULL
    );
    CREATE TABLE trade_crm_photo_request_completions (
      id text PRIMARY KEY NOT NULL,
      photo_request_id text NOT NULL,
      work_order_id text NOT NULL,
      firebase_uid text NOT NULL,
      request_revision integer NOT NULL,
      completion_revision integer NOT NULL,
      checklist_version text NOT NULL,
      evidence_key text NOT NULL,
      required_count integer NOT NULL,
      supplied_count integer NOT NULL,
      completed_at text NOT NULL
    );
    CREATE TABLE trade_crm_appointments (
      id text PRIMARY KEY NOT NULL,
      assignee_member_id text NOT NULL DEFAULT 'member-1',
      work_order_id text NOT NULL,
      firebase_uid text NOT NULL,
      status text NOT NULL,
      starts_at text NOT NULL,
      ends_at text NOT NULL DEFAULT '',
      travel_started_at text NOT NULL DEFAULT '',
      arrived_at text NOT NULL DEFAULT '',
      work_started_at text NOT NULL DEFAULT '',
      completed_at text NOT NULL DEFAULT '',
      last_transition_by_uid text NOT NULL DEFAULT '',
      revision integer NOT NULL,
      updated_at text NOT NULL
    );
    CREATE TABLE trade_crm_job_details (
      id text PRIMARY KEY NOT NULL,
      work_order_id text NOT NULL,
      firebase_uid text NOT NULL,
      customer_source text NOT NULL DEFAULT 'internal',
      description text NOT NULL DEFAULT '',
      crm_customer_id text NOT NULL DEFAULT '',
      service_site_id text NOT NULL DEFAULT '',
      pipeline_stage text NOT NULL,
      updated_at text NOT NULL
    );
    CREATE TABLE trade_crm_customers (
      id text PRIMARY KEY NOT NULL,
      firebase_uid text NOT NULL,
      record_status text NOT NULL,
      business_name text NOT NULL,
      first_name text NOT NULL,
      last_name text NOT NULL,
      phone text NOT NULL
    );
    CREATE TABLE trade_crm_service_sites (
      id text PRIMARY KEY NOT NULL,
      firebase_uid text NOT NULL,
      record_status text NOT NULL DEFAULT 'active',
      site_label text NOT NULL,
      address_line_1 text NOT NULL,
      address_line_2 text NOT NULL,
      suburb text NOT NULL,
      address_state text NOT NULL,
      postcode text NOT NULL
    );
    CREATE TABLE trade_crm_customer_contacts (
      id text PRIMARY KEY NOT NULL,
      firebase_uid text NOT NULL,
      record_status text NOT NULL,
      phone text NOT NULL
    );
    CREATE TABLE trade_crm_site_contacts (
      id text PRIMARY KEY NOT NULL,
      service_site_id text NOT NULL,
      customer_contact_id text NOT NULL,
      firebase_uid text NOT NULL,
      record_status text NOT NULL,
      is_primary integer NOT NULL,
      created_at text NOT NULL
    );
    CREATE TABLE compliance_activity_versions (
      id text PRIMARY KEY NOT NULL,
      activity_key text NOT NULL,
      registry_activity_code text NOT NULL,
      title text NOT NULL
    );
    CREATE TABLE compliance_evidence_policy_versions (
      id text PRIMARY KEY NOT NULL,
      activity_version_id text NOT NULL,
      organisation_id text NOT NULL
    );
    CREATE TABLE compliance_evidence_requirements (
      id text PRIMARY KEY NOT NULL,
      organisation_id text NOT NULL,
      policy_version_id text NOT NULL,
      requirement_code text NOT NULL,
      title text NOT NULL,
      description text NOT NULL,
      evidence_type text NOT NULL,
      capture_timing text NOT NULL,
      minimum_count integer NOT NULL,
      maximum_count integer NOT NULL,
      original_required integer NOT NULL,
      metadata_required integer NOT NULL,
      gps_required integer NOT NULL,
      date_stamp_required integer NOT NULL,
      installer_signature_required integer NOT NULL,
      customer_signature_required integer NOT NULL,
      allowed_content_types text NOT NULL,
      condition_snapshot text NOT NULL,
      field_schema text NOT NULL,
      sort_order integer NOT NULL
    );
    CREATE TABLE compliance_cases (
      id text PRIMARY KEY NOT NULL,
      case_number text NOT NULL,
      organisation_id text NOT NULL,
      work_order_id text NOT NULL,
      compliance_intent_id text NOT NULL DEFAULT '',
      installer_uid text NOT NULL,
      activity_version_id text NOT NULL,
      evidence_policy_version_id text NOT NULL,
      status text NOT NULL,
      evidence_status text NOT NULL,
      revision integer NOT NULL,
      updated_at text NOT NULL
    );
    CREATE TABLE compliance_case_decisions (
      id text PRIMARY KEY NOT NULL,
      organisation_id text NOT NULL,
      case_id text NOT NULL,
      decision_type text NOT NULL,
      outcome text NOT NULL,
      decided_at text NOT NULL,
      created_at text NOT NULL
    );
    CREATE TABLE compliance_submission_batch_items (
      id text PRIMARY KEY NOT NULL,
      organisation_id text NOT NULL,
      case_id text NOT NULL,
      status text NOT NULL,
      updated_at text NOT NULL
    );
    CREATE TABLE compliance_submission_responses (
      id text PRIMARY KEY NOT NULL,
      organisation_id text NOT NULL,
      batch_item_id text NOT NULL,
      response_type text NOT NULL,
      occurred_at text NOT NULL,
      created_at text NOT NULL
    );
    CREATE TABLE compliance_activity_work_pack_instances (
      id text PRIMARY KEY NOT NULL,
      organisation_id text NOT NULL,
      compliance_case_id text NOT NULL,
      work_order_id text NOT NULL,
      compliance_intent_id text NOT NULL,
      instance_key text NOT NULL,
      work_pack_version_id text NOT NULL,
      revision integer NOT NULL,
      status text NOT NULL
    );
    CREATE TABLE compliance_activity_work_pack_final_records (
      id text PRIMARY KEY NOT NULL,
      organisation_id text NOT NULL,
      instance_key text NOT NULL,
      case_instance_id text NOT NULL,
      work_pack_version_id text NOT NULL
    );
    CREATE TABLE compliance_case_evidence (
      id text PRIMARY KEY NOT NULL,
      organisation_id text NOT NULL,
      case_id text NOT NULL,
      requirement_id text NOT NULL,
      status text NOT NULL,
      original_sha256 text NOT NULL,
      supersedes_evidence_id text NOT NULL DEFAULT ''
    );
    CREATE TABLE trade_rental_inspections (
      id text PRIMARY KEY NOT NULL,
      work_order_id text NOT NULL,
      firebase_uid text NOT NULL,
      inspection_number text NOT NULL DEFAULT '',
      status text NOT NULL DEFAULT 'draft',
      template_key text NOT NULL DEFAULT 'vic-rental-minimum-standards',
      template_version integer NOT NULL DEFAULT 1,
      rules_effective_from text NOT NULL DEFAULT '2026-06-30',
      module_selection_snapshot text NOT NULL DEFAULT '["minimum_standards"]',
      selected_modules_snapshot text,
      assessor_member_id text NOT NULL DEFAULT '',
      revision integer NOT NULL DEFAULT 1,
      issued_report_id text NOT NULL DEFAULT '',
      issued_at text NOT NULL DEFAULT '',
      updated_at text NOT NULL DEFAULT ''
    );
    CREATE TABLE trade_rental_inspection_modules (
      id text PRIMARY KEY NOT NULL,
      inspection_id text NOT NULL,
      firebase_uid text NOT NULL,
      status text NOT NULL DEFAULT 'not_started'
    );
    CREATE TABLE trade_rental_inspection_items (
      id text PRIMARY KEY NOT NULL,
      inspection_id text NOT NULL,
      firebase_uid text NOT NULL
    );
    CREATE TABLE trade_rental_evidence_links (
      id text PRIMARY KEY NOT NULL,
      inspection_id text NOT NULL,
      firebase_uid text NOT NULL,
      status text NOT NULL DEFAULT 'active'
    );
    CREATE TABLE trade_offline_actions (
      id text PRIMARY KEY NOT NULL,
      owner_uid text NOT NULL,
      actor_uid text NOT NULL,
      member_id text NOT NULL,
      device_id text NOT NULL,
      client_action_id text NOT NULL,
      payload_hash text NOT NULL,
      action_type text NOT NULL,
      entity_type text NOT NULL,
      entity_id text NOT NULL,
      base_revision integer NOT NULL,
      result_revision integer NOT NULL,
      status text NOT NULL,
      lease_until text NOT NULL,
      error_code text NOT NULL,
      created_at text NOT NULL,
      updated_at text NOT NULL,
      UNIQUE (owner_uid, client_action_id)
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
  `);
  database.exec(fs.readFileSync(
    new URL("../drizzle/0173_trade_activity_customer_document_delivery.sql", import.meta.url),
    "utf8",
  ));
  database.exec(fs.readFileSync(new URL("../drizzle/0256_trade_veu_electrical_assessments.sql", import.meta.url), "utf8"));
  database.exec(fs.readFileSync(new URL("../drizzle/0266_trade_job_form_history.sql", import.meta.url), "utf8"));
  database.exec(fs.readFileSync(new URL("../drizzle/0262_trade_official_safety_checks.sql", import.meta.url), "utf8"));
  database.prepare(`INSERT INTO trade_work_orders
    (id, firebase_uid, partner_type, record_status, stage, revision, updated_at)
    VALUES ('job-1', 'owner-1', 'installer', 'active', ?, ?, 'initial')`)
    .run(stage, revision);
  database.prepare(`INSERT INTO trade_work_order_tasks
    (id, work_order_id, firebase_uid, status, completed_at, revision, updated_at)
    VALUES ('task-1', 'job-1', 'owner-1', 'pending', '', 2, 'initial')`)
    .run();
  database.prepare(`INSERT INTO trade_job_forms
    (id, work_order_id, firebase_uid, template_key, template_snapshot,
     status, revision, answers, completed_by_uid, completed_at, updated_at)
    VALUES ('form-1', 'job-1', 'owner-1', 'field-form',
      '{"name":"Field form","fields":[]}', 'draft', 1, '{}', '', '', 'initial')`)
    .run();
  installCreditexTrainingFixture(database, { qualified: false });
  database.exec("ALTER TABLE trade_team_members ADD COLUMN can_view_field_evidence INTEGER NOT NULL DEFAULT 1");
  database.exec("ALTER TABLE trade_team_members ADD COLUMN can_manage_jobs INTEGER NOT NULL DEFAULT 1; ALTER TABLE trade_team_members ADD COLUMN job_scope TEXT NOT NULL DEFAULT 'own'");
  database.exec("INSERT INTO trade_accounts(firebase_uid,abn,business_name) VALUES ('owner-1','53004085616','Training fixture Pty Ltd'); INSERT INTO trade_team_members(id,owner_uid,member_uid,status) VALUES ('member-1','owner-1','actor-1','active')");
  installCreditexTrainingFixture(database);
  return database;
}

function routeHarness(database, { assigned = true, workPacks = [], memberId = "member-1", formProgress, accessPatch = {}, verifyDevice } = {}) {
  const d1 = testD1(database);
  const workPackCalls = [];
  const workPackMutationCalls = [];
  const access = {
    ownerUid: "owner-1",
    actorUid: "actor-1",
    memberId,
    displayName: "Field technician",
    isOwner: false,
    jobScope: "own",
    canManageJobs: true,
    canViewFieldEvidence: true,
    canManageFieldEvidence: true,
    ...accessPatch,
  };
  const route = loadRoute({
    ...(formProgress ? { "@/lib/trade-form-job-progress": { reconcileTradeFormJobProgress: formProgress } } : {}),
    "../../../../../db": { getD1: () => d1 },
    "@/lib/admin-server": { mfaErrorResponse,
      adminJson: (body, status = 200) => Response.json(body, { status }),
      cleanAdminText: (value, maximum) => (
        typeof value === "string" ? value.trim().slice(0, maximum) : ""
      ),
      sameOrigin: () => true,
    },
    "@/lib/trade-team-server": {
      assignedJob: async (_access, workOrderId) => {
        if (!assigned) throw new Error("JOB_NOT_ASSIGNED");
        const row = database.prepare(`SELECT revision, assignee_member_id FROM trade_work_orders
          WHERE id = ? AND firebase_uid = ? AND record_status = 'active'`)
          .get(workOrderId, access.ownerUid);
        if (!row) throw new Error("JOB_NOT_FOUND");
        return {
          revision: Number(row.revision),
          assignee_member_id: row.assignee_member_id,
          source_type: "internal",
          source_reference: "",
        };
      },
      requireInstallerTeamAccess: async () => access,
    },
    "@/lib/trade-team-sync-server": syncHelperModule.exports,
    "@/lib/trade-mobile-server": {
      mobileAppPolicy: () => ({ contractVersion: 3 }),
      mobileErrorResponse: () => null,
      MOBILE_CLIENT_ID_PATTERN: /^[A-Za-z0-9][A-Za-z0-9._:-]{7,119}$/,
      MOBILE_CONTRACT_VERSION: 3,
      requireRegisteredMobileDevice: verifyDevice ?? (async () => ({
        deviceId: "device-001",
        deviceName: "Field phone",
        platform: "ios",
      })),
    },
    "@/lib/trade-form-library.mjs": {
      normalizeTradeFormAnswers: () => ({}),
      tradeFormCompletion: () => ({ ready: true, missing: [] }),
    },
    "@/lib/trade-activity-forms-library": {
      activityConsumerDocuments: () => [],
    },
    "@/lib/asset-lifecycle.mjs": {
      addMonthsToIsoDate: (value) => value,
    },
    "@/lib/photo-request-review": {
      photoRequestEvidenceKey: async (input) => [
        input.requestId,
        input.requestRevision,
        input.checklistVersion,
        ...[...input.mediaIds].sort(),
      ].join("|"),
    },
    "@/lib/trade-photo-requests": {
      normalisePhotoRequirements: (value) => value,
    },
    "@/lib/creditex-activity-work-pack-server": {
      CreditexActivityWorkPackServerError: class extends Error {
        constructor(code, status, message) {
          super(message);
          this.code = code;
          this.status = status;
        }
      },
      listAssignedCreditexActivityWorkPacks: async (_database, input) => {
        workPackCalls.push(input);
        return workPacks;
      },
      loadAssignedCreditexActivityWorkPack: async (_database, input) => (
        workPacks.find((pack) => pack.instance.id === input.caseInstanceId) || {
          instance: {
            id: input.caseInstanceId,
            workOrderId: "job-1",
            revision: 2,
            responseSha256: `sha256:${"a".repeat(64)}`,
          },
        }
      ),
      commitAssignedCreditexActivityWorkPack: async (_database, input) => {
        workPackMutationCalls.push({ action: "commit", input });
        return {
          status: "applied",
          action: "work_pack_commit",
          projection: {
            instance: {
              id: input.caseInstanceId,
              revision: 3,
              responseSha256: `sha256:${"b".repeat(64)}`,
            },
          },
        };
      },
      prepareAssignedCreditexActivityWorkPackSigning: async (_database, input) => {
        workPackMutationCalls.push({ action: "prepare", input });
        return {
          status: "applied",
          action: "work_pack_prepare_signing",
          projection: {
            instance: {
              id: input.caseInstanceId,
              revision: 3,
              responseSha256: `sha256:${"c".repeat(64)}`,
            },
          },
        };
      },
      captureAssignedCreditexActivityWorkPackSignatures: async (_database, input) => {
        workPackMutationCalls.push({ action: "capture", input });
        return {
          status: "applied",
          action: "work_pack_capture_signatures",
          projection: {
            instance: {
              id: input.caseInstanceId,
              revision: 3,
              responseSha256: input.expectedResponseSha256,
            },
          },
        };
      },
      updateAssignedCreditexActivityWorkPackCustomerContext: async (_database, input) => {
        workPackMutationCalls.push({ action: "customer", input });
        return {
          status: "applied",
          action: "work_pack_update_customer_context",
          projection: {
            instance: {
              id: input.caseInstanceId,
              revision: 3,
              responseSha256: `sha256:${"d".repeat(64)}`,
            },
          },
        };
      },
      finaliseAssignedCreditexActivityWorkPack: async (_database, input) => {
        workPackMutationCalls.push({ action: "finalize", input });
        return {
          status: "applied",
          action: "work_pack_finalize",
          projection: {
            instance: {
              id: input.caseInstanceId,
              revision: 4,
              responseSha256: input.expectedResponseSha256,
            },
          },
        };
      },
    },
    "@/lib/creditex-work-pack-schema-guards": {
      ensureCreditexWorkPackSchemaGuards: async () => {},
    },
    "@/lib/creditex-compliance-server": {
      reconcileReadyPlannedComplianceWorkPacks: async () => [],
    },
  });
  return { route, d1, workPackCalls, workPackMutationCalls };
}

function seedReadyPhotoProof(database) {
  const requirements = JSON.stringify([{
    id: "photo-required",
    label: "Installed unit",
    required: true,
  }]);
  database.prepare(`INSERT INTO trade_crm_photo_requests
    (id, work_order_id, firebase_uid, revision, requirements, status)
    VALUES ('photo-request-1', 'job-1', 'owner-1', 1, ?, 'completed')`)
    .run(requirements);
  database.prepare(`INSERT INTO trade_crm_job_media
    (id, work_order_id, firebase_uid, photo_request_id,
     photo_requirement_id, source, created_at)
    VALUES ('photo-media-1', 'job-1', 'owner-1', 'photo-request-1',
      'photo-required', 'customer_request', '2026-08-01T00:00:00.000Z')`)
    .run();
  database.prepare(`INSERT INTO trade_crm_photo_requirement_reviews
    (id, photo_request_id, work_order_id, firebase_uid, request_revision,
     review_revision, photo_requirement_id, status, reason_code, guidance,
     reviewed_upload_count, created_at)
    VALUES ('photo-review-1', 'photo-request-1', 'job-1', 'owner-1', 1,
      1, 'photo-required', 'accepted', '', '', 1,
      '2026-08-01T00:01:00.000Z')`)
    .run();
  database.prepare(`INSERT INTO trade_crm_photo_request_completions
    (id, photo_request_id, work_order_id, firebase_uid, request_revision,
     completion_revision, checklist_version, evidence_key, required_count,
     supplied_count, completed_at)
    VALUES ('photo-completion-1', 'photo-request-1', 'job-1', 'owner-1', 1,
      1, 'checklist-1',
      'photo-request-1|1|checklist-1|photo-media-1', 1, 1,
      '2026-08-01T00:02:00.000Z')`)
    .run();
}

function prepareFinishableJob(database) {
  database.prepare("DELETE FROM trade_work_order_tasks").run();
  database.prepare("DELETE FROM trade_job_forms").run();
  database.prepare(`INSERT INTO trade_crm_appointments
    (id, work_order_id, firebase_uid, status, starts_at,
     travel_started_at, arrived_at, work_started_at, completed_at,
     last_transition_by_uid, revision, updated_at)
    VALUES ('appointment-1', 'job-1', 'owner-1', 'in_progress',
      '2026-08-01T00:00:00.000Z', '', '', '2026-08-01T00:10:00.000Z',
      '', 'actor-1', 1, 'initial')`)
    .run();
  seedReadyPhotoProof(database);
}

function seedComplianceIntent(database, {
  id = "intent-1",
  workOrderId = "job-1",
  installerUid = "owner-1",
  complianceOrganisationId = "org-veec",
  programTemplateId = "program-veu",
  programCode = "VEU",
  programName = "Victorian Energy Upgrades",
  activityTemplateId = "veu-6",
  activityCode = "6",
  activityTitle = "High-efficiency space conditioning",
  plannedStart = "2026-08-20T00:00:00.000Z",
  status = "planned",
  complianceCaseId = "",
} = {}) {
  const snapshot = JSON.stringify({
    contract: "tlink-creditex-job-intent-v1",
    plannedStart,
    program: {
      templateId: programTemplateId,
      programCode,
      name: programName,
    },
    activity: {
      templateId: activityTemplateId,
      activityKey: `${programCode}_${activityCode}`,
      registryActivityCode: activityCode,
      title: activityTitle,
    },
    governance: {
      state: "setup_required",
      message: "Creditex must resolve and publish the exact governed field pack.",
    },
  });
  database.prepare(`INSERT INTO trade_work_order_compliance_intents
    (id, work_order_id, intent_key, installer_uid,
     compliance_organisation_id, program_template_id, activity_template_id,
     program_code, registry_activity_code, planned_start, status,
     intent_snapshot, compliance_case_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(
      id,
      workOrderId,
      id,
      installerUid,
      complianceOrganisationId,
      programTemplateId,
      activityTemplateId,
      programCode,
      activityCode,
      plannedStart,
      status,
      snapshot,
      complianceCaseId,
      "2026-08-01T00:00:00.000Z",
    );
}

function seedLinkedWorkPack(database, {
  intentId = "intent-linked-pack",
  caseId = "case-linked-pack",
  organisationId = "org-veec",
  status = "in_progress",
  revision = 1,
  withFinalRecord = status === "completed",
} = {}) {
  if (!database.prepare(`SELECT 1 found FROM trade_work_order_compliance_intents
    WHERE id = ?`).get(intentId)) {
    seedComplianceIntent(database, {
      id: intentId,
      complianceOrganisationId: organisationId,
      status: "case_linked",
      complianceCaseId: caseId,
    });
  }
  if (!database.prepare("SELECT 1 found FROM compliance_cases WHERE id = ?").get(caseId)) {
    database.prepare(`INSERT INTO compliance_cases
      (id, case_number, organisation_id, work_order_id, compliance_intent_id,
       installer_uid, activity_version_id, evidence_policy_version_id, status,
       evidence_status, revision, updated_at)
      VALUES (?, ?, ?, 'job-1', ?, 'owner-1', 'activity-linked-pack',
        'policy-linked-pack', 'draft', 'in_progress', 1,
        '2026-08-01T00:00:00.000Z')`)
      .run(caseId, `CASE-${intentId}`, organisationId, intentId);
  }
  const caseInstanceId = `${caseId}-pack-${revision}`;
  const instanceKey = `${caseId}-pack`;
  const workPackVersionId = `version-${caseId}`;
  database.prepare(`INSERT INTO compliance_activity_work_pack_instances
    (id, organisation_id, compliance_case_id, work_order_id,
     compliance_intent_id, instance_key, work_pack_version_id, revision, status)
    VALUES (?, ?, ?, 'job-1', ?, ?, ?, ?, ?)`)
    .run(
      caseInstanceId,
      organisationId,
      caseId,
      intentId,
      instanceKey,
      workPackVersionId,
      revision,
      status,
    );
  if (withFinalRecord) {
    database.prepare(`INSERT INTO compliance_activity_work_pack_final_records
      (id, organisation_id, instance_key, case_instance_id, work_pack_version_id)
      VALUES (?, ?, ?, ?, ?)`)
      .run(
        `final-${caseInstanceId}`,
        organisationId,
        instanceKey,
        caseInstanceId,
        workPackVersionId,
      );
  }
}

function seedGovernedComplianceCases(database) {
  const activities = [
    ["activity-stc", "SRES_HEAT_PUMP", "STC", "Heat-pump water heater"],
    ["activity-veec", "VEU_HOT_WATER", "1", "Victorian hot-water upgrade"],
    ["activity-foreign", "FOREIGN_ACTIVITY", "FOREIGN", "Foreign tenant activity"],
  ];
  const policies = [
    ["policy-stc", "activity-stc", "org-stc"],
    ["policy-veec", "activity-veec", "org-veec"],
    ["policy-foreign", "activity-foreign", "org-foreign"],
  ];
  const requirements = [
    ["requirement-stc", "org-stc", "policy-stc", "STC_INSTALLED_UNIT", "Installed unit"],
    ["requirement-veec", "org-veec", "policy-veec", "VEEC_DECOMMISSION", "Decommissioned unit"],
    ["requirement-foreign", "org-foreign", "policy-foreign", "FOREIGN_PROOF", "Foreign proof"],
  ];
  const cases = [
    ["case-stc", "STC-001", "org-stc", "intent-linked", "owner-1", "activity-stc", "policy-stc"],
    ["case-veec", "VEEC-001", "org-veec", "", "owner-1", "activity-veec", "policy-veec"],
    ["case-foreign", "FOREIGN-001", "org-foreign", "", "owner-2", "activity-foreign", "policy-foreign"],
  ];
  const insertActivity = database.prepare(`INSERT INTO compliance_activity_versions
    (id, activity_key, registry_activity_code, title) VALUES (?, ?, ?, ?)`);
  for (const row of activities) insertActivity.run(...row);
  const insertPolicy = database.prepare(`INSERT INTO compliance_evidence_policy_versions
    (id, activity_version_id, organisation_id) VALUES (?, ?, ?)`);
  for (const row of policies) insertPolicy.run(...row);
  const insertRequirement = database.prepare(`INSERT INTO compliance_evidence_requirements
    (id, organisation_id, policy_version_id, requirement_code, title,
     description, evidence_type, capture_timing, minimum_count, maximum_count,
     original_required, metadata_required, gps_required, date_stamp_required,
     installer_signature_required, customer_signature_required,
     allowed_content_types, condition_snapshot, field_schema, sort_order)
    VALUES (?, ?, ?, ?, ?, '', 'photo', 'any', 1, 1, 0, 0, 0, 0, 0, 0,
      '["image/jpeg"]', '{}', '{}', 1)`);
  for (const row of requirements) insertRequirement.run(...row);
  const insertCase = database.prepare(`INSERT INTO compliance_cases
    (id, case_number, organisation_id, compliance_intent_id, work_order_id, installer_uid,
     activity_version_id, evidence_policy_version_id, status, evidence_status,
     revision, updated_at)
    VALUES (?, ?, ?, ?, 'job-1', ?, ?, ?, 'draft', 'in_progress', 1,
      '2026-08-01T00:00:00.000Z')`);
  for (const row of cases) insertCase.run(...row);
  database.prepare(`INSERT INTO compliance_case_evidence
    (id, organisation_id, case_id, requirement_id, status, original_sha256)
    VALUES ('evidence-stc', 'org-stc', 'case-stc', 'requirement-stc',
      'received', 'hash-stc')`).run();
}

async function bootstrap(route) {
  const response = await route.GET(new Request(
    "https://app.example/api/trade-team/sync?deviceId=device-001&platform=ios&appVersion=1.0.0",
  ));
  return { response, payload: await response.json() };
}

async function changesSince(route, cursor, includeSafetyPreview = false) {
  const response = await route.GET(new Request(
    `https://app.example/api/trade-team/sync?deviceId=device-001&platform=ios&appVersion=1.0.0&cursor=${encodeURIComponent(cursor)}`
      + (includeSafetyPreview ? "&includeSafetyPreview=1" : ""),
  ));
  return { response, payload: await response.json() };
}

async function postActions(route, actions) {
  const response = await route.POST(new Request(
    "https://app.example/api/trade-team/sync",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        deviceId: "device-001",
        platform: "ios",
        appVersion: "1.0.0",
        actions,
      }),
    },
  ));
  return { response, payload: await response.json() };
}

test("offline form progress runs once after all successful action receipts apply and never for a conflict", async () => {
  const database = syncDatabase("in_progress", 5);
  const calls = [];
  const { route } = routeHarness(database, { formProgress: async (access, workOrderId) => {
    calls.push(workOrderId);
    assert.equal(access.memberId, "member-1");
    assert.deepEqual(database.prepare("SELECT status FROM trade_offline_actions ORDER BY client_action_id").all().map(row => row.status), ["applied", "applied"]);
    assert.equal(database.prepare("SELECT status FROM trade_job_forms WHERE id='form-1'").get().status, "complete");
    assert.equal(database.prepare("SELECT status FROM trade_work_order_tasks WHERE id='task-1'").get().status, "done");
    return { changed: false, stage: "in_progress", blockers: [] };
  } });
  try {
    const response = await postActions(route, [
      { clientActionId: "progress-form-save", type: "save_job_form", workOrderId: "job-1", formId: "form-1", baseRevision: 1, answers: {}, complete: true },
      { clientActionId: "progress-task-done", type: "set_task_status", workOrderId: "job-1", taskId: "task-1", baseRevision: 2, status: "done" },
    ]);
    assert.equal(response.payload.accepted, 2);
    assert.deepEqual(calls, ["job-1"]);
    const stale = await postActions(route, [{ clientActionId: "progress-task-stale", type: "set_task_status", workOrderId: "job-1", taskId: "task-1", baseRevision: 1, status: "pending" }]);
    assert.equal(stale.payload.conflicts, 1);
    assert.deepEqual(calls, ["job-1"]);
  } finally { database.close(); }
});

test("revoking field visibility blocks downloads and queued offline changes even with stale edit access", async t => {
  const database = syncDatabase();
  t.after(() => database.close());
  const { route } = routeHarness(database, { accessPatch: { canViewFieldEvidence: false } });
  for (const result of [
    await bootstrap(route),
    await changesSince(route, "v1:0"),
    await postActions(route, [{ clientActionId: "stale-field-save", type: "save_job_form",
      workOrderId: "job-1", formId: "form-1", baseRevision: 1, answers: {}, complete: true }]),
  ]) {
    assert.equal(result.response.status, 403);
    assert.equal(result.payload.ok, false);
    assert.doesNotMatch(JSON.stringify(result.payload), /job-1|form-1/);
  }
  assert.equal(database.prepare("SELECT status FROM trade_job_forms WHERE id='form-1'").get().status, "draft");
  assert.equal(database.prepare("SELECT COUNT(*) n FROM trade_offline_actions").get().n, 0);
});

test("rental report actions require current edit and report grants as well as assignment", async t => {
  const database = syncDatabase();
  t.after(() => database.close());
  database.exec(`INSERT INTO trade_rental_inspections (id, work_order_id, firebase_uid, assessor_member_id)
    VALUES ('inspection-1','job-1','owner-1','member-1')`);
  for (const [canManageFieldEvidence, canRunReports] of [[true, true], [false, true], [true, false]]) {
    const { route } = routeHarness(database, { accessPatch: { canManageFieldEvidence, canRunReports } });
    const { payload } = await bootstrap(route);
    assert.deepEqual(payload.changes[0].entity.rentalInspection.permissions, {
      canEdit: canManageFieldEvidence, canIssue: canManageFieldEvidence && canRunReports,
    });
  }
});

function safetyCheckFixture(db) {
  db.exec(fs.readFileSync(new URL("../drizzle/0264_trade_electrical_visual.sql", import.meta.url), "utf8"));
  const insert = db.prepare(`INSERT INTO trade_safety_checks
    (id,owner_uid,work_order_id,kind,revision,status,payload,payload_sha256,actor_uid,created_at,updated_at,instance)
    VALUES (?,?,?,?,1,'draft',?,?,'staff','now','now',?)`);
  return function add(id, kind, instance = 1, workOrderId = "job-1", ownerUid = "owner-1", amendment) {
    const payload = { id, kind, workOrderId, ownerUid, recordNumber: "TEST-" + id, revision: 1, status: "draft",
      completedAt: "", amendment, evidence: ["private.jpg"], answers: { secret: "excluded" } };
    insert.run(id, ownerUid, workOrderId, kind, JSON.stringify(payload), "0".repeat(64), instance);
  };
}

test("synced safety buttons match assigned active forms on bootstrap and unchanged cursors", async t => {
  const db = syncDatabase();
  t.after(() => db.close());
  const add = safetyCheckFixture(db);
  db.exec(`INSERT INTO trade_work_orders (id,firebase_uid,partner_type,record_status,stage,revision,updated_at,assignee_member_id)
    VALUES ('unassigned','owner-1','installer','active','scheduled',1,'now','other-member')`);
  add("old", "gas");
  add("gas", "gas", 2, "job-1", "owner-1", { number: 1, sourceId: "old" });
  add("visual", "electrical_visual");
  add("testing", "electrical");
  add("deleted", "electrical", 2);
  add("foreign", "gas", 1, "job-1", "owner-2");
  add("hidden", "gas", 1, "unassigned");
  db.exec("INSERT INTO trade_job_form_removals VALUES ('owner-1','job-1','safety:deleted','staff','now')");
  const { route } = routeHarness(db);
  assert.equal((await bootstrap(route)).payload.safetyChecks, undefined);
  const request = async (cursor = "") => {
    const response = await route.GET(new Request(
      "https://app.example/api/trade-team/sync?deviceId=device-001&platform=android&appVersion=1.3.3&includeSafetyPreview=1" + cursor));
    assert.equal(response.status, 200);
    return response.json();
  };
  const initial = await request();
  const delta = await request("&cursor=" + encodeURIComponent(initial.nextCursor));
  const expected = ["gas", "testing", "visual"].map((id, i) => ({
    id, workOrderId: "job-1", recordNumber: "TEST-" + id, versionNumber: i ? 1 : 2,
    kind: ["gas", "electrical", "electrical_visual"][i], status: "draft",
  }));
  assert.deepEqual(initial.safetyChecks, expected);
  assert.deepEqual(delta.safetyChecks, expected);
  assert.deepEqual(delta.changes, []);
});

test("unchanged deltas reconcile the ledger and skip job, companion and work-pack reads", async t => {
  const db = syncDatabase();
  t.after(() => db.close());
  const verifyDevice = t.mock.fn(async () => ({ platform: "ios" }));
  const { route, d1, workPackCalls } = routeHarness(db, { verifyDevice });
  const queries = t.mock.method(d1, "prepare").mock;
  const cursor = "v1:73";
  for (const preview of [false, true]) {
    queries.resetCalls();
    const { response, payload } = await changesSince(route, cursor, preview);
    assert.equal(response.status, 200);
    assert.deepEqual(payload, { ok: true, bootstrap: false, contractVersion: 3, serverTime: payload.serverTime,
      devicePolicy: { contractVersion: 3 }, nextCursor: cursor, hasMore: false, changes: [],
      ...(preview ? { safetyChecks: [] } : {}) });
    assert.ok(Number.isFinite(Date.parse(payload.serverTime)));
    const statements = queries.calls.map(call => call.arguments[0]);
    assert.equal(statements.length, preview ? 3 : 2);
    assert.match(statements[0], /INSERT INTO trade_team_sync_changes/);
    assert.match(statements[1], /FROM trade_team_sync_changes WHERE/);
    if (preview) assert.match(statements[2], /FROM trade_safety_checks/);
    assert.equal(workPackCalls.length, 0);
  }
  assert.equal(verifyDevice.mock.callCount(), 2);
  assert.equal(verifyDevice.mock.calls[0].arguments[1].memberId, "member-1");
  assert.deepEqual(verifyDevice.mock.calls[0].arguments.slice(2), ["device-001", "ios", "1.0.0"]);
  queries.resetCalls();
  assert.equal((await changesSince(route, "v1:bad", true)).response.status, 400);
  assert.equal(queries.callCount(), 0);
});

test("unchanged safety previews follow current visit, crew and team visibility without disclosing other jobs", async t => {
  const db = syncDatabase();
  t.after(() => db.close());
  const add = safetyCheckFixture(db);
  const job = db.prepare(`INSERT INTO trade_work_orders
    (id,firebase_uid,partner_type,record_status,stage,revision,updated_at,assignee_member_id)
    VALUES (?,?,?,?,?,1,'now',?)`);
  for (const [id, worker = "member-1", stage = "scheduled", status = "active", owner = "owner-1", type = "installer"] of [
    ["colleague", "other"], ["crew", "worker"], ["visit", "other"], ["cancelled", "member-1", "cancelled"],
    ["imported", "member-1", "imported"], ["lost"], ["archived", "member-1", "scheduled", "archived"],
    ["foreign", "member-1", "scheduled", "active", "owner-2"], ["other-type", "member-1", "scheduled", "active", "owner-1", "retailer"],
  ]) {
    job.run(id, owner, type, status, stage, worker);
    add(id, "gas", 1, id, owner);
  }
  add("assigned", "gas");
  db.exec(`INSERT INTO trade_crm_job_details(id,work_order_id,firebase_uid,pipeline_stage,updated_at)
      VALUES ('detail','lost','owner-1','lost','now');
    INSERT INTO trade_crm_appointments(id,work_order_id,firebase_uid,assignee_member_id,status,starts_at,revision,updated_at)
      VALUES ('visit-1','visit','owner-1','member-1','completed','now',1,'now');
    INSERT INTO trade_team_members(id,owner_uid,member_uid,status) VALUES ('worker','owner-1','other-actor','active');
    INSERT INTO trade_crews(id,owner_uid,lead_member_id) VALUES ('crew-1','owner-1','member-1');
    INSERT INTO trade_crew_members(owner_uid,crew_id,member_id)
      VALUES ('owner-1','crew-1','member-1'),('owner-1','crew-1','worker');`);
  const own = routeHarness(db).route;
  const team = routeHarness(db, { accessPatch: { jobScope: "team" } }).route;
  async function check(route, expected) {
    const initial = await bootstrap(route);
    assert.equal(initial.response.status, 200);
    assert.deepEqual(initial.payload.changes.map(item => item.entityId).sort(), expected);
    const { payload, response } = await changesSince(route, initial.payload.nextCursor, true);
    assert.equal(response.status, 200);
    assert.deepEqual(payload.changes, []);
    assert.deepEqual(payload.safetyChecks.map(item => item.workOrderId).sort(), expected);
    assert.doesNotMatch(JSON.stringify(payload), /private.jpg|secret/);
  }
  await check(own, ["crew", "job-1", "visit"]);
  await check(team, ["colleague", "crew", "job-1", "visit"]);
  db.exec("DELETE FROM trade_crew_members WHERE member_id='worker'; UPDATE trade_crm_appointments SET status='cancelled'");
  await check(own, ["job-1"]);
});

test("unchanged previews keep the 500-job priority order and omit rather than truncate over 10,000 checks", async t => {
  const db = syncDatabase();
  t.after(() => db.close());
  const add = safetyCheckFixture(db);
  const insert = db.prepare(`INSERT INTO trade_work_orders(id,firebase_uid,partner_type,record_status,stage,revision,updated_at)
    VALUES (?,'owner-1','installer','active','completed',1,?)`);
  db.exec("BEGIN");
  for (let index = 0; index < 500; index++) {
    const id = "history-" + String(index).padStart(3, "0");
    insert.run(id, id);
    add(id, "gas", 1, id);
  }
  add("active", "gas");
  db.exec("COMMIT");
  const { route } = routeHarness(db);
  const initial = await bootstrap(route);
  const preview = () => changesSince(route, initial.payload.nextCursor, true);
  const first = await preview();
  assert.equal(first.response.status, 200);
  const visible = first.payload.safetyChecks.map(item => item.workOrderId);
  assert.equal(visible.length, 500);
  assert.ok(visible.includes("job-1") && !visible.includes("history-000"));
  assert.deepEqual(visible.sort(), initial.payload.changes.map(item => item.entityId).sort());
  db.exec("BEGIN");
  for (let instance = 2; instance <= 9501; instance++) add("check-" + instance, "gas", instance);
  db.exec("COMMIT");
  assert.equal((await preview()).payload.safetyChecks.length, 10_000);
  add("over-limit", "gas", 9502);
  const over = await preview();
  assert.equal(over.response.status, 200);
  assert.equal(over.payload.safetyChecks, undefined);
  assert.deepEqual(over.payload.changes, []);
});

test("bootstrap fails closed before companion rows can exceed its response cap", async () => {
  const database = syncDatabase("in_progress", 5);
  const insert = database.prepare(`INSERT INTO trade_work_order_tasks
    (id, work_order_id, firebase_uid, status, completed_at, revision, updated_at)
    VALUES (?, 'job-1', 'owner-1', 'pending', '', 1, 'initial')`);
  database.exec("BEGIN");
  for (let index = 0; index < 10_000; index += 1) {
    insert.run(`bounded-task-${index}`);
  }
  database.exec("COMMIT");
  const { route } = routeHarness(database);

  const result = await bootstrap(route);
  assert.equal(result.response.status, 409);
  assert.equal(result.payload.code, "SYNC_RESPONSE_CARDINALITY_EXCEEDED");
  assert.match(result.payload.error, /too much active field data/);
});

test("bootstrap keeps active work ahead of retained completed history at the job cap", async () => {
  const database = syncDatabase("in_progress", 5);
  const insert = database.prepare(`INSERT INTO trade_work_orders
    (id, firebase_uid, partner_type, record_status, stage, scheduled_start,
     revision, updated_at)
    VALUES (?, 'owner-1', 'installer', 'active', 'completed',
      '2026-01-01T09:00:00.000Z', 1, ?)`);
  database.exec("BEGIN");
  for (let index = 0; index < 500; index += 1) {
    insert.run(`completed-${String(index).padStart(3, "0")}`, `completed-${index}`);
  }
  database.exec("COMMIT");
  const { route } = routeHarness(database);

  const result = await bootstrap(route);

  assert.equal(result.response.status, 200);
  assert.equal(result.payload.changes.length, 500);
  assert.ok(result.payload.changes.some((change) => change.entityId === "job-1"));
  assert.equal(
    result.payload.changes.filter((change) => change.entity.stage === "completed").length,
    499,
  );
});

test("incremental sync repairs a stale scheduled lifecycle after an activity draft exactly once", async () => {
  const database = syncDatabase("scheduled", 5);
  const { route } = routeHarness(database);
  const initial = await bootstrap(route);
  assert.equal(initial.response.status, 200);
  assert.equal(initial.payload.changes[0].entity.lifecycleStatus, "scheduled");

  database.prepare(`INSERT INTO trade_work_order_compliance_intents
    (id, work_order_id, intent_key, installer_uid,
     compliance_organisation_id, program_template_id, activity_template_id,
     program_code, registry_activity_code, planned_start, status,
     intent_snapshot, compliance_case_id, created_at)
    VALUES ('intent-activity-draft', 'job-1', 'intent-key-activity-draft',
      'owner-1', 'org-creditex', 'program-veu', 'activity-6', 'VEU', '6',
      '2026-09-09T09:00:00.000Z', 'planned', '{}', '',
      '2026-09-08T08:00:00.000Z')`).run();
  const record = {
    id: "activity-draft",
    intentId: "intent-activity-draft",
    workOrderId: "job-1",
    ownerUid: "owner-1",
    organisationId: "org-creditex",
    revision: 1,
    status: "draft",
    form: { activityTemplateId: "activity-6" },
  };
  database.prepare(`INSERT INTO trade_activity_field_records
    (id, intent_id, work_order_id, owner_uid, organisation_id,
     activity_template_id, revision, status, payload, actor_uid,
     created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, 'draft', ?, 'actor-1', ?, ?)`)
    .run(
      record.id,
      record.intentId,
      record.workOrderId,
      record.ownerUid,
      record.organisationId,
      record.form.activityTemplateId,
      JSON.stringify(record),
      "2026-09-08T08:01:00.000Z",
      "2026-09-08T08:01:00.000Z",
    );
  assert.equal(
    database.prepare("SELECT COUNT(*) count FROM trade_team_sync_changes").get().count,
    0,
  );

  const refreshed = await changesSince(route, initial.payload.nextCursor);
  assert.equal(refreshed.response.status, 200);
  assert.equal(refreshed.payload.changes.length, 1);
  assert.equal(refreshed.payload.changes[0].operation, "upsert");
  assert.equal(refreshed.payload.changes[0].entity.lifecycleStatus, "partial");
  assert.equal(
    database.prepare("SELECT COUNT(*) count FROM trade_team_sync_changes").get().count,
    1,
  );

  const settled = await changesSince(route, refreshed.payload.nextCursor);
  assert.equal(settled.response.status, 200);
  assert.deepEqual(settled.payload.changes, []);
  assert.equal(
    database.prepare("SELECT COUNT(*) count FROM trade_team_sync_changes").get().count,
    1,
  );
});

test("incremental sync repairs a missing audit ledger change and refreshes lifecycle once", async () => {
  const database = syncDatabase("completed", 5);
  const { route } = routeHarness(database);
  const initial = await bootstrap(route);
  assert.equal(initial.response.status, 200);
  assert.equal(initial.payload.changes[0].entity.lifecycleStatus, "completed");
  assert.equal(initial.payload.changes[0].entity.auditOutcome, "");

  database.prepare(`INSERT INTO compliance_cases
    (id, case_number, organisation_id, work_order_id, installer_uid,
     activity_version_id, evidence_policy_version_id, status, evidence_status,
     revision, updated_at)
    VALUES ('audit-case', 'AUDIT-1', 'org-creditex', 'job-1', 'owner-1',
      'activity-6', 'policy-6', 'draft', 'complete', 1,
      '2026-09-08T10:00:00.000Z')`).run();
  database.prepare(`INSERT INTO compliance_case_decisions
    (id, organisation_id, case_id, decision_type, outcome, decided_at, created_at)
    VALUES ('audit-decision', 'org-creditex', 'audit-case',
      'submission_outcome', 'changes_required', '2026-09-08T10:01:00.000Z',
      '2026-09-08T10:01:00.000Z')`).run();
  assert.equal(
    database.prepare("SELECT COUNT(*) count FROM trade_team_sync_changes").get().count,
    0,
  );

  const refreshed = await changesSince(route, initial.payload.nextCursor);
  assert.equal(refreshed.response.status, 200);
  assert.equal(refreshed.payload.changes.length, 1);
  assert.equal(refreshed.payload.changes[0].operation, "upsert");
  assert.equal(refreshed.payload.changes[0].entity.lifecycleStatus, "audited");
  assert.equal(refreshed.payload.changes[0].entity.auditOutcome, "correction_required");
  assert.equal(
    database.prepare("SELECT COUNT(*) count FROM trade_team_sync_changes").get().count,
    1,
  );

  const settled = await changesSince(route, refreshed.payload.nextCursor);
  assert.equal(settled.response.status, 200);
  assert.deepEqual(settled.payload.changes, []);
  assert.equal(
    database.prepare("SELECT COUNT(*) count FROM trade_team_sync_changes").get().count,
    1,
  );
});

test("incremental audit refresh uses record time when the effective outcome is backdated", async () => {
  const database = syncDatabase("completed", 5);
  database.prepare(`INSERT INTO compliance_cases
    (id, case_number, organisation_id, work_order_id, installer_uid,
     activity_version_id, evidence_policy_version_id, status, evidence_status,
     revision, updated_at)
    VALUES ('backdated-case', 'AUDIT-2', 'org-creditex', 'job-1', 'owner-1',
      'activity-6', 'policy-6', 'draft', 'complete', 1,
      '2026-09-08T11:50:00.000Z')`).run();
  database.prepare(`INSERT INTO compliance_submission_batch_items
    (id, organisation_id, case_id, status, updated_at)
    VALUES ('backdated-item', 'org-creditex', 'backdated-case', 'submitted',
      '2026-09-08T11:50:00.000Z')`).run();
  database.prepare(`INSERT INTO trade_team_sync_changes
    (owner_uid, audience_member_id, entity_type, entity_id, operation,
     revision, changed_at)
    VALUES ('owner-1', 'member-1', 'job', 'job-1', 'upsert', 5,
      '2026-09-08T12:00:00.000Z')`).run();
  const { route } = routeHarness(database);
  const initial = await bootstrap(route);
  assert.equal(initial.payload.nextCursor, "v1:1");
  assert.equal(initial.payload.changes[0].entity.lifecycleStatus, "completed");

  database.prepare(`INSERT INTO compliance_submission_responses
    (id, organisation_id, batch_item_id, response_type, occurred_at, created_at)
    VALUES ('backdated-response', 'org-creditex', 'backdated-item', 'accepted',
      '2026-09-08T11:55:00.000Z', '2026-09-08T12:05:00.000Z')`).run();

  const refreshed = await changesSince(route, initial.payload.nextCursor);

  assert.equal(refreshed.response.status, 200);
  assert.equal(refreshed.payload.changes.length, 1);
  assert.equal(refreshed.payload.changes[0].entity.lifecycleStatus, "audited");
  assert.equal(refreshed.payload.changes[0].entity.auditOutcome, "passed");
  assert.equal(
    database.prepare("SELECT COUNT(*) count FROM trade_team_sync_changes").get().count,
    2,
  );

  const settled = await changesSince(route, refreshed.payload.nextCursor);
  assert.deepEqual(settled.payload.changes, []);
  assert.equal(
    database.prepare("SELECT COUNT(*) count FROM trade_team_sync_changes").get().count,
    2,
  );
});

test("offline jobs drop archived contact and site details and leave only a removal after reassignment", async t => {
  const database = syncDatabase();
  t.after(() => database.close());
  const { route } = routeHarness(database);
  database.exec(`INSERT INTO trade_crm_customers VALUES ('contact','owner-1','active','Sample Business','','','0400000000');
    INSERT INTO trade_crm_service_sites VALUES ('site','owner-1','active','site','1 Sample Street','','Town','VIC','3000');
    INSERT INTO trade_crm_job_details VALUES ('detail','job-1','owner-1','trade_owned','','contact','site','scheduled','initial');
    UPDATE trade_work_orders SET title='Scheduled repair'`);
  const initial = await bootstrap(route);
  const job = initial.payload.changes[0].entity;
  assert.equal(job.customerName, "Sample Business");
  assert.equal(job.customerPhone, "0400000000");
  assert.match(job.serviceAddress, /1 Sample Street/);
  const refresh = database.prepare(`INSERT INTO trade_team_sync_changes
    (owner_uid, audience_member_id, entity_type, entity_id, operation, revision, changed_at)
    VALUES ('owner-1','member-1','job','job-1','upsert',?,'now')`);
  database.exec(`UPDATE trade_crm_customers SET record_status='archived';
    UPDATE trade_crm_service_sites SET record_status='archived'`);
  refresh.run(6);
  const archived = await changesSince(route, initial.payload.nextCursor);
  assert.equal(archived.payload.changes[0].entity.title, "Scheduled repair");
  assert.doesNotMatch(JSON.stringify(archived.payload), /Sample Business|0400000000|Sample Street/);
  database.exec("UPDATE trade_work_orders SET assignee_member_id='replacement'");
  refresh.run(7);
  const removed = await changesSince(route, archived.payload.nextCursor);
  assert.equal(removed.payload.changes[0].operation, "delete");
  assert.equal(removed.payload.changes[0].entity, undefined);
  assert.deepEqual((await bootstrap(route)).payload.changes, []);
});

test("incremental sync removes a newly cancelled job while completed jobs stay available", async () => {
  const database = syncDatabase("in_progress", 5);
  const { route } = routeHarness(database);
  const initial = await bootstrap(route);
  database.prepare(`UPDATE trade_work_orders
    SET stage = 'cancelled', revision = 6,
      updated_at = '2026-09-08T11:00:00.000Z'
    WHERE id = 'job-1'`).run();
  database.prepare(`INSERT INTO trade_team_sync_changes
    (owner_uid, audience_member_id, entity_type, entity_id, operation,
     revision, changed_at)
    VALUES ('owner-1', 'member-1', 'job', 'job-1', 'upsert', 6,
      '2026-09-08T11:00:00.000Z')`).run();

  const cancelled = await changesSince(route, initial.payload.nextCursor);

  assert.equal(cancelled.response.status, 200);
  assert.deepEqual(cancelled.payload.changes.map((change) => ({
    entityId: change.entityId,
    operation: change.operation,
    hasEntity: Object.hasOwn(change, "entity"),
  })), [{
    entityId: "job-1",
    operation: "delete",
    hasEntity: false,
  }]);

  const completedDatabase = syncDatabase("completed", 5);
  const completed = await bootstrap(routeHarness(completedDatabase).route);
  assert.deepEqual(
    completed.payload.changes.map((change) => change.entity.lifecycleStatus),
    ["completed"],
  );
});

test("bootstrap excludes jobs cancelled through the CRM pipeline", async () => {
  const database = syncDatabase("backlog", 1);
  database.prepare(`INSERT INTO trade_crm_job_details
    (id, work_order_id, firebase_uid, pipeline_stage, updated_at)
    VALUES ('detail-1', 'job-1', 'owner-1', 'lost',
      '2026-09-08T11:00:00.000Z')`).run();

  const result = await bootstrap(routeHarness(database).route);

  assert.equal(result.response.status, 200);
  assert.deepEqual(result.payload.changes, []);
});

test("imported history stays out of field downloads and removes previously cached operational jobs", async () => {
  const database = syncDatabase("in_progress", 5);
  try {
    const { route } = routeHarness(database);
    const initial = await bootstrap(route);
    assert.equal(initial.payload.changes.length, 1);
    database.exec(`UPDATE trade_work_orders SET stage='imported',revision=6;
      INSERT INTO trade_team_sync_changes(owner_uid,audience_member_id,entity_type,entity_id,operation,revision,changed_at)
      VALUES('owner-1','member-1','job','job-1','upsert',6,'2026-09-30T10:00:00.000Z')`);
    const updated = await changesSince(route, initial.payload.nextCursor);
    assert.equal(updated.response.status, 200);
    assert.deepEqual(updated.payload.changes.map(change => ({ id: change.entityId, operation: change.operation })),
      [{ id: "job-1", operation: "delete" }]);
    const fresh = await bootstrap(route);
    assert.equal(fresh.response.status, 200);
    assert.deepEqual(fresh.payload.changes, []);
  } finally { database.close(); }
});

test("bootstrap returns every current activity intent with its validated case link and preserves own-job scope", async () => {
  const database = syncDatabase("in_progress", 5);
  seedGovernedComplianceCases(database);
  seedComplianceIntent(database, {
    id: "intent-linked",
    complianceOrganisationId: "org-stc",
    programTemplateId: "program-sres",
    programCode: "SRES",
    programName: "Small-scale Renewable Energy Scheme",
    activityTemplateId: "activity-stc-template",
    activityCode: "STC",
    activityTitle: "Heat-pump water heater",
    status: "case_linked",
    complianceCaseId: "case-stc",
  });
  seedComplianceIntent(database, {
    id: "intent-setup",
    activityTemplateId: "activity-setup-template",
    activityCode: "6",
    activityTitle: "High-efficiency space conditioning",
  });
  database.prepare(`INSERT INTO trade_work_orders
    (id, firebase_uid, partner_type, record_status, stage, revision,
     assignee_member_id, updated_at)
    VALUES ('job-other-member', 'owner-1', 'installer', 'active',
      'scheduled', 1, 'member-2', 'initial')`).run();
  seedComplianceIntent(database, {
    id: "intent-other-member",
    workOrderId: "job-other-member",
  });
  database.prepare(`INSERT INTO trade_work_orders
    (id, firebase_uid, partner_type, record_status, stage, revision,
     assignee_member_id, updated_at)
    VALUES ('job-foreign-owner', 'owner-2', 'installer', 'active',
      'scheduled', 1, 'member-1', 'initial')`).run();
  seedComplianceIntent(database, {
    id: "intent-foreign-owner",
    workOrderId: "job-foreign-owner",
    installerUid: "owner-2",
  });
  const { route } = routeHarness(database);

  const result = await bootstrap(route);
  assert.equal(result.response.status, 200);
  assert.deepEqual(
    result.payload.changes.map((change) => change.entityId),
    ["job-1"],
  );
  const job = result.payload.changes[0].entity;
  assert.deepEqual(
    job.complianceIntents.map((intent) => ({
      id: intent.id,
      programCode: intent.programCode,
      activityCode: intent.activityCode,
      activityTitle: intent.activityTitle,
      plannedDate: intent.plannedDate,
      status: intent.status,
      governanceState: intent.governanceState,
      governanceMessage: intent.governanceMessage,
      linkedCaseReady: intent.linkedCaseReady,
      complianceCaseId: intent.complianceCaseId,
      caseNumber: intent.caseNumber,
      caseStatus: intent.caseStatus,
      evidenceStatus: intent.evidenceStatus,
    })),
    [
      {
        id: "intent-linked",
        programCode: "SRES",
        activityCode: "STC",
        activityTitle: "Heat-pump water heater",
        plannedDate: "2026-08-20",
        status: "case_linked",
        governanceState: "setup_required",
        governanceMessage: "Creditex must resolve and publish the exact governed field pack.",
        linkedCaseReady: true,
        complianceCaseId: "case-stc",
        caseNumber: "STC-001",
        caseStatus: "draft",
        evidenceStatus: "in_progress",
      },
      {
        id: "intent-setup",
        programCode: "VEU",
        activityCode: "6",
        activityTitle: "High-efficiency space conditioning",
        plannedDate: "2026-08-20",
        status: "planned",
        governanceState: "setup_required",
        governanceMessage: "Creditex must resolve and publish the exact governed field pack.",
        linkedCaseReady: false,
        complianceCaseId: "",
        caseNumber: "",
        caseStatus: "",
        evidenceStatus: "",
      },
    ],
  );
});

test("bootstrap loads pinned work packs through the assigned own scope without exposing protected customer PII", async () => {
  const database = syncDatabase("scheduled", 1);
  const protectedPack = {
    instance: {
      id: "work-pack-1",
      workOrderId: "job-1",
      complianceIntentId: "intent-protected",
      responseSha256: `sha256:${"a".repeat(64)}`,
    },
    protectedCustomer: true,
    customerContextBinding: {
      contract: "creditex-activity-work-pack-customer-context/v1",
      editable: false,
      customerId: "",
      siteId: "",
      contactId: "",
      customerRevision: "",
      siteRevision: "",
      contactRevision: "",
      contextSha256: `sha256:${"b".repeat(64)}`,
    },
    customerContext: {
      editable: false,
      firstName: "",
      lastName: "",
      phone: "",
      email: "",
      addressLine1: "",
      addressLine2: "",
      suburb: "",
      state: "",
      postcode: "",
      customerRevision: "",
      siteRevision: "",
      contactRevision: "",
    },
  };
  const { route, workPackCalls } = routeHarness(database, {
    workPacks: [protectedPack],
  });

  const result = await bootstrap(route);
  assert.equal(result.response.status, 200);
  assert.deepEqual(workPackCalls, [{
    ownerUid: "owner-1",
    actorUid: "actor-1",
    actorMemberId: "member-1",
    scope: "own",
    workOrderIds: ["job-1"],
  }]);
  const [projected] = result.payload.changes[0].entity.activityWorkPacks;
  assert.equal(projected.instance.id, "work-pack-1");
  assert.equal(projected.protectedCustomer, true);
  assert.equal(projected.customerContext.editable, false);
  assert.equal(projected.customerContext.firstName, "");
  assert.equal(projected.customerContext.phone, "");
  assert.equal(projected.customerContext.addressLine1, "");
});

test("work-pack signatures use the separate prepared-revision capture action", async () => {
  const database = syncDatabase("in_progress", 5);
  const { route, workPackMutationCalls } = routeHarness(database);
  const sha = (character) => `sha256:${character.repeat(64)}`;
  const signedAt = "2026-08-14T10:00:00.000Z";
  const signerIdentity = {
    contract: "creditex-activity-work-pack-signer-identity/v1",
    roleKey: "customer",
    capacity: "Customer",
    identitySource: "customer_context",
    signerName: "Test Customer",
    signerUid: "",
    fields: { authority: "Owner" },
  };
  const attestation = {
    contract: "creditex-activity-work-pack-signature-attestation/v1",
    promptKey: "customer-signature",
    signerRoleKey: "customer",
    text: "I confirm the work and declaration.",
    version: "2026-08-14",
    sourceBindingTargetKey: "customer-declaration",
    signerIdentity,
    signerIdentitySha256: sha("1"),
    definitionSha256: sha("2"),
    prefillSha256: sha("3"),
    responseSha256: sha("4"),
    declarationsSha256: sha("5"),
  };
  const signaturePayload = {
    contract: "creditex-activity-work-pack-signature-payload/v1",
    instanceKey: "instance-key",
    caseInstanceId: "work-pack-1",
    promptKey: "customer-signature",
    signerRoleKey: "customer",
    signerName: "Test Customer",
    signerCapacity: "Customer",
    signerIdentitySha256: sha("1"),
    attestationSha256: sha("6"),
    definitionSha256: sha("2"),
    prefillSha256: sha("3"),
    responseSha256: sha("4"),
    declarationsSha256: sha("5"),
    strokes: [{ points: [
      { x: 0.1, y: 0.2, pressure: null, capturedAtOffsetMs: 0 },
      { x: 0.4, y: 0.5, pressure: 0.5, capturedAtOffsetMs: 10 },
      { x: 0.7, y: 0.3, pressure: 0.6, capturedAtOffsetMs: 20 },
    ] }],
    signedAt,
  };
  const deviceAttestation = {
    contract: "creditex-activity-work-pack-device-attestation/v1",
    deviceId: "device-001",
    appId: "au.com.australianenergyassessments.field",
    appVersion: "1.0.0",
    appBuild: "1",
    sessionId: "capture-session-1",
    capturedByUid: "actor-1",
    signedAt,
    deviceContext: { platform: "ios", physicalDevice: true },
  };
  const packet = {
    sectionKey: "signatures",
    repeatInstanceKey: "",
    promptKey: "customer-signature",
    clientUploadId: "upload-signature-1",
    signerIdentity,
    signerIdentitySha256: sha("1"),
    signaturePayload,
    signaturePayloadSha256: sha("7"),
    attestation,
    attestationSha256: sha("6"),
    deviceAttestation,
    deviceAttestationSha256: sha("8"),
    signatureSha256: "9".repeat(64),
  };

  const commitAttempt = await postActions(route, [{
    clientActionId: "work-pack-bad-signature-phase",
    type: "work_pack_commit",
    workOrderId: "job-1",
    caseInstanceId: "work-pack-1",
    expectedResponseSha256: sha("a"),
    signaturePackets: [packet],
  }]);
  assert.equal(commitAttempt.payload.results[0].code, "WORK_PACK_SIGNATURE_PHASE_REQUIRED");
  assert.equal(workPackMutationCalls.length, 0);

  const captured = await postActions(route, [{
    clientActionId: "work-pack-signature-capture",
    type: "work_pack_capture_signatures",
    workOrderId: "job-1",
    caseInstanceId: "work-pack-1",
    expectedResponseSha256: sha("a"),
    signaturePackets: [packet],
  }]);
  assert.equal(captured.payload.results[0].status, "applied");
  assert.equal(workPackMutationCalls[0].action, "capture");
  assert.equal(workPackMutationCalls[0].input.packets[0].promptKey, "customer-signature");
  assert.equal(workPackMutationCalls[0].input.packets[0].deviceAttestation.deviceId, "device-001");
  assert.equal(workPackMutationCalls[0].input.packets[0].deviceAttestation.capturedByUid, "actor-1");
  assert.equal(workPackMutationCalls[0].input.packets[0].signaturePayload.strokes[0].points.length, 3);
});

test("customer correction echoes the authoritative non-PII binding", async () => {
  const database = syncDatabase("in_progress", 5);
  const { route, workPackMutationCalls } = routeHarness(database);
  const binding = {
    contract: "creditex-activity-work-pack-customer-context/v1",
    editable: true,
    customerId: "customer-1",
    siteId: "site-1",
    contactId: "contact-1",
    customerRevision: "2026-08-14T01:00:00.000Z",
    siteRevision: "2026-08-14T01:00:00.000Z",
    contactRevision: "2026-08-14T01:00:00.000Z",
    contextSha256: `sha256:${"a".repeat(64)}`,
  };
  const result = await postActions(route, [{
    clientActionId: "work-pack-customer-correct",
    type: "work_pack_update_customer_context",
    workOrderId: "job-1",
    caseInstanceId: "work-pack-1",
    expectedResponseSha256: `sha256:${"b".repeat(64)}`,
    customerContextBinding: binding,
    customerPatch: { firstName: "Correct" },
    sitePatch: { postcode: "3000" },
    contactPatch: { phone: "0400000000" },
  }]);
  assert.equal(result.payload.results[0].status, "applied");
  assert.deepEqual(workPackMutationCalls[0].input.customerContextBinding, binding);
  assert.deepEqual(workPackMutationCalls[0].input.customerPatch, { firstName: "Correct" });
  assert.deepEqual(workPackMutationCalls[0].input.sitePatch, { postcode: "3000" });
});

test("offline finalization uses the governed renderer and returns the completed projection", async () => {
  const database = syncDatabase("in_progress", 5);
  const { route, workPackMutationCalls } = routeHarness(database);
  const responseSha256 = `sha256:${"e".repeat(64)}`;
  const result = await postActions(route, [{
    clientActionId: "work-pack-finalize-record",
    type: "work_pack_finalize",
    workOrderId: "job-1",
    caseInstanceId: "work-pack-1",
    expectedResponseSha256: responseSha256,
  }]);
  assert.equal(result.payload.results[0].status, "applied");
  assert.equal(result.payload.results[0].actionType, "work_pack_finalize");
  assert.equal(workPackMutationCalls[0].action, "finalize");
  assert.equal(workPackMutationCalls[0].input.expectedResponseSha256, responseSha256);
  assert.equal(workPackMutationCalls[0].input.idempotency.deviceId, "device-001");
});

test("bootstrap fails closed when one job exceeds the selected-activity work-pack limit", async () => {
  const database = syncDatabase("scheduled", 1);
  for (let index = 0; index < 13; index += 1) {
    seedComplianceIntent(database, {
      id: `intent-limit-${index}`,
      activityTemplateId: `activity-limit-${index}`,
      activityCode: String(index + 1),
    });
  }
  const { route } = routeHarness(database);

  const result = await bootstrap(route);
  assert.equal(result.response.status, 409);
  assert.equal(result.payload.code, "SYNC_RESPONSE_CARDINALITY_EXCEEDED");
});

test("issued rental finish closes only its active parent and preserves ended appointments", async () => {
  for (const appointmentStatus of ["cancelled", "completed", ""]) {
    const database = syncDatabase("scheduled", 5);
    prepareFinishableJob(database);
    if (appointmentStatus) database.prepare("UPDATE trade_crm_appointments SET status = ?").run(appointmentStatus);
    else database.exec("DELETE FROM trade_crm_appointments");
    database.exec(`INSERT INTO trade_rental_inspections (id, work_order_id, firebase_uid, status)
      VALUES ('rental-1', 'job-1', 'owner-1', 'issued')`);
    database.exec(`INSERT INTO trade_crm_job_details (id, work_order_id, firebase_uid, pipeline_stage, updated_at)
      VALUES ('detail-1', 'job-1', 'owner-1', 'scheduled', 'initial')`);
    const appointmentBefore = database.prepare("SELECT * FROM trade_crm_appointments").all();
    const { route } = routeHarness(database);
    const action = {
      clientActionId: `rental-parent-finish-${appointmentStatus || "absent"}`,
      type: "advance_field_job", workOrderId: "job-1", baseRevision: 5, transition: "finish",
    };
    const finished = await postActions(route, [action]);
    assert.equal(finished.payload.results[0].status, "applied", appointmentStatus || "absent");
    assert.deepEqual({ ...database.prepare("SELECT stage, revision FROM trade_work_orders WHERE id = 'job-1'").get() },
      { stage: "completed", revision: 6 });
    assert.deepEqual(database.prepare("SELECT * FROM trade_crm_appointments").all(), appointmentBefore);
    assert.equal(database.prepare("SELECT pipeline_stage FROM trade_crm_job_details WHERE work_order_id = 'job-1'").get().pipeline_stage, "complete");
    const replay = await postActions(route, [action]);
    assert.equal(replay.payload.results[0].status, "duplicate");
    assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_work_order_events WHERE event_type = 'job_completed'").get().count, 1);
    database.close();
  }
});

test("rental parent finish retains report, terminal-job and atomic appointment guards", async () => {
  for (const scenario of ["unissued", "cancelled-parent", "new-appointment", "report-changed", "photo-changed"]) {
    const database = syncDatabase(scenario === "cancelled-parent" ? "cancelled" : "scheduled", 5);
    prepareFinishableJob(database);
    database.exec("UPDATE trade_crm_appointments SET status = 'cancelled'");
    database.prepare(`INSERT INTO trade_rental_inspections (id, work_order_id, firebase_uid, status)
      VALUES ('rental-1', 'job-1', 'owner-1', ?)`)
      .run(scenario === "unissued" ? "draft" : "issued");
    const { route, d1 } = routeHarness(database);
    if (scenario === "new-appointment") d1.injectBeforeNextBatch(() => {
      database.exec("UPDATE trade_crm_appointments SET status = 'scheduled'");
    });
    if (scenario === "report-changed") d1.injectBeforeNextBatch(() => {
      database.exec("UPDATE trade_rental_inspections SET status = 'in_progress'");
    });
    if (scenario === "photo-changed") d1.injectBeforeNextBatch(() => {
      database.exec("UPDATE trade_crm_photo_requests SET revision = revision + 1");
    });
    const result = await postActions(route, [{
      clientActionId: `rental-parent-guard-${scenario}`,
      type: "advance_field_job", workOrderId: "job-1", baseRevision: 5, transition: "finish",
    }]);
    assert.equal(result.payload.results[0].code,
      scenario === "unissued" ? "APPOINTMENT_REQUIRED" : scenario === "cancelled-parent" ? "JOB_TERMINAL" : "REVISION_CONFLICT",
      scenario);
    assert.equal(database.prepare("SELECT revision FROM trade_work_orders WHERE id = 'job-1'").get().revision, 5);
    assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_work_order_events WHERE event_type = 'job_completed'").get().count, 0);
    database.close();
  }
});

function formlessJobDatabase(appointmentStatus = "", stage = "scheduled") {
  const database = syncDatabase(stage, 5);
  prepareFinishableJob(database);
  if (appointmentStatus) database.prepare("UPDATE trade_crm_appointments SET status = ?").run(appointmentStatus);
  else database.exec("DELETE FROM trade_crm_appointments");
  database.exec(`INSERT INTO trade_crm_job_details (id,work_order_id,firebase_uid,pipeline_stage,updated_at)
    VALUES ('detail-1','job-1','owner-1','scheduled','initial')`);
  return database;
}

function formlessFinish(clientActionId = "formless-job-finish") {
  return { clientActionId, type: "advance_field_job", workOrderId: "job-1", baseRevision: 5, transition: "finish" };
}

function addGeneralForm(database, { ownerUid = "owner-1", workOrderId = "job-1", status = "draft" } = {}) {
  database.prepare(`INSERT INTO trade_job_forms
    (id,work_order_id,firebase_uid,template_key,template_snapshot,status,revision,answers,completed_by_uid,completed_at,updated_at)
    VALUES ('attached-form',?,?,'field-form','{"fields":[]}',?,1,'{}','','','initial')`)
    .run(workOrderId, ownerUid, status);
}

function assertNoFormlessCompletion(database) {
  assert.notEqual(database.prepare("SELECT stage FROM trade_work_orders WHERE id='job-1'").get().stage, "completed");
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_work_order_events").get().count, 0);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_team_sync_changes").get().count, 0);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_mobile_push_outbox").get().count, 0);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_offline_actions WHERE status='applied'").get().count, 0);
  assert.equal(database.prepare("SELECT pipeline_stage FROM trade_crm_job_details WHERE work_order_id='job-1'").get().pipeline_stage, "scheduled");
}

test("form-less jobs finish explicitly without appointments and preserve ended visits on replay", async () => {
  for (const appointmentStatus of ["", "cancelled", "completed", "no_show"]) {
    const database = formlessJobDatabase(appointmentStatus);
    try {
      const appointmentBefore = database.prepare("SELECT * FROM trade_crm_appointments").all();
      const { route } = routeHarness(database);
      const action = formlessFinish(`formless-finish-${appointmentStatus || "absent"}`);
      const result = (await postActions(route, [action])).payload.results[0];
      assert.equal(result.status, "applied", appointmentStatus || "absent");
      assert.equal(result.jobState.stage, "completed");
      assert.equal(result.jobState.revision, 6);
      assert.equal(result.jobState.remainingActiveVisits, 0);
      assert.deepEqual(database.prepare("SELECT * FROM trade_crm_appointments").all(), appointmentBefore);
      assert.equal(database.prepare("SELECT pipeline_stage FROM trade_crm_job_details").get().pipeline_stage, "complete");
      assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_team_sync_changes").get().count, 2);
      assert.equal((await postActions(route, [action])).payload.results[0].status, "duplicate");
      assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_work_order_events WHERE event_type='job_completed'").get().count, 1);
      assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_offline_actions WHERE status='applied'").get().count, 1);
    } finally { database.close(); }
  }
});

test("a scheduled form-less visit still completes directly without inferred travel or work start", async () => {
  const database = formlessJobDatabase("scheduled");
  try {
    database.exec("UPDATE trade_crm_appointments SET travel_started_at='',arrived_at='',work_started_at='',last_transition_by_uid=''");
    const { route } = routeHarness(database);
    const result = (await postActions(route, [{ ...formlessFinish(), appointmentId: "appointment-1", baseAppointmentRevision: 1 }])).payload.results[0];
    assert.equal(result.status, "applied");
    assert.equal(result.jobState.stage, "completed");
    const appointment = database.prepare("SELECT * FROM trade_crm_appointments").get();
    assert.equal(appointment.status, "completed");
    assert.ok(appointment.completed_at);
    assert.equal(appointment.travel_started_at, "");
    assert.equal(appointment.arrived_at, "");
    assert.equal(appointment.work_started_at, "");
  } finally { database.close(); }
});

test("an archived draft stops blocking the job and restoring it reinstates the requirement", async () => {
  for (const restore of [false, true]) {
    const database = formlessJobDatabase();
    try {
      addGeneralForm(database);
      database.exec("INSERT INTO trade_job_form_removals VALUES ('owner-1','job-1','business:attached-form','owner-1','2026-12-17')");
      if (restore) database.exec("DELETE FROM trade_job_form_removals WHERE form_key='business:attached-form'");
      const {route} = routeHarness(database);
      const result = (await postActions(route, [formlessFinish()])).payload.results[0];
      assert.equal(result.status, restore ? "rejected" : "applied");
      assert.equal(database.prepare("SELECT status FROM trade_job_forms WHERE id='attached-form'").get().status, "draft");
    } finally { database.close(); }
  }
});

test("saved forms and governed work never acquire the no-form appointment exception", async () => {
  const scenarios = [
    ["draft form", database => addGeneralForm(database)],
    ["completed form", database => addGeneralForm(database, { status: "complete" })],
    ["electrical assessment", database => {
      const payload = JSON.stringify({ id: "electrical", workOrderId: "job-1", ownerUid: "owner-1", revision: 1, status: "draft", completedAt: "" });
      database.prepare(`INSERT INTO trade_veu_electrical_assessments
        (id,work_order_id,owner_uid,revision,status,payload,payload_sha256,actor_uid,created_at,updated_at)
        VALUES ('electrical','job-1','owner-1',1,'draft',?,?,'actor-1','initial','initial')`).run(payload, "a".repeat(64));
    }],
    ["rental inspection", database => database.exec("INSERT INTO trade_rental_inspections(id,work_order_id,firebase_uid,status) VALUES ('rental','job-1','owner-1','draft')")],
    ["activity record", database => {
      seedComplianceIntent(database, { id: "record-intent" });
      const payload = JSON.stringify({ id: "record", intentId: "record-intent", workOrderId: "job-1", ownerUid: "owner-1", organisationId: "org-veec", revision: 1, status: "draft", form: { activityTemplateId: "veu-6" } });
      database.prepare(`INSERT INTO trade_activity_field_records
        (id,intent_id,work_order_id,owner_uid,organisation_id,activity_template_id,revision,status,payload,actor_uid,created_at,updated_at)
        VALUES ('record','record-intent','job-1','owner-1','org-veec','veu-6',1,'draft',?,'actor-1','initial','initial')`).run(payload);
      database.exec("UPDATE trade_work_order_compliance_intents SET status='cancelled'");
    }],
    ["work-pack instance", database => {
      seedLinkedWorkPack(database);
      database.exec("UPDATE trade_work_order_compliance_intents SET status='cancelled'; UPDATE compliance_cases SET status='closed'");
    }],
    ["planned activity", database => seedComplianceIntent(database)],
    ["linked activity", database => seedComplianceIntent(database, { status: "case_linked" })],
    ["active case", database => {
      seedLinkedWorkPack(database);
      database.exec("DELETE FROM compliance_activity_work_pack_instances; UPDATE trade_work_order_compliance_intents SET status='cancelled'");
    }],
  ];
  for (const [label, seed] of scenarios) {
    const database = formlessJobDatabase();
    try {
      seed(database);
      const { route } = routeHarness(database);
      const result = (await postActions(route, [formlessFinish()])).payload.results[0];
      assert.equal(result.status, "rejected", label);
      assert.equal(result.code, "APPOINTMENT_REQUIRED", label);
      assertNoFormlessCompletion(database);
      assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_offline_actions").get().count, 0);
    } finally { database.close(); }
  }
});

test("form-less finish retains tasks, issues, work-plan and photo completion blockers", async () => {
  const scenarios = [
    ["task", database => database.exec("INSERT INTO trade_work_order_tasks(id,work_order_id,firebase_uid,status,completed_at,revision,updated_at) VALUES ('required','job-1','owner-1','pending','',1,'initial')")],
    ["issue", database => database.exec("INSERT INTO trade_crm_job_notes VALUES ('issue','job-1','owner-1','issue','open')")],
    ["plan", database => database.exec("INSERT INTO trade_crm_job_plans(id,work_order_id,firebase_uid) VALUES ('plan','job-1','owner-1'); INSERT INTO trade_crm_job_plan_requirements VALUES ('requirement','plan','owner-1','required')")],
    ["photo", database => database.exec("DELETE FROM trade_crm_job_media")],
  ];
  for (const [label, seed] of scenarios) {
    const database = formlessJobDatabase();
    try {
      seed(database);
      const result = (await postActions(routeHarness(database).route, [formlessFinish()])).payload.results[0];
      assert.equal(result.code, "FINISH_BLOCKED", label);
      assertNoFormlessCompletion(database);
      assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_offline_actions").get().count, 0);
    } finally { database.close(); }
  }
});

test("form-less finish reasserts form absence, actor authority, assignment and visit set atomically", async () => {
  const scenarios = [
    ["form attached", database => addGeneralForm(database, { status: "complete" })],
    ["issued rental added with form", database => {
      addGeneralForm(database, { status: "complete" });
      database.exec("INSERT INTO trade_rental_inspections(id,work_order_id,firebase_uid,status) VALUES ('rental','job-1','owner-1','issued')");
    }],
    ["assignment", database => database.exec("UPDATE trade_work_orders SET assignee_member_id='member-2'")],
    ["actor revoked", database => database.exec("UPDATE trade_team_members SET status='inactive' WHERE id='member-1'")],
    ["permission revoked", database => database.exec("UPDATE trade_team_members SET can_manage_jobs=0 WHERE id='member-1'")],
    ["actor identity", database => database.exec("UPDATE trade_team_members SET member_uid='other-actor' WHERE id='member-1'")],
    ["job revision", database => database.exec("UPDATE trade_work_orders SET revision=6")],
    ["new visit", database => database.exec("INSERT INTO trade_crm_appointments(id,work_order_id,firebase_uid,status,starts_at,revision,updated_at) VALUES ('new-visit','job-1','owner-1','scheduled','',1,'initial')")],
    ["photo changed", database => database.exec("UPDATE trade_crm_photo_requests SET revision=revision+1")],
  ];
  for (const [label, mutate] of scenarios) {
    const database = formlessJobDatabase();
    try {
      const { route, d1 } = routeHarness(database);
      d1.injectBeforeNextBatch(() => mutate(database));
      const result = (await postActions(route, [formlessFinish()])).payload.results[0];
      assert.equal(result.status, "conflict", label);
      assert.equal(result.code, "REVISION_CONFLICT", label);
      assertNoFormlessCompletion(database);
    } finally { database.close(); }
  }
});

test("form-less eligibility stays scoped to the exact business and job", async () => {
  for (const scope of [{ ownerUid: "other-owner" }, { workOrderId: "other-job" }]) {
    const database = formlessJobDatabase();
    try {
      addGeneralForm(database, scope);
      assert.equal((await postActions(routeHarness(database).route, [formlessFinish()])).payload.results[0].status, "applied");
    } finally { database.close(); }
  }
});

test("an ended visit added during no-form completion cannot bypass the single-visit cap", async () => {
  for (const status of ["completed", "cancelled", "no_show"]) {
    const database = formlessJobDatabase("completed");
    try {
      const existingAppointment = database.prepare("SELECT * FROM trade_crm_appointments WHERE id='appointment-1'").get();
      const { route, d1 } = routeHarness(database);
      d1.injectBeforeNextBatch(() => database.prepare(`INSERT INTO trade_crm_appointments
        (id,work_order_id,firebase_uid,status,starts_at,revision,updated_at)
        VALUES ('new-ended-visit','job-1','owner-1',?,'',1,'initial')`).run(status));
      const result = (await postActions(route, [formlessFinish()])).payload.results[0];
      assert.equal(result.status, "conflict", status);
      assert.equal(result.code, "REVISION_CONFLICT", status);
      assertNoFormlessCompletion(database);
      assert.deepEqual(database.prepare("SELECT * FROM trade_crm_appointments WHERE id='appointment-1'").get(), existingAppointment);
    } finally { database.close(); }
  }
});

test("no-form completion honours owner, team-manager and restricted worker scope", async () => {
  for (const scenario of ["owner", "team-manager", "restricted-worker"]) {
    const database = formlessJobDatabase();
    try {
      let accessPatch = {};
      if (scenario === "owner") {
        database.exec("UPDATE trade_work_orders SET assignee_member_id=''; UPDATE trade_team_members SET member_uid='owner-1',can_manage_jobs=0 WHERE id='member-1'");
        accessPatch = { isOwner: true, actorUid: "owner-1", jobScope: "team" };
      } else if (scenario === "team-manager") {
        database.exec("UPDATE trade_work_orders SET assignee_member_id='member-2'; UPDATE trade_team_members SET job_scope='team' WHERE id='member-1'");
        accessPatch = { jobScope: "team" };
      } else {
        database.exec("UPDATE trade_team_members SET job_scope='team' WHERE id='member-1'; INSERT INTO trade_crew_members(owner_uid,crew_id,member_id) VALUES ('owner-1','crew','member-1')");
      }
      const result = (await postActions(routeHarness(database, { accessPatch }).route, [formlessFinish()])).payload.results[0];
      assert.equal(result.status, "applied", scenario);
      assert.equal(result.jobState.stage, "completed", scenario);
    } finally { database.close(); }
  }
});

test("team-manager scope revocation prevents an atomic no-form completion", async () => {
  for (const scenario of ["scope", "crew"]) {
    const database = formlessJobDatabase();
    try {
      database.exec("UPDATE trade_work_orders SET assignee_member_id='member-2'; UPDATE trade_team_members SET job_scope='team' WHERE id='member-1'");
      const { route, d1 } = routeHarness(database, { accessPatch: { jobScope: "team" } });
      d1.injectBeforeNextBatch(() => database.exec(scenario === "scope"
        ? "UPDATE trade_team_members SET job_scope='own' WHERE id='member-1'"
        : "INSERT INTO trade_crew_members(owner_uid,crew_id,member_id) VALUES ('owner-1','crew','member-1')"));
      assert.equal((await postActions(route, [formlessFinish()])).payload.results[0].status, "conflict", scenario);
      assertNoFormlessCompletion(database);
    } finally { database.close(); }
  }
});

test("stale, terminal, ambiguous and unauthorized no-form finish requests do not write", async () => {
  for (const scenario of ["stale", "imported", "completed", "cancelled", "ambiguous", "unassigned", "no-permission"]) {
    const database = formlessJobDatabase();
    try {
      if (["imported", "completed", "cancelled"].includes(scenario)) database.prepare("UPDATE trade_work_orders SET stage=?").run(scenario);
      if (scenario === "ambiguous") {
        database.exec("INSERT INTO trade_crm_appointments(id,work_order_id,firebase_uid,status,starts_at,revision,updated_at) VALUES ('ended-1','job-1','owner-1','completed','',1,'initial'),('ended-2','job-1','owner-1','completed','',1,'initial')");
      }
      const { route } = routeHarness(database, { assigned: scenario !== "unassigned", accessPatch: scenario === "no-permission" ? { canManageJobs: false } : {} });
      const action = { ...formlessFinish(), baseRevision: scenario === "stale" ? 4 : 5 };
      const result = (await postActions(route, [action])).payload.results[0];
      assert.equal(result.code, scenario === "stale" ? "REVISION_CONFLICT" : scenario === "ambiguous" ? "VISIT_SELECTION_REQUIRED"
        : scenario === "unassigned" ? "JOB_NOT_ASSIGNED" : scenario === "no-permission" ? "JOB_MANAGEMENT_REQUIRED" : "JOB_TERMINAL", scenario);
      assert.equal(database.prepare("SELECT revision FROM trade_work_orders WHERE id='job-1'").get().revision, 5);
      assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_offline_actions").get().count, 0);
      assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_work_order_events").get().count, 0);
    } finally { database.close(); }
  }
});

test("field finish does not wait for a Creditex case to be created", async () => {
  const database = syncDatabase("in_progress", 5);
  prepareFinishableJob(database);
  seedComplianceIntent(database, { id: "intent-awaiting-pack" });
  const { route } = routeHarness(database);

  const stageAttempt = await postActions(route, [{
    clientActionId: "work-pack-stage-finish",
    type: "set_job_stage",
    workOrderId: "job-1",
    baseRevision: 5,
    stage: "completed",
  }]);
  assert.equal(stageAttempt.payload.results[0].code, "CONTROLLED_FIELD_TRANSITION_REQUIRED");

  const fieldAttempt = await postActions(route, [{
    clientActionId: "work-pack-field-finish",
    type: "advance_field_job",
    workOrderId: "job-1",
    baseRevision: 5,
    transition: "finish",
  }]);
  assert.equal(fieldAttempt.payload.results[0].status, "applied");
  assert.deepEqual(
    { ...database.prepare(`SELECT stage, revision FROM trade_work_orders
      WHERE id = 'job-1'`).get() },
    { stage: "completed", revision: 6 },
  );
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_offline_actions").get().count, 1);
});

test("field finish does not wait for a linked Creditex work pack", async () => {
  const database = syncDatabase("in_progress", 5);
  prepareFinishableJob(database);
  seedLinkedWorkPack(database, { status: "in_progress" });
  const { route } = routeHarness(database);

  const stageAttempt = await postActions(route, [{
    clientActionId: "linked-work-pack-stage-finish",
    type: "set_job_stage",
    workOrderId: "job-1",
    baseRevision: 5,
    stage: "completed",
  }]);
  assert.equal(stageAttempt.payload.results[0].code, "CONTROLLED_FIELD_TRANSITION_REQUIRED");

  const fieldAttempt = await postActions(route, [{
    clientActionId: "linked-work-pack-field-finish",
    type: "advance_field_job",
    workOrderId: "job-1",
    baseRevision: 5,
    transition: "finish",
  }]);
  assert.equal(fieldAttempt.payload.results[0].status, "applied");
});

test("field finish is independent of Creditex work-pack revision and final-PDF state", async () => {
  const completedDatabase = syncDatabase("in_progress", 5);
  prepareFinishableJob(completedDatabase);
  seedLinkedWorkPack(completedDatabase, { status: "completed" });
  const completedHarness = routeHarness(completedDatabase);
  const completed = await postActions(completedHarness.route, [{
    clientActionId: "current-completed-work-pack",
    type: "advance_field_job",
    workOrderId: "job-1",
    baseRevision: 5,
    transition: "finish",
  }]);
  assert.equal(completed.payload.results[0].status, "applied");

  const missingRecordDatabase = syncDatabase("in_progress", 5);
  prepareFinishableJob(missingRecordDatabase);
  seedLinkedWorkPack(missingRecordDatabase, {
    status: "completed",
    withFinalRecord: false,
  });
  const missingRecordHarness = routeHarness(missingRecordDatabase);
  const missingRecord = await postActions(missingRecordHarness.route, [{
    clientActionId: "completed-work-pack-without-pdf",
    type: "advance_field_job",
    workOrderId: "job-1",
    baseRevision: 5,
    transition: "finish",
  }]);
  assert.equal(missingRecord.payload.results[0].status, "applied");

  const supersededDatabase = syncDatabase("in_progress", 5);
  prepareFinishableJob(supersededDatabase);
  seedLinkedWorkPack(supersededDatabase, { status: "completed" });
  seedLinkedWorkPack(supersededDatabase, { status: "in_progress", revision: 2 });
  const supersededHarness = routeHarness(supersededDatabase);
  const superseded = await postActions(supersededHarness.route, [{
    clientActionId: "superseded-completed-work-pack",
    type: "advance_field_job",
    workOrderId: "job-1",
    baseRevision: 5,
    transition: "finish",
  }]);
  assert.equal(superseded.payload.results[0].status, "applied");
});

test("a Creditex work pack added during finish does not block field completion", async () => {
  const database = syncDatabase("in_progress", 5);
  prepareFinishableJob(database);
  const { route, d1 } = routeHarness(database);
  d1.injectBeforeNextBatch(() => {
    seedComplianceIntent(database, { id: "intent-raced-pack" });
  });

  const result = await postActions(route, [{
    clientActionId: "work-pack-finish-race",
    type: "advance_field_job",
    workOrderId: "job-1",
    baseRevision: 5,
    transition: "finish",
  }]);
  assert.equal(result.payload.results[0].status, "applied");
  assert.deepEqual(
    { ...database.prepare(`SELECT stage, revision FROM trade_work_orders
      WHERE id = 'job-1'`).get() },
    { stage: "completed", revision: 6 },
  );
  assert.deepEqual(
    { ...database.prepare(`SELECT status, revision FROM trade_crm_appointments
      WHERE id = 'appointment-1'`).get() },
    { status: "completed", revision: 2 },
  );
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_work_order_events").get().count, 2);
});

test("offline stage changes cannot complete blocked work or reopen a terminal job", async () => {
  const database = syncDatabase("in_progress", 5);
  const { route } = routeHarness(database);
  let result = await postActions(route, [{
    clientActionId: "action-stage-complete",
    type: "set_job_stage",
    workOrderId: "job-1",
    baseRevision: 5,
    stage: "completed",
  }]);
  assert.equal(result.response.status, 200);
  assert.equal(result.payload.results[0].code, "FINISH_BLOCKED");
  assert.deepEqual(
    { ...database.prepare(`SELECT stage, revision FROM trade_work_orders
      WHERE id = 'job-1'`).get() },
    { stage: "in_progress", revision: 5 },
  );
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_offline_actions").get().count, 0);

  database.prepare(`UPDATE trade_work_orders
    SET stage = 'completed' WHERE id = 'job-1'`).run();
  result = await postActions(route, [{
    clientActionId: "action-stage-reopen",
    type: "set_job_stage",
    workOrderId: "job-1",
    baseRevision: 5,
    stage: "backlog",
  }]);
  assert.equal(result.payload.results[0].code, "JOB_TERMINAL");
  assert.equal(database.prepare("SELECT stage FROM trade_work_orders WHERE id = 'job-1'").get().stage, "completed");
});

test("bootstrap returns every owner-scoped compliance pack without making evidence a field-finish gate", async () => {
  const database = syncDatabase("in_progress", 5);
  prepareFinishableJob(database);
  seedGovernedComplianceCases(database);
  const { route } = routeHarness(database);

  const initial = await bootstrap(route);
  assert.equal(initial.response.status, 200);
  const job = initial.payload.changes.find((change) => change.entityId === "job-1")?.entity;
  assert.ok(job);
  assert.deepEqual(
    job.complianceCases.map((item) => item.caseId),
    ["case-stc", "case-veec"],
  );
  assert.equal(job.compliance, undefined);
  assert.deepEqual(
    job.complianceCases.map((item) => ({
      caseId: item.caseId,
      evidenceStatus: item.evidenceStatus,
      requirementIds: item.requirements.map((requirement) => requirement.id),
      requirementStates: item.requirements.map((requirement) => requirement.status),
    })),
    [
      {
        caseId: "case-stc",
        evidenceStatus: "in_progress",
        requirementIds: ["requirement-stc"],
        requirementStates: ["in_review"],
      },
      {
        caseId: "case-veec",
        evidenceStatus: "in_progress",
        requirementIds: ["requirement-veec"],
        requirementStates: ["pending"],
      },
    ],
  );

  const stageAttempt = await postActions(route, [{
    clientActionId: "multi-case-stage-finish",
    type: "set_job_stage",
    workOrderId: "job-1",
    baseRevision: 5,
    stage: "completed",
  }]);
  assert.equal(stageAttempt.payload.results[0].code, "CONTROLLED_FIELD_TRANSITION_REQUIRED");

  const fieldAttempt = await postActions(route, [{
    clientActionId: "multi-case-field-finish",
    type: "advance_field_job",
    workOrderId: "job-1",
    baseRevision: 5,
    transition: "finish",
  }]);
  assert.equal(fieldAttempt.payload.results[0].status, "applied");
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_offline_actions").get().count, 1);

  database.prepare("DELETE FROM compliance_cases WHERE id = 'case-veec'").run();
  const singleCase = await bootstrap(route);
  const singleCaseJob = singleCase.payload.changes.find(
    (change) => change.entityId === "job-1",
  )?.entity;
  assert.deepEqual(
    {
      arrayCaseIds: singleCaseJob.complianceCases.map((item) => item.caseId),
      legacyCaseId: singleCaseJob.compliance.caseId,
    },
    {
      arrayCaseIds: ["case-stc"],
      legacyCaseId: "case-stc",
    },
  );
});

test("governed evidence review changes remain independent of atomic field finish", async () => {
  const database = syncDatabase("in_progress", 5);
  prepareFinishableJob(database);
  seedGovernedComplianceCases(database);
  database.prepare(`INSERT INTO compliance_case_evidence
    (id, organisation_id, case_id, requirement_id, status, original_sha256)
    VALUES ('evidence-veec', 'org-veec', 'case-veec', 'requirement-veec',
      'received', 'hash-veec')`).run();
  const { route, d1 } = routeHarness(database);

  d1.injectBeforeNextBatch(() => {
    database.prepare(`UPDATE compliance_case_evidence
      SET status = 'rejected' WHERE id = 'evidence-veec'`).run();
  });
  const raced = await postActions(route, [{
    clientActionId: "multi-case-evidence-race",
    type: "advance_field_job",
    workOrderId: "job-1",
    baseRevision: 5,
    transition: "finish",
  }]);
  assert.equal(raced.payload.results[0].status, "applied");
  assert.deepEqual(
    { ...database.prepare(`SELECT stage, revision FROM trade_work_orders
      WHERE id = 'job-1'`).get() },
    { stage: "completed", revision: 6 },
  );
  assert.deepEqual(
    { ...database.prepare(`SELECT status, revision FROM trade_crm_appointments
      WHERE id = 'appointment-1'`).get() },
    { status: "completed", revision: 2 },
  );
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_work_order_events").get().count, 2);
});

test("superseded governed evidence does not hold field completion open", async () => {
  const database = syncDatabase("in_progress", 5);
  prepareFinishableJob(database);
  seedGovernedComplianceCases(database);
  database.exec(`
    INSERT INTO compliance_case_evidence
      (id, organisation_id, case_id, requirement_id, status, original_sha256)
    VALUES
      ('evidence-veec-original', 'org-veec', 'case-veec',
       'requirement-veec', 'received', 'hash-veec-original');
    INSERT INTO compliance_case_evidence
      (id, organisation_id, case_id, requirement_id, status, original_sha256,
       supersedes_evidence_id)
    VALUES
      ('evidence-veec-replacement', 'org-veec', 'case-veec',
       'requirement-veec', 'rejected', 'hash-veec-replacement',
       'evidence-veec-original');
  `);
  const { route } = routeHarness(database);

  const completed = await postActions(route, [{
    clientActionId: "multi-case-superseded-evidence",
    type: "advance_field_job",
    workOrderId: "job-1",
    baseRevision: 5,
    transition: "finish",
  }]);
  assert.equal(completed.payload.results[0].status, "applied");
  assert.deepEqual(
    { ...database.prepare(`SELECT stage, revision FROM trade_work_orders
      WHERE id = 'job-1'`).get() },
    { stage: "completed", revision: 6 },
  );
});

for (const terminalStage of ["imported", "completed", "cancelled"]) {
  test(`all offline mutations reject immutable ${terminalStage} jobs`, async () => {
    const database = syncDatabase(terminalStage, 5);
    const { route } = routeHarness(database);
    const { payload } = await postActions(route, [
      {
        clientActionId: `terminal-stage-${terminalStage}`,
        type: "set_job_stage",
        workOrderId: "job-1",
        baseRevision: 5,
        stage: "ready",
      },
      {
        clientActionId: `terminal-task-${terminalStage}`,
        type: "set_task_status",
        workOrderId: "job-1",
        taskId: "task-1",
        baseRevision: 2,
        status: "done",
      },
      {
        clientActionId: `terminal-form-${terminalStage}`,
        type: "save_job_form",
        workOrderId: "job-1",
        formId: "form-1",
        baseRevision: 1,
        answers: {},
        complete: false,
      },
      {
        clientActionId: `terminal-time-${terminalStage}`,
        type: "add_time_entry",
        workOrderId: "job-1",
        baseRevision: 5,
        workDate: "2026-08-01",
        durationMinutes: 30,
        notes: "",
      },
      {
        clientActionId: `terminal-field-${terminalStage}`,
        type: "advance_field_job",
        workOrderId: "job-1",
        baseRevision: 5,
        transition: "start_work",
      },
    ]);
    assert.deepEqual(
      payload.results.map((item) => item.code),
      Array(5).fill("JOB_TERMINAL"),
    );
    assert.deepEqual(
      { ...database.prepare(`SELECT stage, revision, updated_at
        FROM trade_work_orders WHERE id = 'job-1'`).get() },
      { stage: terminalStage, revision: 5, updated_at: "initial" },
    );
    assert.deepEqual(
      { ...database.prepare(`SELECT status, revision, updated_at
        FROM trade_work_order_tasks WHERE id = 'task-1'`).get() },
      { status: "pending", revision: 2, updated_at: "initial" },
    );
    assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_offline_actions").get().count, 0);
    assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_work_order_events").get().count, 0);
    assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_team_sync_changes").get().count, 0);
    assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_mobile_push_outbox").get().count, 0);
  });
}

test("a concurrent job CAS loss rolls back child, receipt, event and sync writes", async () => {
  const database = syncDatabase("in_progress", 5);
  const { route, d1 } = routeHarness(database);
  const action = {
    clientActionId: "action-task-race",
    type: "set_task_status",
    workOrderId: "job-1",
    taskId: "task-1",
    baseRevision: 2,
    status: "done",
  };
  d1.injectBeforeNextBatch(() => {
    database.prepare(`UPDATE trade_work_orders
      SET revision = 9, updated_at = 'concurrent'
      WHERE id = 'job-1'`).run();
  });
  const { payload } = await postActions(route, [action]);
  assert.equal(payload.results[0].status, "conflict");
  assert.equal(payload.results[0].currentJobRevision, 9);
  assert.deepEqual(
    { ...database.prepare(`SELECT status, revision, updated_at
      FROM trade_work_order_tasks WHERE id = 'task-1'`).get() },
    { status: "pending", revision: 2, updated_at: "initial" },
  );
  assert.deepEqual(
    { ...database.prepare(`SELECT stage, revision, updated_at
      FROM trade_work_orders WHERE id = 'job-1'`).get() },
    { stage: "in_progress", revision: 9, updated_at: "concurrent" },
  );
  assert.deepEqual(
    { ...database.prepare(`SELECT status, result_revision
      FROM trade_offline_actions WHERE client_action_id = 'action-task-race'`).get() },
    { status: "conflict", result_revision: 9 },
  );
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_work_order_events").get().count, 0);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_team_sync_changes").get().count, 0);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_mobile_push_outbox").get().count, 0);
  const replay = await postActions(route, [action]);
  assert.deepEqual(
    {
      status: replay.payload.results[0].status,
      entityId: replay.payload.results[0].entityId,
      currentRevision: replay.payload.results[0].currentRevision,
      currentJobRevision: replay.payload.results[0].currentJobRevision,
    },
    {
      status: "conflict",
      entityId: "task-1",
      currentRevision: 2,
      currentJobRevision: 9,
    },
  );
});

test("stale task and form conflicts include both child and current job revisions", async () => {
  const database = syncDatabase("in_progress", 5);
  const { route } = routeHarness(database);
  const { payload } = await postActions(route, [
    {
      clientActionId: "action-task-stale",
      type: "set_task_status",
      workOrderId: "job-1",
      taskId: "task-1",
      baseRevision: 1,
      status: "done",
    },
    {
      clientActionId: "action-form-stale",
      type: "save_job_form",
      workOrderId: "job-1",
      formId: "form-1",
      baseRevision: 2,
      answers: {},
    },
  ]);
  assert.deepEqual(
    payload.results.map((result) => ({
      status: result.status,
      entityId: result.entityId,
      currentRevision: result.currentRevision,
      currentJobRevision: result.currentJobRevision,
    })),
    [
      {
        status: "conflict",
        entityId: "task-1",
        currentRevision: 2,
        currentJobRevision: 5,
      },
      {
        status: "conflict",
        entityId: "form-1",
        currentRevision: 1,
        currentJobRevision: 5,
      },
    ],
  );
});

test("conflict replay reasserts technician assignment before returning revisions", async () => {
  const database = syncDatabase("in_progress", 5);
  database.prepare(`INSERT INTO trade_offline_actions
    (id, owner_uid, actor_uid, member_id, device_id, client_action_id,
     payload_hash, action_type, entity_type, entity_id, base_revision,
     result_revision, status, lease_until, error_code, created_at, updated_at)
    VALUES ('receipt-unassigned', 'owner-1', 'actor-1', 'member-1',
      'device-001', 'action-task-unassigned', '', 'set_task_status', 'job',
      'job-1', 2, 5, 'conflict', '', 'REVISION_CONFLICT', 'initial', 'initial')`)
    .run();
  const action = {
    clientActionId: "action-task-unassigned",
    type: "set_task_status",
    workOrderId: "job-1",
    taskId: "task-1",
    baseRevision: 2,
    status: "done",
  };
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(
      Object.fromEntries(
        Object.entries(action).sort(([left], [right]) => left.localeCompare(right)),
      ),
    )),
  );
  const hashText = Buffer.from(hash).toString("base64url");
  database.prepare(`UPDATE trade_offline_actions SET payload_hash = ?
    WHERE id = 'receipt-unassigned'`).run(hashText);
  const { route } = routeHarness(database, { assigned: false });
  const { payload } = await postActions(route, [action]);
  assert.deepEqual(payload.results[0], {
    clientActionId: "action-task-unassigned",
    status: "rejected",
    code: "JOB_NOT_ASSIGNED",
    error: "This job is no longer assigned to this team account.",
  });
});

test("only the original device and member with current job access can replay a successful action", async t => {
  const database = syncDatabase("backlog", 1);
  t.after(() => database.close());
  database.exec("DELETE FROM trade_work_order_tasks");
  const { route } = routeHarness(database);
  const actions = [{ clientActionId: "scope-stage-ready", type: "set_job_stage", workOrderId: "job-1",
    baseRevision: 1, stage: "ready" }];
  assert.equal((await postActions(route, actions)).payload.results[0].status, "applied");
  assert.equal((await postActions(route, actions)).payload.results[0].status, "duplicate");
  const denied = await postActions(routeHarness(database, { assigned: false }).route, actions);
  assert.equal(denied.payload.results[0].code, "JOB_NOT_ASSIGNED");
  assert.equal(denied.payload.accepted, 0);
  for (const field of ["actor_uid", "member_id", "device_id"]) {
    database.exec("SAVEPOINT change_origin");
    database.exec(`UPDATE trade_offline_actions SET ${field}='other'`);
    const { payload } = await postActions(route, actions);
    assert.equal(payload.results[0].status, "rejected", field);
    assert.equal(payload.results[0].entityId, undefined);
    assert.equal(payload.results[0].resultRevision, undefined);
    database.exec("ROLLBACK TO change_origin; RELEASE change_origin");
  }
  assert.equal(database.prepare("SELECT COUNT(*) n FROM trade_work_order_events").get().n, 1);
});

test("an allowed nonterminal stage change writes its receipt, event, sync audiences and push", async () => {
  const database = syncDatabase("backlog", 1);
  database.prepare("DELETE FROM trade_work_order_tasks").run();
  const { route } = routeHarness(database);
  const { payload } = await postActions(route, [{
    clientActionId: "action-stage-ready",
    type: "set_job_stage",
    workOrderId: "job-1",
    baseRevision: 1,
    stage: "ready",
  }]);
  assert.equal(payload.results[0].status, "applied");
  assert.deepEqual(
    { ...database.prepare(`SELECT stage, revision
      FROM trade_work_orders WHERE id = 'job-1'`).get() },
    { stage: "ready", revision: 2 },
  );
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_offline_actions WHERE status = 'applied'").get().count, 1);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_work_order_events").get().count, 1);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_team_sync_changes").get().count, 2);
  assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_mobile_push_outbox").get().count, 1);
});

test("finish atomically reasserts required photo proof and writes one completion", async () => {
  const database = syncDatabase("in_progress", 5);
  prepareFinishableJob(database);
  const { route } = routeHarness(database);
  const { payload } = await postActions(route, [{
    clientActionId: "action-finish-success",
    type: "advance_field_job",
    workOrderId: "job-1",
    baseRevision: 5,
    transition: "finish",
  }]);
  assert.equal(payload.results[0].status, "applied");
  assert.deepEqual(
    { ...database.prepare(`SELECT stage, revision
      FROM trade_work_orders WHERE id = 'job-1'`).get() },
    { stage: "completed", revision: 6 },
  );
  assert.deepEqual(
    { ...database.prepare(`SELECT status, revision
      FROM trade_crm_appointments WHERE id = 'appointment-1'`).get() },
    { status: "completed", revision: 2 },
  );
  assert.equal(
    database.prepare(`SELECT COUNT(*) count FROM trade_offline_actions
      WHERE status = 'applied'`).get().count,
    1,
  );
  assert.equal(
    database.prepare("SELECT COUNT(*) count FROM trade_work_order_events").get().count,
    2,
  );
  assert.equal(
    database.prepare("SELECT COUNT(*) count FROM trade_team_sync_changes").get().count,
    2,
  );
  assert.equal(
    database.prepare("SELECT COUNT(*) count FROM trade_mobile_push_outbox").get().count,
    1,
  );
});

test("a concurrent photo-proof change rolls back the entire finish batch", async () => {
  const database = syncDatabase("in_progress", 5);
  prepareFinishableJob(database);
  const { route, d1 } = routeHarness(database);
  d1.injectBeforeNextBatch(() => {
    database.prepare(`INSERT INTO trade_crm_photo_requirement_reviews
      (id, photo_request_id, work_order_id, firebase_uid, request_revision,
       review_revision, photo_requirement_id, status, reason_code, guidance,
       reviewed_upload_count, created_at)
      VALUES ('photo-review-2', 'photo-request-1', 'job-1', 'owner-1', 1,
        2, 'photo-required', 'retake_requested', 'clearer_photo',
        'Take a clearer photo.', 1, '2026-08-01T00:03:00.000Z')`)
      .run();
  });
  const { payload } = await postActions(route, [{
    clientActionId: "action-finish-photo-race",
    type: "advance_field_job",
    workOrderId: "job-1",
    baseRevision: 5,
    transition: "finish",
  }]);
  assert.equal(payload.results[0].status, "conflict");
  assert.deepEqual(
    { ...database.prepare(`SELECT stage, revision, updated_at
      FROM trade_work_orders WHERE id = 'job-1'`).get() },
    { stage: "in_progress", revision: 5, updated_at: "initial" },
  );
  assert.deepEqual(
    { ...database.prepare(`SELECT status, revision, completed_at, updated_at
      FROM trade_crm_appointments WHERE id = 'appointment-1'`).get() },
    {
      status: "in_progress",
      revision: 1,
      completed_at: "",
      updated_at: "initial",
    },
  );
  assert.deepEqual(
    { ...database.prepare(`SELECT status, result_revision
      FROM trade_offline_actions
      WHERE client_action_id = 'action-finish-photo-race'`).get() },
    { status: "conflict", result_revision: 5 },
  );
  assert.equal(
    database.prepare("SELECT COUNT(*) count FROM trade_work_order_events").get().count,
    0,
  );
  assert.equal(
    database.prepare("SELECT COUNT(*) count FROM trade_team_sync_changes").get().count,
    0,
  );
  assert.equal(
    database.prepare("SELECT COUNT(*) count FROM trade_mobile_push_outbox").get().count,
    0,
  );
});

function addSecondVisit(database) {
  database.exec("INSERT OR IGNORE INTO trade_team_members(id,owner_uid,member_uid,status,can_view_field_evidence) VALUES ('member-2','owner-1','actor-2','active',1)");
  database.exec(`INSERT INTO trade_crm_appointments
    (id,work_order_id,firebase_uid,assignee_member_id,status,starts_at,revision,updated_at)
    VALUES ('appointment-2','job-1','owner-1','member-2','in_progress','2026-08-01T00:00:00.000Z',1,'initial')`);
}
const visitFinish = (id, visit = 'appointment-1', appointmentRevision = 1) => ({
  clientActionId: id, type: 'advance_field_job', workOrderId: 'job-1', transition: 'finish',
  baseRevision: 5, appointmentId: visit, baseAppointmentRevision: appointmentRevision,
});

test('each worker receives their own visit and a completed participant retains shared access', async () => {
  const database = syncDatabase(); prepareFinishableJob(database); addSecondVisit(database);
  try {
    for (const memberId of ['member-1', 'member-2']) {
      const result = await bootstrap(routeHarness(database, { memberId }).route);
      assert.equal(result.response.status, 200);
      const job = result.payload.changes.find(change => change.entityId === 'job-1').entity;
      assert.equal(job.appointmentId, memberId === 'member-1' ? 'appointment-1' : 'appointment-2');
      assert.equal(job.appointmentRevision, 1); assert.equal(job.collaborativeJob, true);
      assert.equal(job.remainingActiveVisits, 2);
    }
    database.exec("UPDATE trade_crm_appointments SET status='completed' WHERE id='appointment-2'");
    const result = await bootstrap(routeHarness(database, { memberId: 'member-2' }).route);
    assert.equal(result.payload.changes[0].entity.appointmentStatus, 'completed');
  } finally { database.close(); }
});

test('first visit bypasses whole-job blockers and last worker uses visit CAS after parent revision changes', async () => {
  const database = syncDatabase(); prepareFinishableJob(database); addSecondVisit(database);
  try {
    database.exec(`INSERT INTO trade_work_order_tasks (id,work_order_id,firebase_uid,title,status,revision,updated_at,completed_at)
      VALUES ('blocking-task','job-1','owner-1','Still required','pending',1,'initial','')`);
    const firstRoute = routeHarness(database).route;
    const first = (await postActions(firstRoute, [visitFinish('worker-one-finish')])).payload.results[0];
    assert.equal(first.status, 'applied'); assert.equal(first.jobState.stage, 'in_progress');
    assert.equal(first.jobState.appointmentStatus, 'completed'); assert.equal(first.jobState.remainingActiveVisits, 1);
    assert.equal(database.prepare("SELECT status FROM trade_crm_appointments WHERE id='appointment-2'").get().status, 'in_progress');
    const audiences = database.prepare("SELECT audience_member_id,operation FROM trade_team_sync_changes ORDER BY audience_member_id").all();
    assert.deepEqual(audiences.map(row => [row.audience_member_id,row.operation]), [['','upsert'],['member-1','upsert'],['member-2','upsert']]);
    const secondRoute = routeHarness(database, { memberId: 'member-2' }).route;
    const secondAction = visitFinish('worker-two-finish', 'appointment-2');
    const blocked = (await postActions(secondRoute, [secondAction])).payload.results[0];
    assert.equal(blocked.code, 'FINISH_BLOCKED');
    assert.equal(database.prepare("SELECT status FROM trade_crm_appointments WHERE id='appointment-2'").get().status, 'in_progress');
    database.exec("DELETE FROM trade_work_order_tasks");
    const finished = (await postActions(secondRoute, [secondAction])).payload.results[0];
    assert.equal(finished.status, 'applied'); assert.equal(finished.jobState.stage, 'completed');
    assert.equal(finished.jobState.remainingActiveVisits, 0); assert.equal(finished.jobState.revision, 7);
    const replay = (await postActions(secondRoute, [secondAction])).payload.results[0];
    assert.equal(replay.status, 'duplicate'); assert.equal(replay.jobState.stage, 'completed');
    assert.equal(database.prepare("SELECT COUNT(*) n FROM trade_work_order_events WHERE event_type='job_completed'").get().n, 1);
  } finally { database.close(); }
});

test('legacy ambiguous visits, another worker visit, and stale own visit are never silently rebased', async () => {
  const database = syncDatabase(); prepareFinishableJob(database); addSecondVisit(database);
  try {
    const route = routeHarness(database).route;
    const legacy = { ...visitFinish('legacy-shared-finish'), appointmentId: undefined, baseAppointmentRevision: undefined };
    assert.equal((await postActions(route,[legacy])).payload.results[0].code, 'VISIT_SELECTION_REQUIRED');
    assert.equal((await postActions(route,[visitFinish('wrong-worker-finish','appointment-2')])).payload.results[0].code, 'VISIT_REVISION_CONFLICT');
    database.exec("UPDATE trade_crm_appointments SET revision=2 WHERE id='appointment-1'");
    assert.equal((await postActions(route,[visitFinish('stale-visit-finish')])).payload.results[0].code, 'VISIT_REVISION_CONFLICT');
    assert.equal(database.prepare('SELECT COUNT(*) n FROM trade_offline_actions').get().n, 0);
    assert.equal(database.prepare("SELECT stage FROM trade_work_orders WHERE id='job-1'").get().stage, 'in_progress');
  } finally { database.close(); }
});

test('a visit appearing during last-worker completion rolls back visit, parent, receipt and fanout', async () => {
  const database = syncDatabase(); prepareFinishableJob(database);
  try {
    const { route,d1 } = routeHarness(database);
    d1.injectBeforeNextBatch(() => addSecondVisit(database));
    const result = (await postActions(route,[visitFinish('racing-last-finish')])).payload.results[0];
    assert.equal(result.code, 'VISIT_REVISION_CONFLICT');
    assert.equal(database.prepare("SELECT status FROM trade_crm_appointments WHERE id='appointment-1'").get().status,'in_progress');
    assert.equal(database.prepare("SELECT revision FROM trade_work_orders WHERE id='job-1'").get().revision,5);
    assert.equal(database.prepare('SELECT COUNT(*) n FROM trade_team_sync_changes').get().n,0);
    assert.equal(database.prepare('SELECT COUNT(*) n FROM trade_mobile_push_outbox').get().n,0);
  } finally { database.close(); }
});

test('changing the lead retains another visit participant and emits removal only after all their visits end', async () => {
  const database = syncDatabase(); prepareFinishableJob(database); addSecondVisit(database);
  try {
    const db = testD1(database);
    database.exec("UPDATE trade_work_orders SET assignee_member_id='member-2'");
    await db.batch(syncHelperModule.exports.jobSyncChangeStatements(db,{ownerUid:'owner-1',workOrderId:'job-1',revision:6,changedAt:'now',audienceMemberId:'member-2',previousAudienceMemberId:'member-1'}));
    assert.equal(database.prepare("SELECT operation FROM trade_team_sync_changes WHERE audience_member_id='member-1' ORDER BY sequence DESC LIMIT 1").get().operation,'upsert');
    database.exec("UPDATE trade_crm_appointments SET status='cancelled' WHERE id='appointment-1'");
    await db.batch(syncHelperModule.exports.jobSyncChangeStatements(db,{ownerUid:'owner-1',workOrderId:'job-1',revision:7,changedAt:'later'}));
    assert.equal(database.prepare("SELECT operation FROM trade_team_sync_changes WHERE audience_member_id='member-1' ORDER BY sequence DESC LIMIT 1").get().operation,'delete');
    assert.equal(database.prepare("SELECT operation FROM trade_team_sync_changes WHERE audience_member_id='member-2' ORDER BY sequence DESC LIMIT 1").get().operation,'upsert');
  } finally { database.close(); }
});

test('work-pack conflict transport includes trusted nonconflicting patches and disputed answers', () => {
  const ast=ts.createSourceFile('sync.ts',source,ts.ScriptTarget.Latest,true);
  const node=ast.statements.find(entry=>ts.isFunctionDeclaration(entry)&&entry.name?.text==='workPackActionError');
  class PackError extends Error { constructor(){super('Choose values');this.code='WORK_PACK_ANSWER_CONFLICT';this.status=409;this.conflicts=[{sectionKey:'s',promptKey:'x',local:'mine',saved:'other'}];this.currentInstance={id:'latest',responseSha256:'hash'};this.mergedPatches=[{sectionKey:'s',answers:{safe:'my edit'}}];} }
  const code=ts.transpileModule(node.getText(ast),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
  const call=new Function('CreditexActivityWorkPackServerError',code+'; return workPackActionError;')(PackError);
  const result=call('client-action',new PackError());
  assert.equal(result.status,'conflict');assert.equal(result.conflicts[0].promptKey,'x');
  assert.deepEqual(result.mergedPatches,[{sectionKey:'s',answers:{safe:'my edit'}}]);
  assert.equal(result.currentInstance.id,'latest');
});

test('sync retains removal audiences but native pushes require active field permission in the same business', async () => {
  const database=syncDatabase();prepareFinishableJob(database);addSecondVisit(database);
  try {
    const db=testD1(database);
    database.exec("UPDATE trade_team_members SET can_view_field_evidence=0 WHERE id='member-2'");
    await db.batch(syncHelperModule.exports.jobSyncChangeStatements(db,{ownerUid:'owner-1',workOrderId:'job-1',revision:6,changedAt:'now'}));
    assert.deepEqual(database.prepare('SELECT audience_member_id FROM trade_mobile_push_outbox').all().map(row=>row.audience_member_id),['member-1']);
    assert.equal(database.prepare("SELECT operation FROM trade_team_sync_changes WHERE audience_member_id='member-2'").get().operation,'upsert');
    database.exec("DELETE FROM trade_mobile_push_outbox; UPDATE trade_team_members SET status='inactive'; UPDATE trade_crm_appointments SET status='cancelled' WHERE id='appointment-2'");
    await db.batch(syncHelperModule.exports.jobSyncChangeStatements(db,{ownerUid:'owner-1',workOrderId:'job-1',revision:7,changedAt:'later'}));
    assert.equal(database.prepare('SELECT COUNT(*) n FROM trade_mobile_push_outbox').get().n,0);
    assert.equal(database.prepare("SELECT operation FROM trade_team_sync_changes WHERE audience_member_id='member-2' ORDER BY sequence DESC LIMIT 1").get().operation,'delete');
  } finally {database.close();}
});
