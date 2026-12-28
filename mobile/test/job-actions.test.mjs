import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import { normalizeTradeFormAnswers, tradeFormCompletion } from '../../src/lib/trade-form-library.mjs';
import { draftQuestionIndex } from '../src/lib/job-guidance.ts';

const source = fs.readFileSync(new URL('../src/app/job/[id].tsx', import.meta.url), 'utf8');
function action(name, dependencies) {
  const ast = ts.createSourceFile('job.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let declaration;
  function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) declaration = node;
    if (!declaration) ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(ast), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return new Function(...Object.keys(dependencies), `${code}; return ${name};`)(...Object.values(dependencies));
}

test('document picking excludes double taps and clears its guard after cancellation or picker failure', async () => {
  for (const fail of [false, true]) {
    let finishPicker;
    let pickerCalls = 0;
    const alerts = [];
    const busy = [];
    const pickingDocument = { current: false };
    const choose = action('chooseDocument', {
      job: { id: 'job' }, pickingDocument, evidenceIdentifiers: () => ({}),
      evidenceBusyKey: () => 'document:general', setBusy: (value) => busy.push(value), setSavedMessage: () => {},
      ALLOWED_EVIDENCE_TYPES: new Set(['application/pdf']), DEFAULT_DOCUMENT_TYPES: ['application/pdf'],
      DocumentPicker: { getDocumentAsync: () => { pickerCalls++; return new Promise((resolve, reject) => { finishPicker = () => fail ? reject(new Error('Picker failed')) : resolve({ canceled: true }); }); } },
      Alert: { alert: (...args) => alerts.push(args) },
    });
    const first = choose();
    await choose();
    assert.equal(pickerCalls, 1);
    assert.equal(pickingDocument.current, true);
    finishPicker();
    await first;
    assert.equal(pickingDocument.current, false);
    assert.deepEqual(busy, ['document:general', '']);
    assert.equal(alerts.length, fail ? 1 : 0);
  }
});

test('time saving preserves input on failure and releases busy state', async () => {
  const busy = [];
  const alerts = [];
  const savingTime = { current: false };
  let cleared = false;
  const addTime = action('addTime', {
    job: { id: 'job', revision: 4 }, duration: '60', notes: 'Work complete', savingTime,
    setBusy: (value) => busy.push(value), setSavedMessage: () => {}, localWorkDate: () => '2026-09-10',
    saveActionInBackground: async () => { throw new Error('Device storage unavailable'); },
    setDuration: () => { cleared = true; }, setNotes: () => { cleared = true; },
    Alert: { alert: (...args) => alerts.push(args) },
  });
  await addTime();
  assert.equal(cleared, false);
  assert.deepEqual(busy, ['time', '']);
  assert.equal(alerts[0][0], 'Time could not be saved');
  assert.equal(alerts[0][1], 'Device storage unavailable');
  assert.equal(savingTime.current, false);
});

test('manual time returns to job only after durable queueing, even on a double tap', async () => {
  const writes = [], destinations = [], messages = [];
  let saved;
  const addTime = action('addTime', {
    job: { id: 'job', revision: 4 }, duration: '30', notes: '  Extra work  ', savingTime: { current: false },
    setBusy() {}, setSavedMessage: value => messages.push(value), localWorkDate: () => '2026-09-10',
    saveActionInBackground: async item => { writes.push(item); await new Promise(resolve => { saved = resolve; }); },
    setActiveFormId: value => destinations.push(value), setDuration() {}, setNotes() {},
    Alert: { alert: (...args) => assert.fail(args.join(' ')) },
  });
  const first = addTime(); await addTime();
  assert.deepEqual(destinations, []);
  assert.deepEqual(writes, [{ type: 'add_time_entry', workOrderId: 'job', baseRevision: 4, durationMinutes: 30, workDate: '2026-09-10', notes: 'Extra work' }]);
  saved(); await first;
  assert.deepEqual(destinations, [null]);
  assert.match(messages.at(-1), /30 minutes saved on this device/);
});

test('an incomplete required form rejects the save instead of advancing its caller', async () => {
  let wrote = false;
  const save = action('saveForm', { job: { id: 'job' }, normalizeTradeFormAnswers, tradeFormCompletion, saveAction: async () => { wrote = true; } });
  await assert.rejects(save({ template: { fields: [{ key: 'name', label: 'Name', required: true, type: 'text' }] } }, { name: ' ' }, true), /Finish the required fields: Name/);
  assert.equal(wrote, false);
});


function renderJobCard(title, overrides = {}) {
  const ast = ts.createSourceFile('job.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let card;
  function find(node) {
    if (ts.isJsxElement(node) && node.openingElement.getText(ast) === '<View style={styles.card}>'
      && node.children.some(child => ts.isJsxElement(child) && child.getText(ast).includes('>' + title + '</Text>'))) card = node;
    ts.forEachChild(node, find);
  }
  find(ast); assert.ok(card, title);
  const destinations = [];
  const jsx = (type, props, ...children) => ({ type, props: { ...props, children } });
  const dependencies = { React: { createElement: jsx, Fragment: 'Fragment' }, View: 'View', Text: 'Text', TextInput: 'TextInput', FieldButton: 'FieldButton', Pressable: 'Pressable',
    FieldSwmsFiles: 'FieldSwmsFiles', FieldVeuElectricalAssessmentPicker: 'FieldVeuElectricalAssessmentPicker', setElectricalAssessmentId() {},
    JobToolsButton: 'JobToolsButton', FieldSafetyCheckPicker: 'FieldSafetyCheckPicker', setSafetyCheckId() {},
    syncNow: async () => {}, load: async () => {}, styles: {}, job: { id: 'job', media: [] }, busy: '', syntheticManual: false, complianceCases: [], creditexManual: false,
    sync: { online: true }, duration: '', notes: '', setDuration() {}, setNotes() {}, chooseDocument() {},
    finishBlockers: [], formlessJob: false, completionState: { finish: null }, completionPending: false, completionProblem: false,
    completionLabel: 'Complete job', jobCompletionMessage, completeJob() {}, WorkTimeStatus: 'WorkTimeStatus',
    setActiveFormId: value => destinations.push(value), ...overrides };
  const code = ts.transpileModule('const tree = (' + card.getText(ast) + ');', { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText;
  const tree = Function(...Object.keys(dependencies), code + ';return tree;')(...Object.values(dependencies));
  const flatten = value => Array.isArray(value) ? value.flatMap(flatten) : value && typeof value === 'object' ? [value, ...flatten(value.props?.children)] : [];
  const label = value => Array.isArray(value) ? value.map(label).join('') : value && typeof value === 'object' ? label(value.props?.children) : typeof value === 'string' ? value : '';
  return { destinations, jobTools: flatten(tree).find(node => node.type === 'JobToolsButton'), text: label(tree), button: name => flatten(tree).find(node => node.type === 'FieldButton' && label(node) === name) };
}

const jobCompletionMessage = action('jobCompletionMessage', {});
const jobFinishLocalBlockers = action('jobFinishLocalBlockers', {});
const jobHasNoRequiredForms = action('jobHasNoRequiredForms', {
  complianceCasesForJob: job => job.complianceCases || (job.compliance ? [job.compliance] : []),
});
const emptyAssessment = { workOrderId: 'job', state: 'empty' };
function formlessFixture(overrides = {}) {
  return { id: 'job', stage: 'scheduled', revision: 4, tasks: [], forms: [], media: [], openIssues: 0,
    appointmentId: 'visit-1', appointmentStatus: 'scheduled', appointmentRevision: 2, ...overrides };
}

test('explicit finish requires verified same-job absence of every form source', () => {
  const job = formlessFixture();
  assert.equal(jobHasNoRequiredForms(job, emptyAssessment, emptyAssessment), true);
  for (const assessment of [null, { ...emptyAssessment, workOrderId: 'other-job' },
    ...['loading', 'unavailable', 'attached'].map(state => ({ ...emptyAssessment, state }))]) {
    assert.equal(jobHasNoRequiredForms(job, assessment, emptyAssessment), false);
    assert.equal(jobHasNoRequiredForms(job, emptyAssessment, assessment), false);
  }
  for (const requirement of [{ forms: [{ status: 'complete' }] }, { rentalInspection: { status: 'issued' } },
    { complianceIntents: [{ status: 'completed' }] }, { activityWorkPacks: [{}] },
    { complianceCases: [{}] }, { compliance: {} }, { fieldLane: 'creditex_manual' }]) {
    assert.equal(jobHasNoRequiredForms({ ...job, ...requirement }, emptyAssessment, emptyAssessment), false);
  }
});

function completionHarness({ job = formlessFixture(), currentJob = job, currentQueue = { finish: null },
  updatedJob = { ...currentJob, stage: 'completed' }, updatedQueue = { finish: null }, saveError } = {}) {
  let jobReads = 0, queueReads = 0;
  const writes = [], alerts = [], messages = [], busy = [], projections = [];
  const finishingJob = { current: false };
  const complete = action('completeJob', {
    job, busy: '', finishingJob, setBusy: value => busy.push(value), setSavedMessage: value => messages.push(value),
    findJob: async () => ++jobReads === 1 ? currentJob : updatedJob,
    getJobCompletionQueueState: async () => ++queueReads === 1 ? currentQueue : updatedQueue,
    setCompletionQueue: value => projections.push(value), setJob() {},
    jobForms: { project: value => value }, jobHasNoRequiredForms, electricalAssessmentState: emptyAssessment, safetyCheckState: emptyAssessment, jobFinishLocalBlockers, jobCompletionMessage,
    saveAction: async value => { writes.push(value); if (saveError) throw saveError; },
    Alert: { alert: (...args) => alerts.push(args) },
  });
  return { complete, writes, alerts, messages, busy, projections, finishingJob };
}

test('a form-less scheduled visit completes directly with current job and visit revisions', async () => {
  const run = completionHarness({ currentJob: formlessFixture({ revision: 7, appointmentRevision: 6 }) });
  await run.complete();
  assert.deepEqual(run.writes, [{ type: 'advance_field_job', transition: 'finish', workOrderId: 'job',
    baseRevision: 7, appointmentId: 'visit-1', baseAppointmentRevision: 6 }]);
  assert.equal(run.messages.at(-1), 'Job completed and synced to TLink.');
  assert.equal(run.alerts.length, 0);
  assert.deepEqual(run.busy, ['finish', '']);
  assert.equal(run.finishingJob.current, false);
});

test('a form-less unscheduled job finishes without inventing or altering an ended visit', async () => {
  for (const visit of [{ appointmentId: '', appointmentStatus: '' },
    ...['completed', 'cancelled', 'no_show'].map(appointmentStatus => ({ appointmentId: 'ended-visit', appointmentStatus }))]) {
    const run = completionHarness({ currentJob: formlessFixture({ stage: 'ready', ...visit }) });
    await run.complete();
    assert.deepEqual(run.writes, [{ type: 'advance_field_job', transition: 'finish', workOrderId: 'job', baseRevision: 4 }]);
  }
});

test('completion rejects new forms, tasks, issues, missing assignment and invalid current visit revision', async () => {
  for (const currentJob of [null, formlessFixture({ forms: [{ status: 'draft' }] }),
    formlessFixture({ tasks: [{ status: 'pending' }] }), formlessFixture({ openIssues: 1 }),
    formlessFixture({ appointmentRevision: undefined }), formlessFixture({ id: 'other-job' })]) {
    const run = completionHarness({ currentJob });
    await run.complete();
    assert.equal(run.writes.length, 0);
    assert.equal(run.alerts[0][0], 'Job completion needs attention');
    assert.equal(run.finishingJob.current, false);
    assert.equal(run.messages.includes('Job completed and synced to TLink.'), false);
  }
});

test('pending and rejected completion never claim optimistic local completed stage as server success', async () => {
  for (const status of ['queued', 'retry', 'rejected', 'conflict']) {
    const queue = { finish: { status, errorCode: 'JOB_COMPLETION_BLOCKED', errorMessage: 'A required form was added.' } };
    const run = completionHarness({ updatedQueue: queue });
    await run.complete();
    assert.equal(run.writes.length, 1);
    assert.equal(run.messages.includes('Job completed and synced to TLink.'), false);
    assert.match(run.messages.at(-1), ['queued', 'retry'].includes(status) ? /Waiting for TLink/ : /not accepted.*required form/);
    assert.equal(run.projections.at(-1).state, queue);
  }
  const pending = completionHarness({ currentJob: formlessFixture({ stage: 'completed' }),
    currentQueue: { finish: { status: 'queued', errorCode: '', errorMessage: '' } } });
  await pending.complete();
  assert.equal(pending.writes.length, 0);
  assert.match(pending.messages.at(-1), /Waiting for TLink/);
});

test('failed persistence reports the actual error and leaves completion retryable', async () => {
  const run = completionHarness({ saveError: new Error('Device storage unavailable') });
  await run.complete();
  assert.equal(run.alerts[0][1], 'Device storage unavailable');
  assert.equal(run.messages.includes('Job completed and synced to TLink.'), false);
  assert.equal(run.finishingJob.current, false);
});

test('completion double taps share one durable action', async () => {
  let release, reads = 0;
  const writes = [], finishingJob = { current: false };
  const job = formlessFixture();
  const complete = action('completeJob', {
    job, busy: '', finishingJob, setBusy() {}, setSavedMessage() {}, setCompletionQueue() {}, setJob() {},
    findJob: async () => { if (++reads === 1) await new Promise(resolve => { release = resolve; }); return job; },
    getJobCompletionQueueState: async () => ({ finish: null }),
    jobForms: { project: value => value }, jobHasNoRequiredForms, electricalAssessmentState: emptyAssessment, safetyCheckState: emptyAssessment, jobFinishLocalBlockers, jobCompletionMessage,
    saveAction: async value => writes.push(value), Alert: { alert: (...args) => assert.fail(args.join(': ')) },
  });
  const first = complete();
  await complete();
  assert.equal(reads, 1);
  release(); await first;
  assert.equal(writes.length, 1);
  assert.equal(finishingJob.current, false);
});

test('form jobs retain automatic workflow while form-less completion has explicit pending and terminal states', () => {
  const job = formlessFixture();
  assert.equal(renderJobCard('Work progress', { job }).button('Complete job'), undefined);
  const ready = renderJobCard('Work progress', { job, formlessJob: true });
  assert.equal(ready.button('Complete job').props.disabled, false);
  assert.equal(renderJobCard('Work progress', { job, formlessJob: true, finishBlockers: ['assigned tasks'] }).button('Complete job').props.disabled, true);
  const pending = renderJobCard('Work progress', { job: { ...job, stage: 'completed' }, formlessJob: true,
    completionPending: true, completionState: { finish: { status: 'queued' } } });
  assert.equal(pending.button('Complete job'), undefined);
  assert.match(pending.text, /Waiting for TLink/);
  assert.doesNotMatch(pending.text, /Job completed and synced|All required work is complete/);
  assert.equal(renderJobCard('Work progress', { job: { ...job, stage: 'cancelled' }, formlessJob: true }).button('Complete job'), undefined);
  assert.equal(renderJobCard('Work progress', { job: { ...job, collaborativeJob: true, appointmentStatus: 'completed' }, formlessJob: true }).button('Complete job'), undefined);
  const shared = renderJobCard('Work progress', { job: { ...job, collaborativeJob: true }, formlessJob: true, completionLabel: 'Complete visit' });
  assert.ok(shared.button('Complete visit'));
});

test('Upload file is available from job actions before and after completion and uses the existing uploader', () => {
  for (const stage of ['scheduled', 'completed']) {
    let picked = 0;
    const actions = renderJobCard('Job actions', { job: formlessFixture({ stage }), chooseDocument: () => { picked++; } });
    actions.button('Upload file').props.onPress();
    assert.equal(picked, 1);
    actions.button('Files').props.onPress();
    assert.deepEqual(actions.destinations, ['files']);
  }
  assert.equal(renderJobCard('Job actions', { syntheticManual: true }).button('Upload file'), undefined);
});

test('general PDFs queue into canonical job uploads before or after completion and synced names appear in Files', async () => {
  for (const stage of ['scheduled', 'completed']) {
    const job = formlessFixture({ stage, media: [{ id: 'media-1', fileName: 'Energy assessment.pdf', caption: 'Final assessment' }] });
    const writes = [], messages = [];
    const envelope = { identifiers: { jobId: job.id }, source: 'document_picker' };
    const choose = action('chooseDocument', {
      job, pickingDocument: { current: false }, evidenceIdentifiers: () => ({ jobId: job.id }),
      evidenceBusyKey: () => 'document:general', setBusy() {}, setSavedMessage: value => messages.push(value),
      ALLOWED_EVIDENCE_TYPES: new Set(['application/pdf']), DEFAULT_DOCUMENT_TYPES: ['application/pdf'], MAX_EVIDENCE_BYTES: 50 * 1024 * 1024,
      DocumentPicker: { getDocumentAsync: async () => ({ canceled: false, assets: [{ uri: 'file:///assessment.pdf', name: 'Energy assessment.pdf', mimeType: 'application/pdf' }] }) },
      File: class { exists = true; size = 1500; type = 'application/pdf'; },
      captureSessionId: () => 'capture-1', buildEvidenceEnvelope: async () => envelope, evidenceCaption: () => '',
      saveUpload: async value => writes.push(value), Alert: { alert: (...args) => assert.fail(args.join(': ')) },
    });
    await choose();
    assert.deepEqual(writes, [{ workOrderId: 'job', uri: 'file:///assessment.pdf', fileName: 'Energy assessment.pdf',
      contentType: 'application/pdf', sizeBytes: 1500, category: 'document', caption: '', evidenceEnvelope: envelope }]);
    assert.match(messages.at(-1), /saved on this device.*Sync/);
    assert.match(renderJobCard('Photos and documents', { job }).text, /Energy assessment.pdf.*Final assessment/);
  }
});

test('business job tools receive the active job and stay hidden on manual Creditex jobs', () => {
  const job = formlessFixture({ stage: 'completed' });
  assert.equal(renderJobCard('Job actions', { job }).jobTools.props.job, job);
  assert.equal(renderJobCard('Job actions', { job, creditexManual: true }).jobTools, undefined);
});

test('job actions open Files and manual time independently, without exposing time on manual Creditex jobs', () => {
  const overview = renderJobCard('Job actions');
  assert.equal(overview.button('Record time'), undefined);
  overview.button('Files').props.onPress(); assert.deepEqual(overview.destinations, ['files']);
  overview.button('Add time').props.onPress(); assert.deepEqual(overview.destinations, ['files', 'time']);
  assert.equal(renderJobCard('Job actions', { creditexManual: true }).button('Add time'), undefined);
  const files = renderJobCard('Photos and documents');
  assert.equal(files.button('Add manual time'), undefined);
  files.button('Back to job').props.onPress(); assert.deepEqual(files.destinations, [null]);
  assert.equal(renderJobCard('Photos and documents', { creditexManual: true }).button('Add manual time'), undefined);
  const time = renderJobCard('Add manual time');
  time.button('Back to job').props.onPress(); assert.deepEqual(time.destinations, [null]);
});

test('governed jobs do not present a general upload as a required photo or file', () => {
  const overview = renderJobCard('Job actions', { complianceCases: [{ caseId: 'case-1' }] });
  assert.equal(overview.button('Upload file'), undefined);
  assert.equal(overview.button('Take photo'), undefined);
  overview.button('Files').props.onPress();
  assert.deepEqual(overview.destinations, ['files']);
});

test('a resumed form persists only its template position, checking business and template version', async () => {
  const saved = new Map();
  const form = { id: 'form', status: 'draft', templateKey: 'template', templateVersion: 2,
    template: { fields: [{ key: 'first' }, { key: 'second' }] }, answers: { first: 'Private answer' } };
  const session = { key: 'team', epoch: 4 };
  function mount(owner, currentForm = form, revising = false) {
    const state = [], effects = [];
    let cursor = 0;
    const hook = action('useJobQuestion', {
      useApp: () => ({ user: { localOwnerKey: owner } }), getLocalDataOwner: async () => session,
      useRef: value => state[cursor++] ??= { current: value },
      useState(initial) {
        const idx = cursor++;
        if (!(idx in state)) state[idx] = initial;
        return [state[idx], value => { state[idx] = value; }];
      },
      useEffect: fn => effects.push(fn), draftQuestionIndex,
      getSetting: async (key, bound) => { assert.equal(bound, session); return saved.get(key) || ''; },
      setSetting: async (key, value, bound) => { assert.equal(bound, session); saved.set(key, value); },
    });
    const render = () => { cursor = 0; return hook(currentForm, 'job', revising, currentForm.template.fields); };
    render(); effects[0]();
    return async () => { await new Promise(resolve => setImmediate(resolve)); return render(); };
  }
  (await mount('team')()).select(0);
  assert.deepEqual([...saved.values()], ['0']);
  assert.doesNotMatch([...saved.keys()].join(), /Private answer/);
  assert.equal((await mount('team')()).index, 0);
  assert.equal((await mount('team', { ...form, templateVersion: 3 })()).index, 1);
  const swapped = await mount('another-team')();
  assert.match(swapped.warning, /Could not restore/);
  swapped.select(1);
  (await mount('team', form, true)()).select(1);
  assert.deepEqual([...saved.values()], ['0']);
});

test('jumping to the end returns to the first visible required answer even if labels repeat', () => {
  const positions = [], alerts = [];
  const fields = [
    { key: 'one', type: 'text', label: 'Condition', required: true },
    { key: 'two', type: 'text', label: 'Condition', required: true },
  ];
  const check = action('showMissingAnswer', {
    normalizeTradeFormAnswers, form: { template: { fields } }, fields, answers: { one: 'Good', two: ' ' },
    setQuestionIndex: value => positions.push(value), setOverview: value => assert.equal(value, false),
    Alert: { alert: (...args) => alerts.push(args) },
  });
  assert.equal(check(), true);
  assert.deepEqual(positions, [1]);
  assert.match(alerts[0][1], /Condition/);
});
