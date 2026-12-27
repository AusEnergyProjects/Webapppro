import type { TeamAccess } from "./trade-team-server";

type Grant = Extract<keyof TeamAccess, `can${string}`>;
export const PERMISSION_COLUMNS = {
  canCreateJobs: "can_create_jobs", canManageJobs: "can_manage_jobs", canAssignJobs: "can_assign_jobs",
  canViewLeads: "can_view_leads", canManageLeads: "can_manage_leads",
  canViewCustomers: "can_view_customers", canManageCustomers: "can_manage_customers",
  canViewQuotes: "can_view_quotes", canManageQuotes: "can_manage_quotes", canSendQuotes: "can_send_quotes",
  canSendSms: "can_send_sms", canReceiveCustomerQaNotifications: "can_receive_customer_qa_notifications",
  canViewInvoices: "can_view_invoices", canManageInvoices: "can_manage_invoices",
  canViewPriceBook: "can_view_price_book", canManagePriceBook: "can_manage_price_book",
  canApplyDiscounts: "can_apply_discounts", canRescheduleJobs: "can_reschedule_jobs",
  canManageTeam: "can_manage_team", canEditTeamPermissions: "can_edit_team_permissions",
  canViewFieldEvidence: "can_view_field_evidence", canManageFieldEvidence: "can_manage_field_evidence",
  canManageForms: "can_manage_forms", canRunReports: "can_run_reports", canSearchCustomers: "can_search_customers",
} satisfies Record<Grant, string>;
export const BOOLEAN_PERMISSION_KEYS = Object.keys(PERMISSION_COLUMNS) as Grant[];

/** Possession of a sign-in can confer every saved grant, even if a crew currently limits it. */
export function canManageMemberSignIn(access: TeamAccess, target: Record<string, unknown>): boolean {
  if (target.owner_uid !== access.ownerUid || !target.id) return false;
  if (access.isOwner || target.id === access.memberId) return true;
  if (!access.canManageTeam || access.crewId || target.member_uid === access.ownerUid) return false;
  if (target.job_scope !== "own" && target.job_scope !== access.jobScope) return false;
  if (target.schedule_scope !== "own" && target.schedule_scope !== access.scheduleScope) return false;
  return BOOLEAN_PERMISSION_KEYS.every(key => target[PERMISSION_COLUMNS[key]] === 0 || (target[PERMISSION_COLUMNS[key]] === 1 && access[key] === true));
}

/** Recheck both memberships at write time, including changes since the original permission lookup. */
export function memberSignInGuard(access: TeamAccess, targetId: string) {
  if (access.isOwner) return { sql: "1", values: [] };
  if (!access.canManageTeam || access.crewId) return { sql: "0", values: [] };
  const limits = BOOLEAN_PERMISSION_KEYS.map(key => {
    const column = PERMISSION_COLUMNS[key];
    return access[key] ? `sign_target.${column} <= sign_actor.${column}` : `sign_target.${column} = 0`;
  });
  const identity = access.fieldSessionId
    ? `EXISTS (SELECT 1 FROM trade_field_sessions s WHERE s.id = ? AND s.owner_uid = sign_actor.owner_uid
        AND s.team_member_id = sign_actor.id AND s.status = 'active' AND datetime(s.expires_at) > datetime('now'))`
    : "sign_actor.member_uid = ?";
  return {
    sql: `EXISTS (SELECT 1 FROM trade_team_members sign_target JOIN trade_team_members sign_actor
      ON sign_actor.owner_uid = sign_target.owner_uid
      WHERE sign_target.id = ? AND sign_target.owner_uid = ? AND sign_actor.id = ? AND ${identity}
        AND sign_actor.status = 'active' AND sign_actor.can_manage_team = 1
        AND NOT EXISTS (SELECT 1 FROM trade_crew_members crew WHERE crew.owner_uid = sign_actor.owner_uid
          AND crew.member_id = sign_actor.id)
        AND (sign_target.id = sign_actor.id OR (sign_target.member_uid <> sign_target.owner_uid
          AND (sign_target.job_scope = 'own' OR (sign_target.job_scope = ? AND sign_target.job_scope = sign_actor.job_scope))
          AND (sign_target.schedule_scope = 'own' OR (sign_target.schedule_scope = ? AND sign_target.schedule_scope = sign_actor.schedule_scope))
          AND ${limits.join(" AND ")})))`,
    values: [targetId, access.ownerUid, access.memberId, access.fieldSessionId || access.actorUid, access.jobScope, access.scheduleScope],
  };
}
