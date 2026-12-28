import assert from 'node:assert/strict';
import test from 'node:test';
import { draftQuestionIndex, nextJobStep } from '../src/lib/job-guidance.ts';
import { visibleTradeFormFields } from '../../src/lib/trade-form-library.mjs';

const active = { id: 'job', fieldLane: 'trade_team', stage: 'scheduled', forms: [] };
const activity = { unfinished: [], needsReview: [] };
const photo = {
  id: 'plate', code: 'PL', title: 'Serial plate', status: 'pending',
  captureTiming: 'after_install', minimumCount: 1, maximumCount: 1, submittedCount: 0,
  gpsRequired: true, compatibility: { captureSupported: true, blockers: [] }, captureModes: ['camera'],
};
const evidence = { caseId: 'case', activityCode: 'HP', activityVersionId: 'v1', evidencePolicyVersionId: 'policy', requirements: [photo] };
const queued = { caseId: 'case', policyId: 'policy', requirementId: 'plate', status: 'queued' };
const choose = (job = active, cases = [evidence], uploads = [], formState = activity, index) =>
  nextJobStep(job, cases, uploads, formState, index);

test('capture shortcuts bind the exact case and requirement and show capture conditions', () => {
  const other = { ...evidence, caseId: 'other' };
  const action = choose(active, [evidence, other], [queued]);
  assert.equal(action.target.kind, 'camera');
  assert.equal(action.target.selection.complianceCase, other);
  assert.equal(action.target.selection.requirement, photo);
  assert.match(action.detail, /HP.*Serial plate.*after install.*GPS required/);
  const document = { ...photo, captureModes: ['document'] };
  assert.equal(choose(active, [{ ...evidence, requirements: [document] }]).target.kind, 'document');
});

test('the same saved evidence stops repeat requests while wrong policy or unrelated files do not', () => {
  assert.equal(choose(active, [evidence], [queued]), undefined);
  assert.equal(choose(active, [evidence], [{ ...queued, policyId: 'old' }]).target.kind, 'camera');
  assert.equal(choose(active, [evidence], [{ ...queued, requirementId: 'other' }]).target.kind, 'camera');
  assert.equal(choose(active, [evidence], [{ ...queued, status: 'rejected' }]).target.kind, 'sync');
  const requireTwo = { ...evidence, requirements: [{ ...photo, minimumCount: 2, maximumCount: 2 }] };
  assert.equal(choose(active, [requireTwo], [queued]).target.kind, 'camera');
  assert.equal(choose(active, [requireTwo], [queued, queued]), undefined);
});

test('no capture suggestions for unsupported, conditional, complete or unavailable requirements', () => {
  const blocked = [{ status: 'in_review' }, { status: 'complete' }, { submittedCount: 1 }, { minimumCount: 0 },
    { captureModes: [] }, { compatibility: undefined }, { compatibility: { captureSupported: false } },
    ...['requiresConditionEvaluation', 'requiresSignatureCapture', 'requiresDynamicFieldSchema', 'blockers']
      .map(key => ({ compatibility: { captureSupported: true, [key]: key === 'blockers' ? ['Not supported'] : true } }))];
  for (const change of blocked) assert.equal(choose(active, [{ ...evidence, requirements: [{ ...photo, ...change }] }]), undefined);
  assert.equal(choose(active, [{ ...evidence, evidencePolicyVersionId: '' }]), undefined);
});

test('closed records and special lanes never offer new work', () => {
  for (const change of [{ stage: 'completed' }, { stage: 'cancelled' }, { lifecycleStatus: 'audited' },
    { collaborativeJob: true, appointmentStatus: 'completed' }, { fieldLane: 'creditex_manual' }, { recordMode: 'synthetic_test' }]) {
    assert.equal(choose({ ...active, ...change }), undefined);
  }
});

test('the correct active form takes priority, skipping removed, previous, unassigned and completed work', () => {
  const draft = { id: 'form', name: 'Checklist', status: 'draft', missing: ['Switch rating'] };
  const job = { ...active, forms: [{ status: 'complete' }, draft] };
  const index = { workOrderId: 'job', forms: [
    { key: 'safety:previous', status: 'Previous report' }, { key: 'safety:removed', status: 'Draft', removed: true },
    { key: 'safety:complete', status: 'Complete' }, { key: 'safety:current', status: 'Draft', title: 'Gas check' },
  ] };
  const original = choose(job, [], [], activity, { ...index, workOrderId: 'other' });
  assert.equal(original.target.id, 'form'); assert.match(original.detail, /Switch rating/);
  assert.deepEqual(choose(job, [], [], activity, index).target, { kind: 'safety', id: 'current' });
  assert.deepEqual(choose(job, [], [], activity, { ...index, forms: [{ key: 'piesa:check', status: 'Draft' }] }).target, { kind: 'electrical', id: 'check' });
  const withIntent = { ...job, complianceIntents: [{ id: 'intent', activityCode: 'HP' }] };
  assert.equal(choose(withIntent, [], [], { ...activity, unfinished: ['intent'] }).target.id, 'intent');
  assert.equal(choose(withIntent, [], [], { ...activity, needsReview: ['intent'] }, index).target.id, 'intent');
  assert.equal(choose(withIntent, [], [], { ...activity, needsReview: ['another'] }).target.id, 'form');
  const rental = { status: 'draft', permissions: { canEdit: true }, progress: { completeModules: 1, moduleTotal: 3 } };
  assert.equal(choose({ ...job, rentalInspection: rental }, []).target.id, 'rental');
  assert.equal(choose({ ...job, rentalInspection: { ...rental, permissions: { canEdit: false } } }, []).target.id, 'form');
});

test('saved form position follows visible fields with fallback for a hidden, stale or invalid question', () => {
  const template = { fields: [
    { key: 'choice', type: 'select', required: true },
    { key: 'detail', type: 'text', required: true, condition: { fieldKey: 'choice', equals: 'Yes' } },
    { key: 'verified', type: 'checkbox', required: true },
    { key: 'notes', type: 'text' },
  ] };
  const form = { template, status: 'draft', answers: { choice: 'No', verified: false } };
  const fields = visibleTradeFormFields(template, form.answers);
  assert.equal(draftQuestionIndex(form, fields, '3'), 2);
  for (const hint of ['', '1', '99', 'bad input']) assert.equal(draftQuestionIndex(form, fields, hint), 1);
  assert.equal(draftQuestionIndex({ ...form, status: 'complete' }, fields, '3'), 0);
  assert.equal(draftQuestionIndex({ ...form, answers: {} }, fields, ''), 0);
});
