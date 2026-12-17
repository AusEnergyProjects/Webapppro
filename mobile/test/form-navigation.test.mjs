import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import { normalizeTradeFormAnswers, tradeFormCompletion, visibleTradeFormFields } from '../../src/lib/trade-form-library.mjs';

const rental = readFileSync(new URL('../src/components/rental-inspection-workflow.tsx', import.meta.url), 'utf8');
const job = readFileSync(new URL('../src/app/job/[id].tsx', import.meta.url), 'utf8');
const activity = readFileSync(new URL('../src/components/ActivityFieldFormWizard.tsx', import.meta.url), 'utf8');
const workPack = readFileSync(new URL('../src/components/ActivityWorkPackWizard.tsx', import.meta.url), 'utf8');
const library = readFileSync(new URL('../src/components/field-form-library.tsx', import.meta.url), 'utf8');

function methods(source, componentName, names, environment) {
  const file = ts.createSourceFile('form.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const component = file.statements.find((statement) => ts.isFunctionDeclaration(statement) && statement.name?.text === componentName);
  assert.ok(component, componentName);
  const declarations = component.body.statements.filter((statement) => ts.isFunctionDeclaration(statement) && names.includes(statement.name?.text));
  assert.equal(declarations.length, names.length);
  const code = ts.transpileModule(declarations.map((statement) => statement.getText(file)).join('\n'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  return new Function('environment', `with (environment) { ${code}; return { ${names.join(', ')} }; }`)(environment);
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

const branchingForm = () => ({ id: 'form', revision: 4, template: { fields: [
  { key: 'hazard', label: 'Hazard present', type: 'select', required: true, options: ['Yes', 'No'] },
  { key: 'control', label: 'Hazard control', type: 'text', required: true, condition: { fieldKey: 'hazard', equals: 'Yes' } },
  { key: 'notes', label: 'Notes', type: 'text', required: false },
] } });

test('native branch changes discard hidden answers while text entry preserves spaces between words', () => {
  let answers = { hazard: 'Yes', control: 'Isolate supply', notes: 'Site' };
  let activity = 0;
  const environment = { form: branchingForm(), visibleTradeFormFields,
    timing: { activity() { activity++; } }, setAnswers(update) { answers = update(answers); } };
  const subject = methods(job, 'JobFieldForm', ['change'], environment);
  subject.change('notes', 'Site '); assert.equal(answers.notes, 'Site ');
  subject.change('notes', 'Site checked'); assert.equal(answers.notes, 'Site checked');
  subject.change('hazard', 'No'); assert.deepEqual(answers, { hazard: 'No', notes: 'Site checked' });
  subject.change('hazard', 'Yes'); assert.equal(answers.control, undefined);
  assert.deepEqual(tradeFormCompletion(environment.form.template, answers).missing, ['Hazard control']);
  assert.equal(activity, 4);
});

test('native saves queue only visible normalized answers and reject incomplete revealed branches', async () => {
  const calls = [];
  const environment = { job: { id: 'job' }, normalizeTradeFormAnswers, tradeFormCompletion,
    setBusy() {}, load: async () => {}, saveAction: async (action) => calls.push(action),
    saveActionInBackground: async (action) => calls.push(action) };
  const subject = methods(job, 'JobScreen', ['saveForm'], environment);
  const form = branchingForm();
  await subject.saveForm(form, { hazard: 'No', control: 'hidden', notes: ' Saved notes ', injected: 'no' }, true);
  assert.deepEqual(calls[0].answers, { hazard: 'No', notes: 'Saved notes' });
  assert.equal(calls[0].complete, true); assert.equal(calls[0].baseRevision, 4);
  await assert.rejects(subject.saveForm(form, { hazard: 'Yes', notes: '' }, true), /Hazard control/);
  assert.equal(calls.length, 1);
  await subject.saveForm(form, { hazard: 'Yes', control: '', notes: '' }, false);
  assert.equal(calls[1].complete, false); assert.equal(calls[1].answers.control, '');
});

test('editing native form labels preserves workflow metadata in the versioned save request', async () => {
  const fields = branchingForm().template.fields.map((field) => ({ ...field, section: 'Site checks', phase: 'before' }));
  const environment = { online: true, busy: false, loading: false, library: { canManage: true }, serviceCategory: 'other', workOrderId: 'job',
    setEditing(value) { environment.editing = value; }, setName(value) { environment.name = value; },
    setGuidance(value) { environment.guidance = value; }, setQuestions(value) { environment.questions = typeof value === 'function' ? value(environment.questions) : value; },
    setDirty() {}, setError() {}, setBusy() {}, setLibrary() {}, setJobForms() {} };
  let payload;
  environment.apiRequest = async (_path, options) => { if (options?.method === 'POST') payload = JSON.parse(options.body); return { canManage: true, templates: [], forms: [] }; };
  const subject = methods(library, 'FieldFormLibrary', ['edit', 'change', 'save'], environment);
  subject.edit({ id: 'template', version: 3, updatedAt: 'last-saved', name: 'Inspection', guidance: 'Follow checks', fields });
  subject.change(1, { label: 'Document the controls' });
  await subject.save();
  assert.deepEqual(payload.fields[1], { ...fields[1], label: 'Document the controls' });
  assert.deepEqual(payload.fields[0], fields[0]); assert.equal(payload.expectedVersion, 3);
  assert.equal(payload.expectedUpdatedAt, 'last-saved');
});

test('rental system back and fixed header use the same sections-first handler for saved and dirty forms', () => {
  assert.match(rental, /usePreventRemove\(true, \(\) => backToSectionsOrJob\(\)\)/);
  assert.match(rental, /accessibilityLabel=\{page === 'categories' \? 'Back to job' : 'Back to assessment sections'\}/);
  assert.match(rental, /onPress=\{backToSectionsOrJob\}/);
  assert.doesNotMatch(rental, /navigation\.dispatch|usePreventRemove\(Boolean\(busy\) \|\| hasDraft/);
});

test('every rental question, metadata, review and recovery page returns to sections without upload or discard', async () => {
  for (const page of ['answer', 'details', 'finding', 'safety', 'metadata', 'review', 'earlier']) {
    const draft = { answer: 'working', photos: Array.from({ length: 50 }, (_, id) => ({ uri: `local-photo-${id}` })) };
    const environment = {
      page, busyRef: { current: false }, draft, firstSetupModuleId: 'module',
      setFirstSetupModuleId(value) { environment.firstSetupModuleId = value; },
      leave() { assert.fail('Question back must not leave the form'); },
    };
    environment.setPage = (next) => { environment.page = next; };
    const subject = methods(rental, 'RentalInspectionWorkflow', ['backToSectionsOrJob'], environment);
    subject.backToSectionsOrJob();
    assert.equal(environment.page, 'categories');
    assert.equal(environment.firstSetupModuleId, '');
    assert.equal(environment.draft, draft);
    assert.equal(draft.photos.length, 50);
    await settle();
  }
});

test('second rental back waits only for durable draft storage before returning to the job', async () => {
  const calls = [];
  let stored;
  const storage = new Promise((resolve) => { stored = resolve; });
  const environment = {
    page: 'categories', busyRef: { current: false },
    perform: async (_label, action) => action(),
    persist: () => { calls.push('save draft'); return storage; },
    onReturnToJob: () => calls.push('job'),
  };
  const subject = methods(rental, 'RentalInspectionWorkflow', ['leave', 'backToSectionsOrJob'], environment);
  subject.backToSectionsOrJob();
  assert.deepEqual(calls, ['save draft']);
  stored(); await settle();
  assert.deepEqual(calls, ['save draft', 'job']);
});

test('rental local-storage failure leaves the form and its photos available for recovery', async () => {
  const errors = [];
  const environment = {
    busyRef: { current: false }, mounted: { current: true }, setBusy() {}, setError: (error) => errors.push(error),
    persist: async () => { throw new Error('Local storage full'); },
    onReturnToJob: () => assert.fail('Must not unmount a draft that failed to save'),
  };
  const subject = methods(rental, 'RentalInspectionWorkflow', ['perform', 'leave'], environment);
  await subject.leave();
  assert.ok(errors.includes('Local storage full'));
});

test('supporting forms return to their question list before saving and returning to the job', async () => {
  const calls = [];
  const answers = { heating: 'working' };
  const environment = {
    overview: false, busy: false, revising: false, leaving: { current: false }, dirty: true, answers, form: { id: 'form-1' },
    setOverview: (value) => { environment.overview = value; },
    onSave: async (form, values, complete) => { calls.push('save'); assert.equal(values, answers); assert.equal(complete, false); },
    onReturnToJob: () => calls.push('job'),
    Alert: { alert: () => assert.fail('No error expected') },
  };
  const subject = methods(job, 'JobFieldForm', ['leave', 'backToSectionsOrJob'], environment);
  subject.backToSectionsOrJob();
  assert.equal(environment.overview, true);
  assert.deepEqual(calls, []);
  subject.backToSectionsOrJob(); await settle();
  assert.deepEqual(calls, ['save', 'job']);
  assert.match(job, /usePreventRemove\(true, \(\) => backToSectionsOrJob\(\)\)/);
});

test('a failed supporting-form save retains the question list and answers', async () => {
  const errors = [];
  const environment = {
    busy: false, revising: false, leaving: { current: false }, dirty: true, answers: { condition: 'working' }, form: { id: 'form-1' },
    onSave: async () => { throw new Error('Storage unavailable'); },
    onReturnToJob: () => assert.fail('Must not leave after a failed local save'),
    Alert: { alert: (_title, error) => errors.push(error) },
  };
  const subject = methods(job, 'JobFieldForm', ['leave'], environment);
  await subject.leave();
  assert.deepEqual(errors, ['Storage unavailable']);
  assert.equal(environment.leaving.current, false);
});

test('work-pack native back opens its sections and preserves pending local patches before leaving', async () => {
  const calls = [];
  const environment = {
    overview: false, busy: '', leaving: { current: false }, saveTimer: { current: null },
    setOverview: (value) => { environment.overview = value; }, setOpen: (value) => calls.push(['open', value]),
    run: async (action) => action(), flushDirty: async () => calls.push('save patches'), onReturnToJob: () => calls.push('job'),
  };
  const subject = methods(workPack, 'ActivityWorkPackWizard', ['leave', 'backToSectionsOrJob'], environment);
  subject.backToSectionsOrJob();
  assert.deepEqual(calls, [['open', true]]);
  subject.backToSectionsOrJob(); await settle();
  assert.deepEqual(calls, [['open', true], 'save patches', 'job']);
  assert.match(workPack, /usePreventRemove\(true, \(\) => backToSectionsOrJob\(\)\)/);
});

test('activity form returns to the job after local storage without waiting for a stalled upload or refresh', async () => {
  const calls = [];
  const environment = {
    writes: { current: Promise.resolve() }, syncs: { current: new Promise(() => {}) },
    onReturnToJob: () => calls.push('job'), onChanged: () => { calls.push('refresh'); return new Promise(() => {}); },
  };
  const subject = methods(activity, 'ActivityFieldFormWizard', ['leave'], environment);
  await subject.leave();
  assert.deepEqual(calls, ['job', 'refresh']);
});

test('opening a correction resets a drawn signature even when the page and signer are unchanged', async () => {
  const oldRecord = { id: 'signed-original', form: {} };
  const target = { key: 'signature', kind: 'signature', declaration: { role: 'customer' } };
  const calls = [];
  const environment = {
    cacheRef: { current: { record: oldRecord, stepKey: 'signature' } },
    writes: { current: Promise.resolve() }, cacheKey: 'activity-form:job:intent',
    activityWizardPages: () => [], streamlinedActivityPages: (pages) => pages,
    activityWizardPageForStepKey: () => target,
    activitySignerDefault: () => 'Customer', signatureDraft: (role,name) => ({ role,name,strokes:[] }),
    setAcknowledged: (value) => calls.push(['acknowledged',value]),
    setSignature: (value) => calls.push(['signature',value]),
    setCache: () => {}, setSetting: async (_key,value) => calls.push(['saved',JSON.parse(value)]),
  };
  const subject = methods(activity, 'ActivityFieldFormWizard', ['remember'], environment);
  await subject.remember({record:{id:'unsigned-correction',form:{}},answers:{},stepKey:'signature',pending:[],pendingSignatures:[]});
  assert.deepEqual(calls[0],['acknowledged',false]);
  assert.deepEqual(calls[1],['signature',{role:'customer',name:'Customer',strokes:[]}]);
  assert.equal(calls[2][1].record.id,'unsigned-correction');
  assert.match(activity,/if \(saved && saved\.record\.id !== fresh\.id\) saved = null;/);
});
