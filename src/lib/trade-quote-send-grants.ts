import type { TeamAccess } from "./trade-team-server";
import type { TradeQuoteDocumentSnapshot } from "./trade-quote-review-server";

export type QuoteSendGrant = {
  id: string;
  quote_version_id: string;
  acceptance_email: string;
  draft_revision: string;
  document_sha256: string;
  expires_at: string;
  quote_number: string;
  version_number: number;
};

export function canApproveQuoteSend(access: TeamAccess) {
  return !access.supportWorkOrderId && !access.crewId && !access.fieldSessionId &&
    (access.isOwner || (access.jobScope === "team" && access.canManageTeam && access.canEditTeamPermissions &&
      access.canViewQuotes && access.canManageQuotes && access.canSendQuotes));
}

// Issue and capture times are assigned on dispatch. All customer-visible data,
// including the recipient, prices, terms, options and document references, is locked.
export async function quoteSendDigest(snapshot: TradeQuoteDocumentSnapshot) {
  const data = JSON.stringify({ ...snapshot, capturedAt: "", issuedAt: "" });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(data));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

const assignedWorker = `FROM trade_work_orders w
  JOIN trade_crm_job_details d ON d.work_order_id=w.id AND d.firebase_uid=w.firebase_uid
  JOIN trade_team_members m ON m.id=w.assignee_member_id AND m.owner_uid=w.firebase_uid
  WHERE w.firebase_uid=? AND w.id=? AND w.record_status='active' AND w.partner_type='installer'
    AND w.stage<>'cancelled' AND d.pipeline_stage<>'lost' AND d.customer_source='trade_owned'
    AND w.source_type NOT IN ('opportunity','public_lead')
    AND m.status='active' AND m.member_uid<>w.firebase_uid AND m.can_send_quotes=0
    AND NOT EXISTS (SELECT 1 FROM trade_crew_members c WHERE c.owner_uid=w.firebase_uid AND c.member_id=m.id)`;

export async function quoteGrantInfo(db: D1Database, access: TeamAccess, workOrderId: string) {
  if (!canApproveQuoteSend(access)) throw new Error("QUOTE_APPROVAL_FORBIDDEN");
  const worker = await db.prepare(`SELECT m.id, m.display_name name ${assignedWorker} AND m.id<>?`)
    .bind(access.ownerUid, workOrderId, access.memberId).first<{ id: string; name: string }>();
  const current = await db.prepare(`SELECT g.id, g.expires_at expiresAt, m.display_name name
    FROM trade_quote_send_grants g
    JOIN trade_team_members m ON m.owner_uid=g.owner_uid AND m.id=g.assignee_id
    JOIN trade_crm_quote_versions v ON v.id=g.quote_version_id AND v.firebase_uid=g.owner_uid
    WHERE g.owner_uid=? AND g.work_order_id=? AND g.used_at='' AND g.revoked_at='' AND g.expires_at>?
      AND v.status='draft' AND v.updated_at=g.draft_revision`)
    .bind(access.ownerUid, workOrderId, new Date().toISOString()).first<{ id: string; expiresAt: string; name: string }>();
  return { worker, current };
}

export async function revokeQuoteSend(db: D1Database, access: TeamAccess, workOrderId: string, id: string) {
  if (!id || !canApproveQuoteSend(access)) throw new Error("QUOTE_APPROVAL_FORBIDDEN");
  const result = await db.prepare(`UPDATE trade_quote_send_grants SET revoked_at=?, revoked_by=?
    WHERE owner_uid=? AND work_order_id=? AND id=? AND used_at='' AND revoked_at=''`)
    .bind(new Date().toISOString(), access.actorUid, access.ownerUid, workOrderId, id).run();
  if (Number(result.meta.changes) !== 1) throw new Error("QUOTE_APPROVAL_CHANGED");
}

export async function approveQuoteSend(db: D1Database, access: TeamAccess, input: {
  snapshot: TradeQuoteDocumentSnapshot; assigneeId: string; revision: string;
}) {
  const { snapshot, assigneeId, revision } = input;
  if (!canApproveQuoteSend(access) || !assigneeId || assigneeId === access.memberId) throw new Error("QUOTE_APPROVAL_FORBIDDEN");
  const now = new Date().toISOString();
  const validUntil = snapshot.validUntil ? Date.parse(snapshot.validUntil + "T23:59:59.999Z") : Infinity;
  if (!(validUntil > Date.now())) throw new Error("QUOTE_APPROVAL_CHANGED");
  const expiresAt = new Date(Math.min(Date.now() + 86400000, validUntil)).toISOString();
  const id = crypto.randomUUID();
  const result = await db.batch([
    db.prepare(`UPDATE trade_quote_send_grants SET revoked_at=?, revoked_by=?
      WHERE owner_uid=? AND work_order_id=? AND used_at='' AND revoked_at=''
        AND (expires_at<=? OR NOT EXISTS (SELECT 1 FROM trade_crm_quote_versions v
          WHERE v.id=trade_quote_send_grants.quote_version_id AND v.firebase_uid=trade_quote_send_grants.owner_uid
            AND v.status IN ('draft','issuing') AND (v.status='issuing' OR v.updated_at=trade_quote_send_grants.draft_revision)))`)
      .bind(now, access.actorUid, access.ownerUid, snapshot.work.id, now),
    db.prepare(`INSERT OR IGNORE INTO trade_quote_send_grants
        (id,owner_uid,work_order_id,quote_version_id,draft_revision,document_sha256,assignee_id,
         assignee_uid,assignee_revision,authorised_by,authoriser_uid,authorised_at,expires_at)
      SELECT ?,w.firebase_uid,w.id,?,?,?,m.id,m.member_uid,m.updated_at,?,?,?,? ${assignedWorker}
        AND m.id=? AND EXISTS (SELECT 1 FROM trade_crm_quote_versions v
          JOIN trade_crm_quotes q ON q.id=v.quote_id AND q.firebase_uid=v.firebase_uid
          WHERE q.work_order_id=w.id AND q.firebase_uid=w.firebase_uid AND v.id=? AND v.updated_at=?
            AND v.status='draft' AND v.acceptance_email=? AND d.crm_customer_id=q.crm_customer_id
            AND q.service_site_id=d.service_site_id AND NOT EXISTS (SELECT 1 FROM trade_crm_quote_versions later
              WHERE later.quote_id=q.id AND later.firebase_uid=q.firebase_uid AND later.version_number>v.version_number))`)
      .bind(id, snapshot.quoteVersionId, revision, await quoteSendDigest(snapshot), access.memberId, access.actorUid,
        now, expiresAt, access.ownerUid, snapshot.work.id, assigneeId, snapshot.quoteVersionId, revision, snapshot.acceptanceEmail),
  ]);
  if (Number(result[1].meta.changes) !== 1) throw new Error("QUOTE_APPROVAL_CHANGED");
  return { id, expiresAt };
}

// q is the job's quote and v is the approved version. A customer-wide contact
// alone is insufficient, even if the email still belongs to the same customer.
const currentGrantRecipient = `EXISTS (
  SELECT 1 FROM trade_crm_customers customer
  JOIN trade_crm_service_sites site ON site.firebase_uid=customer.firebase_uid AND site.customer_id=customer.id
    AND site.id=q.service_site_id AND site.record_status='active'
  WHERE customer.firebase_uid=q.firebase_uid AND customer.id=q.crm_customer_id AND customer.record_status='active'
    AND (lower(trim(customer.email))=lower(trim(v.acceptance_email)) OR EXISTS (
      SELECT 1 FROM trade_crm_site_contacts link
      JOIN trade_crm_customer_contacts contact ON contact.id=link.customer_contact_id AND contact.firebase_uid=link.firebase_uid
      WHERE link.firebase_uid=site.firebase_uid AND link.service_site_id=site.id AND link.record_status='active'
        AND contact.customer_id=customer.id AND contact.record_status='active'
        AND lower(trim(contact.email))=lower(trim(v.acceptance_email))
    ))
)`;

// Part of the final delivery lease update, after PDF and email preparation.
export const delegatedQuoteDeliveryGuard = `EXISTS (
  SELECT 1 FROM trade_crm_quote_versions v
  JOIN trade_crm_quotes q ON q.id=v.quote_id AND q.firebase_uid=v.firebase_uid
  JOIN trade_crm_job_details d ON d.firebase_uid=q.firebase_uid AND d.work_order_id=q.work_order_id
  WHERE v.id=trade_crm_quote_deliveries.quote_version_id AND v.firebase_uid=trade_crm_quote_deliveries.firebase_uid
    AND q.work_order_id=trade_crm_quote_deliveries.work_order_id AND q.crm_customer_id=trade_crm_quote_deliveries.crm_customer_id
    AND d.customer_source='trade_owned' AND d.crm_customer_id=q.crm_customer_id AND d.service_site_id=q.service_site_id
    AND lower(trim(v.acceptance_email))=? AND ${currentGrantRecipient}
)`;

// Reused at claim time, inside the same D1 transaction that enqueues the email.
// A changed assignee, archived account, crew restriction or demoted approver blocks sending.
const matchingGrant = `FROM trade_quote_send_grants g
  JOIN trade_crm_quote_versions v ON v.id=g.quote_version_id AND v.firebase_uid=g.owner_uid
  JOIN trade_crm_quotes q ON q.id=v.quote_id AND q.firebase_uid=v.firebase_uid AND q.work_order_id=g.work_order_id
  JOIN trade_team_members a ON a.id=g.authorised_by AND a.owner_uid=g.owner_uid AND a.member_uid=g.authoriser_uid
  WHERE g.owner_uid=? AND g.work_order_id=? AND g.assignee_id=? AND g.expires_at>?
    AND g.used_at='' AND g.revoked_at='' AND a.status='active' AND ${currentGrantRecipient}
    AND (a.member_uid=g.owner_uid OR (a.job_scope='team' AND a.can_manage_team=1 AND a.can_edit_team_permissions=1
      AND a.can_view_quotes=1 AND a.can_manage_quotes=1 AND a.can_send_quotes=1
      AND NOT EXISTS (SELECT 1 FROM trade_crew_members c WHERE c.member_id=a.id AND c.owner_uid=a.owner_uid)))
    AND NOT EXISTS (SELECT 1 FROM trade_crm_quote_versions later
      WHERE later.quote_id=q.id AND later.firebase_uid=q.firebase_uid AND later.version_number>v.version_number)
    AND EXISTS (SELECT 1 ${assignedWorker} AND w.id=g.work_order_id AND m.id=g.assignee_id
      AND m.member_uid=g.assignee_uid AND m.updated_at=g.assignee_revision
      AND d.crm_customer_id=q.crm_customer_id AND d.service_site_id=q.service_site_id)`;

function grantKeys(access: TeamAccess, jobId: string, now: string) {
  return [access.ownerUid, jobId, access.memberId, now, access.ownerUid, jobId];
}

export function activeQuoteSend(db: D1Database, access: TeamAccess, jobId: string) {
  if (access.isOwner || access.crewId || access.supportWorkOrderId || access.canSendQuotes) return null;
  return db.prepare(`SELECT g.id, g.quote_version_id, v.acceptance_email, g.draft_revision, g.document_sha256,
      g.expires_at, q.quote_number, v.version_number ${matchingGrant}
      AND v.status='draft' AND v.updated_at=g.draft_revision`)
    .bind(...grantKeys(access, jobId, new Date().toISOString())).first<QuoteSendGrant>();
}

export function consumeQuoteSend(db: D1Database, access: TeamAccess, jobId: string, grant: QuoteSendGrant,
  deliveryId: string, issueClaim: string, priorDeliverySettled: string, quoteId: string) {
  const now = new Date().toISOString();
  return db.prepare(`UPDATE trade_quote_send_grants SET used_at=?,used_by=?,delivery_id=?
    WHERE id IN (SELECT g.id ${matchingGrant} AND g.id=? AND v.id=? AND v.status='issuing' AND v.consent_statement=?
      AND v.acceptance_email=? AND g.document_sha256=? AND g.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now') AND ${priorDeliverySettled}
      ${access.fieldSessionId ? "AND EXISTS (SELECT 1 FROM trade_field_sessions s WHERE s.id=? AND s.owner_uid=g.owner_uid AND s.team_member_id=g.assignee_id AND s.status='active' AND s.expires_at>?)" : "AND g.assignee_uid=?"})`)
    .bind(now, access.actorUid, deliveryId, ...grantKeys(access, jobId, now), grant.id, grant.quote_version_id,
      issueClaim, grant.acceptance_email, grant.document_sha256, quoteId, access.ownerUid, grant.quote_version_id,
      ...(access.fieldSessionId ? [access.fieldSessionId, now] : [access.actorUid]));
}
