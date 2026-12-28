import type { JobFormIndex } from '../../../src/lib/trade-job-form-summary';
import type { GovernedEvidenceSelection } from './compliance';
import type { JobUploadStatus } from './database';
import type { FieldForm, FieldJob, FieldJobCompliance } from './types';

type FormTarget = { kind: 'form' | 'safety' | 'electrical'; id: string };
type CaptureTarget = { kind: 'camera' | 'document'; selection: GovernedEvidenceSelection };
export type JobNextStep = {
  label: string;
  detail: string;
  target: FormTarget | CaptureTarget | { kind: 'sync' };
};

export function nextJobStep(
  job: FieldJob,
  cases: readonly FieldJobCompliance[],
  uploads: readonly JobUploadStatus[],
  activity: { unfinished: string[]; needsReview: string[] },
  onlineIndex?: JobFormIndex,
): JobNextStep | undefined {
  if (job.fieldLane === 'creditex_manual' || job.recordMode === 'synthetic_test') return;
  if (uploads.some(upload => upload.status === 'rejected')) {
    return { label: 'Review upload', detail: 'A file was not accepted. Check the reason before taking another photo.', target: { kind: 'sync' } };
  }
  if (['completed', 'cancelled', 'no_show', 'imported'].includes(job.stage)
    || ['completed', 'cancelled', 'audited', 'no_show'].includes(job.lifecycleStatus || '')
    || (job.collaborativeJob && ['completed', 'cancelled', 'no_show'].includes(job.appointmentStatus))) return;

  const review = job.complianceIntents?.find(intent => activity.needsReview.includes(intent.id));
  if (review) return { label: 'Review ' + review.activityCode, detail: 'Open the activity to correct the saved answers.', target: { kind: 'form', id: review.id } };

  const check = onlineIndex?.workOrderId === job.id && onlineIndex.forms.find(item =>
    !item.removed && item.status === 'Draft' && /^(safety|piesa):.+/.test(item.key));
  if (check) return {
    label: 'Continue safety check', detail: check.title,
    target: check.key.startsWith('safety:') ? { kind: 'safety', id: check.key.slice(7) }
      : { kind: 'electrical', id: check.key.slice(6) },
  };
  // Activity forms own their ordered prompts and signatures. A generic photo
  // must never replace a capture taken inside the activity wizard.
  const intent = job.complianceIntents?.find(item => activity.unfinished.includes(item.id));
  if (intent) return { label: 'Open ' + intent.activityCode, detail: intent.activityTitle, target: { kind: 'form', id: intent.id } };
  for (const complianceCase of cases) {
    if (!complianceCase.caseId || !complianceCase.activityVersionId || !complianceCase.evidencePolicyVersionId) continue;
    for (const requirement of complianceCase.requirements) {
      if (!requirement.id || !requirement.code || requirement.status !== 'pending'
        || !requirement.compatibility?.captureSupported || requirement.compatibility.blockers?.length
        || requirement.compatibility.requiresConditionEvaluation || requirement.compatibility.requiresSignatureCapture
        || requirement.compatibility.requiresDynamicFieldSchema) continue;
      const waiting = uploads.filter(row => row.caseId === complianceCase.caseId
        && row.policyId === complianceCase.evidencePolicyVersionId && row.requirementId === requirement.id).length;
      const total = requirement.submittedCount + waiting;
      if (!(total < requirement.minimumCount) || (requirement.maximumCount > 0 && total >= requirement.maximumCount)) continue;
      const kind = requirement.captureModes?.includes('camera') ? 'camera'
        : requirement.captureModes?.includes('document') ? 'document' : undefined;
      if (!kind) continue;
      const timing = requirement.captureTiming?.replaceAll('_', ' ');
      return {
        label: kind === 'camera' ? 'Take required photo' : 'Choose required file',
        detail: [complianceCase.activityCode, requirement.title || requirement.code, timing, requirement.gpsRequired && 'GPS required'].filter(Boolean).join(' · '),
        target: { kind, selection: { complianceCase, requirement } },
      };
    }
  }
  const rental = job.rentalInspection;
  if (rental?.permissions?.canEdit && ['draft', 'scheduled', 'in_progress'].includes(rental.status)) return {
    label: 'Continue rental assessment', detail: rental.progress.completeModules + ' of ' + rental.progress.moduleTotal + ' sections complete',
    target: { kind: 'form', id: 'rental' },
  };
  const draft = job.forms.find(form => form.status === 'draft');
  if (draft) return {
    label: 'Open ' + draft.name, detail: draft.missing.length ? 'Still needed · ' + draft.missing[0] : 'Review your answers and finish the form.',
    target: { kind: 'form', id: draft.id },
  };
}

// Persist only a question position in the current business's encrypted store.
// Use the template's order so a conditional question cannot shift the cursor.
export function draftQuestionIndex(form: FieldForm, fields: FieldForm['template']['fields'], saved: string) {
  if (form.status === 'complete') return 0;
  const key = /^\d+$/.test(saved) ? form.template.fields[Number(saved)]?.key : undefined;
  const index = fields.findIndex(field => field.key === key);
  if (index >= 0) return index;
  if (!Object.values(form.answers || {}).some(value => value === true || (typeof value === 'string' && value.trim()))) return 0;
  const required = fields.findIndex(field => field.required && !form.answers[field.key]);
  if (required >= 0) return required;
  const next = fields.findIndex(field => !form.answers[field.key]);
  return next >= 0 ? next : Math.max(0, fields.length - 1);
}
