import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import * as pdfLib from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import * as forms from '../src/lib/official-safety-check-forms.ts';
import * as activity from '../src/lib/trade-activity-forms.ts';
import * as flow from '../src/lib/trade-activity-form-flow.ts';
import { rentalImageWithinReportLimit } from '../src/lib/trade-rental-image-dimensions.mjs';

import * as masters from '../src/lib/rental-form-masters.ts';
import * as assessment from '../src/lib/trade-rental-assessment.mjs';
import * as reportAnswers from '../src/lib/rental-report-answer.mjs';
import * as rentalPdf from '../src/lib/trade-rental-report-pdf.mjs';
import { Buffer } from 'node:buffer';

const read = name => fs.readFileSync(new URL(name, import.meta.url));
const validatorSource = ts.createSourceFile('validator.ts', read('../src/lib/trade-activity-forms-pdf.ts').toString(), ts.ScriptTarget.Latest, true);
const declaration = validatorSource.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'validateActivityEvidenceBytes');
const validatorCode = ts.transpileModule(declaration.getText(validatorSource).replace('export ', ''), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
const validateActivityEvidenceBytes = new Function('PDFDocument', 'rentalImageWithinReportLimit', `${validatorCode}; return validateActivityEvidenceBytes;`)(pdfLib.PDFDocument, rentalImageWithinReportLimit);
const compiled = ts.transpileModule(read('../src/lib/official-safety-check-pdf.ts').toString(), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
const loaded = { exports: {} };
new Function('require', 'module', 'exports', compiled)(specifier => {
  if (specifier === 'pdf-lib') return pdfLib;
  if (specifier === '@pdf-lib/fontkit') return fontkit;
  if (specifier === './official-safety-check-forms') return forms;
  if (specifier === './trade-activity-forms') return activity;
  if (specifier === './trade-activity-form-flow') return flow;
  if (specifier === './trade-activity-forms-pdf') return { validateActivityEvidenceBytes };
  if (specifier.endsWith('?inline')) {
    const file = specifier.slice(0, -7).replace('../../public/', '../public/');
    const mime = file.endsWith('.pdf') ? 'application/pdf' : 'image/png';
    return `data:${mime};base64,${read(file).toString('base64')}`;
  }
  throw new Error(`Unresolved renderer dependency ${specifier}`);
}, loaded, loaded.exports);
const { officialSafetyCheckAssets, renderOfficialSafetyCheckPdf } = loaded.exports;
const fonts = { regular: read('../public/fonts/LiberationSans-Regular.ttf'), bold: read('../public/fonts/LiberationSans-Bold.ttf') };
const photo = read('../public/tlink-icon-192.png');
function assertResourceFonts(document, resources, seen = new Set()) {
  if (!resources || seen.has(resources)) return;
  seen.add(resources);
  const fonts = resources.lookupMaybe(pdfLib.PDFName.of('Font'), pdfLib.PDFDict);
  for (const [name, reference] of fonts?.entries() || []) {
    assert.ok(document.context.lookup(reference) instanceof pdfLib.PDFDict, `Font ${name} must be materialized before source page embedding`);
  }
  const objects = resources.lookupMaybe(pdfLib.PDFName.of('XObject'), pdfLib.PDFDict);
  for (const [, reference] of objects?.entries() || []) {
    const object = document.context.lookup(reference);
    if (object instanceof pdfLib.PDFRawStream) assertResourceFonts(document, object.dict.lookupMaybe(pdfLib.PDFName.of('Resources'), pdfLib.PDFDict), seen);
  }
}

async function fixture(kind, repeats = 1, jpeg) {
  const form = forms.createOfficialSafetyCheckForm(kind), answers = {};
  if (kind === 'gas') answers['$repeat.appliances'] = repeats;
  if (kind === 'electrical') {
    answers['electrical.visual.rcds'] = 'verified';
    answers['$repeat.circuits'] = repeats;
  }
  for (const field of flow.expandedActivityFields(form, answers)) {
    if (field.type === 'photo' || field.type === 'document') continue;
    answers[field.key] = field.type === 'date' ? field.key.includes('next') ? field.key.includes('smoke') ? '2027-10-13' : '2028-10-13' : '2026-10-13'
      : field.type === 'boolean' ? true : field.type === 'number' ? 1 : field.type === 'select' ? field.options[0]
        : field.key === 'inspector_name' ? 'Example Inspector' : field.key === 'property_address' ? 'Example property, Victoria'
          : field.key === 'inspector_licence' ? 'EXAMPLE-ONLY' : `Example ${field.label}`;
  }
  const supporting = await pdfLib.PDFDocument.create(); supporting.addPage(); const supportingBytes = await supporting.save();
  const assets = officialSafetyCheckAssets(), evidence = [];
  for (const field of flow.expandedActivityFields(form, answers).filter(item => item.type === 'photo' || item.type === 'document')) {
    const id = `evidence-${evidence.length + 1}`, isPhoto = field.type === 'photo', bytes = isPhoto ? jpeg || photo : supportingBytes;
    const contentType = isPhoto ? jpeg ? 'image/jpeg' : 'image/png' : 'application/pdf'; assets.set(id, { bytes, contentType });
    evidence.push({ id, fieldKey: field.key, fileName: `${id}.${isPhoto ? jpeg ? 'jpg' : 'png' : 'pdf'}`, contentType, size: bytes.length,
      sha256: activity.activityHash(bytes), objectKey: `example/${id}`, capturedAt: '', uploadedAt: '2026-10-13T00:00:00.000Z',
      latitude: null, longitude: null, accuracy: null, metadataOrigin: 'file_upload' });
  }
  const record = { id: `example-${kind}`, ownerUid: 'example-owner', workOrderId: 'example-job', kind,
    recordNumber: `EXAMPLE-${kind.toUpperCase()}-NOT-A-LIVE-INSPECTION`, revision: 2, status: 'complete', form,
    formSha256: activity.activityHash(form), answers, evidence, signatures: [], signerDefaults: { customer: '', technician: 'Example Inspector' },
    createdAt: '2026-10-13T00:00:00.000Z', updatedAt: '2026-10-13T00:00:00.000Z', completedAt: '2026-10-13T00:00:00.000Z' };
  for (const item of form.declarations) {
    const declarationText = activity.activityDeclarationText(item, answers);
    record.signatures.push({ id: 'example-signature', declarationKey: item.key, signerName: 'Example Inspector', role: item.role,
      phase: item.phase, declarationText, declarationSha256: activity.activityHash(declarationText),
      scopeSha256: activity.activitySigningScope(record, item.phase), signedAt: '2026-10-13T00:00:00.000Z', actorUid: 'example-worker',
      strokes: [{ points: [{ x: .1, y: .2 }, { x: .4, y: .7 }, { x: .8, y: .3 }] }] });
  }
  return { record, assets };
}

for (const kind of ['electrical', 'gas']) test(`${kind} fills the retained official pages, uses real vector ink and keeps all completed fields in its continuation`, async () => {
  const value = await fixture(kind, kind === 'electrical' ? 12 : 5);
  assert.deepEqual(activity.activityMissing(value.record), []);
  const bytes = await renderOfficialSafetyCheckPdf(value.record, value.assets, fonts);
  const pdf = await pdfLib.PDFDocument.load(bytes);
  const source = await pdfLib.PDFDocument.load(value.assets.get(`official-${kind}-template`).bytes);
  assert.ok(pdf.getPageCount() >= 3); assert.equal(pdf.catalog.has(pdfLib.PDFName.of('AcroForm')), false);
  assert.equal(pdf.getForm().getFields().length, 0);
  assert.match(pdf.getTitle(), /Safety Check/); assert.ok(bytes.length > 50_000);
  assert.equal(pdf.getAuthor(), source.getAuthor(), 'No business or TLink publisher is added to the government document');
  assert.ok(pdf.getPage(0).node.Annots().size() >= 2, 'The summary links to the signed record and supporting evidence');
  assert.equal(value.assets.has('tlink-logo'), false, 'Brand artwork belongs to the customer report link');
  for (const [index, page] of source.getPages().entries()) {
    assert.deepEqual(pdf.getPage(index + 1).getSize(), page.getSize(), 'Filled official pages retain their original size');
  }
  for (const page of pdf.getPages()) {
    const annotations = page.node.Annots();
    for (let index = 0; index < (annotations?.size() || 0); index++) {
      const annotation = pdf.context.lookup(annotations.get(index), pdfLib.PDFDict);
      assert.notEqual(annotation.get(pdfLib.PDFName.of('Subtype')), pdfLib.PDFName.of('Widget'), 'Completed PDF has no editable widgets');
    }
    assertResourceFonts(pdf, page.node.Resources());
  }
  const directory = process.env.SAFETY_PDF_QA_DIR;
  if (directory) { fs.mkdirSync(directory, { recursive: true }); fs.writeFileSync(path.join(directory, `official-${kind}-example.pdf`), bytes); }
});
test('source template alteration fails before any completed PDF is produced', async () => {
  const value = await fixture('electrical');
  value.assets.set('official-electrical-template', { bytes: photo, contentType: 'application/pdf' });
  await assert.rejects(renderOfficialSafetyCheckPdf(value.record, value.assets, fonts), /SOURCE_INTEGRITY/);
});
test('missing genuine signature or required source answer cannot produce a completed report', async () => {
  const value = await fixture('gas'); value.record.signatures = [];
  await assert.rejects(renderOfficialSafetyCheckPdf(value.record, value.assets, fonts), /RECORD_INCOMPLETE/);
});
test('required saved evidence must still match its retained bytes and checksum', async () => {
  const value = await fixture('gas'); value.assets.delete(value.record.evidence[0].id);
  await assert.rejects(renderOfficialSafetyCheckPdf(value.record, value.assets, fonts), /EVIDENCE_INTEGRITY/);
});

test('draft report previews paginate unsaved questions using the actual four PDF layouts', async () => {
  const previewSource = read('../src/lib/rental-form-preview.ts').toString();
  const code = ts.transpileModule(previewSource, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const dependencies = {
    'node:buffer': { Buffer }, './rental-form-masters': masters, './trade-rental-assessment.mjs': assessment,
    './rental-report-answer.mjs': reportAnswers, './trade-rental-report-pdf.mjs': rentalPdf, './official-safety-check-pdf': loaded.exports,
    './customer-plan-pdf-fonts': { loadCustomerPlanPdfFonts: () => ({
      regular: read('../public/fonts/LiberationSans-Regular.ttf'), bold: read('../public/fonts/LiberationSans-Bold.ttf'),
    }) },
  };
  const renderer = {};
  new Function('require', 'exports', code)(name => dependencies[name], renderer);
  const db = { prepare: () => ({ bind: () => ({ first: async () => null }) }) };
  for (const kind of ['minimum_standards', 'electrical_visual', 'electrical', 'gas']) {
    const draft = await masters.rentalMaster(db, kind);
    const q = draft.questions.find(item => kind === 'minimum_standards' ? item.key === 'cooktop_function' : item.options.length);
    q.label = 'Sample amended question';
    const key = 'extra_' + crypto.randomUUID();
    q.extras.push({ key, label: 'Example follow-up', type: 'text', options: [], required: false });
    const { pages, pdf } = await renderer.previewRentalMaster(draft);
    const bytes = Buffer.from(pdf, 'base64');
    if (process.env.SAFETY_PDF_QA_DIR) {
      fs.mkdirSync(process.env.SAFETY_PDF_QA_DIR, { recursive: true });
      fs.writeFileSync(path.join(process.env.SAFETY_PDF_QA_DIR, 'preview-' + kind + '.pdf'), bytes);
    }
    const doc = await pdfLib.PDFDocument.load(bytes);
    assert.equal(pages.length, doc.getPageCount());
    assert.ok(pages.flat().includes(q.key), kind);
    assert.ok(pages.flat().includes(key), kind);
    assert.ok(pages.every(keys => new Set(keys).size === keys.length));
    q.label = '';
    await assert.rejects(renderer.previewRentalMaster(draft), /INVALID_ACTIVITY_MASTER/);
  }
});

test('full inspections cover every ESV Section C entry and retain the earlier edition for saved records', () => {
  const old = forms.createOfficialSafetyCheckForm('electrical', 2, 'original');
  assert.equal(old.safetyEdition, undefined);
  assert.ok(old.fields.some(field => field.key === 'electrical.visual_record'));
  const full = forms.createOfficialSafetyCheckForm('electrical');
  const visual = forms.createOfficialSafetyCheckForm('electrical_visual');
  const checks = form => form.fields.filter(field => field.key.startsWith('electrical.visual.'));
  assert.equal(checks(full).length, 20);
  assert.deepEqual(checks(full).map(field => field.key), checks(visual).map(field => field.key));
  for (const field of checks(full)) {
    assert.ok(field.required);
    assert.ok(forms.OFFICIAL_SAFETY_PDF_MAP.electrical.some(item => item.key === field.key && item.page === 1));
  }
  assert.ok(!visual.fields.some(field => field.repeatGroup === 'circuits'));
  const rcdFields = value => flow.expandedActivityFields(full, { 'electrical.visual.rcds': value }).filter(field => field.repeatGroup === 'circuits');
  assert.equal(rcdFields('not_included').length, 0);
  assert.ok(rcdFields('defect').some(field => field.key === 'electrical.rcd.time_test' && field.required));
  assert.ok(forms.createOfficialSafetyCheckForm('gas').fields.some(field => field.key === 'gas.business_details' && field.required));
});

test('a photo set over 4 MiB still embeds each original alongside its appliance', async () => {
  const image = read('../public/tlink-council-demo-map.jpg');
  const { record, assets } = await fixture('gas', 12, image);
  const photos = record.evidence.filter(item => item.contentType.startsWith('image/'));
  assert.ok(photos.length * image.length > 4 * 1024 * 1024);
  const pdf = await pdfLib.PDFDocument.load(await renderOfficialSafetyCheckPdf(record, assets, fonts));
  const photographic = pdf.context.enumerateIndirectObjects().filter(([, obj]) =>
    obj instanceof pdfLib.PDFRawStream && obj.dict.get(pdfLib.PDFName.of('Subtype')) === pdfLib.PDFName.of('Image')
      && obj.contents.length === image.length);
  assert.equal(photographic.length, photos.length);
});
