import { installEmptyTradeCrews } from "./helpers/trade-crews-fixture.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import ts from 'typescript';
import { mfaErrorResponse } from './helpers/admin-response-fixture.mjs';
import * as catalogue from '../src/lib/australian-government-program-catalogue.ts';
import * as forms from '../src/lib/trade-activity-forms-library.ts';
import * as rentalMasters from '../src/lib/rental-form-masters.ts';
import * as rental from '../src/lib/trade-rental-assessment.mjs';
import * as safety from '../src/lib/rental-safety-visit.mjs';
import * as rentalGuards from '../src/lib/trade-rental-schema-guards.ts';
import * as credentials from '../src/lib/trade-rental-credentials.ts';
import * as serviceCatalogue from '../src/lib/energy-service-catalogue.mjs';
import * as jobCollaboration from '../src/lib/trade-job-collaboration.ts';
import * as bounded from '../src/lib/bounded-json-request.ts';
import { certificateTestDependency, installCreditexTrainingFixture } from './helpers/creditex-training-fixture.mjs';

const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
function load(path, mocks) {
  const output = ts.transpileModule(read(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const record = { exports: {} };
  new Function('require', 'module', 'exports', output)((name) => {
    if (name in mocks) return mocks[name];
    if (/trade-job-collaboration(?:\.ts)?$/.test(name)) return jobCollaboration;
    const dependency = certificateTestDependency(name);
    if (dependency) return dependency;
    throw new Error(`Unmocked import ${name}`);
  }, record, record.exports);
  return record.exports;
}
const intent = load('src/lib/trade-compliance-intent.ts', { './australian-government-program-catalogue': catalogue });
const sync = load('src/lib/trade-team-sync-server.ts', {});

function fixture(accessOverrides = {}) {
  const database = new DatabaseSync(':memory:');
  installEmptyTradeCrews(database);
  database.exec(`
    CREATE TABLE trade_work_orders(id text primary key, firebase_uid text, partner_type text, source_type text,
      source_reference text, work_number text, assignee_member_id text, assignee_label text, stage text, service_category text,
      revision integer, record_status text, scheduled_start text, scheduled_end text, updated_at text);
    CREATE TABLE trade_crm_job_details(work_order_id text, firebase_uid text, crm_customer_id text, service_site_id text, customer_source text, building_type text);
    CREATE TABLE trade_crm_customers(id text primary key, firebase_uid text, first_name text, last_name text, business_name text, email text, phone text, record_status text);
    CREATE TABLE trade_crm_service_sites(id text primary key, firebase_uid text, customer_id text, address_line_1 text, address_line_2 text, suburb text, address_state text, postcode text, record_status text);
    CREATE TABLE trade_team_members(id text primary key, owner_uid text, member_uid text, display_name text, capabilities text, status text);
    CREATE TABLE trade_team_member_credentials(id text primary key, owner_uid text, team_member_id text, file_id text, credential_type text, credential_number text, jurisdiction text, status text, expires_at text);
    CREATE TABLE trade_team_member_files(id text primary key, owner_uid text, team_member_id text, status text, expires_at text);
    CREATE TABLE trade_crm_appointments(id text primary key, work_order_id text, firebase_uid text, status text, starts_at text);
    CREATE TABLE trade_crm_job_media(id text primary key, work_order_id text, firebase_uid text);
    CREATE TABLE trade_work_order_events(id text, work_order_id text, firebase_uid text, event_type text, summary text NOT NULL, created_at text);
    CREATE TABLE trade_team_sync_changes(owner_uid text, audience_member_id text, entity_type text, entity_id text, operation text, revision integer, changed_at text);
    CREATE TABLE trade_mobile_push_outbox(id text, owner_uid text, audience_member_id text, event_key text, event_type text, entity_type text, entity_id text, payload text, status text, attempts integer, next_attempt_at text, created_at text, updated_at text);
    CREATE TABLE compliance_organisations(id text primary key, organisation_code text, status text);
    INSERT INTO trade_work_orders VALUES('job','owner','installer','internal','','TLJ-TEST','worker','Assessor','scheduled','electrical',4,'active','2026-09-10T11:00','2026-09-10T12:00','before');
    INSERT INTO trade_crm_job_details VALUES('job','owner','customer','site','trade_owned','house_townhouse');
    INSERT INTO trade_crm_customers VALUES('customer','owner','Jane','Smith','','jane@example.test','0400000000','active');
    INSERT INTO trade_crm_service_sites VALUES('site','owner','customer','1 Test Road','','Melbourne','VIC','3000','active');
    INSERT INTO trade_team_members VALUES('worker','owner','owner','Assessor','[]','active');
    INSERT INTO trade_crm_appointments VALUES('appointment','job','owner','scheduled','2026-09-10T11:00');
    INSERT INTO compliance_organisations VALUES('creditex','CREDITEX-AU','active');
    ALTER TABLE trade_crm_appointments ADD COLUMN assignee_member_id text NOT NULL DEFAULT '';
    UPDATE trade_crm_appointments SET assignee_member_id='worker';
    ALTER TABLE trade_team_members ADD COLUMN can_view_field_evidence integer NOT NULL DEFAULT 0;
    UPDATE trade_team_members SET can_view_field_evidence=1 WHERE id='worker';
  `);
  // Execute the actual production rental tables and scope amendments, plus the intent table/key migrations.
  database.exec(read('drizzle/0170_trade_activity_forms.sql').split(';')[0]);
  database.exec(read('drizzle/0160_trade_rental_inspections.sql'));
  database.exec(read('drizzle/0161_trade_field_access_and_rental_scope.sql'));
  database.exec(read('drizzle/0171_trade_rental_assessment_scope.sql'));
  database.exec(read('drizzle/0266_trade_job_form_history.sql'));
  database.exec(read('drizzle/0115_trade_creditex_job_intent.sql'));
  database.exec(read('drizzle/0119_trade_multi_activity_jobs.sql').split('ALTER TABLE `compliance_cases`')[0]);
  database.exec(`CREATE TABLE trade_accounts(firebase_uid TEXT PRIMARY KEY, abn TEXT, business_name TEXT);
    INSERT INTO trade_accounts VALUES('owner','53004085616','Training fixture Pty Ltd');`);
  installCreditexTrainingFixture(database);
  let beforeBatch = null;
  const db = {
    prepare(sql) {
      const statement = (values = []) => ({
        bind: (...next) => statement(next),
        first: async () => database.prepare(sql).get(...values) || null,
        all: async () => ({ results: database.prepare(sql).all(...values) }),
        run: async () => ({ meta: { changes: Number(database.prepare(sql).run(...values).changes) } }),
      });
      return statement();
    },
    async batch(statements) {
      const callback = beforeBatch; beforeBatch = null; callback?.();
      database.exec('BEGIN');
      try { const results = []; for (const statement of statements) results.push(await statement.run()); database.exec('COMMIT'); return results; }
      catch (error) { database.exec('ROLLBACK'); throw error; }
    },
  };
  const access = { ownerUid: 'owner', actorUid: 'owner', memberId: 'worker', isOwner: true, jobScope: 'own', canManageJobs: true, ...accessOverrides };
  const teams = load('src/lib/trade-team-server.ts', { '../../db': { getD1: () => db }, './trade-team-permission-policy.mjs': {},
    './trade-crews-server': { applyTradeCrewAccess: async access => access }, './firebase-server': {}, './trade-access-server': {}, './trade-business-context-server': {}, './creditex-schema-guards': {}, './tlink-schema-guards': {}, './trade-field-session-server': {} });
  const route = load('src/app/api/field/job-activities/route.ts', {
    '../../../../../db': { getD1: () => db },
    '@/lib/admin-server': { mfaErrorResponse, cleanAdminText: (value, max) => String(value || '').trim().slice(0, max),
      sameOrigin: (request) => !request.headers.get('origin') || request.headers.get('origin') === new URL(request.url).origin,
      adminJson: (body, status = 200) => Response.json(body, { status }) },
    '@/lib/trade-team-server': { requireInstallerTeamAccess: async () => access, canManageJobs: teams.canManageJobs, assignedJob: teams.assignedJob },
    '@/lib/trade-team-sync-server': sync, '@/lib/australian-government-program-catalogue': catalogue,
    '@/lib/trade-activity-forms-library': forms, '@/lib/trade-compliance-intent': intent,
    '@/lib/rental-form-masters': rentalMasters, '@/lib/rental-safety-visit.mjs': safety, '@/lib/trade-rental-assessment.mjs': rental, '@/lib/trade-rental-schema-guards': rentalGuards,
    '@/lib/trade-rental-credentials': credentials, '@/lib/bounded-json-request': bounded,
    '@/lib/energy-service-catalogue.mjs': serviceCatalogue,
  });
  const get = () => route.GET(new Request('https://example.test/api/field/job-activities?workOrderId=job'));
  const post = (extra, headers = {}) => route.POST(new Request('https://example.test/api/field/job-activities', {
    method: 'POST', headers, body: JSON.stringify({ workOrderId: 'job', expectedRevision: 4, ...extra }),
  }));
  return { database, db, access, get, post, beforeBatch: (callback) => { beforeBatch = callback; } };
}

test('existing electrical job offers real rental, VEU and STC forms with availability reasons', async () => {
  const f = fixture(); const response = await f.get(); assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.rentalModules.find((item) => item.id === 'minimum_standards').unavailableReason, '');
  assert.ok(!body.rentalModules.some(item => ['electrical_safety_check', 'gas_safety_check'].includes(item.id)));
  assert.deepEqual(body.rentalVisits.map(item => item.id), ['smoke_blinds_visit']);
  assert.ok(body.activities.some((item) => item.programCode === 'VEU' && !item.unavailableReason));
  assert.ok(body.programs.some((item) => item.label.includes('STC')));
  for (const activity of body.activities.filter((item) => !forms.activityFieldCatalogue().some((form) => form.activityTemplateId === item.id))) {
    assert.match(activity.unavailableReason, /not available/);
  }
});

for (const [moduleKey, presetKey, gate] of [
  ['electrical_safety_check', 'electrical_smoke_blinds_visit', 'licensed_electrician'],
  ['gas_safety_check', 'gas_smoke_blinds_visit', 'licensed_gasfitter'],
]) {
  test(`new ${moduleKey} and its visit cannot bypass the official form through direct API requests`, async () => {
    const f = fixture(); qualifyVisit(f, gate);
    for (const selection of [{ kind: 'rental', moduleKey }, { kind: 'rental_visit', presetKey }]) {
      const response = await f.post(selection);
      assert.equal(response.status, 409);
      assert.match((await response.json()).error, /official electrical or gas safety check.*Forms/);
      assert.equal(f.database.prepare('SELECT count(*) n FROM trade_rental_inspections').get().n, 0);
      assert.equal(f.database.prepare('SELECT count(*) n FROM trade_rental_inspection_modules').get().n, 0);
      assert.equal(f.database.prepare('SELECT count(*) n FROM trade_work_order_events').get().n, 0);
      assert.equal(f.database.prepare('SELECT revision FROM trade_work_orders').get().revision, 4);
    }
  });

  test(`existing ${moduleKey} remains discoverable and an acknowledged add preserves its saved answers`, async () => {
    const f = fixture();
    assert.equal((await f.post({ kind: 'rental', moduleKey: 'minimum_standards' })).status, 200);
    const inspection = f.database.prepare('SELECT * FROM trade_rental_inspections').get();
    const template = rental.rentalAssessmentTemplateSnapshot([moduleKey]).modules[moduleKey];
    const now = '2026-09-10T00:00:00.000Z';
    f.database.prepare('UPDATE trade_rental_inspections SET selected_modules_snapshot=?,module_selection_snapshot=?')
      .run(JSON.stringify(['minimum_standards', moduleKey]), JSON.stringify(['minimum_standards', moduleKey]));
    f.database.prepare(`INSERT INTO trade_rental_inspection_modules
      (id,inspection_id,firebase_uid,module_key,required,selected_required,status,template_version,template_name,
       required_capability,template_snapshot,answers,created_at,updated_at)
      VALUES(?,?,?, ?,0,1,'draft',?,?, ?,?, ?,?,?)`)
      .run('historical-check', inspection.id, 'owner', moduleKey, template.templateVersion, template.title,
        template.credentialGate, JSON.stringify(template), '{"savedFinding":"Historical recorded finding"}', now, now);
    const before = f.database.prepare("SELECT * FROM trade_rental_inspection_modules WHERE id='historical-check'").get();
    const catalogue = await (await f.get()).json();
    assert.equal(catalogue.rentalModules.find(item => item.id === moduleKey).added, true);
    assert.equal((await f.post({ kind: 'rental', moduleKey, expectedRevision: 5 })).status, 200);
    assert.deepEqual(f.database.prepare("SELECT * FROM trade_rental_inspection_modules WHERE id='historical-check'").get(), before);
    assert.equal(f.database.prepare('SELECT revision FROM trade_work_orders').get().revision, 5);
    f.database.exec("UPDATE trade_work_orders SET stage='completed'");
    assert.equal((await (await f.get()).json()).rentalModules.find(item => item.id === moduleKey).added, true);
  });
}

for (const capability of ['minimum-rental-standards', 'rental-inspection']) {
  test(`assigned staff can attach minimum standards with the saved ${capability} service`, async () => {
    const f = fixture({ isOwner: false, actorUid: 'worker-uid' });
    f.database.prepare('UPDATE trade_team_members SET member_uid=?, capabilities=? WHERE id=?')
      .run('worker-uid', JSON.stringify([capability]), 'worker');
    const available = await (await f.get()).json();
    assert.equal(available.rentalModules.find((item) => item.id === 'minimum_standards').unavailableReason, '');
    assert.match(available.activities.find((item) => item.id === 'veu-1').unavailableReason, /work type enabled/,
      'A rental alias cannot enable unrelated program work');
    const response = await f.post({ kind: 'rental', moduleKey: 'minimum_standards' });
    assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
    const inspection = f.database.prepare('SELECT * FROM trade_rental_inspections').get();
    assert.equal(inspection.firebase_uid, 'owner');
    assert.equal(inspection.assessor_uid, 'worker-uid');
    assert.equal(inspection.assessor_member_id, 'worker');
    assert.deepEqual(JSON.parse(inspection.selected_modules_snapshot), ['minimum_standards']);
    assert.equal(f.database.prepare('SELECT revision FROM trade_work_orders').get().revision, 5);
  });
}

test('office-only, unrelated and invalid saved staff services cannot attach rental work', async () => {
  for (const saved of ['[]', '["electrical"]', '{}', 'not-json']) {
    const f = fixture({ isOwner: false, actorUid: 'worker-uid' });
    f.database.prepare('UPDATE trade_team_members SET member_uid=?, capabilities=? WHERE id=?')
      .run('worker-uid', saved, 'worker');
    const available = await (await f.get()).json();
    assert.match(available.rentalModules.find((item) => item.id === 'minimum_standards').unavailableReason, /work type enabled/);
    assert.equal((await f.post({ kind: 'rental', moduleKey: 'minimum_standards' })).status, 409);
    assert.equal(f.database.prepare('SELECT count(*) n FROM trade_rental_inspections').get().n, 0);
    assert.equal(f.database.prepare('SELECT revision FROM trade_work_orders').get().revision, 4);
  }
});

test('canonical rental smoke service still requires the current safety qualification and supporting document', async () => {
  const f = fixture({ isOwner: false, actorUid: 'worker-uid' });
  f.database.prepare('UPDATE trade_team_members SET member_uid=?, capabilities=? WHERE id=?')
    .run('worker-uid', '["minimum-rental-standards"]', 'worker');
  const available = await (await f.get()).json();
  assert.match(available.rentalModules.find((item) => item.id === 'smoke_alarm_check').unavailableReason, /current matching qualification and supporting document/);
  assert.equal((await f.post({ kind: 'rental', moduleKey: 'smoke_alarm_check' })).status, 409);
  assert.equal(f.database.prepare('SELECT count(*) n FROM trade_rental_inspections').get().n, 0);
});

test('a canonical staff rental service removed during attachment rolls back every job write', async () => {
  const f = fixture({ isOwner: false, actorUid: 'worker-uid' });
  f.database.prepare('UPDATE trade_team_members SET member_uid=?, capabilities=? WHERE id=?')
    .run('worker-uid', '["minimum-rental-standards"]', 'worker');
  await rentalGuards.ensureTradeRentalSchemaGuards(f.db);
  f.beforeBatch(() => f.database.exec("UPDATE trade_team_members SET capabilities='[]' WHERE id='worker'"));
  const response = await f.post({ kind: 'rental', moduleKey: 'minimum_standards' });
  assert.equal(response.status, 409, JSON.stringify(await response.clone().json()));
  assert.equal(f.database.prepare('SELECT count(*) n FROM trade_rental_inspections').get().n, 0);
  assert.equal(f.database.prepare('SELECT count(*) n FROM trade_work_order_events').get().n, 0);
  assert.equal(f.database.prepare('SELECT count(*) n FROM trade_team_sync_changes').get().n, 0);
  assert.equal(f.database.prepare('SELECT revision FROM trade_work_orders').get().revision, 4);
});

test('rental attach uses canonical snapshots on the same job and customer and retries without duplicates', async () => {
  const f = fixture(); const result = await f.post({ kind: 'rental', moduleKey: 'minimum_standards' });
  assert.equal(result.status, 200, JSON.stringify(await result.clone().json()));
  const inspection = f.database.prepare('SELECT * FROM trade_rental_inspections').get();
  assert.equal(inspection.work_order_id, 'job'); assert.equal(inspection.inspection_number, 'RMS-TEST');
  assert.deepEqual(JSON.parse(inspection.selected_modules_snapshot), ['minimum_standards']);
  assert.equal(JSON.parse(inspection.property_snapshot).customer.id, 'customer');
  assert.equal(JSON.parse(inspection.property_snapshot).appointment.id, 'appointment');
  const attachedModule = f.database.prepare('SELECT * FROM trade_rental_inspection_modules').get();
  const attachedTemplate = JSON.parse(attachedModule.template_snapshot);
  assert.deepEqual(attachedTemplate, rental.rentalAssessmentTemplateSnapshot(['minimum_standards']).modules.minimum_standards);
  assert.ok(attachedTemplate.sections.flatMap((section) => section.checks).some((check) => check.assessmentPhase === 'energy_readiness_2027'));
  const completionQuery = read('src/app/api/trade-field-work/route.ts').match(/db\.prepare\(`(SELECT COUNT\(\*\) count FROM trade_rental_inspections\s+WHERE work_order_id = \? AND firebase_uid = \? AND status <> 'issued'[^\x60]*)`\)/)?.[1];
  assert.ok(completionQuery, 'The authoritative completion gate must include attached rental reports');
  const outstanding = () => f.database.prepare(completionQuery).get('job', 'owner').count;
  assert.equal(outstanding(), 1, 'The mixed electrical job cannot finish without its rental report');
  const remove = f.database.prepare("INSERT INTO trade_job_form_removals VALUES(?, ?, ?, 'worker', datetime('now'))");
  const key = 'rental:' + inspection.id;
  remove.run('another-owner', 'job', key);
  remove.run('owner', 'another-job', key);
  assert.equal(outstanding(), 1, 'Other jobs and businesses cannot remove the requirement');
  remove.run('owner', 'job', key);
  assert.equal(outstanding(), 0, 'A removed rental form does not block completion');
  f.database.prepare("DELETE FROM trade_job_form_removals WHERE owner_uid = 'owner' AND work_order_id = 'job' AND form_key = ?").run(key);
  assert.equal(outstanding(), 1, 'Restoring the form reinstates the requirement');
  assert.equal(f.database.prepare('SELECT service_category FROM trade_work_orders').get().service_category, 'electrical');
  assert.equal((await f.post({ kind: 'rental', moduleKey: 'minimum_standards' })).status, 200);
  assert.equal(f.database.prepare('SELECT count(*) n FROM trade_rental_inspections').get().n, 1);
  assert.equal(f.database.prepare('SELECT revision FROM trade_work_orders').get().revision, 5);
  assert.equal(f.database.prepare("SELECT count(*) n FROM trade_team_sync_changes WHERE entity_id='job'").get().n, 2);
});

test('activity attachment persists the controlled variant and hash without manufacturing a regulated case', async () => {
  const f = fixture(); const options = await (await f.get()).json();
  const choice = options.activities.find((item) => item.id === 'veu-1'); assert.ok(choice);
  const result = await f.post({ kind: 'program', activityTemplateId: choice.id, programTemplateId: choice.programTemplateId });
  assert.equal(result.status, 200, JSON.stringify(await result.clone().json()));
  const stored = f.database.prepare('SELECT * FROM trade_work_order_compliance_intents').get();
  const snapshot = JSON.parse(stored.intent_snapshot);
  assert.equal(snapshot.activity.variantId, 'veu_1_residential');
  assert.equal(stored.status, 'planned'); assert.equal(stored.compliance_case_id, '');
  assert.equal(stored.intent_snapshot_sha256, createHash('sha256').update(stored.intent_snapshot).digest('hex'));
  assert.equal((await f.post({ kind: 'program', activityTemplateId: choice.id, programTemplateId: choice.programTemplateId })).status, 200);
  assert.equal(f.database.prepare('SELECT count(*) n FROM trade_work_order_compliance_intents').get().n, 1);
});

for (const qualification of ['revoked', 'wrong_activity', 'revoked_during_save']) {
  test(`certificate activity attachment rejects ${qualification} training without partial writes`, async () => {
    const f = fixture();
    const options = await (await f.get()).json();
    const choice = options.activities.find((item) => item.id === 'veu-1');
    assert.ok(choice && !choice.unavailableReason, 'The real approved Activity 1 fixture starts eligible');
    const revoke = () => f.database.exec("UPDATE trade_training_completions SET revoked_at='2026-09-18T01:00:00Z', revocation_note='Revoked by reviewer' WHERE module_id='veu-1'");
    if (qualification === 'wrong_activity') {
      f.database.exec("DELETE FROM trade_training_completions WHERE module_id<>'veu-6'");
    } else if (qualification === 'revoked_during_save') f.beforeBatch(revoke);
    else revoke();
    const result = await f.post({ kind: 'program', activityTemplateId: choice.id, programTemplateId: choice.programTemplateId });
    assert.equal(result.status, 409, JSON.stringify(await result.clone().json()));
    assert.equal(f.database.prepare('SELECT count(*) n FROM trade_work_order_compliance_intents').get().n, 0);
    assert.equal(f.database.prepare('SELECT count(*) n FROM trade_work_order_events').get().n, 0);
    assert.equal(f.database.prepare('SELECT count(*) n FROM trade_team_sync_changes').get().n, 0);
    assert.equal(f.database.prepare('SELECT revision FROM trade_work_orders').get().revision, 4);
  });
}

test('scope, terminal jobs, jurisdiction, stale revision and invalid choices fail without attaching data', async () => {
  for (const scenario of ['permission', 'assignment', 'protected', 'cancelled', 'state', 'revision', 'choice', 'origin']) {
    const f = fixture(scenario === 'permission' ? { isOwner: false, canManageJobs: false } : scenario === 'assignment' ? { isOwner: false, memberId: 'other' } : {});
    if (scenario === 'protected') f.database.exec("UPDATE trade_crm_job_details SET customer_source='platform_private'");
    if (scenario === 'cancelled') f.database.exec("UPDATE trade_work_orders SET stage='cancelled'");
    if (scenario === 'state') f.database.exec("UPDATE trade_crm_service_sites SET address_state='NSW'");
    const result = await f.post({ kind: 'rental', moduleKey: scenario === 'choice' ? 'fake' : 'minimum_standards', ...(scenario === 'revision' ? { expectedRevision: 3 } : {}) }, scenario === 'origin' ? { origin: 'https://other.test' } : {});
    assert.ok(result.status >= 400 && result.status < 500, `${scenario}: ${result.status}`);
    assert.equal(f.database.prepare('SELECT count(*) n FROM trade_rental_inspections').get().n, 0);
  }
});

test('job changed during attach rolls back the module, inspection and sync events', async () => {
  const f = fixture(); await rentalGuards.ensureTradeRentalSchemaGuards(f.db);
  f.beforeBatch(() => f.database.exec('UPDATE trade_work_orders SET revision=7'));
  const result = await f.post({ kind: 'rental', moduleKey: 'minimum_standards' }); assert.equal(result.status, 409);
  assert.equal(f.database.prepare('SELECT count(*) n FROM trade_rental_inspections').get().n, 0);
  assert.equal(f.database.prepare('SELECT count(*) n FROM trade_team_sync_changes').get().n, 0);
});

test('worker deactivated during attach cannot gain a new activity through a stale capability check', async () => {
  const f = fixture(); await rentalGuards.ensureTradeRentalSchemaGuards(f.db);
  f.beforeBatch(() => f.database.exec("UPDATE trade_team_members SET status='inactive'"));
  assert.equal((await f.post({ kind: 'rental', moduleKey: 'minimum_standards' })).status, 409);
  assert.equal(f.database.prepare('SELECT count(*) n FROM trade_rental_inspections').get().n, 0);
  assert.equal(f.database.prepare('SELECT revision FROM trade_work_orders').get().revision, 4);
});

test('rental smoke module requires a current credential and merges without changing existing answers', async () => {
  const f = fixture(); assert.equal((await f.post({ kind: 'rental', moduleKey: 'minimum_standards' })).status, 200);
  assert.equal((await f.post({ kind: 'rental', moduleKey: 'smoke_alarm_check', expectedRevision: 5 })).status, 409);
  f.database.exec(`INSERT INTO trade_team_member_files VALUES('file','owner','worker','active','2099-01-01');
    INSERT INTO trade_team_member_credentials VALUES('credential','owner','worker','file','training','123456789','VIC','active','2099-01-01','suitably_qualified_smoke_alarm_worker');
    UPDATE trade_rental_inspection_modules SET answers='{"occupancy":"occupied"}';`);
  const result = await f.post({ kind: 'rental', moduleKey: 'smoke_alarm_check', expectedRevision: 5 });
  assert.equal(result.status, 200, JSON.stringify(await result.clone().json()));
  assert.equal(f.database.prepare('SELECT count(*) n FROM trade_rental_inspection_modules').get().n, 2);
  assert.equal(f.database.prepare("SELECT answers FROM trade_rental_inspection_modules WHERE module_key='minimum_standards'").get().answers, '{"occupancy":"occupied"}');
  assert.deepEqual(JSON.parse(f.database.prepare('SELECT selected_modules_snapshot FROM trade_rental_inspections').get().selected_modules_snapshot), ['minimum_standards', 'smoke_alarm_check']);
});

test('native entry exposes activities before supporting forms and uses the existing form runners', () => {
  const library = read('mobile/src/components/field-form-library.tsx');
  assert.ok(library.indexOf('<FieldJobActivityPicker') < library.indexOf('Supporting forms'));
  const job = read('mobile/src/app/job/[id].tsx');
  assert.match(job, /job\.rentalInspection && activeFormId === 'rental'/);
  assert.match(job, /job\.rentalInspection && job\.rentalInspection\.status !== 'issued'/);
  assert.match(job, /onPress=\{\(\) => setActiveFormId\('form-library'\)\}>Add form<\/FieldButton>/);
  assert.match(job, /activeFormId === 'form-library' \? <FieldFormLibrary workOrderId=\{job\.id\}/);
  assert.match(job, /onOpenElectricalAssessment=\{setElectricalAssessmentId\} onOpenSafetyCheck=\{setSafetyCheckId\}/);
});

function qualifyVisit(f, gate = 'licensed_electrician') {
  f.database.exec(`INSERT INTO trade_team_member_files VALUES('file','owner','worker','active','2099-01-01'), ('smoke-file','owner','worker','active','2099-01-01');
    INSERT INTO trade_team_member_credentials VALUES('professional','owner','worker','file','licence','TEST-1','VIC','active','2099-01-01','${gate}');
    INSERT INTO trade_team_member_credentials VALUES('smoke','owner','worker','smoke-file','training','TEST-2','VIC','active','2099-01-01','suitably_qualified_smoke_alarm_worker');`);
}
for (const [presetKey, gate, expectedKeys] of [
  ['smoke_blinds_visit', 'suitably_qualified_smoke_alarm_worker', ['smoke_alarm_check']],
]) {
  test(`${presetKey} atomically attaches exactly this visit and replays without duplicates`, async () => {
    const f = fixture(); qualifyVisit(f, gate);
    const result = await f.post({ kind: 'rental_visit', presetKey });
    assert.equal(result.status, 200, JSON.stringify(await result.clone().json()));
    assert.deepEqual(JSON.parse(f.database.prepare('SELECT selected_modules_snapshot FROM trade_rental_inspections').get().selected_modules_snapshot), expectedKeys);
    const modules = f.database.prepare('SELECT template_version, template_snapshot FROM trade_rental_inspection_modules').all();
    assert.equal(modules.length, 1); assert.ok(modules.every((entry) => entry.template_version === 4));
    assert.ok(JSON.parse(modules.find((entry) => JSON.parse(entry.template_snapshot).key === 'smoke_alarm_check').template_snapshot).sections.some((section) => section.key === 'window_covering_cords'));
    assert.equal((await f.post({ kind: 'rental_visit', presetKey })).status, 200);
    assert.equal(f.database.prepare('SELECT revision FROM trade_work_orders').get().revision, 5);
    assert.equal(f.database.prepare('SELECT count(*) n FROM trade_rental_inspections').get().n, 1);
  });
}
test('a missing or concurrently revoked discipline prevents every module in the visit', async () => {
  for (const concurrent of [false, true]) {
    const f = fixture(); qualifyVisit(f); await rentalGuards.ensureTradeRentalSchemaGuards(f.db);
    const revoke = () => f.database.exec("UPDATE trade_team_member_credentials SET status='revoked' WHERE id='smoke'");
    if (concurrent) f.beforeBatch(revoke); else revoke();
    assert.equal((await f.post({ kind: 'rental_visit', presetKey: 'smoke_blinds_visit' })).status, 409);
    assert.equal(f.database.prepare('SELECT count(*) n FROM trade_rental_inspections').get().n, 0);
    assert.equal(f.database.prepare('SELECT count(*) n FROM trade_rental_inspection_modules').get().n, 0);
    assert.equal(f.database.prepare('SELECT revision FROM trade_work_orders').get().revision, 4);
  }
});
test('adding a visit retains existing answers and rejects an earlier frozen smoke scope', async () => {
  const f = fixture(); qualifyVisit(f);
  assert.equal((await f.post({ kind: 'rental', moduleKey: 'smoke_alarm_check' })).status, 200);
  f.database.exec(`UPDATE trade_rental_inspection_modules SET answers='{"workerName":"Saved worker"}'`);
  const frozen = f.database.prepare('SELECT template_snapshot FROM trade_rental_inspection_modules').get().template_snapshot;
  assert.equal((await f.post({ kind: 'rental_visit', presetKey: 'smoke_blinds_visit', expectedRevision: 5 })).status, 200);
  const saved = f.database.prepare("SELECT * FROM trade_rental_inspection_modules WHERE module_key='smoke_alarm_check'").get();
  assert.equal(saved.template_snapshot, frozen); assert.equal(saved.answers, '{"workerName":"Saved worker"}');
  f.database.exec("UPDATE trade_rental_inspection_modules SET template_version=3 WHERE module_key='smoke_alarm_check'");
  assert.equal((await f.post({ kind: 'rental_visit', presetKey: 'smoke_blinds_visit', expectedRevision: 5 })).status, 409);
  assert.equal(f.database.prepare('SELECT count(*) n FROM trade_rental_inspection_modules').get().n, 1);
});
test('a concurrent inspection edit prevents partially attaching a bundle', async () => {
  const f = fixture(); qualifyVisit(f);
  assert.equal((await f.post({ kind: 'rental', moduleKey: 'minimum_standards' })).status, 200);
  f.beforeBatch(() => f.database.exec('UPDATE trade_rental_inspections SET revision=revision+1'));
  assert.equal((await f.post({ kind: 'rental_visit', presetKey: 'smoke_blinds_visit', expectedRevision: 5 })).status, 409);
  assert.equal(f.database.prepare('SELECT count(*) n FROM trade_rental_inspection_modules').get().n, 1);
  assert.equal(f.database.prepare('SELECT revision FROM trade_work_orders').get().revision, 5);
});
