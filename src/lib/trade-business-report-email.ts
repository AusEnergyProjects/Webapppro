import { ReminderProviderDeliveryError } from "./service-reminder-delivery";
import { renderBusinessForm } from "./trade-business-report-pdf";
import { sendTradeCustomerEmail } from "./trade-email-server";
import { assertTradeFormAttachmentAccess } from "./trade-job-form-attachment-server";
import { completedForm } from "./trade-job-form-history";
import { TradeJobFormError } from "./trade-job-forms-server";
import { rentalReportDeliveryRecipient } from "./trade-rental-report-email-server";
import { assignedJob, type TeamAccess } from "./trade-team-server";

export async function businessReportRecipient(access: TeamAccess, jobId: string) {
  if (access.supportWorkOrderId || !access.canViewFieldEvidence || !access.canManageFieldEvidence || !access.canRunReports) return;
  // Same active, released CRM customer rule as the rental report.
  return (await rentalReportDeliveryRecipient(access.ownerUid, jobId))?.email;
}

export async function emailBusinessRevision(db: D1Database, access: TeamAccess, jobId: string,
  formId: string, version: number, expectedEmail: string) {
  if (!Number.isSafeInteger(version) || version < 1 || !formId || !expectedEmail)
    throw new TradeJobFormError(400, "Select a revised report and confirm the recipient.");
  const check = async () => {
    const job = await assignedJob(access, jobId);
    if (["cancelled", "imported"].includes(job.stage)) throw new Error("TERMINAL_JOB_LOCKED");
    await assertTradeFormAttachmentAccess(access, db);
    const current = await db.prepare(`SELECT 1 FROM trade_job_form_revisions r
      JOIN trade_team_members member ON member.owner_uid=r.owner_uid AND member.id=? AND member.status='active'
      WHERE r.owner_uid=? AND r.work_order_id=? AND r.form_id=? AND r.revision=?
        AND member.can_run_reports=1 AND NOT EXISTS (SELECT 1 FROM trade_job_form_revisions newer
          WHERE newer.owner_uid=r.owner_uid AND newer.work_order_id=r.work_order_id AND newer.form_id=r.form_id AND newer.revision>r.revision)
        AND NOT EXISTS (SELECT 1 FROM trade_job_form_removals removed WHERE removed.owner_uid=r.owner_uid
          AND removed.work_order_id=r.work_order_id AND removed.form_key='business:'||r.form_id)`)
      .bind(access.memberId, access.ownerUid, jobId, formId, version).first();
    if (!current || await businessReportRecipient(access, jobId) !== expectedEmail)
      throw new TradeJobFormError(409, "The report, your access or the client email changed. Reopen Forms and check the latest version.");
  };
  await check();
  const form = await completedForm(db, access.ownerUid, jobId, formId, version);
  const pdf = await renderBusinessForm(form);
  let binary = "";
  for (let offset = 0; offset < pdf.length; offset += 8192)
    binary += String.fromCharCode(...pdf.subarray(offset, offset + 8192));
  const title = form.templateName.replace(/[\r\n\0]/g, " ").trim() + " V" + (version + 1);
  const attachment = { filename: `form-${formId.replace(/[^a-z0-9-]/gi, "")}-v${version + 1}.pdf`,
    contentType: "application/pdf", content: btoa(binary) };
  try {
    await sendTradeCustomerEmail(access.ownerUid, access.actorUid, {
      channel: "email", recipient: expectedEmail, subject: "Updated report | " + title,
      body: `Please use the attached ${title} in place of the previous version. It includes the original completion and revision dates.`,
      attachments: [attachment], messageType: "business_form_revision", callbackUrl: "",
      idempotencyKey: `business-report:${formId}:v${version + 1}`,
    }, { db, beforeSend: check });
    return { status: "accepted", message: "The revised report was accepted for delivery." };
  } catch (error) {
    if (error instanceof ReminderProviderDeliveryError && error.outcome === "indeterminate")
      return { status: "reconciliation_required", message: "Delivery is unconfirmed. Check sent mail before trying again." };
    throw error;
  }
}
