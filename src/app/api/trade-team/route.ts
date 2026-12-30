import { crewMutationGuard } from "@/lib/trade-crews";
import { tradeTeamPresenceStatusSql } from "@/lib/trade-team-presence";
import { tradeTeamDocumentExpiryStatus, WARNING_WINDOW_DAYS } from "@/lib/trade-team-document-expiry-server";
import { CreditexComplianceError, creditexMutationConflict } from "@/lib/creditex-onboarding-server";
import { getD1 } from "../../../../db";
import { assertCertificateJobEligibility, certificateJobEligibilityGuards } from "@/lib/trade-certificate-eligibility";
import { mfaErrorResponse, adminJson, cleanAdminText, sameOrigin } from "@/lib/admin-server";
import { requireFirebaseIdentity } from "@/lib/firebase-server";
import { ACCESS_CHANGE_WINDOW_MINUTES, recentAccessSignIn } from "@/lib/privileged-sign-in";
import { acceptTradeTeamInvitation, TradeTeamInvitationError, tradeTeamInviteTokenHash as tokenHash } from "@/lib/trade-team-invitation-server";
import { sendTradeTeamInvitationEmail } from "@/lib/trade-team-invitation-email";
import { assignedJob, canAssignJob, canManageTeam, requireInstallerTeamAccess, type TeamAccess } from "@/lib/trade-team-server";
import { BOOLEAN_PERMISSION_KEYS, PERMISSION_COLUMNS, canManageMemberSignIn, memberSignInGuard } from "@/lib/trade-team-delegation";
import {
  guardedOnlineChildMutationBatch,
  guardedOnlineJobMutationBatch,
  jobSyncChangeStatements,
  nextJobRevision,
} from "@/lib/trade-team-sync-server";
import { abortMemberDeviceUploads } from "@/lib/trade-mobile-device-revocation";
import { memberLifecycleDecision } from "@/lib/trade-team-lifecycle-policy.mjs";
import { ensureTradeRentalSchemaGuards } from "@/lib/trade-rental-schema-guards";
import {
  isRentalInspectionAssignmentConflict,
  rentalInspectionAssignmentStatements,
} from "@/lib/trade-rental-assignment-server";
import { normalizeFieldAccessName } from "@/lib/trade-field-access-policy.mjs";
import { hasServiceCapability, normalizeEnergyServiceIds, serviceCapabilityIds } from "@/lib/energy-service-catalogue.mjs";
import { getBusinessServiceStates, memberServiceStateProjection, validateMemberServiceStates } from "@/lib/trade-team-service-states";
import { DEFAULT_TRADE_BRAND_THEME, TRADE_BRAND_THEME_KEYS } from "@/lib/trade-business-branding";

export const runtime = "edge";

const MEMBER_LIFECYCLE_STATUSES = new Set(["active", "suspended"]);
const ROSTER_STATUS_FILTERS = new Set(["active", "invited", "suspended", "archived"]);
const ACTIVE_ROSTER_REVIEWS = new Set(["documents", "not_joined", "team_managers", "access_managers", "extended_access"]);
const WORK_STAGES = new Set(["backlog", "ready", "scheduled", "in_progress", "blocked", "completed", "cancelled"]);
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_ALLOWED_PATTERN = /^[+0-9() .-]+$/;
const SCHEDULE_COLOURS = new Set(["emerald", "teal", "blue", "violet", "amber", "rose"]);
const ROSTER_PAGE_SIZE = 25;
const ROSTER_PAGE_SIZE_MAX = 50;

function parsedList(value: unknown) {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return Array.isArray(parsed) ? parsed.map(String).map((item) => item.trim()).filter(Boolean) : [];
  } catch { return []; }
}

function memberCapabilities(value: unknown) {
  const requested = normalizeEnergyServiceIds(parsedList(value));
  if (!requested || requested.length > 30) throw new Error("CAPABILITY_NOT_ALLOWED");
  return requested;
}

function savedMemberCapabilities(value: unknown) {
  return [...new Set(parsedList(value).map((id) => serviceCapabilityIds(id)[0]))];
}

async function memberServiceStates(db: D1Database, ownerUid: string, value: unknown, current: unknown = null, isOwner = false) {
  if (isOwner) {
    if (value !== undefined && value !== null) throw new Error('OWNER_SERVICE_STATES_INHERIT');
    return null;
  }
  if (value === undefined) return current == null ? null : String(current);
  const requested = validateMemberServiceStates(value, await getBusinessServiceStates(db, ownerUid));
  return requested === null ? null : JSON.stringify(requested);
}

function normalisePhone(value: unknown) {
  const raw = cleanAdminText(value, 40).normalize("NFKC");
  if (!raw) return "";
  if (!PHONE_ALLOWED_PATTERN.test(raw) || (raw.includes("+") && !raw.startsWith("+"))
    || (raw.match(/\+/g) || []).length > 1) throw new Error("PHONE_INVALID");
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 6 || digits.length > 15) throw new Error("PHONE_INVALID");
  if (raw.startsWith("+") || raw.startsWith("00")) return `+${digits.replace(/^00/, "")}`;
  if (/^0[23478]\d{8}$/.test(digits)) return `+61${digits.slice(1)}`;
  return digits;
}

function fieldUsername(value: unknown, fallback = "") {
  const username = (cleanAdminText(value, 60) || cleanAdminText(fallback, 60))
    .normalize("NFKC").replace(/\s+/g, " ").trim();
  const normalized = normalizeFieldAccessName(username);
  if (!username || username.length < 2 || !normalized) throw new Error("FIELD_USERNAME_INVALID");
  return { username, normalized };
}

type MemberPermissions = {
  canCreateJobs: boolean;
  canManageJobs: boolean;
  canAssignJobs: boolean;
  jobScope: "own" | "team";
  canViewLeads: boolean;
  canManageLeads: boolean;
  canViewCustomers: boolean;
  canManageCustomers: boolean;
  canViewQuotes: boolean;
  canManageQuotes: boolean;
  canSendQuotes: boolean;
  canSendSms: boolean;
  canReceiveCustomerQaNotifications: boolean;
  canViewInvoices: boolean;
  canManageInvoices: boolean;
  canViewPriceBook: boolean;
  canManagePriceBook: boolean;
  canApplyDiscounts: boolean;
  scheduleScope: "own" | "team";
  canRescheduleJobs: boolean;
  canManageTeam: boolean;
  canEditTeamPermissions: boolean;
  canViewFieldEvidence: boolean;
  canManageFieldEvidence: boolean;
  canManageForms: boolean;
  canRunReports: boolean;
  canSearchCustomers: boolean;
};

const PERMISSION_KEYS = new Set<string>([...BOOLEAN_PERMISSION_KEYS, "jobScope", "scheduleScope"]);

function permissionInput(body: Record<string, unknown>) {
  if (body.permissions !== undefined && (!body.permissions || typeof body.permissions !== "object" || Array.isArray(body.permissions))) {
    throw new Error("PERMISSIONS_INVALID");
  }
  const nested = body.permissions && typeof body.permissions === "object" && !Array.isArray(body.permissions)
    ? body.permissions as Record<string, unknown> : {};
  for (const [key, value] of Object.entries(nested)) {
    if (!PERMISSION_KEYS.has(key)
      || (key === "jobScope" || key === "scheduleScope"
        ? value !== "own" && value !== "team"
        : typeof value !== "boolean")) {
      throw new Error("PERMISSIONS_INVALID");
    }
  }
  const result: Record<string, unknown> = { ...nested };
  for (const key of PERMISSION_KEYS) {
    if (body[key] !== undefined && nested[key] !== undefined && nested[key] !== body[key]) throw new Error("PERMISSIONS_INVALID");
    if (body[key] !== undefined) result[key] = body[key];
  }
  for (const key of BOOLEAN_PERMISSION_KEYS) {
    if (result[key] !== undefined && typeof result[key] !== "boolean") throw new Error("PERMISSIONS_INVALID");
  }
  for (const key of ["jobScope", "scheduleScope"] as const) {
    if (result[key] !== undefined && result[key] !== "own" && result[key] !== "team") {
      throw new Error("PERMISSIONS_INVALID");
    }
  }
  // An explicit revocation must win over previously saved dependent grants on a partial update.
  for (const [parent, child] of [
    ["canViewQuotes", "canManageQuotes"], ["canManageQuotes", "canSendQuotes"],
    ["canViewCustomers", "canManageCustomers"], ["canViewLeads", "canManageLeads"],
    ["canViewInvoices", "canManageInvoices"], ["canViewPriceBook", "canManagePriceBook"],
    ["canViewFieldEvidence", "canManageFieldEvidence"], ["canManageTeam", "canEditTeamPermissions"],
  ] as const) {
    if (result[parent] !== false) continue;
    if (result[child] === true) throw new Error("PERMISSIONS_CONFLICT");
    result[child] = false;
  }
  return result;
}

const SAFE_MEMBER_PERMISSIONS: MemberPermissions = {
  canCreateJobs: false, canManageJobs: false, canAssignJobs: false, jobScope: "own",
  canViewCustomers: false, canManageCustomers: false,
  canViewQuotes: false, canManageQuotes: false, canSendQuotes: false, canSendSms: false, canReceiveCustomerQaNotifications: false,
  canViewInvoices: false, canManageInvoices: false,
  canViewPriceBook: false, canManagePriceBook: false, canApplyDiscounts: false,
  scheduleScope: "own", canRescheduleJobs: false,
  canManageTeam: false, canEditTeamPermissions: false,
  canViewFieldEvidence: false, canManageFieldEvidence: false, canManageForms: false,
  canRunReports: false, canSearchCustomers: false, canViewLeads: false, canManageLeads: false,
};

function memberPermissions(body: Record<string, unknown>, current?: Record<string, unknown>): MemberPermissions {
  const value = (key: keyof Omit<MemberPermissions, "scheduleScope" | "jobScope">, column: string) => body[key] === undefined
    ? current ? Boolean(current[column]) : SAFE_MEMBER_PERMISSIONS[key]
    : body[key] === true;
  const canManageLeads = value("canManageLeads", "can_manage_leads");
  const canManageQuotes = value("canManageQuotes", "can_manage_quotes");
  const canSendQuotes = value("canSendQuotes", "can_send_quotes");
  const canManageCustomers = value("canManageCustomers", "can_manage_customers");
  const canManageInvoices = value("canManageInvoices", "can_manage_invoices");
  const canManagePriceBook = value("canManagePriceBook", "can_manage_price_book");
  const canManageFieldEvidence = value("canManageFieldEvidence", "can_manage_field_evidence");
  const canEditTeamPermissions = value("canEditTeamPermissions", "can_edit_team_permissions");
  return {
    canCreateJobs: value("canCreateJobs", "can_create_jobs"),
    canManageJobs: value("canManageJobs", "can_manage_jobs"),
    canAssignJobs: value("canAssignJobs", "can_assign_jobs"),
    jobScope: body.jobScope === undefined
      ? current?.job_scope === "team" ? "team" : "own"
      : body.jobScope === "team" ? "team" : "own",
    canViewCustomers: value("canViewCustomers", "can_view_customers") || canManageCustomers,
    canManageCustomers,
    canViewQuotes: value("canViewQuotes", "can_view_quotes") || canManageQuotes || canSendQuotes,
    canManageQuotes: canManageQuotes || canSendQuotes,
    canSendQuotes, canSendSms: value("canSendSms", "can_send_sms"),
    canReceiveCustomerQaNotifications: value("canReceiveCustomerQaNotifications", "can_receive_customer_qa_notifications"),
    canViewInvoices: value("canViewInvoices", "can_view_invoices") || canManageInvoices,
    canManageInvoices,
    canViewPriceBook: value("canViewPriceBook", "can_view_price_book") || canManagePriceBook,
    canManagePriceBook,
    canApplyDiscounts: value("canApplyDiscounts", "can_apply_discounts"),
    scheduleScope: body.scheduleScope === undefined
      ? current?.schedule_scope === "team" ? "team" : "own"
      : body.scheduleScope === "team" ? "team" : "own",
    canRescheduleJobs: value("canRescheduleJobs", "can_reschedule_jobs"),
    canManageTeam: value("canManageTeam", "can_manage_team") || canEditTeamPermissions,
    canEditTeamPermissions,
    canViewFieldEvidence: value("canViewFieldEvidence", "can_view_field_evidence") || canManageFieldEvidence,
    canManageFieldEvidence,
    canManageForms: value("canManageForms", "can_manage_forms"),
    canRunReports: value("canRunReports", "can_run_reports"),
    canSearchCustomers: value("canSearchCustomers", "can_search_customers"),
    canViewLeads: value("canViewLeads", "can_view_leads") || canManageLeads, canManageLeads,
  };
}

function permissionBindings(value: MemberPermissions) {
  return [
    value.canCreateJobs ? 1 : 0, value.canManageJobs ? 1 : 0, value.canAssignJobs ? 1 : 0, value.jobScope,
    value.canViewCustomers ? 1 : 0, value.canManageCustomers ? 1 : 0,
    value.canViewQuotes ? 1 : 0, value.canManageQuotes ? 1 : 0, value.canSendQuotes ? 1 : 0, value.canSendSms ? 1 : 0, value.canReceiveCustomerQaNotifications ? 1 : 0,
    value.canViewInvoices ? 1 : 0, value.canManageInvoices ? 1 : 0,
    value.canViewPriceBook ? 1 : 0, value.canManagePriceBook ? 1 : 0, value.canApplyDiscounts ? 1 : 0,
    value.scheduleScope, value.canRescheduleJobs ? 1 : 0,
    value.canManageTeam ? 1 : 0, value.canEditTeamPermissions ? 1 : 0,
    value.canViewFieldEvidence ? 1 : 0, value.canManageFieldEvidence ? 1 : 0, value.canManageForms ? 1 : 0,
    value.canRunReports ? 1 : 0, value.canSearchCustomers ? 1 : 0, value.canViewLeads ? 1 : 0, value.canManageLeads ? 1 : 0,
  ];
}

function hasPermissionMutation(body: Record<string, unknown>) {
  return Boolean(body.permissions && typeof body.permissions === "object" && !Array.isArray(body.permissions))
    || [...PERMISSION_KEYS].some((key) => body[key] !== undefined);
}

function assertPermissionGrant(access: TeamAccess, permissions: MemberPermissions, before?: MemberPermissions) {
  if (access.isOwner) return;
  if (!access.canEditTeamPermissions) throw new Error("PERMISSION_EDIT_REQUIRED");
  for (const key of BOOLEAN_PERMISSION_KEYS) {
    if (permissions[key] !== Boolean(before?.[key]) && !access[key]) throw new Error("PERMISSION_ESCALATION");
  }
  if (permissions.jobScope !== (before?.jobScope ?? "own") && access.jobScope !== "team") {
    throw new Error("PERMISSION_ESCALATION");
  }
  if (permissions.scheduleScope !== (before?.scheduleScope ?? "own") && access.scheduleScope !== "team") {
    throw new Error("PERMISSION_ESCALATION");
  }
}

// Check effective grants, not a preset name or the raw form. A reactivation or
// replacement sign-in can restore all existing grants without changing a switch.
function checkManagementGrant(access: TeamAccess, after: MemberPermissions, before?: MemberPermissions) {
  const grantsManagement = (after.canManageTeam && !before?.canManageTeam)
    || (after.canEditTeamPermissions && !before?.canEditTeamPermissions);
  if (!grantsManagement) return false;
  if (access.fieldSessionId) throw new Error("BUSINESS_SIGN_IN_REQUIRED");
  if (!recentAccessSignIn(access.identity)) throw new Error("RECENT_AUTH_REQUIRED");
  return true;
}

function memberMutationActorGuard(access: TeamAccess, before: MemberPermissions, after: MemberPermissions,
  permissionsChanged: boolean, signInTarget?: Record<string, unknown>) {
  if (access.isOwner) return { sql: "", bindings: [] as unknown[] };
  if (signInTarget && !canManageMemberSignIn(access, signInTarget)) throw new Error("SIGN_IN_AUTHORITY");
  const signIn = signInTarget && memberSignInGuard(access, String(signInTarget.id));
  const clauses = ["actor.can_manage_team = 1", "NOT EXISTS (SELECT 1 FROM trade_crew_members crew WHERE crew.owner_uid = actor.owner_uid AND crew.member_id = actor.id)"];
  if (permissionsChanged) {
    clauses.push("actor.can_edit_team_permissions = 1", "actor.id <> trade_team_members.id");
    for (const key of BOOLEAN_PERMISSION_KEYS) {
      if (after[key] !== before[key]) clauses.push(`actor.${PERMISSION_COLUMNS[key]} = 1`);
    }
    if (after.jobScope !== before.jobScope) clauses.push("actor.job_scope = 'team'");
    if (after.scheduleScope !== before.scheduleScope) clauses.push("actor.schedule_scope = 'team'");
  }
  return {
    sql: ` AND EXISTS (SELECT 1 FROM trade_team_members actor
      WHERE actor.id = ? AND actor.owner_uid = ? AND actor.member_uid = ? AND actor.status = 'active'
        AND ${clauses.join(" AND ")})` + (signIn ? " AND " + signIn.sql : ""),
    bindings: [access.memberId, access.ownerUid, access.actorUid, ...(signIn?.values ?? [])],
  };
}

function memberCreateActorGuard(access: TeamAccess, permissions: MemberPermissions, permissionsChanged: boolean) {
  if (access.isOwner) return { sql: "1 = 1", bindings: [] as unknown[] };
  const clauses = ["actor.can_manage_team = 1", "NOT EXISTS (SELECT 1 FROM trade_crew_members crew WHERE crew.owner_uid = actor.owner_uid AND crew.member_id = actor.id)"];
  if (permissionsChanged) {
    clauses.push("actor.can_edit_team_permissions = 1");
    for (const key of BOOLEAN_PERMISSION_KEYS) {
      if (permissions[key]) clauses.push(`actor.${PERMISSION_COLUMNS[key]} = 1`);
    }
    if (permissions.jobScope === "team") clauses.push("actor.job_scope = 'team'");
    if (permissions.scheduleScope === "team") clauses.push("actor.schedule_scope = 'team'");
  }
  return {
    sql: `EXISTS (SELECT 1 FROM trade_team_members actor WHERE actor.id = ? AND actor.owner_uid = ?
      AND actor.member_uid = ? AND actor.status = 'active' AND ${clauses.join(" AND ")})`,
    bindings: [access.memberId, access.ownerUid, access.actorUid],
  };
}

// A saved role is a starting point. Only the checked, audited member columns grant access.
function rolePermissions(input: unknown) {
  const values = permissionInput({ permissions: input });
  if (Object.keys(values).length !== PERMISSION_KEYS.size) throw new Error("PERMISSIONS_INVALID");
  return memberPermissions(values);
}

async function accessRoles(access: TeamAccess) {
  if (!canManageTeam(access) || !(access.isOwner || access.canEditTeamPermissions)) throw new Error("PERMISSION_EDIT_REQUIRED");
  const roles = await getD1().prepare(`SELECT id, name, revision, permissions_json FROM trade_access_roles
    WHERE owner_uid = ? ORDER BY name COLLATE NOCASE`).bind(access.ownerUid)
    .all<{ id: string; name: string; revision: number; permissions_json: string }>();
  return roles.results.map(({ id, name, revision, permissions_json }) => ({
    id, name, revision, permissions: rolePermissions(JSON.parse(permissions_json)),
  }));
}

const SAVED_ACCESS_ROLE = `(SELECT json_extract(event.metadata, '$.accessRole') FROM trade_team_member_events event
  WHERE event.owner_uid = trade_team_members.owner_uid AND event.team_member_id = trade_team_members.id
    AND event.event_type IN ('member.created','member.updated','member.invitation_updated','member.invited')
    AND (event.event_type <> 'member.updated' OR json_extract(event.metadata, '$.permissionsChanged') = 1)
  ORDER BY event.created_at DESC, event.rowid DESC LIMIT 1) saved_access_role`;

async function selectedRole(access: TeamAccess, body: Record<string, unknown>, saved?: unknown) {
  if (!body.accessRoleId) return;
  if (!hasPermissionMutation(body)) throw new Error("PERMISSIONS_INVALID");
  const role = (await accessRoles(access)).find(item => item.id === body.accessRoleId);
  if (!role || role.revision !== body.accessRoleRevision) throw new Error("ROLE_CONFLICT");
  // Retaining a role still requires the regular grant checks on every changed switch.
  const previous = typeof saved === "string" ? JSON.parse(saved) : undefined;
  if (previous?.id !== role.id || previous?.revision !== role.revision) assertPermissionGrant(access, role.permissions);
  return role;
}

async function changeRole(access: TeamAccess, body: Record<string, unknown>, remove: boolean) {
  const roles = await accessRoles(access);
  const current = roles.find(role => role.id === body.accessRoleId);
  if ((body.accessRoleId !== undefined || remove) && (!current || current.revision !== body.accessRoleRevision)) {
    throw new Error("ROLE_CONFLICT");
  }
  if (current) assertPermissionGrant(access, current.permissions);
  const db = getD1();
  const id = current?.id ?? crypto.randomUUID();
  const permissions = remove && current ? current.permissions : rolePermissions(body.permissions);
  assertPermissionGrant(access, permissions);
  const name = remove ? current?.name : cleanAdminText(body.name, 61).normalize("NFKC").replace(/\s+/g, " ").trim();
  if (!name || name.length > 60) return adminJson({ok:false, error:"Enter a role name of up to 60 characters."}, 400);
  if (!remove && roles.some(role => role.id !== id && role.name.toLowerCase() === name.toLowerCase())) {
    return adminJson({ok:false, error:"That role name is in use. Select the saved role to update it or choose a different name."}, 409);
  }
  if (!current && roles.length >= 50) return adminJson({ok:false, error:"This business has 50 roles. Remove an unused role before adding another."}, 409);
  const guard = memberCreateActorGuard(access, permissions, true);
  const now = new Date().toISOString();
  const result = remove
    ? await db.prepare(`DELETE FROM trade_access_roles WHERE owner_uid=? AND id=? AND revision=? AND ${guard.sql}`)
      .bind(access.ownerUid, id, current?.revision, ...guard.bindings).run()
    : current
      ? await db.prepare(`UPDATE OR IGNORE trade_access_roles SET name=?,permissions_json=?,updated_by=?,updated_at=?,revision=revision+1
        WHERE owner_uid=? AND id=? AND revision=? AND ${guard.sql}`)
        .bind(name, JSON.stringify(permissions), access.actorUid, now, access.ownerUid, id, current.revision, ...guard.bindings).run()
      : await db.prepare(`INSERT OR IGNORE INTO trade_access_roles (owner_uid,id,name,permissions_json,updated_by,updated_at)
        SELECT ?,?,?,?,?,? WHERE (SELECT count(*) FROM trade_access_roles WHERE owner_uid=?) < 50 AND ${guard.sql}`)
        .bind(access.ownerUid, id, name, JSON.stringify(permissions), access.actorUid, now, access.ownerUid, ...guard.bindings).run();
  if (!result.meta.changes) throw new Error("ROLE_CONFLICT");
  return adminJson({ ok: true, roles: await accessRoles(access), savedId: remove ? null : id });
}

function conditionalMemberAuditStatement(db: D1Database, access: TeamAccess, memberId: string,
  eventType: string, metadata: Record<string, unknown>, updatedAt: string, afterPreviousChange = false) {
  return db.prepare(`INSERT INTO trade_team_member_events
    (id, owner_uid, team_member_id, actor_uid, entity_type, entity_id, event_type, metadata, created_at)
    SELECT ?, ?, ?, ?, 'member', ?, ?, ?, ?
    WHERE ${afterPreviousChange ? "changes() = 1 AND " : ""}EXISTS (SELECT 1 FROM trade_team_members WHERE id = ? AND owner_uid = ? AND updated_at = ?)`)
    .bind(crypto.randomUUID(), access.ownerUid, memberId, access.actorUid, memberId,
      eventType, JSON.stringify(metadata), updatedAt, memberId, access.ownerUid, updatedAt);
}

function memberAccessRevocationStatements(db: D1Database, access: TeamAccess, memberId: string,
  status: "suspended" | "archived", now: string) {
  return [
    db.prepare(`UPDATE trade_mobile_devices
      SET status = 'revoked', push_token = '', voip_push_token = '', native_call_capable = 0, push_token_updated_at = ?, revoked_at = ?,
        revoked_by_uid = ?, updated_at = ?
      WHERE owner_uid = ? AND member_id = ? AND status = 'active'
        AND EXISTS (SELECT 1 FROM trade_team_members member
          WHERE member.id = ? AND member.owner_uid = ? AND member.status = ? AND member.updated_at = ?)`)
      .bind(now, now, access.actorUid, now, access.ownerUid, memberId, memberId, access.ownerUid, status, now),
    db.prepare(`UPDATE trade_team_invites SET consumed_at = ?
      WHERE owner_uid = ? AND team_member_id = ? AND consumed_at = ''
        AND EXISTS (SELECT 1 FROM trade_team_members member
          WHERE member.id = trade_team_invites.team_member_id AND member.owner_uid = trade_team_invites.owner_uid
            AND member.status = ? AND member.updated_at = ?)`)
      .bind(now, access.ownerUid, memberId, status, now),
    db.prepare(`UPDATE trade_field_access_codes SET status = 'revoked', updated_at = ?
      WHERE owner_uid = ? AND team_member_id = ? AND status = 'active'
        AND EXISTS (SELECT 1 FROM trade_team_members member
          WHERE member.id = trade_field_access_codes.team_member_id AND member.owner_uid = trade_field_access_codes.owner_uid
            AND member.status = ? AND member.updated_at = ?)`)
      .bind(now, access.ownerUid, memberId, status, now),
    db.prepare(`UPDATE trade_field_sessions SET status = 'revoked', revoked_at = ?, updated_at = ?
      WHERE owner_uid = ? AND team_member_id = ? AND status = 'active'
        AND EXISTS (SELECT 1 FROM trade_team_members member
          WHERE member.id = trade_field_sessions.team_member_id AND member.owner_uid = trade_field_sessions.owner_uid
            AND member.status = ? AND member.updated_at = ?)`)
      .bind(now, now, access.ownerUid, memberId, status, now),
  ];
}

function inviteReplacementStatements(db: D1Database, access: TeamAccess, memberId: string,
  inviteId: string, inviteTokenHash: string, expiresAt: string, now: string) {
  return [
    db.prepare(`DELETE FROM trade_team_invites
      WHERE team_member_id = ? AND owner_uid = ? AND consumed_at = ''
        AND EXISTS (SELECT 1 FROM trade_team_members member
          WHERE member.id = trade_team_invites.team_member_id
            AND member.owner_uid = trade_team_invites.owner_uid AND member.updated_at = ?)`)
      .bind(memberId, access.ownerUid, now),
    db.prepare(`INSERT INTO trade_team_invites
      (id, team_member_id, owner_uid, token_hash, expires_at, consumed_at, created_at)
      SELECT ?, ?, ?, ?, ?, '', ?
      WHERE EXISTS (SELECT 1 FROM trade_team_members member
        WHERE member.id = ? AND member.owner_uid = ? AND member.updated_at = ?
          AND member.member_uid = '' AND member.status = 'active')`)
      .bind(inviteId, memberId, access.ownerUid, inviteTokenHash, expiresAt, now,
        memberId, access.ownerUid, now),
    db.prepare(`INSERT INTO trade_team_member_events
      (id, owner_uid, team_member_id, actor_uid, entity_type, entity_id, event_type, metadata, created_at)
      SELECT ?, ?, ?, ?, 'member', ?, 'member.invite_issued', ?, ?
      WHERE EXISTS (SELECT 1 FROM trade_team_invites WHERE id = ? AND owner_uid = ? AND team_member_id = ?)`)
      .bind(crypto.randomUUID(), access.ownerUid, memberId, access.actorUid, memberId,
        JSON.stringify({ expiresAt }), now, inviteId, access.ownerUid, memberId),
  ];
}

function errorResponse(error: unknown, assignment = false) {
  if (error instanceof TradeTeamInvitationError) {
    return adminJson({ ok: false, code: error.code, error: error.publicMessage }, error.status);
  }
  const mfa = mfaErrorResponse(error);
  if (mfa) return mfa;
  const conflict = creditexMutationConflict(error);
  if (conflict) return adminJson({ ok: false, code: conflict.code, error: conflict.message }, conflict.status);
  if (error instanceof CreditexComplianceError) return adminJson({ ok: false, code: error.code,
    error: assignment ? `Assignment not saved. ${error.message}` : error.message, trainingModules: error.trainingModules }, error.status);
  const code = error instanceof Error ? error.message : "";
  if (code.includes("CREW_SCOPE_REQUIRED")) return adminJson({ ok: false, error: "Crew members have assigned-work access. Remove the person from their crew before granting whole-business or financial access." }, 400);
  if (code === "AUTH_REQUIRED") return adminJson({ ok: false, error: "Sign in to continue." }, 401);
  if (code === "BUSINESS_SIGN_IN_REQUIRED") return adminJson({ ok: false, code,
    error: "No changes saved. To give manager access, sign in with your business email or ask the owner to do this." }, 403);
  if (code === "RECENT_AUTH_REQUIRED") return adminJson({ ok: false, code,
    error: `No changes saved. To give manager access, sign in again with your business email and retry within ${ACCESS_CHANGE_WINDOW_MINUTES} minutes.` }, 403);
  if (code === "TEAM_ACCESS_RECORD_REQUIRED") return adminJson({ ok: false, error: "No active team access was found for this account." }, 404);
  if (code === "TEAM_ACCESS_REQUIRED") return adminJson({ ok: false, error: "Team access requires an administrator grant on the installer account." }, 403);
  if (code === "ACCOUNT_INACTIVE") return adminJson({ ok: false, error: "This installer account is not active." }, 403);
  if (code === "INSTALLER_ONLY") return adminJson({ ok: false, error: "Team operations are available to installer accounts only." }, 403);
  if (code === "OWNER_REQUIRED") return adminJson({ ok: false, error: "Only the business owner can manage team accounts." }, 403);
  if (code === "PERMISSION_EDIT_REQUIRED") return adminJson({ ok: false, error: "Your account cannot change team access permissions." }, 403);
  if (code === "SIGN_IN_AUTHORITY") return adminJson({ ok: false, error: "This person has access you do not have. Ask the business owner to change their sign-in details." }, 403);
  if (code === "ROLE_CONFLICT") return adminJson({ ok: false, error: "This role or your access changed. Reopen Permissions, check the current role and try again." }, 409);
  if (code === "PERMISSION_SELF_EDIT") return adminJson({ ok: false, error: "Team members cannot change their own access permissions." }, 403);
  if (code === "MEMBER_SELF_LIFECYCLE") return adminJson({ ok: false, error: "Team members cannot deactivate or reactivate their own access." }, 403);
  if (code === "PERMISSION_ESCALATION") return adminJson({ ok: false, error: "You cannot grant or remove access beyond your own permissions or scopes. Ask the business owner to make this change." }, 403);
  if (code === "DISPATCH_REQUIRED") return adminJson({ ok: false, error: "Your team access does not allow job changes." }, 403);
  if (code === "ASSIGN_REQUIRED") return adminJson({ ok: false, error: "Assignment not saved. You don’t have permission to assign this job to that worker. Ask the business owner or a manager to assign it." }, 403);
  if (code === "JOB_NOT_ASSIGNED") return adminJson({ ok: false, error: "This job is not assigned to your team account." }, 403);
  if (code === "JOB_NOT_FOUND") return adminJson({ ok: false, error: "Job record not found." }, 404);
  if (code === "TERMINAL_JOB_LOCKED") return adminJson({ ok: false, error: "Imported jobs must first be started in TLink. Completed and cancelled jobs are locked." }, 409);
  if (code === "ONLINE_MUTATION_CONFLICT") return adminJson({ ok: false, code: "REVISION_CONFLICT", error: "This job changed elsewhere. Refresh it before saving." }, 409);
  if (code === "RENTAL_ACTIVE_APPOINTMENT") return adminJson({ ok: false, error: "This rental assessment has an active appointment. Move or cancel it in Schedule before changing the assessor." }, 409);
  if (isRentalInspectionAssignmentConflict(error)) return adminJson({ ok: false, code: "REVISION_CONFLICT", error: "This rental assessment assignment changed elsewhere. Refresh it before saving." }, 409);
  if (code === "MEMBER_NOT_FOUND") return adminJson({ ok: false, error: "Team member not found." }, 404);
  if (code === "PERMISSIONS_INVALID") return adminJson({ ok: false, error: "Check the saved permission values and access scopes." }, 400);
  if (code === "PERMISSIONS_CONFLICT") return adminJson({ ok: false, error: "A permission is still on after its required access was turned off. Turn off the dependent permission first." }, 400);
  if (code === "CAPABILITY_NOT_ALLOWED") return adminJson({ ok: false, error: "Choose only services saved on this business profile." }, 400);
  if (code === "MEMBER_SERVICE_STATES_INVALID") return adminJson({ ok: false, code, error: "Choose at least one of the business's service states, without duplicates, or use all business regions." }, 400);
  if (code === "OWNER_SERVICE_STATES_INHERIT") return adminJson({ ok: false, code, error: "The business owner's training covers all business service regions. Edit those regions in the business profile." }, 400);
  if (code === "MEMBER_CAPABILITY_REQUIRED") return adminJson({ ok: false, error: "Assignment not saved. This worker does not have the job’s service listed. Choose another worker or ask a manager to check Services performed on site in Team." }, 409);
  if (code === "PHONE_INVALID") return adminJson({ ok: false, error: "Enter a valid phone number using digits and standard phone symbols." }, 400);
  if (code === "FIELD_USERNAME_INVALID") return adminJson({ ok: false, error: "Enter a TLink username with at least two characters." }, 400);
  if (code === "SCHEDULE_COLOUR_INVALID") return adminJson({ ok: false, error: "Choose one of the available schedule colours." }, 400);
  if (code === "MEMBER_CONFLICT") return adminJson({ ok: false, code: "REVISION_CONFLICT", error: "This team member changed elsewhere. Reload before saving." }, 409);
  return adminJson({ ok: false, error: "The team request could not be completed." }, 500);
}

function base64Url(bytes: Uint8Array) {
  let binary = "";
  bytes.forEach((value) => { binary += String.fromCharCode(value); });
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

type RosterOptions = {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: string;
  capability?: string;
  memberId?: string;
  assigneePage?: number;
  assigneePageSize?: number;
  assigneeSearch?: string;
  assigneeCapability?: string;
};

async function teamPayload(access: TeamAccess, options: RosterOptions = {}) {
  const db = getD1();
  const ownerBranding = await db.prepare("SELECT brand_theme_key FROM trade_accounts WHERE firebase_uid = ?")
    .bind(access.ownerUid).first<{ brand_theme_key: string }>();
  const brandThemeKey = TRADE_BRAND_THEME_KEYS.find((key) => key === ownerBranding?.brand_theme_key) || DEFAULT_TRADE_BRAND_THEME;
  const businessServiceStates = await getBusinessServiceStates(db, access.ownerUid);
  const page = Math.max(1, Math.floor(Number(options.page) || 1));
  const pageSize = Math.min(ROSTER_PAGE_SIZE_MAX, Math.max(1, Math.floor(Number(options.pageSize) || ROSTER_PAGE_SIZE)));
  const rosterSearch = cleanAdminText(options.search, 120).toLowerCase();
  const now = new Date();
  const requestedStatus = String(options.status || "");
  const rosterStatus = ROSTER_STATUS_FILTERS.has(requestedStatus) || ACTIVE_ROSTER_REVIEWS.has(requestedStatus) ? requestedStatus : "all";
  const rosterCapability = cleanAdminText(options.capability, 80);
  const rosterMemberId = cleanAdminText(options.memberId, 180);
  const assigneePage = Math.max(1, Math.floor(Number(options.assigneePage) || 1));
  const assigneePageSize = Math.min(50, Math.max(1, Math.floor(Number(options.assigneePageSize) || 25)));
  const assigneeSearch = cleanAdminText(options.assigneeSearch, 120).toLowerCase();
  const assigneeCapability = cleanAdminText(options.assigneeCapability, 80);
  const memberFiles = "file.owner_uid = trade_team_members.owner_uid AND file.team_member_id = trade_team_members.id AND file.status = 'active' AND file.owner_private = 0";
  const datedFiles = memberFiles + " AND file.expires_at <> '' AND date(file.expires_at, '+0 days') = file.expires_at";
  const conditions = ["owner_uid = ?", rosterStatus === "archived" ? "status = 'archived'" : "status <> 'archived'"];
  const bindings: unknown[] = [access.ownerUid];
  if (rosterMemberId) {
    conditions.push("id = ?");
    bindings.push(rosterMemberId);
  }
  if (rosterSearch) {
    const matches = ["instr(lower(display_name), ?)", "instr(lower(email), ?)", "instr(lower(first_name || ' ' || last_name), ?)", "instr(field_username_normalized, ?)"];
    bindings.push(rosterSearch, rosterSearch, rosterSearch, rosterSearch);
    const digits = PHONE_ALLOWED_PATTERN.test(rosterSearch) ? rosterSearch.replace(/\D/g, "") : "";
    if (digits) {
      const phone = "replace(replace(replace(replace(replace(replace(phone, '+', ''), ' ', ''), '-', ''), '(', ''), ')', ''), '.', '')";
      const numbers = [digits];
      if (/^0[23478]/.test(digits)) numbers.push("61" + digits.slice(1));
      if (/^61[23478]/.test(digits)) numbers.push("0" + digits.slice(2));
      for (const number of numbers) {
        matches.push("instr(" + phone + ", ?)");
        bindings.push(number);
      }
    }
    conditions.push("(" + matches.join(" OR ") + ")");
  }
  if (ACTIVE_ROSTER_REVIEWS.has(rosterStatus)) conditions.push("status = 'active'");
  if (rosterStatus === "documents") {
    conditions.push("EXISTS (SELECT 1 FROM trade_team_member_files file WHERE " + datedFiles + " AND file.expires_at <= date(?, '+' || ? || ' days'))");
    bindings.push(now.toISOString().slice(0, 10), WARNING_WINDOW_DAYS);
  }
  if (rosterStatus === "not_joined") conditions.push("member_uid = '' AND last_active_at = ''");
  if (rosterStatus === "team_managers" || rosterStatus === "access_managers") {
    const column = rosterStatus === "team_managers" ? "can_manage_team" : "can_edit_team_permissions";
    conditions.push(`(member_uid = owner_uid OR (${column} = 1 AND NOT EXISTS (
      SELECT 1 FROM trade_crew_members membership JOIN trade_crews crew
        ON crew.id = membership.crew_id AND crew.owner_uid = membership.owner_uid
      WHERE membership.owner_uid = trade_team_members.owner_uid AND membership.member_id = trade_team_members.id)))`);
  }
  if (rosterStatus === "extended_access") {
    const extra = BOOLEAN_PERMISSION_KEYS.filter(key => key !== "canViewFieldEvidence" && key !== "canManageFieldEvidence");
    conditions.push(`member_uid <> owner_uid AND (job_scope = 'team' OR schedule_scope = 'team'
      OR ${extra.map(key => PERMISSION_COLUMNS[key] + " = 1").join(" OR ")})`);
  }
  if (rosterStatus === "suspended") { conditions.push("status = 'suspended'"); }
  if (rosterStatus === "invited") {
    conditions.push(`status = 'active' AND EXISTS (SELECT 1 FROM trade_team_invites pending_invite
      WHERE pending_invite.team_member_id = trade_team_members.id
        AND pending_invite.owner_uid = trade_team_members.owner_uid
        AND pending_invite.consumed_at = '' AND pending_invite.expires_at > ?)`);
    bindings.push(now.toISOString());
  }
  if (rosterStatus === "active") {
    conditions.push(`status = 'active' AND NOT EXISTS (SELECT 1 FROM trade_team_invites pending_invite
      WHERE pending_invite.team_member_id = trade_team_members.id
        AND pending_invite.owner_uid = trade_team_members.owner_uid
        AND pending_invite.consumed_at = '' AND pending_invite.expires_at > ?)`);
    bindings.push(now.toISOString());
  }
  if (rosterCapability) {
    conditions.push("EXISTS (SELECT 1 FROM json_each(trade_team_members.capabilities) WHERE value IN (SELECT value FROM json_each(?)))");
    bindings.push(JSON.stringify(serviceCapabilityIds(rosterCapability)));
  }
  const where = conditions.join(" AND ");
  const rosterTotalRow = !canManageTeam(access) ? null : await db.prepare(`SELECT COUNT(*) count
    FROM trade_team_members WHERE ${where}`).bind(...bindings).first<Record<string, unknown>>();
  const rosterTotal = Number(rosterTotalRow?.count || 0);
  const offset = (page - 1) * pageSize;
  const memberRows = !canManageTeam(access) ? { results: [] as Record<string, unknown>[] } : await db.prepare(`SELECT id, member_uid, email, display_name,
      first_name, last_name, phone, field_username, schedule_colour, capabilities, service_states, status,
      can_create_jobs, can_manage_jobs, can_assign_jobs, job_scope, can_view_customers, can_manage_customers,
      can_view_quotes, can_manage_quotes, can_send_quotes, can_send_sms, can_receive_customer_qa_notifications, can_view_invoices, can_manage_invoices,
      can_view_price_book, can_manage_price_book, can_apply_discounts, schedule_scope,
      can_reschedule_jobs, can_manage_team, can_edit_team_permissions,
      can_view_field_evidence, can_manage_field_evidence, can_manage_forms, can_run_reports, can_search_customers, can_view_leads, can_manage_leads,
      invited_at, accepted_at, last_active_at, updated_at,
      (SELECT CASE WHEN crew.lead_member_id = membership.member_id THEN 'lead' ELSE 'member' END
        FROM trade_crew_members membership JOIN trade_crews crew
          ON crew.id = membership.crew_id AND crew.owner_uid = membership.owner_uid
        WHERE membership.owner_uid = trade_team_members.owner_uid AND membership.member_id = trade_team_members.id
          AND trade_team_members.member_uid <> trade_team_members.owner_uid LIMIT 1) crew_position,
      ${SAVED_ACCESS_ROLE},
      ${access.isOwner ? `CASE WHEN status = 'active' AND member_uid <> owner_uid AND can_manage_team = 1 THEN
        (SELECT event.created_at FROM trade_team_member_events event
          WHERE event.owner_uid = trade_team_members.owner_uid AND event.team_member_id = trade_team_members.id
            AND event.entity_type = 'member' AND event.created_at >= strftime('%Y-%m-%dT%H:%M:%fZ','now','-7 days')
            AND (json_extract(event.metadata, '$.managementGrant') = 1 OR event.event_type = 'member.restored')
          ORDER BY event.created_at DESC LIMIT 1)
        END recent_management_access,` : ""}
      CASE WHEN status = 'active' THEN ${tradeTeamPresenceStatusSql("trade_team_members.id", "trade_team_members.owner_uid")} ELSE NULL END presence,
      (SELECT COUNT(*) FROM trade_team_member_files file WHERE ${memberFiles}) file_count,
      CASE WHEN status = 'active' THEN (SELECT MIN(file.expires_at) FROM trade_team_member_files file WHERE ${datedFiles}) END first_document_expiry,
      EXISTS(SELECT 1 FROM trade_team_invites i WHERE i.team_member_id = trade_team_members.id AND i.consumed_at = '' AND i.expires_at > ?) invite_pending
    FROM trade_team_members WHERE ${where}
    ORDER BY status = 'active' DESC, display_name COLLATE NOCASE, email COLLATE NOCASE, id
    LIMIT ? OFFSET ?`)
    .bind(now.toISOString(), ...bindings, pageSize, offset).all<Record<string, unknown>>();
  const assigneeConditions = ["owner_uid = ?", "status = 'active'"];
  const assigneeBindings: unknown[] = [access.ownerUid];
  if (access.crewId) {
    assigneeConditions.push("id IN (SELECT value FROM json_each(?))");
    assigneeBindings.push(JSON.stringify(access.crewMemberIds || [access.memberId]));
  }
  if (assigneeSearch) {
    assigneeConditions.push("lower(display_name) LIKE ?");
    assigneeBindings.push(`%${assigneeSearch.replaceAll("%", "\\%").replaceAll("_", "\\_")}%`);
  }
  if (assigneeCapability) {
    assigneeConditions.push("(member_uid = owner_uid OR EXISTS (SELECT 1 FROM json_each(trade_team_members.capabilities) WHERE value IN (SELECT value FROM json_each(?))))");
    assigneeBindings.push(JSON.stringify(serviceCapabilityIds(assigneeCapability)));
  }
  const canListAssignees = access.isOwner || access.canAssignJobs;
  const assigneeWhere = assigneeConditions.join(" AND ");
  const assigneeTotal = !canListAssignees ? 0 : Number((await db.prepare(`SELECT COUNT(*) count
    FROM trade_team_members WHERE ${assigneeWhere}`).bind(...assigneeBindings).first<Record<string, unknown>>())?.count || 0);
  const assigneeRows = !canListAssignees ? { results: [] as Record<string, unknown>[] } : await db.prepare(`SELECT id, member_uid, display_name, status, capabilities, service_states
      FROM trade_team_members WHERE ${assigneeWhere}
      ORDER BY display_name COLLATE NOCASE, id
      LIMIT ? OFFSET ?`).bind(...assigneeBindings, assigneePageSize, (assigneePage - 1) * assigneePageSize)
      .all<Record<string, unknown>>();
  return {
    businessServiceStates,
    access: { businessName: access.businessName, displayName: access.displayName, brandThemeKey,
      memberId: access.memberId,
      isOwner: access.isOwner, canManageTeam: canManageTeam(access), crewId: access.crewId, crewLead: access.crewLead,
      permissions: { crewLead: access.crewLead, canCreateJobs: access.canCreateJobs, canManageJobs: access.canManageJobs,
        canAssignJobs: access.canAssignJobs,
        jobScope: access.jobScope, canViewCustomers: access.canViewCustomers,
        canManageCustomers: access.canManageCustomers,
        canViewQuotes: access.canViewQuotes, canManageQuotes: access.canManageQuotes,
        canSendQuotes: access.canSendQuotes, canSendSms: access.isOwner || Boolean(access.canSendSms),
        canReceiveCustomerQaNotifications: access.isOwner || access.canReceiveCustomerQaNotifications, canViewInvoices: access.canViewInvoices,
        canManageInvoices: access.canManageInvoices, canViewPriceBook: access.canViewPriceBook,
        canManagePriceBook: access.canManagePriceBook, canApplyDiscounts: access.canApplyDiscounts,
        scheduleScope: access.scheduleScope,
        canRescheduleJobs: access.canRescheduleJobs,
        canManageTeam: access.canManageTeam, canEditTeamPermissions: access.canEditTeamPermissions,
        canViewFieldEvidence: access.canViewFieldEvidence,
        canManageFieldEvidence: access.canManageFieldEvidence,
        canManageForms: access.canManageForms,
        canRunReports: access.canRunReports,
        canViewLeads: access.isOwner || access.canViewLeads, canManageLeads: access.isOwner || access.canManageLeads,
        canSearchCustomers: access.canSearchCustomers } },
    members: memberRows.results.map((row) => ({ id: row.id, email: row.email, displayName: row.display_name,
      crewPosition: row.crew_position || undefined,
      recentManagementAccess: access.isOwner && row.recent_management_access ? String(row.recent_management_access) : undefined,
      accessRole: row.saved_access_role && (access.isOwner || access.canEditTeamPermissions) ? JSON.parse(String(row.saved_access_role)) : undefined,
      firstName: row.first_name, lastName: row.last_name, phone: row.phone, fieldUsername: row.field_username,
      scheduleColour: row.schedule_colour,
      capabilities: savedMemberCapabilities(row.capabilities), staffCode: String(row.id).slice(0, 8).toUpperCase(),
      ...memberServiceStateProjection(row.service_states, businessServiceStates, row.member_uid === access.ownerUid),
      status: row.status,
      presence: row.presence,
      invitedAt: row.invited_at, acceptedAt: row.accepted_at,
      lastActiveAt: row.last_active_at, updatedAt: row.updated_at, hasLogin: Boolean(row.member_uid),
      invitePending: Boolean(row.invite_pending), isOwner: row.member_uid === access.ownerUid,
      fileExpiryStatus: tradeTeamDocumentExpiryStatus(String(row.first_document_expiry || ""), now),
      fileCount: Number(row.file_count || 0), permissions: {
        canCreateJobs: Boolean(row.can_create_jobs), canManageJobs: Boolean(row.can_manage_jobs),
        canAssignJobs: Boolean(row.can_assign_jobs),
        jobScope: row.job_scope === "team" ? "team" : "own",
        canViewCustomers: Boolean(row.can_view_customers), canManageCustomers: Boolean(row.can_manage_customers),
        canViewQuotes: Boolean(row.can_view_quotes), canManageQuotes: Boolean(row.can_manage_quotes),
        canSendQuotes: Boolean(row.can_send_quotes), canSendSms: String(row.member_uid) === access.ownerUid || Boolean(row.can_send_sms),
        canReceiveCustomerQaNotifications: String(row.member_uid) === access.ownerUid || Boolean(row.can_receive_customer_qa_notifications), canViewInvoices: Boolean(row.can_view_invoices),
        canManageInvoices: Boolean(row.can_manage_invoices), canViewPriceBook: Boolean(row.can_view_price_book),
        canManagePriceBook: Boolean(row.can_manage_price_book),
        canApplyDiscounts: Boolean(row.can_apply_discounts),
        scheduleScope: row.schedule_scope === "team" ? "team" : "own",
        canRescheduleJobs: Boolean(row.can_reschedule_jobs),
        canManageTeam: Boolean(row.can_manage_team), canEditTeamPermissions: Boolean(row.can_edit_team_permissions),
        canViewFieldEvidence: Boolean(row.can_view_field_evidence),
        canManageFieldEvidence: Boolean(row.can_manage_field_evidence),
        canManageForms: Boolean(row.can_manage_forms),
        canRunReports: Boolean(row.can_run_reports),
        canViewLeads: Boolean(row.can_view_leads), canManageLeads: Boolean(row.can_manage_leads),
        canSearchCustomers: Boolean(row.can_search_customers),
      } })),
    assignees: assigneeRows.results.map((row) => ({ id: row.id, displayName: row.display_name,
      status: row.status, capabilities: savedMemberCapabilities(row.capabilities), isSelf: row.id === access.memberId,
      ...memberServiceStateProjection(row.service_states, businessServiceStates, row.member_uid === access.ownerUid),
      isOwner: row.member_uid === access.ownerUid })),
    assigneeRoster: { page: assigneePage, pageSize: assigneePageSize, total: assigneeTotal,
      totalPages: Math.max(1, Math.ceil(assigneeTotal / assigneePageSize)), search: assigneeSearch,
      capability: assigneeCapability },
    roster: { page, pageSize, total: rosterTotal, totalPages: Math.max(1, Math.ceil(rosterTotal / pageSize)),
      search: rosterSearch, status: rosterStatus, capability: rosterCapability },

  };
}

async function mutableAssignedJobState(
  db: D1Database,
  access: TeamAccess,
  workOrderId: string,
) {
  const assigned = await assignedJob(access, workOrderId);
  const current = await db.prepare(`SELECT w.stage, w.revision, w.assignee_member_id, w.assignee_label,
      w.service_category, w.source_type, d.customer_source
    FROM trade_work_orders w
    LEFT JOIN trade_crm_job_details d ON d.work_order_id = w.id AND d.firebase_uid = w.firebase_uid
    WHERE w.id = ? AND w.firebase_uid = ? AND w.partner_type = 'installer'
      AND w.record_status = 'active'`)
    .bind(workOrderId, access.ownerUid)
    .first<{
      stage: string;
      revision: number;
      assignee_member_id: string;
      assignee_label: string;
      service_category: string;
    }>();
  if (!current) throw new Error("JOB_NOT_FOUND");
  if (Number(current.revision) !== Number(assigned.revision)) throw new Error("ONLINE_MUTATION_CONFLICT");
  if (["imported", "completed", "cancelled"].includes(String(current.stage))) throw new Error("TERMINAL_JOB_LOCKED");
  return current;
}

async function mutableAssignableJobState(db: D1Database, access: TeamAccess, workOrderId: string) {
  const current = await db.prepare(`SELECT stage, revision, assignee_member_id, assignee_label, service_category
    FROM trade_work_orders
    WHERE id = ? AND firebase_uid = ? AND partner_type = 'installer'
      AND record_status = 'active'`)
    .bind(workOrderId, access.ownerUid)
    .first<{
      stage: string;
      revision: number;
      assignee_member_id: string;
      assignee_label: string;
      service_category: string;
    }>();
  if (!current) throw new Error("JOB_NOT_FOUND");
  if (["imported", "completed", "cancelled"].includes(String(current.stage))) throw new Error("TERMINAL_JOB_LOCKED");
  return current;
}

export async function GET(request: Request) {
  if (!sameOrigin(request)) return adminJson({ ok: false, error: "Request origin was not accepted." }, 403);
  try {
    const access = await requireInstallerTeamAccess(request);
    const search = new URL(request.url).searchParams;
    if (search.get("view") === "access_roles") return adminJson({ ok: true, roles: await accessRoles(access) });
    return adminJson({ ok: true, ...(await teamPayload(access, {
      page: Number(search.get("page") || 1), pageSize: Number(search.get("pageSize") || ROSTER_PAGE_SIZE),
      search: search.get("search") || "", status: search.get("status") || "all",
      capability: search.get("capability") || "",
      memberId: search.get("memberId") || "",
      assigneePage: Number(search.get("assigneePage") || 1),
      assigneePageSize: Number(search.get("assigneePageSize") || 25),
      assigneeSearch: search.get("assigneeSearch") || "",
      assigneeCapability: search.get("assigneeCapability") || "",
    })) });
  } catch (error) { return errorResponse(error); }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return adminJson({ ok: false, error: "Request origin was not accepted." }, 403);
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; }
  catch { return adminJson({ ok: false, error: "Invalid team request." }, 400); }
  const action = cleanAdminText(body.action, 30);
  try {
    if (action === "accept_invite") {
      const identity = await requireFirebaseIdentity(request);
      const business = await acceptTradeTeamInvitation(cleanAdminText(body.token, 300), identity);
      return adminJson({ ok: true, accepted: true, ...business });
    }

    const access = await requireInstallerTeamAccess(request);
    if (!canManageTeam(access)) throw new Error("OWNER_REQUIRED");
    if (action === "save_access_role" || action === "remove_access_role") return await changeRole(access, body, action === "remove_access_role");
    if (!["add_member", "invite_member", "reissue_invite"].includes(action)) return adminJson({ ok: false, error: "Unsupported team action." }, 400);
    const db = getD1(); const now = new Date().toISOString();
    const inviteId = crypto.randomUUID();
    const inviteTokenBytes = new Uint8Array(32); crypto.getRandomValues(inviteTokenBytes);
    const inviteToken = base64Url(inviteTokenBytes);
    const inviteTokenHash = await tokenHash(inviteToken);
    const inviteExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    let memberId = cleanAdminText(body.memberId, 180);
    let email = cleanAdminText(body.email, 180).toLowerCase();
    let firstName = cleanAdminText(body.firstName, 80);
    let lastName = cleanAdminText(body.lastName, 80);
    let phone = normalisePhone(body.phone);
    let scheduleColour = cleanAdminText(body.scheduleColour, 20) || "emerald";
    if (!SCHEDULE_COLOURS.has(scheduleColour)) throw new Error("SCHEDULE_COLOUR_INVALID");
    let displayName = cleanAdminText(body.displayName, 100)
      || [firstName, lastName].filter(Boolean).join(" ");
    // Resends load the saved name and username below; they do not need the add-member form again.
    let appUsername = action === "reissue_invite" ? { username: "", normalized: "" }
      : fieldUsername(body.fieldUsername, displayName);
    const requestedPermissions = permissionInput(body);
    let permissions = memberPermissions(requestedPermissions);
    if (hasPermissionMutation(body)) assertPermissionGrant(access, permissions);
    const newMember = action === "add_member" || (action === "invite_member" && !memberId);
    const managementGrant = newMember && checkManagementGrant(access, permissions);
    const accessRole = await selectedRole(access, body);
    let capabilities = memberCapabilities(body.capabilities);
    let serviceStates = await memberServiceStates(db, access.ownerUid, body.serviceStates);
    if (action === "add_member") {
      if (!displayName || (email && !EMAIL_PATTERN.test(email))) {
        return adminJson({ ok: false, error: "Add a valid name, optional login email and phone number." }, 400);
      }
      if (email) {
        const duplicate = await db.prepare("SELECT id FROM trade_team_members WHERE owner_uid = ? AND email = ?")
          .bind(access.ownerUid, email).first();
        if (duplicate) return adminJson({ ok: false, error: "That login email is already used by someone in this team." }, 409);
      }
      const duplicateUsername = await db.prepare(`SELECT id FROM trade_team_members
        WHERE owner_uid = ? AND field_username_normalized = ?`).bind(access.ownerUid, appUsername.normalized).first();
      if (duplicateUsername) return adminJson({ ok: false, error: "That TLink username is already used by someone in this team." }, 409);
      memberId = crypto.randomUUID();
      const createGuard = memberCreateActorGuard(access, permissions, hasPermissionMutation(body));
      const created = await db.batch([
        db.prepare(`INSERT INTO trade_team_members
          (id, owner_uid, member_uid, email, display_name, first_name, last_name, phone, field_username, field_username_normalized, schedule_colour, capabilities, role,
           can_create_jobs, can_manage_jobs, can_assign_jobs, job_scope,
           can_view_customers, can_manage_customers, can_view_quotes, can_manage_quotes, can_send_quotes, can_send_sms, can_receive_customer_qa_notifications,
           can_view_invoices, can_manage_invoices, can_view_price_book, can_manage_price_book, can_apply_discounts,
           schedule_scope, can_reschedule_jobs, can_manage_team, can_edit_team_permissions,
           can_view_field_evidence,
           can_manage_field_evidence, can_manage_forms, can_run_reports, can_search_customers, can_view_leads, can_manage_leads, status, invited_at,
           accepted_at, last_active_at, created_at, updated_at, service_states)
           SELECT ?, ?, '',
             ?, ?, ?, ?, ?, ?, ?, ?,
             ?, ?, ?, ?, ?, ?, ?, ?,
             ?, ?, ?, ?, ?, ?, ?, ?,
             ?, ?, ?, ?, ?, ?, ?, ?,
             ?, ?, ?, ?, ?, 'active', '', '', '', ?, ?, ? WHERE ${createGuard.sql}`)
          .bind(memberId, access.ownerUid, email, displayName, firstName, lastName, phone, appUsername.username, appUsername.normalized, scheduleColour, JSON.stringify(capabilities), "field",
            ...permissionBindings(permissions), now, now, serviceStates, ...createGuard.bindings),
        conditionalMemberAuditStatement(db, access, memberId, "member.created", {
          hasLoginEmail: Boolean(email), permissions, accessRole, managementGrant, serviceStates: serviceStates === null ? null : JSON.parse(serviceStates),
        }, now),
        ...(email ? inviteReplacementStatements(db, access, memberId, inviteId,
          inviteTokenHash, inviteExpiresAt, now) : []),
      ]);
      if (!created[0]?.meta.changes) throw new Error("PERMISSION_ESCALATION");
      if (email && !created[3]?.meta.changes) throw new Error("MEMBER_CONFLICT");
      if (!email) return adminJson({ ok: true, createdMemberId: memberId, ...(await teamPayload(access)) }, 201);
    } else if (action === "reissue_invite") {
      const existing = await db.prepare(`SELECT id, owner_uid, member_uid, email, display_name, first_name, last_name, phone, field_username, field_username_normalized, schedule_colour, capabilities,
          status, updated_at, can_create_jobs, can_manage_jobs, can_assign_jobs, job_scope,
          can_view_customers, can_manage_customers, can_view_quotes, can_manage_quotes, can_send_quotes, can_send_sms, can_receive_customer_qa_notifications,
          can_view_invoices, can_manage_invoices, can_view_price_book, can_manage_price_book, can_apply_discounts,
          schedule_scope, can_reschedule_jobs, can_manage_team, can_edit_team_permissions,
          can_view_field_evidence, can_manage_field_evidence, can_manage_forms,
          can_run_reports, can_search_customers, can_view_leads, can_manage_leads
        FROM trade_team_members
        WHERE id = ? AND owner_uid = ?`).bind(memberId, access.ownerUid).first<Record<string, unknown>>();
      if (!existing) throw new Error("MEMBER_NOT_FOUND");
      if (existing.status === "archived") return adminJson({ ok: false, error: "This person is archived. Their access remains revoked." }, 409);
      const expectedUpdatedAt = cleanAdminText(body.expectedUpdatedAt, 80);
      if (!expectedUpdatedAt || expectedUpdatedAt !== String(existing.updated_at || "")) {
        throw new Error("MEMBER_CONFLICT");
      }
      if (existing.member_uid) return adminJson({ ok: false, error: "This person already has login access." }, 409);
      if (!EMAIL_PATTERN.test(String(existing.email))) return adminJson({ ok: false, error: "Add a login email before creating an invitation." }, 400);
      email = String(existing.email); displayName = String(existing.display_name);
      firstName = String(existing.first_name || ""); lastName = String(existing.last_name || "");
      phone = String(existing.phone || "");
      appUsername = fieldUsername(existing.field_username, displayName);
      scheduleColour = String(existing.schedule_colour || "emerald");
      capabilities = parsedList(existing.capabilities);
      permissions = memberPermissions({}, existing);
      const renewedManagement = checkManagementGrant(access, permissions);
      const actorGuard = memberMutationActorGuard(access, permissions, permissions, false, renewedManagement ? existing : undefined);
      const reissued = await db.batch([
        db.prepare(`UPDATE trade_team_members SET invited_at = ?, updated_at = ?
          WHERE id = ? AND owner_uid = ? AND member_uid = '' AND status = 'active'
            AND updated_at = ?${actorGuard.sql}`)
          .bind(now, now, memberId, access.ownerUid, existing.updated_at, ...actorGuard.bindings),
        conditionalMemberAuditStatement(db, access, memberId, "member.invitation_reissued", { managementGrant: renewedManagement }, now),
        ...inviteReplacementStatements(db, access, memberId, inviteId, inviteTokenHash, inviteExpiresAt, now),
      ]);
      if (!reissued[0]?.meta.changes || !reissued[3]?.meta.changes) throw new Error("MEMBER_CONFLICT");
    } else {
      if (!EMAIL_PATTERN.test(email) || !displayName) {
        return adminJson({ ok: false, error: "Add a valid name, email and phone number." }, 400);
      }
      if (memberId) {
        const current = await db.prepare(`SELECT id, owner_uid, member_uid, status, updated_at, field_username, field_username_normalized, schedule_colour, service_states,
            can_create_jobs, can_manage_jobs, can_assign_jobs, job_scope, can_view_customers, can_manage_customers,
            can_view_quotes, can_manage_quotes, can_send_quotes, can_send_sms, can_receive_customer_qa_notifications, can_view_invoices, can_manage_invoices,
            can_view_price_book, can_manage_price_book, can_apply_discounts, schedule_scope,
            can_reschedule_jobs, can_manage_team, can_edit_team_permissions,
            can_view_field_evidence, can_manage_field_evidence, can_manage_forms, can_run_reports, can_search_customers, can_view_leads, can_manage_leads
          FROM trade_team_members WHERE id = ? AND owner_uid = ?`)
          .bind(memberId, access.ownerUid).first<Record<string, unknown>>();
        if (!current) throw new Error("MEMBER_NOT_FOUND");
        if (current.status === "archived") return adminJson({ ok: false, error: "This person is archived. Their access remains revoked." }, 409);
        serviceStates = await memberServiceStates(db, access.ownerUid, body.serviceStates, current.service_states, current.member_uid === access.ownerUid);
        const expectedUpdatedAt = cleanAdminText(body.expectedUpdatedAt, 80);
        if (!expectedUpdatedAt || expectedUpdatedAt !== String(current.updated_at || "")) {
          throw new Error("MEMBER_CONFLICT");
        }
        if (current.member_uid) return adminJson({ ok: false, error: "This person already has login access." }, 409);
        if (body.scheduleColour === undefined) scheduleColour = String(current.schedule_colour || "emerald");
        if (body.fieldUsername === undefined) appUsername = fieldUsername(current.field_username, displayName);
        permissions = memberPermissions(requestedPermissions, current);
        const beforePermissions = memberPermissions({}, current);
        const permissionsChanged = hasPermissionMutation(body);
        if (permissionsChanged) assertPermissionGrant(access, permissions, beforePermissions);
        const duplicate = await db.prepare("SELECT id FROM trade_team_members WHERE owner_uid = ? AND email = ? AND id <> ?")
          .bind(access.ownerUid, email, memberId).first();
        if (duplicate) return adminJson({ ok: false, error: "That login email is already used by someone in this team." }, 409);
        const duplicateUsername = await db.prepare(`SELECT id FROM trade_team_members
          WHERE owner_uid = ? AND field_username_normalized = ? AND id <> ?`)
          .bind(access.ownerUid, appUsername.normalized, memberId).first();
        if (duplicateUsername) return adminJson({ ok: false, error: "That TLink username is already used by someone in this team." }, 409);
        const actorGuard = memberMutationActorGuard(access, beforePermissions, permissions, permissionsChanged, current);
        const invitedManager = checkManagementGrant(access, permissions);
        const invited = await db.batch([
          db.prepare(`UPDATE trade_team_members SET email = ?, display_name = ?, first_name = ?, last_name = ?,
            phone = ?, field_username = ?, field_username_normalized = ?, schedule_colour = ?, capabilities = ?, service_states = ?, can_create_jobs = ?, can_manage_jobs = ?, can_assign_jobs = ?, job_scope = ?, can_view_customers = ?,
            can_manage_customers = ?, can_view_quotes = ?, can_manage_quotes = ?, can_send_quotes = ?, can_send_sms = ?, can_receive_customer_qa_notifications = ?,
            can_view_invoices = ?, can_manage_invoices = ?, can_view_price_book = ?, can_manage_price_book = ?, can_apply_discounts = ?,
            schedule_scope = ?, can_reschedule_jobs = ?, can_manage_team = ?, can_edit_team_permissions = ?, can_view_field_evidence = ?,
            can_manage_field_evidence = ?, can_manage_forms = ?, can_run_reports = ?, can_search_customers = ?, invited_at = ?, updated_at = ?
            WHERE id = ? AND owner_uid = ? AND updated_at = ?${actorGuard.sql}`).bind(email, displayName, firstName, lastName, phone, appUsername.username, appUsername.normalized, scheduleColour,
              JSON.stringify(capabilities), serviceStates, ...permissionBindings(permissions),
              now, now, memberId, access.ownerUid, current.updated_at, ...actorGuard.bindings),
          conditionalMemberAuditStatement(db, access, memberId, "member.invitation_updated", { permissions, accessRole, managementGrant: invitedManager, serviceStates: serviceStates === null ? null : JSON.parse(serviceStates) }, now),
          ...inviteReplacementStatements(db, access, memberId, inviteId, inviteTokenHash, inviteExpiresAt, now),
        ]);
        if (!invited[0]?.meta.changes || !invited[3]?.meta.changes) throw new Error("MEMBER_CONFLICT");
      } else {
      const existing = await db.prepare("SELECT id, status FROM trade_team_members WHERE owner_uid = ? AND email = ?").bind(access.ownerUid, email).first<Record<string, unknown>>();
      if (existing) return adminJson({ ok: false, error: "That email already belongs to this team. Open that member before inviting them." }, 409);
      const duplicateUsername = await db.prepare(`SELECT id FROM trade_team_members
        WHERE owner_uid = ? AND field_username_normalized = ?`).bind(access.ownerUid, appUsername.normalized).first();
      if (duplicateUsername) return adminJson({ ok: false, error: "That TLink username is already used by someone in this team." }, 409);
      memberId = crypto.randomUUID();
      const createGuard = memberCreateActorGuard(access, permissions, hasPermissionMutation(body));
      const invited = await db.batch([
        db.prepare(`INSERT INTO trade_team_members
          (id, owner_uid, member_uid, email, display_name, first_name, last_name, phone, field_username, field_username_normalized, schedule_colour, capabilities, role,
           can_create_jobs, can_manage_jobs, can_assign_jobs, job_scope,
           can_view_customers, can_manage_customers, can_view_quotes, can_manage_quotes, can_send_quotes, can_send_sms, can_receive_customer_qa_notifications,
           can_view_invoices, can_manage_invoices, can_view_price_book, can_manage_price_book, can_apply_discounts,
           schedule_scope, can_reschedule_jobs, can_manage_team, can_edit_team_permissions,
           can_view_field_evidence,
           can_manage_field_evidence, can_manage_forms, can_run_reports, can_search_customers, can_view_leads, can_manage_leads, status, invited_at,
           accepted_at, last_active_at, created_at, updated_at, service_states)
          SELECT ?, ?, '',
            ?, ?, ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?, 'active', ?, '', '', ?, ?, ? WHERE ${createGuard.sql}`)
          .bind(memberId, access.ownerUid, email, displayName, firstName, lastName, phone, appUsername.username, appUsername.normalized, scheduleColour,
            JSON.stringify(capabilities), "field",
            ...permissionBindings(permissions), now, now, now, serviceStates, ...createGuard.bindings),
        conditionalMemberAuditStatement(db, access, memberId, "member.invited", { permissions, accessRole, managementGrant, serviceStates: serviceStates === null ? null : JSON.parse(serviceStates) }, now),
        ...inviteReplacementStatements(db, access, memberId, inviteId, inviteTokenHash, inviteExpiresAt, now),
      ]);
      if (!invited[0]?.meta.changes) throw new Error("PERMISSION_ESCALATION");
      if (!invited[3]?.meta.changes) throw new Error("MEMBER_CONFLICT");
      }
    }
    const inviteUrl = new URL("/direct-trade/team", request.url); inviteUrl.searchParams.set("invite", inviteToken);
    const delivery = await sendTradeTeamInvitationEmail({ requestUrl: request.url, inviteId,
      email, displayName, businessName: access.businessName, inviteUrl: inviteUrl.toString() });
    await db.prepare(`INSERT INTO trade_team_member_events
      (id, owner_uid, team_member_id, actor_uid, entity_type, entity_id, event_type, metadata, created_at)
      VALUES (?, ?, ?, ?, 'member', ?, 'member.invitation_email', ?, ?)`)
      .bind(crypto.randomUUID(), access.ownerUid, memberId, access.actorUid, memberId,
        JSON.stringify({ inviteId, status: delivery.status }), now).run();
    return adminJson({ ok: true, createdMemberId: newMember ? memberId : undefined,
      delivery,
      invite: { memberId, email, displayName, firstName, lastName, phone,
      permissions, inviteUrl: inviteUrl.toString(), expiresInDays: 7 },
      ...(await teamPayload(access)) }, 201);
  } catch (error) { return errorResponse(error); }
}

export async function PATCH(request: Request) {
  if (!sameOrigin(request)) return adminJson({ ok: false, error: "Request origin was not accepted." }, 403);
  let action = "";
  try {
    const access = await requireInstallerTeamAccess(request);
    let body: Record<string, unknown>;
    try { body = await request.json() as Record<string, unknown>; }
    catch { return adminJson({ ok: false, error: "Invalid team update." }, 400); }
    action = cleanAdminText(body.action, 30); const db = getD1(); const now = new Date().toISOString();
    if (action === "update_member" || action === "archive_member" || action === "restore_member") {
      if (!canManageTeam(access)) throw new Error("OWNER_REQUIRED");
      const memberId = cleanAdminText(body.memberId, 180);
      const current = await db.prepare(`SELECT id, owner_uid, member_uid, email, display_name, first_name, last_name, phone, field_username, field_username_normalized, schedule_colour,
          ${SAVED_ACCESS_ROLE},
          capabilities, service_states, status, updated_at,
          can_create_jobs, can_manage_jobs, can_assign_jobs, job_scope, can_view_customers, can_manage_customers,
          can_view_quotes, can_manage_quotes, can_send_quotes, can_send_sms, can_receive_customer_qa_notifications, can_view_invoices, can_manage_invoices,
          can_view_price_book, can_manage_price_book, can_apply_discounts, schedule_scope,
          can_reschedule_jobs, can_manage_team, can_edit_team_permissions,
          can_view_field_evidence, can_manage_field_evidence, can_manage_forms, can_run_reports, can_search_customers, can_view_leads, can_manage_leads
        FROM trade_team_members WHERE id = ? AND owner_uid = ?`)
        .bind(memberId, access.ownerUid).first<Record<string, unknown>>();
      if (!current) throw new Error("MEMBER_NOT_FOUND");
      const expectedUpdatedAt = cleanAdminText(body.expectedUpdatedAt, 80);
      if (!expectedUpdatedAt || expectedUpdatedAt !== String(current.updated_at || "")) {
        throw new Error("MEMBER_CONFLICT");
      }
      const archiving = action === "archive_member";
      const restoring = action === "restore_member";
      if (current.status === "archived" && !restoring) return adminJson({ ok: false, error: "This person is archived. Reinstate access before editing their details." }, 409);
      if (restoring && current.status !== "archived") return adminJson({ ok: false, error: "Only archived team members can be reinstated." }, 409);
      const status = archiving ? "archived" : restoring ? "active" : body.status === undefined ? String(current.status) : cleanAdminText(body.status, 20);
      if (!archiving && !MEMBER_LIFECYCLE_STATUSES.has(status)) return adminJson({ ok: false, error: "Choose a valid account status." }, 400);
      const lifecycleChanged = status !== String(current.status);
      if (lifecycleChanged) {
        const decision = memberLifecycleDecision(access, { memberId, memberUid: String(current.member_uid || "") });
        if (!decision.allowed) {
          if (decision.reason === "self_protected") throw new Error("MEMBER_SELF_LIFECYCLE");
          if (decision.reason === "owner_protected") return adminJson({ ok: false, error: "The business owner remains active." }, 409);
          throw new Error("OWNER_REQUIRED");
        }
      }
      if (archiving || restoring) {
        const permissions = memberPermissions({}, current);
        if (restoring) checkManagementGrant(access, permissions);
        const actorGuard = memberMutationActorGuard(access, permissions, permissions, false);
        const results = await db.batch([
          db.prepare(`UPDATE trade_team_members SET status = ?, updated_at = ?
            WHERE id = ? AND owner_uid = ? AND status = ? AND updated_at = ?${actorGuard.sql}`)
            .bind(status, now, memberId, access.ownerUid, current.status, current.updated_at, ...actorGuard.bindings),
          conditionalMemberAuditStatement(db, access, memberId, restoring ? "member.restored" : "member.archived", { previousStatus: current.status, status }, now, true),
          ...(archiving ? memberAccessRevocationStatements(db, access, memberId, "archived", now) : []),
        ]);
        if (!results[0]?.meta.changes) throw new Error("MEMBER_CONFLICT");
        if (archiving) await abortMemberDeviceUploads(access.ownerUid, memberId);
        return adminJson({ ok: true, ...(await teamPayload(access)) });
      }
      const firstName = body.firstName === undefined ? String(current.first_name || "") : cleanAdminText(body.firstName, 80);
      const lastName = body.lastName === undefined ? String(current.last_name || "") : cleanAdminText(body.lastName, 80);
      const phone = body.phone === undefined ? String(current.phone || "") : normalisePhone(body.phone);
      const scheduleColour = body.scheduleColour === undefined
        ? String(current.schedule_colour || "emerald") : cleanAdminText(body.scheduleColour, 20);
      if (!SCHEDULE_COLOURS.has(scheduleColour)) throw new Error("SCHEDULE_COLOUR_INVALID");
      const requestedEmail = body.email === undefined ? String(current.email || "") : cleanAdminText(body.email, 180).toLowerCase();
      const email = current.member_uid ? String(current.email || "") : requestedEmail;
      const displayName = body.displayName === undefined && body.firstName === undefined && body.lastName === undefined
        ? String(current.display_name || "")
        : cleanAdminText(body.displayName, 100) || [firstName, lastName].filter(Boolean).join(" ")
        || String(current.display_name || "");
      const appUsername = body.fieldUsername === undefined
        ? { username: String(current.field_username || ""), normalized: String(current.field_username_normalized || "") }
        : fieldUsername(body.fieldUsername, displayName);
      if (!displayName || (email && !EMAIL_PATTERN.test(email))) {
        return adminJson({ ok: false, error: "Add a valid name, email and phone number." }, 400);
      }
      if (email) {
        const duplicate = await db.prepare(`SELECT id FROM trade_team_members
          WHERE owner_uid = ? AND email = ? AND id <> ?`).bind(access.ownerUid, email, memberId).first();
        if (duplicate) return adminJson({ ok: false, error: "That login email is already used by someone in this team." }, 409);
      }
      const duplicateUsername = appUsername.normalized && await db.prepare(`SELECT id FROM trade_team_members
        WHERE owner_uid = ? AND field_username_normalized = ? AND id <> ?`)
        .bind(access.ownerUid, appUsername.normalized, memberId).first();
      if (duplicateUsername) return adminJson({ ok: false, error: "That TLink username is already used by someone in this team." }, 409);
      const usernameChanged = appUsername.normalized !== String(current.field_username_normalized || "");
      const requestedPermissions = permissionInput(body);
      const permissionsChanged = hasPermissionMutation(body);
      if (permissionsChanged && current.member_uid === access.ownerUid && !access.isOwner) {
        return adminJson({ ok: false, error: "The business owner's permissions cannot be changed." }, 403);
      }
      if (permissionsChanged && (memberId === access.memberId || String(current.member_uid) === access.actorUid)) {
        throw new Error("PERMISSION_SELF_EDIT");
      }
      const beforePermissions = memberPermissions({}, current);
      const permissions = memberPermissions(requestedPermissions, current);
      if (permissionsChanged) assertPermissionGrant(access, permissions, beforePermissions);
      const capabilities = body.capabilities === undefined
        ? parsedList(current.capabilities)
        : memberCapabilities(body.capabilities);
      const serviceStates = await memberServiceStates(db, access.ownerUid, body.serviceStates, current.service_states, current.member_uid === access.ownerUid);
      const signInChanged = usernameChanged || email !== String(current.email || "");
      const actorGuard = memberMutationActorGuard(access, beforePermissions, permissions, permissionsChanged, signInChanged ? current : undefined);
      const managementGrant = current.member_uid !== access.ownerUid && checkManagementGrant(access, permissions,
        signInChanged || (lifecycleChanged && status === "active") ? undefined : beforePermissions);
      const newGrants = BOOLEAN_PERMISSION_KEYS.some(key => permissions[key] && !beforePermissions[key])
        || (permissions.jobScope === "team" && beforePermissions.jobScope !== "team")
        || (permissions.scheduleScope === "team" && beforePermissions.scheduleScope !== "team");
      const results = await db.batch([
        db.prepare(`UPDATE trade_team_members SET email = ?, display_name = ?, first_name = ?, last_name = ?,
          phone = ?, field_username = ?, field_username_normalized = ?, schedule_colour = ?, capabilities = ?, service_states = ?, status = ?,
          can_create_jobs = ?, can_manage_jobs = ?, can_assign_jobs = ?, job_scope = ?, can_view_customers = ?,
          can_manage_customers = ?, can_view_quotes = ?, can_manage_quotes = ?, can_send_quotes = ?, can_send_sms = ?, can_receive_customer_qa_notifications = ?,
          can_view_invoices = ?, can_manage_invoices = ?, can_view_price_book = ?, can_manage_price_book = ?,
          can_apply_discounts = ?, schedule_scope = ?, can_reschedule_jobs = ?,
          can_manage_team = ?, can_edit_team_permissions = ?, can_view_field_evidence = ?,
          can_manage_field_evidence = ?, can_manage_forms = ?, can_run_reports = ?, can_search_customers = ?, can_view_leads = ?, can_manage_leads = ?, updated_at = ?
          WHERE id = ? AND owner_uid = ? AND updated_at = ?${actorGuard.sql}`).bind(email, displayName, firstName, lastName, phone, appUsername.username, appUsername.normalized, scheduleColour,
            JSON.stringify(capabilities), serviceStates, status,
            ...permissionBindings(permissions), now, memberId, access.ownerUid, current.updated_at, ...actorGuard.bindings),
        conditionalMemberAuditStatement(db, access, memberId, "member.updated", {
          status, capabilities, serviceStates: serviceStates === null ? null : JSON.parse(serviceStates), permissionsBefore: beforePermissions, permissionsAfter: permissions,
          permissionsChanged, managementGrant, fieldUsernameChanged: usernameChanged, accessRole: await selectedRole(access, body, current.saved_access_role),
        }, now),
        ...(email !== String(current.email || "") ? [
          db.prepare(`DELETE FROM trade_team_invites
            WHERE owner_uid = ? AND team_member_id = ? AND consumed_at = ''
              AND EXISTS (SELECT 1 FROM trade_team_members member
                WHERE member.id = trade_team_invites.team_member_id
                  AND member.owner_uid = trade_team_invites.owner_uid AND member.updated_at = ?)`)
            .bind(access.ownerUid, memberId, now),
        ] : []),
        ...(usernameChanged || newGrants ? [
          db.prepare(`UPDATE trade_field_access_codes SET status = 'revoked', updated_at = ?
            WHERE owner_uid = ? AND team_member_id = ? AND status = 'active'
              AND EXISTS (SELECT 1 FROM trade_team_members member
                WHERE member.id = trade_field_access_codes.team_member_id
                  AND member.owner_uid = trade_field_access_codes.owner_uid
                  AND member.updated_at = ?)`)
            .bind(now, access.ownerUid, memberId, now),
        ] : []),
        ...(lifecycleChanged && status === "suspended" ? memberAccessRevocationStatements(db, access, memberId, status, now) : []),
      ]);
      if (!results[0]?.meta.changes) throw new Error("MEMBER_CONFLICT");
      if (lifecycleChanged && status === "suspended") {
        await abortMemberDeviceUploads(access.ownerUid, memberId);
      }
    } else if (action === "assign_job") {
      const workOrderId = cleanAdminText(body.workOrderId, 180); const memberId = cleanAdminText(body.memberId, 180);
      const job = await mutableAssignableJobState(db, access, workOrderId);
      if (!canAssignJob(access, String(job.assignee_member_id || ""), memberId)) throw new Error("ASSIGN_REQUIRED");
      await assertCertificateJobEligibility(db, { ownerUid: access.ownerUid, actorMemberId: access.memberId,
        assignedMemberId: memberId, workOrderId });
      let label = "";
      if (memberId) {
        const member = await db.prepare(`SELECT display_name, member_uid, capabilities FROM trade_team_members
          WHERE id = ? AND owner_uid = ? AND status = 'active'`).bind(memberId, access.ownerUid).first<Record<string, unknown>>();
        if (!member) throw new Error("MEMBER_NOT_FOUND");
        const serviceCategory = String(job.service_category || "");
        if (String(member.member_uid || "") !== access.ownerUid && serviceCategory
          && !hasServiceCapability(parsedList(member.capabilities), serviceCategory)) {
          throw new Error("MEMBER_CAPABILITY_REQUIRED");
        }
        label = String(member.display_name);
      }
      const revision = nextJobRevision(job.revision);
      const crewGuard = crewMutationGuard(access, [String(job.assignee_member_id || ""), memberId]);
      const jobStage = String(job.stage);
      const rentalInspection = await db.prepare(`SELECT id FROM trade_rental_inspections
        WHERE work_order_id = ? AND firebase_uid = ? LIMIT 1`)
        .bind(workOrderId, access.ownerUid).first();
      if (rentalInspection) {
        if (String(job.assignee_member_id || "") !== memberId) {
          const activeAppointment = await db.prepare(`SELECT id FROM trade_crm_appointments
            WHERE work_order_id = ? AND firebase_uid = ?
              AND status IN ('scheduled', 'en_route', 'arrived', 'in_progress') LIMIT 1`)
            .bind(workOrderId, access.ownerUid).first();
          if (activeAppointment) throw new Error("RENTAL_ACTIVE_APPOINTMENT");
        }
        await ensureTradeRentalSchemaGuards(db);
      }
      await guardedOnlineJobMutationBatch(db, [
        ...await certificateJobEligibilityGuards(db, { ownerUid: access.ownerUid, actorMemberId: access.memberId,
          assignedMemberId: memberId, workOrderId }),
        db.prepare(`UPDATE trade_work_orders
          SET assignee_member_id = ?, assignee_label = ?, revision = ?, updated_at = ?
          WHERE id = ? AND firebase_uid = ? AND record_status = 'active'
            AND stage = ? AND stage NOT IN ('imported', 'completed', 'cancelled') AND revision = ?
            AND assignee_member_id = ? AND (${crewGuard.sql})`)
          .bind(memberId, label, revision, now, workOrderId, access.ownerUid,
            jobStage, Number(job.revision), String(job.assignee_member_id || ""), ...crewGuard.bindings),
        ...rentalInspectionAssignmentStatements(db, {
          actorType: access.isOwner ? "owner" : "assessor",
          actorUid: access.actorUid,
          assigneeLabel: label,
          assigneeMemberId: memberId,
          changedAt: now,
          jobRevision: revision,
          ownerUid: access.ownerUid,
          previousAssigneeMemberId: String(job.assignee_member_id || ""),
          workOrderId,
        }),
        db.prepare(`INSERT INTO trade_work_order_events (id, work_order_id, firebase_uid, event_type, summary, created_at)
          VALUES (?, ?, ?, 'team_assignment', ?, ?)`)
          .bind(crypto.randomUUID(), workOrderId, access.ownerUid, memberId
            ? `Assigned to ${label}.`
            : "Team assignment cleared.", now),
        ...jobSyncChangeStatements(db, { ownerUid: access.ownerUid, workOrderId, revision, changedAt: now,
          audienceMemberId: memberId, previousAudienceMemberId: job.assignee_member_id }),
      ], {
        kind: "assignment",
        assigneeLabel: label,
        assigneeMemberId: memberId,
        jobRevision: revision,
        jobStage,
        ownerUid: access.ownerUid,
        updatedAt: now,
        workOrderId,
      });
    } else if (action === "update_job") {
      if (!access.canManageJobs) throw new Error("DISPATCH_REQUIRED");
      const workOrderId = cleanAdminText(body.workOrderId, 180);
      const job = await mutableAssignedJobState(db, access, workOrderId);
      const stage = cleanAdminText(body.stage, 30);
      if (access.crewId && stage === "cancelled") throw new Error("DISPATCH_REQUIRED");
      if (!WORK_STAGES.has(stage)) return adminJson({ ok: false, error: "Choose a valid job stage." }, 400);
      if (stage === "completed" && await db.prepare(`SELECT 1 FROM trade_crm_appointments
        WHERE work_order_id = ? AND firebase_uid = ? AND status IN ('scheduled', 'en_route', 'arrived', 'in_progress') LIMIT 1`)
        .bind(workOrderId, access.ownerUid).first()) return adminJson({ ok: false, code: "ACTIVE_VISITS_REMAIN", error: "Finish the remaining team visits before completing this job." }, 409);
      const revision = nextJobRevision(job.revision);
      await guardedOnlineJobMutationBatch(db, [
        db.prepare(`UPDATE trade_work_orders SET stage = ?, revision = ?, updated_at = ?
          WHERE id = ? AND firebase_uid = ? AND record_status = 'active'
            AND stage = ? AND stage NOT IN ('imported', 'completed', 'cancelled') AND revision = ?`)
          .bind(stage, revision, now, workOrderId, access.ownerUid,
            String(job.stage), Number(job.revision)),
        ...jobSyncChangeStatements(db, { ownerUid: access.ownerUid, workOrderId, revision, changedAt: now,
          audienceMemberId: job.assignee_member_id }),
      ], {
        kind: "stage",
        jobRevision: revision,
        jobStage: stage,
        ownerUid: access.ownerUid,
        updatedAt: now,
        workOrderId,
      });
    } else if (action === "update_task") {
      if (!access.canManageJobs) throw new Error("DISPATCH_REQUIRED");
      const taskId = cleanAdminText(body.taskId, 180); const status = cleanAdminText(body.status, 20);
      if (!["pending", "done"].includes(status)) return adminJson({ ok: false, error: "Choose a valid task status." }, 400);
      const task = await db.prepare(`SELECT t.work_order_id, t.revision, w.stage job_stage,
          w.revision job_revision, w.assignee_member_id
        FROM trade_work_order_tasks t JOIN trade_work_orders w ON w.id = t.work_order_id
        WHERE t.id = ? AND t.firebase_uid = ? AND w.firebase_uid = ? AND w.record_status = 'active'`)
        .bind(taskId, access.ownerUid, access.ownerUid).first<Record<string, unknown>>();
      if (!task) throw new Error("JOB_NOT_FOUND");
      if (["imported", "completed", "cancelled"].includes(String(task.job_stage))) throw new Error("TERMINAL_JOB_LOCKED");
      const job = await assignedJob(access, String(task.work_order_id));
      if (Number(job.revision) !== Number(task.job_revision)) throw new Error("ONLINE_MUTATION_CONFLICT");
      const taskRevision = nextJobRevision(task.revision); const jobRevision = nextJobRevision(task.job_revision);
      const jobStage = String(task.job_stage);
      await guardedOnlineChildMutationBatch(db, [
        db.prepare(`UPDATE trade_work_order_tasks SET status = ?, completed_at = ?, revision = ?, updated_at = ?
          WHERE id = ? AND firebase_uid = ? AND revision = ?
            AND EXISTS (
              SELECT 1 FROM trade_work_orders work_order
              WHERE work_order.id = trade_work_order_tasks.work_order_id
                AND work_order.firebase_uid = trade_work_order_tasks.firebase_uid
                AND work_order.record_status = 'active'
                AND work_order.stage = ?
                AND work_order.stage NOT IN ('imported', 'completed', 'cancelled')
                AND work_order.revision = ?
            )`)
          .bind(status, status === "done" ? now : "", taskRevision, now, taskId, access.ownerUid,
            Number(task.revision), jobStage, Number(task.job_revision)),
        db.prepare(`UPDATE trade_work_orders SET revision = ?, updated_at = ?
          WHERE id = ? AND firebase_uid = ? AND record_status = 'active'
            AND stage = ? AND stage NOT IN ('imported', 'completed', 'cancelled') AND revision = ?
            AND EXISTS (
              SELECT 1 FROM trade_work_order_tasks child
              WHERE child.id = ? AND child.work_order_id = trade_work_orders.id
                AND child.firebase_uid = trade_work_orders.firebase_uid
                AND child.revision = ? AND child.updated_at = ?
            )`)
          .bind(jobRevision, now, task.work_order_id, access.ownerUid, jobStage,
            Number(task.job_revision), taskId, taskRevision, now),
        ...jobSyncChangeStatements(db, { ownerUid: access.ownerUid, workOrderId: String(task.work_order_id),
          revision: jobRevision, changedAt: now, audienceMemberId: String(task.assignee_member_id || "") }),
      ], {
        childKind: "task",
        childId: taskId,
        childRevision: taskRevision,
        jobRevision,
        jobStage,
        ownerUid: access.ownerUid,
        updatedAt: now,
        workOrderId: String(task.work_order_id),
      });
    } else return adminJson({ ok: false, error: "Unsupported team update." }, 400);
    return adminJson({ ok: true, ...(await teamPayload(access)) });
  } catch (error) { return errorResponse(error, action === "assign_job"); }
}
