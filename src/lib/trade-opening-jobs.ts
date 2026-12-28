import { getD1 } from "../../db";
import { jobMemberSql } from "./trade-job-collaboration";
import { tradeJobAuditOutcomeSql, tradeJobLifecycleStatusSql } from "./trade-job-lifecycle";
import { MOBILE_CLIENT_ID_PATTERN, MOBILE_PLATFORMS, mobileErrorResponse, requireRegisteredMobileDevice } from "./trade-mobile-server";
import type { TeamAccess } from "./trade-team-server";

type OpeningJob = {
  id: string;
  workNumber: string;
  title: string;
  stage: string;
  lifecycleStatus: string;
  scheduledStart: string;
  appointmentStartsAt: string;
};

// Match the bounded offline cohort, including its completed-job ordering. Only
// compute visit and lifecycle details for the selected rows.
const terminal = "(w.stage='completed' OR COALESCE(d.pipeline_stage,'') IN ('complete','invoiced','paid'))";
const order = `CASE WHEN ${terminal} THEN 1 ELSE 0 END,
  CASE WHEN ${terminal} THEN w.updated_at END DESC,
  w.scheduled_start='', w.scheduled_start, w.updated_at DESC, w.id`;
const lifecycle = tradeJobLifecycleStatusSql({
  scheduleSql: "COALESCE(a.starts_at, w.scheduled_start, '')",
  auditOutcomeSql: `CASE WHEN w.stage='completed' OR d.pipeline_stage='complete' THEN ${tradeJobAuditOutcomeSql("w")} END`,
});

// Check the active principal again in the same database snapshot as the cards.
// A valid principal with no jobs has a single null row. A denied one has none.
const openingSql = `WITH authorised AS (
    SELECT m.owner_uid FROM trade_mobile_devices device
    JOIN trade_team_members m ON m.owner_uid=device.owner_uid AND m.id=device.member_id
    WHERE device.owner_uid=? AND device.actor_uid=? AND device.member_id=?
      AND device.device_id=? AND device.platform=? AND device.status='active'
      AND m.status='active' AND m.can_view_field_evidence=1
      AND (?='own' OR (m.job_scope='team' AND NOT EXISTS (
        SELECT 1 FROM trade_crew_members crew WHERE crew.owner_uid=m.owner_uid AND crew.member_id=m.id
      )))
      AND ((?='' AND m.member_uid=device.actor_uid) OR EXISTS (
        SELECT 1 FROM trade_field_sessions session WHERE session.id=?
          AND session.owner_uid=m.owner_uid AND session.team_member_id=m.id AND session.device_id=device.device_id
          AND session.status='active' AND session.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')
      ))
  ), cohort AS (
    SELECT w.id FROM trade_work_orders w
    LEFT JOIN trade_crm_job_details d ON d.work_order_id=w.id AND d.firebase_uid=w.firebase_uid
    WHERE w.firebase_uid=(SELECT owner_uid FROM authorised)
      AND w.partner_type='installer' AND w.record_status='active'
      AND w.stage NOT IN ('imported','cancelled') AND COALESCE(d.pipeline_stage,'')<>'lost'
      AND (?<>'own' OR ${jobMemberSql("w")})
    ORDER BY ${order} LIMIT 500
  )
  SELECT substr(w.id,1,181) id, substr(w.work_number,1,80) workNumber,
    CASE WHEN w.source_type='opportunity' OR d.customer_source='platform_private'
      THEN COALESCE(NULLIF(substr(w.service_category,1,60),''),'Service') || ' job'
      ELSE substr(w.title,1,160) END title,
    substr(w.stage,1,32) stage, ${lifecycle} lifecycleStatus,
    substr(COALESCE(w.scheduled_start,''),1,40) scheduledStart,
    substr(COALESCE(a.starts_at,''),1,40) appointmentStartsAt
  FROM authorised
  LEFT JOIN cohort ON 1
  LEFT JOIN trade_work_orders w ON w.id=cohort.id AND w.firebase_uid=authorised.owner_uid
  LEFT JOIN trade_crm_job_details d ON d.work_order_id=w.id AND d.firebase_uid=w.firebase_uid
  LEFT JOIN trade_crm_appointments a ON a.id=(
    SELECT fa.id FROM trade_crm_appointments fa
    WHERE fa.work_order_id=w.id AND fa.firebase_uid=w.firebase_uid
      AND fa.status IN ('scheduled','en_route','arrived','in_progress','completed')
      AND (fa.assignee_member_id=? OR ?=1 OR (fa.assignee_member_id='' AND w.assignee_member_id=?
        AND (SELECT COUNT(*) FROM trade_crm_appointments sole_visit WHERE sole_visit.work_order_id=w.id
          AND sole_visit.firebase_uid=w.firebase_uid
          AND sole_visit.status IN ('scheduled','en_route','arrived','in_progress','completed'))<=1))
    ORDER BY CASE WHEN fa.assignee_member_id=? THEN 0 ELSE 1 END,
      CASE fa.status WHEN 'in_progress' THEN 0 WHEN 'arrived' THEN 1 WHEN 'en_route' THEN 2 WHEN 'scheduled' THEN 3 ELSE 4 END,
      fa.starts_at DESC LIMIT 1)
  ORDER BY ${order}`;

export async function readOpeningJobs(request: Request, access: TeamAccess): Promise<OpeningJob[] | undefined> {
  const deviceId = request.headers.get("x-aea-device-id") || "";
  const platform = request.headers.get("x-aea-platform") || "";
  const version = request.headers.get("x-aea-app-version") || "";
  if (!access.canViewFieldEvidence || access.supportWorkOrderId || !["own", "team"].includes(access.jobScope)
    || !MOBILE_CLIENT_ID_PATTERN.test(deviceId) || !MOBILE_PLATFORMS.has(platform) || !version) return;
  const session = access.fieldSessionId || "";
  try {
    const [, cards] = await Promise.all([
      requireRegisteredMobileDevice(request, access, deviceId, platform, version, "read-only"),
      getD1().prepare(openingSql).bind(
        access.ownerUid, access.actorUid, access.memberId, deviceId, platform, access.jobScope, session, session,
        access.jobScope, access.memberId, access.memberId, Number(access.isOwner), access.memberId, access.memberId,
      ).all<OpeningJob>(),
    ]);
    if (!cards.results.length) return;
    if (cards.results.length === 1 && cards.results[0].id === null) return [];
    if (cards.results.some(job => !job.id || job.id.length > 180)) return;
    return cards.results;
  } catch (error) {
    // An optional preview must never change access or registration results.
    if (!mobileErrorResponse(error)) console.warn("Could not load opening jobs. Normal field sync will continue.");
    return;
  }
}
