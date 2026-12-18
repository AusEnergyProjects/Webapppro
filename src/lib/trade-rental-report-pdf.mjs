import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, StandardFonts, rgb, pushGraphicsState, popGraphicsState, rectangle, clip, endPath } from "pdf-lib";
import { publicRentalReportValue, rentalCheckIsReadiness, VIC_RENTAL_ASSESSMENT_TEMPLATE } from "./trade-rental-assessment.mjs";
import { RENTAL_QUOTATION_FIELDS, RENTAL_OBSERVATION_NUMBER_FIELDS, rentalQuotation, rentalObservationResponseLabel } from "./rental-quotation.mjs";
import { rentalImageWithinReportLimit } from "./trade-rental-image-dimensions.mjs";
import { rentalReportAnswerPresentation, rentalReportCheckStandard, rentalReportSectionGroups, rentalReportSectionResult, rentalReportScopeText, rentalReportObservationEntries, rentalReportRetainedObservationEntries } from "./rental-report-answer.mjs";
import { rentalReportBranding } from "./rental-report-branding.mjs";

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 40;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;

const palette = Object.freeze({
  ink: rgb(0.94, 0.97, 1),
  muted: rgb(0.63, 0.73, 0.79),
  primary: rgb(0.38, 0.94, 0.81),
  accent: rgb(0.38, 0.94, 0.81),
  line: rgb(0.15, 0.27, 0.33),
  soft: rgb(0.06, 0.14, 0.19),
  background: rgb(0.022, 0.052, 0.086),
  blue: rgb(0.49, 0.67, 1),
  warning: rgb(1, 0.77, 0.45),
  danger: rgb(1, 0.54, 0.51),
  white: rgb(1, 1, 1),
});

function safe(value) {
  return String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g, " ")
    .replace(/[\u2013\u2014]/g, "-");
}

function label(value) {
  return safe(value).replace(/([a-z0-9])([A-Z])/g, "$1 $2").replaceAll("_", " ").replace(/\b\w/g, (character) => character.toUpperCase());
}

function brief(value, limit = 110) {
  const printable = safe(value);
  return printable.length <= limit ? printable : `${printable.slice(0, limit - 3).trimEnd()}...`;
}

function dateTime(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return safe(value);
  return new Intl.DateTimeFormat("en-AU", { dateStyle: "medium", timeStyle: "short", timeZone: "Australia/Melbourne" }).format(date);
}

function dateOnly(value) {
  const date = new Date(String(value).length === 10 ? `${value}T00:00:00Z` : value);
  if (!Number.isFinite(date.getTime())) return safe(value);
  return new Intl.DateTimeFormat("en-AU", { dateStyle: "medium", timeZone: "UTC" }).format(date);
}

function wrap(font, value, size, width) {
  const paragraphs = safe(value).split("\n");
  const output = [];
  for (let paragraphIndex = 0; paragraphIndex < paragraphs.length; paragraphIndex += 1) {
    const words = paragraphs[paragraphIndex].trim().split(/\s+/).filter(Boolean);
    if (!words.length) output.push("");
    let line = "";
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= width) {
        line = candidate;
        continue;
      }
      if (line) output.push(line);
      line = "";
      let remainder = word;
      while (remainder && font.widthOfTextAtSize(remainder, size) > width) {
        let split = 1;
        while (split < remainder.length && font.widthOfTextAtSize(remainder.slice(0, split + 1), size) <= width) split += 1;
        output.push(remainder.slice(0, split));
        remainder = remainder.slice(split);
      }
      line = remainder;
    }
    if (line) output.push(line);
    if (paragraphIndex < paragraphs.length - 1) output.push("");
  }
  return output.length ? output : [""];
}

function objectEntries(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  return Object.entries(value).filter(([, entry]) => entry !== "" && entry !== null && entry !== undefined);
}

function metadataValue(moduleKey, key, value) {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  const field = VIC_RENTAL_ASSESSMENT_TEMPLATE.modules[moduleKey]?.metadataFields.find((entry) => entry.key === key);
  return field?.options?.find((option) => option.value === value)?.label || (key === "rentalRegime" ? label(value) : value);
}

/** @param {string[][]} [previewPages] */
export async function createRentalAssessmentPdfBytes(snapshot, evidenceAssets = {}, fontBytes = {}, brandBytes, previewPages) {
  if (!snapshot || snapshot.schemaVersion !== "tlink-rental-report-v1" || !snapshot.report?.number || !snapshot.property?.address) {
    throw new TypeError("A valid rental assessment report snapshot is required.");
  }
  snapshot = publicRentalReportValue(snapshot);
  const branding = rentalReportBranding(snapshot);
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Rental assessment ${safe(snapshot.report.number)}`);
  pdf.setAuthor(safe(snapshot.business?.name || "TLink trade business"));
  pdf.setSubject(snapshot.inspection?.title || "Victorian rental minimum standards assessment");
  pdf.setProducer("TLink");
  pdf.setCreationDate(new Date(snapshot.report.issuedAt));
  pdf.setModificationDate(new Date(snapshot.report.issuedAt));
  const useEmbeddedFonts = fontBytes.regular instanceof Uint8Array && fontBytes.bold instanceof Uint8Array;
  if (useEmbeddedFonts) pdf.registerFontkit(fontkit);
  const regular = useEmbeddedFonts
    ? await pdf.embedFont(fontBytes.regular, { subset: false })
    : await pdf.embedFont(StandardFonts.Helvetica);
  const bold = useEmbeddedFonts
    ? await pdf.embedFont(fontBytes.bold, { subset: false })
    : await pdf.embedFont(StandardFonts.HelveticaBold);
  const tlinkBytes = brandBytes instanceof Uint8Array ? brandBytes : brandBytes?.tlink;
  const brand = tlinkBytes instanceof Uint8Array ? await pdf.embedPng(tlinkBytes) : null;
  const aeaBrand = branding.homestar && brandBytes?.aea instanceof Uint8Array ? await pdf.embedPng(brandBytes.aea) : null;
  const homestarBrand = branding.homestar && brandBytes?.homestar instanceof Uint8Array ? await pdf.embedPng(brandBytes.homestar) : null;
  const pages = [];
  const sectionLinks = [];
  const evidenceReferences = new Map((snapshot.evidence || []).map((entry, index) => [entry.id, `E${String(index + 1).padStart(3, "0")}`]));
  const renderedEvidence = new Map();
  const allItems = (snapshot.modules || []).flatMap((module) => (module.sections || []).flatMap((section) => (section.items || []).map((item) => ({ ...item, sectionTitle: section.title, readiness: rentalCheckIsReadiness(item, module.assessmentScope) }))));
  const summaryModules = (snapshot.modules || []).map((module) => ({ module, groups: rentalReportSectionGroups(module) }));
  const itemStandards = new Map((snapshot.modules || []).flatMap((module) => (module.sections || []).flatMap((section) => (section.items || []).map((item) => [item.id, rentalReportCheckStandard(item, { moduleKey: module.key })]))));
  const workArea = (finding) => allItems.find((item) => item.id === finding.itemId)?.sectionTitle || label(finding.category || "Required work");
  const isHistoricalFinding = (finding) => finding.historicalObservation === true || allItems.find((item) => item.id === finding.itemId)?.historicalObservation === true;
  const reportFindings = (snapshot.findings || []).filter((finding) => finding.status !== "compliant" && !isHistoricalFinding(finding));
  const historicalFindings = (snapshot.findings || []).filter((finding) => finding.status !== "compliant" && isHistoricalFinding(finding));
  const resolvedFindings = (snapshot.findings || []).filter((finding) => finding.status === "compliant");
  const findingEvidence = (finding) => (snapshot.evidence || []).filter((entry) => entry.findingId === finding.id || entry.itemId === finding.itemId
    || (finding.details?.evidenceSourceItemId && entry.itemId === finding.details.evidenceSourceItemId));
  let page;
  let y;

  function addPage() {
    page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    pages.push(page);
    page.drawRectangle({ x: 0, y: 0, width: PAGE_WIDTH, height: PAGE_HEIGHT, color: palette.background });
    for (let index = 0; index < 14; index += 1) {
      page.drawLine({ start: { x: PAGE_WIDTH - 245 + index * 18, y: PAGE_HEIGHT }, end: { x: PAGE_WIDTH, y: PAGE_HEIGHT - 245 + index * 12 }, thickness: 0.6, color: palette.primary, opacity: 0.09 });
      page.drawLine({ start: { x: 0, y: index * 10 }, end: { x: 120 + index * 8, y: 0 }, thickness: 0.6, color: palette.blue, opacity: 0.08 });
    }
    if (brand) page.drawImage(brand, { x: MARGIN, y: PAGE_HEIGHT - 48, width: 25, height: 25 });
    page.drawText("TLink", { x: MARGIN + (brand ? 33 : 0), y: PAGE_HEIGHT - 41, font: bold, size: 17, color: palette.ink });
    if (branding.homestar) {
      for (const [image, x, width] of [[aeaBrand, MARGIN + 155, 142], [homestarBrand, PAGE_WIDTH - MARGIN - 138, 138]]) {
        if (!image) continue;
        const isHomeStar = image === homestarBrand;
        const scale = isHomeStar ? width / image.width : Math.min(width / image.width, 50 / image.height);
        const boxY = PAGE_HEIGHT - 56;
        // Frame the supplied logo's white margins without changing its source bytes.
        if (isHomeStar) page.pushOperators(pushGraphicsState(), rectangle(x, boxY, width, 50), clip(), endPath());
        page.drawImage(image, { x, y: boxY + (50 - image.height * scale) / 2, width: image.width * scale, height: image.height * scale });
        if (isHomeStar) page.pushOperators(popGraphicsState());
      }
      if (!aeaBrand) page.drawText("Australian Energy Assessments", { x: MARGIN + 138, y: PAGE_HEIGHT - 39, font: bold, size: 8.5, color: palette.ink });
      if (!homestarBrand) page.drawText("HomeStar Upgrades", { x: PAGE_WIDTH - MARGIN - 125, y: PAGE_HEIGHT - 39, font: bold, size: 10, color: palette.ink });
    } else page.drawText("PROPERTY ASSESSMENTS", { x: MARGIN + 91, y: PAGE_HEIGHT - 38, font: regular, size: 7, color: palette.muted });
    if (snapshot.preview === true) page.drawText("SAMPLE | NOT ISSUED", { x: PAGE_WIDTH - MARGIN - 96, y: PAGE_HEIGHT - (branding.homestar ? 68 : 38), size: 6.8, font: bold, color: palette.warning });
    y = PAGE_HEIGHT - (branding.homestar ? 91 : 76);
  }

  function ensure(height) {
    if (!page || y - height < 56) addPage();
  }

  function text(value, options = {}) {
    const font = options.bold ? bold : regular;
    const size = options.size || 9.3;
    const width = options.width || CONTENT_WIDTH;
    const x = options.x ?? MARGIN;
    const lineHeight = options.lineHeight || size * 1.35;
    const lines = wrap(font, value, size, width);
    for (const line of lines) {
      ensure(lineHeight + 2);
      if (line) page.drawText(line, { x, y: y - size, size, font, color: options.color || palette.ink });
      y -= lineHeight;
    }
    if (options.after) {
      ensure(options.after);
      y -= options.after;
    }
    return lines.length * lineHeight;
  }

  function rule(gap = 10) {
    ensure(gap * 2 + 1);
    y -= gap;
    page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_WIDTH - MARGIN, y }, thickness: 0.7, color: palette.line });
    y -= gap;
  }

  function kicker(value) {
    text(safe(value).toUpperCase(), { bold: true, size: 7.5, lineHeight: 10, color: palette.primary, after: 8 });
  }

  function heading(kickerText, value, description = "") {
    ensure(description ? 94 : 70);
    y -= 10;
    kicker(kickerText);
    text(value, { bold: true, size: 18, lineHeight: 24, after: 10 });
    if (description) text(description, { size: 8.8, lineHeight: 12, color: palette.muted, after: 8 });
  }

  function keyValue(key, value, options = {}) {
    const printable = typeof value === "boolean" ? (value ? "Yes" : "No") : safe(value);
    if (!printable) return;
    const keyWidth = options.keyWidth || 145;
    const size = options.size || 8.6;
    const keyLines = wrap(regular, safe(key), 8.2, keyWidth - 8);
    const valueLines = wrap(regular, printable, size, CONTENT_WIDTH - keyWidth - 8);
    const lineCount = Math.max(keyLines.length, valueLines.length);
    const rowHeight = lineCount * 13 + 5;
    if (rowHeight <= PAGE_HEIGHT - 132) ensure(rowHeight + 2);
    for (let index = 0; index < lineCount; index += 1) {
      ensure(15);
      if (keyLines[index]) page.drawText(keyLines[index], { x: MARGIN, y: y - 8.6, font: regular, size: 8.2, color: palette.muted });
      if (valueLines[index]) page.drawText(valueLines[index], { x: MARGIN + keyWidth, y: y - size, font: regular, size, color: palette.ink });
      y -= 13;
    }
    y -= 5;
  }

  function badge(value, tone = "primary") {
    const printable = safe(value);
    const fontSize = 7.4;
    const available = CONTENT_WIDTH - 16;
    const lines = wrap(bold, printable, fontSize, available);
    const width = Math.min(CONTENT_WIDTH, Math.max(...lines.map((line) => bold.widthOfTextAtSize(line, fontSize))) + 16);
    const height = 20 + (lines.length - 1) * 11;
    ensure(height + 3);
    const color = tone === "danger" ? palette.danger : tone === "warning" ? palette.warning : palette.primary;
    page.drawRectangle({ x: MARGIN, y: y - height, width, height, color, opacity: 0.12 });
    lines.forEach((line, index) => page.drawText(line, { x: MARGIN + 8, y: y - 13 - index * 11, font: bold, size: fontSize, color }));
    y -= height + 10;
  }

  const embeddedEvidence = new Map();

  async function embedEvidence(entry) {
    if (embeddedEvidence.has(entry.id)) return embeddedEvidence.get(entry.id);
    const asset = evidenceAssets[entry.id];
    if (!asset?.bytes) return null;
    try {
      const contentType = String(asset.contentType).toLowerCase();
      if (!rentalImageWithinReportLimit(asset.bytes, contentType)) return null;
      const image = contentType === "image/png"
        ? await pdf.embedPng(asset.bytes)
        : contentType === "image/jpeg"
          ? await pdf.embedJpg(asset.bytes)
          : null;
      if (image) embeddedEvidence.set(entry.id, image);
      return image;
    } catch {
      return null;
    }
    return null;
  }

  async function evidenceBlock(entries) {
    if (!entries.length) return;
    const printed = entries.filter((entry) => renderedEvidence.has(entry.id));
    if (printed.length) text(`Evidence: ${printed.map((entry) => `${evidenceReferences.get(entry.id)} (page ${renderedEvidence.get(entry.id)})`).join(", ")}`, { size: 8, color: palette.muted, after: 5 });
    entries = entries.filter((entry) => !renderedEvidence.has(entry.id));
    if (!entries.length) return;
    ensure(217);
    text("Evidence", { bold: true, size: 8.2, color: palette.primary, after: 4 });
    const columnWidth = (CONTENT_WIDTH - 14) / 2;
    for (let offset = 0; offset < entries.length; offset += 2) {
      const row = entries.slice(offset, offset + 2);
      const images = await Promise.all(row.map(embedEvidence));
      const captions = row.map((entry) => {
        const standard = itemStandards.get(entry.itemId);
        const purpose = entry.purpose && entry.purpose !== standard ? entry.purpose : "";
        const caption = standard
          ? [purpose, `Assessed standard: ${standard}`].filter(Boolean).join(" | ")
          : entry.purpose || entry.caption || entry.fileName || "Evidence";
        const lines = wrap(regular, evidenceReferences.get(entry.id) + " | " + safe(caption), 7.8, columnWidth);
        return standard ? lines : lines.slice(0, 3);
      });
      const rowHeight = 168 + Math.max(...captions.map((lines) => lines.length)) * 10;
      ensure(rowHeight);
      const top = y;
      for (let column = 0; column < row.length; column += 1) {
        const entry = row[column];
        const image = images[column];
        const x = MARGIN + column * (columnWidth + 14);
        page.drawRectangle({ x, y: top - 145, width: columnWidth, height: 145, color: palette.soft });
        if (image) {
          const scale = Math.min(columnWidth / image.width, 145 / image.height);
          const width = image.width * scale;
          const height = image.height * scale;
          page.drawImage(image, { x: x + (columnWidth - width) / 2, y: top - 145 + (145 - height) / 2, width, height });
        } else {
          page.drawText(evidenceAssets[entry.id]?.bytes ? "Evidence attached to this PDF" : "Evidence file indexed", { x: x + 12, y: top - 82, font: regular, size: 8, color: palette.muted });
        }
        renderedEvidence.set(entry.id, pages.length);
        const lines = captions[column];
        for (let line = 0; line < lines.length; line += 1) page.drawText(lines[line], { x, y: top - 159 - line * 10, font: regular, size: 7.8, color: palette.muted });
      }
      y = top - rowHeight;
    }
  }

  async function evidenceGallery() {
    const gap = 14;
    const cardWidth = (CONTENT_WIDTH - gap) / 2;
    const innerWidth = cardWidth - 16;
    const imageHeight = 165;
    let galleryBodyTop = 0;
    const startGalleryPage = (continued = false) => {
      addPage();
      kicker("Photographic evidence");
      text(continued ? "Photo register | continued" : "Photo register", { bold: true, size: 18, lineHeight: 24, after: 6 });
      if (!continued) text("Match each E-number to the assessment. Photos, captions and capture details are kept together. Other file formats are included as PDF attachments.", { size: 8.3, lineHeight: 11, color: palette.muted, after: 8 });
      galleryBodyTop = y;
    };
    const cards = (snapshot.evidence || []).map((entry) => {
      const lines = [];
      const addLines = (value, options = {}) => {
        if (!value) return;
        const font = options.bold ? bold : regular;
        const size = options.size || 7;
        for (const line of wrap(font, value, size, innerWidth)) lines.push({ value: line, font, size, height: options.height || 9, color: options.bold ? palette.ink : palette.muted });
      };
      const standard = itemStandards.get(entry.itemId);
      addLines(standard ? `Assessed standard: ${standard}` : entry.purpose || entry.caption || "Assessment evidence", { bold: true, size: 8.2, height: 10.5 });
      if (standard && entry.purpose && entry.purpose !== standard) addLines(`Purpose: ${entry.purpose}`);
      if ((standard || entry.purpose) && entry.caption && entry.caption !== standard && entry.caption !== entry.purpose) {
        addLines(`Captured caption: ${entry.caption}`);
      }
      addLines(`File: ${entry.fileName || "Evidence file"} | ${entry.contentType || "Unknown format"}`, { size: 6.5, height: 8 });
      const uploadedPhoto = entry.contentType?.startsWith("image/")
        && ["native_file_upload", "web_file_upload"].includes(entry.capture?.source);
      if (entry.capture?.capturedAtUtc) {
        const label = uploadedPhoto ? "Photo added from device" : entry.capture.source === "in_app_camera" ? "Captured" : "Added";
        addLines(`${label}: ${dateTime(entry.capture.capturedAtUtc)}`);
      }
      if (entry.capture?.locationCaptured) {
        addLines(`${uploadedPhoto ? "GPS when added" : "Device-reported GPS"}: ${Number(entry.capture.latitude).toFixed(6)}, ${Number(entry.capture.longitude).toFixed(6)}`);
        addLines(`Reported accuracy: ${Math.round(Number(entry.capture.accuracyMetres))} metres`);
      }
      if (entry.originalSha256) addLines(`SHA-256: ${entry.originalSha256}`, { size: 6.3, height: 8 });
      return { entry, lines };
    });
    startGalleryPage();
    if (!cards.length) text("No evidence files were recorded for this assessment.", { size: 9 });
    for (let offset = 0; offset < cards.length; offset += 2) {
      const row = cards.slice(offset, offset + 2);
      const images = await Promise.all(row.map((card) => embedEvidence(card.entry)));
      // Long captions continue explicitly instead of being clipped or running through the footer.
      let continuation = false;
      while (row.some((card) => card.lines.length)) {
        const fixedHeight = continuation ? 30 : imageHeight + 36;
        const fullHeight = fixedHeight + Math.max(...row.map((card) => card.lines.reduce((sum, line) => sum + line.height, 0)));
        if (y < galleryBodyTop && y - Math.min(fullHeight, PAGE_HEIGHT - 178) < 56) startGalleryPage(true);
        const available = y - 56 - fixedHeight;
        const chunks = row.map((card) => {
          const chunk = [];
          let height = 0;
          while (card.lines.length && height + card.lines[0].height <= available) {
            const line = card.lines.shift();
            chunk.push(line);
            height += line.height;
          }
          return { chunk, height };
        });
        const rowHeight = fixedHeight + Math.max(...chunks.map((chunk) => chunk.height));
        const top = y;
        for (let column = 0; column < row.length; column += 1) {
          const { entry } = row[column];
          if (continuation && !chunks[column].chunk.length) continue;
          const x = MARGIN + column * (cardWidth + gap);
          page.drawRectangle({ x, y: top - rowHeight, width: cardWidth, height: rowHeight, color: palette.soft, borderColor: palette.line, borderWidth: 0.6 });
          page.drawText(`${evidenceReferences.get(entry.id)}${continuation ? " | details continued" : ""}`, { x: x + 8, y: top - 14, font: bold, size: 8.2, color: palette.primary });
          if (!continuation && renderedEvidence.has(entry.id)) page.drawText(`Assessment page ${renderedEvidence.get(entry.id)}`, { x: x + cardWidth - 86, y: top - 14, font: regular, size: 6.5, color: palette.muted });
          if (!continuation) {
            const image = images[column];
            const imageBottom = top - 22 - imageHeight;
            page.drawRectangle({ x: x + 8, y: imageBottom, width: innerWidth, height: imageHeight, color: palette.background });
            if (image) {
              const scale = Math.min(innerWidth / image.width, imageHeight / image.height);
              page.drawImage(image, { x: x + 8 + (innerWidth - image.width * scale) / 2, y: imageBottom + (imageHeight - image.height * scale) / 2, width: image.width * scale, height: image.height * scale });
            } else {
              const message = evidenceAssets[entry.id]?.bytes ? "Open the file in PDF attachments" : "Preview unavailable; file not supplied";
              page.drawText(message, { x: x + 15, y: imageBottom + imageHeight / 2, font: regular, size: 7.5, color: palette.muted });
            }
          }
          let lineY = top - fixedHeight + 10;
          for (const line of chunks[column].chunk) {
            page.drawText(line.value, { x: x + 8, y: lineY - line.size, font: line.font, size: line.size, color: line.color });
            lineY -= line.height;
          }
        }
        y = top - rowHeight - gap;
        continuation = true;
      }
    }
  }

  for (const [entryIndex, entry] of (snapshot.evidence || []).entries()) {
    const asset = evidenceAssets[entry.id];
    if (!asset?.bytes || await embedEvidence(entry)) continue;
    const attachmentName = `${String(entryIndex + 1).padStart(3, "0")}-${safe(entry.fileName || `evidence-${entry.id}`)}`;
    await pdf.attach(asset.bytes, attachmentName, {
      mimeType: safe(asset.contentType || entry.contentType || "application/octet-stream"),
      description: safe([entry.caption, entry.purpose && entry.purpose !== entry.caption ? entry.purpose : ""].filter(Boolean).join(" | ") || "Rental assessment evidence"),
      creationDate: new Date(snapshot.report.issuedAt),
      modificationDate: new Date(snapshot.report.issuedAt),
    });
  }

  addPage();
  kicker("Property condition + upgrade planning");
  text("Rental assessment", { bold: true, size: 32, lineHeight: 40, after: 12 });
  text(snapshot.property.address, { bold: true, size: 16, lineHeight: 20, width: CONTENT_WIDTH, after: 12 });
  text(snapshot.inspection?.title || "Victorian rental minimum standards assessment", { size: 9, lineHeight: 13, color: palette.muted, after: 18 });
  text(rentalReportScopeText(snapshot), { size: 9, lineHeight: 13, after: 12 });
  const assessmentDate = snapshot.inspection?.assessmentDate || snapshot.report.issuedAt;
  keyValue("Assessment completed", assessmentDate.length === 10 ? dateOnly(assessmentDate) : dateTime(assessmentDate));
  if (snapshot.report.assessmentCorrection || snapshot.report.answerCorrection) {
    keyValue("Revision completed", dateTime(snapshot.report.issuedAt));
  }
  keyValue("Prepared by", brief(snapshot.issuer?.name, 85));
  keyValue("Assessment provider", branding.issuerLabel);
  if (branding.homestar) keyValue("Commissioned by", branding.commissionerLabel);
  keyValue("Report reference", `${snapshot.report.number}   /   V${snapshot.report.revision || 1}`);
  if (snapshot.report.assessmentCorrection) {
    const correction = snapshot.report.assessmentCorrection;
    const reason = safe(correction.reason).trim();
    text(`Corrected assessment issued ${dateTime(snapshot.report.issuedAt)}. This revision corrects ${safe(correction.sourceReportNumber)}. The original report is retained.${reason ? ` Reason: ${reason}` : ""}`, { size: 8.5, lineHeight: 12, after: 8 });
  }
  if (snapshot.report.answerCorrection) {
    const correction = snapshot.report.answerCorrection;
    text(`Owner correction: Cooling access changed from ${correction.fromValue} to ${correction.toValue} on ${dateTime(correction.correctedAt)}. The original ${correction.sourceReportNumber} is retained.`, { size: 8.5, lineHeight: 12, after: 8 });
  }
  keyValue("Prepared for", brief(snapshot.property?.customerName, 85));
  keyValue("New energy standards begin", "1 March 2027; draughtproofing from 1 July 2027");
  rule(7);
  heading("At a glance", "Work to arrange");
  for (const finding of reportFindings.slice(0, 3)) keyValue(brief(workArea(finding), 35), brief(finding.title));
  if (reportFindings.length > 3) text(`Plus ${reportFindings.length - 3} further scopes in the work details.`, { size: 8.5, color: palette.muted, after: 6 });
  if (!reportFindings.length) text("No current work scopes recorded.", { size: 9, after: 6 });
  if (historicalFindings.length) text(`${historicalFindings.length} earlier ${historicalFindings.length === 1 ? "finding is" : "findings are"} retained in the history. They are not counted as current or marked resolved.`, { size: 8.5, lineHeight: 12, color: palette.muted, after: 6 });
  heading("For owners and agents", "Next steps");
  const urgent = reportFindings.filter((finding) => ["immediate_safety_risk", "urgent"].includes(finding.severity));
  const earlierUrgent = historicalFindings.some((finding) => ["immediate_safety_risk", "urgent"].includes(finding.severity));
  text(urgent.length ? "Urgent attention: " + urgent.slice(0, 2).map((finding) => brief(finding.title, 90)).join("; ") + ". See the work details for immediate actions." : earlierUrgent ? "An earlier urgent finding remains in the history. Its resolution is not confirmed in this report." : "No immediate or urgent safety finding is recorded in the current assessment. Review the work details and limitations.", { size: 9.2, lineHeight: 14, after: 9 });
  text(branding.nextSteps, { size: 9.2, lineHeight: 14, after: 10 });
  if (allItems.some((item) => item.readiness)) text("Planning findings do not establish non-compliance today.", { size: 8.5, color: palette.muted, after: 8 });
  const limitation = snapshot.inspection?.applicabilityLimitation;
  if (limitation) { badge("Applicable minimum standards not assessed", "warning"); text(limitation, { size: 8.5, lineHeight: 12, after: 5 }); }
  addPage();
  sectionLinks.push(["Summary", page]);
  heading("01 / Simple compliance summary", "Current assessment at a glance", "Each result applies to the recorded checks and accessible areas. A positive result is not a whole-property compliance certificate. Missing checks, unknown ratings and access limits still need follow-up.");
  const currentGroups = summaryModules.flatMap(({ module, groups }) => groups.current.map((section) => ({ module, section })));
  if (!currentGroups.length) text("Current minimum standards were outside this assessment. See the energy-readiness summary and any separately completed safety modules.", { size: 9, after: 10 });
  for (const { module, section } of currentGroups) {
    const result = rentalReportSectionResult(section, { moduleKey: module.key, applicabilityLimitation: module.key === "minimum_standards" ? snapshot.inspection?.applicabilityLimitation : undefined });
    keyValue(section.heading, result.label, { keyWidth: 298, size: 8.5 });
  }
  text("The detailed assessment later in this report explains each standard and preserves every recorded answer, comment and evidence reference.", { size: 8.5, lineHeight: 12, color: palette.muted, after: 8 });
  text("This report records the assessed conditions at the inspection date. It is not a blanket compliance certificate. Separate electrical, gas and smoke-alarm records apply only where included and authenticated. Contractors remain responsible for defining the work, compliant design and installation.", { size: 8, lineHeight: 11, color: palette.muted });

  addPage();
  sectionLinks.push(["2027 standards", page]);
  heading("02 / Minimum energy efficiency standards (MEES)", "2027 energy standards", "The first changes begin on 1 March 2027. Draughtproofing begins on 1 July 2027. Each requirement has its own trigger. Future upgrade planning does not by itself mean the property fails today's rules.");
  const futureGroups = summaryModules.flatMap(({ module, groups }) => groups.future.map((section) => ({ module, section })));
  if (!futureGroups.length) text("Energy readiness was not assessed in this report. These dates are provided for planning and do not add results to the recorded assessment.", { size: 9, lineHeight: 13 });
  for (const { module, section } of futureGroups) {
    const result = rentalReportSectionResult(section, { moduleKey: module.key, applicabilityLimitation: snapshot.inspection?.applicabilityLimitation });
    ensure(95);
    keyValue(section.heading, result.label, { keyWidth: 298, size: 8.5 });
    const triggers = [...new Set(section.items.map((item) => item.trigger).filter(Boolean))];
    if (triggers.length) text(triggers.join(". "), { size: 8, lineHeight: 11, color: palette.muted, after: 8 });
    rule(4);
  }
  text("Cooling has a further deadline of 1 July 2030. Applicable exceptions need supporting evidence. Review the detailed checks for the requirement, recorded result and any unresolved questions.", { size: 8.5, lineHeight: 12, color: palette.muted, after: 8 });

  addPage();
  sectionLinks.push(["Quoting", page]);
  heading("03 / Technical details", "Observations for quoting", "Recorded measurements, observations and geotagged photos help owners, agents and contractors plan the work and prepare remote quotes. Missing information remains marked as not recorded. Contractors must confirm the final design and scope.");
  if (!reportFindings.length) {
    badge("No current work scopes recorded");
  }
  const byWorkArea = (a, b) => workArea(a).localeCompare(workArea(b));
  const orderedFindings = [...reportFindings].sort(byWorkArea).concat([...historicalFindings].sort(byWorkArea));
  let previousArea = "";
  for (let index = 0; index < orderedFindings.length; index += 1) {
    const finding = orderedFindings[index];
    const historical = isHistoricalFinding(finding);
    if (historical && index === reportFindings.length) {
      ensure(150);
      heading("Assessment history", "Earlier observations", "Retained from earlier item or room checks. These findings are excluded from the current dwelling counts and work list. Their recorded status is preserved; no resolution is implied.");
      previousArea = "";
    }
    const area = workArea(finding);
    if (area !== previousArea) {
      ensure(260);
      text(area, { bold: true, size: 15, lineHeight: 20, after: 10 });
      previousArea = area;
    }
    ensure(95);
    const tone = finding.severity === "immediate_safety_risk" ? "danger" : ["urgent", "required"].includes(finding.severity) ? "warning" : "primary";
    badge(`ITEM ${String(index + 1).padStart(2, "0")} | ${historical ? "Earlier observation | Recorded " : ""}${label(finding.severity)}`, tone);
    text(finding.title, { bold: true, size: 11, lineHeight: 15, after: 3 });
    keyValue(historical ? "Recorded status" : "Status", label(finding.status));
    keyValue("Location", finding.locationLabel);
    keyValue("Finding", finding.description);
    if (finding.recommendedAction && finding.recommendedAction !== finding.scopeSummary) keyValue("Recommended action", finding.recommendedAction);
    keyValue("Work required", finding.scopeSummary);
    const quotation = rentalQuotation(finding.details?.quotation);
    for (const field of RENTAL_QUOTATION_FIELDS) keyValue(field.label, quotation[field.key]);
    const assessedItem = allItems.find((item) => item.id === finding.itemId);
    const legacyValues = new Set(Object.values(quotation).map((value) => safe(value).trim()).filter(Boolean));
    for (const [key, value] of rentalReportObservationEntries(assessedItem)) {
      const printable = typeof value === "boolean" ? (value ? "Yes" : "No") : safe(value);
      if (Object.hasOwn(RENTAL_OBSERVATION_NUMBER_FIELDS, key) || !legacyValues.has(printable.trim())) keyValue(rentalObservationResponseLabel(key, assessedItem?.checkKey, assessedItem?.responseLabels), printable);
    }
    if (assessedItem?.trigger) keyValue("Future requirement trigger", assessedItem.trigger);
    if (Number(finding.quantityMilli) > 0) keyValue("Quantity", `${Number(finding.quantityMilli) / 1000} ${finding.unitLabel || "each"}`);
    keyValue("Reference", finding.standardReference);
    if (finding.severity === "immediate_safety_risk") {
      keyValue("Immediate action", finding.details?.immediateAction);
      keyValue("Responsible people notified", finding.details?.responsiblePeopleNotified === true ? "Yes" : "No");
      keyValue("Notification", [finding.details?.notificationRecipient, finding.details?.notificationTime].filter(Boolean).join(" | "));
    }
    await evidenceBlock(findingEvidence(finding));
    rule(8);
  }
  if (resolvedFindings.length) {
    rule(12);
    text("Resolved finding history", { bold: true, size: 13, lineHeight: 17, color: palette.primary, after: 4 });
    text("These findings were recorded earlier in the assessment and marked compliant or resolved before issue.", { size: 8.7, lineHeight: 12, color: palette.muted, after: 8 });
    for (const [index, finding] of resolvedFindings.entries()) {
      badge(`ITEM ${String(orderedFindings.length + index + 1).padStart(2, "0")} | Resolved finding`);
      text(finding.title, { bold: true, size: 10, lineHeight: 14, after: 3 });
      keyValue("Category", label(finding.category));
      keyValue("Location", finding.locationLabel);
      keyValue("History", finding.description);
      keyValue("Reference", finding.standardReference);
      rule(7);
    }
  }

  addPage();
  sectionLinks.push(["Checks", page]);
  heading("04 / Complete issued record", "Detailed assessment", "The following sections record the standard, the assessor's answer, comments and measurements. Photo evidence and its capture location remain linked to the check they support.");
  for (const { module: assessmentModule, groups } of summaryModules) {
    ensure(280);
    heading(assessmentModule.required ? "Included module" : "Optional module", assessmentModule.title, assessmentModule.key === "minimum_standards" ? rentalReportScopeText(assessmentModule) : assessmentModule.reportBoundary);
    badge(`Completed | ${assessmentModule.completedAt ? dateTime(assessmentModule.completedAt) : "Recorded"}`);
    if (assessmentModule.credential && Object.keys(assessmentModule.credential).length) {
      keyValue("Assessor", assessmentModule.credential.assessorName || snapshot.issuer?.name);
      if (assessmentModule.credential.credentialName || assessmentModule.credential.credentialType || assessmentModule.credential.credentialNumber) keyValue("Credential", [assessmentModule.credential.credentialName || assessmentModule.credential.credentialType, assessmentModule.credential.credentialNumber].filter(Boolean).join(" | "));
      keyValue("Issuer / jurisdiction", [assessmentModule.credential.issuer, assessmentModule.credential.jurisdiction].filter(Boolean).join(" | "));
      if (assessmentModule.credential.expiresAt) keyValue("Credential valid until", dateOnly(assessmentModule.credential.expiresAt));
      keyValue("Verification", assessmentModule.credential.verificationBasis === "manager_attested_document" ? "Manager-attested credential document" : assessmentModule.credential.verificationBasis === "assigned_team_profile" ? "Assigned assessment team member and final assessment declaration" : "Assessor declaration");
      keyValue("Supporting record", assessmentModule.credential.supportingFileTitle);
    }
    for (const [key, value] of objectEntries(assessmentModule.answers).filter(([key]) => key !== "homeStarCommissioned")) {
      keyValue(label(key), metadataValue(assessmentModule.key, key, value));
    }
    for (const section of [...groups.current, ...groups.future]) {
      ensure(160);
      rule(11);
      if (section.readiness) kicker("2027 energy standards");
      text(section.heading, { bold: true, size: 14, lineHeight: 18, color: palette.primary, after: 3 });
      if (section.summary) text(section.summary, { size: 8.7, lineHeight: 12, color: palette.muted, after: 7 });
      for (const item of section.items || []) {
        ensure(72);
        if (snapshot.preview && previewPages) (previewPages[pages.length - 1] ??= []).push(item.checkKey);
        const tone = item.outcome === "meets" || item.outcome === "not_applicable" ? "primary"
          : item.outcome === "does_not_meet" && !rentalCheckIsReadiness(item, assessmentModule.assessmentScope) ? "danger" : "warning";
        const answer = rentalReportAnswerPresentation(item, { moduleKey: assessmentModule.key, assessmentScope: assessmentModule.assessmentScope,
          applicabilityLimitation: snapshot.inspection?.applicabilityLimitation });
        badge(`${item.historicalObservation ? "Earlier result: " : ""}${answer.label}${item.locationLabel ? ` | ${item.locationLabel}` : ""}`, tone);
        text(item.standardDescription || item.prompt, { bold: true, size: 9.7, lineHeight: 13, after: 3 });
        if (answer.context) keyValue("Assessment context", answer.context);
        if (item.trigger) keyValue("Applies when", item.trigger);
        if (item.locationLabel) keyValue("Location", item.locationLabel);
        if (item.publicNotes) keyValue("Assessor comments", item.publicNotes);
        for (const [key, value] of rentalReportObservationEntries(item)) {
          keyValue(rentalObservationResponseLabel(key, item.checkKey, item.responseLabels), typeof value === "boolean" ? (value ? "Yes" : "No") : value);
          if (snapshot.preview && previewPages && item.responseLabels?.[key]) (previewPages[pages.length - 1] ??= []).push(key);
        }
        const retained = rentalReportRetainedObservationEntries(item);
        if (retained.length) {
          text("Earlier answers retained; these do not apply to the current selection.", { size: 8.3, color: palette.muted });
          for (const [key, value] of retained) keyValue(`Earlier: ${rentalObservationResponseLabel(key, item.checkKey, item.responseLabels)}`, typeof value === "boolean" ? (value ? "Yes" : "No") : value);
        }
        await evidenceBlock((snapshot.evidence || []).filter((entry) => entry.itemId === item.id));
        y -= 4;
      }
    }
  }

  const galleryPage = pages.length;
  await evidenceGallery();
  if (pages[galleryPage]) sectionLinks.push(["Photos", pages[galleryPage]]);
  addPage();
  sectionLinks.push(["Sign-off", page]);
  heading("Issuer declaration", "Assessment authentication");
  keyValue("Business", snapshot.business?.name);
  keyValue("ABN", snapshot.business?.abn);
  keyValue("Business contact", [snapshot.business?.email, snapshot.business?.phone].filter(Boolean).join(" | "));
  keyValue("Business address", snapshot.business?.address);
  keyValue("NEW ENERGY STANDARDS", "1 March 2027; draughtproofing from 1 July 2027");
  keyValue(snapshot.inspection?.assessmentScope === "energy_readiness_2027" ? "FIRST PHASE STARTS" : "Recorded rules version date", dateOnly(snapshot.inspection?.rulesEffectiveFrom));
  keyValue("Issued by", snapshot.issuer?.name);
  keyValue("Role", snapshot.issuer?.role);
  keyValue("Qualification", snapshot.issuer?.qualificationType);
  keyValue("Qualification number", snapshot.issuer?.qualificationNumber);
  keyValue("Declaration", snapshot.issuer?.declaration);
  keyValue("Issued at", dateTime(snapshot.report.issuedAt));
  rule();
  const sourceHeight = (snapshot.sources || []).reduce((height, source) => height + wrap(regular, source.url, 7.2, CONTENT_WIDTH).length * 10 + 25, 70);
  ensure(Math.min(sourceHeight, PAGE_HEIGHT - 132));
  heading("Governing sources", "Rule sources preserved with this report");
  for (const source of snapshot.sources || []) {
    text([source.title, source.version, source.effectiveFrom ? `effective ${dateOnly(source.effectiveFrom)}` : ""].filter(Boolean).join(" | "), { bold: true, size: 7.3, lineHeight: 10 });
    text(source.url, { size: 7.2, lineHeight: 10, color: palette.muted, after: 5 });
  }

  for (let index = 0; index < pages.length; index += 1) {
    if (snapshot.preview && previewPages) previewPages[index] ??= [];
    const footer = pages[index];
    let left = MARGIN;
    for (const [label, target] of sectionLinks) {
      const linkText = label + "  " + (pages.indexOf(target) + 1);
      const width = bold.widthOfTextAtSize(linkText, 8);
      footer.drawText(linkText, { x: left, y: 44, font: bold, size: 8, color: target === footer ? palette.ink : palette.primary });
      const link = pdf.context.obj({ Type: "Annot", Subtype: "Link", Rect: [left - 3, 40, left + width + 3, 54],
        Border: [0, 0, 0], Dest: [target.ref, "Fit"] });
      footer.node.addAnnot(pdf.context.register(link));
      left += width + 19;
    }
    footer.drawLine({ start: { x: MARGIN, y: 38 }, end: { x: PAGE_WIDTH - MARGIN, y: 38 }, thickness: 0.6, color: palette.line });
    footer.drawText(brief(`${snapshot.report.number} | ${snapshot.property.address}`, 100), { x: MARGIN, y: 24, font: regular, size: 6.8, color: palette.muted });
    footer.drawText(`Page ${index + 1} of ${pages.length}`, { x: PAGE_WIDTH - MARGIN - 72, y: 24, font: regular, size: 6.8, color: palette.muted });
  }
  return new Uint8Array(await pdf.save({ useObjectStreams: true }));
}
