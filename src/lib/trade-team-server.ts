import { getD1 } from "../../db";
import { rejectAdminJobAccess } from "./admin-job-read-access";
import { isJobMember } from "./trade-job-collaboration";
import { requireFirebaseIdentity, type FirebaseIdentity } from "./firebase-server";
import { enforceTradeMyobSecondFactor, MYOB_MFA_REQUIRED_SQL, requireTradeMyobSecondFactor } from "./trade-mfa-server";
import {
  projectTradeAccount, TRADE_APPROVAL_COLUMNS,
  requireVerifiedTradeIdentity,
  tradeAccountProjection,
  type VerifiedTradeAccess,
} from "./trade-access-server";
import { readTradeBusinessContext, requestedTradeBusiness, selectTradeBusiness, TradeBusinessContextError, type TradeBusinessChoice } from "./trade-business-context-server";
import { ensureCreditexSchemaGuards } from "./creditex-schema-guards";
import { canAssignWithinScope, canViewLeads as canViewLeadsWithinScope, canManageLeads as canManageLeadsWithinScope } from "./trade-team-permission-policy.mjs";
import { applyTradeCrewAccess } from "./trade-crews-server";
import { isFieldSessionRequest, requireFieldSessionAccess } from "./trade-field-session-server";

export type TeamScope = "own" | "team";
export type TeamAccess = {
  supportWorkOrderId?: string;
  identity?: FirebaseIdentity;
  ownerUid: string;
  actorUid: string;
  actorEmail: string;
  memberId: string;
  displayName: string;
  fieldUsername?: string;
  isOwner: boolean;
  businessName: string;
  canCreateJobs: boolean;
  canManageJobs: boolean;
  canAssignJobs: boolean;
  jobScope: TeamScope;
  canViewLeads: boolean;
  canManageLeads: boolean;
  canViewCustomers: boolean;
  canManageCustomers: boolean;
  canViewQuotes: boolean;
  canManageQuotes: boolean;
  canSendQuotes: boolean;
  canSendSms?: boolean;
  canReceiveCustomerQaNotifications: boolean;
  canViewInvoices: boolean;
  canManageInvoices: boolean;
  canViewPriceBook: boolean;
  canManagePriceBook: boolean;
  canApplyDiscounts: boolean;
  scheduleScope: TeamScope;
  canRescheduleJobs: boolean;
  canManageTeam: boolean;
  canEditTeamPermissions: boolean;
  canViewFieldEvidence: boolean;
  canManageFieldEvidence: boolean;
  canManageForms: boolean;
  canRunReports: boolean;
  canSearchCustomers: boolean;
  fieldSessionId?: string;
  crewId?: string;
  crewLead?: boolean;
  crewMemberIds?: string[];
};

export async function ensureOwnerTeamMember(ownerUid: string, email: string, displayName: string, selectedMemberId = "") {
  const db = getD1();
  const now = new Date().toISOString();
  const repairMember = (memberId: string, requireOwnerMember: boolean) => db.prepare(`UPDATE trade_team_members SET member_uid = ?, email = ?, display_name = ?, role = 'manager',
      can_create_jobs = 1, can_manage_jobs = 1, can_assign_jobs = 1, job_scope = 'team',
      can_view_customers = 1, can_manage_customers = 1, can_view_leads = 1, can_manage_leads = 1,
      can_view_quotes = 1, can_manage_quotes = 1, can_send_quotes = 1,
      can_receive_customer_qa_notifications = 1,
      can_view_invoices = 1, can_manage_invoices = 1,
      can_view_price_book = 1, can_manage_price_book = 1, can_apply_discounts = 1,
      schedule_scope = 'team', can_reschedule_jobs = 1, can_manage_team = 1,
      can_edit_team_permissions = 1,
      can_view_field_evidence = 1, can_manage_field_evidence = 1, can_manage_forms = 1,
      can_run_reports = 1, can_search_customers = 1, status = 'active',
      accepted_at = CASE WHEN accepted_at = '' THEN ? ELSE accepted_at END, updated_at = ?
      WHERE id = ? AND owner_uid = ? AND (? = 0 OR member_uid = ?)
        AND (member_uid <> ? OR email <> ? OR display_name <> ? OR role <> 'manager'
          OR can_create_jobs <> 1 OR can_manage_jobs <> 1 OR can_assign_jobs <> 1 OR job_scope <> 'team'
          OR can_view_customers <> 1 OR can_manage_customers <> 1 OR can_view_leads <> 1 OR can_manage_leads <> 1
          OR can_view_quotes <> 1 OR can_manage_quotes <> 1 OR can_send_quotes <> 1
          OR can_receive_customer_qa_notifications <> 1
          OR can_view_invoices <> 1 OR can_manage_invoices <> 1
          OR can_view_price_book <> 1 OR can_manage_price_book <> 1 OR can_apply_discounts <> 1
          OR schedule_scope <> 'team' OR can_reschedule_jobs <> 1 OR can_manage_team <> 1
          OR can_edit_team_permissions <> 1
          OR can_view_field_evidence <> 1 OR can_manage_field_evidence <> 1 OR can_manage_forms <> 1
          OR can_run_reports <> 1 OR can_search_customers <> 1 OR status <> 'active'
          OR accepted_at = '')`).bind(ownerUid, email, displayName, now, now, memberId, ownerUid,
        Number(requireOwnerMember), ownerUid, ownerUid, email, displayName);
  if (selectedMemberId) {
    // Reuse the freshly selected owner row while validating and repairing it atomically.
    // A deleted or relinked projection must never become a nonexistent member actor.
    const [current] = await db.batch<{ id: string }>([
      db.prepare(`SELECT id FROM trade_team_members WHERE id = ? AND owner_uid = ? AND member_uid = ?`)
        .bind(selectedMemberId, ownerUid, ownerUid),
      repairMember(selectedMemberId, true),
    ]);
    if (current.results.some(member => member.id === selectedMemberId)) return selectedMemberId;
  }
  const existing = await db.prepare(`SELECT id FROM trade_team_members
    WHERE owner_uid = ? AND (member_uid = ? OR email = ?) ORDER BY member_uid = ? DESC LIMIT 1`)
    .bind(ownerUid, ownerUid, email, ownerUid).first<{ id: string }>();
  if (existing) {
    await repairMember(existing.id, false).run();
    return existing.id;
  }
  const id = crypto.randomUUID();
  await db.prepare(`INSERT INTO trade_team_members
    (id, owner_uid, member_uid, email, display_name, role, can_create_jobs, can_manage_jobs, can_assign_jobs,
     job_scope, can_view_customers, can_manage_customers, can_view_quotes, can_manage_quotes,
     can_send_quotes, can_receive_customer_qa_notifications, can_view_invoices, can_manage_invoices, can_view_price_book,
      can_manage_price_book, can_apply_discounts, schedule_scope, can_reschedule_jobs, can_manage_team,
     can_edit_team_permissions,
     can_view_field_evidence, can_manage_field_evidence, can_manage_forms, can_run_reports,
     can_search_customers, can_view_leads, can_manage_leads, status, invited_at,
     accepted_at, last_active_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'manager', 1, 1, 1, 'team', 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
      'team', 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 'active', '', ?, ?, ?, ?)`)
    .bind(id, ownerUid, ownerUid, email, displayName, now, now, now, now).run();
  return id;
}

export async function requireInstallerTeamAccess(request: Request): Promise<TeamAccess> {
  rejectAdminJobAccess(request);
  if (isFieldSessionRequest(request)) {
    const { access, requiresMfa } = await requireFieldSessionAccess(request);
    const requested = requestedTradeBusiness(request);
    if (requested !== null && requested !== access.ownerUid) throw new TradeBusinessContextError(
      "BUSINESS_ACCESS_REQUIRED", 403, "This app login belongs to a different business. Sign in to switch businesses.");
    if (requiresMfa) await enforceTradeMyobSecondFactor(undefined, access.ownerUid, access.actorUid);
    return access;
  }
  const identity = await requireFirebaseIdentity(request);
  const db = getD1();
  let selected: TradeBusinessChoice;
  let verifiedOwner: VerifiedTradeAccess | undefined;
  if (identity.emailVerified && request.headers.get("X-TLink-Business") === identity.uid
    && requestedTradeBusiness(request) === identity.uid) {
    // Finish cold schema installation before both canonical checks use the same binding.
    await ensureCreditexSchemaGuards(db);
    // Explicit self-selection can only select the owner arm of the business query.
    // An MFA denial may be audited during this preflight even if selection also fails.
    const [selection, verification] = await Promise.allSettled([
      selectTradeBusiness(request, identity),
      requireVerifiedTradeIdentity(identity, { partnerTypes: ["installer"] }),
    ]);
    if (selection.status === "rejected") throw selection.reason;
    if (verification.status === "rejected") throw verification.reason;
    selected = selection.value;
    verifiedOwner = verification.value;
  } else {
    selected = await selectTradeBusiness(request, identity);
  }
  return requireSelectedTeamAccess(identity, selected, verifiedOwner);
}

const memberColumns = `m.id, m.owner_uid, m.display_name,
        m.can_create_jobs, m.can_manage_jobs, m.can_assign_jobs, m.job_scope,
        m.can_view_customers, m.can_manage_customers,
        m.can_view_quotes, m.can_manage_quotes, m.can_send_quotes, m.can_send_sms,
        m.can_receive_customer_qa_notifications,
        m.can_view_invoices, m.can_manage_invoices, m.can_view_price_book, m.can_manage_price_book,
        m.can_apply_discounts,
        m.schedule_scope, m.can_reschedule_jobs, m.can_manage_team,
        m.can_edit_team_permissions,
        m.can_view_field_evidence, m.can_manage_field_evidence, m.can_manage_forms,
        m.can_run_reports, m.can_search_customers, m.can_view_leads, m.can_manage_leads`;

// Only the sole membership discovered for this authenticated account can be
// restored. Changes of business and ambiguous choices require fresh selection.
export async function restoreInstallerBusiness(request: Request, identity: FirebaseIdentity) {
  rejectAdminJobAccess(request);
  const requested = requestedTradeBusiness(request);
  if (!requested || isFieldSessionRequest(request)) {
    throw new TradeBusinessContextError("BUSINESS_ACCESS_REQUIRED", 403, "Choose a business to continue.");
  }
  const db = getD1();
  const membership = requested === identity.uid ? undefined : db.prepare(`SELECT ${memberColumns},
      account.firebase_uid, account.email, account.business_name, ${TRADE_APPROVAL_COLUMNS},
      EXISTS(${MYOB_MFA_REQUIRED_SQL}) AS requires_mfa,
      EXISTS(SELECT 1 FROM trade_crew_members crew WHERE crew.owner_uid=m.owner_uid AND crew.member_id=m.id) AS in_crew
    FROM trade_team_members m JOIN trade_accounts account ON account.firebase_uid=m.owner_uid
    WHERE m.member_uid=? AND m.owner_uid=? AND m.status='active'`)
    .bind(requested, requested, identity.uid, requested);
  const { businesses, members } = await readTradeBusinessContext(identity, { membership }, request);
  const choice = businesses.length === 1 ? businesses[0] : undefined;
  if (!choice || choice.ownerUid !== requested) return { businesses, access: undefined };
  if (requested === identity.uid) return { businesses, access: await requireSelectedTeamAccess(identity, choice) };

  const member = members?.length === 1 && members[0];
  if (!member || member.id !== choice.memberId || member.owner_uid !== requested
    || member.firebase_uid !== requested || (member.requires_mfa !== 0 && member.requires_mfa !== 1)
    || (member.in_crew !== 0 && member.in_crew !== 1)) throw new Error("TEAM_ACCESS_RECORD_REQUIRED");
  const owner = projectTradeAccount(member);
  if (owner?.partnerType !== "installer" || !owner.approvedAbnAccess) throw new Error("ABN_REVIEW_REQUIRED");
  if (member.requires_mfa) await enforceTradeMyobSecondFactor(identity, requested);
  const access = memberAccess(identity, member);
  return { businesses, access: member.in_crew ? await applyTradeCrewAccess(access, db) : access };
}

export function recordTeamActivity(access: TeamAccess) {
  return getD1().prepare("UPDATE trade_team_members SET last_active_at = ? WHERE id = ? AND member_uid = ?")
    .bind(new Date().toISOString(), access.memberId, access.actorUid).run();
}

async function requireSelectedTeamAccess(
  identity: FirebaseIdentity, selected: TradeBusinessChoice, verifiedOwner?: VerifiedTradeAccess,
): Promise<TeamAccess> {
  const db = getD1();
  if (selected.role === "owner") {
    const verified = verifiedOwner ?? await requireVerifiedTradeIdentity(identity, { partnerTypes: ["installer"] });
    const displayName = selected.managerName?.trim() || verified.businessName || "Business owner";
    const memberId = await ensureOwnerTeamMember(identity.uid, identity.email, displayName, selected.memberId);
    return { identity, ownerUid: identity.uid, actorUid: identity.uid, actorEmail: identity.email, memberId,
      displayName, isOwner: true,
      businessName: verified.businessName || "Installer business",
      canCreateJobs: true, canManageJobs: true, canAssignJobs: true, jobScope: "team",
      canViewCustomers: true, canManageCustomers: true, canViewLeads: true, canManageLeads: true,
      canViewQuotes: true, canManageQuotes: true, canSendQuotes: true, canSendSms: true,
      canReceiveCustomerQaNotifications: true,
      canViewInvoices: true, canManageInvoices: true,
      canViewPriceBook: true, canManagePriceBook: true, canApplyDiscounts: true,
      scheduleScope: "team", canRescheduleJobs: true, canManageTeam: true,
      canEditTeamPermissions: true,
      canViewFieldEvidence: true, canManageFieldEvidence: true, canManageForms: true,
      canRunReports: true, canSearchCustomers: true };
  }
  if (!identity.emailVerified) throw new Error("EMAIL_VERIFICATION_REQUIRED");
  const [member, ownerAccount] = await Promise.all([
    db.prepare(`SELECT ${memberColumns}, a.business_name
      FROM trade_team_members m JOIN trade_accounts a ON a.firebase_uid = m.owner_uid
      WHERE m.member_uid = ? AND m.owner_uid = ? AND m.id = ? AND m.status = 'active'`)
      .bind(identity.uid, selected.ownerUid, selected.memberId).first<Record<string, unknown>>(),
    tradeAccountProjection(selected.ownerUid),
  ]);
  if (!member) throw new Error("TEAM_ACCESS_RECORD_REQUIRED");
  const ownerUid = String(member.owner_uid);
  if (!ownerAccount || ownerAccount.partnerType !== "installer" || !ownerAccount.approvedAbnAccess) {
    throw new Error("ABN_REVIEW_REQUIRED");
  }
  await requireTradeMyobSecondFactor(identity, ownerUid);
  const access = memberAccess(identity, member);
  const [scoped] = await Promise.all([applyTradeCrewAccess(access, db), recordTeamActivity(access)]);
  return scoped;
}

function memberAccess(identity: FirebaseIdentity, member: Record<string, unknown>): TeamAccess {
  return { identity, ownerUid: String(member.owner_uid), actorUid: identity.uid, actorEmail: identity.email, memberId: String(member.id),
    displayName: String(member.display_name || identity.email), isOwner: false,
    businessName: String(member.business_name || "Installer business"),
    canCreateJobs: Boolean(member.can_create_jobs), canManageJobs: Boolean(member.can_manage_jobs),
    canAssignJobs: Boolean(member.can_assign_jobs),
    jobScope: member.job_scope === "team" ? "team" : "own",
    canViewLeads: Boolean(member.can_view_leads), canManageLeads: Boolean(member.can_manage_leads),
    canViewCustomers: Boolean(member.can_view_customers), canManageCustomers: Boolean(member.can_manage_customers),
    canViewQuotes: Boolean(member.can_view_quotes), canManageQuotes: Boolean(member.can_manage_quotes),
    canSendQuotes: Boolean(member.can_send_quotes), canSendSms: Boolean(member.can_send_sms),
    canReceiveCustomerQaNotifications: Boolean(member.can_receive_customer_qa_notifications),
    canViewInvoices: Boolean(member.can_view_invoices), canManageInvoices: Boolean(member.can_manage_invoices),
    canViewPriceBook: Boolean(member.can_view_price_book), canManagePriceBook: Boolean(member.can_manage_price_book),
    canApplyDiscounts: Boolean(member.can_apply_discounts),
    scheduleScope: member.schedule_scope === "team" ? "team" : "own",
    canRescheduleJobs: Boolean(member.can_reschedule_jobs),
    canManageTeam: Boolean(member.can_manage_team),
    canEditTeamPermissions: Boolean(member.can_edit_team_permissions),
    canViewFieldEvidence: Boolean(member.can_view_field_evidence),
    canManageFieldEvidence: Boolean(member.can_manage_field_evidence),
    canManageForms: Boolean(member.can_manage_forms),
    canRunReports: Boolean(member.can_run_reports),
    canSearchCustomers: Boolean(member.can_search_customers) };
}

export function canDispatch(access: TeamAccess) {
  return access.isOwner || (access.canManageJobs && access.scheduleScope === "team");
}

export function canCreateJobs(access: TeamAccess) {
  return access.isOwner || access.canCreateJobs;
}

export function canManageJobs(access: TeamAccess) {
  return access.isOwner || access.canManageJobs;
}

export function canViewQuotes(access: TeamAccess) {
  return access.isOwner || access.canViewQuotes;
}

export function canManageQuotes(access: TeamAccess) {
  return access.isOwner || access.canManageQuotes;
}

export function canSendQuotes(access: TeamAccess) {
  return access.isOwner || access.canSendQuotes;
}

export function canViewSchedule(access: TeamAccess) {
  return access.isOwner || access.scheduleScope === "own" || access.scheduleScope === "team";
}

export function canManageTeamSchedule(access: TeamAccess) {
  return access.isOwner || (access.canRescheduleJobs && access.scheduleScope === "team");
}

export function canManageTeam(access: TeamAccess) {
  return access.isOwner || access.canManageTeam;
}

export function canAssignJob(access: TeamAccess, fromMemberId: string, toMemberId: string) {
  return canAssignWithinScope(access, fromMemberId, toMemberId);
}

export type AssignedTradeJob = { id: string; source_type: string; source_reference: string;
  assignee_member_id: string; assignee_label: string; stage: string; service_category: string;
  revision: number; customer_source: string };

/** Shared with selected-form batch reads; scope and assignment remain canonical. */
export function assignedJobStatement(access: TeamAccess, workOrderId: string) {
  if (access.supportWorkOrderId && access.supportWorkOrderId !== workOrderId) throw new Error("JOB_NOT_ASSIGNED");
  return getD1().prepare(`SELECT work.id, work.source_type, work.source_reference,
      work.assignee_member_id, work.assignee_label, work.stage, work.service_category,
      work.revision, details.customer_source
    FROM trade_work_orders work
    LEFT JOIN trade_crm_job_details details
      ON details.work_order_id = work.id AND details.firebase_uid = work.firebase_uid
    WHERE work.id = ? AND work.firebase_uid = ? AND work.partner_type = 'installer'
      AND work.record_status = 'active'`)
    .bind(workOrderId, access.ownerUid);
}

export async function requireAssignedJob(access: TeamAccess, workOrderId: string, row: AssignedTradeJob | null) {
  if (access.supportWorkOrderId && access.supportWorkOrderId !== workOrderId) throw new Error("JOB_NOT_ASSIGNED");
  if (!row) throw new Error("JOB_NOT_FOUND");
  if (!access.isOwner && access.jobScope === "own" && row.assignee_member_id !== access.memberId
    && !(await isJobMember(getD1(), access.ownerUid, workOrderId, access.memberId))) {
    throw new Error("JOB_NOT_ASSIGNED");
  }
  return row;
}

export async function assignedJob(access: TeamAccess, workOrderId: string) {
  return requireAssignedJob(access, workOrderId, await assignedJobStatement(access, workOrderId).first<AssignedTradeJob>());
}

/** Lead grants are business-wide office access; crew and field-only logins stay scoped to jobs. */
export function canViewLeads(access: TeamAccess) {
  return canViewLeadsWithinScope(access);
}

export function canManageLeads(access: TeamAccess) {
  return canManageLeadsWithinScope(access);
}
