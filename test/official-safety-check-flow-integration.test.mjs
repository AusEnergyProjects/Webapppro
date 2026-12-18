import * as rentalMasters from '../src/lib/rental-form-masters.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import * as adminJobRead from './helpers/admin-job-read-fixture.mjs';
import * as pdfLib from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { migratedDataforceSqlite } from './helpers/trade-dataforce-database.mjs';
import { certificateTestDependency } from './helpers/creditex-training-fixture.mjs';
import * as businessLibrary from '../src/lib/trade-form-library.mjs';
import * as rental from '../src/lib/trade-rental-assessment.mjs';
import * as assets from '../src/lib/asset-lifecycle.mjs';
import * as activity from '../src/lib/trade-activity-forms.ts';
import * as flow from '../src/lib/trade-activity-form-flow.ts';
import * as forms from '../src/lib/official-safety-check-forms.ts';
import * as membership from '../src/lib/trade-job-collaboration.ts';
import * as actorGuard from '../src/lib/trade-message-media-access.ts';
import * as onboarding from '../src/lib/creditex-onboarding-server.ts';
import * as completion from '../src/lib/trade-activity-forms-completion.ts';
import * as schemaGuards from '../src/lib/tlink-schema-guards.ts';
import * as predicates from '../src/lib/trade-account-predicates.ts';
import * as photos from '../src/lib/trade-photo-requests.ts';
import * as photoReview from '../src/lib/photo-request-review.ts';
import * as reminder from '../src/lib/service-reminder-delivery.ts';
import * as emailProvider from '../src/lib/trade-email-provider.ts';
import * as integrationState from '../src/lib/trade-integration-state.ts';
import * as rentalCredentials from '../src/lib/trade-rental-credentials.ts';
import * as draftEmail from '../src/lib/safety-check-email.ts';
import { PUBLIC_SITE } from '../src/lib/public-site.ts';
import { isSafetyCustomerReport } from '../src/lib/safety-customer-report.ts';
import { rentalImageWithinReportLimit } from '../src/lib/trade-rental-image-dimensions.mjs';

const read = relative => fs.readFileSync(new URL(relative, import.meta.url));
const compiled = new Map();
function load(relative, dependencies = {}) {
  if (!compiled.has(relative)) compiled.set(relative, ts.transpileModule(read(relative).toString(), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }, fileName: relative,
  }).outputText);
  const loaded = { exports: {} };
  Function('require', 'module', 'exports', compiled.get(relative))(specifier => {
    const dependency = dependencies[specifier] ?? certificateTestDependency(specifier);
    assert.ok(dependency, `Unwired production dependency ${specifier}`); return dependency;
  }, loaded, loaded.exports);
  return loaded.exports;
}
const validatorSource = ts.createSourceFile('validator.ts', read('../src/lib/trade-activity-forms-pdf.ts').toString(), ts.ScriptTarget.Latest, true);
const records = load('../src/lib/job-safety-check.ts');
const validatorDeclaration = validatorSource.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'validateActivityEvidenceBytes');
const validatorCode = ts.transpileModule(validatorDeclaration.getText(validatorSource).replace('export ', ''), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText;
// Execute the authoritative byte validator. Only the external provider HTTP boundary is replaced below.
const validateActivityEvidenceBytes = new Function('PDFDocument', 'rentalImageWithinReportLimit',
  `${validatorCode}; return validateActivityEvidenceBytes;`)(pdfLib.PDFDocument, rentalImageWithinReportLimit);
const officialPdf = load('../src/lib/official-safety-check-pdf.ts', new Proxy({
  'pdf-lib': pdfLib, '@pdf-lib/fontkit': fontkit, './official-safety-check-forms': forms,
  './trade-activity-forms': activity, './trade-activity-form-flow': flow,
  './trade-activity-forms-pdf': { validateActivityEvidenceBytes },
}, { get(target, specifier) {
  if (typeof specifier === 'string' && specifier.endsWith('?inline')) {
    const file = specifier.slice(0, -7).replace('../../public/', '../public/');
    return `data:${file.endsWith('.pdf') ? 'application/pdf' : 'image/png'};base64,${read(file).toString('base64')}`;
  }
  return target[specifier];
} }));
const worker = {
  ownerUid: 'official-synthetic-owner', actorUid: 'official-synthetic-worker-uid', memberId: 'official-synthetic-worker',
  isOwner: false, displayName: 'Casey Synthetic Inspector', jobScope: 'own', canViewFieldEvidence: true, canManageFieldEvidence: true,
};
const jobId = 'official-synthetic-job';
const ink = [{ points: [{ x: .05, y: .7 }, { x: .2, y: .2 }, { x: .3, y: .8 }, { x: .6, y: .4 }, { x: .9, y: .5 }] }];
const photo = read('../public/tlink-icon-192.png');

function fixture(t) {
  const { sqlite } = migratedDataforceSqlite(); t.after(() => sqlite.close());
  const now = new Date().toISOString();
  const insert = (table, values) => {
    const keys = Object.keys(values); sqlite.prepare(`INSERT INTO ${table}(${keys.join(',')}) VALUES(${keys.map(() => '?').join(',')})`)
      .run(...keys.map(key => values[key]));
  };
  insert('trade_accounts', {
    firebase_uid: worker.ownerUid, email: 'office@example.test', business_name: 'Synthetic Safety Pty Ltd',
    contact_name: worker.displayName, partner_type: 'installer', account_status: 'active', verification_status: 'approved',
    abn: '51824753556', verified_abn: '51824753556', verification_review_id: 'official-synthetic-review',
    verification_reviewed_at: now, verification_reviewed_by_uid: 'synthetic-reviewer', consent_version: 'synthetic-consent', consent_at: now,
    address_state: 'VIC', service_states: '["VIC"]', is_synthetic: 1, created_at: now, updated_at: now,
  });
  insert('trade_account_verification_reviews', {
    id: 'official-synthetic-review', firebase_uid: worker.ownerUid, abn: '51824753556', business_name: 'Synthetic Safety Pty Ltd',
    partner_type: 'installer', legal_entity_name: 'Synthetic Safety Pty Ltd', decision: 'approved', review_method: 'official_abr_lookup',
    note: 'Synthetic fixture review only.', reviewed_by_uid: 'synthetic-reviewer', reviewed_at: now,
  });
  insert('trade_team_members', {
    id: worker.memberId, owner_uid: worker.ownerUid, member_uid: worker.actorUid, email: 'worker@example.test',
    display_name: worker.displayName, role: 'member', status: 'active', can_view_field_evidence: 1, can_manage_field_evidence: 1,
    job_scope: 'own', invited_at: now, created_at: now, updated_at: now,
  });
  for (const [gate, number] of [['licensed_electrician', 'SYNTHETIC-ELEC-ONLY'], ['licensed_gasfitter', 'SYNTHETIC-GAS-ONLY']]) {
    insert('trade_team_member_files', {
      id: `synthetic-file-${gate}`, owner_uid: worker.ownerUid, team_member_id: worker.memberId, category: 'licence',
      file_name: 'synthetic-licence.png', content_type: 'image/png', size_bytes: photo.length, sha256: activity.activityHash(photo),
      object_key: `synthetic-only/${gate}`, status: 'active', uploaded_by_uid: worker.ownerUid, created_at: now, updated_at: now,
    });
    sqlite.prepare('UPDATE trade_team_member_files SET expires_at=? WHERE id=?').run('2030-12-31', `synthetic-file-${gate}`);
    insert('trade_team_member_credentials', {
      id: `synthetic-${gate}`, owner_uid: worker.ownerUid, team_member_id: worker.memberId, credential_type: 'licence',
      name: 'Synthetic licence fixture only', credential_number: number, issuer: 'Synthetic fixture', jurisdiction: 'VIC',
      expires_at: '2030-12-31', status: 'active', file_id: `synthetic-file-${gate}`, rental_gate: gate, created_at: now, updated_at: now,
    });
  }
  insert('trade_work_orders', {
    id: jobId, firebase_uid: worker.ownerUid, partner_type: 'installer', work_number: 'OFFICIAL-SYNTHETIC-001',
    title: 'Synthetic official rental safety check', source_type: 'direct', stage: 'in_progress', assignee_member_id: worker.memberId,
    record_status: 'active', created_at: now, updated_at: now,
  });
  insert('trade_crm_customers', {
    id: 'official-synthetic-customer', firebase_uid: worker.ownerUid, customer_number: 'SYNTHETIC-CUSTOMER-001',
    first_name: 'Sam', last_name: 'Synthetic Owner', email: 'customer@example.test', created_at: now, updated_at: now,
  });
  insert('trade_crm_service_sites', {
    id: 'official-synthetic-site', firebase_uid: worker.ownerUid, customer_id: 'official-synthetic-customer', address_line_1: '12 Synthetic Street',
    suburb: 'Frankston', address_state: 'VIC', postcode: '3199', created_at: now, updated_at: now,
  });
  insert('trade_crm_job_details', {
    id: 'official-synthetic-details', work_order_id: jobId, firebase_uid: worker.ownerUid,
    crm_customer_id: 'official-synthetic-customer', service_site_id: 'official-synthetic-site', customer_source: 'trade_owned',
    pipeline_stage: 'in_progress', created_at: now, updated_at: now,
  });
  let loseCommit = false, failProgressRead = false, providerMode = 'accept', beforeObjectWrite, beforeObjectRead, beforeQuery;
  const objects = new Map(), providerRequests = [];
  const queryHook = query => {
    beforeQuery?.(query);
    if (failProgressRead && query.includes('SELECT current_job.id, current_job.stage')) {
      failProgressRead = false; throw new Error('SYNTHETIC_PROGRESS_READ_INTERRUPTED');
    }
  };
  const statement = (query, values = []) => ({
    bind: (...bindings) => statement(query, bindings),
    first: async () => { queryHook(query); return sqlite.prepare(query).get(...values) || null; },
    all: async () => { queryHook(query); return { success: true, results: sqlite.prepare(query).all(...values) }; },
    run: async () => { queryHook(query); return { success: true, meta: { changes: Number(sqlite.prepare(query).run(...values).changes) } }; },
  });
  const db = { prepare: statement, async batch(statements) {
    sqlite.exec('BEGIN'); let results;
    try { results = []; for (const item of statements) results.push(await item.run()); sqlite.exec('COMMIT'); }
    catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    if (loseCommit) { loseCommit = false; throw new Error('SYNTHETIC_LOST_COMMIT_ACK'); } return results;
  } };
  const bucket = {
    async put(key, bytes, metadata) { if (beforeObjectWrite) await beforeObjectWrite(key); objects.set(key, { bytes: new Uint8Array(bytes), metadata }); },
    async get(key) { if(beforeObjectRead)await beforeObjectRead(key);const object = objects.get(key); return object ? { arrayBuffer: async () => object.bytes.slice().buffer } : null; },
    async delete(key) { objects.delete(key); },
  };
  const runtime = { RESEND_API_KEY: 'synthetic-provider-key-only', RESEND_FROM_EMAIL: 'Synthetic TLink <test@example.test>' };
  const providerFetch = async (url, init) => {
    assert.equal(url, 'https://api.resend.com/emails'); providerRequests.push({ body: JSON.parse(init.body), headers: init.headers });
    if (providerMode === 'reject') return Response.json({ message: 'Synthetic rejection' }, { status: 400 });
    if (providerMode === 'uncertain') throw new TypeError('Synthetic transport disconnect after dispatch');
    return Response.json({ id: `synthetic-mail-${providerRequests.length}` });
  };
  const crypto = load('../src/lib/trade-integration-crypto.ts', { 'cloudflare:workers': { env: { CRM_INTEGRATION_ENCRYPTION_KEY: Buffer.alloc(32,17).toString('base64') } }, '@/lib/trade-integration-state': integrationState });
  let reportBackend;
  const email = load('../src/lib/trade-email-server.ts', {
    'cloudflare:workers': { env: {} }, '../../db': { getD1: () => db }, './trade-integration-crypto': crypto,
    './trade-access-server': predicates, './trade-email-provider': emailProvider,
    './service-reminder-delivery': { ...reminder, serviceReminderProviderConfiguration: () => reminder.serviceReminderProviderConfiguration(runtime),
      sendServiceReminderProviderMessage: message => reminder.sendServiceReminderProviderMessage(message, { runtime, fetchImpl: providerFetch }) },
  });
  const sync = load('../src/lib/trade-team-sync-server.ts', { './trade-job-collaboration.ts': membership });
  const photoServer = load('../src/lib/photo-request-review-server.ts', { '../../db': { getD1: () => db }, '@/lib/photo-request-review': photoReview });
  const progress = load('../src/lib/trade-form-job-progress.ts', {
    '../../db': { getD1: () => db }, './creditex-onboarding-server': onboarding, './trade-job-collaboration': membership,
    './trade-message-media-access': actorGuard, './trade-team-sync-server': sync, './trade-activity-forms-completion': completion,
    './photo-request-review-server': photoServer, './trade-photo-requests': photos,
  });
  const fonts = load('../src/lib/customer-plan-pdf-fonts.ts', {
    '../../public/fonts/LiberationSans-Regular.ttf?inline': `data:font/ttf;base64,${read('../public/fonts/LiberationSans-Regular.ttf').toString('base64')}`,
    '../../public/fonts/LiberationSans-Bold.ttf?inline': `data:font/ttf;base64,${read('../public/fonts/LiberationSans-Bold.ttf').toString('base64')}`,
  });
  const service = load('../src/lib/trade-safety-checks-server.ts', {
    'cloudflare:workers': { env: { EVIDENCE: bucket } }, '../../db': { getD1: () => db }, './trade-job-collaboration': membership,
    './trade-account-predicates': predicates, './trade-activity-forms': activity, './trade-activity-form-flow': flow,
    './rental-form-masters': rentalMasters, './official-safety-check-forms': forms, './job-safety-check': records,
    './trade-safety-check-draft': load('../src/lib/trade-safety-check-draft.ts', { './trade-activity-forms': activity, './official-safety-check-forms': forms }),
    './trade-safety-check-schema-guards': load('../src/lib/trade-safety-check-schema-guards.ts', { './tlink-schema-guards': schemaGuards }),
    './trade-rental-credentials': rentalCredentials, './safety-check-email': draftEmail, './trade-email-server': email,
    './service-reminder-delivery': reminder, './trade-form-job-progress': progress,
    './trade-activity-forms-pdf': { validateActivityEvidenceBytes }, './official-safety-check-pdf': officialPdf,
    './trade-safety-customer-report-server': { safetyCustomerReportUrl: (...args) => reportBackend.safetyCustomerReportUrl(...args),assertSafetyCustomerReportUrl:(...args)=>reportBackend.assertSafetyCustomerReportUrl(...args) },
    './customer-plan-pdf-fonts': fonts, './trade-quote-pdf-server': { async loadBrandAsset() { throw new Error('No logo requested by synthetic fixture'); } },
  });
  const reportLinks=load('../src/lib/trade-rental-report-links.ts',{'@/lib/trade-integration-crypto':crypto});
  reportBackend=load('../src/lib/trade-safety-customer-report-server.ts',{
    'cloudflare:workers':{env:{EVIDENCE:bucket}},'../../db':{getD1:()=>db},'./trade-activity-forms':activity,
    './trade-activity-form-flow':flow,'./trade-account-predicates':predicates,'./trade-integration-crypto':crypto,
    './trade-rental-report-links':reportLinks,'./public-site':{PUBLIC_SITE},'./trade-safety-checks-server':service,
    './trade-activity-forms-pdf':{validateActivityEvidenceBytes},
  });
  const state = id => ({
    job: sqlite.prepare('SELECT stage,revision FROM trade_work_orders WHERE id=?').get(jobId),
    assessment: sqlite.prepare('SELECT * FROM trade_safety_checks WHERE id=?').get(id),
    deliveries: sqlite.prepare('SELECT * FROM trade_safety_check_deliveries WHERE record_id=? ORDER BY recipient_role').all(id),
    submissions: sqlite.prepare('SELECT * FROM trade_email_submissions ORDER BY recipient_email').all(),
    events: sqlite.prepare("SELECT * FROM trade_work_order_events WHERE work_order_id=? AND event_type='job_completed'").all(jobId),
  });
  async function answersAndEvidence(kind, repeats = 1, answerPatch = {}) {
    let record = await service.startSafetyCheckRecord(worker, jobId, kind); const answers = { ...record.answers, ...answerFixture(record.form, kind, repeats), ...answerPatch };
    answers.inspector_name = worker.displayName; answers.inspector_licence = kind !== 'gas' ? 'SYNTHETIC-ELEC-ONLY' : 'SYNTHETIC-GAS-ONLY';
    record = await service.saveSafetyCheckAnswers(worker, record.id, record.revision, answers, `synthetic-answers-${kind}`);
    const support = await pdfLib.PDFDocument.create(); support.addPage(); const supportBytes = await support.save();
    for (const field of flow.expandedActivityFields(record.form, answers).filter(field => ['photo', 'document'].includes(field.type) && field.required)) {
      const bytes = field.type === 'photo' ? photo : supportBytes, contentType = field.type === 'photo' ? 'image/png' : 'application/pdf';
      record = await service.uploadSafetyCheckEvidence(worker, record.id, record.revision, field.key,
        new File([bytes], `${field.key}.${field.type === 'photo' ? 'png' : 'pdf'}`, { type: contentType }), `synthetic-file-${field.key.replace(/[^A-Za-z0-9_-]/g, '_')}`);
    }
    return record;
  }
  async function signDraft(record) {
    for (const declaration of record.form.declarations) record = await service.signSafetyCheckDeclaration(worker, record.id, record.revision, {
      declarationKey: declaration.key, signerName: worker.displayName, strokes: ink, accepted: true,
      scopeSha256: activity.activitySigningScope(record, declaration.phase),
    }, `synthetic-sign-${declaration.key}`);
    assert.equal(service.safetyCheckCompletion(record).ready, true);
    return record;
  }
  async function signed(kind, repeats = 1, answerPatch = {}) {
    const record = await signDraft(await answersAndEvidence(kind, repeats, answerPatch));
    assert.equal(providerRequests.length, 0);
    return record;
  }
  return { sqlite, db, service, reportBackend, progress, sync, fonts, objects, providerRequests, state, signed, signDraft, answersAndEvidence, insert,
    loseCommitOnce() { loseCommit = true; }, failProgressOnce() { failProgressRead = true; }, provider(mode) { providerMode = mode; },
    onObjectWrite(callback) { beforeObjectWrite = callback; },onObjectRead(callback){beforeObjectRead=callback;},onQuery(callback){beforeQuery=callback;} };
}
test('synced check buttons cannot reopen a removed form and history is still available', async t => {
  const h = fixture(t), record = await h.service.startSafetyCheckRecord(worker, jobId, 'gas');
  assert.deepEqual(await h.service.readSafetyCheckRecord(worker, record.id, true), record);
  h.sqlite.prepare('INSERT INTO trade_job_form_removals VALUES (?,?,?,?,?)')
    .run(worker.ownerUid, jobId, 'safety:' + record.id, worker.actorUid, new Date().toISOString());
  await assert.rejects(h.service.readSafetyCheckRecord(worker, record.id, true), { code: 'SAFETY_CHECK_NOT_FOUND' });
  assert.deepEqual(await h.service.readSafetyCheckRecord(worker, record.id), record);
  h.sqlite.prepare('DELETE FROM trade_job_form_removals WHERE form_key=?').run('safety:' + record.id);
  assert.deepEqual(await h.service.readSafetyCheckRecord(worker, record.id, true), record);
});
test('admin support reads the same saved safety answers while job scope and writes remain enforced', async t => {
  const h = fixture(t), record = await h.service.startSafetyCheckRecord(worker, jobId, 'gas');
  const support = { ...worker, actorUid: 'support-admin', memberId: '', supportWorkOrderId: jobId, canManageFieldEvidence: false };
  const changes = h.sqlite.prepare('SELECT total_changes() count').get().count;
  assert.deepEqual(await h.service.readSafetyCheckRecord(support, record.id), record);
  const presentation = await h.service.safetyCheckPresentation(support, record);
  assert.deepEqual(presentation.answers, record.answers);
  await assert.rejects(h.service.readSafetyCheckRecord({ ...support, supportWorkOrderId: 'another-job' }, record.id), /current business or job access/);
  await assert.rejects(h.service.listSafetyCheckRecords(support, 'another-job'), /current business or job access/);
  await assert.rejects(h.service.saveSafetyCheckAnswers(support, record.id, record.revision, {}, 'support-mutation'), /access does not include/);
  assert.equal(h.sqlite.prepare('SELECT total_changes() count').get().count, changes);
  assert.equal(h.providerRequests.length, 0);
});

function answerFixture(form, kind, repeats = 1) {
  const answers = kind === 'electrical_visual' ? {} : { [`$repeat.${kind === 'gas' ? 'appliances' : 'circuits'}`]: repeats };
  if (kind === 'electrical') answers['electrical.visual.rcds'] = 'verified';
  for (const field of flow.expandedActivityFields(form, answers)) {
    if (['photo', 'document'].includes(field.type)) continue;
    answers[field.key] = field.type === 'date' ? field.key.includes('next') ? field.key.includes('smoke') ? '2027-10-13' : '2028-10-13' : '2026-10-13'
      : field.type === 'boolean' ? true : field.type === 'number' ? 1 : field.type === 'select' ? field.options[0] : `Synthetic ${field.label}`;
  }
  answers.property_address = '12 Synthetic Street, Frankston VIC 3199'; return answers;
}
async function assertCompleted(h, record, expectedJobStage = 'completed') {
  const state = h.state(record.id); assert.equal(record.status, 'complete'); assert.equal(state.assessment.status, 'complete');
  assert.equal(state.job.stage, expectedJobStage); assert.equal(state.events.length, expectedJobStage === 'completed' ? 1 : 0);
  assert.equal(state.submissions.length, 2); assert.ok(state.submissions.every(row => row.status === 'accepted'));
  assert.ok(state.deliveries.every(row => row.status === 'accepted'));
  assert.deepEqual(h.providerRequests.map(item => item.body.to).sort(), [['customer@example.test'], ['office@example.test']]);
  const final = await h.service.readSafetyCheckPdf(worker, record.id); assert.equal(activity.activityHash(final.bytes), state.assessment.pdf_sha256);
  assert.equal(final.bytes.length, state.assessment.pdf_size_bytes); const pdf = await pdfLib.PDFDocument.load(final.bytes);
  assert.ok(pdf.getPageCount() >= 2); assert.equal(pdf.getForm().getFields().length, 0);
  const credential = JSON.parse(state.assessment.credential_snapshot); assert.equal(credential.assessorMemberId, worker.memberId);
  assert.equal(credential.confirmedAt, record.completedAt); assert.equal(credential.credentialNumber, record.answers.inspector_licence);
  for (const item of h.providerRequests) {
    assert.match(item.body.html, /Synthetic Safety Pty Ltd/); assert.match(item.body.html, /TLink/);
    assert.match(item.body.html,/https:\/\/ausenergyassessments\.com\/reports\/safety\//);
    assert.equal(item.body.attachments.length, 1 + record.evidence.length); assert.equal(item.body.attachments[0].filename, final.fileName);
    assert.deepEqual(new Uint8Array(Buffer.from(item.body.attachments[0].content, 'base64')), final.bytes);
    for (let i = 0; i < record.evidence.length; i++) {
      const evidence = await h.service.readSafetyCheckEvidence(worker, record.id, record.evidence[i].id);
      assert.deepEqual(new Uint8Array(Buffer.from(item.body.attachments[i + 1].content, 'base64')), evidence.bytes);
    }
  }
  return { final, pages: pdf.getPageCount(), state };
}
async function customerToken(h,record) {
  const url=await h.reportBackend.safetyCustomerReportUrl(worker,record,record.kind,h.state(record.id).assessment.pdf_sha256);
  return decodeURIComponent(new URL(url).pathname.split('/').at(-1));
}

for (const kind of ['electrical_visual', 'electrical', 'gas']) test(`${kind} true phone-flow chain retains its official PDF, named ink and every separate evidence attachment, emails both copies and closes the job once`, async t => {
  const h = fixture(t), signed = await h.signed(kind), result = await h.service.completeSafetyCheckRecordWithProgress(worker, signed.id, signed.revision, 'synthetic-complete');
  const proof = await assertCompleted(h, result.record); assert.equal(result.jobProgress.stage, 'completed');
  const token = await customerToken(h, result.record);
  const report = await h.reportBackend.safetyCustomerReport(token);
  assert.ok(isSafetyCustomerReport(report, token));
  assert.equal(report.kind, kind);
  const keys = [...h.objects.keys()], before = h.state(signed.id);
  const repeated = await h.service.completeSafetyCheckRecord(worker, signed.id, signed.revision, 'synthetic-complete');
  await h.service.retrySafetyCheckDelivery(worker, signed.id, repeated.revision);
  assert.equal(repeated.revision, result.record.revision); assert.deepEqual([...h.objects.keys()], keys);
  assert.deepEqual(h.state(signed.id).assessment, before.assessment); assert.equal(h.providerRequests.length, 2);
  assert.equal(h.state(signed.id).events.length, 1);
  const dir = process.env.SAFETY_FLOW_EVIDENCE_DIR;
  if (dir) {
    fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, `synthetic-${kind}-completed.pdf`), proof.final.bytes);
    fs.writeFileSync(path.join(dir, `${kind}-chain-proof.json`), JSON.stringify({ synthetic: true, kind, revision: result.record.revision,
      sourceSha256: signed.form.sources.map(source => source.sha256), signedDeclarations: signed.signatures.map(signature => signature.declarationKey),
      pdfSha256: proof.state.assessment.pdf_sha256, pdfBytes: proof.final.bytes.length, pdfPages: proof.pages, jobStage: proof.state.job.stage,
      jobCompletionEvents: proof.state.events.length, attachmentsPerEmail: 1 + signed.evidence.length,
      deliveries: proof.state.deliveries.map(row => ({ role: row.recipient_role, status: row.status })), requestsAfterReplay: h.providerRequests.length }, null, 2));
  }
});
test('both official assessments remain independent job requirements; the last real signed PDF closes the job', async t => {
  const h = fixture(t), electrical = await h.signed('electrical'), gas = await h.signed('gas');
  const first = await h.service.completeSafetyCheckRecordWithProgress(worker, electrical.id, electrical.revision, 'synthetic-first-complete');
  assert.equal(first.jobProgress.stage, 'in_progress'); assert.equal(h.state(electrical.id).job.stage, 'in_progress');
  assert.equal(h.state(electrical.id).events.length, 0); assert.equal(h.providerRequests.length, 2);
  const second = await h.service.completeSafetyCheckRecordWithProgress(worker, gas.id, gas.revision, 'synthetic-second-complete');
  assert.equal(second.jobProgress.stage, 'completed'); assert.equal(h.state(gas.id).events.length, 1); assert.equal(h.providerRequests.length, 4);
});
test('removed forms restore in scope and completed business revisions preserve original answers and dates', async t => {
  const h = fixture(t);
  const business = load('../src/lib/trade-job-forms-server.ts', {
    '../../db': {getD1:()=>h.db}, './trade-team-server': {}, './trade-form-library.mjs':businessLibrary,
    './trade-form-job-progress':h.progress, './trade-team-sync-server':h.sync,'./asset-lifecycle.mjs': assets,
  });
  const guard = load('../src/lib/trade-job-form-attachment-server.ts', {
    './trade-message-media-access':actorGuard, './trade-form-templates-server':{}, './trade-rental-assessment.mjs': rental,
  });
  const report = load('../src/lib/trade-business-report-pdf.ts', {
    'pdf-lib':pdfLib, '@pdf-lib/fontkit':fontkit, './trade-form-library.mjs':businessLibrary, './customer-plan-pdf-fonts':h.fonts,
  });
  const history = load('../src/lib/trade-job-form-history.ts', {
    './trade-job-form-attachment-server': guard, './trade-job-forms-server': business, './trade-job-collaboration':membership,
    './trade-form-library.mjs':businessLibrary, './trade-business-report-pdf':report,
  });
  const date = '2026-12-01T00:00:00Z';
  const job = { id:jobId, ...h.state('unused').job };
  const template = {fields:[{key:'model',type:'text',label:'Model number',required:true}]};
  h.insert('trade_job_forms',{id:'form1',work_order_id:jobId,firebase_uid:worker.ownerUid,template_key:'appliance',
    template_version:1,template_name:'Appliance assessment',template_snapshot:JSON.stringify(template),status:'complete',
    answers:'{"model":"original"}',completed_by_uid:worker.actorUid,completed_at:date,created_at:date,updated_at:date});
  const formKey='business:form1';
  const {jobFormIndex} = load('../src/lib/trade-job-form-index.ts');
  let batches = 0;
  const indexDb = {prepare: h.db.prepare, batch: statements => { batches++; return Promise.all(statements.map(item => item.all())); }};
  const index = () => jobFormIndex(indexDb,worker,jobId);
  const originalList = await index();
  assert.equal(batches,1);
  assert.equal(originalList.forms[0].title,'Appliance assessment');
  assert.equal(originalList.forms[0].removed,false);
  assert.equal(JSON.stringify(originalList).includes('original'),false);
  assert.deepEqual((await jobFormIndex(indexDb,{...worker,ownerUid:'other'},jobId)).forms,[]);
  await assert.rejects(jobFormIndex(indexDb,{...worker,canViewFieldEvidence:false},jobId), /VIEW_REQUIRED/);
  await assert.rejects(jobFormIndex(indexDb,{...worker,supportWorkOrderId:'another'},jobId), /VIEW_REQUIRED/);
  const update = body => history.changeJobForm(h.db, worker, job, {formKey,...body});
  await assert.rejects(update({action:'remove',formKey:'business:other-job'}),/CONFLICT/);
  await assert.rejects(history.changeJobForm(h.db,{...worker,canManageFieldEvidence:false},job,{action:'remove',formKey}),/cannot change/);
  await update({action:'remove'});
  assert.equal((await index()).forms[0].removed,true);
  const change = {action:'revise',version:0,answers:{model:'revised'}};
  await assert.rejects(update(change),/CONFLICT/);
  await update({action:'restore'});
  assert.equal((await index()).forms[0].removed,false);
  await assert.rejects(update({...change,answers:{model:''}}), /required/);
  await assert.rejects(update({...change,answers:{model:'user@example.com'}}), /contact/);
  await update(change);
  await assert.rejects(update(change),/CONFLICT/);
  await update({...change,version:1,answers:{model:'final'}});
  assert.equal((await index()).forms[0].amendmentNumber,2);
  assert.equal(h.sqlite.prepare('SELECT answers FROM trade_job_forms WHERE id=?').get('form1').answers,'{"model":"original"}');
  for (const version of [0,1,2]) {
    const query = new URLSearchParams({formId:'form1',version:String(version)});
    await assert.rejects(history.businessReport(h.db,'other-owner',jobId,query), /not found/);
    const response = await history.businessReport(h.db,worker.ownerUid,jobId,query);
    assert.equal(response.headers.get('Cache-Control'),'private, no-store');
    const bytes = await response.arrayBuffer();
    if (version === 2 && process.env.BUSINESS_REVISION_PDF_QA_PATH)
      fs.writeFileSync(process.env.BUSINESS_REVISION_PDF_QA_PATH, new Uint8Array(bytes));
    const pdf = await pdfLib.PDFDocument.load(bytes);
    assert.equal(pdf.getCreationDate().toISOString().slice(0,10),'2026-12-01');
    assert.equal(pdf.getPageCount(),1);
  }
});

for (const [kind, check, failed, passed] of [
  ['electrical_visual', 'electrical.visual.switchboards', 'defect', 'verified'],
  ['electrical', 'electrical.rcd.time_test', 'fail', 'pass'],
  ['gas', 'gas.installation_leakage_test', 'fail', 'pass'],
]) test(`${kind} signed V1 to V3 corrections on a completed job keep each report, date and photo with its own delivery`, async t => {
  const h = fixture(t), { service, reportBackend } = h;
  const outcome = kind === 'gas' ? 'gas.outcome' : 'electrical.outcome';
  const signed = await h.signed(kind, kind === 'gas' ? 2 : 1, { [check]: failed, [outcome]: 'unsafe' });
  const first = await service.completeSafetyCheckRecord(worker, signed.id, signed.revision);
  const { final: originalPdf } = await assertCompleted(h, first);
  const original = first.evidence.find(item => item.contentType === 'image/png');
  await assert.rejects(service.removeSafetyCheckEvidence(worker, first.id, first.revision, original.id, 'remove-issued'),
    { code: 'SAFETY_CHECK_COMPLETE_LOCKED' });

  let draft = await service.reviseSafetyCheck(worker, first.id, first.revision);
  await assert.rejects(service.readSafetyCheckRecord(worker, first.id, true), { code: 'SAFETY_CHECK_NOT_FOUND' });
  assert.deepEqual(await service.readSafetyCheckRecord(worker, draft.id, true), draft);
  const base = draft.revision;
  h.loseCommitOnce();
  draft = await service.removeSafetyCheckEvidence(worker, draft.id, base, original.id, 'remove-photo');
  assert.equal(draft.revision, base + 1);
  assert.deepEqual(draft.evidence, first.evidence.filter(item => item.id !== original.id));
  assert.deepEqual(await service.removeSafetyCheckEvidence(worker, draft.id, base, original.id, 'remove-photo'), draft);
  await assert.rejects(service.removeSafetyCheckEvidence(worker, draft.id, base, 'another-photo', 'remove-photo'),
    { code: 'SAFETY_CHECK_REQUEST_CONFLICT' });
  await assert.rejects(service.saveSafetyCheckAnswers(worker, draft.id, base, draft.answers, 'remove-photo'),
    { code: 'SAFETY_CHECK_REQUEST_CONFLICT' });
  await assert.rejects(service.removeSafetyCheckEvidence(worker, draft.id, base, original.id, 'stale-remove'),
    { code: 'SAFETY_CHECK_REVISION_CONFLICT' });
  await assert.rejects(service.removeSafetyCheckEvidence(worker, draft.id, draft.revision, original.id, 'missing-photo'),
    { code: 'SAFETY_CHECK_EVIDENCE_NOT_FOUND' });
  assert.ok(service.safetyCheckCompletion(draft).missing.some(item => item.kind === 'evidence' && item.key === original.fieldKey));
  await assert.rejects(h.signDraft(draft), { code: 'SAFETY_CHECK_SIGNING_NOT_READY' });

  const replacement = read('../public/tlink-icon-512.png');
  draft = await service.uploadSafetyCheckEvidence(worker, draft.id, draft.revision, original.fieldKey,
    new File([replacement], 'corrected.png', { type: 'image/png' }), 'replace-photo');
  draft = await service.saveSafetyCheckAnswers(worker, draft.id, draft.revision, { ...draft.answers,
    inspection_date: '2026-10-14', [outcome]: kind === 'gas' ? 'compliant' : 'no_defects' });
  assert.ok(service.safetyCheckCompletion(draft).missing.some(item => item.kind === 'policy' && item.key === outcome));
  await assert.rejects(h.signDraft(draft), { code: 'SAFETY_CHECK_SIGNING_NOT_READY' });
  draft = await service.saveSafetyCheckAnswers(worker, draft.id, draft.revision, { ...draft.answers, [check]: passed });
  draft = await h.signDraft(draft);
  await assert.rejects(service.removeSafetyCheckEvidence(worker, draft.id, draft.revision, draft.evidence[0].id, 'remove-signed'),
    { code: 'SAFETY_CHECK_SIGNED_SCOPE_LOCKED' });
  const second = await service.completeSafetyCheckRecord(worker, draft.id, draft.revision);
  const secondPdf = await service.readSafetyCheckPdf(worker, second.id);
  draft = await service.reviseSafetyCheck(worker, second.id, second.revision);
  assert.deepEqual(draft.signatures, []);
  draft = await service.saveSafetyCheckAnswers(worker, draft.id, draft.revision, { ...draft.answers, inspection_date: '2026-10-15' });
  draft = await h.signDraft(draft);
  const third = await service.completeSafetyCheckRecord(worker, draft.id, draft.revision);
  await service.retrySafetyCheckDelivery(worker, third.id, third.revision);

  const { jobFormIndex } = load('../src/lib/trade-job-form-index.ts');
  const index = await jobFormIndex({ prepare: h.db.prepare, batch: statements => Promise.all(statements.map(s => s.all())) }, worker, jobId);
  const versions = [first, second, third];
  assert.deepEqual(versions.map(record => index.forms.find(item => item.key === 'safety:' + record.id).versionNumber), [1, 2, 3]);
  assert.equal(h.state(third.id).job.stage, 'completed');
  assert.equal(h.state(third.id).events.length, 1);
  assert.equal(h.providerRequests.length, 6);
  assert.deepEqual((await service.readSafetyCheckPdf(worker, first.id)).bytes, originalPdf.bytes);
  assert.deepEqual((await service.readSafetyCheckPdf(worker, second.id)).bytes, secondPdf.bytes);
  for (const [i, record] of versions.entries()) {
    const messages = h.providerRequests.slice(i * 2, i * 2 + 2).map(request => request.body);
    assert.deepEqual(messages.map(message => message.to).sort(), [['customer@example.test'], ['office@example.test']]);
    const token = await customerToken(h, record);
    const report = await reportBackend.safetyCustomerReport(token);
    assert.equal(report.inspectionDate, ['2026-10-13', '2026-10-14', '2026-10-15'][i]);
    assert.equal(report.outcome.attention, i ? 'normal' : 'urgent');
    if (i) {
      assert.equal(record.amendment.assessmentDate, '2026-10-13');
      await assert.rejects(reportBackend.safetyCustomerReportFile(token, 'evidence', original.id), { status: 404 });
    }
    const evidence = record.evidence.find(item => item.fieldKey === original.fieldKey);
    const expected = i ? replacement : photo;
    const pdf = await reportBackend.safetyCustomerReportFile(token, 'pdf');
    for (const message of messages) {
      assert.ok(message.html.includes('/reports/safety/' + encodeURIComponent(token)));
      assert.equal(message.attachments.length, record.evidence.length + 1);
      assert.equal(message.attachments[0].content, Buffer.from(pdf.bytes).toString('base64'));
      assert.equal(message.attachments.find(item => item.filename === evidence.fileName).content, expected.toString('base64'));
    }
    assert.deepEqual((await reportBackend.safetyCustomerReportFile(token, 'evidence', evidence.id)).bytes, new Uint8Array(expected));
    if (kind === 'gas') {
      const otherAppliance = first.evidence.find(item => item.fieldKey === 'gas.appliance.identifying_photo[1]');
      const inherited = await reportBackend.safetyCustomerReportFile(token, 'evidence', otherAppliance.id);
      assert.deepEqual(inherited.bytes, new Uint8Array(photo));
    }
  }
});

test('corrections on a finished job require fresh consent, keep the assessment date and leave the original PDF untouched', async t => {
  const h = fixture(t), service = h.service, signed = await h.signed('gas');
  const original = await service.completeSafetyCheckRecord(worker, signed.id, signed.revision);
  const pdf = await service.readSafetyCheckPdf(worker, original.id);
  await assert.rejects(service.reviseSafetyCheck(worker, original.id, signed.revision), /latest completed/);
  await assert.rejects(service.reviseSafetyCheck({...worker,canManageFieldEvidence:false}, original.id, original.revision), /access/);
  let draft = await service.reviseSafetyCheck(worker, original.id, original.revision);
  assert.equal((await service.reviseSafetyCheck(worker, original.id, original.revision)).id, draft.id);
  assert.deepEqual(draft.signatures, []);
  assert.deepEqual(draft.evidence, original.evidence);
  assert.equal(draft.amendment.assessmentDate, '2026-10-13');
  const {jobFormIndex} = load('../src/lib/trade-job-form-index.ts');
  const index = await jobFormIndex({prepare:h.db.prepare,batch:statements=>Promise.all(statements.map(s=>s.all()))},worker,jobId);
  const first = index.forms.find(item=>item.key==='safety:'+original.id);
  const latest = index.forms.find(item=>item.key==='safety:'+draft.id);
  assert.equal(first.status,'Previous report');
  assert.equal(latest.status,'Draft');
  assert.equal(latest.safetyKind,'gas');
  assert.equal(latest.title,draft.form.title);
  assert.equal(latest.amendmentNumber,1);
  assert.equal('answers' in latest,false);
  await assert.rejects(service.completeSafetyCheckRecord(worker, draft.id, draft.revision), /required/);
  draft = await service.saveSafetyCheckAnswers(worker, draft.id, draft.revision, {...draft.answers, property_address:'Corrected synthetic address'});
  draft = await h.signDraft(draft);
  const revised = await service.completeSafetyCheckRecord(worker, draft.id, draft.revision);
  const revisedPdf = await service.readSafetyCheckPdf(worker, revised.id);
  if (process.env.SAFETY_REVISION_PDF_QA_PATH) fs.writeFileSync(process.env.SAFETY_REVISION_PDF_QA_PATH, revisedPdf.bytes);
  assert.notDeepEqual(revisedPdf.bytes, pdf.bytes);
  assert.deepEqual((await service.readSafetyCheckPdf(worker, original.id)).bytes, pdf.bytes);
  assert.equal(h.state(original.id).events.length, 1);
  await assert.rejects(service.reviseSafetyCheck(worker, original.id, original.revision), /latest revision/);
  const next = await service.reviseSafetyCheck(worker, revised.id, revised.revision);
  assert.equal(next.amendment.number, 2);
  assert.equal(next.amendment.assessmentDate, '2026-10-13');
  assert.ok((await service.readSafetyCheckEvidence(worker, next.id, next.evidence[0].id)).bytes.length);
});

test('exact completion replay recovers a lost database commit acknowledgement without another PDF or email', async t => {
  const h = fixture(t), signed = await h.signed('gas'); h.loseCommitOnce();
  const complete = await h.service.completeSafetyCheckRecord(worker, signed.id, signed.revision, 'synthetic-lost-ack');
  await assertCompleted(h, complete); const keys = [...h.objects.keys()];
  await h.service.completeSafetyCheckRecord(worker, signed.id, signed.revision, 'synthetic-lost-ack');
  assert.deepEqual([...h.objects.keys()], keys); assert.equal(h.providerRequests.length, 2);
});
test('save and upload use exact mutation receipts and reject a request key reused with different content', async t => {
  const h = fixture(t); let record = await h.service.startSafetyCheckRecord(worker, jobId, 'electrical');
  const answers = { ...record.answers, inspection_date: '2026-10-13' }, base = record.revision; h.loseCommitOnce();
  record = await h.service.saveSafetyCheckAnswers(worker, record.id, base, answers, 'synthetic-lost-save');
  assert.equal((await h.service.saveSafetyCheckAnswers(worker, record.id, base, answers, 'synthetic-lost-save')).revision, record.revision);
  await assert.rejects(h.service.saveSafetyCheckAnswers(worker, record.id, base, { ...answers, inspection_date: '2026-10-12' }, 'synthetic-lost-save'), error => error.code === 'SAFETY_CHECK_REQUEST_CONFLICT');
  const uploadBase = record.revision, file = new File([photo], 'switchboard.png', { type: 'image/png' }); h.loseCommitOnce();
  record = await h.service.uploadSafetyCheckEvidence(worker, record.id, uploadBase, 'electrical.switchboard_photo', file, 'synthetic-lost-upload');
  const keys = [...h.objects.keys()];
  assert.equal((await h.service.uploadSafetyCheckEvidence(worker, record.id, uploadBase, 'electrical.switchboard_photo', file, 'synthetic-lost-upload')).revision, record.revision);
  assert.deepEqual([...h.objects.keys()], keys); assert.equal(record.evidence.length, 1);
  await assert.rejects(h.service.saveSafetyCheckAnswers(worker, record.id, base, answers, 'synthetic-stale-save'), error => error.code === 'SAFETY_CHECK_REVISION_CONFLICT');
});
test('unsigned answers and attachments cannot substitute for actual named consent and a drawn inspector signature', async t => {
  const h = fixture(t), unsigned = await h.answersAndEvidence('electrical');
  await assert.rejects(h.service.completeSafetyCheckRecord(worker, unsigned.id, unsigned.revision, 'synthetic-unsigned'), error => error.code === 'SAFETY_CHECK_INCOMPLETE');
  for (const patch of [{ accepted: false }, { signerName: 'Someone Else' }, { strokes: [] }, { scopeSha256: '0'.repeat(64) }]) {
    await assert.rejects(h.service.signSafetyCheckDeclaration(worker, unsigned.id, unsigned.revision, {
      declarationKey: unsigned.form.declarations[0].key, signerName: worker.displayName, strokes: ink, accepted: true,
      scopeSha256: activity.activitySigningScope(unsigned, 'after'), ...patch,
    }, `synthetic-invalid-${Object.keys(patch)[0]}`));
  }
  assert.equal(h.state(unsigned.id).assessment.status, 'draft'); assert.equal(h.providerRequests.length, 0);
});
test('signed answers and required evidence are immutable before completion', async t => {
  const h = fixture(t), signed = await h.signed('gas');
  await assert.rejects(h.service.saveSafetyCheckAnswers(worker, signed.id, signed.revision, { ...signed.answers, 'gas.outcome': 'unsafe' }, 'synthetic-edit-signed'), error => error.code === 'SAFETY_CHECK_SIGNED_SCOPE_LOCKED');
  await assert.rejects(h.service.uploadSafetyCheckEvidence(worker, signed.id, signed.revision, 'gas.appliance.identifying_photo', new File([photo], 'later.png'), 'synthetic-later-photo'), error => error.code === 'SAFETY_CHECK_SIGNED_SCOPE_LOCKED');
  assert.equal(h.state(signed.id).assessment.status, 'draft'); assert.equal(h.providerRequests.length, 0);
});
test('cross-business and unassigned access cannot read private records, evidence, final PDF or mutate the report', async t => {
  const h = fixture(t), signed = await h.signed('electrical');
  const complete = await h.service.completeSafetyCheckRecord(worker, signed.id, signed.revision, 'synthetic-private-complete');
  const foreign = { ...worker, ownerUid: 'unrelated-synthetic-business' };
  for (const action of [() => h.service.readSafetyCheckRecord(foreign, signed.id),
    () => h.service.readSafetyCheckEvidence(foreign, signed.id, signed.evidence[0].id), () => h.service.readSafetyCheckPdf(foreign, signed.id)]) {
    await assert.rejects(action(), error => error.code === 'SAFETY_CHECK_NOT_FOUND');
  }
  const presentation = await h.service.safetyCheckPresentation(worker, complete);
  assert.equal('ownerUid' in presentation, false); assert.equal(presentation.evidence.some(item => 'objectKey' in item || 'previewObjectKey' in item), false);
  h.sqlite.prepare('UPDATE trade_work_orders SET assignee_member_id=? WHERE id=?').run('different-synthetic-worker', jobId);
  await assert.rejects(h.service.readSafetyCheckRecord(worker, signed.id), error => error.code === 'SAFETY_CHECK_ACCESS_REQUIRED');
  await assert.rejects(h.service.retrySafetyCheckDelivery(worker, signed.id), error => error.code === 'SAFETY_CHECK_ACCESS_REQUIRED');
  assert.equal(h.providerRequests.length, 2);
});
for (const revoked of ['licence', 'file', 'identity', 'permission', 'business']) test(`completion rechecks actual current ${revoked} after signing and cannot send an unauthorised report`, async t => {
  const h = fixture(t), signed = await h.signed('electrical');
  if (revoked === 'licence') h.sqlite.prepare("UPDATE trade_team_member_credentials SET status='suspended' WHERE rental_gate='licensed_electrician'").run();
  if (revoked === 'file') h.sqlite.prepare("UPDATE trade_team_member_files SET status='deleted' WHERE id='synthetic-file-licensed_electrician'").run();
  if (revoked === 'identity') h.sqlite.prepare("UPDATE trade_team_members SET display_name='Changed Inspector' WHERE id=?").run(worker.memberId);
  if (revoked === 'permission') h.sqlite.prepare('UPDATE trade_team_members SET can_manage_field_evidence=0 WHERE id=?').run(worker.memberId);
  if (revoked === 'business') h.sqlite.prepare("UPDATE trade_accounts SET verification_status='pending' WHERE firebase_uid=?").run(worker.ownerUid);
  await assert.rejects(h.service.completeSafetyCheckRecord(worker, signed.id, signed.revision, `synthetic-revoked-${revoked}`),
    error => ['SAFETY_CHECK_CREDENTIAL_REQUIRED', 'SAFETY_CHECK_ACCESS_REQUIRED'].includes(error.code));
  assert.equal(h.state(signed.id).assessment.status, 'draft'); assert.equal(h.state(signed.id).job.stage, 'in_progress');
  assert.equal(h.providerRequests.length, 0); assert.equal(h.state(signed.id).deliveries.length, 0);
});
test('credential changes during real PDF rendering cannot commit or email the completed report', async t => {
  const h = fixture(t), signed = await h.signed('gas');
  h.onObjectWrite(key => { if (key.includes('/completed/')) h.sqlite.prepare("UPDATE trade_team_member_credentials SET issuer='Changed Authority' WHERE rental_gate='licensed_gasfitter'").run(); });
  await assert.rejects(h.service.completeSafetyCheckRecord(worker, signed.id, signed.revision, 'synthetic-late-credential-change'), error => error.code === 'SAFETY_CHECK_CREDENTIAL_CHANGED');
  assert.equal(h.state(signed.id).assessment.status, 'draft'); assert.equal(h.providerRequests.length, 0);
  assert.equal([...h.objects.keys()].some(key => key.includes('/completed/')), false, 'uncommitted PDF must be cleaned without touching retained evidence');
});
test('definite email rejection retains the real official PDF and completed job, then retries both immutable attachment packages once', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-10-13T12:00:00Z') }); const h = fixture(t), signed = await h.signed('gas'); h.provider('reject');
  const complete = await h.service.completeSafetyCheckRecord(worker, signed.id, signed.revision, 'synthetic-rejected');
  assert.equal(h.state(signed.id).job.stage, 'completed'); assert.ok(h.state(signed.id).deliveries.every(row => row.status === 'failed'));
  const bytes = (await h.service.readSafetyCheckPdf(worker, signed.id)).bytes; h.provider('accept'); t.mock.timers.tick(61_000);
  await Promise.all([h.service.retrySafetyCheckDelivery(worker, signed.id, complete.revision), h.service.retrySafetyCheckDelivery(worker, signed.id, complete.revision)]);
  assert.ok(h.state(signed.id).deliveries.every(row => row.status === 'accepted')); assert.equal(h.providerRequests.length, 4);
  assert.deepEqual((await h.service.readSafetyCheckPdf(worker, signed.id)).bytes, bytes);
  await h.service.retrySafetyCheckDelivery(worker, signed.id, complete.revision); assert.equal(h.providerRequests.length, 4);
});
test('uncertain email transport retains the official report and never blindly resends to either recipient', async t => {
  const h = fixture(t), signed = await h.signed('electrical'); h.provider('uncertain');
  const complete = await h.service.completeSafetyCheckRecord(worker, signed.id, signed.revision, 'synthetic-uncertain');
  assert.equal(h.state(signed.id).job.stage, 'completed'); assert.ok(h.state(signed.id).deliveries.every(row => row.status === 'reconciliation_required'));
  const before = h.state(signed.id); h.provider('accept'); await h.service.retrySafetyCheckDelivery(worker, signed.id, complete.revision);
  assert.equal(h.providerRequests.length, 2); assert.deepEqual(h.state(signed.id), before);
});
test('interrupted job progress is recoverable without changing its official record, signatures, PDF, attachments or emails', async t => {
  const h = fixture(t), signed = await h.signed('gas'); h.failProgressOnce();
  const result = await h.service.completeSafetyCheckRecordWithProgress(worker, signed.id, signed.revision, 'synthetic-pending-progress');
  assert.equal(result.jobProgress.pending, true); assert.equal(h.state(signed.id).job.stage, 'in_progress');
  const before = h.state(signed.id), keys = [...h.objects.keys()];
  await h.service.safetyCheckPresentation(worker, await h.service.readSafetyCheckRecord(worker, signed.id));
  assert.equal(h.state(signed.id).job.stage, 'in_progress', 'ordinary reads must never complete jobs');
  await assert.rejects(h.service.recoverSafetyCheckJobProgress(worker, signed.id, result.record.revision + 1), error => error.code === 'SAFETY_CHECK_REVISION_CONFLICT');
  const recovered = await h.service.recoverSafetyCheckJobProgress(worker, signed.id, result.record.revision);
  assert.equal(recovered.jobProgress.stage, 'completed'); assert.deepEqual(recovered.record, result.record);
  assert.deepEqual(h.state(signed.id).assessment, before.assessment); assert.deepEqual(h.state(signed.id).deliveries, before.deliveries);
  assert.deepEqual([...h.objects.keys()], keys); assert.equal(h.providerRequests.length, 2);
});
test('tampered retained photo or PDF blocks delivery/recovery and cannot be substituted in an accepted email', async t => {
  const h = fixture(t), signed = await h.signed('gas'); h.failProgressOnce(); h.provider('reject');
  const complete = await h.service.completeSafetyCheckRecord(worker, signed.id, signed.revision, 'synthetic-integrity');
  const evidence = signed.evidence[0], object = h.objects.get(evidence.objectKey); h.objects.set(evidence.objectKey, { ...object, bytes: new Uint8Array(object.bytes.length) });
  h.provider('accept'); await assert.rejects(h.service.retrySafetyCheckDelivery(worker, signed.id), error => error.code === 'SAFETY_CHECK_EVIDENCE_INTEGRITY');
  assert.equal(h.providerRequests.length, 2); h.objects.set(evidence.objectKey, object);
  const key = h.state(signed.id).assessment.pdf_object_key, pdf = h.objects.get(key); h.objects.set(key, { ...pdf, bytes: new Uint8Array(pdf.bytes.length) });
  await assert.rejects(h.service.recoverSafetyCheckJobProgress(worker, signed.id, complete.revision), error => error.code === 'SAFETY_CHECK_PDF_INTEGRITY');
  assert.equal(h.state(signed.id).job.stage, 'in_progress');
});
test('completed record, version and mutation history remain database immutable', async t => {
  const h = fixture(t), signed = await h.signed('electrical'); await h.service.completeSafetyCheckRecord(worker, signed.id, signed.revision, 'synthetic-retention');
  for (const sql of ['UPDATE trade_safety_checks SET revision=revision+1 WHERE id=?', 'DELETE FROM trade_safety_checks WHERE id=?',
    'UPDATE trade_safety_check_versions SET recorded_at=recorded_at WHERE record_id=?', 'DELETE FROM trade_safety_check_versions WHERE record_id=?',
    'UPDATE trade_safety_check_mutations SET actor_uid=actor_uid WHERE record_id=?', 'DELETE FROM trade_safety_check_mutations WHERE record_id=?']) {
    assert.throws(() => h.sqlite.prepare(sql).run(signed.id), /SAFETY_CHECK_(IMMUTABLE|RETAINED)/);
  }
});
test('maximum supported gas appliance count can retain every mandatory photo and its full servicing record', async t => {
  const h = fixture(t), signed = await h.signed('gas', 20); assert.equal(signed.evidence.length, 21);
  const complete = await h.service.completeSafetyCheckRecord(worker, signed.id, signed.revision, 'synthetic-max-appliances');
  await assertCompleted(h, complete);
});
test('uploads which lose their CAS race remove only their unretained file; previously committed evidence remains intact', async t => {
  const h = fixture(t); let record = await h.service.startSafetyCheckRecord(worker, jobId, 'electrical');
  record = await h.service.uploadSafetyCheckEvidence(worker, record.id, record.revision, 'electrical.switchboard_photo', new File([photo], 'first.png'), 'synthetic-first-photo');
  const retained = record.evidence[0].objectKey, original = h.objects.get(retained).bytes;
  h.onObjectWrite(async key => { if (key.includes('/evidence/')) await h.service.saveSafetyCheckAnswers(worker, record.id, record.revision, { ...record.answers, inspection_date: '2026-10-13' }, 'synthetic-racing-save'); });
  await assert.rejects(h.service.uploadSafetyCheckEvidence(worker, record.id, record.revision, 'electrical.test_evidence_photo', new File([photo], 'unretained.png'), 'synthetic-racing-photo'), error => error.code === 'SAFETY_CHECK_REVISION_CONFLICT');
  assert.deepEqual([...h.objects.keys()], [retained]); assert.deepEqual(h.objects.get(retained).bytes, original);
});
test('official scope is checked again when a current service address or customer access changes after signing', async t => {
  const h = fixture(t), signed = await h.signed('gas'); h.sqlite.prepare("UPDATE trade_crm_service_sites SET address_state='NSW' WHERE id='official-synthetic-site'").run();
  await assert.rejects(h.service.completeSafetyCheckRecord(worker, signed.id, signed.revision, 'synthetic-wrong-jurisdiction'), error => error.code === 'SAFETY_CHECK_JURISDICTION_REQUIRED');
  assert.equal(h.state(signed.id).assessment.status, 'draft'); assert.equal(h.providerRequests.length, 0);
});
test('non-compliant and unsafe gas findings remain completable with actual fault/action records and clear customer attention', async t => {
  for (const outcome of ['non_compliant', 'unsafe']) {
    const h = fixture(t), signed = await h.signed('gas', 1, { 'gas.outcome': outcome, 'gas.fault.description': 'Synthetic reported defect',
      'gas.fault.remedial_action': 'Synthetic inspecting gasfitter follow-up action' });
    const complete = await h.service.completeSafetyCheckRecord(worker, signed.id, signed.revision, `synthetic-${outcome}`);
    await assertCompleted(h, complete);
    assert.match(h.providerRequests[0].body.html, outcome === 'unsafe' ? /immediately|Urgent/i : /Contact the inspecting gasfitter about the recorded faults and remedial actions/i);
  }
});
test('source inspection limitations, defects and recurring check dates are required before a report may be signed', async t => {
  const h = fixture(t), unsigned = await h.answersAndEvidence('electrical');
  const cases = [
    [{ 'electrical.scope.kitchen': 'not_included', 'electrical.scope.limitations': '' }, 'electrical.scope.limitations'],
    [{ 'electrical.visual.switchboards': 'defect', 'electrical.outcome': 'no_defects' }, 'electrical.outcome'],
    [{ 'electrical.visual.rcds': 'not_applicable', 'electrical.outcome': 'no_defects' }, 'electrical.outcome'],
    [{ 'electrical.rcd.time_test': 'fail', 'electrical.observations': '' }, 'electrical.observations'],
    [{ 'electrical.smoke_alarms': 'no', 'electrical.observations': '' }, 'electrical.observations'],
    [{ next_safety_check_due: '2028-10-14' }, 'next_safety_check_due'],
    [{ next_safety_check_due: '2026-10-13' }, 'next_safety_check_due'],
    [{ 'electrical.next_smoke_alarm_check_due': '2027-10-14' }, 'electrical.next_smoke_alarm_check_due'],
  ];
  for (const [patch, key] of cases) {
    const record = { ...unsigned, answers: { ...unsigned.answers, ...patch } };
    assert.ok(h.service.safetyCheckCompletion(record).missing.some(item => item.key === key && item.kind === 'policy'), key);
  }
  const bad = await h.service.saveSafetyCheckAnswers(worker, unsigned.id, unsigned.revision, {
    ...unsigned.answers, 'electrical.scope.kitchen': 'not_included', 'electrical.scope.limitations': '',
  }, 'synthetic-exclusion-no-explanation');
  await assert.rejects(h.service.signSafetyCheckDeclaration(worker, bad.id, bad.revision, {
    declarationKey: bad.form.declarations[0].key, signerName: worker.displayName, strokes: ink, accepted: true,
    scopeSha256: activity.activitySigningScope(bad, 'after'),
  }, 'synthetic-sign-unexplained-exclusion'), error => error.code === 'SAFETY_CHECK_SIGNING_NOT_READY');
});
test('failed gas tests and unsafe findings require actual comments and matched fault/action details', async t => {
  const h = fixture(t), unsigned = await h.answersAndEvidence('gas');
  const cases = [
    [{ 'gas.outcome': 'unsafe', 'gas.fault.description': '', 'gas.fault.remedial_action': '' }, 'gas.fault.remedial_action'],
    [{ 'gas.installation_leakage_test': 'fail', 'gas.installation_comments': '', 'gas.fault.description': '' }, 'gas.installation_comments'],
    [{ 'gas.appliance.electrically_safe': 'no', 'gas.appliance.comments': '', 'gas.fault.description': '' }, 'gas.appliance.comments'],
    [{ next_safety_check_due: '2028-10-14' }, 'next_safety_check_due'],
  ];
  for (const [patch, key] of cases) assert.ok(h.service.safetyCheckCompletion({ ...unsigned, answers: { ...unsigned.answers, ...patch } }).missing.some(item => item.key === key && item.kind === 'policy'), key);
  await assert.rejects(h.service.uploadSafetyCheckEvidence(worker, unsigned.id, unsigned.revision, 'gas.as4575_consumer_record', new File([photo], 'not-a-pdf.png'), 'synthetic-invalid-consumer-record'), error => error.code === 'SAFETY_CHECK_FILE_INVALID');
});
test('HTTP boundary uses the real authoritative flow, strict input, private binary headers and explicit progress without GET side effects', async t => {
  const h = fixture(t), bounded = load('../src/lib/bounded-json-request.ts'); let actor = worker, acceptedOrigin = true;
  const completions = [];
  const route = load('../src/app/api/trade-safety-checks/route.ts', {
    'cloudflare:workers': { waitUntil: operation => completions.push(operation) },
    '@/lib/admin-job-read-access': adminJobRead,
    '@/lib/admin-server': { adminJson: (value, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } }),
      sameOrigin: () => acceptedOrigin, mfaErrorResponse: () => null },
    '@/lib/trade-team-server': { async requireInstallerTeamAccess() { if (!actor) throw new Error('AUTH_REQUIRED'); return actor; } },
    '@/lib/bounded-json-request': bounded, '@/lib/job-safety-check': records, '@/lib/official-safety-check-forms': forms,
    '@/lib/trade-safety-checks-server': h.service,
  });
  const json = (body, method = 'POST') => new Request('https://test.example/api/trade-safety-checks', { method,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await route.POST(json({ action: 'start', kind: 'invented', workOrderId: jobId }))).status, 400);
  acceptedOrigin = false;
  assert.equal((await route.POST(json({ action: 'start', kind: 'gas', workOrderId: jobId }))).status, 403); acceptedOrigin = true;
  actor = { ...worker, canManageFieldEvidence: false };
  assert.equal((await route.POST(json({ action: 'start', kind: 'gas', workOrderId: jobId }))).status, 403); actor = worker;
  const catalogue = await (await route.GET(new Request('https://test.example/api?view=catalogue'))).json();
  assert.deepEqual(catalogue.forms.map(form => form.id), ['vic-electrical-visual', 'official-vic-electrical-safety-check', 'official-vic-gas-safety-check']);
  assert.deepEqual(catalogue.forms.map(form => form.sources[0].sha256), ['electrical_visual', 'electrical', 'gas'].map(kind => forms.createOfficialSafetyCheckForm(kind).sources[0].sha256));
  const initial = await (await route.POST(json({ action: 'start', kind: 'gas', workOrderId: jobId }))).json();
  assert.equal(initial.record.kind, 'gas'); assert.equal('ownerUid' in initial.record, false);
  assert.equal((await route.PATCH(json({ recordId: initial.record.id, baseRevision: '1', answers: {} }, 'PATCH'))).status, 400);
  assert.equal((await route.PATCH(json({ recordId: initial.record.id, baseRevision: 1, answers: { property_address: 'x'.repeat(270_000) } }, 'PATCH'))).status, 413);
  const signed = await h.signed('gas'); h.failProgressOnce();
  const completed = await route.POST(json({ action: 'complete', recordId: signed.id, baseRevision: signed.revision, requestId: 'synthetic-http-complete' }));
  assert.equal(completed.status, 200); const data = await completed.json();
  assert.equal(data.record.jobProgress.pending, true); assert.equal(data.record.status, 'complete');
  const get = await route.GET(new Request(`https://test.example/api?recordId=${signed.id}`)); assert.equal(get.status, 200);
  assert.equal('jobProgress' in (await get.json()).record, false); assert.equal(h.state(signed.id).job.stage, 'in_progress');
  const final = await route.GET(new Request(`https://test.example/api?recordId=${signed.id}&view=pdf`));
  assert.equal(final.headers.get('Cache-Control'), 'private, no-store'); assert.equal(final.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.deepEqual(new Uint8Array(await final.arrayBuffer()), (await h.service.readSafetyCheckPdf(worker, signed.id)).bytes);
  const recovered = await route.POST(json({ action: 'recover_progress', recordId: signed.id, baseRevision: data.record.revision }));
  assert.equal((await recovered.json()).record.jobProgress.stage, 'completed'); assert.equal(h.providerRequests.length, 2);
  assert.equal(completions.length, 1);
  assert.equal((await completions[0]).record.id, signed.id);
  actor = { ...worker, ownerUid: 'foreign-business' };
  assert.equal((await route.GET(new Request(`https://test.example/api?recordId=${signed.id}&view=pdf`))).status, 404);
  actor = null; assert.equal((await route.GET(new Request('https://test.example/api?view=catalogue'))).status, 403);
});
test('customer report uses real encrypted capability, exact saved findings/photos and unbranded PDF without internal identifiers or object keys',async t=>{
  const h=fixture(t),signed=await h.signed('gas',2,{ 'gas.outcome':'unsafe','gas.fault.description':'Synthetic recorded fault','gas.fault.remedial_action':'Synthetic urgent action'});
  const record=await h.service.completeSafetyCheckRecord(worker,signed.id,signed.revision,'synthetic-customer-report'),token=await customerToken(h,record);
  const link=h.sqlite.prepare('SELECT * FROM trade_safety_report_links').get();assert.equal(link.token_hash,activity.activityHash(token.split('.')[1]));
  assert.ok(!link.encrypted_token.includes(token.split('.')[1]));assert.match(link.encrypted_token,/^v1\./);
  const before=h.state(record.id),report=await h.reportBackend.safetyCustomerReport(token);assert.equal(isSafetyCustomerReport(report,token),true);
  assert.equal(report.outcome.attention,'urgent');assert.ok(report.sections.some(section=>section.title.startsWith('Appliance 2')));
  assert.equal(report.evidence.length,3);assert.equal(report.recordNumber,record.recordNumber);
  const serialised=JSON.stringify(report);assert.ok(!serialised.includes(worker.ownerUid));assert.ok(!serialised.includes(worker.actorUid));
  assert.ok(!serialised.includes('safety-checks/'));assert.ok(!serialised.includes('objectKey'));assert.ok(!serialised.includes('credential_snapshot'));
  const pdf=await h.reportBackend.safetyCustomerReportFile(token,'pdf');assert.deepEqual(pdf.bytes,(await h.service.readSafetyCheckPdf(worker,record.id)).bytes);
  for(const evidence of record.evidence)assert.deepEqual((await h.reportBackend.safetyCustomerReportFile(token,'evidence',evidence.id)).bytes,(await h.service.readSafetyCheckEvidence(worker,record.id,evidence.id)).bytes);
  assert.deepEqual(h.state(record.id),before);assert.equal(h.providerRequests.length,2);
  await assert.rejects(h.reportBackend.safetyCustomerReportFile(token,'evidence','outside-this-record'),error=>error.status===404);
  await assert.rejects(h.reportBackend.safetyCustomerReport(`${token.slice(0,-1)}${token.endsWith('A')?'B':'A'}`),error=>error.status===404);
});
for(const invalidation of ['revoked','expired','customer','email','business','job','revision'])test(`customer report denies ${invalidation} current capability before exposing saved results or PDF`,async t=>{
  const h=fixture(t),signed=await h.signed('electrical'),record=await h.service.completeSafetyCheckRecord(worker,signed.id,signed.revision,'synthetic-report-scope'),token=await customerToken(h,record);
  if(invalidation==='revoked')h.sqlite.prepare("UPDATE trade_safety_report_links SET status='revoked'").run();
  if(invalidation==='expired')h.sqlite.prepare("UPDATE trade_safety_report_links SET expires_at='2000-01-01T00:00:00.000Z'").run();
  if(invalidation==='customer')h.sqlite.prepare("UPDATE trade_crm_job_details SET crm_customer_id='unrelated-customer'").run();
  if(invalidation==='email')h.sqlite.prepare("UPDATE trade_crm_customers SET email='different@example.test'").run();
  if(invalidation==='business')h.sqlite.prepare("UPDATE trade_accounts SET verification_status='pending'").run();
  if(invalidation==='job')h.sqlite.prepare("UPDATE trade_work_orders SET record_status='archived'").run();
  if(invalidation==='revision')h.sqlite.prepare('UPDATE trade_safety_report_links SET record_revision=record_revision+1').run();
  await assert.rejects(h.reportBackend.safetyCustomerReport(token),error=>error.status===404);
  await assert.rejects(h.reportBackend.safetyCustomerReportFile(token,'pdf'),error=>error.status===404);assert.equal(h.providerRequests.length,2);
});
test('private logo/evidence routes reauthorise after storage reads so revoked capability cannot finish a download',async t=>{
  const h=fixture(t),signed=await h.signed('gas'),record=await h.service.completeSafetyCheckRecord(worker,signed.id,signed.revision,'synthetic-logo-report'),token=await customerToken(h,record);
  const key=`trade-branding/${worker.ownerUid}/logo/synthetic-logo`;h.objects.set(key,{bytes:new Uint8Array(photo)});
  h.sqlite.prepare('UPDATE trade_accounts SET logo_object_key=?,logo_content_type=?').run(key,'image/png');
  const report=await h.reportBackend.safetyCustomerReport(token);assert.equal(isSafetyCustomerReport(report,token),true);
  assert.deepEqual((await h.reportBackend.safetyCustomerReportFile(token,'brand-logo')).bytes,new Uint8Array(photo));
  h.onObjectRead(()=>h.sqlite.prepare("UPDATE trade_safety_report_links SET status='revoked'").run());
  await assert.rejects(h.reportBackend.safetyCustomerReportFile(token,'evidence',record.evidence[0].id),error=>error.status===404);
});
test('business owner revocation is authorised and does not rewrite signed record, PDF or accepted mail',async t=>{
  const h=fixture(t),signed=await h.signed('gas'),record=await h.service.completeSafetyCheckRecord(worker,signed.id,signed.revision,'synthetic-revoke-report'),token=await customerToken(h,record);
  await assert.rejects(h.reportBackend.revokeSafetyCustomerReportLink(worker,record.id,'gas'),error=>error.status===404);
  const before=h.state(record.id);await h.reportBackend.revokeSafetyCustomerReportLink({...worker,isOwner:true,actorUid:worker.ownerUid},record.id,'gas');
  await assert.rejects(h.reportBackend.safetyCustomerReport(token),error=>error.status===404);
  await h.service.retrySafetyCheckDelivery(worker,record.id);assert.deepEqual(h.state(record.id),before);assert.equal(h.providerRequests.length,2);
});
test('public report endpoint exposes only the capability snapshot and protects JSON/PDF/evidence/branding with private noindex headers',async t=>{
  const h=fixture(t),signed=await h.signed('gas'),record=await h.service.completeSafetyCheckRecord(worker,signed.id,signed.revision,'synthetic-report-http'),token=await customerToken(h,record);
  const route=load('../src/app/api/trade-safety-check-report/route.ts',{
    '@/lib/trade-safety-customer-report-server':h.reportBackend,'@/lib/trade-team-server':{async requireInstallerTeamAccess(){return worker;}},
    '@/lib/admin-server':{sameOrigin:()=>true,mfaErrorResponse:()=>null},'@/lib/bounded-json-request':load('../src/lib/bounded-json-request.ts'),
  });
  for(const suffix of ['', '&view=pdf',`&view=evidence&evidenceId=${record.evidence[0].id}`]) {
    const response=await route.GET(new Request(`https://test.example/api/trade-safety-check-report?token=${encodeURIComponent(token)}${suffix}`));
    assert.equal(response.status,200);assert.equal(response.headers.get('Cache-Control'),'private, no-store');
    assert.equal(response.headers.get('Referrer-Policy'),'no-referrer');assert.equal(response.headers.get('X-Content-Type-Options'),'nosniff');
    assert.equal(response.headers.get('X-Robots-Tag'),'noindex, nofollow, noarchive');
    if(!suffix)assert.equal(isSafetyCustomerReport((await response.json()).report,token),true);
  }
  assert.equal((await route.GET(new Request('https://test.example/api/trade-safety-check-report?token=wrong'))).status,404);
  assert.equal((await route.POST(new Request('https://test.example/api/trade-safety-check-report',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'revoke',recordId:record.id,kind:'gas'})}))).status,404,'ordinary staff cannot revoke owner sharing');
});
test('revocation before actual provider transport prevents a failed delivery retry from emailing an invalid link',async t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-10-13T12:00:00Z')});const h=fixture(t),signed=await h.signed('gas');h.provider('reject');
  const record=await h.service.completeSafetyCheckRecord(worker,signed.id,signed.revision,'synthetic-mail-link-race');
  h.provider('accept');t.mock.timers.tick(61_000);let revoked=false;
  h.onQuery(query=>{if(!revoked&&query.includes("AND status='sending' AND lease_token=?")){revoked=true;h.sqlite.prepare("UPDATE trade_safety_report_links SET status='revoked'").run();}});
  await h.service.retrySafetyCheckDelivery(worker,record.id);assert.equal(revoked,true);assert.equal(h.providerRequests.length,2);
  assert.ok(h.state(record.id).deliveries.every(row=>row.status==='failed'));assert.equal(h.state(record.id).job.stage,'completed');
});

test('ten independent forms on one job keep separate evidence and retry the same copy safely', async t => {
  const h = fixture(t);
  const check = instance => h.service.startSafetyCheckRecord(worker, jobId, 'electrical_visual', instance);
  const first = await h.signed('electrical_visual');
  for (let i = 2; i <= 10; i++) await check(i);
  const last = await check(10);
  await assert.rejects(check(12), /Refresh/);
  assert.deepEqual(last.evidence, []);
  assert.deepEqual(last.signatures, []);
  const list = await h.service.listSafetyCheckRecords(worker, jobId);
  assert.equal(list.length, 10);
  assert.equal(new Set(list.map(item => item.recordNumber)).size, 10);
  assert.equal(new Set(list.map(item => item.id)).size, 10);
  const result = await h.service.completeSafetyCheckRecordWithProgress(worker, first.id, first.revision, 'synthetic-first-of-ten');
  assert.equal(result.record.status, 'complete');
  assert.notEqual(result.jobProgress.stage, 'completed');
  assert.equal((await check(10)).status, 'draft');
});
