import type { JobFormIndex } from "./trade-job-form-summary";
import type { TeamAccess } from "./trade-team-server";

// The list and editor must select the same draft, including after a correction is withdrawn.
export const latestCorrectionSql = `SELECT * FROM trade_rental_corrections correction WHERE firebase_uid=? AND work_order_id=?
    AND status NOT IN ('withdrawn','superseded') AND (status<>'issued' OR issued_report_id=(SELECT report.id
      FROM trade_rental_reports report WHERE report.inspection_id=correction.source_inspection_id
        AND report.firebase_uid=correction.firebase_uid AND report.status='issued' ORDER BY report.revision DESC LIMIT 1))
    ORDER BY CASE WHEN status='issued' THEN 1 ELSE 0 END, created_at DESC, rowid DESC LIMIT 1`;

type Row = {
  kind: string; safety_kind?: string; id: string; root: string; title: string; reference: string; status: string;
  updated: string; revision: number; amendment: number; parent: string;
};

// Both callers establish job assignment first. Read metadata in a single D1 round trip.
// Never send answers, evidence, customer details, signatures or full templates with the job list.
export async function jobFormIndex(db: D1Database, access: TeamAccess, jobId: string): Promise<JobFormIndex> {
  if (!access.canViewFieldEvidence || (access.supportWorkOrderId && access.supportWorkOrderId !== jobId))
    throw new Error("FIELD_EVIDENCE_VIEW_REQUIRED");
  const scope = (sql: string) => db.prepare(sql).bind(access.ownerUid, jobId);
  const [business, rental, safety, piesa, swms, history, activity] = await db.batch<Row>([
    scope(`SELECT 'business' kind, f.id, f.template_name title, f.status, f.revision,
      COALESCE(r.revision,0) amendment, COALESCE(r.completed_at,NULLIF(f.completed_at,''),f.updated_at) updated
      FROM trade_job_forms f LEFT JOIN trade_job_form_revisions r
        ON r.owner_uid=f.firebase_uid AND r.work_order_id=f.work_order_id AND r.form_id=f.id
        AND r.revision=(SELECT MAX(v.revision) FROM trade_job_form_revisions v
          WHERE v.owner_uid=f.firebase_uid AND v.work_order_id=f.work_order_id AND v.form_id=f.id)
      WHERE f.firebase_uid=? AND f.work_order_id=? ORDER BY f.created_at,f.id`),
    db.prepare(`WITH latest AS (${latestCorrectionSql})
      SELECT 'rental' kind, m.id, i.id root, m.template_name title, m.status, m.revision,
        COALESCE(NULLIF(m.completed_at,''),m.updated_at) updated,
        COALESCE((SELECT MAX(r.revision) FROM trade_rental_reports r WHERE r.inspection_id=i.id AND r.firebase_uid=i.firebase_uid AND r.status='issued'),1)-1 amendment
      FROM trade_rental_inspections i JOIN trade_rental_inspection_modules m
        ON m.inspection_id=i.id AND m.firebase_uid=i.firebase_uid
      WHERE i.firebase_uid=? AND i.work_order_id=? AND NOT EXISTS (SELECT 1 FROM latest)
      UNION ALL SELECT 'rental',m.id,c.source_inspection_id,m.template_name,m.status,m.revision,
        COALESCE(NULLIF(m.completed_at,''),m.updated_at),
        (SELECT r.revision FROM trade_rental_reports r WHERE r.id=c.source_report_id AND r.firebase_uid=c.firebase_uid)
      FROM latest c JOIN trade_rental_correction_modules m ON m.inspection_id=c.id AND m.firebase_uid=c.firebase_uid`)
      .bind(access.ownerUid,jobId,access.ownerUid,jobId),
    scope(`SELECT 'safety' kind,kind safety_kind,id,status,revision,updated_at updated,json_extract(payload,'$.recordNumber') reference,
      json_extract(payload,'$.form.title') title,json_extract(payload,'$.amendment.number') amendment,
      json_extract(payload,'$.amendment.sourceId') parent FROM trade_safety_checks
      WHERE owner_uid=? AND work_order_id=? ORDER BY created_at,id`),
    scope(`SELECT 'piesa' kind,id,status,revision,updated_at updated,json_extract(payload,'$.recordNumber') reference,
      'Pre-installation electrical safety assessment' title FROM trade_veu_electrical_assessments
      WHERE owner_uid=? AND work_order_id=?`),
    scope(`SELECT 'swms' kind,id,template_name title,status,revision,updated_at updated FROM trade_job_swms
      WHERE firebase_uid=? AND work_order_id=?`),
    scope("SELECT form_key id FROM trade_job_form_removals WHERE owner_uid=? AND work_order_id=?"),
    scope("SELECT id FROM trade_work_order_compliance_intents WHERE installer_uid=? AND work_order_id=? AND status IN ('planned','case_linked') LIMIT 1"),
  ]);
  const groups = [business, rental, safety, piesa, swms];
  if ([...groups, history, activity].some(group => !group?.success || !Array.isArray(group.results)))
    throw new Error("FORM_PAYLOAD_UNAVAILABLE");
  const removed = new Set(history.results.map(row => row.id));
  const parents = new Set(safety.results.map(row => row.parent).filter(Boolean));
  const forms = groups.flatMap(group => group.results).map(row => {
    const key = row.kind + ":" + row.id;
    const removalKey = row.root ? "rental:" + row.root : key;
    const source = row.reference || (row.kind === "rental" ? "Rental assessment" :
      row.kind === "swms" ? "Safe work method statement" : "Business form");
    const status = row.kind === "safety" && parents.has(row.id) ? "Previous report"
      : row.kind === "swms" && row.status === "complete" ? "Signed"
      : row.status.charAt(0).toUpperCase() + row.status.slice(1).replaceAll("_", " ");
    return { key, removalKey, safetyKind: row.safety_kind, title: row.title, status, recordedAt: row.updated,
      revision: row.revision, amendmentNumber: row.amendment || 0, removed: removed.has(removalKey),
      versionNumber: (row.amendment || 0) + 1, source };
  });
  return { workOrderId: jobId, forms, hasActivities: activity.results.length > 0,
    canManage: access.canManageFieldEvidence && !access.supportWorkOrderId };
}
