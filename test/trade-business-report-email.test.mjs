import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import * as pdfLib from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import * as forms from '../src/lib/trade-form-library.mjs';
import * as actorGuard from '../src/lib/trade-message-media-access.ts';
import * as predicates from '../src/lib/trade-account-predicates.ts';
import * as provider from '../src/lib/trade-email-provider.ts';
import { ReminderProviderDeliveryError } from '../src/lib/service-reminder-delivery.ts';
import { migratedDataforceSqlite } from './helpers/trade-dataforce-database.mjs';

function load(name, dependencies = {}) {
  const fileName = name + '.ts';
  const source = fs.readFileSync(new URL('../src/lib/' + fileName, import.meta.url), 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }, fileName,
  }).outputText;
  const exports = {};
  new Function('require', 'exports', output)(key => dependencies[key] ?? {}, exports);
  return exports;
}

const jobForms = load('trade-job-forms-server', { './trade-form-library.mjs': forms });
const attachments = load('trade-job-form-attachment-server', { './trade-message-media-access': actorGuard });
const history = load('trade-job-form-history', { './trade-job-forms-server': jobForms,
  './trade-job-form-attachment-server': attachments, './trade-form-library.mjs': forms,
  './trade-job-collaboration': load('trade-job-collaboration') });
const renderer = load('trade-business-report-pdf', {
  'pdf-lib': pdfLib, '@pdf-lib/fontkit': fontkit, './trade-form-library.mjs': forms,
  './customer-plan-pdf-fonts': { loadCustomerPlanPdfFonts: () => ({
    regular: fs.readFileSync(new URL('../public/fonts/LiberationSans-Regular.ttf', import.meta.url)),
    bold: fs.readFileSync(new URL('../public/fonts/LiberationSans-Bold.ttf', import.meta.url)),
  }) },
});
const completed = '2026-12-01T01:00:00.000Z', amended = '2026-12-17T01:00:00.000Z';
const recipient = 'customer@example.test';
const removal = "INSERT INTO trade_job_form_removals VALUES ('owner','job','business:form-1','actor','2026-12-18')";
const newer = "INSERT INTO trade_job_form_revisions VALUES ('owner','job','form-1',2,'{}','actor','2026-12-18')";

function fixture(t) {
  const { sqlite } = migratedDataforceSqlite();
  t.after(() => sqlite.close());
  const access = { ownerUid: 'owner', memberId: 'member', actorUid: 'actor',
    canViewFieldEvidence: true, canManageFieldEvidence: true, canRunReports: true };
  const insert = (table, values) => sqlite.prepare(`INSERT INTO ${table} (${Object.keys(values).join(',')})
    VALUES (${Object.keys(values).map(() => '?').join(',')})`).run(...Object.values(values));
  const timestamps = { created_at: completed, updated_at: completed };
  insert('trade_accounts', { ...timestamps, firebase_uid: 'owner', email: 'office@example.test', business_name: 'Synthetic Test',
    contact_name: 'Test', partner_type: 'installer', account_status: 'active', verification_status: 'approved', is_synthetic: 1,
    abn: '51824753556', verified_abn: '51824753556', verification_review_id: 'review', verification_reviewed_at: completed,
    verification_reviewed_by_uid: 'reviewer', consent_version: 'test', consent_at: completed });
  insert('trade_account_verification_reviews', { id: 'review', firebase_uid: 'owner', abn: '51824753556', business_name: 'Synthetic Test',
    partner_type: 'installer', legal_entity_name: 'Synthetic Test', decision: 'approved', review_method: 'official_abr_lookup',
    note: 'Synthetic fixture', reviewed_by_uid: 'reviewer', reviewed_at: completed });
  insert('trade_team_members', { ...timestamps, id: 'member', owner_uid: 'owner', member_uid: 'actor', email: 'worker@example.test',
    display_name: 'Test', role: 'member', status: 'active', invited_at: completed, can_run_reports: 1,
    can_view_field_evidence: 1, can_manage_field_evidence: 1 });
  insert('trade_work_orders', { ...timestamps, id: 'job', firebase_uid: 'owner', partner_type: 'installer', work_number: 'SYNTH-1',
    title: 'Test', source_type: 'direct', stage: 'completed', assignee_member_id: 'member', record_status: 'active' });
  insert('trade_crm_customers', { ...timestamps, id: 'customer', firebase_uid: 'owner', customer_number: 'SYNTH-1',
    first_name: 'Test', last_name: 'Customer', email: recipient });
  insert('trade_crm_job_details', { ...timestamps, id: 'details', work_order_id: 'job', firebase_uid: 'owner',
    crm_customer_id: 'customer', customer_source: 'trade_owned', pipeline_stage: 'completed' });
  insert('trade_job_forms', { ...timestamps, id: 'form-1', firebase_uid: 'owner', work_order_id: 'job', template_key: 'test',
    template_name: 'Site report', template_version: 1, status: 'complete', completed_at: completed, answers: '{"notes":"Old"}',
    template_snapshot: JSON.stringify({ fields: [{ key: 'notes', type: 'text', label: 'Notes' }] }) });
  insert('trade_job_form_revisions', { form_id: 'form-1', owner_uid: 'owner', work_order_id: 'job', revision: 1,
    completed_at: amended, actor_uid: 'actor', answers: '{"notes":"Corrected"}' });

  const db = { batch: async statements => statements.map(statement => statement.all()),
    prepare: sql => ({ bind: (...args) => ({
    all: () => ({ success: true, results: sqlite.prepare(sql).all(...args) }),
    first: () => sqlite.prepare(sql).get(...args) ?? null,
    run: () => ({ success: true, meta: { changes: sqlite.prepare(sql).run(...args).changes } }),
  }) }) };
  const state = { messages: [], sqlite };
  const mail = load('trade-email-server', {
    './trade-integration-crypto': load('trade-integration-crypto'), './trade-access-server': predicates, './trade-email-provider': provider,
    './service-reminder-delivery': { ReminderProviderDeliveryError,
      serviceReminderProviderConfiguration: () => ({ email: { configured: true, from: 'office@example.test' } }),
      async sendServiceReminderProviderMessage(message) {
        state.messages.push(message);
        if (state.failure) throw new ReminderProviderDeliveryError(state.failure, 'synthetic error');
        return { providerMessageId: 'synthetic-mail-' + state.messages.length, providerStatus: 'accepted' };
      } },
  });
  const service = load('trade-business-report-email', {
    './trade-job-form-history': history, './trade-job-forms-server': jobForms, './trade-job-form-attachment-server': attachments,
    './trade-rental-report-email-server': load('trade-rental-report-email-server', { '../../db': { getD1: () => db } }),
    './trade-business-report-pdf': renderer, './service-reminder-delivery': { ReminderProviderDeliveryError },
    './trade-team-server': { assignedJob: (team, id) => sqlite.prepare('SELECT stage FROM trade_work_orders WHERE firebase_uid=? AND id=?').get(team.ownerUid, id) },
    './trade-email-server': { sendTradeCustomerEmail: (owner, actor, message, options) =>
      mail.sendTradeCustomerEmail(owner, actor, message, { ...options, beforeSend: async () => {
        if (state.change) sqlite.exec(state.change);
        await options.beforeSend();
      } }) },
  });
  const lifetime = [];
  const route = load('../app/api/trade-job-forms/route', {
    '@/lib/admin-job-read-access': { requireAdminJobReadAccess: async () => null },
    '@/lib/admin-server': { sameOrigin: () => true, mfaErrorResponse: () => null, cleanAdminText: value => String(value || '').trim(),
      adminJson: (body, status = 200) => Response.json(body, {status}) },
    '@/lib/trade-team-server': { requireInstallerTeamAccess: async () => access, assignedJob: async (_,id) => sqlite.prepare('SELECT * FROM trade_work_orders WHERE id=?').get(id) },
    '@/lib/trade-job-form-attachment-server': attachments, '@/lib/trade-job-form-history': history,
    '@/lib/trade-job-forms-server': jobForms, '@/lib/trade-business-report-email': service,
    '@/lib/trade-form-templates-server': { publishedTradeFormTemplatesFor: async () => [] },
    'cloudflare:workers': { waitUntil: operation => { lifetime.push(operation); operation.catch(()=>{}); } },
    '../../../../db': { getD1: () => db },
  });
  return Object.assign(state, {
    lifetime, access,
    revise: async body => route.PATCH(new Request('https://test.example/api/trade-job-forms', { method: 'PATCH',
      body: JSON.stringify({ workOrderId: 'job', action:'revise', formKey:'business:form-1', version:1, answers:{notes:'Fixed on site'}, ...body }) })),
    send: (version = 1, email = recipient) => service.emailBusinessRevision(db, access, 'job', 'form-1', version, email),
    recipient: patch => service.businessReportRecipient({ ...access, ...patch }, 'job'),
    journal: () => sqlite.prepare('SELECT request_key, status FROM trade_email_submissions').all(),
  });
}

test('finalising a business revision requires the current recipient and sends V3 once in the same request', async t => {
  const f = fixture(t);
  for (const email of [undefined, '', 'wrong@example.test']) {
    assert.equal((await f.revise({ expectedRecipientEmail: email })).status, 409);
  }
  const body = { expectedRecipientEmail: recipient };
  f.access.canRunReports = false;
  assert.equal((await f.revise(body)).status, 403);
  f.access.canRunReports = true;
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM trade_job_form_revisions').get().n,1);
  assert.equal(f.messages.length,0);
  const first = await f.revise(body);
  assert.equal(first.status,200);
  const result = await first.json();
  assert.equal(result.delivery.status, 'accepted');
  assert.equal(result.forms[0].amendmentNumber,2);
  assert.equal(result.businessReportRecipient,recipient);
  assert.equal((await f.lifetime[0]).status, 'accepted');
  assert.equal((await f.revise(body)).status,409);
  assert.equal((await f.revise({ ...body, action:'email_revision', version:2 })).status,200);
  assert.deepEqual(f.messages.map(mail=>mail.idempotencyKey),['business-report:form-1:v3']);
});

test('a completed job sends the dated V2 PDF once and journals later versions independently', async t => {
  const f = fixture(t);
  assert.equal(await f.recipient(), recipient);
  assert.equal((await f.send()).status, 'accepted');
  assert.equal((await f.send()).status, 'accepted');
  assert.equal(f.messages.length, 1);
  const [mail] = f.messages;
  assert.equal(mail.idempotencyKey, 'business-report:form-1:v2');
  assert.equal(mail.recipient, recipient);
  assert.equal(mail.subject, 'Updated report | Site report V2');
  assert.equal(mail.attachments.length, 1);
  const [file] = mail.attachments;
  assert.equal(file.filename, 'form-form-1-v2.pdf');
  assert.equal(file.contentType, 'application/pdf');
  const bytes = Buffer.from(file.content, 'base64');
  const expected = await renderer.renderBusinessForm({
    id: 'form-1', templateName: 'Site report', completedAt: completed, amendedAt: amended, amendmentNumber: 1,
    template: { fields: [{ key: 'notes', type: 'text', label: 'Notes' }] }, answers: { notes: 'Corrected' },
  });
  assert.deepEqual(new Uint8Array(bytes), expected);
  const pdf = await pdfLib.PDFDocument.load(bytes, { updateMetadata: false });
  assert.equal(pdf.getTitle(), 'Site report');
  assert.equal(pdf.getCreationDate().toISOString(), completed);
  assert.equal(pdf.getModificationDate().toISOString(), amended);
  f.sqlite.exec(newer);
  await assert.rejects(f.send(), { status: 409 });
  assert.equal((await f.send(2)).status, 'accepted');
  assert.deepEqual(f.messages.map(item => item.idempotencyKey), ['business-report:form-1:v2', 'business-report:form-1:v3']);
});

test('missing, removed and unconfirmed revisions cannot start a delivery or reveal recipients without access', async t => {
  const f = fixture(t);
  for (const patch of [{ supportWorkOrderId: 'job' }, { canViewFieldEvidence: false }, { canManageFieldEvidence: false }, { canRunReports: false }])
    assert.equal(await f.recipient(patch), undefined);
  await assert.rejects(f.send(0), { status: 400 });
  await assert.rejects(f.send(2), { status: 409 });
  await assert.rejects(f.send(1, ''), { status: 400 });
  await assert.rejects(f.send(1, 'wrong@example.test'), { status: 409 });
  f.sqlite.exec("UPDATE trade_job_forms SET status='draft'");
  await assert.rejects(f.send(), { status: 404 });
  f.sqlite.exec("UPDATE trade_job_forms SET status='complete'");
  f.sqlite.exec(removal);
  await assert.rejects(f.send(), { status: 409 });
  assert.deepEqual(f.journal(), []);
  assert.deepEqual(f.messages, []);
});

test('preflight rechecks current permissions, report and customer immediately before dispatch', async t => {
  const f = fixture(t);
  for (const [sql, error] of [
    ["UPDATE trade_team_members SET status='suspended'", { status: 403 }],
    ['UPDATE trade_team_members SET can_run_reports=0', { status: 409 }],
    ['UPDATE trade_team_members SET can_manage_field_evidence=0', { status: 403 }],
    ['UPDATE trade_team_members SET can_view_field_evidence=0', { status: 403 }],
    ["UPDATE trade_crm_customers SET email='changed@example.test'", { status: 409 }],
    ["UPDATE trade_work_orders SET stage='cancelled'", /TERMINAL_JOB_LOCKED/],
    [newer, { status: 409 }], [removal, { status: 409 }],
  ]) {
    f.sqlite.exec('SAVEPOINT preflight');
    f.change = sql;
    await assert.rejects(f.send(), error, sql);
    assert.equal(f.journal()[0].status, 'failed');
    assert.equal(f.messages.length, 0);
    f.sqlite.exec('ROLLBACK TO preflight; RELEASE preflight');
  }
});

test('an uncertain provider response requires reconciliation and retries cannot resend the PDF', async t => {
  const f = fixture(t);
  f.failure = 'indeterminate';
  assert.equal((await f.send()).status, 'reconciliation_required');
  assert.equal((await f.send()).status, 'reconciliation_required');
  assert.equal(f.journal()[0].status, 'uncertain');
  assert.equal(f.messages.length, 1);
});

test('a definite rejection remains failed and is never reported as accepted', async t => {
  const f = fixture(t);
  f.failure = 'definite_failure';
  await assert.rejects(f.send(), { name: 'ReminderProviderDeliveryError', outcome: 'definite_failure' });
  assert.equal(f.journal()[0].status, 'failed');
  assert.equal(f.messages.length, 1);
});
