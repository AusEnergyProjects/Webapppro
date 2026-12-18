/// <reference types="vite/client" />
import { PDFDict, PDFDocument, PDFName, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import electricalTemplate from '../../public/forms/official-vic-electrical-safety-check.pdf?inline';
import gasTemplate from '../../public/forms/official-vic-gas-safety-check-june-2022.pdf?inline';
import type { SafetyCheckRecord } from './job-safety-check';
import type { CustomerPlanPdfFonts } from './customer-plan-pdf-fonts';
import { OFFICIAL_SAFETY_PDF_MAP } from './official-safety-check-forms';
import { activityHash, activityMissing } from './trade-activity-forms';
import { activityOptionLabel, expandedActivityFields } from './trade-activity-form-flow';
import { validateActivityEvidenceBytes } from './trade-activity-forms-pdf';

type Asset = { bytes: Uint8Array; contentType: string };
type Rect = readonly [number, number, number, number];
const sourceHash = {
  electrical: '5eb63d2e684c27951f844680fc242a8450cd5e733914b312121aa6141da73535',
  gas: 'd19910c417ff116801f80254ebd5ada99d5c2aaf56f336bc294a49907e348745',
};
function bytes(data: string) {
  const comma = data.indexOf(',');
  if (comma < 0 || !data.slice(0, comma).endsWith(';base64')) throw new Error('OFFICIAL_SAFETY_ASSET_INVALID');
  return Uint8Array.from(atob(data.slice(comma + 1)), character => character.charCodeAt(0));
}
export function officialSafetyCheckAssets(): Map<string, Asset> {
  return new Map([
    ['official-electrical-template', { bytes: bytes(electricalTemplate), contentType: 'application/pdf' }],
    ['official-gas-template', { bytes: bytes(gasTemplate), contentType: 'application/pdf' }],
  ]);
}
function wrapped(value: string, font: PDFFont, size: number, width: number) {
  const lines: string[] = [];
  for (const paragraph of value.split(/\r?\n/)) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      if (font.widthOfTextAtSize(word, size) > width) {
        if (line) { lines.push(line); line = ''; }
        let fragment = '';
        for (const character of word) {
          if (fragment && font.widthOfTextAtSize(fragment + character, size) > width) { lines.push(fragment); fragment = ''; }
          fragment += character;
        }
        line = fragment;
      } else if (line && font.widthOfTextAtSize(`${line} ${word}`, size) > width) { lines.push(line); line = word; }
      else line = line ? `${line} ${word}` : word;
    }
    lines.push(line);
  }
  return lines;
}
function date(value: string) { return /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10).split('-').reverse().join('/') : value; }

export async function renderOfficialSafetyCheckPdf(record: SafetyCheckRecord, assets: ReadonlyMap<string, Asset>, fonts: CustomerPlanPdfFonts): Promise<Uint8Array> {
  if (record.status !== 'complete' || activityMissing(record).length) throw new Error('OFFICIAL_SAFETY_RECORD_INCOMPLETE');
  for (const evidence of record.evidence) {
    const captured = assets.get(evidence.id);
    if (!captured || captured.contentType !== evidence.contentType || captured.bytes.length !== evidence.size
      || activityHash(captured.bytes) !== evidence.sha256) throw new Error('OFFICIAL_SAFETY_EVIDENCE_INTEGRITY');
    await validateActivityEvidenceBytes(captured.bytes, captured.contentType);
  }
  return renderSafetyLayout(record, assets, fonts);
}

type LayoutRecord = Pick<SafetyCheckRecord, 'kind' | 'form' | 'answers' | 'recordNumber' | 'completedAt' | 'amendment' | 'signatures' | 'evidence'>;

export function renderSafetyFormPreview(kind: LayoutRecord['kind'], form: LayoutRecord['form'], fonts: CustomerPlanPdfFonts, pages: string[][]) {
  const completedAt = new Date().toISOString();
  const answers = Object.fromEntries(form.fields.map(field => [field.key,
    field.type === 'date' ? completedAt.slice(0, 10) : field.options[0] || 'Sample answer']));
  Object.assign(answers, { property_address: 'Example property, Victoria', inspector_name: 'Example inspector',
    inspector_licence: 'Sample only', 'gas.suburb': 'Example suburb', 'gas.postcode': 'VIC',
    'electrical.outcome': 'Sample only', 'gas.outcome': 'Sample only' });
  return renderSafetyLayout({ kind, form, answers, recordNumber: 'SAMPLE', completedAt, signatures: [], evidence: [] },
    officialSafetyCheckAssets(), fonts, pages);
}

async function renderSafetyLayout(record: LayoutRecord, assets: ReadonlyMap<string, Asset>, fonts: CustomerPlanPdfFonts, pages?: string[][]) {
  let original: PDFDocument;
  const visual = record.kind === 'electrical_visual';
  if (record.kind === 'electrical_visual') {
    original = await PDFDocument.create();
  } else {
    const asset = assets.get('official-' + record.kind + '-template');
    if (!asset || asset.contentType !== 'application/pdf' || activityHash(asset.bytes) !== sourceHash[record.kind]) throw new Error('OFFICIAL_SAFETY_SOURCE_INTEGRITY');
    original = await PDFDocument.load(asset.bytes);
  }
  original.registerFontkit(fontkit);
  const regular = await original.embedFont(fonts.regular, { subset: true });
  const form = original.getForm(), widgetPositions = new Map<string, Rect>();
  for (const field of form.getFields()) {
    const widgets = field.acroField.getWidgets();
    if (widgets.length !== 1) throw new Error(`OFFICIAL_SAFETY_WIDGET_AMBIGUOUS:${field.getName()}`);
    const rect = widgets[0].getRectangle();
    widgetPositions.set(field.getName(), [rect.x, rect.y, rect.x + rect.width, rect.y + rect.height]);
  }
  // The immutable completed copy uses verified answers and vector ink. Some
  // original fields have no normal appearance, so remove widget annotations
  // directly instead of asking PDFForm.removeField to resolve those streams.
  // Printed source text and table borders remain untouched.
  for (const page of original.getPages()) {
    const annotations = page.node.Annots();
    if (!annotations) continue;
    for (let index = annotations.size() - 1; index >= 0; index--) {
      const annotation = original.context.lookup(annotations.get(index), PDFDict);
      if (annotation.get(PDFName.of('Subtype')) === PDFName.of('Widget')) annotations.remove(index);
    }
  }
  original.catalog.delete(PDFName.of('AcroForm'));
  const continuation: { label: string; value: string; key?: string }[] = [];
  const mapped = new Set<string>(), fields = pages
    ? record.form.fields.map(field => ({ ...field, repeatIndex: 0 }))
    : expandedActivityFields(record.form, record.answers);
  const fieldLabel = (key: string, fallback: string) => {
    const field = fields.find(entry => entry.key === key);
    if (!field?.repeatGroup) return fallback;
    const group = field.repeatGroup === 'appliances' ? 'Appliance' : field.repeatGroup === 'circuits' ? 'Circuit' : 'Fault';
    return `${group} ${field.repeatIndex + 1} / ${fallback}`;
  };
  function write(page: PDFPage, rect: Rect, value: string, label: string) {
    const [left, bottom, right, top] = rect, width = right - left - 3, height = top - bottom - 2;
    if (width <= 2 || height <= 2) throw new Error('OFFICIAL_SAFETY_MAPPING_INVALID');
    let size = Math.min(10, height - 1), lines = wrapped(value, regular, size, width);
    while (size > 6.5 && lines.length * (size + 1) > height) { size -= .5; lines = wrapped(value, regular, size, width); }
    if (lines.length * (size + 1) > height) {
      continuation.push({ label, value }); lines = [`C${continuation.length}`]; size = 6.5;
      if (regular.widthOfTextAtSize(lines[0], size) > width) throw new Error('OFFICIAL_SAFETY_CONTINUATION_REFERENCE_TOO_NARROW');
    }
    lines.forEach((line, index) => page.drawText(line, { x: left + 1.5, y: top - size - 1 - index * (size + 1), size, font: regular, color: rgb(.04, .13, .17) }));
  }
  for (const item of OFFICIAL_SAFETY_PDF_MAP[record.kind]) {
    const page = original.getPage(item.page - 1), rect = item.rect || (item.widgetName ? widgetPositions.get(item.widgetName) : undefined);
    if (!rect) throw new Error(`OFFICIAL_SAFETY_MAPPING_MISSING:${item.key}`);
    if (pages) {
      if (fields.some(field => field.key === item.key)) (pages[item.page - 1] ??= []).push(item.key);
      continue;
    }
    const signature = record.signatures.find(entry => entry.declarationKey === item.key);
    if (signature) {
      for (const stroke of signature.strokes) for (let index = 1; index < stroke.points.length; index++) {
        const previous = stroke.points[index - 1], next = stroke.points[index];
        page.drawLine({ start: { x: rect[0] + previous.x * (rect[2] - rect[0]), y: rect[3] - previous.y * (rect[3] - rect[1]) },
          end: { x: rect[0] + next.x * (rect[2] - rect[0]), y: rect[3] - next.y * (rect[3] - rect[1]) }, thickness: 1, color: rgb(.04, .13, .17) });
      }
      continue;
    }
    const signed = item.key.startsWith('$signedAt.') ? record.signatures.find(entry => entry.declarationKey === item.key.slice(10))?.signedAt : undefined;
    if (item.value !== undefined && item.widgetName) page.drawRectangle({ x: rect[0], y: rect[1],
      width: rect[2] - rect[0], height: rect[3] - rect[1], borderWidth: .5, borderColor: rgb(.04, .13, .17) });
    if (item.key.startsWith('electrical.rcd.') && !fields.some(field => field.key === item.key)) continue;
    const value = signed || record.answers[item.key];
    if (value === undefined || value === '') continue;
    mapped.add(item.key);
    if (item.value !== undefined) {
      const visualDefect = item.key.startsWith('electrical.visual.') && value === 'defect';
      if (visualDefect) continuation.push({ label: 'Visual inspection / ' + item.label, value: 'Defect found. See findings and actions.' });
      // Section C marks that an inspection occurred. Its finding is separate.
      if (value === item.value || visualDefect) {
        const pad = Math.min(2, (rect[2] - rect[0]) / 5, (rect[3] - rect[1]) / 5);
        page.drawLine({ start: { x: rect[0] + pad, y: rect[1] + pad }, end: { x: rect[2] - pad, y: rect[3] - pad }, thickness: 1 });
        page.drawLine({ start: { x: rect[0] + pad, y: rect[3] - pad }, end: { x: rect[2] - pad, y: rect[1] + pad }, thickness: 1 });
      } else if (item.widgetName && value === 'not_included') {
        page.drawText('NI', { x: rect[0], y: rect[1], size: 6, font: regular });
      } else if (item.widgetName && value === 'not_applicable') {
        // The source instructs the inspector to strike out the installation
        // part, rather than tick a not-applicable inspection result.
        const labelLeft = rect[0] < 300 ? 34.8 : item.key.startsWith('electrical.scope.') ? 183.72
          : item.key.startsWith('electrical.visual.') ? 240.48 : 261.72;
        page.drawLine({ start: { x: labelLeft, y: (rect[1] + rect[3]) / 2 }, end: { x: rect[0] - 3, y: (rect[1] + rect[3]) / 2 }, thickness: .6 });
      }
    } else {
      const field = fields.find(entry => entry.key === item.key);
      write(page, rect, field?.type === 'date' || signed ? date(String(value)) : field?.type === 'select' ? activityOptionLabel(String(value), field.optionLabels?.[String(value)]) : String(value), fieldLabel(item.key, item.label));
    }
  }
  for (const field of fields) {
    const value = record.answers[field.key];
    if (field.type === 'photo' || field.type === 'document' || (mapped.has(field.key) && record.form.version <= 2) || value === undefined || value === '') continue;
    continuation.push({ key: field.key, label: `${field.section} / ${fieldLabel(field.key, field.label)}`, value: field.type === 'date' ? date(String(value)) : field.type === 'select' ? activityOptionLabel(String(value), field.optionLabels?.[String(value)]) : String(value) });
  }
  // Deliver the filled government pages at their original size, without any
  // business or TLink branding. Presentation belongs to the customer link.
  const pdf = original, bodyFont = regular, bold = await original.embedFont(fonts.bold, { subset: true });
  const sourcePageCount = original.getPageCount();
  let page: PDFPage | undefined, y = 0;
  const ink = rgb(.04, .16, .2), accent = rgb(.01, .37, .37);
  function space(height: number) {
    if (!page || y - height < 46) {
      page = pdf.addPage([595.28, 841.89]);
      page.drawRectangle({ x: 0, y: 782, width: 595.28, height: 60, color: ink });
      page.drawText(record.form.title, { x: 34, y: 804, size: 16, font: bold, color: rgb(1, 1, 1) });
      const number = pdf.getPageCount() - sourcePageCount;
      page.drawText(record.recordNumber + '   /   ' + (visual ? 'Visual inspection ' : 'Continuation ') + number, {
        x: 34, y: 24, size: 8, font: bodyFont, color: ink });
      y = 753;
    }
    return page;
  }
  const line = (value: string, heading = false) => {
    const font = heading ? bold : bodyFont, size = heading ? 11 : 10;
    const lines = wrapped(value, font, size, 527);
    if (heading) space(lines.length * 16 + 20);
    for (const text of lines) {
      const current = space(size + 5);
      current.drawText(text, { x: 34, y, size, font, color: heading ? accent : ink });
      y -= size + 5;
    }
    y -= 5;
  };
  if (continuation.length || record.amendment) {
    line(record.recordNumber, true);
    if (record.amendment) {
      const { number, sourceNumber, assessmentDate } = record.amendment;
      const localDate = (value: string) => new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeZone: 'Australia/Melbourne' }).format(new Date(value));
      line(`V${number + 1}   /   Replaces V${number} (${sourceNumber})`, true);
      line(`Assessment completed   ${localDate(assessmentDate)}`);
      line(`Revision completed   ${localDate(record.completedAt)}`);
    }
    if (visual) line(record.form.reviewNotes[0]);
    else line('Property: ' + record.answers.property_address);
    for (const [index, item] of continuation.entries()) {
      line(visual ? item.label.replace('Visual inspection / ', '') : 'C' + (index + 1) + '   ' + item.label, true);
      if (pages && item.key) (pages[pdf.getPageCount() - 1] ??= []).push(item.key);
      line(item.value);
    }
  }
  if (visual) for (const signature of record.signatures) {
    space(175);
    line(signature.signerName + '   /   ' + signature.signedAt, true);
    line(signature.declarationText);
    const current = space(70);
    for (const stroke of signature.strokes) for (let index = 1; index < stroke.points.length; index++) {
      const previous = stroke.points[index - 1], next = stroke.points[index];
      current.drawLine({ start: { x: 34 + previous.x * 180, y: y - previous.y * 60 },
        end: { x: 34 + next.x * 180, y: y - next.y * 60 }, thickness: 1, color: ink });
    }
    y -= 75;
  }
  const galleryStart = pdf.getPageCount();
  const exhibits = pages
    ? fields.filter(field => ['photo', 'document'].includes(field.type)).map(field => ({
        id: '', fieldKey: field.key, fileName: field.type === 'photo' ? 'Photo example' : 'Supporting document.pdf',
        contentType: field.type === 'photo' ? 'image/jpeg' : 'application/pdf',
      }))
    : record.evidence;
  const navy = rgb(.025, .075, .115), mint = rgb(.38, .94, .81), white = rgb(1, 1, 1);
  const muted = rgb(.26, .37, .42);
  const answer = (key: string) => String(record.answers[key] ?? '').trim();
  const printLines = (sheet: PDFPage, value: string, top: number, size: number, font: PDFFont, colour: ReturnType<typeof rgb>,
    max: number, x = 36, width = 521) => {
    const rows = wrapped(value, font, size, width - 14);
    rows.slice(0, max).forEach((row, i) => sheet.drawText(row + (i === max - 1 && rows.length > max ? '…' : ''),
      { x, y: top - i * (size + 4), font, size, color: colour }));
  };
  const photoCount = exhibits.filter(item => item.contentType.startsWith('image/')).length;
  let gallery: PDFPage | undefined, top = 0;
  for (const [i, item] of exhibits.entries()) {
    const field = fields.find(candidate => candidate.key === item.fieldKey);
    if (!field) throw new Error('OFFICIAL_SAFETY_EVIDENCE_INTEGRITY');
    const photo = item.contentType.startsWith('image/');
    const asset = assets.get(item.id);
    const height = photo ? 336 : 99;
    if (!gallery || top - height < 48) {
      gallery = pdf.addPage([595.28, 841.89]);
      gallery.drawRectangle({ x: 0, y: 769, width: 596, height: 73, color: navy });
      gallery.drawText('EVIDENCE   /   ' + record.recordNumber, { x: 36, y: 812, font: bold, size: 9, color: mint });
      gallery.drawText('Photos and supporting records', { x: 36, y: 785, font: bold, size: 17, color: white });
      top = 746;
    }
    if (pages) (pages[pdf.getPageCount() - 1] ??= []).push(field.key);
    const suffix = field.repeatIndex ? '[' + field.repeatIndex + ']' : '';
    const context = field.repeatGroup === 'appliances'
      ? [answer('gas.appliance.description' + suffix), answer('gas.appliance.identity' + suffix)].filter(Boolean).join('  /  ')
      : field.repeatGroup === 'circuits' ? answer('electrical.rcd.circuit_protected' + suffix) : '';
    const ref = 'E' + String(i + 1).padStart(3, '0');
    gallery.drawText(ref, { x: 36, y: top - 12, font: bold, size: 10, color: accent });
    printLines(gallery, fieldLabel(field.key, field.label), top - 12, 11, bold, ink, 2, 78, 481);
    printLines(gallery, context || (photo ? field.section : 'Open the attached PDF for the full record.'),
      top - 45, 10, bodyFont, muted, 2, 78, 481);
    if (photo) {
      gallery.drawRectangle({ x: 36, y: top - 304, width: 523, height: 232, color: rgb(.94, .96, .96) });
      if (asset) {
        const image = item.contentType === 'image/jpeg' ? await pdf.embedJpg(asset.bytes) : await pdf.embedPng(asset.bytes);
        const size = image.scaleToFit(523, 232);
        gallery.drawImage(image, { x: 36 + (523 - size.width) / 2, y: top - 304 + (232 - size.height) / 2, ...size });
      } else if (pages) {
        gallery.drawText('Photo appears here', { x: 242, y: top - 191, size: 11, font: bodyFont, color: muted });
      } else throw new Error('OFFICIAL_SAFETY_EVIDENCE_INTEGRITY');
    }
    printLines(gallery, ref + '   /   ' + item.fileName, top - height + 15, 8.5, bodyFont, muted, 1);
    top -= height;
  }

  // Insert a separate reader's guide. Never draw over or relabel the signed source pages.
  const cover = pdf.insertPage(0, [595.28, 841.89]);
  const gas = record.kind === 'gas';
  const outcomeKey = gas ? 'gas.outcome' : 'electrical.outcome';
  const outcome = answer(outcomeKey);
  const urgent = outcome === 'unsafe';
  const attention = urgent || outcome === 'action_required' || outcome === 'non_compliant';
  const findingsKey = gas ? 'gas.fault.description' : 'electrical.observations';
  const actionKey = gas ? 'gas.actions' : 'electrical.actions';
  const result = pages ? 'Sample report  /  no assessment issued' : urgent ? 'Unsafe  /  urgent action required'
    : outcome === 'non_compliant' ? 'Non-compliant  /  repairs required'
    : outcome === 'action_required' ? 'Action or further inspection required'
    : outcome === 'compliant' ? 'Compliant' : outcome === 'no_defects' ? (visual ? 'No visible defects recorded' : 'No defects recorded')
    : 'See the signed inspection record';
  const overview = ['property_address', 'inspection_date', 'inspector_name', 'inspector_licence', outcomeKey, findingsKey, actionKey, 'next_safety_check_due'];
  if (gas) overview.push('gas.suburb', 'gas.postcode', 'gas.business_details');
  pages?.unshift(overview.filter(key => fields.some(field => field.key === key)));
  cover.drawRectangle({ x: 0, y: 678, width: 596, height: 164, color: navy });
  cover.drawText('RENTAL PROPERTY    /    ' + record.recordNumber + '    /    V' + ((record.amendment?.number || 0) + 1), { x: 36, y: 807, size: 10, font: bold, color: mint });
  cover.drawText(gas ? 'Gas safety check' : visual ? 'Electrical visual inspection only' : 'Electrical safety check',
    { x: 36, y: 768, size: 24, font: bold, color: white });
  printLines(cover, [answer('property_address'), answer('gas.suburb'), answer('gas.postcode')].filter(Boolean).join('  '), 739, 12, bodyFont, white, 2);
  const assessmentDate = date(record.amendment?.assessmentDate || answer('inspection_date'));
  const revisionDate = record.amendment ? new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeZone: 'Australia/Melbourne' }).format(new Date(record.completedAt)) : '';
  const checked = date(answer('inspection_date'));
  const visit = revisionDate && checked && checked !== assessmentDate ? '    /    Checked ' + checked : '';
  const dates = 'Assessment completed   ' + assessmentDate + visit + (revisionDate ? '    /    Revision completed   ' + revisionDate : '');
  cover.drawText(dates, { x: 36, y: 695, font: bold, size: Math.min(10, 523 / bold.widthOfTextAtSize(dates, 1)), color: mint });
  const statusInk = urgent ? rgb(.68,.07,.08) : attention ? rgb(.53,.28,.02) : accent;
  cover.drawRectangle({ x: 36, y: 562, width: 523, height: 94, color: urgent ? rgb(1,.94,.93) : attention ? rgb(1,.97,.88) : rgb(.91,.97,.95) });
  cover.drawText(result, { x: 50, y: 628, font: bold, size: 16, color: statusInk });
  const direction = visual && attention ? 'Contact the electrician about the visible findings. This visual inspection does not replace the two-yearly safety check.'
    : visual ? 'This covers visible conditions only. The two-yearly electrical safety check also requires testing.'
    : urgent ? 'Contact the inspecting tradesperson immediately about the unsafe findings and actions in this report.'
    : attention ? 'Contact the inspecting tradesperson about the outstanding work. Keep the repair records with this report.'
    : 'Keep this report with the supporting documents. Read the recorded limitations and recommendations below.';
  printLines(cover, direction, 605, 11, bodyFont, ink, 3, 50, 495);
  const headline = (value: string, y: number) => cover.drawText(value, { x: 36, y, size: 12, font: bold, color: accent });
  headline('01    Findings at a glance', 531);
  const findings = answer(findingsKey) || answer('gas.installation_comments') || answer('gas.additional_comments');
  printLines(cover, findings || 'See the signed record for the individual checks and results.', 509, 11, bodyFont, ink, 4);
  headline('02    Actions and recommendations', 436);
  printLines(cover, answer(actionKey) || answer('gas.fault.remedial_action') || 'See the signed record for recommendations.', 414, 11, bodyFont, ink, 4);
  headline('03    Who completed the check', 341);
  printLines(cover, [answer('inspector_name'), 'Licence or registration ' + answer('inspector_licence'), answer('gas.business_details')].filter(Boolean).join('   /   '), 319, 11, bodyFont, ink, 3);
  if (answer('next_safety_check_due')) cover.drawText('Next check due by   ' + date(answer('next_safety_check_due')), { x: 36, y: 265, font: bold, size: 11, color: ink });
  headline('04    Open a section', 226);
  const linkRow = (label: string, index: number, y: number) => {
    const target = pdf.getPage(index);
    cover.drawRectangle({ x: 36, y: y - 10, width: 523, height: 33, color: rgb(.94,.96,.97) });
    cover.drawText(label, { x: 46, y, size: 11, font: bold, color: ink });
    cover.drawText('Page ' + (index + 1), { x: 493, y, size: 10, font: bold, color: accent });
    const link = pdf.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [36, y - 10, 559, y + 23], Border: [0,0,0], Dest: [target.ref, 'Fit'] });
    cover.node.addAnnot(pdf.context.register(link));
  };
  linkRow(visual ? 'Visual findings and signature' : 'Signed safety check', 1, 183);
  if (!visual && galleryStart > sourcePageCount) linkRow('Detailed answers and recommendations', sourcePageCount + 1, 144);
  if (exhibits.length) linkRow('Evidence   /   ' + photoCount + (photoCount === 1 ? ' photo' : ' photos') + '   /   ' + (exhibits.length - photoCount) + (exhibits.length - photoCount === 1 ? ' document' : ' documents'), galleryStart + 1, 105);
  printLines(cover, 'Summary only. Read the complete record for all findings, exclusions and actions.', 63, 10, bodyFont, muted, 1);
  for (const [index, sheet] of pdf.getPages().entries()) {
    if (index > 0 && index <= sourcePageCount) continue;
    if (index > 0) {
      sheet.drawText('Back to summary', { x: 381, y: 24, font: bold, size: 9, color: accent });
      sheet.node.addAnnot(pdf.context.register(pdf.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [376, 17, 465, 38],
        Border: [0,0,0], Dest: [cover.ref, 'Fit'] })));
    }
    sheet.drawText('Page ' + (index + 1) + ' of ' + pdf.getPageCount(), { x: 479, y: 24, size: 9, font: bodyFont, color: muted });
  }
  if (pages) pdf.getPages().forEach((sheet, index) => {
    pages[index] ??= [];
    sheet.drawRectangle({ x: 186, y: 2, width: 225, height: 16, color: rgb(.65,.06,.08) });
    sheet.drawText('SAMPLE ONLY  /  NOT ISSUED', { x: 220, y: 6, size: 10, font: bold, color: white });
  });
  const completedAt = new Date(record.completedAt); pdf.setCreationDate(completedAt); pdf.setModificationDate(completedAt);
  pdf.setTitle(`${record.form.title} | ${record.recordNumber}`);
  return pdf.save({ useObjectStreams: false });
}
