import type { AssignedTradeJob, TeamAccess } from "./trade-team-server";
import { jobMemberSql } from "./trade-job-collaboration";
import { tradeFormAttachmentAccessGuard } from "./trade-job-form-attachment-server";
import { containsPrivateData, TradeJobFormError, tradeJobFormProjection } from "./trade-job-forms-server";
import { normalizeTradeFormAnswers, tradeFormCompletion } from "./trade-form-library.mjs";

const sources = {
  business: "SELECT id,work_order_id,firebase_uid owner_uid FROM trade_job_forms",
  safety: "SELECT id,work_order_id,owner_uid FROM trade_safety_checks",
  rental: "SELECT id,work_order_id,firebase_uid owner_uid FROM trade_rental_inspections",
};

export async function completedForm(db: D1Database, owner: string, job: string, id: string, version: number) {
  if (!Number.isSafeInteger(version) || version < 0) throw new TradeJobFormError(400, "Choose a saved report.");
  const row = await db.prepare(`SELECT f.*, r.answers revised_answers, r.completed_at revised_at
    FROM trade_job_forms f LEFT JOIN trade_job_form_revisions r
      ON r.owner_uid=f.firebase_uid AND r.work_order_id=f.work_order_id AND r.form_id=f.id AND r.revision=?
    WHERE f.firebase_uid=? AND f.work_order_id=? AND f.id=? AND f.status='complete'`)
    .bind(version, owner, job, id).first<Record<string, unknown>>();
  if (!row || (version && !row.revised_at)) throw new TradeJobFormError(404, "Report not found.");
  return { ...tradeJobFormProjection({ ...row, answers: row.revised_answers ?? row.answers }),
    amendedAt: String(row.revised_at || ""), amendmentNumber: version };
}

export async function businessReport(db: D1Database, owner: string, job: string, query: URLSearchParams) {
  const form = await completedForm(db, owner, job, query.get("formId") || "", Number(query.get("version")));
  const { renderBusinessForm } = await import("./trade-business-report-pdf");
  const bytes = await renderBusinessForm(form);
  return new Response(new Uint8Array(bytes), { headers: {
    "Content-Type": "application/pdf", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    "Content-Disposition": `attachment; filename="form-${form.id.replace(/[^a-z0-9-]/gi, "")}-v${form.amendmentNumber + 1}.pdf"`,
  } });
}

export async function changeJobForm(db: D1Database, access: TeamAccess, job: AssignedTradeJob, body: Record<string, unknown>) {
  const { action, formKey } = body;
  if (access.supportWorkOrderId || !access.canViewFieldEvidence || !access.canManageFieldEvidence)
    throw new TradeJobFormError(403, "You cannot change this job's forms.");
  if (["cancelled", "imported"].includes(job.stage)) throw new Error("TERMINAL_JOB_LOCKED");
  const match = typeof formKey === "string" && /^(business|safety|rental):([A-Za-z0-9_:-]{1,180})$/.exec(formKey);
  if (!match || typeof formKey !== "string") throw new TradeJobFormError(400, "Choose an attached form.");
  const [, kind, id] = match;
  const source = kind === "business" ? sources.business : kind === "rental" ? sources.rental : sources.safety;
  const actor = tradeFormAttachmentAccessGuard(access);
  const guard = `EXISTS (SELECT 1 FROM trade_work_orders w JOIN (${source}) child
      ON child.owner_uid=w.firebase_uid AND child.work_order_id=w.id
    WHERE w.id=? AND w.firebase_uid=? AND w.revision=? AND child.id=? AND w.partner_type='installer'
      AND w.record_status='active' AND w.stage NOT IN ('imported','cancelled')
      AND (${actor.sql}) AND EXISTS (SELECT 1 FROM trade_team_members m WHERE m.id=? AND m.owner_uid=w.firebase_uid
        AND (m.member_uid=m.owner_uid OR (m.job_scope='team' AND NOT EXISTS (SELECT 1 FROM trade_crew_members c
          WHERE c.owner_uid=m.owner_uid AND c.member_id=m.id)) OR ${jobMemberSql("w","m.id")})))`;
  const args = [job.id, access.ownerUid, job.revision, id, ...actor.values, access.memberId];
  const key = [access.ownerUid, job.id, formKey];
  const now = new Date().toISOString();
  let statement: D1PreparedStatement;
  if (action === "remove") {
    statement = db.prepare(`INSERT OR IGNORE INTO trade_job_form_removals(owner_uid,work_order_id,form_key,actor_uid,removed_at)
      SELECT ?,?,?,?,? WHERE ${guard}`).bind(...key, access.actorUid, now, ...args);
  } else if (action === "restore") {
    statement = db.prepare(`DELETE FROM trade_job_form_removals WHERE owner_uid=? AND work_order_id=? AND form_key=? AND ${guard}`)
      .bind(...key, ...args);
  } else if (action === "revise" && kind === "business" && typeof body.version === "number") {
    const form = await completedForm(db, access.ownerUid, job.id, id, body.version);
    const answers = normalizeTradeFormAnswers(form.template, body.answers);
    if (containsPrivateData(answers, form.template)) throw new TradeJobFormError(400, "Keep contact details out of technical field forms.");
    const validation = tradeFormCompletion(form.template, answers);
    if (!validation.ready) throw new TradeJobFormError(400, `Complete the required fields: ${validation.missing.join(", ")}.`);
    if (JSON.stringify(answers) === JSON.stringify(normalizeTradeFormAnswers(form.template, form.answers)))
      throw new TradeJobFormError(400, "Change an answer before issuing a revision.");
    // The primary key makes a stale revision fail without overwriting the winner or replaying job completion.
    statement = db.prepare(`INSERT OR IGNORE INTO trade_job_form_revisions(owner_uid,work_order_id,form_id,revision,answers,actor_uid,completed_at)
      SELECT ?,?,?,?,?,?,? WHERE ${guard} AND NOT EXISTS (SELECT 1 FROM trade_job_form_removals
        WHERE owner_uid=? AND work_order_id=? AND form_key=?)`)
      .bind(access.ownerUid, job.id, id, body.version + 1, JSON.stringify(answers), access.actorUid, now, ...args, ...key);
  } else throw new TradeJobFormError(400, "Choose a valid form action.");
  const result = await statement.run();
  if (result.meta.changes !== 1) throw new Error("ONLINE_MUTATION_CONFLICT");
}
