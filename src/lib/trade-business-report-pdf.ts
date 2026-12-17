import { PDFDocument, rgb, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { visibleTradeFormFields } from "./trade-form-library.mjs";
import { loadCustomerPlanPdfFonts } from "./customer-plan-pdf-fonts";
import type { TradeJobFormProjection } from "./trade-job-forms-server";

export async function renderBusinessForm(form: TradeJobFormProjection & { amendedAt: string; amendmentNumber: number }) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const fonts = await loadCustomerPlanPdfFonts();
  const regular = await pdf.embedFont(fonts.regular, { subset: true });
  const bold = await pdf.embedFont(fonts.bold, { subset: true });
  const date = (value: string) => new Intl.DateTimeFormat("en-AU", { dateStyle: "medium", timeZone: "Australia/Melbourne" }).format(new Date(value));
  pdf.setTitle(form.templateName);
  pdf.setCreationDate(new Date(form.completedAt));
  pdf.setModificationDate(new Date(form.amendedAt || form.completedAt));
  const ink = rgb(.06,.16,.25), teal = rgb(.02,.34,.33);
  let page: PDFPage, y = 0;
  function line(value: string, size = 11, strong = false) {
    const font = strong ? bold : regular;
    function draw(text: string) {
      if (y < (strong ? 90 : 60)) {
        page = pdf.addPage([595,842]);
        page.drawText(`${form.id}     /     ${form.amendmentNumber ? "Revision " + form.amendmentNumber : "Original"}     /     ${pdf.getPageCount()}`,
          { x: 42, y: 28, size: 8, font: regular, color: ink });
        y = 782;
      }
      page.drawText(text, { x: 42, y, font, size, color: strong ? teal : ink });
      y -= size + 5;
    }
    for (const paragraph of value.split(/\r?\n/)) {
      let part = "";
      for (const word of paragraph.split(/\s+/)) {
        const next = part ? part + " " + word : word;
        if (font.widthOfTextAtSize(next, size) <= 510) { part = next; continue; }
        if (part) draw(part);
        part = "";
        for (const char of word) {
          if (font.widthOfTextAtSize(part + char, size) > 510) { draw(part); part = ""; }
          part += char;
        }
      }
      draw(part);
    }
    y -= 4;
  }
  line(form.templateName, 19, true);
  line("Assessment completed   " + date(form.completedAt));
  if (form.amendedAt) line("Revision completed   " + date(form.amendedAt));
  let section = "";
  for (const field of visibleTradeFormFields(form.template, form.answers)) {
    if (field.section && section !== field.section) { section = field.section; y -= 10; line(section, 14, true); }
    line(field.label, 10, true);
    const value = form.answers[field.key];
    line(typeof value === "boolean" ? value ? "Yes" : "No" : String(value || "Not recorded"));
  }
  return pdf.save();
}
