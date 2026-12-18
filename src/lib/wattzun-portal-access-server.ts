import { getD1 } from "../../db";
import { requireFirebaseIdentity } from "./firebase-server";
import { listTradeBusinesses, TradeBusinessContextError, type TradeBusinessChoice } from "./trade-business-context-server";
import { requireInstallerTeamAccess } from "./trade-team-server";
import { requireVerifiedTradeIdentity, TradeAccessError } from "./trade-access-server";
import { isFieldSessionRequest } from "./trade-field-session-server";
import { ensureTlinkSchemaGuards } from "./tlink-schema-guards";
import { FirebaseMfaRequiredError, MFA_REQUIRED_MESSAGE } from "./firebase-mfa";
import { councilMemberships, requireCouncilAccess } from "./council-access-server";
import { ComplianceAccessError, requireComplianceAccess } from "./compliance-access-server";
import { canOpenCreditexWorkspace, CREDITEX_WORKSPACE_TABS, type CreditexWorkspaceTab } from "./creditex-workspace-navigation";
import { CREDITEX_PARTNER_ORGANISATION_CODE } from "./trade-compliance-intent";
import type { WattzunPortal, WattzunScope } from "./wattzun-portal";
import { wattzunPersonalGreetingName } from "./wattzun-greeting";

export class WattzunAccessError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
export type WattzunAccess = { db: D1Database; actorUid: string; scope: WattzunScope; creditexTabs?: readonly CreditexWorkspaceTab[] };

export async function authenticateWattzun(request: Request): Promise<void> {
  const identity = await requireFirebaseIdentity(request);
  if (!identity.emailVerified) throw new WattzunAccessError(403, "Verify your email before opening Wattzun in this workspace.");
}
export async function requireWattzunAccess(request: Request, portal: WattzunPortal, scopeId: string): Promise<WattzunAccess> {
  if (portal === "trade") {
    if (!isFieldSessionRequest(request)) {
      const identity = await requireFirebaseIdentity(request);
      if (scopeId === identity.uid) {
        const db = getD1();
        // Guidance needs current owner authority, not a roster member or operational grants.
        // Saves continue through their separate team and capability checks.
        await ensureTlinkSchemaGuards(db);
        const access = await requireVerifiedTradeIdentity(identity, { partnerTypes: ["installer"], requireSelectableBusiness: true });
        return { db, actorUid: identity.uid, scope: { portal, scopeId: identity.uid,
          label: access.businessName || "Installer business" } };
      }
    }
    const headers = new Headers(request.headers);
    headers.set("X-TLink-Business", scopeId);
    // Access checks need identity and the selected business, never the request's consumed body.
    const access = await requireInstallerTeamAccess(new Request(request.url, { headers }));
    if (access.ownerUid !== scopeId) throw new WattzunAccessError(403, "Choose a business you have access to.");
    return { db: getD1(), actorUid: access.actorUid, scope: { portal, scopeId: access.ownerUid, label: access.businessName } };
  }
  if (portal === "creditex") {
    const db = getD1();
    const access = await requireComplianceAccess(request, { organisationId: scopeId, claimPendingInvitation: false }, db);
    if (access.organisationCode !== CREDITEX_PARTNER_ORGANISATION_CODE || access.organisationId !== scopeId) {
      throw new WattzunAccessError(403, "Current Creditex workspace access is required.");
    }
    const personalName = wattzunPersonalGreetingName(access.displayName);
    // Only the server gets this list. Use the same resolved grants and tab checks as the portal.
    const creditexTabs = CREDITEX_WORKSPACE_TABS.filter(tab => canOpenCreditexWorkspace(tab, access, key => access.permissions?.includes(key) === true));
    return { db, actorUid: access.uid, creditexTabs, scope: { portal, scopeId: access.organisationId,
      label: access.organisationTradingName || access.organisationLegalName, ...(personalName ? { personalName } : {}) } };
  }
  const access = await requireCouncilAccess(request, scopeId);
  if (!access.ok) throw new WattzunAccessError(access.response.status, access.response.status === 401
    ? "Sign in to your council workspace to continue." : "Current access to this council workspace is required.");
  return { db: access.db, actorUid: access.identity.uid, scope: { portal, scopeId: access.council.id, label: access.council.name } };
}

function unavailableMembership(error: unknown) {
  return error instanceof WattzunAccessError && error.status === 403
    || error instanceof TradeAccessError && error.status === 403
    || error instanceof TradeBusinessContextError && error.status === 403
    || error instanceof ComplianceAccessError && error.status === 403;
}
export async function listWattzunScopes(request: Request, portal: WattzunPortal): Promise<WattzunScope[]> {
  const identity = await requireFirebaseIdentity(request);
  if (!identity.emailVerified) throw new WattzunAccessError(403, "Verify your email before opening Wattzun.");
  const db = getD1();
  let ids: string[];
  let businesses: TradeBusinessChoice[] = [];
  const councilNames = new Map<string, string>();
  if (portal === "trade") {
    businesses = await listTradeBusinesses(identity);
    ids = businesses.map(business => business.ownerUid);
  } else if (portal === "council") {
    ids = (await councilMemberships(db, identity)).map(council => council.id);
    if (ids.length) {
      const rows = await db.prepare(`SELECT member.council_id, member.display_name FROM council_memberships member
        JOIN council_organisations organisation ON organisation.id=member.council_id
        WHERE member.firebase_uid=? AND member.status='active' AND organisation.status='active'`)
        .bind(identity.uid).all<{ council_id: string; display_name: string }>();
      for (const row of rows.results) councilNames.set(row.council_id, row.display_name);
    }
  }
  else {
    const rows = await db.prepare(`SELECT organisation.id FROM compliance_users member
      JOIN compliance_organisations organisation ON organisation.id=member.organisation_id
      WHERE member.firebase_uid=? AND member.status='active' AND organisation.status='active'
        AND organisation.organisation_code=? ORDER BY organisation.id`)
      .bind(identity.uid, CREDITEX_PARTNER_ORGANISATION_CODE).all<{ id: string }>();
    ids = rows.results.map(row => row.id);
  }
  const scopes: WattzunScope[] = [];
  for (const id of new Set(ids)) {
    try {
      const access = await requireWattzunAccess(request, portal, id);
      if (access.actorUid !== identity.uid) throw new WattzunAccessError(403, "Your account changed. Refresh before continuing with Wattzun.");
      const business = businesses.find(candidate => candidate.ownerUid === id);
      // Owners' displayName is the business label. Staff receive their own membership name.
      const name = portal === "trade" ? business?.role === "owner" ? business.managerName : business?.role === "member" ? business.displayName : undefined
        : portal === "council" ? councilNames.get(id) : access.scope.personalName;
      const personalName = wattzunPersonalGreetingName(name);
      scopes.push({ ...access.scope, ...(personalName ? { personalName } : {}) });
    }
    catch (error) { if (!unavailableMembership(error)) throw error; }
  }
  return scopes;
}

export function wattzunAccessFailure(error: unknown): { status: number; message: string } | null {
  if (error instanceof WattzunAccessError) return { status: error.status, message: error.message };
  if (error instanceof TradeBusinessContextError) return { status: error.status, message: error.publicMessage };
  if (error instanceof TradeAccessError || error instanceof ComplianceAccessError) return { status: error.status, message: error.message };
  if (error instanceof FirebaseMfaRequiredError) return { status: 403, message: MFA_REQUIRED_MESSAGE };
  if (error instanceof Error && error.message === "AUTH_REQUIRED") return { status: 401, message: "Sign in to your workspace to continue." };
  return null;
}
