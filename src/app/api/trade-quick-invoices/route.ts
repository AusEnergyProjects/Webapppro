import { getD1 } from "../../../../db";
import { requireAdminJobReadAccess, adminJobReadError, rejectAdminJobMutation } from "@/lib/admin-job-read-access";
import { acceptedInvoiceEmailStatus, retryAcceptedInvoiceEmail } from "@/lib/trade-accepted-invoice-delivery-server";
import { withAccountingDispatch } from "@/lib/trade-accounting-automation-dispatch";
import { mfaErrorResponse, adminJson, cleanAdminText, sameOrigin } from "@/lib/admin-server";
import { publicLeadQuoteAccessFingerprint } from "@/lib/public-lead-quote-workflow.mjs";
import {
  assignedJob,
  canViewQuotes,
  requireInstallerTeamAccess,
  type TeamAccess,
} from "@/lib/trade-team-server";
import {
  buildQuickInvoiceDocumentSnapshot,
  quickInvoiceNumber,
  resolveQuickInvoiceDraft,
  sendQuickInvoiceDelivery,
} from "@/lib/trade-quick-invoice-server";
import { creditTotals, invoiceBalance } from "@/lib/trade-invoice-balance";
import { australiaLocalDateTime } from "@/lib/trade-schedule";
import { invoiceInputAppliesDiscount, lowersAuthoritativeTotal } from "@/lib/trade-discount-permissions";
import {
  buildQuoteInvoiceTemplate,
  type QuoteInvoiceTemplate,
} from "@/lib/trade-quote-invoice-template";

export const runtime = "edge";

type Row = Record<string, unknown>;

function requireInvoiceAccess(access: TeamAccess, manage = false) {
  if (manage ? !access.canManageInvoices && !access.isOwner : !access.canViewInvoices && !access.isOwner) {
    throw new Error(manage ? "QUICK_INVOICE_MANAGEMENT_REQUIRED" : "QUICK_INVOICE_VIEW_REQUIRED");
  }
}

function invoiceAccessPayload(access: TeamAccess) {
  return {
    canManageInvoices: access.isOwner || access.canManageInvoices,
    canViewPriceBook: access.isOwner || access.canViewPriceBook,
    canApplyDiscounts: access.isOwner || access.canApplyDiscounts,
  };
}

function invoiceError(error: unknown) {
  const supportError = adminJobReadError(error); if (supportError) return supportError;
  const mfa = mfaErrorResponse(error);
  if (mfa) return mfa;
  const code = error instanceof Error ? error.message : "";
  if (code === "ACCEPTED_INVOICE_RETRY_UNAVAILABLE") return adminJson({ ok: false, error: "This invoice email cannot be retried safely. Refresh its status and check Sent mail first." }, 409);
  if (code.startsWith("ACCEPTED_INVOICE_PAYMENT_")) return adminJson({ ok: false, error: "The saved invoice payment details need checking before this email can be sent." }, 409);
  if (["ACCEPTED_INVOICE_ACCESS_ENDED", "ACCEPTED_INVOICE_DOCUMENT_INVALID", "ACCEPTED_INVOICE_RECIPIENT_INVALID"].includes(code)) return adminJson({ ok: false, error: "The accepted invoice or customer contact needs checking before this email can be sent." }, 409);
  if (code === "AUTH_REQUIRED") return adminJson({ ok: false, error: "Sign in to continue." }, 401);
  if (code === "JOB_NOT_ASSIGNED") return adminJson({ ok: false, error: "This invoice belongs to a job outside your current access." }, 403);
  if (code === "JOB_NOT_FOUND") return adminJson({ ok: false, error: "The invoice job was not found." }, 404);
  if (["ACCOUNT_INACTIVE", "INSTALLER_ONLY", "FULL_ACCESS_REQUIRED", "TEAM_ACCESS_REQUIRED", "TEAM_ACCESS_RECORD_REQUIRED", "ABN_REVIEW_REQUIRED", "EMAIL_VERIFICATION_REQUIRED"].includes(code)) return adminJson({ ok: false, error: "This installer account does not currently have invoice access." }, 403);
  if (code === "QUICK_INVOICE_VIEW_REQUIRED") return adminJson({ ok: false, error: "Ask the business owner for permission to view invoices." }, 403);
  if (code === "QUICK_INVOICE_MANAGEMENT_REQUIRED") return adminJson({ ok: false, error: "Ask the business owner for permission to manage invoices." }, 403);
  if (code === "QUOTE_VIEW_REQUIRED") return adminJson({ ok: false, error: "You need permission to view quotes before copying one. Start a blank invoice or ask the business owner for quote access." }, 403);
  if (code === "DISCOUNT_REQUIRED") return adminJson({ ok: false, error: "Your team access does not allow discounts, credits or price reductions." }, 403);
  if (code === "PRICE_BOOK_VIEW_REQUIRED") return adminJson({ ok: false, error: "Your team access does not allow saved price-book items." }, 403);
  if (code === "QUICK_INVOICE_NOT_FOUND") return adminJson({ ok: false, error: "Quick invoice not found." }, 404);
  if (code === "QUICK_INVOICE_EXISTS") return adminJson({ ok: false, error: "This job already has a TLink invoice." }, 409);
  if (code === "ACCEPTED_INVOICE_EXISTS") return adminJson({ ok: false, error: "This job already has the invoice created from its accepted quote." }, 409);
  if (code === "QUOTE_INVOICE_SOURCE_UNAVAILABLE") return adminJson({ ok: false, error: "The latest quote cannot be converted automatically. Start a blank invoice instead." }, 409);
  if (code === "QUOTE_INVOICE_SOURCE_CHANGED") return adminJson({ ok: false, error: "The quote changed. Reopen the invoice to use its latest version." }, 409);
  if (code === "QUICK_INVOICE_JOB_NOT_FOUND") return adminJson({ ok: false, error: "Choose an active direct-customer job." }, 404);
  if (code === "QUICK_INVOICE_RECIPIENT_INVALID") return adminJson({ ok: false, error: "Add a valid email to the customer record before sending this invoice." }, 409);
  if (code === "waiting_for_channel") return adminJson({ ok: false, error: "Email delivery is not active yet. The invoice remains saved in the job." }, 503);
  if (code === "QUICK_INVOICE_DELIVERY_FAILED") return adminJson({ ok: false, error: "The invoice remains saved, but the email could not be sent. Try again." }, 502);
  if (code === "QUICK_INVOICE_SENDING") return adminJson({ ok: false, error: "This invoice is already being sent. Reload it before trying again." }, 409);
  if (code === "QUICK_INVOICE_ISSUE_CONFLICT") return adminJson({ ok: false, error: "The email provider accepted this invoice, but its draft changed before issue completed. It was not marked issued. Contact support before retrying." }, 409);
  if (code === "QUICK_INVOICE_CHANGED") return adminJson({ ok: false, error: "This invoice changed in another session. Reload it before saving." }, 409);
  if (code === "QUICK_INVOICE_RECIPIENT_CHANGED") return adminJson({ ok: false, error: "The customer's email changed. Reload the invoice and review the recipient before sending." }, 409);
  if (code === "QUICK_INVOICE_ISSUED") return adminJson({ ok: false, error: "An issued invoice cannot be overwritten. Create a credit instead." }, 409);
  if (code === "QUICK_INVOICE_EXTERNAL_ACTIVITY") return adminJson({ ok: false, error: "This invoice already has accounting activity, so its original totals are locked." }, 409);
  if (code === "QUICK_INVOICE_DOCUMENT_INVALID") return adminJson({ ok: false, error: "This invoice document could not be verified. It has not been sent." }, 409);
  if (code === "QUICK_INVOICE_DOCUMENT_UNAVAILABLE") return adminJson({ ok: false, error: "This historical invoice has no verified issued PDF artifact and cannot be regenerated." }, 409);
  if (code === "INVALID_INVOICE_CREDIT") return adminJson({ ok: false, error: "Add a credit description, reason and valid amount." }, 400);
  if (code === "INVOICE_BALANCE_EXCEEDED") return adminJson({ ok: false, error: "The credit cannot exceed the invoice balance still outstanding." }, 409);
  if (code === "INVOICE_BELOW_PAYMENT") return adminJson({ ok: false, error: "The invoice total cannot be less than money already received. Check the recorded payment before changing the invoice." }, 409);
  if (code === "INVALID_QUICK_INVOICE") return adminJson({ ok: false, error: "Add one to eight valid invoice lines." }, 400);
  return adminJson({ ok: false, error: "The quick invoice request could not be completed." }, 500);
}

function cleanDate(value: unknown) {
  const date = cleanAdminText(value, 10);
  const parsed = new Date(`${date}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date)
    || Number.isNaN(parsed.getTime())
    || parsed.toISOString().slice(0, 10) !== date
  ) throw new Error("INVALID_QUICK_INVOICE");
  return date;
}

async function invoiceRow(ownerUid: string, clause: "id" | "work_order_id", value: string) {
  return getD1().prepare(`SELECT q.*,
      COALESCE((SELECT detail.paid_value_cents FROM trade_crm_job_details detail
        WHERE detail.work_order_id = q.work_order_id AND detail.firebase_uid = q.firebase_uid
          AND detail.crm_customer_id = q.crm_customer_id), 0) paid_value_cents,
      COALESCE((SELECT customer.email FROM trade_crm_customers customer
        WHERE customer.id = q.crm_customer_id AND customer.firebase_uid = q.firebase_uid
          AND customer.record_status = 'active'), '') delivery_email,
      COALESCE((SELECT SUM(credit.total_cents) FROM trade_crm_quick_invoice_credits credit
        WHERE credit.invoice_id = q.id AND credit.status = 'issued'), 0) credited_cents,
      EXISTS(SELECT 1 FROM trade_crm_accounting_documents document WHERE document.firebase_uid = q.firebase_uid
        AND document.work_order_id = q.work_order_id AND document.document_type = 'invoice') accounting_activity
    FROM trade_crm_quick_invoices q WHERE q.${clause} = ? AND q.firebase_uid = ?`)
    .bind(value, ownerUid).first<Row>();
}

async function acceptedInvoiceRow(ownerUid: string, workOrderId: string) {
  return getD1().prepare(`SELECT id, work_order_id, firebase_uid, invoice_number,
      document_label, subtotal_cents, tax_cents, total_cents, due_at,
      status, issue_blocker_code, payment_snapshot_json, document_snapshot_json,
      created_at, updated_at
    FROM trade_crm_accepted_invoices
    WHERE firebase_uid = ? AND work_order_id = ?
    LIMIT 1`)
    .bind(ownerUid, workOrderId)
    .first<Row>();
}

async function latestQuoteInvoiceTemplate(ownerUid: string, workOrderId: string) {
  const db = getD1();
  const source = await db.prepare(`SELECT
      quote.id quote_id, quote.quote_number,
      work.source_type, details.customer_source, details.accepted_disclosure_sha256,
      version.id quote_version_id, version.version_number,
      version.status, version.terms
    FROM trade_crm_quotes quote
    JOIN trade_work_orders work
      ON work.id = quote.work_order_id AND work.firebase_uid = quote.firebase_uid
      AND work.record_status = 'active' AND work.partner_type = 'installer'
    JOIN trade_crm_job_details details
      ON details.work_order_id = quote.work_order_id AND details.firebase_uid = quote.firebase_uid
      AND details.crm_customer_id = quote.crm_customer_id AND details.service_site_id = quote.service_site_id
      AND details.customer_source IN ('trade_owned', 'public_lead_released')
    JOIN trade_crm_customers customer
      ON customer.id = quote.crm_customer_id AND customer.firebase_uid = quote.firebase_uid AND customer.record_status = 'active'
    JOIN trade_crm_service_sites site
      ON site.id = quote.service_site_id AND site.customer_id = customer.id
      AND site.firebase_uid = quote.firebase_uid AND site.record_status = 'active'
    JOIN trade_crm_quote_versions version
      ON version.quote_id = quote.id
      AND version.firebase_uid = quote.firebase_uid
      AND version.version_number = quote.current_version_number
    WHERE quote.work_order_id = ? AND quote.firebase_uid = ?
    LIMIT 1`)
    .bind(workOrderId, ownerUid)
    .first<Row>();
  if (!source) return null;
  if (source.source_type === "public_lead" &&
    (source.customer_source !== "public_lead_released" || !publicLeadQuoteAccessFingerprint(source))) return null;
  const [itemRows, choiceRows] = await Promise.all([
    db.prepare(`SELECT position, quote_choice_id, description, quantity_milli,
        tax_code, subtotal_cents, tax_cents, total_cents
      FROM trade_crm_quote_items
      WHERE quote_version_id = ? AND firebase_uid = ?
      ORDER BY position`)
      .bind(source.quote_version_id, ownerUid)
      .all<Row>(),
    db.prepare(`SELECT id, position, choice_kind, group_key, recommended
      FROM trade_crm_quote_choices
      WHERE quote_version_id = ? AND firebase_uid = ?
      ORDER BY position`)
      .bind(source.quote_version_id, ownerUid)
      .all<Row>(),
  ]);
  return buildQuoteInvoiceTemplate({
    quoteId: String(source.quote_id),
    quoteVersionId: String(source.quote_version_id),
    quoteNumber: String(source.quote_number),
    versionNumber: Number(source.version_number),
    status: String(source.status),
    terms: String(source.terms || ""),
  }, itemRows.results.map((item) => ({
    position: Number(item.position),
    quoteChoiceId: String(item.quote_choice_id || ""),
    description: String(item.description || ""),
    quantityMilli: Number(item.quantity_milli),
    taxCode: String(item.tax_code),
    subtotalCents: Number(item.subtotal_cents),
    taxCents: Number(item.tax_cents),
    totalCents: Number(item.total_cents),
  })), choiceRows.results.map((choice) => ({
    id: String(choice.id),
    position: Number(choice.position),
    kind: String(choice.choice_kind),
    groupKey: String(choice.group_key),
    recommended: Boolean(choice.recommended),
  })));
}

function acceptedInvoicePayload(row: Row) {
  let paymentValue: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(String(row.payment_snapshot_json || "{}"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      paymentValue = parsed as Record<string, unknown>;
    }
  } catch {
    paymentValue = {};
  }
  let documentValue: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(String(row.document_snapshot_json || "{}"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      documentValue = parsed as Record<string, unknown>;
    }
  } catch {
    documentValue = {};
  }
  const status = String(row.status);
  const accountName = cleanAdminText(paymentValue.accountName, 180);
  const bsb = cleanAdminText(paymentValue.bsb, 20);
  const accountNumber = cleanAdminText(paymentValue.accountNumber, 40);
  const payment = status === "issued"
    && paymentValue.available === true
    && paymentValue.method === "bank_transfer"
    && accountName
    && bsb
    && accountNumber
    ? {
        method: "bank_transfer" as const,
        available: true as const,
        accountName,
        bsb,
        accountNumber,
        reference: cleanAdminText(paymentValue.reference, 120),
        terms: cleanAdminText(paymentValue.terms, 20_000),
      }
    : { method: "unavailable" as const, available: false as const };
  return {
    id: String(row.id),
    workOrderId: String(row.work_order_id),
    invoiceNumber: String(row.invoice_number),
    documentLabel: String(row.document_label),
    subtotalCents: Number(row.subtotal_cents),
    taxCents: Number(row.tax_cents),
    totalCents: Number(row.total_cents),
    dueAt: String(row.due_at),
    status,
    issueBlockerCode: String(row.issue_blocker_code || ""),
    payment,
    document: documentValue,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    readOnly: true as const,
    source: "accepted_quote" as const,
  };
}

async function completePayload(row: Row) {
  const db = getD1();
  let snapshot: Awaited<ReturnType<typeof buildQuickInvoiceDocumentSnapshot>> | undefined;
  try {
    snapshot = await buildQuickInvoiceDocumentSnapshot(
      String(row.firebase_uid),
      String(row.id),
    );
  } catch (error) {
    if (
      !(error instanceof Error) ||
      error.message !== "QUICK_INVOICE_DOCUMENT_UNAVAILABLE"
    ) {
      throw error;
    }
  }
  const [creditRows, revisionRows] = await Promise.all([
    db.prepare(`SELECT credit_number, description, subtotal_cents, tax_cents, total_cents, reason, status, created_at
      FROM trade_crm_quick_invoice_credits WHERE invoice_id = ? AND firebase_uid = ? ORDER BY created_at DESC`)
      .bind(row.id, row.firebase_uid).all<Row>(),
    db.prepare(`SELECT revision, subtotal_cents, discount_cents, tax_cents, total_cents, due_at, change_reason, created_at
      FROM trade_crm_quick_invoice_revisions WHERE invoice_id = ? AND firebase_uid = ? ORDER BY revision DESC`)
      .bind(row.id, row.firebase_uid).all<Row>(),
  ]);
  return payload(row, creditRows.results, revisionRows.results, snapshot);
}

function payload(
  row: Row,
  credits: Row[] = [],
  revisions: Row[] = [],
  snapshot?: Awaited<ReturnType<typeof buildQuickInvoiceDocumentSnapshot>>,
) {
  let lines: unknown[] = [];
  try { lines = JSON.parse(String(row.line_items_json || "[]")); }
  catch { lines = []; }
  const balance = invoiceBalance({ totalCents: Number(row.total_cents), creditedCents: Number(row.credited_cents || 0), paidCents: Number(row.paid_value_cents || 0) });
  const deliveryStatus = String(row.delivery_status);
  const correctableDelivery = ["queued", "failed"].includes(deliveryStatus);
  return {
    id: String(row.id), workOrderId: String(row.work_order_id), invoiceNumber: String(row.invoice_number),
    lines, subtotalCents: Number(row.subtotal_cents), discountCents: Number(row.discount_cents || 0),
    taxCents: Number(row.tax_cents), totalCents: Number(row.total_cents),
    dueAt: String(row.due_at), status: String(row.status), deliveryStatus: String(row.delivery_status),
    deliveryEmail: String(row.delivery_email || ""),
    attempts: Number(row.attempts), sentAt: String(row.sent_at), createdAt: String(row.created_at), revision: Number(row.revision || 1),
    creditedCents: balance.creditedCents, paidCents: balance.paidCents, netCents: balance.netCents, outstandingCents: balance.outstandingCents,
    canCorrect: row.status === "draft" && correctableDelivery && !Boolean(row.accounting_activity),
    canDownloadPdf:
      row.status !== "draft" &&
      Boolean(snapshot) &&
      Boolean(row.issued_pdf_object_key) &&
      Boolean(row.issued_pdf_sha256) &&
      Number(row.issued_pdf_size_bytes || 0) > 0,
    document: snapshot ? {
      business: snapshot.business,
      payment: snapshot.payment,
      customer: snapshot.customer,
      site: snapshot.site,
      work: snapshot.work,
    } : null,
    creditBlockedReason: Boolean(row.accounting_activity) ? "A connected accounting draft already uses the current total." : "",
    credits: credits.map((credit) => ({ creditNumber: String(credit.credit_number), description: String(credit.description),
      subtotalCents: Number(credit.subtotal_cents), taxCents: Number(credit.tax_cents), totalCents: Number(credit.total_cents),
      reason: String(credit.reason), status: String(credit.status), createdAt: String(credit.created_at) })),
    revisions: revisions.map((revision) => ({ revision: Number(revision.revision), subtotalCents: Number(revision.subtotal_cents),
      discountCents: Number(revision.discount_cents || 0),
      taxCents: Number(revision.tax_cents), totalCents: Number(revision.total_cents), dueAt: String(revision.due_at),
      reason: String(revision.change_reason), createdAt: String(revision.created_at) })),
  };
}

export async function GET(request: Request) {
  if (!sameOrigin(request)) return adminJson({ ok: false, error: "Request origin was not accepted." }, 403);
  try {
    const access = await requireAdminJobReadAccess(request) ?? await requireInstallerTeamAccess(request);
    requireInvoiceAccess(access);
    const workOrderId = cleanAdminText(new URL(request.url).searchParams.get("workOrderId"), 180);
    if (!workOrderId) return adminJson({ ok: false, error: "Choose a job." }, 400);
    await assignedJob(access, workOrderId);
    const row = await invoiceRow(access.ownerUid, "work_order_id", workOrderId);
    const acceptedRow = row
      ? null
      : await acceptedInvoiceRow(access.ownerUid, workOrderId);
    const quoteTemplate = row || acceptedRow || !canViewQuotes(access)
      ? null
      : await latestQuoteInvoiceTemplate(access.ownerUid, workOrderId);
    return adminJson({ ok: true, access: invoiceAccessPayload(access),
      invoice: row ? await completePayload(row) : null,
      acceptedInvoice: acceptedRow ? { ...acceptedInvoicePayload(acceptedRow),
        delivery: await acceptedInvoiceEmailStatus(getD1(), access.ownerUid, String(acceptedRow.id)) } : null,
      quoteTemplate });
  } catch (error) { return invoiceError(error); }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return adminJson({ ok: false, error: "Request origin was not accepted." }, 403);
  try {
    rejectAdminJobMutation(request);
    const access = await requireInstallerTeamAccess(request);
    requireInvoiceAccess(access, true);
    const body = await request.json().catch(() => ({})) as Row;
    const action = cleanAdminText(body.action, 40);
    if (action === "create_from_quote" && !canViewQuotes(access)) throw new Error("QUOTE_VIEW_REQUIRED");
    const scopedJobId = cleanAdminText(body.workOrderId, 180);
    if (scopedJobId) await assignedJob(access, scopedJobId);
    const db = getD1();
    const now = new Date().toISOString();
    if (action === "retry_accepted_email") {
      if (!scopedJobId) return adminJson({ ok: false, error: "Choose an invoice." }, 400);
      const accepted = await acceptedInvoiceRow(access.ownerUid, scopedJobId);
      if (!accepted) return adminJson({ ok: false, error: "Accepted invoice not found." }, 404);
      await retryAcceptedInvoiceEmail(db, access.ownerUid, String(accepted.id));
      return withAccountingDispatch(adminJson({ ok: true }), String(accepted.id));
    }
    const australiaSydneyToday = australiaLocalDateTime(
      "NSW",
      new Date(now),
    ).slice(0, 10);
    if (action === "create_draft" || action === "create_from_quote") {
      const workOrderId = cleanAdminText(body.workOrderId, 180);
      const job = await db.prepare(`SELECT
          work.id,
          work.work_number,
          details.crm_customer_id,
          details.paid_value_cents
        FROM trade_work_orders work
        JOIN trade_crm_job_details details
          ON details.work_order_id = work.id
          AND details.firebase_uid = work.firebase_uid
        JOIN trade_crm_customers customer
          ON customer.id = details.crm_customer_id
          AND customer.firebase_uid = work.firebase_uid
          AND customer.record_status = 'active'
        WHERE work.id = ?
          AND work.firebase_uid = ?
          AND work.partner_type = 'installer'
          AND work.record_status = 'active'
          AND details.customer_source IN ('trade_owned', 'public_lead_released')
        LIMIT 1`)
        .bind(workOrderId, access.ownerUid)
        .first<Row>();
      if (!job) throw new Error("QUICK_INVOICE_JOB_NOT_FOUND");
      if (await acceptedInvoiceRow(access.ownerUid, workOrderId)) {
        throw new Error("ACCEPTED_INVOICE_EXISTS");
      }
      if (await invoiceRow(access.ownerUid, "work_order_id", workOrderId)) {
        throw new Error("QUICK_INVOICE_EXISTS");
      }
      let quoteTemplate: QuoteInvoiceTemplate | null = null;
      if (action === "create_from_quote") {
        quoteTemplate = await latestQuoteInvoiceTemplate(access.ownerUid, workOrderId);
        if (!quoteTemplate) throw new Error("QUOTE_INVOICE_SOURCE_UNAVAILABLE");
        if (cleanAdminText(body.quoteVersionId, 180) !== quoteTemplate.quoteVersionId) {
          throw new Error("QUOTE_INVOICE_SOURCE_CHANGED");
        }
      }
      if (!quoteTemplate && !access.isOwner && !access.canApplyDiscounts && invoiceInputAppliesDiscount(body.discountCents)) {
        throw new Error("DISCOUNT_REQUIRED");
      }
      const draft = await resolveQuickInvoiceDraft(access.ownerUid,
        quoteTemplate?.lines || body.lines,
        quoteTemplate?.discountCents ?? body.discountCents,
        access.isOwner || access.canViewPriceBook);
      if (draft.totalCents < Number(job.paid_value_cents || 0)) throw new Error("INVOICE_BELOW_PAYMENT");
      const dueAt = cleanDate(body.dueAt);
      if (dueAt < australiaSydneyToday) throw new Error("INVALID_QUICK_INVOICE");
      const invoiceId = crypto.randomUUID();
      const invoiceNumber = quickInvoiceNumber(String(job.work_number));
      const linesJson = JSON.stringify(draft.lines);
      try {
        const results = await db.batch([
          db.prepare(`INSERT INTO trade_crm_quick_invoices
            (id, work_order_id, firebase_uid, crm_customer_id, invoice_number, currency,
             line_items_json, subtotal_cents, discount_cents, tax_cents, total_cents, due_at, status,
             delivery_status, delivery_provider, provider_message_id, consent_confirmed_at,
             attempts, last_error, sent_at, created_by_uid, created_at, updated_at)
            SELECT ?, ?, ?, ?, ?, 'AUD', ?, ?, ?, ?, ?, ?, 'draft', 'queued', 'resend', '',
              '', 0, '', '', ?, ?, ?
            WHERE NOT EXISTS (
              SELECT 1 FROM trade_crm_accepted_invoices accepted
              WHERE accepted.firebase_uid = ? AND accepted.work_order_id = ?
            ) AND EXISTS (
              SELECT 1 FROM trade_crm_job_details details
              WHERE details.work_order_id = ? AND details.firebase_uid = ?
                AND details.crm_customer_id = ? AND details.paid_value_cents <= ?
            )`)
            .bind(
              invoiceId,
              workOrderId,
              access.ownerUid,
              job.crm_customer_id,
              invoiceNumber,
              linesJson,
              draft.subtotalCents,
              draft.discountCents,
              draft.taxCents,
              draft.totalCents,
              dueAt,
              access.actorUid,
              now,
              now,
              access.ownerUid,
              workOrderId,
              workOrderId,
              access.ownerUid,
              job.crm_customer_id,
              draft.totalCents,
            ),
          db.prepare(`INSERT INTO trade_crm_quick_invoice_revisions
            (id, invoice_id, firebase_uid, revision, line_items_json, subtotal_cents,
             discount_cents, tax_cents, total_cents, due_at, change_reason, created_by_uid, created_at)
            SELECT ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, 'Initial invoice snapshot', ?, ?
            WHERE EXISTS (
              SELECT 1 FROM trade_crm_quick_invoices invoice
              WHERE invoice.id = ? AND invoice.firebase_uid = ?
            )`)
            .bind(
              crypto.randomUUID(),
              invoiceId,
              access.ownerUid,
              linesJson,
              draft.subtotalCents,
              draft.discountCents,
              draft.taxCents,
              draft.totalCents,
              dueAt,
              access.actorUid,
              now,
              invoiceId,
              access.ownerUid,
            ),
          db.prepare(`UPDATE trade_crm_job_details
            SET invoiced_value_cents = ?, invoice_status = 'draft',
              payment_due_at = ?, updated_at = ?
            WHERE work_order_id = ? AND firebase_uid = ?
              AND EXISTS (
                SELECT 1 FROM trade_crm_quick_invoices invoice
                WHERE invoice.id = ? AND invoice.firebase_uid = ?
              )`)
            .bind(draft.totalCents, dueAt, now, workOrderId, access.ownerUid, invoiceId, access.ownerUid),
          db.prepare(`INSERT INTO trade_work_order_events
            (id, work_order_id, firebase_uid, event_type, summary, created_at)
            SELECT ?, ?, ?, 'quick_invoice_created', ?, ?
            WHERE EXISTS (
              SELECT 1 FROM trade_crm_quick_invoices invoice
              WHERE invoice.id = ? AND invoice.firebase_uid = ?
            )`)
            .bind(
              crypto.randomUUID(),
              workOrderId,
              access.ownerUid,
              quoteTemplate
                ? `${invoiceNumber} draft created from ${quoteTemplate.quoteNumber} version ${quoteTemplate.versionNumber}.`
                : `${invoiceNumber} draft created from the saved job.`,
              now,
              invoiceId,
              access.ownerUid,
            ),
        ]);
        if (Number(results[0]?.meta.changes || 0) !== 1) {
          if (await acceptedInvoiceRow(access.ownerUid, workOrderId)) throw new Error("ACCEPTED_INVOICE_EXISTS");
          throw new Error("QUICK_INVOICE_CHANGED");
        }
      } catch (error) {
        if (error instanceof Error && error.message === "ACCEPTED_INVOICE_EXISTS") throw error;
        if (String(error).includes("UNIQUE")) throw new Error("QUICK_INVOICE_EXISTS");
        throw error;
      }
      await buildQuickInvoiceDocumentSnapshot(access.ownerUid, invoiceId, {
        forceDraftRefresh: true,
      });
      const created = await invoiceRow(access.ownerUid, "id", invoiceId);
      return adminJson({
        ok: true,
        access: invoiceAccessPayload(access),
        invoice: created ? await completePayload(created) : null,
      }, 201);
    }
    const invoiceId = cleanAdminText(body.invoiceId, 180);
    const current = await invoiceRow(access.ownerUid, "id", invoiceId);
    if (!current) throw new Error("QUICK_INVOICE_NOT_FOUND");
    await assignedJob(access, String(current.work_order_id));
    if (action === "retry_delivery") {
      if (body.expectedRevision !== undefined && Number(body.expectedRevision) !== Number(current.revision || 1)) throw new Error("QUICK_INVOICE_CHANGED");
      if (body.consentConfirmed !== true) return adminJson({ ok: false, error: "Confirm the customer asked to receive this invoice." }, 400);
      await sendQuickInvoiceDelivery({ invoiceId, ownerUid: access.ownerUid, actorUid: access.actorUid, origin: new URL(request.url).origin,
        expectedRevision: body.expectedRevision === undefined ? Number(current.revision || 1) : Number(body.expectedRevision),
        expectedRecipient: body.expectedRecipient === undefined ? undefined : cleanAdminText(body.expectedRecipient, 254) });
    } else if (action === "correct_draft") {
      if (
        current.status === "draft" &&
        current.delivery_status === "sending"
      ) {
        throw new Error("QUICK_INVOICE_SENDING");
      }
      if (
        current.status !== "draft" ||
        !["queued", "failed"].includes(String(current.delivery_status))
      ) throw new Error("QUICK_INVOICE_ISSUED");
      if (Boolean(current.accounting_activity)) throw new Error("QUICK_INVOICE_EXTERNAL_ACTIVITY");
      if (Number(body.expectedRevision) !== Number(current.revision || 1)) throw new Error("QUICK_INVOICE_CHANGED");
      const draft = await resolveQuickInvoiceDraft(access.ownerUid, body.lines, body.discountCents,
        access.isOwner || access.canViewPriceBook);
      if (draft.totalCents < Number(current.paid_value_cents || 0)) throw new Error("INVOICE_BELOW_PAYMENT");
      if (!access.isOwner && !access.canApplyDiscounts
        && (draft.discountCents > Number(current.discount_cents || 0)
          || lowersAuthoritativeTotal(draft.totalCents, current.total_cents))) {
        throw new Error("DISCOUNT_REQUIRED");
      }
      const dueAt = cleanDate(body.dueAt);
      if (dueAt < australiaSydneyToday) throw new Error("INVALID_QUICK_INVOICE");
      const reason = cleanAdminText(body.reason, 240) || "Draft invoice corrected before issue";
      const nextRevision = Number(current.revision || 1) + 1;
      const linesJson = JSON.stringify(draft.lines);
      const results = await db.batch([
        db.prepare(`UPDATE trade_crm_quick_invoices SET line_items_json = ?, subtotal_cents = ?, discount_cents = ?, tax_cents = ?, total_cents = ?,
          due_at = ?, revision = ?, document_snapshot_json = '',
          issued_pdf_object_key = '', issued_pdf_sha256 = '',
          issued_pdf_size_bytes = 0, updated_at = ?
          WHERE id = ? AND firebase_uid = ? AND revision = ?
            AND status = 'draft' AND delivery_status IN ('queued', 'failed')
            AND ? >= COALESCE((SELECT d.paid_value_cents FROM trade_crm_job_details d
              WHERE d.work_order_id=trade_crm_quick_invoices.work_order_id
                AND d.firebase_uid=trade_crm_quick_invoices.firebase_uid
                AND d.crm_customer_id=trade_crm_quick_invoices.crm_customer_id), 0)`)
          .bind(linesJson, draft.subtotalCents, draft.discountCents, draft.taxCents, draft.totalCents, dueAt, nextRevision, now,
            invoiceId, access.ownerUid, current.revision, draft.totalCents),
        db.prepare(`INSERT INTO trade_crm_quick_invoice_revisions
          (id, invoice_id, firebase_uid, revision, line_items_json, subtotal_cents, discount_cents, tax_cents, total_cents,
           due_at, change_reason, created_by_uid, created_at, document_snapshot_json)
          SELECT ?, id, firebase_uid, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '' FROM trade_crm_quick_invoices
          WHERE id = ? AND firebase_uid = ? AND revision = ? AND line_items_json = ?`)
          .bind(crypto.randomUUID(), nextRevision, linesJson, draft.subtotalCents, draft.discountCents, draft.taxCents, draft.totalCents,
            dueAt, reason, access.actorUid, now, invoiceId, access.ownerUid, nextRevision, linesJson),
        db.prepare(`UPDATE trade_crm_job_details SET invoiced_value_cents = ?, payment_due_at = ?, updated_at = ?
          WHERE work_order_id = ? AND firebase_uid = ? AND EXISTS
            (SELECT 1 FROM trade_crm_quick_invoices q WHERE q.id = ? AND q.revision = ? AND q.line_items_json = ?)`)
          .bind(draft.totalCents, dueAt, now, current.work_order_id, access.ownerUid, invoiceId, nextRevision, linesJson),
        db.prepare(`INSERT INTO trade_work_order_events (id, work_order_id, firebase_uid, event_type, summary, created_at)
          SELECT ?, ?, ?, 'quick_invoice_corrected', ?, ? WHERE EXISTS
            (SELECT 1 FROM trade_crm_quick_invoices q WHERE q.id = ? AND q.revision = ? AND q.line_items_json = ?)`)
          .bind(crypto.randomUUID(), current.work_order_id, access.ownerUid, `${current.invoice_number} draft corrected before issue.`, now,
            invoiceId, nextRevision, linesJson),
      ]);
      if (!Number(results[0].meta.changes || 0)) throw new Error("QUICK_INVOICE_CHANGED");
      await buildQuickInvoiceDocumentSnapshot(access.ownerUid, invoiceId, {
        forceDraftRefresh: true,
      });
    } else if (action === "issue_credit") {
      if (!access.isOwner && !access.canApplyDiscounts) throw new Error("DISCOUNT_REQUIRED");
      if (!['issued', 'part_credited'].includes(String(current.status))) throw new Error("QUICK_INVOICE_ISSUED");
      if (Boolean(current.accounting_activity)) throw new Error("QUICK_INVOICE_EXTERNAL_ACTIVITY");
      const description = cleanAdminText(body.description, 180);
      const reason = cleanAdminText(body.reason, 500);
      const taxCode = cleanAdminText(body.taxCode, 10) === "none" ? "none" : "gst";
      const totals = creditTotals(Number(body.subtotalCents), taxCode);
      if (!description || reason.length < 3) throw new Error("INVALID_INVOICE_CREDIT");
      const creditId = crypto.randomUUID();
      const creditNumber = `CN-${String(current.invoice_number)}-${creditId.slice(0, 8).toUpperCase()}`;
      const results = await db.batch([
        db.prepare(`INSERT INTO trade_crm_quick_invoice_credits
          (id, invoice_id, work_order_id, firebase_uid, credit_number, description, subtotal_cents, tax_cents,
           total_cents, status, reason, created_by_uid, created_at)
          SELECT ?, q.id, q.work_order_id, q.firebase_uid, ?, ?, ?, ?, ?, 'issued', ?, ?, ?
          FROM trade_crm_quick_invoices q WHERE q.id = ? AND q.firebase_uid = ?
            AND ? <= q.total_cents
              - COALESCE((SELECT SUM(c.total_cents) FROM trade_crm_quick_invoice_credits c WHERE c.invoice_id = q.id AND c.status = 'issued'), 0)
              - COALESCE((SELECT d.paid_value_cents FROM trade_crm_job_details d
                WHERE d.work_order_id=q.work_order_id AND d.firebase_uid=q.firebase_uid AND d.crm_customer_id=q.crm_customer_id), 0)`)
          .bind(creditId, creditNumber, description, totals.subtotalCents, totals.taxCents, totals.totalCents,
            reason, access.actorUid, now, invoiceId, access.ownerUid, totals.totalCents),
        db.prepare(`UPDATE trade_crm_quick_invoices SET status = CASE
            WHEN total_cents - COALESCE((SELECT SUM(c.total_cents) FROM trade_crm_quick_invoice_credits c WHERE c.invoice_id = trade_crm_quick_invoices.id AND c.status = 'issued'), 0) = 0
              THEN 'credited' ELSE 'part_credited' END, updated_at = ?
          WHERE id = ? AND firebase_uid = ? AND EXISTS (SELECT 1 FROM trade_crm_quick_invoice_credits c WHERE c.id = ?)`)
          .bind(now, invoiceId, access.ownerUid, creditId),
        db.prepare(`UPDATE trade_crm_job_details SET
            invoiced_value_cents = (SELECT q.total_cents - COALESCE((SELECT SUM(c.total_cents) FROM trade_crm_quick_invoice_credits c WHERE c.invoice_id = q.id AND c.status = 'issued'), 0)
              FROM trade_crm_quick_invoices q WHERE q.id = ?),
            invoice_status = CASE WHEN (SELECT q.total_cents - COALESCE((SELECT SUM(c.total_cents) FROM trade_crm_quick_invoice_credits c WHERE c.invoice_id = q.id AND c.status = 'issued'), 0)
              FROM trade_crm_quick_invoices q WHERE q.id = ?) = 0 THEN 'credited' ELSE 'part_credited' END, updated_at = ?
          WHERE work_order_id = ? AND firebase_uid = ? AND EXISTS (SELECT 1 FROM trade_crm_quick_invoice_credits c WHERE c.id = ?)`)
          .bind(invoiceId, invoiceId, now, current.work_order_id, access.ownerUid, creditId),
        db.prepare(`INSERT INTO trade_work_order_events (id, work_order_id, firebase_uid, event_type, summary, created_at)
          SELECT ?, ?, ?, 'quick_invoice_credit_issued', ?, ? WHERE EXISTS (SELECT 1 FROM trade_crm_quick_invoice_credits c WHERE c.id = ?)`)
          .bind(crypto.randomUUID(), current.work_order_id, access.ownerUid, `${creditNumber} issued against ${current.invoice_number}.`, now, creditId),
      ]);
      if (!Number(results[0].meta.changes || 0)) throw new Error("INVOICE_BALANCE_EXCEEDED");
    } else return adminJson({ ok: false, error: "Choose an invoice action." }, 400);
    const row = await invoiceRow(access.ownerUid, "id", invoiceId);
    return adminJson({ ok: true, access: invoiceAccessPayload(access),
      invoice: row ? await completePayload(row) : null });
  } catch (error) { return invoiceError(error); }
}
