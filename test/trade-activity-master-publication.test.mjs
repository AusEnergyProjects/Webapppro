import * as rentalMasters from "../src/lib/rental-form-masters.ts";
import { rentalAssessorFields, rentalObservationResponseLabel } from "../src/lib/rental-quotation.mjs";
import { rentalReportAnswerPresentation, rentalReportObservationEntries } from "../src/lib/rental-report-answer.mjs";
import { installEmptyTradeCrews } from "./helpers/trade-crews-fixture.mjs";
import { installFieldCorrectionFixture } from "./helpers/activity-field-corrections-fixture.mjs";
import { FIELD_CORRECTION_GUARD_NAMES, lifecycleGuardFixture } from "./helpers/creditex-lifecycle-guards-fixture.mjs";
import { mfaErrorResponse } from "./helpers/admin-response-fixture.mjs";
import assert from "node:assert/strict";
import { certificateTestDependency, installCreditexTrainingFixture } from "./helpers/creditex-training-fixture.mjs";
import { canEditCreditexFieldMasters } from "../src/lib/creditex-field-master-access.ts";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import ts from "typescript";
import * as library from "../src/lib/trade-activity-forms-library.ts";
import * as core from "../src/lib/trade-activity-forms.ts";
import * as bounded from "../src/lib/bounded-json-request.ts";
import * as flow from "../src/lib/trade-activity-form-flow.ts";
import * as collaboration from "../src/lib/trade-job-collaboration.ts";
import * as syncChanges from "../src/lib/trade-team-sync-server.ts";
import { validateActivityEvidenceBytes } from "../src/lib/trade-activity-forms-pdf.ts";
import { PDFDocument } from "pdf-lib";

const source = fs.readFileSync(new URL("../src/app/api/trade-activity-forms/route.ts", import.meta.url), "utf8");

test("the master editor supports safe routing, ordering and Creditex declarations while locking governed content", () => {
  const editor = fs.readFileSync(new URL("../src/components/CreditexFieldFormMasters.tsx", import.meta.url), "utf8");
  const conditions = fs.readFileSync(new URL("../src/lib/creditex-form-conditions.ts", import.meta.url), "utf8");
  const governance = fs.readFileSync(new URL("../src/components/CreditexActivityWorkPackGovernance.tsx", import.meta.url), "utf8");
  assert.match(editor, /sourcePlacementControlled = Boolean\(field\?\.sourceRequirementId\)/);
  assert.match(editor, /New records and unsigned drafts use it when opened; signed and submitted records stay locked to what was agreed/);
  assert.match(editor, /This evidence question is governed by its regulator requirement/);
  assert.match(editor, /disabled=\{!selectedPage \|\| busy \|\| Boolean\(questionMoveReason\)\}/);
  assert.match(editor, /disabled=\{sourcePlacementControlled\} value=\{field\.label\}/);
  assert.match(editor, /Answer type<select disabled=\{profilePlacementControlled \|\| sourcePlacementControlled \|\| selectedFieldIsReferenced\}/);
  assert.match(editor, /Instructions<textarea disabled=\{sourcePlacementControlled\}/);
  assert.match(editor, /type="checkbox" disabled=\{profilePlacementControlled \|\| sourcePlacementControlled\}/);
  assert.match(editor, /Prefilled by TLink and editable in the field/);
  assert.match(editor, /const prescribed = Boolean\(declaration\.sourceUrl \|\| declaration\.sourceTextSha256\)/);
  assert.match(editor, /prescribed \? " \| Prescribed wording" : ""/);
  assert.match(editor, /<textarea disabled=\{prescribed\}/);
  assert.match(editor, /Creditex-authored declarations without a prescribed source can be edited here/);
  assert.match(editor, /conditionFields.*from "@\/lib\/creditex-form-conditions"/);
  assert.match(conditions, /function conditionFields\(/);
  assert.match(conditions, /!dependsOn\(form, source\.key, targetKey\)/);
  assert.match(editor, /When this question appears/);
  assert.match(editor, /Show when an answer equals/);
  assert.match(editor, /Replace with always show/);
  assert.match(editor, /fieldOrderControlled = sourcePlacementControlled \|\| field\?\.presentation === "derived"/);
  assert.match(editor, /function fieldMoveDestination\(/);
  assert.match(editor, /Move earlier in section/);
  assert.match(editor, /Move later in section/);
  assert.match(editor, /editorQuestionDeleteReason\(form, field\.key\)/);
  assert.match(editor, /disabled=\{busy \|\| Boolean\(questionDeleteReason\)\}/);
  assert.match(editor, /Delete question/);
  assert.match(editor, /Require accurate GPS location with each captured photo/);
  assert.match(editor, /type="checkbox" disabled=\{sourcePlacementControlled\} checked=\{Boolean\(field\.requireLocation\)\}/);
  assert.match(editor, /function addDeclaration\(/);
  assert.match(editor, /function moveDeclaration\(/);
  assert.match(editor, /function deleteDeclaration\(/);
  assert.match(editor, /declaration\.key\.startsWith\("custom\."\)/);
  assert.match(editor, /Add signature/);
  assert.match(editor, /Delete signature/);
  assert.match(editor, /disabled=\{!custom\} value=\{declaration\.role\}/);
  assert.doesNotMatch(governance, /Published-ready|Coverage gaps/);
});

function fixture({ libraryOverrides = {}, serverOverrides = {} } = {}) {
  const database = new DatabaseSync(":memory:");
  installEmptyTradeCrews(database);
  database.exec(`CREATE TABLE trade_work_orders (id TEXT, firebase_uid TEXT, record_status TEXT, assignee_member_id TEXT, scheduled_start TEXT, revision INTEGER, stage TEXT);
    CREATE TABLE trade_crm_appointments (id TEXT,work_order_id TEXT,firebase_uid TEXT,assignee_member_id TEXT,status TEXT);
    CREATE TABLE trade_team_sync_changes (owner_uid TEXT, audience_member_id TEXT, entity_type TEXT, entity_id TEXT, operation TEXT, revision INTEGER, changed_at TEXT);
    CREATE TABLE trade_mobile_push_outbox (id TEXT PRIMARY KEY, owner_uid TEXT, audience_member_id TEXT, event_key TEXT UNIQUE, event_type TEXT, entity_type TEXT, entity_id TEXT, payload TEXT, status TEXT, attempts INTEGER, next_attempt_at TEXT, created_at TEXT, updated_at TEXT);
    INSERT INTO trade_work_orders VALUES ('job','owner','active','worker','2026-09-08T09:00:00.000Z',1,'scheduled');
    CREATE TABLE trade_work_order_compliance_intents (id TEXT PRIMARY KEY, work_order_id TEXT, installer_uid TEXT, compliance_organisation_id TEXT, activity_template_id TEXT, status TEXT, intent_snapshot TEXT);
    CREATE TABLE trade_crm_job_details (work_order_id TEXT, firebase_uid TEXT, customer_source TEXT, crm_customer_id TEXT, service_site_id TEXT);
    CREATE TABLE trade_crm_customers (id TEXT, firebase_uid TEXT, first_name TEXT, last_name TEXT, email TEXT, phone TEXT, business_name TEXT, business_number TEXT);
    CREATE TABLE trade_crm_service_sites (id TEXT, firebase_uid TEXT, address_line_1 TEXT, address_line_2 TEXT, suburb TEXT, address_state TEXT, postcode TEXT);
    CREATE TABLE trade_accounts (firebase_uid TEXT, contact_name TEXT, address_line_1 TEXT, suburb TEXT, address_state TEXT, postcode TEXT, document_phone TEXT, phone TEXT, document_email TEXT, email TEXT);
    CREATE TABLE trade_work_order_events (id TEXT, work_order_id TEXT, firebase_uid TEXT, event_type TEXT, summary TEXT, created_at TEXT);
    CREATE TABLE trade_team_members (id TEXT, owner_uid TEXT, member_uid TEXT, status TEXT, display_name TEXT, first_name TEXT, last_name TEXT);
    CREATE TABLE trade_team_member_credentials (id TEXT, owner_uid TEXT, team_member_id TEXT, file_id TEXT, credential_number TEXT, name TEXT, rental_gate TEXT, credential_type TEXT, jurisdiction TEXT, expires_at TEXT, status TEXT, updated_at TEXT);
    CREATE TABLE trade_team_member_files (id TEXT, owner_uid TEXT, team_member_id TEXT, status TEXT, expires_at TEXT);`);
  database.exec(fs.readFileSync(new URL("../drizzle/0170_trade_activity_forms.sql", import.meta.url), "utf8"));
  installFieldCorrectionFixture(database);
  database.exec("INSERT INTO trade_accounts(firebase_uid,address_state) VALUES ('owner','VIC'); INSERT INTO trade_team_members(id,owner_uid,member_uid,status,display_name) VALUES ('worker','owner','owner','active','Fixture owner')");
  installCreditexTrainingFixture(database);
  database.exec("ALTER TABLE trade_team_members ADD COLUMN can_view_field_evidence INTEGER NOT NULL DEFAULT 1");
  const d1 = { prepare(sql) { return { async all() { return { results: database.prepare(sql).all() }; }, bind(...values) { return {
    async first() { return database.prepare(sql).get(...values) || null; },
    async all() { return { results: database.prepare(sql).all(...values) }; },
    async run() { const result = database.prepare(sql).run(...values); return { meta: { changes: Number(result.changes) } }; },
  }; } }; } };
  d1.batch = async (statements) => { database.exec('BEGIN'); try { const results=[]; for (const statement of statements) results.push(await statement.run()); database.exec('COMMIT'); return results; } catch (error) { database.exec('ROLLBACK'); throw error; } };
  const load = (text, imports) => {
    const compiled = ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
    const moduleRecord = { exports: {} };
    new Function("require", "module", "exports", compiled)((name) => { if (name === "@/lib/trade-form-job-progress") return { reconcileTradeFormJobProgress: async () => ({changed:false,stage:"in_progress",blockers:[]}) }; if (name in imports) return imports[name]; const dependency = certificateTestDependency(name); assert.ok(dependency, name); return dependency; }, moduleRecord, moduleRecord.exports);
    return moduleRecord.exports;
  };
  const access = { ownerUid: "owner", actorUid: "owner", isOwner: true, memberId: "worker", jobScope: "team", displayName: "Owner", businessName: "Trade business" };
  const objects = new Map();
  const bucket = { async put(key, bytes) { objects.set(key, bytes); }, async delete(key) { objects.delete(key); },
    async get(key) { const bytes = objects.get(key); return bytes ? { arrayBuffer: async () => new Uint8Array(bytes).buffer } : null; } };
  const server = load(fs.readFileSync(new URL("../src/lib/trade-activity-forms-server.ts", import.meta.url), "utf8"), {
    "./trade-job-collaboration": collaboration,
    "./trade-team-sync-server": syncChanges,
    "./creditex-job-lifecycle-schema-guards": lifecycleGuardFixture(database, FIELD_CORRECTION_GUARD_NAMES),
    "cloudflare:workers": { env: { EVIDENCE: bucket } }, "../../db": { getD1: () => d1 },
    "./trade-team-server": { assignedJob: async (_access, id) => { assert.equal(id, "job"); return { ...database.prepare("SELECT * FROM trade_work_orders WHERE id=?").get(id), assignee_label: "Worker" }; } },
    "./trade-activity-forms-library.ts": library, "./trade-activity-forms.ts": core, "./trade-activity-form-flow.ts": flow,
    "./scheduled-activity-customer-document-receipt.ts": { parseScheduledActivityCustomerDocumentReceipt: () => null },
    "./creditex-official-product-registry-server.ts": { searchOfficialProducts: async () => ({ items: [], matchCount: 0 }) },
    "./trade-activity-forms-pdf.ts": { validateActivityEvidenceBytes },
  });
  const dependencies = {
    "@/lib/rental-form-masters": rentalMasters,
    "../../../../db": { getD1: () => d1 },
    "@/lib/admin-server": { mfaErrorResponse, sameOrigin: () => true, adminJson: (body, status = 200) => Response.json(body, { status }),
      requireAdminIdentity: async () => ({ uid: "aea-admin" }) },
    "@/lib/compliance-access-server": { requireComplianceAccess: async () => ({ uid: "creditex-author", organisationId: "creditex", organisationCode: "CREDITEX-AU", governanceIdentityVerified: true,
      email: "test.author@creditex.example", displayName: "Test Author", role: "admin" }) },
    "@/lib/creditex-field-master-access": { canEditCreditexFieldMasters },
    "@/lib/creditex-official-source-custody-server": { resolveActiveCreditexOfficialSourceOrganisation: async () => "creditex" },
    "@/lib/trade-team-server": { requireInstallerTeamAccess: async () => access }, "@/lib/trade-activity-forms-server": { ...server, ...serverOverrides },
    "@/lib/bounded-json-request": bounded, "@/lib/trade-activity-forms-library": { ...library, ...libraryOverrides }, "@/lib/trade-activity-forms": core,
  };
  const route = load(source, dependencies);
  const save = async (form, expectedVersion = 0, actorMode = "creditex") => {
    const response = await route.POST(new Request("https://test.invalid/api/trade-activity-forms", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "save_master", actorMode, activityTemplateId: form.activityTemplateId, variantId: form.variantId, expectedVersion, form }) }));
    return { status: response.status, body: await response.json() };
  };
  return { database, d1, save, route, objects };
}

test("every unmodified current activity master and premises variant publishes through the real API", async () => {
  const { database, save } = fixture(); let published = 0; const failures = [];
  try {
    for (const item of library.activityFieldCatalogue()) {
      const defaultForm = library.defaultActivityFieldForm(item.activityTemplateId);
      for (const variant of [defaultForm.variantId, ...defaultForm.variantOptions.map((option) => option.id).filter((id) => id !== defaultForm.variantId)]) {
        const form = library.defaultActivityFieldForm(item.activityTemplateId, variant);
        const result = await save(form);
        if (result.status !== 200) failures.push(`${item.activityTemplateId}/${variant}: ${result.status} ${result.body.code}`);
        else {
          const retained = database.prepare("SELECT form_json, form_sha256 FROM trade_activity_field_masters WHERE activity_template_id = ? AND variant_id = ?").get(item.activityTemplateId, variant);
          assert.equal(core.activityHash(JSON.parse(retained.form_json)), retained.form_sha256);
          assert.equal(result.body.expectedVersion, form.version + 1); published++;
        }
      }
    }
    assert.deepEqual(failures, []);
    assert.ok(published >= 195);
    assert.equal(database.prepare("SELECT COUNT(*) n FROM trade_activity_field_masters").get().n, published);
  } finally { database.close(); }
});

test("the save API restores governed fields, source declarations and official-source provenance before publication", async () => {
  const { database, save } = fixture();
  try {
    const baseline = library.defaultActivityFieldForm("veu-6", "veu_6_residential");
    const hostile = structuredClone(baseline);
    const receiptKeys = new Set(Object.values(library.ACTIVITY_BOOKING_DOCUMENT_RECEIPT_KEYS));
    const deletedReceipt = baseline.fields.find((field) => field.key === library.ACTIVITY_BOOKING_DOCUMENT_RECEIPT_KEYS.recipient);
    const evidence = hostile.fields.find((field) => field.key === "evidence.air-conditioner-existing");
    evidence.label = "Optional upload"; evidence.section = "Other"; evidence.phase = "after"; evidence.type = "document";
    evidence.required = false; evidence.requireLocation = false; evidence.help = ""; evidence.sourceRequirementId = "invented"; evidence.evidenceFor = [];
    hostile.fields = hostile.fields.filter((field) => field.key !== deletedReceipt.key);
    hostile.fields.push({ key: "custom.invented_derived", section: "Custom", label: "Invented", type: "text", required: true,
      options: [], help: "", phase: "before", presentation: "derived", autofill: "job.customer.fullName",
      sourceRequirementId: "invented", evidenceFor: ["invented"] });
    delete hostile.fields.find((field) => field.key === "baseline.scenario").optionLabels;
    const sourcedDeclaration = hostile.declarations.find((declaration) => declaration.sourceUrl || declaration.sourceTextSha256);
    assert.ok(sourcedDeclaration);
    const declarationBaseline = baseline.declarations.find((declaration) => declaration.key === sourcedDeclaration.key);
    sourcedDeclaration.title = "Rewritten title"; sourcedDeclaration.text = "Rewritten regulator declaration"; sourcedDeclaration.required = false;
    const deletedDeclaration = hostile.declarations.at(-1);
    hostile.declarations = hostile.declarations.filter((declaration) => declaration.key !== deletedDeclaration.key);
    const editableDeclaration = { key: "custom.creditex_field_authority", title: "Creditex edited field authority", role: "customer", phase: "before",
      required: true, text: "Creditex edited source-unbound declaration.", sourceUrl: "", sourceTextSha256: "" };
    hostile.declarations.push(editableDeclaration);
    const removedSource = hostile.sources.shift();
    hostile.sources.push({ title: removedSource.title, url: "https://example.com/replacement", sha256: "a".repeat(64) },
      { title: "Creditex supplemental implementation note", url: "https://example.com/supplemental", sha256: "" });

    const result = await save(hostile);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    const governed = result.body.form;
    assert.deepEqual(governed.fields.find((field) => field.key === evidence.key), baseline.fields.find((field) => field.key === evidence.key));
    assert.deepEqual(governed.fields.find((field) => field.key === deletedReceipt.key), deletedReceipt);
    assert.equal(governed.fields.filter((field) => receiptKeys.has(field.key)).length, receiptKeys.size);
    const invented = governed.fields.find((field) => field.key === "custom.invented_derived");
    assert.equal(invented.presentation, undefined); assert.equal(invented.autofill, undefined);
    assert.equal(invented.sourceRequirementId, undefined); assert.equal(invented.evidenceFor, undefined);
    assert.ok(governed.fields.find((field) => field.key === "baseline.scenario").options.every((option) =>
      governed.fields.find((field) => field.key === "baseline.scenario").optionLabels[option]));
    assert.deepEqual(governed.declarations.find((declaration) => declaration.key === sourcedDeclaration.key), JSON.parse(JSON.stringify(declarationBaseline)));
    assert.deepEqual(governed.declarations.find((declaration) => declaration.key === deletedDeclaration.key), JSON.parse(JSON.stringify(deletedDeclaration)));
    assert.equal(governed.declarations.find((declaration) => declaration.key === editableDeclaration.key).title, "Creditex edited field authority");
    assert.equal(governed.declarations.find((declaration) => declaration.key === editableDeclaration.key).text, "Creditex edited source-unbound declaration.");
    assert.deepEqual(governed.sources.slice(0, baseline.sources.length), baseline.sources);
    assert.ok(governed.sources.some((sourceItem) => sourceItem.url === "https://example.com/supplemental"));
    assert.ok(!governed.sources.some((sourceItem) => sourceItem.url === "https://example.com/replacement"));
    const retained = JSON.parse(database.prepare("SELECT form_json FROM trade_activity_field_masters").get().form_json);
    assert.deepEqual(retained, governed);
  } finally { database.close(); }
});

test("the save API validates the governed output before writing it", async () => {
  const { database, save } = fixture({ libraryOverrides: { applyDefaultActivityFormPolicy(form) {
    return { ...form, fields: [...form.fields, structuredClone(form.fields[0])] };
  } } });
  try {
    const result = await save(library.defaultActivityFieldForm("veu-6", "veu_6_residential"));
    assert.equal(result.status, 400); assert.equal(result.body.code, "INVALID_ACTIVITY_MASTER");
    assert.equal(database.prepare("SELECT COUNT(*) count FROM trade_activity_field_masters").get().count, 0);
  } finally { database.close(); }
});

test("customer email delivery is not mapped to a field progression blocker", () => {
  assert.doesNotMatch(source, /ACTIVITY_CUSTOMER_DOCUMENTS_NOT_ACCEPTED|Resend the required customer documents/);
});

function editableForm() {
  const base = library.defaultActivityFieldForm(library.activityFieldCatalogue()[0].activityTemplateId);
  const field = (key, phase = "before") => ({ key, phase, label: key, section: "Customer", type: "text", required: true, help: "", options: [] });
  return { ...base, fields: [...base.fields, field("custom.scope"), field("binding.test_customer_name"), field("custom.model", "after")],
    declarations: [...base.declarations, { key: "custom.customer", title: "Customer", role: "customer", phase: "before", required: true,
      text: "I am {{test_customer_name}}.", sourceUrl: "", sourceTextSha256: "" }] };
}

test("edited masters reject missing, later-stage, cyclic or non-answer condition inputs and impossible signature bindings", async () => {
  const { database, save } = fixture();
  const cases = [
    ["missing condition input", (form) => { form.fields.find((field) => field.key === "custom.scope").condition = { fieldKey: "missing", equals: "yes" }; }],
    ["before field depends on after answer", (form) => { form.fields.find((field) => field.key === "custom.scope").condition = { fieldKey: "custom.model", equals: "yes" }; }],
    ["self-dependent question", (form) => { form.fields.find((field) => field.key === "custom.scope").condition = { fieldKey: "custom.scope", equals: "yes" }; }],
    ["mutual dependency", (form) => { form.fields.find((field) => field.key === "custom.scope").condition = { fieldKey: "binding.test_customer_name", equals: "yes" };
      form.fields.find((field) => field.key === "binding.test_customer_name").condition = { fieldKey: "custom.scope", equals: "yes" }; }],
    ["condition depends on photo answer", (form) => { form.fields.find((field) => field.key === "custom.model").type = "photo";
      const binding = form.fields.find((field) => field.key === "binding.test_customer_name"); binding.phase = "after"; binding.condition = { fieldKey: "custom.model", equals: "yes" }; }],
    ["numeric comparison depends on text answer", (form) => { form.fields.find((field) => field.key === "custom.model").condition = { fieldKey: "custom.scope", lessThanOrEqual: 1 }; }],
    ["missing declaration binding", (form) => { form.declarations.find((declaration) => declaration.key === "custom.customer").text = "I am {{unknown}}."; }],
    ["before signature needs after binding", (form) => { form.fields.find((field) => field.key === "binding.test_customer_name").phase = "after"; }],
    ["signature binding is an upload", (form) => { form.fields.find((field) => field.key === "binding.test_customer_name").type = "photo"; }],
    ["hidden signature binding", (form) => { form.fields.find((field) => field.key === "binding.test_customer_name").condition = { fieldKey: "custom.scope", equals: "yes" }; }],
    ["before declaration depends on after answer", (form) => { form.declarations.find((declaration) => declaration.key === "custom.customer").condition = { fieldKey: "custom.model", equals: "yes" }; }],
    ["unreachable required select value", (form) => { const scope = form.fields.find((field) => field.key === "custom.scope");
      scope.type = "select"; scope.options = ["one", "two"]; scope.requiredValue = "three"; }],
  ];
  const failures = [];
  try {
    for (const [label, edit] of cases) {
      const form = editableForm(); edit(form);
      const current = database.prepare("SELECT COALESCE(MAX(version),0) version FROM trade_activity_field_masters WHERE activity_template_id = ? AND variant_id = ?").get(form.activityTemplateId, form.variantId).version;
      const result = await save(form, current);
      if (result.status !== 400 || result.body.code !== "INVALID_ACTIVITY_MASTER") failures.push(`${label}: ${result.status} ${result.body.code}`);
    }
    assert.deepEqual(failures, []); assert.equal(database.prepare("SELECT COUNT(*) n FROM trade_activity_field_masters").get().n, 0);
  } finally { database.close(); }
});

test("valid conditional declaration edits publish immediately and stale admin saves preserve the published version", async () => {
  const { database, save } = fixture();
  try {
    const form = editableForm(); form.declarations.find((declaration) => declaration.key === "custom.customer").condition = { fieldKey: "custom.scope", equals: "yes" };
    form.fields.find((field) => field.key === "binding.test_customer_name").condition = { fieldKey: "custom.scope", equals: "yes" };
    const first = await save(form, 0, "admin"); assert.equal(first.status, 200);
    const stale = await save({ ...form, title: "Stale edit" }, 0, "creditex"); assert.equal(stale.status, 409);
    assert.equal(database.prepare("SELECT COUNT(*) n FROM trade_activity_field_masters").get().n, 1);
    assert.equal(JSON.parse(database.prepare("SELECT form_json FROM trade_activity_field_masters").get().form_json).title, form.title);
  } finally { database.close(); }
});

test("custom questions and declarations can be reordered and removed without removing governed defaults", async () => {
  const { database, save } = fixture();
  try {
    const form = editableForm();
    const baseline = library.defaultActivityFieldForm(form.activityTemplateId, form.variantId);
    const bindingIndex = form.fields.findIndex((field) => field.key === "binding.test_customer_name");
    const customField = form.fields.splice(bindingIndex, 1)[0];
    form.fields.splice(form.fields.findIndex((field) => field.key === "custom.scope"), 0, customField);
    const customDeclaration = form.declarations.splice(form.declarations.findIndex((declaration) => declaration.key === "custom.customer"), 1)[0];
    form.declarations.unshift(customDeclaration);
    const first = await save(form);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.ok(first.body.form.fields.findIndex((field) => field.key === "binding.test_customer_name")
      < first.body.form.fields.findIndex((field) => field.key === "custom.scope"));
    assert.equal(first.body.form.declarations[0].key, "custom.customer");

    const next = structuredClone(first.body.form);
    next.fields = next.fields.filter((field) => field.key !== "custom.scope");
    next.declarations = next.declarations.filter((declaration) => declaration.key !== "custom.customer");
    const second = await save(next, first.body.expectedVersion);
    assert.equal(second.status, 200, JSON.stringify(second.body));
    assert.ok(!second.body.form.fields.some((field) => field.key === "custom.scope"));
    assert.ok(!second.body.form.declarations.some((declaration) => declaration.key === "custom.customer"));
    assert.ok(baseline.declarations.every((declaration) => second.body.form.declarations.some((item) => item.key === declaration.key)));
    assert.equal(database.prepare("SELECT COUNT(*) n FROM trade_activity_field_masters").get().n, 2);
  } finally { database.close(); }
});

test("saving and reloading a default master changes newly opened field records while VEU44 supports a manufacturer PDF without invented GPS", async () => {
  const { database, save, route, objects } = fixture();
  const jsonPost = async (body) => {
    const response = await route.POST(new Request("https://test.invalid/api/trade-activity-forms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
    const value = await response.json(); assert.equal(response.status, 200, JSON.stringify(value)); return value;
  };
  try {
    const form = library.defaultActivityFieldForm("veu-44"); form.title = "Creditex edited commercial water heating form";
    const published = await save(form); assert.equal(published.status, 200);
    const reloadedResponse = await route.GET(new Request("https://test.invalid/api/trade-activity-forms?view=masters&actorMode=creditex&activityTemplateId=veu-44"));
    const reloaded = await reloadedResponse.json(); assert.equal(reloaded.form.title, form.title); assert.equal(reloaded.form.version, published.body.form.version);
    database.prepare("INSERT INTO trade_work_order_compliance_intents (id,work_order_id,installer_uid,compliance_organisation_id,activity_template_id,status,intent_snapshot) VALUES ('intent','job','owner','creditex','veu-44','planned','{}')").run();
    let { record } = await jsonPost({ action: "open", workOrderId: "job", intentId: "intent" });
    assert.equal(record.form.version, published.body.form.version); assert.equal(record.form.title, form.title);
    assert.equal(record.formSha256, core.activityHash(published.body.form));
    const plate = "baseline.product_plate_readable";
    const photoField = form.fields.find((field) => field.key === "evidence.ci-water-heater-existing-product");
    const documentField = form.fields.find((field) => field.key === "evidence.ci-water-heater-existing-product.manufacturer");
    const visiblePhoto = flow.expandedActivityFields(form, { [plate]: true });
    assert.ok(visiblePhoto.some((field) => field.key === photoField.key)); assert.ok(!visiblePhoto.some((field) => field.key === documentField.key));
    assert.equal(photoField.type, "photo"); assert.equal(photoField.requireLocation, true);
    ({ record } = await jsonPost({ action: "save", recordId: record.id, expectedRevision: record.revision, answers: { ...record.answers, [plate]: false } }));
    const visibleDocument = flow.expandedActivityFields(record.form, record.answers);
    assert.ok(visibleDocument.some((field) => field.key === documentField.key)); assert.ok(!visibleDocument.some((field) => field.key === photoField.key));
    const pdf = await PDFDocument.create(); pdf.addPage(); const bytes = await pdf.save();
    const upload = new FormData(); upload.append("recordId", record.id); upload.append("expectedRevision", String(record.revision));
    upload.append("fieldKey", documentField.key); upload.append("file", new Blob([bytes], { type: "application/pdf" }), "manufacturer-information.pdf");
    const response = await route.POST(new Request("https://test.invalid/api/trade-activity-forms", { method: "POST", body: upload }));
    const uploaded = await response.json(); assert.equal(response.status, 200, JSON.stringify(uploaded));
    const evidence = uploaded.record.evidence[0]; assert.equal(evidence.contentType, "application/pdf");
    assert.equal(evidence.latitude, null); assert.equal(evidence.longitude, null); assert.equal(evidence.metadataOrigin, "file_upload");
    assert.equal(evidence.sha256, core.activityHash(bytes)); assert.equal(objects.size, 1);
  } finally { database.close(); }
});

test("rental masters require the publishing role, freeze labels and enforce valid custom answers", async t => {
  const { database, d1, route } = fixture();
  t.after(() => database.close());
  database.exec("CREATE TABLE compliance_organisations(id TEXT PRIMARY KEY, organisation_code TEXT, status TEXT); INSERT INTO compliance_organisations VALUES('creditex','CREDITEX-AU','active')");
  const endpoint = "https://test.invalid/api/trade-activity-forms";
  const get = (kind, actorMode) => route.GET(new Request(endpoint + "?view=rental_master&actorMode=" + actorMode + "&kind=" + kind));
  const publish = (master, actorMode) => route.POST(new Request(endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "publish_rental_master", actorMode, kind: master.kind, expectedVersion: master.version, questions: master.questions }) }));
  assert.equal((await get("gas", "trade")).status, 403);
  assert.equal((await route.POST(new Request(endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "preview_rental_master", actorMode: "trade", kind: "gas" }) }))).status, 403);
  for (const kind of ["minimum_standards", "gas", "electrical", "electrical_visual"]) {
    const { master } = await (await get(kind, "admin")).json();
    assert.equal(master.version, 0);
    const target = kind === "minimum_standards" ? master.questions.find(q => q.key === "cooktop_function")
      : master.questions.find(q => q.options.length && (kind !== "gas" || q.key.startsWith("gas.appliance.")));
    assert.ok(target);
    target.label = "Updated inspection question";
    target.options[0].label = "Inspection recorded";
    const extra = { key: "extra_" + crypto.randomUUID(), type: "select", required: true, label: "What was checked?", options: ["Unit A", "Unit B"] };
    target.extras.push(extra, { key: "extra_" + crypto.randomUUID(), type: "notes", required: false, label: "Follow-up", options: [] });
    for (const q of master.questions) if (q.notes !== undefined) q.notes = false;
    assert.equal((await publish(master, "trade")).status, 403);
    const original = target.options[0].value;
    target.options[0].value = "bypass";
    assert.equal((await publish(master, "admin")).status, 400);
    target.options[0].value = original;
    const published = await publish(master, "creditex");
    assert.equal(published.status, 200, JSON.stringify(await published.clone().json()));
    assert.equal((await publish(master, "admin")).status, 409);
    const first = await rentalMasters.rentalMaster(d1, kind);
    assert.equal(first.version, 1);
    if (kind === "minimum_standards") {
      const form = (await rentalMasters.publishedRentalSnapshot(d1, [kind], "current_minimum_standards")).modules[kind];
      const check = form.sections.flatMap(s => s.checks).find(q => q.key === target.key);
      assert.equal(check.masterQuestion.notes, false);
      assert.equal(check.prompt, target.label);
      assert.deepEqual(rentalAssessorFields(check, { templateVersion: 5 }).slice(-2).map(f => f.input), ["select", "textarea"]);
      const answer = { checkKey: check.key, outcome: original, response: { [extra.key]: "Unit A" } };
      assert.equal(rentalReportAnswerPresentation(answer, { check, moduleKey: kind }).label, target.options[0].label);
      assert.equal(rentalReportObservationEntries(answer).find(([key]) => key === extra.key)[1], "Unit A");
      assert.equal(rentalObservationResponseLabel(extra.key, check.key, { [extra.key]: extra.label }), extra.label);

      // A master published before retirement must still pass integrity checks and be editable.
      const legacy = structuredClone(first);
      const cooktop = legacy.questions.find(q => q.key === target.key);
      cooktop.options.splice(2, 0, { value: "specialist_verification_required", label: "Needs verification" });
      cooktop.help = "Record only what you observed or tested. Use Specialist verification required when the answer needs a licensed or suitably qualified person.";
      const insert = database.prepare(`INSERT INTO trade_activity_field_masters
        (id, organisation_id, activity_template_id, variant_id, version, form_json, form_sha256, published_by_uid, published_at)
        SELECT ?, organisation_id, activity_template_id, variant_id, ?, ?, ?, published_by_uid, published_at
        FROM trade_activity_field_masters WHERE activity_template_id='tlink-rental-minimum_standards' AND version=1`);
      legacy.version = 2;
      insert.run(crypto.randomUUID(), legacy.version, JSON.stringify(legacy), core.activityHash(first));
      await assert.rejects(rentalMasters.rentalMaster(d1, kind), /ACTIVITY_MASTER_INTEGRITY_FAILED/);
      legacy.version = 3;
      insert.run(crypto.randomUUID(), legacy.version, JSON.stringify(legacy), core.activityHash(legacy));
      const edited = (await (await get(kind, "admin")).json()).master;
      const current = edited.questions.find(q => q.key === target.key);
      assert.deepEqual(current.options, target.options);
      assert.doesNotMatch(current.help, /specialist verification/i);
      assert.equal(current.notes, false);
      assert.deepEqual(current.extras, target.extras);
      current.label = "Updated after retirement";
      assert.equal((await publish(edited, "admin")).status, 200);
      const next = await rentalMasters.publishedRentalSnapshot(d1, [kind], "current_minimum_standards");
      const nextCooktop = next.modules[kind].sections.flatMap(section => section.checks).find(q => q.key === target.key);
      assert.deepEqual(nextCooktop.outcomeOptions, target.options);
      assert.equal(nextCooktop.prompt, current.label);
    } else {
      const form = await rentalMasters.publishedSafetyForm(d1, kind);
      assert.equal(form.version, 3);
      assert.equal(form.fields.find(f => f.key === target.key).label, target.label);
      assert.equal(form.fields.find(f => f.key === target.key).optionLabels[original], target.options[0].label);
      assert.ok(!form.fields.some(f => f.key === "gas.additional_comments"));
      assert.throws(() => core.normaliseActivityAnswers(form, { [extra.key]: "Unit C" }), /INVALID_ACTIVITY_OPTION/);
      if (kind === "gas") assert.ok(flow.expandedActivityFields(form, { "$repeat.appliances": 2 }).some(f => f.key === extra.key + "[1]"));
      first.questions.find(q => q.key === target.key).extras = [];
      assert.equal((await publish(first, "admin")).status, 200);
      assert.deepEqual(await rentalMasters.publishedSafetyForm(d1, kind, 3), form);
      assert.ok(!(await rentalMasters.publishedSafetyForm(d1, kind)).fields.some(f => f.key === extra.key));
    }
  }
});
