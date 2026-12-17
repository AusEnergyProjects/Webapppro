import { Buffer } from 'node:buffer';
import { loadCustomerPlanPdfFonts } from './customer-plan-pdf-fonts';
import { kindOf, safetyFormForMaster, validateRentalQuestions } from './rental-form-masters';
import { rentalAssessmentTemplateSnapshot } from './trade-rental-assessment.mjs';
import { rentalReportAnswerPresentation, rentalReportCheckStandard } from './rental-report-answer.mjs';
import type { RentalQuestion } from './rental-form-types';

function sampleAssessment(questions: RentalQuestion[]) {
  const template = rentalAssessmentTemplateSnapshot(['minimum_standards']);
  const standards = template.modules.minimum_standards;
  const byKey = new Map(questions.map(q => [q.key, q]));
  const now = new Date().toISOString();
  const sections = standards.sections.map((section: { title: string; checks: { key: string; prompt: string }[] }) => ({
    ...section, items: section.checks.map(check => {
      const q = byKey.get(check.key);
      const extras = q?.extras || [];
      const item = {
        ...check, id: check.key, checkKey: check.key, prompt: q?.label || check.prompt,
        outcome: q?.options[0]?.value || 'meets', locationLabel: section.title,
        response: Object.fromEntries(extras.map(extra => [extra.key, extra.options[0] || 'Sample answer'])),
        responseLabels: Object.fromEntries(extras.map(extra => [extra.key, extra.label])),
        publicNotes: q?.notes ? 'Example assessor note' : '',
      };
      const options = { moduleKey: 'minimum_standards', assessmentScope: template.assessmentScope,
        check: { ...check, prompt: item.prompt, outcomeOptions: q?.options } };
      return { ...item, answerLabel: rentalReportAnswerPresentation(item, options).label,
        standardDescription: rentalReportCheckStandard({ ...item, standardDescription: item.prompt }, options) };
    }),
  }));
  return {
    schemaVersion: 'tlink-rental-report-v1', preview: true,
    report: { number: 'SAMPLE', issuedAt: now, revision: 1 },
    inspection: { title: template.title, assessmentDate: now.slice(0, 10), rulesEffectiveFrom: template.effectiveFrom,
      assessmentScope: template.assessmentScope, reportBoundary: standards.reportBoundary, rentalRegime: 'ordinary_residential' },
    property: { address: 'Example property, Melbourne VIC', customerName: 'Example customer' },
    business: { name: 'Example business' },
    issuer: { name: 'Example assessor', role: 'Assessor', declaration: 'Layout preview only. No assessment has been issued.' },
    modules: [{ ...standards, id: 'sample', key: 'minimum_standards', required: true, completedAt: now, sections,
      answers: { rentalRegime: 'ordinary_residential', occupancyAtAssessment: 'vacant' } }],
    findings: [], evidence: [], sources: template.sources,
  };
}

export async function previewRentalMaster(body: Record<string, unknown>) {
  const kind = kindOf(body.kind);
  const questions = validateRentalQuestions(kind, body.questions);
  const fonts = await loadCustomerPlanPdfFonts();
  const pages: string[][] = [];
  const pdf = kind === 'minimum_standards'
    ? await (await import('./trade-rental-report-pdf.mjs')).createRentalAssessmentPdfBytes(
        sampleAssessment(questions), {}, fonts, undefined, pages)
    : await (await import('./official-safety-check-pdf')).renderSafetyFormPreview(
        kind, safetyFormForMaster(kind, { kind, questions, version: 1 }), fonts, pages);
  return { pdf: Buffer.from(pdf).toString('base64'), pages: pages.map(keys => [...new Set(keys)]) };
}
