import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";
import { mfaErrorResponse } from './helpers/admin-response-fixture.mjs';
import { canAssignWithinScope, canRescheduleWithinScope } from "../src/lib/trade-team-permission-policy.mjs";
import * as lifecycleSql from "../src/lib/creditex-job-lifecycle-sql.ts";
import { lifecycleGuardFixture } from "./helpers/creditex-lifecycle-guards-fixture.mjs";
import * as collaboration from "../src/lib/trade-job-collaboration.ts";
import * as jobLifecycle from "../src/lib/trade-job-lifecycle.ts";
import * as crews from "../src/lib/trade-crews.ts";
import * as serviceCatalogue from "../src/lib/energy-service-catalogue.mjs";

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
  const require = (specifier) => Object.hasOwn(mocks, specifier) ? mocks[specifier]
    : specifier.includes('trade-crews') ? crews : specifier.includes('trade-job-collaboration') ? collaboration : specifier.includes('trade-job-lifecycle') ? jobLifecycle : {};
  new Function("require", "module", "exports", output)(require, moduleRecord, moduleRecord.exports);
  return moduleRecord.exports;
}


function fixture(overrides = {}, effects = {}) {
  const database = new DatabaseSync(':memory:');
  database.exec(`
    CREATE TABLE trade_work_orders(id text primary key, firebase_uid text, partner_type text, source_type text,
      source_reference text, assignee_member_id text, assignee_label text, stage text, service_category text,
      revision integer, record_status text, scheduled_start text, scheduled_end text, updated_at text);
    CREATE TABLE trade_crm_job_details(work_order_id text, firebase_uid text, crm_customer_id text, customer_source text);
    CREATE TABLE trade_rental_inspections(id text, firebase_uid text, work_order_id text);
    CREATE TABLE trade_rental_inspection_modules(inspection_id text, firebase_uid text, module_key text, status text);
    CREATE TABLE trade_crm_appointments(id text primary key, work_order_id text, firebase_uid text, revision integer,
      status text, starts_at text, ends_at text, assignee_member_id text, updated_at text, created_at text);
    CREATE TABLE trade_crm_customers(id text primary key, firebase_uid text, first_name text, last_name text,
      business_name text, phone text, email text, updated_at text, record_status text);
    CREATE TABLE trade_crm_customer_contacts(customer_id text, firebase_uid text, first_name text, last_name text,
      phone text, email text, updated_at text, is_primary integer, record_status text);
    CREATE TABLE trade_work_order_events(id text, work_order_id text, firebase_uid text, event_type text, summary text, created_at text);
    CREATE TABLE trade_crm_write_guards(id text, firebase_uid text, operation_id text, step_number integer,
      verified integer CONSTRAINT trade_crm_write_guard_verified_check CHECK(verified = 1), created_at text);
    CREATE TABLE trade_team_members(id text, owner_uid text, display_name text, status text, member_uid text, capabilities text);
    INSERT INTO trade_work_orders VALUES('job','owner','installer','internal','','worker','Worker','scheduled','general',4,'active','2026-10-10','2026-10-10','before');
    INSERT INTO trade_crm_job_details VALUES('job','owner','customer','trade_owned');
    INSERT INTO trade_crm_appointments VALUES('appointment','job','owner',2,'scheduled','2026-10-10T09:00','2026-10-10T10:00','worker','before','before');
    INSERT INTO trade_crm_customers VALUES('customer','owner','Jane','Smith','','0400000000','jane@example.test','before','active');
    INSERT INTO trade_crm_customer_contacts VALUES('customer','owner','Jane','Smith','0400000000','jane@example.test','before',1,'active');
  `);
  const crewMigration = read('../drizzle/0231_trade_crews.sql');
  for (const name of ['job_scope','schedule_scope']) database.exec(`ALTER TABLE trade_team_members ADD COLUMN ${name} TEXT DEFAULT 'own'`);
  for (const name of new Set(crewMigration.match(/\bcan_[a-z_]+/g))) database.exec(`ALTER TABLE trade_team_members ADD COLUMN ${name} INTEGER DEFAULT 0`);
  database.exec(crewMigration);
  const db = testD1(database);
  database.exec(`ALTER TABLE trade_crm_job_details ADD COLUMN pipeline_stage TEXT DEFAULT '';
    CREATE TABLE trade_activity_field_records(id TEXT,work_order_id TEXT,owner_uid TEXT,status TEXT,submitted_at TEXT);
    CREATE TABLE trade_activity_field_record_versions(record_id TEXT,payload TEXT);
    CREATE TABLE compliance_activity_work_pack_instances(id TEXT,compliance_intent_id TEXT,organisation_id TEXT,work_order_id TEXT,status TEXT);
    CREATE TABLE compliance_activity_work_pack_final_records(case_instance_id TEXT,organisation_id TEXT);
    CREATE TABLE trade_work_order_compliance_intents(id TEXT,compliance_organisation_id TEXT,installer_uid TEXT);
    CREATE TABLE trade_job_forms(work_order_id TEXT,firebase_uid TEXT,status TEXT);`);
  const access = { ownerUid: 'owner', actorUid: 'actor', memberId: 'worker', displayName: 'Worker', isOwner: false,
    jobScope: 'own', scheduleScope: 'own', canRescheduleJobs: true, canManageJobs: true, canManageCustomers: true, ...overrides };
  const guards = loadTypescriptModule('../src/lib/trade-compliance-intent-replan-server.ts');
  const teams = loadTypescriptModule('../src/lib/trade-team-server.ts', { '../../db': { getD1: () => db } });
  const messages = []; const calendars = []; const scheduleChanges = [];
  const route = loadTypescriptModule('../src/app/api/field/appointment-actions/route.ts', {
    '../../../../../db': { getD1: () => db },
    '@/lib/admin-server': { mfaErrorResponse, sameOrigin: () => true, cleanAdminText: (value, max) => String(value || '').trim().slice(0,max),
      adminJson: (body,status=200) => Response.json(body,{status}) },
    '@/lib/trade-team-server': { requireInstallerTeamAccess: async () => access,
      assignedJob: teams.assignedJob, canAssignJob: canAssignWithinScope },
    '@/lib/trade-team-permission-policy.mjs': { canRescheduleWithinScope },
    '@/lib/trade-schedule': loadTypescriptModule('../src/lib/trade-schedule.ts'),
    '@/lib/trade-team-sync-server': { nextJobRevision: (value) => Number(value) + 1, jobSyncChangeStatements: () => [] },
    '@/lib/trade-compliance-intent-replan-server': guards,
    '@/lib/trade-calendar-sync-server': { cancelAppointmentInConnectedCalendars: async (...args) => { calendars.push(args); if (effects.calendar) await effects.calendar(...args); return {attempted:1,synced:1,failed:0}; } },
    '@/lib/direct-appointment-invite-server': { sendDirectAppointmentCalendarInvite: async (args) => { messages.push(args); if (effects.email) await effects.email(args); return {status:'accepted'}; } },
    '@/lib/trade-rental-credentials': loadTypescriptModule('../src/lib/trade-rental-credentials.ts'),
    '@/lib/energy-service-catalogue.mjs': serviceCatalogue,
    '@/lib/trade-job-deletion-server': { scheduleJobFileCleanup() {} },
    '@/lib/trade-job-cancellation-server': loadTypescriptModule('../src/lib/trade-job-cancellation-server.ts',{
      './creditex-job-lifecycle-schema-guards':lifecycleGuardFixture(database,['trade_job_cancel_completion_history_guard']),
      './creditex-job-lifecycle-sql':lifecycleSql,
      './creditex-onboarding-server':loadTypescriptModule('../src/lib/creditex-onboarding-server.ts'),
    }),
    '../../trade-schedule/route': { PATCH: async (request) => { const body = await request.json(); scheduleChanges.push(body); if (effects.schedule) await effects.schedule(body, database); return Response.json({ok:true,customerEmails:[],calendarSync:{failed:0}}); } },
  });
  const patch = (action, extra={}) => route.PATCH(new Request('https://example.test/api/field/appointment-actions', {
    method:'PATCH', body:JSON.stringify({workOrderId:'job',action,expectedRevision:4,appointmentId:'appointment',expectedAppointmentRevision:2,...extra}) }));
  return { database, db, access, messages, calendars, scheduleChanges, patch,
    get: (appointmentId = '') => route.GET(new Request(`https://example.test/api/field/appointment-actions?workOrderId=job&appointmentId=${appointmentId}`)) };
}

test('an unscheduled job exposes Schedule and Delete and creates its first appointment through the existing scheduler', async () => {
  const f = fixture({ isOwner: true }, { schedule: (body, database) => {
    database.prepare(`INSERT INTO trade_crm_appointments VALUES('first-appointment','job','owner',1,'scheduled',?,'2026-10-11T11:00',?,'after','after')`).run(body.startsAt, body.memberId);
    database.exec("UPDATE trade_work_orders SET stage='scheduled',revision=5,scheduled_start='2026-10-11',scheduled_end='2026-10-11'");
  } });
  f.database.exec(`DELETE FROM trade_crm_appointments; UPDATE trade_work_orders SET stage='new',scheduled_start='',scheduled_end='';
    CREATE TABLE IF NOT EXISTS trade_team_members(id text, owner_uid text, display_name text, status text, member_uid text, capabilities text);
    CREATE TABLE trade_team_member_credentials(owner_uid text,team_member_id text,file_id text,rental_gate text,status text,credential_number text,jurisdiction text,credential_type text,expires_at text);
    CREATE TABLE trade_team_member_files(id text,owner_uid text,team_member_id text,status text,expires_at text);
    INSERT INTO trade_team_members(id,owner_uid,display_name,status,member_uid,capabilities) VALUES('worker','owner','Worker','active','worker-user','["general"]');`);
  const context = await (await f.get()).json();
  assert.equal(context.appointment, null); assert.equal(context.permissions.schedule, true);
  assert.equal(context.permissions.reschedule, false); assert.equal(context.permissions.deleteJob, true);
  assert.deepEqual(context.assignees, [{ id: 'worker', displayName: 'Worker' }]);
  const response = await f.patch('schedule', { appointmentId: '', expectedAppointmentRevision: 0, startsAt: '2026-10-11T10:00', durationMinutes: 60, memberId: 'worker' });
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  assert.deepEqual(f.scheduleChanges[0], { action: 'schedule_job', workOrderId: 'job', expectedRevision: 4, startsAt: '2026-10-11T10:00', durationMinutes: 60, memberId: 'worker', weekStart: '2026-10-05' });
  const result = await response.json(); assert.equal(result.jobPatch.appointmentId, 'first-appointment');
  assert.equal(result.jobPatch.lifecycleStatus, 'scheduled'); assert.equal(f.messages[0].appointmentId, 'first-appointment');
  assert.equal(f.messages[0].change, undefined, 'the new appointment uses an initial invite');
});

test('unscheduled scheduling cannot bypass protected jobs, assignment permissions or stale revisions', async () => {
  for (const kind of ['protected', 'other-worker', 'no-permission', 'stale', 'existing-appointment']) {
    const f = fixture(kind === 'other-worker' ? { memberId: 'other' } : kind === 'no-permission' ? { canRescheduleJobs: false } : {});
    if (kind !== 'existing-appointment') f.database.exec("DELETE FROM trade_crm_appointments; UPDATE trade_work_orders SET stage='new'");
    if (kind === 'protected') f.database.exec("UPDATE trade_crm_job_details SET customer_source='platform_private'");
    const response = await f.patch('schedule', { appointmentId: '', expectedAppointmentRevision: 0, expectedRevision: kind === 'stale' ? 3 : 4, startsAt: '2026-10-11T10:00', durationMinutes: 60, memberId: 'worker' });
    assert.equal(response.status, ['stale', 'existing-appointment'].includes(kind) ? 409 : 403, kind);
    assert.equal(f.scheduleChanges.length, 0); assert.equal(f.messages.length, 0);
  }
});

test('released public leads expose scheduling and deletion while private opportunities retain their access boundary', async () => {
  for (const released of [true, false]) {
    const f = fixture({ isOwner: true });
    f.database.exec(`DELETE FROM trade_crm_appointments; UPDATE trade_work_orders SET stage='new';
      CREATE TABLE IF NOT EXISTS trade_team_members(id text, owner_uid text, display_name text, status text, member_uid text, capabilities text);
      CREATE TABLE trade_team_member_credentials(owner_uid text,team_member_id text,file_id text,rental_gate text,status text,credential_number text,jurisdiction text,credential_type text,expires_at text);
      CREATE TABLE trade_team_member_files(id text,owner_uid text,team_member_id text,status text,expires_at text);`);
    f.database.prepare('UPDATE trade_work_orders SET source_type=?').run(released ? 'public_lead' : 'opportunity');
    f.database.prepare('UPDATE trade_crm_job_details SET customer_source=?').run(released ? 'public_lead_released' : 'platform_private');
    const response = await f.get(); assert.equal(response.status, 200);
    const context = await response.json();
    for (const permission of ['schedule', 'cancel', 'deleteJob', 'editCustomer']) assert.equal(context.permissions[permission], released, permission);
    assert.equal(Boolean(context.customer), released);
  }
});

test('an unscheduled job cancels without an appointment and a concurrent appointment prevents stale cancellation', async () => {
  for (const race of [false, true]) {
    const f = fixture(); f.database.exec("DELETE FROM trade_crm_appointments; UPDATE trade_work_orders SET stage='new'");
    if (race) f.db.setBeforeBatch(() => f.database.exec("INSERT INTO trade_crm_appointments VALUES('new','job','owner',1,'scheduled','2026-10-11T09:00','2026-10-11T10:00','worker','now','now')"));
    const response = await f.patch('cancel', { appointmentId: '', expectedAppointmentRevision: 0 });
    assert.equal(response.status, race ? 409 : 200);
    assert.equal(f.database.prepare('SELECT stage FROM trade_work_orders').get().stage, race ? 'new' : 'cancelled');
    assert.equal(f.calendars.length, 0); assert.equal(f.messages.length, 0);
  }
});

test('no show removes the slot, preserves the job and evidence identity, and updates connected calendar', async () => {
  const f=fixture();const response=await f.patch('no_show');assert.equal(response.status,200);
  const body=await response.json();assert.equal(body.jobPatch.stage,'no_show');assert.equal(body.jobPatch.scheduledStart,'');
  assert.equal(f.database.prepare('select status from trade_crm_appointments').get().status,'no_show');
  assert.equal(f.database.prepare('select revision from trade_work_orders').get().revision,5);
  assert.equal(f.calendars.length,1);assert.equal(f.messages.length,0);
});

function addPlumberVisit(database) {
  database.exec("INSERT INTO trade_crm_appointments VALUES('plumbing','job','owner',1,'scheduled','2026-10-10T11:00','2026-10-10T12:00','plumber','later','later')");
}

function crewFixture() {
  const f = fixture({ crewId: 'crew', crewLead: true, crewMemberIds: ['worker','plumber'], canAssignJobs: true });
  f.database.exec(`
    INSERT INTO trade_team_members(id,owner_uid,display_name,status,member_uid,capabilities) VALUES ('worker','owner','Worker','active','worker-user','["general"]'),
      ('plumber','owner','Plumber','active','plumber-user','["general"]');
    INSERT INTO trade_crews VALUES ('crew','owner','Crew','Company','worker',1,'now','now');
    INSERT INTO trade_crew_members VALUES ('owner','crew','worker','now'),('owner','crew','plumber','now');
    CREATE TABLE trade_team_member_credentials(owner_uid text,team_member_id text,file_id text,rental_gate text,status text,credential_number text,jurisdiction text,credential_type text,expires_at text);
    CREATE TABLE trade_team_member_files(id text,owner_uid text,team_member_id text,status text,expires_at text);
  `);
  addPlumberVisit(f.database);
  return f;
}

test('crew action contexts and dispatch choices stay inside the crew and cannot delete whole jobs', async t => {
  const f = crewFixture(); t.after(() => f.database.close());
  f.database.exec("INSERT INTO trade_crm_appointments VALUES('outside','job','owner',1,'scheduled','2026-10-10T13:00','2026-10-10T14:00','other','later','later')");
  const response = await f.get('plumbing'); assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.appointments.map(visit => visit.id), ['appointment','plumbing']);
  assert.deepEqual(result.assignees.map(member => member.id).sort(), ['plumber','worker']);
  assert.equal(result.permissions.reschedule, true); assert.equal(result.permissions.cancel, false); assert.equal(result.permissions.deleteJob, false);
  assert.equal((await f.get('outside')).status, 404);
  assert.equal((await f.patch('cancel')).status, 403);
  assert.equal((await f.patch('delete', { confirmDelete: true })).status, 403);
  assert.equal((await f.patch('reschedule', { memberId: 'other', startsAt: '2026-10-11T09:00', durationMinutes: 60 })).status, 403);
  assert.equal(f.scheduleChanges.length, 0); assert.equal(f.calendars.length, 0); assert.equal(f.messages.length, 0);
});

test('crew leads can mark crew visits no-show while ordinary crew workers cannot dispatch', async t => {
  const lead = crewFixture(); t.after(() => lead.database.close());
  const response = await lead.patch('no_show', { appointmentId: 'plumbing', expectedAppointmentRevision: 1 });
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  assert.equal(lead.database.prepare("SELECT status FROM trade_crm_appointments WHERE id='appointment'").get().status, 'scheduled');
  const worker = crewFixture(); t.after(() => worker.database.close());
  Object.assign(worker.access, { crewLead: false, crewMemberIds: ['worker'] });
  assert.equal((await worker.patch('no_show')).status, 403);
  assert.equal((await worker.get('plumbing')).status, 404);
});

test('crew cancellation rechecks new cross-crew visits and lead membership before committing', async t => {
  for (const mutation of [
    "INSERT INTO trade_crm_appointments VALUES('outside','job','owner',1,'scheduled','2026-10-10T13:00','2026-10-10T14:00','other','later','later')",
    "DELETE FROM trade_crew_members WHERE member_id='worker'",
    "DELETE FROM trade_crew_members WHERE member_id='plumber'",
    "UPDATE trade_crews SET lead_member_id='plumber' WHERE id='crew'",
  ]) {
    const f = crewFixture(); t.after(() => f.database.close());
    f.db.setBeforeBatch(() => f.database.exec(mutation));
    const response = await f.patch('cancel');
    assert.equal(response.status, 409, JSON.stringify(await response.clone().json()));
    assert.equal(f.database.prepare('SELECT stage FROM trade_work_orders').get().stage, 'scheduled');
    assert.equal(f.database.prepare("SELECT status FROM trade_crm_appointments WHERE id='appointment'").get().status, 'scheduled');
    assert.equal(f.messages.length, 0); assert.equal(f.calendars.length, 0);
  }
});

test('action context defaults to the current worker and keeps other visits inside schedule scope', async () => {
  const own = fixture({ memberId: 'plumber', canRescheduleJobs: false });
  addPlumberVisit(own.database);
  const personal = await (await own.get()).json();
  assert.equal(personal.appointment.id, 'plumbing');
  assert.deepEqual(personal.appointments.map(visit => visit.id), ['plumbing']);
  assert.equal((await own.get('appointment')).status, 404);

  const team = fixture({ scheduleScope: 'team', canRescheduleJobs: false });
  addPlumberVisit(team.database);
  const defaultContext = await (await team.get()).json();
  assert.equal(defaultContext.appointment.id, 'appointment');
  assert.equal(defaultContext.appointments.length, 2);
  assert.equal((await (await team.get('plumbing')).json()).appointment.id, 'plumbing');
});

test('a secondary worker can mark their selected visit no-show without demoting the shared job or another visit', async () => {
  const f = fixture({ memberId: 'plumber', canManageJobs: false });
  addPlumberVisit(f.database);
  const response = await f.patch('no_show', { appointmentId: 'plumbing', expectedAppointmentRevision: 1 });
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  assert.deepEqual({ ...f.database.prepare('SELECT stage,assignee_member_id,scheduled_start,revision FROM trade_work_orders').get() },
    { stage: 'scheduled', assignee_member_id: 'worker', scheduled_start: '2026-10-10', revision: 5 });
  assert.equal(f.database.prepare("SELECT status FROM trade_crm_appointments WHERE id='appointment'").get().status, 'scheduled');
  assert.equal(f.database.prepare("SELECT status FROM trade_crm_appointments WHERE id='plumbing'").get().status, 'no_show');
  assert.equal((await response.json()).jobPatch.lifecycleStatus, 'scheduled');
  assert.deepEqual(f.calendars, [['owner', 'plumbing']]);
});

test('secondary worker rescheduling delegates the selected visit and cannot target another worker', async () => {
  const f = fixture({ memberId: 'plumber', canManageJobs: false });
  addPlumberVisit(f.database);
  const denied = await f.patch('reschedule', { startsAt: '2026-10-11T11:00', durationMinutes: 60, memberId: 'plumber' });
  assert.equal(denied.status, 404);
  const response = await f.patch('reschedule', { appointmentId: 'plumbing', expectedAppointmentRevision: 1,
    startsAt: '2026-10-11T11:00', durationMinutes: 60, memberId: 'plumber' });
  assert.equal(response.status, 200);
  assert.equal(f.scheduleChanges.length, 1);
  assert.equal(f.scheduleChanges[0].appointmentId, 'plumbing');
  assert.equal(f.scheduleChanges[0].expectedRevision, 1);
  assert.equal(f.scheduleChanges[0].expectedJobRevision, 4);
});

test('ambiguous or mismatched visit mutations fail before changing a shared job', async () => {
  const f = fixture({ isOwner: true });
  addPlumberVisit(f.database);
  const missing = await f.patch('no_show', { appointmentId: '', expectedAppointmentRevision: 0 });
  assert.equal(missing.status, 409);
  assert.equal((await missing.json()).code, 'APPOINTMENT_SELECTION_REQUIRED');
  assert.equal((await f.patch('no_show', { appointmentId: 'another-job-visit' })).status, 404);
  assert.equal(f.database.prepare('SELECT revision FROM trade_work_orders').get().revision, 4);
  assert.equal(f.calendars.length, 0);
});

test('manager cancellation remains job-wide across all workers', async () => {
  const f = fixture({ isOwner: true });
  addPlumberVisit(f.database);
  assert.equal((await f.patch('cancel')).status, 200);
  assert.equal(f.database.prepare("SELECT COUNT(*) count FROM trade_crm_appointments WHERE status='cancelled'").get().count, 2);
  assert.equal(f.database.prepare('SELECT stage FROM trade_work_orders').get().stage, 'cancelled');
  assert.equal(f.calendars.length, 2);
});
test('cancel changes appointment and job status and sends one cancellation update',async()=>{
  const f=fixture();assert.equal((await f.patch('cancel')).status,200);
  assert.equal(f.messages[0].change,'cancelled');assert.equal(f.calendars.length,1);
  assert.equal((await f.patch('cancel')).status,409);assert.equal(f.messages.length,1);
});

test('cancellation cannot bypass current or historical field completion after the job stage changes',async()=>{
  for(const historical of [false,true]){
    const f=fixture();f.database.exec(`UPDATE trade_work_orders SET stage='in_progress';
      INSERT INTO trade_activity_field_records VALUES('signed','job','owner','${historical?'draft':'submitted_for_creditex_review'}','')`);
    if(historical)f.database.exec(`INSERT INTO trade_activity_field_record_versions VALUES('signed','{"status":"submitted_for_creditex_review"}')`);
    assert.equal((await f.patch('cancel')).status,409);assert.equal(f.messages.length,0);assert.equal(f.calendars.length,0);
    assert.equal(f.database.prepare('SELECT status FROM trade_crm_appointments').get().status,'scheduled');
    f.database.close();
  }
});

test('completion arriving during cancellation rolls back job and appointment changes before external effects',async()=>{
  const f=fixture();f.db.setBeforeBatch(()=>f.database.exec(`INSERT INTO trade_activity_field_records VALUES('signed','job','owner','submitted_for_creditex_review','')`));
  assert.equal((await f.patch('cancel')).status,409);assert.equal(f.messages.length,0);assert.equal(f.calendars.length,0);
  assert.equal(f.database.prepare('SELECT stage FROM trade_work_orders').get().stage,'scheduled');
  assert.equal(f.database.prepare('SELECT status FROM trade_crm_appointments').get().status,'scheduled');f.database.close();
});
test('other worker, protected customer and missing permission are rejected without writes or messages',async()=>{
  for(const kind of ['other','protected','permission']) {
    const f=fixture(kind==='other'?{memberId:'other'}:kind==='permission'?{canRescheduleJobs:false}:{});
    if(kind==='protected') f.database.exec("UPDATE trade_crm_job_details SET customer_source='platform_private'");
    assert.equal((await f.patch('cancel')).status,403,kind);
    assert.equal(f.messages.length,0);assert.equal(f.calendars.length,0);
    assert.equal(f.database.prepare('select stage from trade_work_orders').get().stage,'scheduled');
  }
});
test('appointment update rolls back when job changes during write',async()=>{
  const f=fixture();f.db.setBeforeBatch(()=>f.database.exec('UPDATE trade_work_orders SET revision=5'));
  assert.equal((await f.patch('no_show')).status,409);
  assert.equal(f.database.prepare('select status from trade_crm_appointments').get().status,'scheduled');
  assert.equal(f.calendars.length,0);
});
test('reschedule delegates both appointment and job compare-and-swap revisions',async()=>{
  const f=fixture();assert.equal((await f.patch('reschedule',{startsAt:'2026-10-11T10:00',durationMinutes:60,memberId:'worker'})).status,200);
  assert.equal(f.scheduleChanges[0].expectedJobRevision,4);assert.equal(f.scheduleChanges[0].expectedRevision,2);
});
test('contact editing updates primary contact and job revision, and stale customer edits conflict',async()=>{
  const f=fixture();const customer={expectedUpdatedAt:'before',firstName:'Janet',lastName:'Smith',phone:'0411111111',email:'JANET@example.test'};
  assert.equal((await f.patch('update_customer',{customer})).status,200);
  assert.equal(f.database.prepare('select email from trade_crm_customers').get().email,'janet@example.test');
  assert.equal(f.database.prepare('select first_name from trade_crm_customer_contacts').get().first_name,'Janet');
  assert.equal((await f.patch('update_customer',{customer,expectedRevision:5})).status,409);
});


test('reschedule rechecks rental credentials for the new date before calling scheduling', async t => {
 // Keep current credentials valid while testing an appointment past their expiry.
 t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-10-10T00:00:00Z') });
 const f=fixture();f.database.exec(`
 UPDATE trade_work_orders SET service_category='rental-inspection';
 CREATE TABLE IF NOT EXISTS trade_rental_inspections(id text,firebase_uid text,work_order_id text);
 CREATE TABLE IF NOT EXISTS trade_rental_inspection_modules(inspection_id text,firebase_uid text,module_key text,status text);
 CREATE TABLE IF NOT EXISTS trade_team_members(id text,owner_uid text,status text,member_uid text,capabilities text);
 CREATE TABLE trade_team_member_credentials(owner_uid text,team_member_id text,file_id text,rental_gate text,status text,
   credential_number text,jurisdiction text,credential_type text,expires_at text);
 CREATE TABLE trade_team_member_files(id text,owner_uid text,team_member_id text,status text,expires_at text);
 INSERT INTO trade_rental_inspections VALUES('inspection','owner','job');
 INSERT INTO trade_rental_inspection_modules VALUES('inspection','owner','electrical_safety_check','draft');
 INSERT INTO trade_team_members(id,owner_uid,status,member_uid,capabilities) VALUES('worker','owner','active','worker-user','["rental-inspection"]');
 INSERT INTO trade_team_member_files VALUES('file','owner','worker','active','2026-10-12');
 INSERT INTO trade_team_member_credentials VALUES('owner','worker','file','licensed_electrician','active','123','VIC','licence','2026-10-12');`);
 const response=await f.patch('reschedule',{startsAt:'2026-10-13T09:00',durationMinutes:60,memberId:'worker'});
 assert.equal(response.status,409);assert.equal(f.scheduleChanges.length,0);
 const {error}=await response.json();
 assert.match(error,/Visit not changed.*valid licence or qualification.*visit date.*documents in Team/);
 assert.doesNotMatch(error,/not listed|training/i);
 assert.equal((await f.patch('reschedule',{startsAt:'2026-10-11T09:00',durationMinutes:60,memberId:'worker'})).status,200);
 assert.equal(f.scheduleChanges.length,1);
});

test('rental appointment actions accept canonical and legacy service selections in both directions', async t => {
  for (const serviceCategory of ['rental-inspection', 'minimum-rental-standards']) {
    for (const capability of ['rental-inspection', 'minimum-rental-standards']) {
      const f = fixture({ isOwner: true }); t.after(() => f.database.close());
      f.database.prepare('UPDATE trade_work_orders SET service_category=?').run(serviceCategory);
      f.database.exec(`CREATE TABLE trade_team_member_credentials(owner_uid text,team_member_id text,file_id text,rental_gate text,status text,credential_number text,jurisdiction text,credential_type text,expires_at text);
        CREATE TABLE trade_team_member_files(id text,owner_uid text,team_member_id text,status text,expires_at text);
        INSERT INTO trade_rental_inspections VALUES('inspection','owner','job');
        INSERT INTO trade_rental_inspection_modules VALUES('inspection','owner','minimum_standards','draft');
        INSERT INTO trade_team_members(id,owner_uid,display_name,status,member_uid,capabilities)
          VALUES('unqualified','owner','No rental service','active','unqualified-user','["electrical"]');`);
      f.database.prepare(`INSERT INTO trade_team_members(id,owner_uid,display_name,status,member_uid,capabilities)
        VALUES('worker','owner','Worker','active','worker-user',?)`).run(JSON.stringify([capability]));
      const response = await f.get();
      assert.equal(response.status, 200);
      assert.deepEqual((await response.json()).assignees, [{ id: 'worker', displayName: 'Worker' }]);
      assert.equal((await f.patch('reschedule', { startsAt: '2026-10-11T09:00', durationMinutes: 60, memberId: 'worker' })).status, 200);
      assert.equal(f.scheduleChanges.length, 1);
      f.database.prepare('UPDATE trade_work_orders SET service_category=?').run('electrical');
      assert.deepEqual((await (await f.get()).json()).assignees, [], 'the job service remains required alongside rental modules');
      f.database.prepare('UPDATE trade_team_members SET capabilities=? WHERE id=?').run(JSON.stringify([capability, 'electrical']), 'worker');
      assert.deepEqual((await (await f.get()).json()).assignees, [{ id: 'worker', displayName: 'Worker' }]);
      f.database.prepare('UPDATE trade_work_orders SET service_category=?').run(serviceCategory);
      f.database.prepare('UPDATE trade_team_members SET capabilities=? WHERE id=?').run('["electrical"]', 'worker');
      assert.deepEqual((await (await f.get()).json()).assignees, []);
      const denied = await f.patch('reschedule', { startsAt: '2026-10-11T09:00', durationMinutes: 60, memberId: 'worker' });
      assert.equal(denied.status, 409);
      const { error } = await denied.json();
      assert.match(error, /Rental inspections are not listed.*Services performed on site in Team/);
      assert.doesNotMatch(error, /licence|training/i);
      assert.equal(f.scheduleChanges.length, 1, 'removing rental services prevents delegation');
    }
  }
});

test('cancellation starts its email while calendar removal is still pending', async () => {
  let releaseCalendar;
  let markCalendarStarted;
  const calendarPending = new Promise(resolve => { releaseCalendar = resolve; });
  const calendarStarted = new Promise(resolve => { markCalendarStarted = resolve; });
  const f = fixture({}, { calendar: async () => { markCalendarStarted(); await calendarPending; } });
  const pending = f.patch('cancel');
  await calendarStarted;
  try {
    assert.equal(f.database.prepare('select stage from trade_work_orders').get().stage, 'cancelled');
    assert.equal(f.messages.length, 1, 'customer email must not wait for the calendar provider');
  } finally {
    releaseCalendar();
  }
  const result = await (await pending).json();
  assert.equal(result.email.status, 'accepted');
  assert.equal(result.calendarSync.synced, 1);
});

test('an invalid reschedule date is rejected before delegation or external updates', async () => {
  const f=fixture();
  try {
    const response=await f.patch('reschedule',{startsAt:'2026-02-30T11:00',durationMinutes:60,memberId:'worker'});
    assert.equal(response.status,400);
    assert.equal((await response.json()).error,'Choose a valid appointment date.');
    assert.equal(f.scheduleChanges.length,0);
    assert.equal(f.messages.length,0);assert.equal(f.calendars.length,0);
  } finally { f.database.close(); }
});
