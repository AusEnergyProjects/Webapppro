import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import ts from 'typescript';
import { createHash } from 'node:crypto';
import { rentalAssessorMetadataField } from '../../src/lib/rental-assessor-workflow.mjs';

const source = readFileSync(new URL('../src/lib/rental-save-queue.ts', import.meta.url), 'utf8');
const output = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const documentSource = readFileSync(new URL('../src/lib/rental-document-attachments.ts', import.meta.url), 'utf8');
const documentOutput = ts.transpileModule(documentSource, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const databaseSource = ts.createSourceFile('database.ts', readFileSync(new URL('../src/lib/database.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
const purgeFunction = databaseSource.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'purgeRentalLocalPhotos');
assert.ok(purgeFunction);
const purgeOutput = ts.transpileModule(purgeFunction.getText(databaseSource), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
const clone = (value) => JSON.parse(JSON.stringify(value));
function deferred() { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; }
async function until(predicate) {
  for (let i = 0; i < 500; i++) { if (predicate()) return; await new Promise((resolve) => setImmediate(resolve)); }
  assert.fail('The expected queue checkpoint was not reached.');
}

function fixture() {
  const assessmentModule = { id: 'module-1', key: 'minimum_standards', status: 'draft', revision: 1, answers: { addressNotes: '', accessNotes: '' },
    template: { key: 'rental-v3', templateVersion: 3, assessmentScope: 'current_minimum_standards', sections: [], metadataFields: [
      { key: 'addressNotes', phase: 'setup' }, { key: 'accessNotes', phase: 'setup' }, { key: 'assessorDeclaration', phase: 'final' },
    ] } };
  const baseItem = { id: '', moduleId: assessmentModule.id, revision: 0, sectionKey: 'insulation', checkKey: 'ceiling', instanceKey: 'property',
    locationLabel: '', outcome: '', response: {}, publicNotes: '', internalNotes: '', sortOrder: 0 };
  const input = { workOrderId: 'job-1', module: assessmentModule, baseItem, baseFinding: null, draftKey: 'module-1:insulation:ceiling:property', draftSnapshot: { outcome: 'meets', photos: [] },
    body: { action: 'save_item', moduleId: assessmentModule.id, sectionKey: 'insulation', checkKey: 'ceiling', instanceKey: 'property',
      locationLabel: '', outcome: 'meets', response: {}, publicNotes: '', internalNotes: '', sortOrder: 0 }, photos: [], purpose: 'Ceiling insulation' };
  return { input, result: { ok: true, permissions: { canEdit: true }, inspection: { id: 'inspection-1', revision: 1 }, modules: [clone(assessmentModule)], items: [], findings: [], evidence: [] } };
}

function harness(shared = {}) {
  const store = shared.store || new Map();
  const files = shared.files || new Map([['file:///photo.jpg', { size: 2048, bytes: 'original' }]]);
  const state = shared.state || { owner: { key: 'firebase:alice', epoch: 1 }, result: fixture().result, calls: [], prepared: 0, writes: 0, failWrite: false, uuid: 0 };
  const ownerListeners = new Set();
  const assertOwner = (owner) => { if (owner.key !== state.owner.key || owner.epoch !== state.owner.epoch) throw new Error('Owner changed'); };
  class Directory {
    constructor(...parts) { this.uri = parts.map((p) => p.uri || p).join('/'); }
    get exists() { return [...files.keys()].some((key) => key.startsWith(this.uri)); }
    create() {}
    delete() { for (const key of files.keys()) if (key.startsWith(this.uri)) files.delete(key); }
    list() { return [...files.keys()].filter((key) => key.startsWith(this.uri + '/') && !key.slice(this.uri.length + 1).includes('/')).map((key) => new File(key)); }
  }
  class File {
    constructor(...parts) { this.uri = parts.map((p) => p.uri || p).join('/'); }
    get exists() { return files.has(this.uri); }
    get name() { return this.uri.split('/').at(-1); }
    get size() { return files.get(this.uri)?.size || 0; }
    async copy(target, options) {
      assert.ok(this.exists);
      state.copyStarted = true;
      if (state.copyGate) await state.copyGate.promise;
      if (state.copyFailure) throw new Error('Native file copy failed');
      if (files.has(target.uri) && !options?.overwrite) throw new Error('Destination exists');
      files.set(target.uri, clone(files.get(this.uri)));
    }
    delete() { files.delete(this.uri); }
  }
  class FormDataMock {
    values = new Map();
    append(key, value, name) { this.values.set(key, name ? { value, name } : value); }
    get(key) { return this.values.get(key); }
  }
  class ApiError extends Error { constructor(message, status, code) { super(message); this.status = status; this.code = code; } }
  const advance = (result) => { result.inspection.revision++; result.modules[0].revision++; };
  async function defaultRequest(path, init = {}, _user, options = {}) {
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    const workOrderId = body?.workOrderId || body?.get?.('workOrderId') || new URL(path, 'https://tlink.test').searchParams.get('workOrderId');
    const result = state.results?.[workOrderId] || state.result;
    state.calls.push({ path, body, workOrderId });
    assert.equal(options.operation, ['issue_report', 'email_report'].includes(body?.action) ? 'report' : undefined,
      'Only report generation and delivery use the longer request deadline');
    if (!init.method) return clone(result);
    if (path === '/api/trade-field-work') return { uploadedMediaId: `media-${body.get('clientUploadId')}` };
    if (body.action === 'save_item') {
      assert.equal(body.expectedModuleRevision, result.modules[0].revision);
      const old = result.items.find((item) => item.checkKey === body.checkKey);
      assert.equal(body.expectedItemRevision, old?.revision || 0);
      const item = { ...body, id: old?.id || `item-${body.checkKey}`, revision: (old?.revision || 0) + 1 };
      result.items = [...result.items.filter((entry) => entry.id !== item.id), item];
      advance(result);
    } else if (body.action === 'link_evidence') {
      assert.equal(body.expectedModuleRevision, result.modules[0].revision);
      result.evidence.push({ id: `evidence-${body.jobMediaId}`, moduleId: result.modules[0].id, itemId: body.itemId, jobMediaId: body.jobMediaId, status: 'active' });
      advance(result);
    } else if (body.action === 'unlink_evidence') {
      assert.equal(body.expectedModuleRevision, result.modules[0].revision);
      result.evidence.find((entry) => entry.id === body.evidenceId).status = 'superseded';
      advance(result);
    } else if (body.action === 'save_module_answers') {
      assert.equal(body.expectedRevision, result.modules[0].revision);
      result.modules[0].answers = { ...result.modules[0].answers, ...body.answers };
      advance(result);
    } else if (body.action === 'complete_module') {
      assert.equal(body.expectedRevision, result.modules[0].revision);
      result.modules[0].status = 'complete'; advance(result);
    } else if (body.action === 'issue_report') {
      result.inspection.status = 'issued';
      result.inspection.issuedReportId = 'report-1';
      result.permissions.canIssue = false;
      result.reports = [{ id: 'report-1', status: 'issued' }];
    } else if (body.action === 'email_report') {
      assert.equal(result.permissions.canRevokeLink, true, 'Report delivery requires current report-sharing access');
      assert.equal(body.reportId, 'report-1');
      result.reportDelivery = { status: 'sent', recipientEmail: body.expectedRecipientEmail };
    }
    return clone(result);
  }
  state.handler ||= defaultRequest;
  const documentExports = {};
  const modules = {
    '@/lib/rental-document-attachments': documentExports,
    '../../../src/lib/rental-assessor-workflow.mjs': { rentalAssessorMetadataField },
    'expo-crypto': { randomUUID: () => `00000000-0000-4000-8000-${String(++state.uuid).padStart(12, '0')}`,
      CryptoDigestAlgorithm: { SHA256: 'sha256' }, digestStringAsync: async (algorithm, value) => createHash(algorithm).update(value).digest('hex') },
    'expo-file-system': { File, Directory, Paths: { document: 'file:///document' } },
    'expo-image-manipulator': { SaveFormat: { JPEG: 'jpeg' }, ImageManipulator: { manipulate: (sourceUri) => {
      const dimensions = state.imageDimensions || { width: 3000, height: 2000 };
      let resize = null;
      state.activeContexts = (state.activeContexts || 0) + 1;
      state.maximumContexts = Math.max(state.maximumContexts || 0, state.activeContexts);
      return { resize(value) { resize = value; }, release() { state.activeContexts--; },
        renderAsync: async () => ({ release() { state.renderedReleased = (state.renderedReleased || 0) + 1; }, saveAsync: async (options) => {
          if (state.prepareGate) await state.prepareGate.promise;
          const factor = resize ? (resize.width ? resize.width / dimensions.width : resize.height / dimensions.height) : 1;
          const width = Math.round(dimensions.width * factor), height = Math.round(dimensions.height * factor);
          const attempt = { ...options, sourceUri, width, height, resize };
          (state.imageAttempts ||= []).push(attempt);
          const uri = `file:///prepared-${++state.prepared}.jpg`;
          files.set(uri, { size: state.imageSize ? state.imageSize(attempt, state.prepared) : 512, bytes: `jpeg-${state.prepared}` });
          return { uri, width, height };
        } }) };
    } } },
    '@/lib/api': { ApiError, apiRequest: (...args) => state.handler(...args) },
    '@/lib/auth': { firebaseAuth: { get currentUser() { return state.owner.key.startsWith('firebase:') ? { uid: state.owner.key.slice(9) } : null; } } },
    '@/lib/database': {
      rentalResultSettingKey: (owner, workOrderId) => `rental-result:${encodeURIComponent(owner.key)}:${workOrderId}`,
      assertLocalDataOwner: assertOwner, getLocalDataOwner: async () => ({ ...state.owner }),
      subscribeLocalDataOwner: (callback) => { ownerListeners.add(callback); return () => ownerListeners.delete(callback); },
      rentalQueueSettings: async (owner) => { assertOwner(owner); return [...store].filter(([key]) => key.startsWith('rental-save:')).map(([key, value]) => ({ key, value })); },
      readRentalSetting: async (owner, key) => { assertOwner(owner); return store.get(key) || ''; },
      writeRentalSetting: async (owner, key, value) => { assertOwner(owner); if (state.failWrite) throw new Error('Disk full'); state.writes++; if (value === null) store.delete(key); else store.set(key, value); },
    },
    '@/lib/evidence': { captureSessionId: () => 'capture-session' },
    '@/lib/field-session': { getFieldPrincipal: async () => null },
    '@/lib/business-session': { getBusinessSession: async () => ({ principal: { localOwnerKey: state.owner.key } }) },
    '@/lib/rental-inspection': { RENTAL_ADVERSE_OUTCOMES: new Set(['does_not_meet', 'not_accessible', 'specialist_verification_required', 'exemption_evidence_pending']) },
  };
  new Function('require', 'exports', 'FormData', documentOutput)((id) => { assert.ok(modules[id], id); return modules[id]; }, documentExports, FormDataMock);
  const exports = {};
  new Function('require', 'exports', 'FormData', output)((id) => { assert.ok(modules[id], id); return modules[id]; }, exports, FormDataMock);
  const purgePhotos = new Function('Directory', 'File', 'Paths', `${purgeOutput}; return purgeRentalLocalPhotos;`)(Directory, File, { document: 'file:///document' });
  return { queue: exports, documents: documentExports, state, store, files, ApiError, defaultRequest, purgePhotos,
    changeOwner() { state.owner = { key: 'firebase:bob', epoch: state.owner.epoch + 1 }; store.clear(); for (const listener of ownerListeners) listener(); purgePhotos(); },
    restart() { state.handler = defaultRequest; return harness({ store, files, state }); } };
}

test('enqueue commits an immutable snapshot without waiting for a stalled network; completion rejects promptly', async () => {
  const h = harness(), pending = deferred(), started = deferred();
  h.state.handler = async (...args) => { started.resolve(); await pending.promise; return h.defaultRequest(...args); };
  const { input } = fixture();
  const queued = h.queue.enqueueRentalSave(input);
  input.body.publicNotes = 'A later edit';
  input.draftSnapshot.outcome = 'does_not_meet';
  const record = await queued;
  assert.equal(record.body.publicNotes, '');
  assert.equal(record.draftSnapshot.outcome, 'meets');
  await started.promise;
  assert.equal((await h.queue.getRentalSaveState('job-1')).pending, 1);
  await assert.rejects(h.queue.requestWhenRentalSynced('job-1', { action: 'complete_module' }), (error) => error.code === 'RENTAL_SAVES_PENDING');
  pending.resolve();
  await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.getRentalSaveState('job-1')).pending, 0);
});

function prepareFinish(h) {
  const assessmentModule = h.state.result.modules[0];
  assessmentModule.template.metadataFields.push({ key: 'coverageConfirmed', type: 'checkbox', phase: 'final' });
  assessmentModule.template.metadataFields.find((field) => field.key === 'assessorDeclaration').type = 'checkbox';
  h.state.result.completion = { 'module-1': { complete: true, blockers: [] } };
  h.state.result.permissions = { canIssue: true, canRevokeLink: true, isAssignedAssessor: true };
  return { workOrderId: 'job-1', module: clone(assessmentModule), reviewed: clone(h.state.result), email: true, recipientEmail: 'client@example.test' };
}

function prepareModuleFinishes(h) {
  prepareFinish(h);
  const base = clone(h.state.result.modules[0]);
  h.state.result.modules = ['minimum_standards', 'electrical_safety_check', 'gas_safety_check', 'smoke_alarm_check'].map((key, index) => {
    const entry = { ...clone(base), id: `module-${index + 1}`, key, answers: { ...base.answers } };
    if (index) entry.template.metadataFields.push({ key: 'credentialConfirmed', type: 'checkbox', phase: 'final' });
    return entry;
  });
  const updateCompletion = () => {
    h.state.result.completion = Object.fromEntries(h.state.result.modules.map((entry) => {
      const blockers = entry.template.metadataFields.filter((field) => field.type === 'checkbox' && entry.answers[field.key] !== true)
        .map((field) => ({ key: `metadata:${field.key}`, label: `${field.key} needs explicit confirmation` }));
      return [entry.id, { complete: blockers.length === 0, blockers }];
    }));
  };
  updateCompletion();
  return async (path, init = {}, ...args) => {
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    if (!['save_module_answers', 'complete_module'].includes(body?.action)) {
      if (body?.action === 'issue_report') assert.ok(h.state.result.modules.every((entry) => entry.status === 'complete'));
      return h.defaultRequest(path, init, ...args);
    }
    h.state.calls.push({ path, body });
    const entry = h.state.result.modules.find((candidate) => candidate.id === body.moduleId);
    assert.equal(body.expectedRevision, entry.revision);
    if (body.action === 'save_module_answers') Object.assign(entry.answers, body.answers);
    else {
      assert.equal(h.state.result.completion[entry.id].complete, true);
      entry.status = 'complete';
    }
    entry.revision++; h.state.result.inspection.revision++; updateCompletion();
    return clone(h.state.result);
  };
}

test('a correction held for owner review can prepare a new version without sending the old report', async () => {
  const h = harness(); prepareFinish(h);
  h.state.result.deliveryReview = { status: 'held' };
  h.state.result.correction = { id: 'correction', sourceReportId: 'original-report', status: 'in_progress' };
  h.state.result.inspection = { id: 'correction', revision: 7, status: 'in_progress', issuedReportId: '' };
  h.state.result.reports = [{ id: 'original-report', status: 'issued' }];
  const input = { workOrderId: 'job-1', module: clone(h.state.result.modules[0]), reviewed: clone(h.state.result), email: false, recipientEmail: '' };
  await h.queue.enqueueRentalFinish(input); await h.queue.processRentalSaveQueue('job-1');
  const state = await h.queue.getRentalSaveState('job-1');
  assert.equal(state.pending, 0, JSON.stringify(state.records.map(entry => entry.error)));
  const issue = h.state.calls.filter(call => call.body?.action === 'issue_report');
  assert.equal(issue.length, 1); assert.equal(issue[0].body.expectedInspectionRevision, 9, 'Issuance receives the revision after fresh declarations and module completion');
  assert.equal(h.state.calls.filter(call => call.body?.action === 'email_report').length, 0);
  assert.equal(h.state.result.inspection.issuedReportId, 'report-1');
});

test('a correction binds the recipient at issue and skips a second email when the server confirms that version', async () => {
  const h = harness(), input = prepareFinish(h);
  h.state.result.correction = { id: 'correction', sourceReportId: 'original', status: 'in_progress' };
  h.state.result.inspection = { id: 'correction', revision: 7, status: 'in_progress', issuedReportId: '' };
  h.state.result.reports = [{ id: 'original', status: 'issued' }];
  input.reviewed = clone(h.state.result);
  h.state.handler = async (...args) => {
    const result = await h.defaultRequest(...args);
    const body = args[1]?.body && JSON.parse(args[1].body);
    if (body?.action === 'issue_report') {
      assert.equal(body.correctionId, 'correction');
      assert.equal(body.expectedRecipientEmail, input.recipientEmail);
      result.reportDelivery = {status:'accepted',reportId:'report-1',recipientSha256:createHash('sha256').update(input.recipientEmail).digest('hex')};
    }
    return result;
  };
  await h.queue.enqueueRentalFinish(input); await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.getRentalSaveState('job-1')).pending, 0);
  assert.equal(h.state.calls.filter(call=>call.body?.action==='issue_report').length,1);
  assert.equal(h.state.calls.filter(call=>call.body?.action==='email_report').length,0);
});

test('a confirmed correction emails only its newly issued version, never a retained report', async () => {
  for (const stale of [false, true]) {
    const h = harness(), input = prepareFinish(h);
    const sourceReportId = stale ? 'report-1' : 'original-report';
    h.state.result.correction = { id: 'correction', sourceReportId, status: 'in_progress' };
    h.state.result.inspection = { id: 'correction', revision: 7, status: 'in_progress', issuedReportId: '' };
    h.state.result.reports = [{ id: sourceReportId, status: 'issued' }];
    input.reviewed = clone(h.state.result);
    await h.queue.enqueueRentalFinish(input); await h.queue.processRentalSaveQueue('job-1');
    const state = await h.queue.getRentalSaveState('job-1');
    const mail = h.state.calls.filter(call => call.body?.action === 'email_report');
    assert.equal(h.state.calls.filter(call => call.body?.action === 'issue_report').length, 1);
    assert.equal(mail.length, stale ? 0 : 1);
    if (stale) assert.match(state.records.find(entry => entry.status === 'conflict').error, /new report version/);
    else {
      assert.equal(state.pending, 0);
      assert.equal(mail[0].body.reportId, 'report-1');
      assert.equal(mail[0].body.expectedRecipientEmail, input.recipientEmail);
    }
  }
});

test('four module finishes saved offline process later module saves and issue and email only after every signed module completes', async () => {
  const h = harness(), gate = deferred(), connected = prepareModuleFinishes(h);
  h.state.handler = async () => { await gate.promise; throw new Error('Offline'); };
  const finishes = [];
  for (const [index, assessmentModule] of h.state.result.modules.entries()) {
    await h.queue.enqueueRentalSave({ workOrderId: 'job-1', module: clone(assessmentModule),
      body: { action: 'save_module_answers', moduleId: assessmentModule.id, answers: { addressNotes: `Observed for ${assessmentModule.key}` } },
      draftKey: `metadata:${assessmentModule.id}:addressNotes`, draftSnapshot: {}, photos: [], purpose: 'Property details' });
    finishes.push(await h.queue.enqueueRentalFinish({ workOrderId: 'job-1', module: clone(assessmentModule), reviewed: clone(h.state.result),
      issueReport: index === 3, email: index === 3, confirmCredential: index > 0, recipientEmail: 'client@example.test' }));
  }
  assert.equal(new Set(finishes.map((entry) => entry.id)).size, 4, 'Every module has its own durable Finish request');
  gate.resolve(); await h.queue.processRentalSaveQueue('job-1');
  const restarted = h.restart(); restarted.state.handler = connected;
  await restarted.queue.processRentalSaveQueue('job-1');
  const saved = await restarted.queue.getRentalSaveState('job-1');
  assert.equal(saved.pending, 0, JSON.stringify(saved.records.map((entry) => ({ id: entry.id, status: entry.status, error: entry.error }))));
  assert.deepEqual(h.state.calls.filter((entry) => entry.body?.action === 'complete_module').map((entry) => entry.body.moduleId), ['module-1', 'module-2', 'module-3', 'module-4']);
  assert.ok(h.state.result.modules.every((entry) => entry.answers.coverageConfirmed && entry.answers.assessorDeclaration));
  assert.equal(h.state.result.modules[0].answers.credentialConfirmed, undefined);
  assert.ok(h.state.result.modules.slice(1).every((entry) => entry.answers.credentialConfirmed === true));
  await restarted.queue.processRentalSaveQueue('job-1');
  assert.equal(h.state.calls.filter((entry) => entry.body?.action === 'issue_report').length, 1);
  assert.equal(h.state.calls.filter((entry) => entry.body?.action === 'email_report').length, 1);
});

test('optional module Finish cannot infer credential confirmation or certify sibling modules', async () => {
  const h = harness(); h.state.handler = prepareModuleFinishes(h);
  const assessmentModule = h.state.result.modules[1];
  await h.queue.enqueueRentalFinish({ workOrderId: 'job-1', module: clone(assessmentModule), reviewed: clone(h.state.result),
    issueReport: false, email: false, recipientEmail: '' });
  await h.queue.processRentalSaveQueue('job-1');
  const saved = await h.queue.getRentalSaveState('job-1');
  assert.match(saved.records.find((entry) => entry.finish).error, /credentialConfirmed needs explicit confirmation/);
  assert.equal(assessmentModule.answers.credentialConfirmed, undefined);
  assert.ok(h.state.result.modules.every((entry) => entry.status === 'draft'));
  assert.equal(h.state.calls.filter((entry) => ['complete_module', 'issue_report', 'email_report'].includes(entry.body?.action)).length, 0);
  assert.equal(h.state.result.modules[0].answers.coverageConfirmed, undefined);
});

test('durable Finish returns while 50 photos wait and completes and emails once after restart', async () => {
  const h = harness(), gate = deferred();
  const finishInput = prepareFinish(h);
  const input = fixture().input;
  input.module = clone(h.state.result.modules[0]);
  input.photos = Array.from({ length: 50 }, photo);
  h.state.handler = async () => { await gate.promise; throw new Error('Offline'); };
  const save = await h.queue.enqueueRentalSave(input);
  const finish = await h.queue.enqueueRentalFinish(finishInput);
  assert.equal(finish.status, 'queued');
  assert.ok(h.store.size);
  gate.resolve(); await h.queue.processRentalSaveQueue('job-1');
  const restarted = h.restart();
  await restarted.queue.processRentalSaveQueue('job-1');
  const state = await restarted.queue.getRentalSaveState('job-1');
  assert.equal(state.pending, 0, JSON.stringify(state.records.map((entry) => ({ id: entry.id, error: entry.error }))));
  assert.equal(state.records.find((entry) => entry.id === save.id).photos.filter((entry) => entry.linked).length, 50);
  assert.equal(h.state.result.modules[0].answers.coverageConfirmed, true);
  assert.equal(h.state.result.modules[0].answers.assessorDeclaration, true);
  assert.equal(h.state.result.reportDelivery.status, 'sent');
  await restarted.queue.processRentalSaveQueue('job-1');
  assert.equal(h.state.calls.filter((call) => call.body?.action === 'email_report').length, 1);
});

test('Finish cannot certify an answer changed on another device', async () => {
  const h = harness(), gate = deferred();
  const input = fixture().input;
  await h.queue.enqueueRentalSave(input); await h.queue.processRentalSaveQueue('job-1');
  const finishInput = prepareFinish(h);
  h.state.handler = async (...args) => { await gate.promise; return h.defaultRequest(...args); };
  await h.queue.enqueueRentalFinish(finishInput);
  h.state.result.items[0].revision++;
  gate.resolve(); await h.queue.processRentalSaveQueue('job-1');
  const finish = (await h.queue.getRentalSaveState('job-1')).records.find((entry) => entry.finish);
  assert.equal(finish.status, 'conflict');
  assert.match(finish.error, /answer changed/);
  assert.equal(h.state.calls.some((call) => call.body?.action === 'complete_module'), false);
});

test('global rental subscribers receive completion even with no assessment screen mounted', async () => {
  const h = harness(); let updates = 0;
  const unsubscribe = h.queue.subscribeAllRentalSaves(() => { updates++; });
  await h.queue.enqueueRentalSave(fixture().input); await h.queue.processRentalSaveQueue('job-1');
  assert.ok(updates >= 3);
  assert.equal((await h.queue.listPendingRentalSaves()).length, 0);
  unsubscribe();
});

test('Finish retains the exact recipient and retries a failed delivery without regenerating the report', async () => {
  const h = harness(); const input = prepareFinish(h); let attempts = 0;
  h.state.handler = async (...args) => {
    const body = args[1]?.body && JSON.parse(args[1].body);
    if (body?.action === 'email_report' && ++attempts === 1) throw new Error('No connection');
    return h.defaultRequest(...args);
  };
  await h.queue.enqueueRentalFinish(input); await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.listPendingRentalSaves())[0].status, 'retry');
  await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.listPendingRentalSaves()).length, 0);
  assert.equal(h.state.calls.filter((call) => call.body?.action === 'issue_report').length, 1);
  assert.equal(h.state.result.reportDelivery.recipientEmail, 'client@example.test');
});

test('a sent email with a lost response reconciles from its authenticated GET receipt without another email request', async () => {
  const h = harness(), input = prepareFinish(h);
  let emailPosts = 0;
  h.state.handler = async (...args) => {
    const body = args[1]?.body && JSON.parse(args[1].body);
    if (body?.action === 'email_report') {
      emailPosts++;
      h.state.result.reportDelivery = { status: 'accepted', reportId: 'report-1', recipientSha256: createHash('sha256').update(input.recipientEmail).digest('hex') };
      throw new Error('UnknownHostException after response was lost');
    }
    return h.defaultRequest(...args);
  };
  await h.queue.enqueueRentalFinish(input); await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.listPendingRentalSaves()).length, 1);
  await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.listPendingRentalSaves()).length, 0);
  assert.equal(emailPosts, 1);
  assert.equal(h.state.calls.filter((call) => call.body?.action === 'issue_report').length, 1);
});

test('a previously fetched accepted receipt clears a retained Finish offline after restart', async () => {
  const h = harness(), input = prepareFinish(h);
  h.state.handler = async () => { throw new Error('Offline'); };
  await h.queue.enqueueRentalFinish(input); await h.queue.processRentalSaveQueue('job-1');
  const receipt = clone(h.state.result);
  receipt.modules[0].status = 'complete'; receipt.inspection.status = 'issued'; receipt.inspection.issuedReportId = 'report-1';
  receipt.reports = [{ id: 'report-1', status: 'issued' }];
  receipt.reportDelivery = { status: 'accepted', reportId: 'report-1', recipientSha256: createHash('sha256').update(input.recipientEmail).digest('hex') };
  await h.queue.cacheRentalResult('job-1', receipt);
  const restarted = h.restart();
  restarted.state.handler = async () => { assert.fail('No network request is needed to reconcile an already stored authenticated receipt'); };
  await restarted.queue.processRentalSaveQueue('job-1');
  assert.equal((await restarted.queue.listPendingRentalSaves()).length, 0);
});

test('a missing, mismatched or unaccepted delivery receipt keeps offline Finish pending', async () => {
  for (const delivery of [undefined, { status: 'sending' }, { status: 'accepted', reportId: 'another-report' },
    { status: 'accepted', reportId: 'report-1', recipientSha256: createHash('sha256').update('another@example.test').digest('hex') }]) {
    const h = harness(), input = prepareFinish(h);
    h.state.handler = async () => { throw new Error('Offline'); };
    await h.queue.enqueueRentalFinish(input); await h.queue.processRentalSaveQueue('job-1');
    const receipt = clone(h.state.result);
    receipt.modules[0].status = 'complete'; receipt.inspection.status = 'issued'; receipt.inspection.issuedReportId = 'report-1';
    receipt.reports = [{ id: 'report-1', status: 'issued' }]; receipt.reportDelivery = delivery;
    await h.queue.cacheRentalResult('job-1', receipt);
    await h.queue.processRentalSaveQueue('job-1');
    assert.equal((await h.queue.listPendingRentalSaves()).length, 1);
  }
});

test('Finish survives a report timeout and in-progress retry, then emails the completed report once', async () => {
  const h = harness(), input = prepareFinish(h);
  let issueAttempts = 0;
  h.state.handler = async (...args) => {
    const body = args[1]?.body && JSON.parse(args[1].body);
    if (body?.action === 'issue_report') {
      issueAttempts++;
      h.state.result.inspection.status = 'issuing';
      h.state.result.permissions.canIssue = false;
      if (issueAttempts === 1) throw new Error('Request timed out');
      throw new h.ApiError('The report is being prepared. Delivery will retry.', 503);
    }
    return h.defaultRequest(...args);
  };
  await h.queue.enqueueRentalFinish(input); await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.listPendingRentalSaves())[0].status, 'retry');
  await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.listPendingRentalSaves())[0].status, 'retry');
  assert.equal(issueAttempts, 1, 'A staged report is polled without starting another issuance');
  assert.equal(h.state.calls.filter((call) => call.body?.action === 'email_report').length, 0);
  h.state.result.inspection.status = 'issued';
  h.state.result.permissions.canIssue = false;
  h.state.result.reports = [{ id: 'report-1', status: 'issued' }];
  const restarted = h.restart();
  await restarted.queue.processRentalSaveQueue('job-1');
  await restarted.queue.processRentalSaveQueue('job-1');
  assert.equal((await restarted.queue.listPendingRentalSaves()).length, 0);
  assert.equal(h.state.calls.filter((call) => call.body?.action === 'issue_report').length, 0);
  assert.equal(h.state.calls.filter((call) => call.body?.action === 'email_report').length, 1);
});

test('an issued report is reused only with current report delivery permission', async () => {
  const h = harness(), input = prepareFinish(h);
  h.state.result.modules[0].status = 'complete';
  h.state.result.inspection.status = 'issued';
  h.state.result.reports = [{ id: 'report-1', status: 'issued' }];
  h.state.result.permissions = { canIssue: false, canRevokeLink: false, isAssignedAssessor: true };
  await h.queue.enqueueRentalFinish(input);
  await assert.rejects(h.queue.processRentalSaveQueue('job-1'), (error) => error.status === 403 && error.code === 'REPORT_PERMISSION_REQUIRED');
  assert.equal(h.state.calls.some((call) => ['issue_report', 'email_report'].includes(call.body?.action)), false);
  assert.equal((await h.queue.listPendingRentalSaves()).length, 1, 'The finish request remains saved');
  h.state.result.permissions.canRevokeLink = true;
  await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.listPendingRentalSaves()).length, 0);
  assert.equal(h.state.calls.filter((call) => call.body?.action === 'issue_report').length, 0);
  assert.equal(h.state.calls.filter((call) => call.body?.action === 'email_report').length, 1);
});

test('a saved false incomplete-modules conflict recovers after issuance without recreating the report', async () => {
  const h = harness(), input = prepareFinish(h);
  h.state.handler = async () => { throw new Error('Offline'); };
  await h.queue.enqueueRentalFinish(input); await h.queue.processRentalSaveQueue('job-1');
  const [key, value] = [...h.store.entries()].find(([key]) => key.startsWith('rental-save:'));
  const record = JSON.parse(value);
  record.status = 'conflict';
  record.error = 'The other required assessment modules must be completed before the report can be emailed.';
  h.store.set(key, JSON.stringify(record));
  h.state.result.modules[0].status = 'complete';
  h.state.result.inspection.status = 'issued';
  h.state.result.permissions.canIssue = false;
  h.state.result.reports = [{ id: 'report-1', status: 'issued' }];
  const restarted = h.restart();
  await restarted.queue.processRentalSaveQueue('job-1');
  assert.equal((await restarted.queue.listPendingRentalSaves()).length, 0);
  assert.equal(h.state.calls.some((call) => ['complete_module', 'issue_report'].includes(call.body?.action)), false);
  assert.equal(h.state.calls.filter((call) => call.body?.action === 'email_report').length, 1);
});

test('a failed durable local write rejects enqueue and does not start an API request', async () => {
  const h = harness(); h.state.failWrite = true;
  await assert.rejects(h.queue.enqueueRentalSave(fixture().input), /Disk full/);
  assert.equal(h.state.calls.length, 0);
  assert.equal(h.store.size, 0);
});

test('repeated Next reuses the same pending snapshot and refuses a different answer', async () => {
  const h = harness(), wait = deferred();
  h.state.handler = async (...args) => { await wait.promise; return h.defaultRequest(...args); };
  const first = await h.queue.enqueueRentalSave(fixture().input);
  const second = await h.queue.enqueueRentalSave(fixture().input);
  assert.equal(first.id, second.id);
  const changed = fixture().input; changed.body.publicNotes = 'New text';
  await assert.rejects(h.queue.enqueueRentalSave(changed), (error) => error.code === 'RENTAL_ANSWER_PENDING');
  wait.resolve(); await h.queue.processRentalSaveQueue('job-1');
});

function photo() {
  return { uri: 'file:///photo.jpg', width: 3000, height: 2000, capture: { captureObservedAtUtc: '2026-09-09T04:00:00Z' },
    location: { permission: { granted: true }, location: { state: 'captured', observedAtUtc: '2026-09-09T04:00:01Z', accuracyMetres: 10, mocked: false, latitude: -37, longitude: 144 } } };
}

test('synced photo removal persists offline, unlinks only the chosen file and replays a lost response safely', async () => {
  const h = harness();
  h.state.result.evidence = ['wrong', 'keep'].map(id => ({ id, itemId: 'item-1', jobMediaId: 'media-' + id, moduleId: 'module-1', status: 'active' }));
  const connected = h.defaultRequest;
  h.state.handler = async () => { throw new Error('Offline'); };
  await h.queue.enqueueRentalPhotoRemoval({ workOrderId: 'job-1', module: h.state.result.modules[0], evidenceId: 'wrong' });
  await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.getRentalSaveState('job-1')).pending, 1);
  const restarted = h.restart(); let lost = true;
  restarted.state.handler = async (...args) => {
    const result = await connected(...args);
    if (lost && args[1]?.body && JSON.parse(args[1].body).action === 'unlink_evidence') { lost = false; throw new Error('Response lost'); }
    return result;
  };
  await restarted.queue.processRentalSaveQueue('job-1');
  assert.equal((await restarted.queue.getRentalSaveState('job-1')).pending, 1);
  await restarted.queue.processRentalSaveQueue('job-1');
  assert.equal((await restarted.queue.getRentalSaveState('job-1')).pending, 0);
  assert.equal(h.state.result.evidence.find(e => e.id === 'wrong').status, 'superseded');
  assert.equal(h.state.result.evidence.find(e => e.id === 'keep').status, 'active');
  assert.equal(h.state.calls.filter(call => call.body?.action === 'unlink_evidence').length, 1);
  assert.ok(h.state.calls.every(call => call.body?.action !== 'delete_media'));
});

test('a queued photo removed during upload is never linked again and its answer and other photo finish syncing', async () => {
  const h = harness(), gate = deferred(), input = fixture().input;
  input.photos = [photo(), { ...photo(), uri: 'file:///keep.jpg' }]; input.draftSnapshot.photos = clone(input.photos);
  h.files.set('file:///keep.jpg', { size: 2048, bytes: 'keep' });
  h.state.handler = async (...args) => {
    if (args[0] === '/api/trade-field-work' && !h.state.uploadStarted) { h.state.uploadStarted = true; await gate.promise; }
    return h.defaultRequest(...args);
  };
  const source = await h.queue.enqueueRentalSave(input);
  await until(() => h.state.uploadStarted);
  await h.queue.enqueueRentalPhotoRemoval({ workOrderId: 'job-1', module: input.module, sourceSaveId: source.id, uri: input.photos[0].uri });
  await h.queue.acknowledgeRentalSave(source.id);
  gate.resolve(); await h.queue.processRentalSaveQueue('job-1');
  const state = await h.queue.getRentalSaveState('job-1');
  assert.equal(state.pending, 0, JSON.stringify(state.records));
  const saved = state.records.find(entry => entry.id === source.id);
  assert.deepEqual(saved.photos.map(p => p.uri), ['file:///keep.jpg']);
  assert.deepEqual(saved.draftSnapshot.photos.map(p => p.uri), ['file:///keep.jpg']);
  assert.equal(h.state.result.evidence.filter(e => e.status === 'active').length, 1);
  assert.equal(h.state.calls.filter(call => call.body?.action === 'link_evidence').length, 1);
  assert.equal(h.state.calls.filter(call => call.body?.action === 'save_item').length, 1);
});

test('photo removal recovers a source blocked by GPS and never uploads the removed image', async () => {
  const h = harness(), input = fixture().input;
  input.photos = [{ ...photo(), location: null }]; input.draftSnapshot.photos = clone(input.photos);
  const source = await h.queue.enqueueRentalSave(input); await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.getRentalSaveState('job-1')).conflicts, 1);
  await h.queue.enqueueRentalPhotoRemoval({ workOrderId: 'job-1', module: input.module, sourceSaveId: source.id, uri: input.photos[0].uri });
  await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.getRentalSaveState('job-1')).pending, 0);
  assert.equal(h.state.calls.filter(call => call.path === '/api/trade-field-work').length, 0);
});

test('a failed upload does not prevent the already requested photo removal from draining the queue', async () => {
  const h = harness(), gate = deferred(), input = fixture().input;
  input.photos = [photo()]; input.draftSnapshot.photos = clone(input.photos);
  h.state.handler = async (...args) => {
    if (args[0] === '/api/trade-field-work') { h.state.uploadStarted = true; await gate.promise; throw new Error('Upload connection lost'); }
    return h.defaultRequest(...args);
  };
  const source = await h.queue.enqueueRentalSave(input); await until(() => h.state.uploadStarted);
  await h.queue.enqueueRentalPhotoRemoval({ workOrderId: 'job-1', module: input.module, sourceSaveId: source.id, uri: input.photos[0].uri });
  gate.resolve(); await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.getRentalSaveState('job-1')).pending, 0);
  assert.equal(h.state.calls.filter(call => call.body?.action === 'link_evidence').length, 0);
});

test('synced removal rejects a stale module revision and a completed assessment', async () => {
  const h = harness(); h.state.result.evidence = [{ id: 'wrong', moduleId: 'module-1', status: 'active' }];
  const stale = clone(h.state.result.modules[0]); h.state.result.modules[0].revision++;
  await h.queue.enqueueRentalPhotoRemoval({ workOrderId: 'job-1', module: stale, evidenceId: 'wrong' });
  await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.getRentalSaveState('job-1')).conflicts, 1);
  assert.equal(h.state.calls.filter(call => call.body?.action === 'unlink_evidence').length, 0);
  h.state.result.modules[0].status = 'complete';
  await assert.rejects(h.queue.enqueueRentalPhotoRemoval({ workOrderId: 'job-1', module: h.state.result.modules[0], evidenceId: 'wrong' }), /locked/);
});

function savedPhotoTarget(h) {
  const item = { ...fixture().input.baseItem, id: 'item-1', revision: 3, outcome: 'meets' };
  h.state.result.items = [item];
  h.state.result.evidence = ['wrong', 'keep'].map(id => ({ id, itemId: item.id,
    jobMediaId: 'media-' + id, moduleId: 'module-1', status: 'active' }));
  return clone(h.state.result);
}

test('removing a saved photo tolerates earlier queued answers and photos on a different question', async () => {
  const h = harness(), reviewed = savedPhotoTarget(h), gate = deferred(), other = fixture().input;
  other.body.checkKey = 'other'; other.baseItem.checkKey = 'other'; other.draftKey += ':other';
  other.photos = [photo()];
  h.state.handler = async (...args) => { await gate.promise; return h.defaultRequest(...args); };
  await h.queue.enqueueRentalSave(other);
  await h.queue.enqueueRentalPhotoRemoval({ workOrderId: 'job-1', module: reviewed.modules[0], evidenceId: 'wrong', reviewed });
  gate.resolve(); await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.getRentalSaveState('job-1')).pending, 0);
  assert.equal(h.state.result.items.find(item => item.id === 'item-1').revision, 3);
  assert.equal(h.state.result.evidence.find(e => e.id === 'wrong').status, 'superseded');
  assert.equal(h.state.result.evidence.find(e => e.id === 'keep').status, 'active');
  assert.equal(h.state.calls.filter(call => call.body?.action === 'unlink_evidence').length, 1);
  assert.ok(h.state.calls.find(call => call.body?.action === 'unlink_evidence').body.expectedModuleRevision > reviewed.modules[0].revision);
});

test('targeted photo removal rejects concurrent answer, finding and declaration edits', async () => {
  for (const change of ['answer', 'finding', 'declaration', 'evidence', 'template', 'complete']) {
    const h = harness(), reviewed = savedPhotoTarget(h);
    h.state.result.findings = [{ id: 'finding-1', itemId: 'item-1', revision: 1 }];
    reviewed.findings = clone(h.state.result.findings);
    h.state.handler = async () => { throw new Error('Offline'); };
    await h.queue.enqueueRentalPhotoRemoval({ workOrderId: 'job-1', module: reviewed.modules[0], evidenceId: 'wrong', reviewed });
    await h.queue.processRentalSaveQueue('job-1');
    if (change === 'answer') h.state.result.items[0].revision++;
    if (change === 'finding') h.state.result.findings[0].revision++;
    if (change === 'declaration') h.state.result.modules[0].answers.assessorDeclaration = true;
    if (change === 'evidence') h.state.result.evidence[0].jobMediaId = 'different-media';
    if (change === 'template') h.state.result.modules[0].template.key = 'different-template';
    if (change === 'complete') h.state.result.modules[0].status = 'complete';
    h.state.result.modules[0].revision++;
    h.state.handler = h.defaultRequest;
    await h.queue.processRentalSaveQueue('job-1');
    assert.equal((await h.queue.getRentalSaveState('job-1')).conflicts, 1, change);
    assert.equal(h.state.calls.filter(call => call.body?.action === 'unlink_evidence').length, 0, change);
    assert.equal(h.state.result.evidence[0].status, 'active', change);
  }
});

test('an old module-revision photo conflict recovers after restart when its target baseline is retained', async () => {
  const h = harness(), reviewed = savedPhotoTarget(h);
  h.state.handler = async () => { throw new Error('Offline'); };
  const removal = await h.queue.enqueueRentalPhotoRemoval({ workOrderId: 'job-1', module: reviewed.modules[0], evidenceId: 'wrong', reviewed });
  await h.queue.processRentalSaveQueue('job-1');
  const [key, value] = [...h.store].find(([, value]) => JSON.parse(value).id === removal.id);
  const record = JSON.parse(value);
  record.status = 'conflict'; record.error = 'This assessment changed before the photo was removed. Review the latest photos and try again.';
  h.store.set(key, JSON.stringify(record));
  h.state.result.modules[0].revision += 4;
  h.state.handler = h.defaultRequest;
  const restarted = h.restart();
  await restarted.queue.processRentalSaveQueue('job-1');
  assert.equal((await restarted.queue.getRentalSaveState('job-1')).pending, 0);
  assert.equal(h.state.result.evidence[0].status, 'superseded');
});

test('legacy photo removal recovers using the retained source answer revision without overwriting another answer', async () => {
  const h = harness(), input = fixture().input;
  input.photos = [photo()];
  const source = await h.queue.enqueueRentalSave(input); await h.queue.processRentalSaveQueue('job-1');
  const evidenceId = h.state.result.evidence[0].id;
  h.state.handler = async () => { throw new Error('Offline'); };
  const removal = await h.queue.enqueueRentalPhotoRemoval({ workOrderId: 'job-1', module: h.state.result.modules[0], evidenceId });
  await h.queue.processRentalSaveQueue('job-1');
  const [key, value] = [...h.store].find(([, value]) => JSON.parse(value).id === removal.id);
  const record = JSON.parse(value);
  delete record.baseItem; delete record.baseFinding; delete record.photoRemoval.baseEvidence;
  record.status = 'conflict'; record.error = 'This assessment changed before the photo was removed. Review the latest photos and try again.';
  h.store.set(key, JSON.stringify(record));
  h.state.result.modules[0].revision += 3;
  h.state.handler = h.defaultRequest;
  const restarted = h.restart(); await restarted.queue.processRentalSaveQueue('job-1');
  assert.equal((await restarted.queue.getRentalSaveState('job-1')).pending, 0);
  assert.equal(h.state.result.evidence[0].status, 'superseded');
  assert.equal((await restarted.queue.getRentalSaveState('job-1')).records.find(record => record.id === source.id).savedItem.revision, h.state.result.items[0].revision);
});

test('anchored removal keeps its answer baseline across a failed unlink request and a process restart', async () => {
  const h = harness(), input = fixture().input;
  input.photos = [photo()];
  const source = await h.queue.enqueueRentalSave(input); await h.queue.processRentalSaveQueue('job-1');
  let failed = false;
  h.state.handler = async (...args) => {
    if (!failed && args[1]?.body && JSON.parse(args[1].body).action === 'unlink_evidence') {
      failed = true; throw new Error('Disconnected before deletion');
    }
    return h.defaultRequest(...args);
  };
  const removal = await h.queue.enqueueRentalPhotoRemoval({ workOrderId: 'job-1', module: input.module, sourceSaveId: source.id, uri: input.photos[0].uri });
  await h.queue.processRentalSaveQueue('job-1');
  const retained = (await h.queue.getRentalSaveState('job-1')).records.find(record => record.id === removal.id);
  assert.equal(retained.status, 'retry');
  assert.equal(retained.baseItem.id, h.state.result.items[0].id);
  assert.equal(retained.baseItem.revision, h.state.result.items[0].revision);
  h.state.result.modules[0].revision += 2;
  const restarted = h.restart(); await restarted.queue.processRentalSaveQueue('job-1');
  assert.equal((await restarted.queue.getRentalSaveState('job-1')).pending, 0);
  assert.equal(h.state.result.evidence[0].status, 'superseded');
  assert.equal(h.state.calls.filter(call => call.body?.action === 'unlink_evidence').length, 1);
});

test('legacy photo conflict without a target snapshot requires a current reselect and retains every saved answer', async () => {
  const h = harness(), reviewed = savedPhotoTarget(h);
  h.state.handler = async () => { throw new Error('Offline'); };
  const removal = await h.queue.enqueueRentalPhotoRemoval({ workOrderId: 'job-1', module: reviewed.modules[0], evidenceId: 'wrong' });
  await h.queue.processRentalSaveQueue('job-1');
  h.state.result.modules[0].revision += 2;
  h.state.handler = h.defaultRequest;
  await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.getRentalSaveState('job-1')).conflicts, 1);
  assert.equal(h.state.result.evidence[0].status, 'active');
  const updated = clone(h.state.result);
  const reselected = await h.queue.enqueueRentalPhotoRemoval({ workOrderId: 'job-1', module: updated.modules[0], evidenceId: 'wrong', reviewed: updated });
  assert.equal(reselected.id, removal.id);
  await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.getRentalSaveState('job-1')).pending, 0);
  assert.deepEqual(h.state.result.items, reviewed.items);
  assert.equal(h.state.result.evidence[0].status, 'superseded');
  assert.equal(h.state.result.evidence[1].status, 'active');
});

function markPhotoRemovalConflict(h, id) {
  const [key, value] = [...h.store].find(([, value]) => JSON.parse(value).id === id);
  const record = JSON.parse(value);
  record.status = 'conflict';
  record.error = 'This assessment changed before the photo was removed. Review the latest photos and try again.';
  h.store.set(key, JSON.stringify(record));
}

test('explicit recovery of a legacy photo removal preserves the latest answer and lets Finish email the report', async () => {
  const h = harness(), original = savedPhotoTarget(h);
  h.state.handler = async () => { throw new Error('Offline'); };
  const removal = await h.queue.enqueueRentalPhotoRemoval({ workOrderId: 'job-1', module: original.modules[0], evidenceId: 'wrong' });
  await h.queue.processRentalSaveQueue('job-1');
  markPhotoRemovalConflict(h, removal.id);
  h.state.result.modules[0].revision += 3;
  h.state.result.modules[0].answers.accessNotes = 'Latest access note';
  h.state.result.items[0].revision++;
  h.state.result.items[0].response = { visibleCondition: 'Latest saved condition' };
  h.state.result.items[0].publicNotes = 'Latest answer must remain';
  h.state.result.findings = [{ id: 'finding-1', itemId: 'item-1', revision: 2, description: 'Latest finding' }];
  const reviewed = clone(h.state.result);
  h.state.handler = h.defaultRequest;
  await h.queue.resolveRentalPhotoRemoval(removal.id, 'remove', reviewed);
  const recovered = (await h.queue.getRentalSaveState('job-1')).records.find(record => record.id === removal.id);
  assert.equal(recovered.id, removal.id, 'Recovery retains the original durable action');
  assert.deepEqual(recovered.baseItem, reviewed.items[0]);
  assert.deepEqual(recovered.baseFinding, reviewed.findings[0]);
  assert.deepEqual(recovered.photoRemoval.baseEvidence, reviewed.evidence[0]);
  await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.getRentalSaveState('job-1')).pending, 0);
  assert.deepEqual(h.state.result.items, reviewed.items);
  assert.deepEqual(h.state.result.findings, reviewed.findings);
  assert.deepEqual(h.state.result.modules[0].answers, reviewed.modules[0].answers);
  assert.equal(h.state.result.evidence[0].status, 'superseded');
  assert.equal(h.state.result.evidence[1].status, 'active');
  assert.deepEqual(h.state.calls.filter(call => call.body?.action === 'unlink_evidence').map(call => call.body.evidenceId), ['wrong']);
  const finish = prepareFinish(h);
  await h.queue.enqueueRentalFinish(finish);
  await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.getRentalSaveState('job-1')).pending, 0);
  assert.equal(h.state.result.modules[0].status, 'complete');
  assert.equal(h.state.calls.filter(call => call.body?.action === 'email_report').length, 1);
});

test('explicit photo-removal recovery rejects a substituted photo identity and preserves the conflict', async () => {
  for (const changed of ['jobMediaId', 'itemId', 'moduleId']) {
    const h = harness(), reviewed = savedPhotoTarget(h);
    h.state.handler = async () => { throw new Error('Offline'); };
    const removal = await h.queue.enqueueRentalPhotoRemoval({ workOrderId: 'job-1', module: reviewed.modules[0], evidenceId: 'wrong', reviewed });
    await h.queue.processRentalSaveQueue('job-1');
    markPhotoRemovalConflict(h, removal.id);
    h.state.result.evidence[0][changed] = 'different-' + changed;
    h.state.result.modules[0].revision++;
    h.state.handler = h.defaultRequest;
    await assert.rejects(h.queue.resolveRentalPhotoRemoval(removal.id, 'remove', clone(h.state.result)),
      error => error.code === 'RENTAL_SAVE_CONFLICT', changed);
    const state = await h.queue.getRentalSaveState('job-1');
    assert.equal(state.records.find(record => record.id === removal.id).status, 'conflict', changed);
    assert.deepEqual(state.records.find(record => record.id === removal.id).photoRemoval.baseEvidence, reviewed.evidence[0], changed);
    assert.equal(h.state.calls.filter(call => call.body?.action === 'unlink_evidence').length, 0, changed);
    assert.equal(h.state.result.evidence[0].status, 'active', changed);
    assert.equal(h.state.result.evidence[1].status, 'active', changed);
  }
});

test('Keep photo cancels only its conflicted removal, preserves pending photos and answers, and requires a fresh Finish', async () => {
  const h = harness(), finish = prepareFinish(h), input = fixture().input, other = fixture().input;
  h.state.result.permissions.canEdit = true;
  input.module = clone(h.state.result.modules[0]);
  input.photos = [photo()]; input.draftSnapshot.photos = clone(input.photos);
  other.module = clone(input.module); other.body.checkKey = 'other'; other.baseItem.checkKey = 'other'; other.draftKey += ':other';
  other.body.publicNotes = 'Keep this separately queued answer';
  h.state.handler = async () => { throw new Error('Offline'); };
  const source = await h.queue.enqueueRentalSave(input);
  const otherAnswer = await h.queue.enqueueRentalSave(other);
  await h.queue.processRentalSaveQueue('job-1');
  const removal = await h.queue.enqueueRentalPhotoRemoval({ workOrderId: 'job-1', module: input.module,
    sourceSaveId: source.id, uri: input.photos[0].uri, reviewed: clone(h.state.result) });
  await h.queue.processRentalSaveQueue('job-1');
  const oldFinish = await h.queue.enqueueRentalFinish(finish);
  await h.queue.processRentalSaveQueue('job-1');
  markPhotoRemovalConflict(h, removal.id);
  const before = await h.queue.getRentalSaveState('job-1');
  h.state.handler = h.defaultRequest;
  await h.queue.resolveRentalPhotoRemoval(removal.id, 'keep', clone(h.state.result));
  const retained = await h.queue.getRentalSaveState('job-1');
  assert.equal(retained.records.some(record => record.id === removal.id), false);
  assert.deepEqual(retained.records.find(record => record.id === source.id).photos, before.records.find(record => record.id === source.id).photos);
  assert.deepEqual(retained.records.find(record => record.id === source.id).draftSnapshot, input.draftSnapshot);
  assert.deepEqual(retained.records.find(record => record.id === otherAnswer.id).body, other.body);
  assert.equal(retained.records.find(record => record.id === oldFinish.id).status, 'conflict');
  assert.ok(h.files.has(input.photos[0].uri));
  await h.queue.processRentalSaveQueue('job-1');
  assert.equal(h.state.calls.filter(call => call.body?.action === 'unlink_evidence').length, 0);
  assert.equal(h.state.calls.filter(call => call.body?.action === 'email_report').length, 0, 'Keep does not silently authorise Finish again');
  assert.equal(h.state.result.evidence.filter(entry => entry.status === 'active').length, 1);
  assert.equal(h.state.result.items.find(item => item.checkKey === 'other').publicNotes, other.body.publicNotes);
  await h.queue.enqueueRentalFinish({ ...finish, module: clone(h.state.result.modules[0]), reviewed: clone(h.state.result) });
  await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.getRentalSaveState('job-1')).pending, 0);
  assert.equal(h.state.calls.filter(call => call.body?.action === 'email_report').length, 1);
});

test('a removal committed before a lost response resolves as already removed without touching another photo', async () => {
  for (const decision of ['remove', 'keep']) {
    const h = harness(), reviewed = savedPhotoTarget(h);
    h.state.handler = async (...args) => {
      const result = await h.defaultRequest(...args);
      if (args[1]?.body && JSON.parse(args[1].body).action === 'unlink_evidence') throw new Error('Removal response lost');
      return result;
    };
    const removal = await h.queue.enqueueRentalPhotoRemoval({ workOrderId: 'job-1', module: reviewed.modules[0], evidenceId: 'wrong', reviewed });
    await h.queue.processRentalSaveQueue('job-1');
    markPhotoRemovalConflict(h, removal.id);
    const restarted = h.restart();
    await restarted.queue.resolveRentalPhotoRemoval(removal.id, decision, clone(h.state.result));
    const state = await restarted.queue.getRentalSaveState('job-1');
    assert.equal(state.records.find(record => record.id === removal.id).status, 'succeeded', decision);
    assert.equal(state.pending, 0, decision);
    assert.equal(h.state.result.evidence[0].status, 'superseded', decision);
    assert.equal(h.state.result.evidence[1].status, 'active', decision);
    assert.equal(h.state.calls.filter(call => call.body?.action === 'unlink_evidence').length, 1, decision);
    assert.deepEqual(h.state.result.items, reviewed.items, decision);
  }
});

test('already removed recovery drains a pending source without relinking its removed checkpoint', async () => {
  const h = harness(), finish = prepareFinish(h), input = fixture().input;
  h.state.result.permissions.canEdit = true;
  input.module = clone(h.state.result.modules[0]);
  input.photos = [photo(), { ...photo(), uri: 'file:///keep.jpg' }]; input.draftSnapshot.photos = clone(input.photos);
  h.files.set('file:///keep.jpg', { size: 2048, bytes: 'keep' });
  h.state.handler = async (...args) => {
    if (args[0] === '/api/trade-field-work') {
      h.state.uploadCount = (h.state.uploadCount || 0) + 1;
      if (h.state.uploadCount > 1) throw new Error('Second photo upload interrupted');
    }
    return h.defaultRequest(...args);
  };
  const source = await h.queue.enqueueRentalSave(input);
  await h.queue.processRentalSaveQueue('job-1');
  assert.equal(h.state.result.evidence.filter(entry => entry.status === 'active').length, 1);
  const removedMediaId = h.state.result.evidence[0].jobMediaId;
  const reviewed = clone(h.state.result);
  const interruptedUpload = h.state.handler;
  h.state.handler = async (...args) => {
    const result = await interruptedUpload(...args);
    if (args[1]?.body && JSON.parse(args[1].body).action === 'unlink_evidence') throw new Error('Removal response lost');
    return result;
  };
  const removal = await h.queue.enqueueRentalPhotoRemoval({ workOrderId: 'job-1', module: reviewed.modules[0],
    sourceSaveId: source.id, uri: input.photos[0].uri, reviewed });
  await h.queue.processRentalSaveQueue('job-1');
  markPhotoRemovalConflict(h, removal.id);
  const restarted = h.restart();
  await restarted.queue.resolveRentalPhotoRemoval(removal.id, 'keep', clone(h.state.result));
  await restarted.queue.processRentalSaveQueue('job-1');
  const state = await restarted.queue.getRentalSaveState('job-1');
  assert.equal(state.pending, 0, JSON.stringify(state.records.map(record => ({ id: record.id, status: record.status, error: record.error }))));
  const retained = state.records.find(record => record.id === source.id);
  assert.deepEqual(retained.photos.map(photo => photo.uri), ['file:///keep.jpg']);
  assert.deepEqual(retained.draftSnapshot.photos.map(photo => photo.uri), ['file:///keep.jpg']);
  assert.equal(h.state.result.evidence.filter(entry => entry.status === 'active').length, 1);
  assert.equal(h.state.result.evidence.find(entry => entry.jobMediaId === removedMediaId).status, 'superseded');
  assert.equal(h.state.calls.filter(call => call.body?.action === 'link_evidence' && call.body.jobMediaId === removedMediaId).length, 1);
  assert.equal(h.state.calls.filter(call => call.body?.action === 'unlink_evidence').length, 1);
  await restarted.queue.enqueueRentalFinish({ ...finish, module: clone(h.state.result.modules[0]), reviewed: clone(h.state.result) });
  await restarted.queue.processRentalSaveQueue('job-1');
  assert.equal((await restarted.queue.getRentalSaveState('job-1')).pending, 0);
  assert.equal(h.state.calls.filter(call => call.body?.action === 'email_report').length, 1);
});

test('Finish queued behind a photo removal completes and delivers after only the selected photo is unlinked', async () => {
  const h = harness(), gate = deferred();
  savedPhotoTarget(h);
  const finish = prepareFinish(h);
  h.state.result.permissions.canEdit = true;
  const reviewed = clone(h.state.result);
  h.state.handler = async (...args) => { await gate.promise; return h.defaultRequest(...args); };
  await h.queue.enqueueRentalPhotoRemoval({ workOrderId: 'job-1', module: reviewed.modules[0], evidenceId: 'wrong', reviewed });
  await h.queue.enqueueRentalFinish({ ...finish, reviewed });
  gate.resolve(); await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.getRentalSaveState('job-1')).pending, 0);
  assert.equal(h.state.result.evidence[0].status, 'superseded');
  assert.equal(h.state.result.evidence[1].status, 'active');
  assert.equal(h.state.result.modules[0].status, 'complete');
  for (const action of ['unlink_evidence', 'complete_module', 'issue_report', 'email_report']) {
    assert.equal(h.state.calls.filter(call => call.body?.action === action).length, 1, action);
  }
});

test('Finish reconciles source-photo removal while uploading and after the source photos were linked', async () => {
  for (const pendingUpload of [true, false]) {
    const h = harness(), gate = deferred(), finish = prepareFinish(h), input = fixture().input;
    h.state.result.permissions.canEdit = true;
    input.module = clone(h.state.result.modules[0]);
    input.photos = [photo(), { ...photo(), uri: 'file:///keep.jpg' }];
    h.files.set('file:///keep.jpg', { size: 2048, bytes: 'keep' });
    if (pendingUpload) h.state.handler = async (...args) => {
      if (args[0] === '/api/trade-field-work' && !h.state.uploadStarted) { h.state.uploadStarted = true; await gate.promise; }
      return h.defaultRequest(...args);
    };
    const source = await h.queue.enqueueRentalSave(input);
    if (pendingUpload) await until(() => h.state.uploadStarted);
    else {
      await h.queue.processRentalSaveQueue('job-1');
      h.state.handler = async (...args) => { await gate.promise; return h.defaultRequest(...args); };
    }
    const reviewed = clone(h.state.result);
    await h.queue.enqueueRentalPhotoRemoval({ workOrderId: 'job-1', module: reviewed.modules[0], sourceSaveId: source.id, uri: input.photos[0].uri, reviewed });
    await h.queue.enqueueRentalFinish({ ...finish, module: reviewed.modules[0], reviewed });
    gate.resolve(); await h.queue.processRentalSaveQueue('job-1');
    assert.equal((await h.queue.getRentalSaveState('job-1')).pending, 0, String(pendingUpload));
    assert.equal(h.state.result.evidence.filter(e => e.status === 'active').length, 1);
    assert.equal(h.state.result.modules[0].status, 'complete');
    assert.equal(h.state.calls.filter(call => call.body?.action === 'email_report').length, 1);
  }
});

test('a persisted Finish evidence conflict retries only its confirmed removal and still rejects unrelated evidence changes', async () => {
  for (const unrelatedDeletion of [false, true]) {
    const h = harness(); savedPhotoTarget(h);
    const finish = prepareFinish(h); h.state.result.permissions.canEdit = true;
    const reviewed = clone(h.state.result);
    h.state.handler = async () => { throw new Error('Offline'); };
    await h.queue.enqueueRentalPhotoRemoval({ workOrderId: 'job-1', module: reviewed.modules[0], evidenceId: 'wrong', reviewed });
    const finishing = await h.queue.enqueueRentalFinish({ ...finish, reviewed });
    await h.queue.processRentalSaveQueue('job-1');
    const [key, value] = [...h.store].find(([, value]) => JSON.parse(value).id === finishing.id);
    const record = JSON.parse(value);
    record.status = 'conflict'; record.error = 'The report evidence changed after Finish was requested. Review it and finish again.';
    h.store.set(key, JSON.stringify(record));
    if (unrelatedDeletion) h.state.result.evidence[1].status = 'superseded';
    h.state.handler = h.defaultRequest;
    const restarted = h.restart(); await restarted.queue.processRentalSaveQueue('job-1');
    assert.equal(h.state.calls.filter(call => call.body?.action === 'complete_module').length, unrelatedDeletion ? 0 : 1);
    assert.equal((await restarted.queue.getRentalSaveState('job-1')).pending, unrelatedDeletion ? 1 : 0);
    if (unrelatedDeletion) assert.equal((await restarted.queue.getRentalSaveState('job-1')).conflicts, 1);
  }
});

test('gallery and camera evidence share durable upload/linking while their source remains truthful', async () => {
  for (const source of ['native_file_upload', undefined]) {
    const h = harness(), input = fixture().input;
    input.photos = [{ ...photo(), ...(source ? { source } : {}) }];
    await h.queue.enqueueRentalSave(input); await h.queue.processRentalSaveQueue('job-1');
    const upload = h.state.calls.find(call => call.path === '/api/trade-field-work');
    assert.ok(upload); const envelope = JSON.parse(upload.body.get('evidenceEnvelope'));
    assert.equal(envelope.source, source || 'in_app_camera');
    assert.equal(envelope.capture.captureObservedAtUtc, input.photos[0].capture.captureObservedAtUtc);
    assert.equal(envelope.location.observedAtUtc, input.photos[0].location.location.observedAtUtc);
    assert.equal(h.state.result.evidence.length, 1); assert.equal((await h.queue.getRentalSaveState('job-1')).pending, 0);
  }
});

test('same-question reuse can repair a rejected Finish, with no stale submission, upload or pending answer bypass', async () => {
  const h = harness(), { input } = fixture();
  h.state.result.items.push({ ...input.baseItem, id: 'item' });
  const record = { ...input, id: 'failed', ownerKey: h.state.owner.key, schemaVersion: 1, createdAt: 1, status: 'conflict',
    finish: { dependencyIds: [], reviewed: clone(h.state.result), issueReport: true }, body: { action: 'complete_module' }, error: 'Photo required' };
  const key = 'rental-save:firebase%3Aalice:failed';
  const link = { action: 'link_evidence', itemId: 'item', jobMediaId: 'original', purpose: 'Controller', expectedModuleRevision: 1 };
  for (const blocked of [{...record, status: 'queued'}, {...record, finish: undefined}]) {
    h.store.set(key, JSON.stringify(blocked));
    await assert.rejects(h.queue.requestWhenRentalSynced('job-1', link), error => error.code === 'RENTAL_SAVES_PENDING');
  }
  h.store.set(key, JSON.stringify(record));
  await assert.rejects(h.queue.requestWhenRentalSynced('job-1', { action: 'complete_module' }), error => error.code === 'RENTAL_SAVES_PENDING');
  const result = await h.queue.requestWhenRentalSynced('job-1', link);
  assert.equal(result.evidence[0].jobMediaId, 'original');
  await h.queue.processRentalSaveQueue('job-1');
  assert.deepEqual(h.state.calls.filter(call => call.body).map(call => call.body.action), ['link_evidence']);
  assert.match(JSON.parse(h.store.get(key)).error, /Review it and finish again/);
});

test('gallery cannot bypass accurate fresh GPS or the saved answer revision gate', async () => {
  for (const change of [
    value => { value.location = null; }, value => { value.location.location.mocked = true; },
    value => { value.location.location.accuracyMetres = 101; }, value => { value.location.location.observedAtUtc = '2026-09-09T04:02:01Z'; },
  ]) {
    const h = harness(), input = fixture().input;
    const selected = { ...photo(), source: 'native_file_upload' }; change(selected); input.photos = [selected];
    await h.queue.enqueueRentalSave(input); await h.queue.processRentalSaveQueue('job-1');
    assert.equal(h.state.calls.some(call => call.path === '/api/trade-field-work'), false);
    assert.equal((await h.queue.getRentalSaveState('job-1')).conflicts, 1);
  }
  const h = harness(), input = fixture().input;
  input.photos = [{ ...photo(), source: 'native_file_upload' }];
  h.state.result.items.push({ ...input.baseItem, id: 'changed-item', revision: 3, outcome: 'does_not_meet', publicNotes: 'Changed elsewhere' });
  await h.queue.enqueueRentalSave(input); await h.queue.processRentalSaveQueue('job-1');
  assert.equal(h.state.calls.some(call => call.path === '/api/trade-field-work'), false);
  assert.equal(h.state.result.items[0].publicNotes, 'Changed elsewhere');
  assert.equal((await h.queue.getRentalSaveState('job-1')).conflicts, 1);
});

const legacyCredentialMessage = 'The assigned assessor needs a current matching credential and supporting team document before this module can be completed.';
function seedCredentialSave(h, extra = {}) {
  const input = fixture().input;
  const record = { ...input, schemaVersion: 1, id: 'credential-save', ownerKey: 'firebase:alice', createdAt: 1,
    status: 'conflict', error: legacyCredentialMessage, photos: [{ ...photo(), clientUploadId: '00000000-0000-4000-8000-000000000001', captureSessionId: 'retained-capture' }], ...extra };
  h.store.set('rental-save:firebase%3Aalice:credential-save', JSON.stringify(record));
  return record;
}

test('an old credential rejection recovers after restart and links its retained uploaded photo without uploading it again', async () => {
  const h = harness();
  const saved = seedCredentialSave(h);
  saved.photos[0].mediaId = 'existing-upload';
  h.store.set('rental-save:firebase%3Aalice:credential-save', JSON.stringify(saved));
  const restarted = h.restart();
  await restarted.queue.processRentalSaveQueue('job-1');
  const state = await restarted.queue.getRentalSaveState('job-1');
  assert.equal(state.pending, 0);
  assert.equal(state.conflicts, 0);
  assert.equal(state.records[0].photos[0].mediaId, 'existing-upload');
  assert.equal(state.records[0].photos[0].linked, true);
  assert.equal(state.records[0].photos[0].captureSessionId, 'retained-capture');
  assert.equal(state.records[0].error, '');
  assert.equal(state.records[0].errorCode, '');
  assert.equal(h.state.calls.filter((call) => call.path === '/api/trade-field-work').length, 0);
  assert.equal(h.state.calls.filter((call) => call.body?.action === 'link_evidence').length, 1);
});

test('missing credentials are checked once per sync and stable errors recover after the profile is corrected', async () => {
  for (const code of ['RENTAL_MODULE_CREDENTIAL_REQUIRED', 'RENTAL_ITEM_CREDENTIAL_REQUIRED']) {
    const h = harness();
    seedCredentialSave(h, { errorCode: code, error: 'Current qualification is missing.' });
    let rejected = 0;
    h.state.handler = async (path, init = {}) => {
      if (typeof init.body === 'string' && JSON.parse(init.body).action === 'save_item') {
        rejected++;
        throw new h.ApiError('Current qualification is missing.', 409, code);
      }
      return h.defaultRequest(path, init);
    };
    await h.queue.processRentalSaveQueue('job-1');
    assert.equal(rejected, 1);
    let pending = (await h.queue.listPendingRentalSaves())[0];
    assert.equal(pending.errorCode, code);
    assert.match(pending.error, /Sync to retry.*photos are retained/);
    assert.equal(pending.photos.length, 1);
    assert.equal(h.state.prepared, 0);
    await h.queue.processRentalSaveQueue('job-1');
    assert.equal(rejected, 2);
    const restarted = h.restart();
    await restarted.queue.processRentalSaveQueue('job-1');
    pending = (await restarted.queue.getRentalSaveState('job-1')).records[0];
    assert.equal(pending.status, 'succeeded');
    assert.equal(pending.errorCode, '');
    assert.equal(pending.photos[0].linked, true);
    assert.equal(h.files.get('file:///photo.jpg').bytes, 'original');
    assert.equal(h.state.calls.filter((call) => call.path === '/api/trade-field-work').length, 1);
  }
});

test('credential recovery rechecks current answer revisions and stops on a real conflict', async () => {
  const h = harness();
  const pending = seedCredentialSave(h, { errorCode: 'RENTAL_ITEM_CREDENTIAL_REQUIRED' });
  h.state.result.items = [{ ...pending.baseItem, id: 'changed-elsewhere', revision: 2, outcome: 'does_not_meet' }];
  await h.queue.processRentalSaveQueue('job-1');
  const record = (await h.queue.listPendingRentalSaves())[0];
  assert.equal(record.status, 'conflict');
  assert.equal(record.errorCode, 'RENTAL_SAVE_CONFLICT');
  assert.equal(record.photos.length, 1);
  assert.equal(h.state.calls.filter((call) => call.body?.action === 'save_item').length, 0);
  const calls = h.state.calls.length;
  await h.queue.processRentalSaveQueue('job-1');
  assert.equal(h.state.calls.length, calls);
});

test('unrelated conflicts and credential-changed certification errors never get automatically replayed', async () => {
  for (const extra of [
    { errorCode: 'REVISION_CONFLICT', error: legacyCredentialMessage },
    { errorCode: 'RENTAL_MODULE_CREDENTIAL_CHANGED', error: 'The saved credential changed or expired.' },
    { error: 'A credential may have changed elsewhere. Review the saved answer.' },
    { body: { action: 'finish_report', moduleId: 'module-1' }, errorCode: 'RENTAL_MODULE_CREDENTIAL_REQUIRED' },
  ]) {
    const h = harness();
    seedCredentialSave(h, extra);
    await h.queue.processRentalSaveQueue('job-1');
    assert.equal(h.state.calls.length, 0);
    assert.equal((await h.queue.listPendingRentalSaves())[0].photos.length, 1);
  }
});

test('restart after a failed link reuses the durable uploaded media checkpoint and never prepares or uploads twice', async () => {
  const h = harness(); let failed = false;
  h.state.handler = async (path, init = {}) => {
    if (typeof init.body === 'string' && JSON.parse(init.body).action === 'link_evidence' && !failed) { failed = true; throw new Error('Connection lost while linking'); }
    return h.defaultRequest(path, init);
  };
  const input = fixture().input; input.photos = [photo()];
  await h.queue.enqueueRentalSave(input); await h.queue.processRentalSaveQueue('job-1');
  const pending = (await h.queue.getRentalSaveState('job-1')).records[0];
  assert.equal(pending.status, 'retry');
  assert.ok(pending.photos[0].mediaId);
  assert.ok(pending.photos[0].prepared.envelope);
  const restored = h.restart();
  await restored.queue.processRentalSaveQueue('job-1');
  assert.equal((await restored.queue.getRentalSaveState('job-1')).records[0].status, 'succeeded');
  assert.equal(h.state.prepared, 1);
  assert.equal(h.state.calls.filter((call) => call.path === '/api/trade-field-work').length, 1);
});

test('lost upload response retries the same UUID, filename, caption, JPEG bytes and capture envelope', async () => {
  const h = harness(); let first = true;
  h.state.handler = async (path, init) => {
    const result = await h.defaultRequest(path, init);
    if (path === '/api/trade-field-work' && first) { first = false; throw new Error('Upload response lost'); }
    return result;
  };
  const input = fixture().input; input.photos = [photo()];
  await h.queue.enqueueRentalSave(input); await h.queue.processRentalSaveQueue('job-1');
  const restored = h.restart(); await restored.queue.processRentalSaveQueue('job-1');
  const uploads = h.state.calls.filter((call) => call.path === '/api/trade-field-work');
  assert.equal(uploads.length, 2);
  for (const key of ['clientUploadId', 'caption', 'evidenceEnvelope']) assert.equal(uploads[0].body.get(key), uploads[1].body.get(key));
  assert.equal(uploads[0].body.get('file').value.uri, uploads[1].body.get('file').value.uri);
  assert.equal(uploads[0].body.get('file').name, uploads[1].body.get('file').name);
  assert.equal(h.state.prepared, 1);
});

test('a lost answer response is acknowledged by matching authoritative fields without a second save', async () => {
  const h = harness(); let first = true;
  h.state.handler = async (path, init) => {
    const result = await h.defaultRequest(path, init);
    if (typeof init?.body === 'string' && JSON.parse(init.body).action === 'save_item' && first) { first = false; throw new Error('Answer response lost'); }
    return result;
  };
  await h.queue.enqueueRentalSave(fixture().input); await h.queue.processRentalSaveQueue('job-1');
  const restored = h.restart(); await restored.queue.processRentalSaveQueue('job-1');
  assert.equal(h.state.calls.filter((call) => call.body?.action === 'save_item').length, 1);
  assert.equal((await restored.queue.getRentalSaveState('job-1')).pending, 0);
});

test('an independently changed item or finding becomes a conflict without a blind overwrite', async () => {
  for (const target of ['item', 'finding']) {
    const h = harness(), { input } = fixture();
    h.state.result.items = [{ ...input.baseItem, id: 'existing', revision: target === 'item' ? 2 : 1, outcome: 'does_not_meet' }];
    if (target === 'finding') { input.baseItem = clone(h.state.result.items[0]); h.state.result.findings = [{ id: 'finding-1', itemId: 'existing', revision: 2 }]; }
    await h.queue.enqueueRentalSave(input); await h.queue.processRentalSaveQueue('job-1');
    const state = await h.queue.getRentalSaveState('job-1');
    assert.equal(state.conflicts, 1);
    assert.equal(h.state.calls.filter((call) => call.body?.action === 'save_item').length, 0);
  }
});

test('a template replacement never applies an old queued capture to new checks', async () => {
  const h = harness(); h.state.result.modules[0].template.templateVersion = 4;
  await h.queue.enqueueRentalSave(fixture().input); await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.getRentalSaveState('job-1')).conflicts, 1);
  assert.equal(h.state.calls.filter((call) => call.body?.action).length, 0);
});

test('owner change during a pending GET prevents later writes, cache results and mutations', async () => {
  const h = harness(), wait = deferred(), entered = deferred();
  h.state.handler = async (...args) => { entered.resolve(); await wait.promise; return h.defaultRequest(...args); };
  await h.queue.enqueueRentalSave(fixture().input);
  const running = h.queue.processRentalSaveQueue('job-1');
  await entered.promise;
  h.changeOwner(); wait.resolve();
  await assert.rejects(running, /Owner changed|account changed/);
  assert.equal(h.store.size, 0);
  assert.equal(h.state.calls.filter((call) => call.body?.action).length, 0);
});

test('metadata saves merge only their patch and preserve previous answers; final declarations cannot queue', async () => {
  const h = harness(), input = fixture().input;
  h.state.result.modules[0].answers.accessNotes = 'Other assessor update';
  input.body = { action: 'save_module_answers', moduleId: 'module-1', answers: { addressNotes: 'Entry via side gate' } };
  input.draftKey = 'metadata:module-1:addressNotes';
  await h.queue.enqueueRentalSave(input); await h.queue.processRentalSaveQueue('job-1');
  assert.deepEqual(h.state.result.modules[0].answers, { accessNotes: 'Other assessor update', addressNotes: 'Entry via side gate' });
  input.body.answers = { assessorDeclaration: true };
  await assert.rejects(h.queue.enqueueRentalSave(input), (error) => error.code === 'RENTAL_FINAL_ANSWERS_REQUIRE_SYNC');
  await h.queue.requestWhenRentalSynced('job-1', { action: 'save_module_answers', moduleId: 'module-1', expectedRevision: 2, answers: { assessorDeclaration: true } });
  assert.equal(h.state.result.modules[0].answers.accessNotes, 'Other assessor update');
  assert.equal(h.state.result.modules[0].answers.assessorDeclaration, true);
});

test('two room additions queued before delivery survive restart and retain both rooms with fresh CAS revisions', async (t) => {
  for (const lostAcknowledgement of [false, true]) {
    await t.test(lostAcknowledgement ? 'restart after the first room commits but its acknowledgement is lost' : 'restart before either room reaches the server', async () => {
      const h = harness(), entered = deferred(), release = deferred();
      const firstRoom = { id: 'room-front', label: 'Front bedroom', type: 'bedroom' };
      const secondRoom = { id: 'room-rear', label: 'Rear bedroom', type: 'bedroom' };
      function addition(rooms, pendingAnswers = {}) {
        const input = fixture().input;
        input.module.answers = { ...input.module.answers, ...clone(pendingAnswers) };
        input.body = { action: 'save_module_answers', moduleId: input.module.id, answers: { roomRoster: clone(rooms) } };
        input.draftKey = `rooms:${input.module.id}:${rooms.at(-1).id}`;
        input.draftSnapshot = { roomRoster: clone(rooms) };
        return input;
      }
      h.state.result.modules[0].answers.accessNotes = 'Keep the side gate shut';
      h.state.handler = async (path, init) => {
        const action = typeof init?.body === 'string' ? JSON.parse(init.body).action : '';
        if (!lostAcknowledgement || action === 'save_module_answers') {
          entered.resolve(); await release.promise;
          if (lostAcknowledgement) await h.defaultRequest(path, init);
          throw new Error(lostAcknowledgement ? 'First room acknowledgement lost' : 'Offline before room delivery');
        }
        return h.defaultRequest(path, init);
      };
      await h.queue.enqueueRentalSave(addition([firstRoom]));
      await entered.promise;
      const pending = await h.queue.getRentalSaveState('job-1');
      const pendingAnswers = Object.assign({}, ...pending.records.map((record) => record.body.answers));
      await h.queue.enqueueRentalSave(addition([...pendingAnswers.roomRoster, secondRoom], pendingAnswers));
      const beforeRestart = await h.queue.getRentalSaveState('job-1');
      assert.equal(beforeRestart.pending, 2);
      assert.equal(beforeRestart.records[0].module.answers.roomRoster, undefined, 'The first snapshot preserves an absent legacy roster');
      assert.deepEqual(beforeRestart.records[1].module.answers.roomRoster, [firstRoom], 'The second snapshot starts from the first pending addition');
      assert.deepEqual(beforeRestart.records.map((record) => record.body.answers.roomRoster), [[firstRoom], [firstRoom, secondRoom]]);
      release.resolve(); await h.queue.processRentalSaveQueue('job-1');
      assert.equal((await h.queue.getRentalSaveState('job-1')).pending, 2);
      const restored = h.restart();
      assert.deepEqual((await restored.queue.getRentalSaveState('job-1')).records.map((record) => record.body.answers.roomRoster), [[firstRoom], [firstRoom, secondRoom]]);
      await restored.queue.processRentalSaveQueue('job-1');
      const delivered = await restored.queue.getRentalSaveState('job-1');
      assert.equal(delivered.pending, 0);
      assert.equal(delivered.conflicts, 0);
      assert.deepEqual(h.state.result.modules[0].answers.roomRoster, [firstRoom, secondRoom]);
      assert.equal(h.state.result.modules[0].answers.accessNotes, 'Keep the side gate shut');
      const saves = h.state.calls.filter((call) => call.body?.action === 'save_module_answers');
      assert.deepEqual(saves.map((call) => call.body.expectedRevision), [1, 2]);
      assert.deepEqual(saves.map((call) => call.body.answers.roomRoster), [[firstRoom], [firstRoom, secondRoom]]);
      assert.equal(h.state.result.modules[0].revision, 3);
    });
  }
});

test('room rosters cannot be queued for licensed modules or written outside minimum standards', async () => {
  for (const moduleKey of ['electrical_safety_check', 'gas_safety_check', 'smoke_alarm_check']) {
    const h = harness(), input = fixture().input;
    input.module.key = moduleKey;
    input.body = { action: 'save_module_answers', moduleId: input.module.id,
      answers: { roomRoster: [{ id: 'room-1', label: 'Bedroom', type: 'bedroom' }] } };
    input.draftKey = 'rooms:module-1:room-1';
    await assert.rejects(h.queue.enqueueRentalSave(input), (error) => error.code === 'RENTAL_FINAL_ANSWERS_REQUIRE_SYNC', moduleKey);
    assert.equal(h.store.size, 0);
    assert.equal(h.state.calls.length, 0);
  }
});

test('a conflicting metadata field is retained for review instead of replacing the latest value', async () => {
  const h = harness(), input = fixture().input;
  h.state.result.modules[0].answers.addressNotes = 'Changed elsewhere';
  input.body = { action: 'save_module_answers', moduleId: 'module-1', answers: { addressNotes: 'Local edit' } };
  await h.queue.enqueueRentalSave(input); await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.getRentalSaveState('job-1')).conflicts, 1);
  assert.equal(h.state.result.modules[0].answers.addressNotes, 'Changed elsewhere');
});

test('server blank-field normalisation is not a conflicting occupancy edit and old conflicts recover', async () => {
  const h = harness(), input = fixture().input;
  const field = { key: 'occupancyAtAssessment', type: 'select', phase: 'setup' };
  input.module.template.metadataFields.push(field);
  h.state.result.modules[0].template.metadataFields.push(clone(field));
  h.state.result.modules[0].answers.occupancyAtAssessment = '';
  input.body = { action: 'save_module_answers', moduleId: input.module.id, answers: { occupancyAtAssessment: 'vacant' } };
  const gate = deferred();
  h.state.handler = async () => { await gate.promise; throw new Error('Offline'); };
  const queued = await h.queue.enqueueRentalSave(input);
  gate.resolve(); await h.queue.processRentalSaveQueue('job-1');
  const recordKey = [...h.store.keys()].find((key) => key.endsWith(queued.id));
  const record = JSON.parse(h.store.get(recordKey));
  record.status = 'conflict'; record.error = 'An assessment detail changed elsewhere. Review it before saving.';
  h.store.set(recordKey, JSON.stringify(record));
  const restarted = h.restart();
  await restarted.queue.processRentalSaveQueue('job-1');
  assert.equal((await restarted.queue.getRentalSaveState('job-1')).pending, 0);
  assert.equal(h.state.result.modules[0].answers.occupancyAtAssessment, 'vacant');
});

test('automatic retry of a metadata conflict never overwrites an actual remote answer', async () => {
  const h = harness(), input = fixture().input;
  h.state.result.modules[0].answers.addressNotes = 'Keep this remote edit';
  input.body = { action: 'save_module_answers', moduleId: input.module.id, answers: { addressNotes: 'Local edit' } };
  await h.queue.enqueueRentalSave(input); await h.queue.processRentalSaveQueue('job-1');
  await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.getRentalSaveState('job-1')).conflicts, 1);
  assert.equal(h.state.result.modules[0].answers.addressNotes, 'Keep this remote edit');
  assert.equal(h.state.calls.some((call) => call.body?.action === 'save_module_answers'), false);
});

test('pending capture-time GPS never stops later answers and its durable fix resumes the photo', async () => {
  const h = harness(), input = fixture().input;
  const observed = photo(1);
  observed.capture.captureObservedAtUtc = new Date().toISOString();
  observed.location.location.observedAtUtc = observed.capture.captureObservedAtUtc;
  input.photos = [{ ...observed, location: null, locationPending: true }];
  await h.queue.enqueueRentalSave(input); await h.queue.processRentalSaveQueue('job-1');
  const second = fixture().input;
  second.body = { action: 'save_module_answers', moduleId: second.module.id, answers: { addressNotes: 'Next answer' } };
  second.draftKey = 'metadata:next';
  await h.queue.enqueueRentalSave(second); await h.queue.processRentalSaveQueue('job-1');
  assert.equal(h.state.result.modules[0].answers.addressNotes, 'Next answer');
  assert.equal(h.state.calls.some((call) => call.path === '/api/trade-field-work'), false);
  await h.queue.rememberRentalPhotoLocation('job-1', observed.uri, observed.location, h.state.owner);
  await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.getRentalSaveState('job-1')).pending, 0);
  assert.equal(h.state.result.evidence.length, 1);
});

test('missing or late GPS is retained honestly while Next answers continue', async () => {
  const h = harness(), input = fixture().input;
  input.photos = [{ ...photo(1), location: null, locationPending: true,
    capture: { captureObservedAtUtc: new Date(Date.now() - 121000).toISOString() } }];
  await h.queue.enqueueRentalSave(input); await h.queue.processRentalSaveQueue('job-1');
  const state = await h.queue.getRentalSaveState('job-1');
  assert.equal(state.records[0].status, 'conflict');
  assert.match(state.records[0].error, /capture-time location/);
  assert.equal(state.records[0].photos.length, 1);
  assert.equal(h.state.calls.some((call) => call.path === '/api/trade-field-work'), false);
});

test('authoritative deletion purges only that job and aborts a late request without restoring its data', async () => {
  const h = harness(), gate = deferred(), input = fixture().input;
  const original = 'file:///document/rental-original-photos/deleted.jpg';
  const prepared = 'file:///document/rental-save-photos/deleted.jpg';
  const other = 'file:///document/rental-original-photos/other.jpg';
  const retainedPdfId = '00000000-0000-4000-8000-000000009999';
  const retainedPdf = 'file:///document/rental-professional-documents/' + retainedPdfId + '.pdf';
  h.files.set(retainedPdf, { size: 12, bytes: 'Private professional PDF' });
  h.store.set('rental-documents:job-1', JSON.stringify([{ id: retainedPdfId, ownerKey: h.state.owner.key,
    workOrderId: 'job-1', itemId: 'item', itemRevision: 1, name: 'record.pdf', mediaId: '', envelope: '{}' }]));
  for (const uri of [original, prepared, other]) h.files.set(uri, { size: 12, bytes: uri });
  input.photos = [{ ...photo(), uri: original, prepared: { uri: prepared, name: 'deleted.jpg', size: 12, envelope: '{}' } }];
  let signal;
  h.state.handler = async (...args) => { signal = args[1]?.signal; await gate.promise; return h.defaultRequest(...args); };
  await h.queue.enqueueRentalSave(input);
  await until(() => Boolean(signal));
  h.store.set('rental-wizard:job-1', JSON.stringify({ drafts: { draft: { photos: [{ uri: original }] } } }));
  h.store.set('rental-wizard:job-2', JSON.stringify({ drafts: { draft: { photos: [{ uri: other }] } } }));
  const record = (await h.queue.getRentalSaveState('job-1')).records[0];
  const otherRecord = { ...record, id: 'other', workOrderId: 'job-2', photos: [{ ...photo(), uri: other }] };
  h.store.set('rental-save:firebase%3Aalice:other', JSON.stringify(otherRecord));
  await h.queue.purgeDeletedRentalJob('job-1');
  assert.equal(signal.aborted, true);
  assert.equal(h.files.has(original), false); assert.equal(h.files.has(prepared), false);
  assert.equal(h.files.has(retainedPdf), false); assert.equal(h.store.has('rental-documents:job-1'), false);
  await assert.rejects(h.documents.pendingRentalDocuments('job-1'), /no longer available/);
  assert.equal(h.files.has(other), true); assert.ok(h.store.has('rental-wizard:job-2'));
  assert.equal((await h.queue.getRentalSaveState('job-1')).records.length, 0);
  assert.equal((await h.queue.getRentalSaveState('job-2')).records.length, 1);
  await h.queue.restoreRentalJobAccess('job-1');
  await assert.rejects(h.queue.enqueueRentalSave(fixture().input), (error) => error.code === 'RENTAL_JOB_DELETED');
  await h.queue.purgeDeletedRentalJob('job-1'); // A later deletion invalidates the queued reassignment callback.
  gate.resolve(); await h.queue.processRentalSaveQueue('job-1');
  await until(() => !h.store.has('rental-wizard:job-1'));
  assert.equal((await h.queue.getRentalSaveState('job-1')).result, null);
  await assert.rejects(h.queue.enqueueRentalSave(fixture().input), (error) => error.code === 'RENTAL_JOB_DELETED');
  h.state.handler = h.defaultRequest;
  await h.queue.restoreRentalJobAccess('job-1');
  await h.queue.enqueueRentalSave(fixture().input); await h.queue.processRentalSaveQueue('job-1');
  assert.deepEqual(await h.documents.pendingRentalDocuments('job-1'), []);
  assert.equal((await h.queue.getRentalSaveState('job-1')).pending, 0, 'A genuine reassignment can save again');
});

test('cached inspection results do not regress and successful records stay until acknowledged', async () => {
  const h = harness(), { input } = fixture();
  await h.queue.enqueueRentalSave(input); await h.queue.processRentalSaveQueue('job-1');
  let state = await h.queue.getRentalSaveState('job-1');
  assert.equal(state.records[0].status, 'succeeded');
  await h.queue.cacheRentalResult('job-1', fixture().result);
  state = await h.queue.getRentalSaveState('job-1');
  assert.equal(state.result.inspection.revision, 2);
  await h.queue.acknowledgeRentalSave(state.records[0].id);
  assert.equal((await h.queue.getRentalSaveState('job-1')).records.length, 0);
  assert.equal((await h.queue.getRentalSaveState('job-1')).result.inspection.revision, 2);
});

test('editing a queued or conflicted answer durably restores its saved snapshot before cancelling it', async () => {
  for (const status of ['queued', 'conflict']) {
    const h = harness(), { input, result } = fixture();
    const record = { ...input, schemaVersion: 1, id: 'restore-answer', ownerKey: h.state.owner.key, createdAt: 1,
      status, error: status === 'conflict' ? 'An answer changed elsewhere.' : '', photos: [] };
    h.store.set('rental-save:firebase%3Aalice:restore-answer', JSON.stringify(record));
    await h.queue.cacheRentalResult('job-1', result);
    let restored;
    await h.queue.restoreRentalSaveForEditing(record.id, async (latest, cached) => {
      assert.equal((await h.queue.getRentalSaveState('job-1')).records.length, 1, 'The save remains recoverable until the draft is restored');
      restored = { record: latest, result: cached };
    });
    assert.deepEqual(restored.record, record);
    assert.deepEqual(restored.result, result);
    assert.equal((await h.queue.getRentalSaveState('job-1')).records.length, 0);
    assert.equal(h.state.calls.length, 0, 'Restoring a draft sends no assessment mutation');
  }
});

test('editing waits for an active upload and restores its latest item and uploaded-media checkpoints', async () => {
  const h = harness(), wait = deferred(), started = deferred();
  h.state.handler = async (path, init) => {
    if (path === '/api/trade-field-work') { started.resolve(); await wait.promise; }
    if (typeof init?.body === 'string' && JSON.parse(init.body).action === 'link_evidence') {
      throw new h.ApiError('Evidence changed elsewhere.', 409, 'RENTAL_MUTATION_CONFLICT');
    }
    return h.defaultRequest(path, init);
  };
  const input = fixture().input; input.photos = [photo()];
  const queued = await h.queue.enqueueRentalSave(input);
  await started.promise;
  let restored;
  const editing = h.queue.restoreRentalSaveForEditing(queued.id, async (record, result) => { restored = { record, result }; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(restored, undefined, 'Draft restoration cannot race a worker holding an older record');
  wait.resolve(); await editing;
  assert.equal(restored.record.status, 'conflict');
  assert.equal(restored.record.answerSaved, true);
  assert.equal(restored.record.savedItem.id, 'item-ceiling');
  assert.ok(restored.record.photos[0].mediaId);
  assert.ok(restored.record.photos[0].prepared.envelope);
  assert.equal(restored.record.photos[0].clientUploadId, queued.photos[0].clientUploadId);
  assert.equal(restored.result.items[0].revision, restored.record.savedItem.revision);
  assert.equal((await h.queue.getRentalSaveState('job-1')).records.length, 0);
  assert.equal(h.state.calls.filter((call) => call.path === '/api/trade-field-work').length, 1);
});

test('failed draft restoration retains the complete queue record and does not invalidate Finish', async () => {
  const h = harness(), { input, result } = fixture();
  const record = { ...input, schemaVersion: 1, id: 'restore-answer', ownerKey: h.state.owner.key, createdAt: 1,
    status: 'conflict', error: 'Review this answer.', photos: [] };
  const finish = { ...record, id: 'finish-answer', draftKey: 'finish:module-1', createdAt: 2,
    finish: { reviewed: result, dependencyIds: [record.id], email: false, recipientEmail: '' } };
  const recordKey = 'rental-save:firebase%3Aalice:restore-answer', finishKey = 'rental-save:firebase%3Aalice:finish-answer';
  h.store.set(recordKey, JSON.stringify(record)); h.store.set(finishKey, JSON.stringify(finish));
  await h.queue.cacheRentalResult('job-1', result);
  await assert.rejects(h.queue.restoreRentalSaveForEditing(record.id, async (latest) => {
    latest.photos.push({ uri: 'callback-only' });
    throw new Error('Draft storage is full');
  }), /Draft storage is full/);
  assert.deepEqual(JSON.parse(h.store.get(recordKey)), record, 'Callback edits cannot change the durable queue record');
  assert.deepEqual(JSON.parse(h.store.get(finishKey)), finish);
  await h.queue.restoreRentalSaveForEditing(record.id, async () => {});
  assert.equal(h.store.has(recordKey), false);
  const retainedFinish = JSON.parse(h.store.get(finishKey));
  assert.equal(retainedFinish.status, 'conflict');
  assert.match(retainedFinish.error, /edited after Finish/);
});

test('restoring an answer preserves action, access and completed-assessment locks', async () => {
  for (const blocked of ['finish', 'photoRemoval', 'permission', 'complete']) {
    const h = harness(), { input, result } = fixture();
    const record = { ...input, schemaVersion: 1, id: 'restore-answer', ownerKey: h.state.owner.key, createdAt: 1,
      status: 'conflict', error: 'Review this answer.', photos: [] };
    if (blocked === 'finish') record.finish = { reviewed: result, dependencyIds: [], email: false, recipientEmail: '' };
    if (blocked === 'photoRemoval') record.photoRemoval = { evidenceId: 'evidence-1' };
    if (blocked === 'permission') result.permissions.canEdit = false;
    if (blocked === 'complete') result.modules[0].status = 'complete';
    h.store.set('rental-save:firebase%3Aalice:restore-answer', JSON.stringify(record));
    await h.queue.cacheRentalResult('job-1', result);
    let restored = false;
    await assert.rejects(h.queue.restoreRentalSaveForEditing(record.id, async () => { restored = true; }),
      (error) => error.code === (['finish', 'photoRemoval'].includes(blocked) ? 'RENTAL_SAVE_INVALID'
        : blocked === 'permission' ? 'RENTAL_EDIT_PERMISSION_REQUIRED' : 'RENTAL_SAVE_CONFLICT'));
    assert.equal(restored, false, blocked);
    assert.deepEqual((await h.queue.getRentalSaveState('job-1')).records, [record]);
  }
});

test('finalization refuses a stale reviewed revision and clears its local reservation after failure', async () => {
  const h = harness(); h.state.result.modules[0].revision = 3;
  await assert.rejects(h.queue.requestWhenRentalSynced('job-1', { action: 'complete_module', moduleId: 'module-1', expectedRevision: 2 }), (error) => error.code === 'RENTAL_SAVE_CONFLICT');
  assert.equal(h.state.calls.filter((call) => call.body?.action).length, 0);
  await h.queue.enqueueRentalSave(fixture().input); await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.getRentalSaveState('job-1')).pending, 0);
});

test('two answers for one job serialize mutations while the second enqueue remains local and prompt', async () => {
  const h = harness(), firstSave = deferred(), release = deferred();
  let saving = 0, maximumSaving = 0, intercepted = false;
  h.state.handler = async (path, init) => {
    const isSave = typeof init?.body === 'string' && JSON.parse(init.body).action === 'save_item';
    if (isSave) {
      saving++; maximumSaving = Math.max(maximumSaving, saving);
      if (!intercepted) { intercepted = true; firstSave.resolve(); await release.promise; }
    }
    const result = await h.defaultRequest(path, init);
    if (isSave) saving--;
    return result;
  };
  await h.queue.enqueueRentalSave(fixture().input);
  await firstSave.promise;
  const second = fixture().input; second.body.checkKey = 'draught'; second.baseItem.checkKey = 'draught'; second.draftKey += ':second';
  await h.queue.enqueueRentalSave(second);
  assert.equal((await h.queue.getRentalSaveState('job-1')).pending, 2);
  release.resolve(); await h.queue.processRentalSaveQueue('job-1');
  assert.equal(maximumSaving, 1);
  assert.equal(h.state.result.items.length, 2);
  assert.equal((await h.queue.getRentalSaveState('job-1')).pending, 0);
});

test('owner change during the initial load never caches the old account result under the replacement account', async () => {
  const h = harness(), entered = deferred(), release = deferred();
  h.state.handler = async (...args) => { entered.resolve(); await release.promise; return h.defaultRequest(...args); };
  const load = h.queue.loadRentalResult('job-1');
  await entered.promise; h.changeOwner(); release.resolve();
  await assert.rejects(load, /Owner changed|account changed/);
  assert.equal(h.store.size, 0);
});

test('owner change during upload cannot write a media checkpoint or link evidence for the next account', async () => {
  const h = harness(), entered = deferred(), release = deferred();
  h.state.handler = async (path, init) => {
    if (path === '/api/trade-field-work') { entered.resolve(); await release.promise; }
    return h.defaultRequest(path, init);
  };
  const input = fixture().input; input.photos = [photo()];
  await h.queue.enqueueRentalSave(input);
  const running = h.queue.processRentalSaveQueue('job-1');
  await entered.promise; h.changeOwner(); release.resolve();
  await assert.rejects(running, /Owner changed|account changed/);
  assert.equal(h.state.calls.filter((call) => call.body?.action === 'link_evidence').length, 0);
  assert.equal(h.store.size, 0);
  assert.equal([...h.files.keys()].filter((key) => key.startsWith('file:///document/rental-save-photos')).length, 0);
});

test('a lost evidence link response is acknowledged without a duplicate link after restart', async () => {
  const h = harness(); let lost = false;
  h.state.handler = async (path, init) => {
    const result = await h.defaultRequest(path, init);
    if (typeof init?.body === 'string' && JSON.parse(init.body).action === 'link_evidence' && !lost) { lost = true; throw new Error('Link response lost'); }
    return result;
  };
  const input = fixture().input; input.photos = [photo()];
  await h.queue.enqueueRentalSave(input); await h.queue.processRentalSaveQueue('job-1');
  const restarted = h.restart(); await restarted.queue.processRentalSaveQueue('job-1');
  assert.equal(h.state.calls.filter((call) => call.body?.action === 'link_evidence').length, 1);
  assert.equal((await restarted.queue.getRentalSaveState('job-1')).pending, 0);
});

test('a missing prepared-file checkpoint can recover a leftover local JPEG before the first upload', async () => {
  const h = harness(), input = fixture().input;
  input.photos = [{ ...photo(), clientUploadId: '00000000-0000-4000-8000-111111111111' }];
  h.files.set('file:///document/rental-save-photos/00000000-0000-4000-8000-111111111111.jpg', { bytes: 'uncheckpointed-file', size: 512 });
  await h.queue.enqueueRentalSave(input); await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.getRentalSaveState('job-1')).pending, 0);
  assert.equal(h.state.calls.filter((call) => call.path === '/api/trade-field-work').length, 1);
});

test('the prepared JPEG checkpoint and upload wait for the asynchronous native copy to finish', async () => {
  const h = harness(), input = fixture().input;
  input.photos = [photo()]; h.state.copyGate = deferred();
  await h.queue.enqueueRentalSave(input);
  await until(() => h.state.copyStarted);
  const pending = (await h.queue.getRentalSaveState('job-1')).records[0];
  assert.equal(pending.photos[0].prepared, undefined);
  assert.equal(h.state.calls.filter((call) => call.path === '/api/trade-field-work').length, 0);
  h.state.copyGate.resolve(); await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.getRentalSaveState('job-1')).pending, 0);
});

test('native copy rejection retains the original photo and cannot create a false prepared checkpoint', async () => {
  const h = harness(), input = fixture().input;
  input.photos = [photo()]; h.state.copyFailure = true;
  await h.queue.enqueueRentalSave(input); await h.queue.processRentalSaveQueue('job-1');
  const pending = (await h.queue.getRentalSaveState('job-1')).records[0];
  assert.equal(pending.status, 'retry');
  assert.equal(pending.photos[0].prepared, undefined);
  assert.equal(h.files.has('file:///photo.jpg'), true);
  assert.equal(h.state.calls.filter((call) => call.path === '/api/trade-field-work').length, 0);
});

test('account purge removes both rental folders and exact legacy capture files while preserving unrelated documents', () => {
  const h = harness();
  const owned = ['file:///document/rental-save-photos/prepared.jpg', 'file:///document/rental-original-photos/original.jpg',
    'file:///document/rental-photo-00000000-0000-4000-8000-111111111111.jpg'];
  const unrelated = ['file:///document/customer-invoice.pdf', 'file:///document/rental-photo-important.jpg',
    'file:///document/other/rental-photo-00000000-0000-4000-8000-111111111111.jpg'];
  for (const uri of [...owned, ...unrelated]) h.files.set(uri, { bytes: 'retained', size: 100 });
  h.purgePhotos();
  for (const uri of owned) assert.equal(h.files.has(uri), false, uri);
  for (const uri of unrelated) assert.equal(h.files.has(uri), true, uri);
});

test('50 held photos leave Next and the next job available, then restart delivers each photo exactly once', async () => {
  const h = harness(), holdUploads = deferred(), enteredUpload = deferred();
  const input = fixture().input;
  input.photos = Array.from({ length: 50 }, (_, index) => {
    const uri = `file:///photo-${index}.jpg`; h.files.set(uri, { size: 4 * 1024 * 1024, bytes: `original-${index}` });
    return { ...photo(), uri };
  });
  input.draftSnapshot.photos = clone(input.photos);
  h.state.imageSize = () => 500 * 1024;
  h.state.results = { 'job-1': h.state.result, 'job-2': fixture().result };
  let linked = 0, interrupted = false;
  h.state.handler = async (path, init) => {
    if (path === '/api/trade-field-work' && init.body.get('workOrderId') === 'job-1') { enteredUpload.resolve(); await holdUploads.promise; }
    const result = await h.defaultRequest(path, init);
    if (typeof init?.body === 'string' && JSON.parse(init.body).action === 'link_evidence') {
      linked++;
      if (linked === 20 && !interrupted) { interrupted = true; throw new Error('Connection dropped after server linked photo 20'); }
    }
    return result;
  };
  let events = 0;
  const leaveScreen = h.queue.subscribeRentalSaves('job-1', () => { events++; });
  await h.queue.enqueueRentalSave(input);
  await enteredUpload.promise;
  const nextAnswer = fixture().input; nextAnswer.body.checkKey = 'draught'; nextAnswer.baseItem.checkKey = 'draught'; nextAnswer.draftKey += ':next';
  await h.queue.enqueueRentalSave(nextAnswer);
  const nextJob = fixture().input; nextJob.workOrderId = 'job-2';
  await h.queue.enqueueRentalSave(nextJob);
  await h.queue.processRentalSaveQueue('job-2');
  assert.equal((await h.queue.getRentalSaveState('job-2')).pending, 0, 'the next job can reach the server while the first upload is held');
  const pending = await h.queue.getRentalSaveState('job-1');
  assert.equal(pending.pending, 2);
  assert.equal(pending.records[0].photos.length, 50);
  assert.equal(pending.records[0].draftSnapshot.photos.length, 50);
  leaveScreen(); const eventsAfterLeaving = events;
  holdUploads.resolve(); await h.queue.processRentalSaveQueue('job-1');
  assert.equal(events, eventsAfterLeaving, 'delivery does not require the mounted form');
  const restored = h.restart(); await restored.queue.processRentalSaveQueue('job-1');
  assert.equal((await restored.queue.getRentalSaveState('job-1')).pending, 0);
  const uploads = h.state.calls.filter((call) => call.path === '/api/trade-field-work' && call.workOrderId === 'job-1');
  const links = h.state.calls.filter((call) => call.body?.action === 'link_evidence' && call.workOrderId === 'job-1');
  assert.equal(uploads.length, 50);
  assert.equal(new Set(uploads.map((call) => call.body.get('clientUploadId'))).size, 50);
  assert.equal(links.length, 50);
  assert.equal(h.state.result.items.length, 2);
  assert.equal(h.state.prepared, 50, 'restart reuses all prepared photo checkpoints');
  assert.equal(h.state.maximumContexts, 1);
  const bytes = (await restored.queue.getRentalSaveState('job-1')).records[0].photos.reduce((sum, entry) => sum + entry.prepared.size, 0);
  assert.equal(bytes, 50 * 500 * 1024);
  assert.ok(bytes < 32 * 1024 * 1024);
});

test('adaptive preparation retains full 1600 detail when it fits and retries bounded quality before shrinking', async () => {
  const h = harness(), input = fixture().input; input.photos = [photo()];
  h.state.imageSize = (_attempt, index) => index < 3 ? 650 * 1024 : 480 * 1024;
  await h.queue.enqueueRentalSave(input); await h.queue.processRentalSaveQueue('job-1');
  assert.deepEqual(h.state.imageAttempts.map(({ width, compress }) => [width, compress]), [[1600, 0.68], [1600, 0.56], [1400, 0.64]]);
  const saved = (await h.queue.getRentalSaveState('job-1')).records[0].photos[0].prepared;
  assert.equal(saved.size, 480 * 1024);
  assert.equal(JSON.parse(saved.envelope).processing.widthPixels, 1400);
  assert.equal(h.state.activeContexts, 0);
  assert.equal(h.state.renderedReleased, 3);
  assert.equal([...h.files.keys()].filter((key) => key.startsWith('file:///prepared-')).length, 0);
  assert.ok(h.files.has('file:///photo.jpg'));
});

test('portrait long edge is bounded and smaller originals are never enlarged', async () => {
  for (const dimensions of [{ width: 2000, height: 3000 }, { width: 600, height: 800 }]) {
    const h = harness(), input = fixture().input;
    h.state.imageDimensions = dimensions; input.photos = [{ ...photo(), ...dimensions }];
    await h.queue.enqueueRentalSave(input); await h.queue.processRentalSaveQueue('job-1');
    const attempt = h.state.imageAttempts[0];
    assert.ok(Math.max(attempt.width, attempt.height) <= 1600);
    assert.ok(attempt.width <= dimensions.width && attempt.height <= dimensions.height);
    assert.equal(h.state.imageAttempts.length, 1);
  }
});

test('an oversized image stops at the quality floor with visible error and its original retained', async () => {
  const h = harness(), input = fixture().input; input.photos = [photo()]; h.state.imageSize = () => 700 * 1024;
  await h.queue.enqueueRentalSave(input); await h.queue.processRentalSaveQueue('job-1');
  const pending = (await h.queue.getRentalSaveState('job-1')).records[0];
  assert.equal(pending.status, 'conflict'); assert.match(pending.error, /original remains/);
  assert.equal(pending.photos[0].prepared, undefined);
  assert.equal(h.state.imageAttempts.length, 5);
  assert.ok(h.state.imageAttempts.every((attempt) => attempt.compress >= 0.56 && Math.max(attempt.width, attempt.height) >= 1000));
  assert.equal(h.state.calls.filter((call) => call.path === '/api/trade-field-work').length, 0);
  assert.ok(h.files.has('file:///photo.jpg'));
  assert.equal(h.state.activeContexts, 0);
});

test('simultaneous jobs prepare at most one native image while keeping both local submissions durable', async () => {
  const h = harness(), gate = deferred();
  h.state.prepareGate = gate;
  h.state.results = { 'job-1': h.state.result, 'job-2': fixture().result };
  const one = fixture().input; one.photos = [photo()];
  const two = fixture().input; two.workOrderId = 'job-2'; two.photos = [photo()];
  await h.queue.enqueueRentalSave(one); await h.queue.enqueueRentalSave(two);
  await until(() => h.state.activeContexts === 1);
  assert.equal((await h.queue.getRentalSaveState('job-1')).pending, 1);
  assert.equal((await h.queue.getRentalSaveState('job-2')).pending, 1);
  gate.resolve(); await h.queue.processRentalSaveQueue();
  assert.equal(h.state.maximumContexts, 1);
  assert.equal((await h.queue.getRentalSaveState('job-1')).pending, 0);
  assert.equal((await h.queue.getRentalSaveState('job-2')).pending, 0);
});

test('background authentication failure is durably visible before the worker rejects', async () => {
  const h = harness();
  h.state.handler = async () => { throw new h.ApiError('Sign in to upload these photos', 401, 'AUTH_REQUIRED'); };
  await h.queue.enqueueRentalSave(fixture().input);
  await assert.rejects(h.queue.processRentalSaveQueue('job-1'), /Sign in/);
  const pending = (await h.queue.getRentalSaveState('job-1')).records[0];
  assert.equal(pending.status, 'retry'); assert.match(pending.error, /Sign in/);
});

test('normal sync downloads new jobs and sends ordinary actions while rental photos are held', async () => {
  const syncSource = ts.createSourceFile('sync.ts', readFileSync(new URL('../src/lib/sync.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
  const syncFunction = syncSource.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'performSync');
  assert.ok(syncFunction);
  const syncOutput = ts.transpileModule(syncFunction.getText(syncSource), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
  const photos = deferred(), reached = [];
  const dependencies = { firebaseAuth: { currentUser: { uid: 'alice' } }, getFieldPrincipal: async () => null,
    getBusinessSession: async () => ({ principal: { localOwnerKey: 'firebase:alice:owner:member' } }),
    prepareLocalDataOwner: async () => undefined, verifyFieldAccessModes: async () => ['trade_team'], setSetting: async () => undefined,
    purgeExpiredAddresses: async () => undefined, registerDevice: async () => undefined, processActivityFormCompletionQueue: async () => undefined,
    processRentalSaveQueue: () => { reached.push('rental-started'); return photos.promise; },
    processUploadQueue: async () => { reached.push('other-uploads'); }, sendActions: async () => { reached.push('ordinary-actions'); },
    fetchChanges: async () => { reached.push('new-jobs'); }, queueCounts: async () => ({ actions: 50, uploads: 0, conflicts: 0 }),
    ApiError: class extends Error {}, revokedSignOut: async () => undefined, getSetting: async () => '' };
  const run = new Function(...Object.keys(dependencies), `${syncOutput}; return performSync;`)(...Object.values(dependencies));
  const outcome = await run();
  assert.deepEqual(reached, ['rental-started', 'other-uploads', 'ordinary-actions', 'new-jobs']);
  assert.match(outcome.message, /waiting to sync/);
  assert.equal(outcome.queuedActions, 50);
  photos.resolve();
});

test('SQLite sync counts include all 50 pending rental photos and exclude linked or succeeded evidence', async () => {
  const countFunction = databaseSource.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'queueCounts');
  assert.ok(countFunction);
  const countOutput = ts.transpileModule(countFunction.getText(databaseSource), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE action_queue (status TEXT); CREATE TABLE upload_queue (status TEXT);');
    const insert = db.prepare('INSERT INTO settings VALUES (?, ?)');
    insert.run('rental-save:owner:first', JSON.stringify({ status: 'syncing', photos: Array.from({ length: 50 }, () => ({ linked: false })) }));
    insert.run('rental-save:owner:linked', JSON.stringify({ status: 'retry', photos: [{ linked: true }, { mediaId: 'uploaded-unlinked' }] }));
    insert.run('rental-save:owner:done', JSON.stringify({ status: 'succeeded', photos: [{ linked: false }] }));
    insert.run('rental-wizard:job', JSON.stringify({ photos: [{ linked: false }] }));
    insert.run('unrelated:invalid', 'not-json');
    db.exec("INSERT INTO upload_queue VALUES ('queued');");
    const exports = {};
    new Function('exports', 'getDatabase', countOutput)(exports, async () => ({ getFirstAsync: async (sql) => db.prepare(sql).get() }));
    assert.deepEqual(await exports.queueCounts(), { actions: 2, uploads: 52, conflicts: 0 });
    insert.run('rental-documents:job', JSON.stringify([{ id: 'retained-pdf', ownerKey: 'owner', workOrderId: 'job' }]));
    assert.deepEqual(await exports.queueCounts(), { actions: 2, uploads: 53, conflicts: 0 },
      'A retained professional PDF also blocks a business switch until it is attached or removed');
  } finally { db.close(); }
});

test('ordinary metadata never resends server declarations; false invalidations can queue on frozen templates', async () => {
  const h = harness(), input = fixture().input;
  input.module.template.metadataFields.push({ key: 'coverageConfirmed', type: 'checkbox' }, { key: 'inspectionDate', type: 'date' }, { key: 'qualificationNumber' });
  h.state.result.modules[0].template = clone(input.module.template);
  h.state.result.modules[0].answers.assessorDeclaration = true;
  input.body = { action: 'save_module_answers', moduleId: 'module-1', answers: { addressNotes: 'Gate beside driveway', coverageConfirmed: false } };
  input.draftKey = 'metadata:property';
  await h.queue.enqueueRentalSave(input); await h.queue.processRentalSaveQueue('job-1');
  const sent = h.state.calls.find((call) => call.body?.action === 'save_module_answers');
  assert.deepEqual(sent.body.answers, { addressNotes: 'Gate beside driveway', coverageConfirmed: false });
  assert.equal(h.state.result.modules[0].answers.assessorDeclaration, true);
  for (const answers of [{ coverageConfirmed: true }, { inspectionDate: '2026-09-09' }, { qualificationNumber: '123' }]) {
    input.body.answers = answers;
    await assert.rejects(h.queue.enqueueRentalSave(input), (error) => error.code === 'RENTAL_FINAL_ANSWERS_REQUIRE_SYNC');
  }
});

test('legacy queued metadata uses automatic date and Team details, and never replays a final declaration', async () => {
  const h = harness(), input = fixture().input;
  input.module.template.metadataFields.push({ key: 'inspectionDate', type: 'date' }, { key: 'qualificationNumber' }, { key: 'coverageConfirmed', type: 'checkbox' });
  h.state.result.modules[0].template = clone(input.module.template);
  Object.assign(h.state.result.modules[0].answers, { inspectionDate: '2026-09-09', qualificationNumber: 'TEAM-123', coverageConfirmed: false });
  input.body = { action: 'save_module_answers', moduleId: 'module-1', answers: {
    inspectionDate: '2026-09-08', qualificationNumber: 'OLD-TYPED-VALUE', coverageConfirmed: true, addressNotes: 'Side gate',
  } };
  h.store.set('rental-save:firebase%3Aalice:legacy', JSON.stringify({ ...input, schemaVersion: 1, id: 'legacy', ownerKey: 'firebase:alice', createdAt: 1, status: 'queued', error: '', photos: [] }));
  await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.getRentalSaveState('job-1')).pending, 0);
  assert.deepEqual(h.state.calls.find((call) => call.body?.action === 'save_module_answers').body.answers, { coverageConfirmed: false, addressNotes: 'Side gate' });
  assert.equal(h.state.result.modules[0].answers.inspectionDate, '2026-09-09');
  assert.equal(h.state.result.modules[0].answers.qualificationNumber, 'TEAM-123');
  assert.equal(h.state.result.modules[0].answers.coverageConfirmed, false);
});

test('a legacy queue containing only derived profile metadata finishes without a server write', async () => {
  const h = harness(), input = fixture().input;
  input.module.template.metadataFields.push({ key: 'qualificationNumber' });
  h.state.result.modules[0].template = clone(input.module.template);
  h.state.result.modules[0].answers.qualificationNumber = 'TEAM-123';
  input.body = { action: 'save_module_answers', moduleId: 'module-1', answers: { qualificationNumber: 'OLD-TYPED-VALUE' } };
  h.store.set('rental-save:firebase%3Aalice:legacy', JSON.stringify({ ...input, schemaVersion: 1, id: 'legacy', ownerKey: 'firebase:alice', createdAt: 1, status: 'queued', error: '', photos: [] }));
  await h.queue.processRentalSaveQueue('job-1');
  assert.equal((await h.queue.getRentalSaveState('job-1')).pending, 0);
  assert.equal(h.state.calls.filter((call) => call.body?.action).length, 0);
  assert.equal(h.state.result.modules[0].answers.qualificationNumber, 'TEAM-123');
});

test('previously conflicted legacy identity and queued declarations recover without approving an assessment', async () => {
  for (const answers of [{ qualificationNumber: 'OLD' }, { coverageConfirmed: true }]) {
    const h = harness(), input = fixture().input;
    input.module.template.metadataFields.push({ key: 'qualificationNumber' }, { key: 'coverageConfirmed', type: 'checkbox' });
    input.module.answers.coverageConfirmed = false;
    h.state.result.modules[0].template = clone(input.module.template);
    Object.assign(h.state.result.modules[0].answers, { qualificationNumber: 'TEAM-123', coverageConfirmed: true });
    input.body = { action: 'save_module_answers', moduleId: 'module-1', answers };
    h.store.set('rental-save:firebase%3Aalice:legacy', JSON.stringify({ ...input, schemaVersion: 1, id: 'legacy', ownerKey: 'firebase:alice', createdAt: 1, status: 'conflict', error: 'Old form rejected this field', photos: [] }));
    await h.queue.processRentalSaveQueue('job-1');
    assert.equal((await h.queue.getRentalSaveState('job-1')).pending, 0);
    assert.equal(h.state.result.modules[0].answers.qualificationNumber, 'TEAM-123');
    if (answers.coverageConfirmed) assert.equal(h.state.result.modules[0].answers.coverageConfirmed, false);
  }
});

test('offline appliance label and inside and outside photos retain separate purposes across a restart', async () => {
  const h = harness(), gate = deferred(), { input } = fixture();
  const purposes = ['Model label', 'Inside unit', 'Outside unit'];
  input.photos = purposes.map((purpose, i) => ({ ...photo(i), purpose }));
  input.draftSnapshot.photos = clone(input.photos);
  h.state.handler = async () => { await gate.promise; throw new Error('Offline'); };
  await h.queue.enqueueRentalSave(input);
  gate.resolve(); await h.queue.processRentalSaveQueue('job-1');
  const restarted = h.restart();
  await restarted.queue.processRentalSaveQueue('job-1');
  assert.deepEqual(h.state.calls.filter(call => call.body?.action === 'link_evidence').map(call => call.body.purpose), purposes);
});
