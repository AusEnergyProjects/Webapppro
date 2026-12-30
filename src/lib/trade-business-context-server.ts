import { getD1 } from "../../db";
import type { FirebaseIdentity } from "./firebase-server";
import { ensureCreditexSchemaGuards } from "./creditex-schema-guards";
import { ensureTlinkSchemaGuards } from "./tlink-schema-guards";
import { verifiedTradeAccountPredicate } from "./trade-access-server";

export type TradeBusinessChoice = {
  ownerUid: string;
  businessName: string;
  role: "owner" | "member";
  memberId: string;
  displayName: string;
  managerName?: string;
};

export class TradeBusinessContextError extends Error {
  constructor(readonly code: string, readonly status: number, readonly publicMessage: string) {
    super(code);
  }
}

export function requestedTradeBusiness(request: Request): string | null {
  const selected = request.headers.get("X-TLink-Business");
  if (selected === null) return null;
  if (!selected || selected.length > 128 || /[\u0000-\u0020\u007f,]/.test(selected)) {
    throw new TradeBusinessContextError("BUSINESS_ACCESS_REQUIRED", 403,
      "Choose a business you have access to.");
  }
  return selected;
}

export async function listTradeBusinesses(identity: FirebaseIdentity, request?: Request): Promise<TradeBusinessChoice[]> {
  return (await readTradeBusinessContext(identity, undefined, request)).businesses;
}

// Creditex and TLink install disjoint sets of database guards. Both checks
// must finish successfully before a returning user can read any membership.
export async function ensureBusinessRestoreGuards(db: D1Database) {
  await Promise.all([ensureCreditexSchemaGuards(db), ensureTlinkSchemaGuards(db)]);
}

// Owner restores need both guards, even without the staff membership query.
// Keep staff permissions in the discovery snapshot and out of the public list of choices.
export async function readTradeBusinessContext(identity: FirebaseIdentity, restore?: { membership?: D1PreparedStatement }, request?: Request) {
  if (!identity.emailVerified) throw new TradeBusinessContextError("EMAIL_VERIFICATION_REQUIRED", 403,
    "Confirm your email address before opening your businesses.");
  const db = getD1();
  if (restore) {
    await ensureBusinessRestoreGuards(db);
  } else {
    await ensureCreditexSchemaGuards(db);
    await ensureTlinkSchemaGuards(db);
  }
  const memberships = `
    SELECT owner.firebase_uid AS ownerUid, owner.business_name AS businessName, 'owner' AS role,
      COALESCE((SELECT own_member.id FROM trade_team_members own_member
        WHERE own_member.owner_uid = owner.firebase_uid AND own_member.member_uid = owner.firebase_uid
        ORDER BY own_member.id LIMIT 1), '') AS memberId,
      owner.business_name AS displayName, owner.manager_name AS managerName
    FROM trade_accounts owner
    WHERE owner.firebase_uid = ? AND owner.partner_type = 'installer' AND ${verifiedTradeAccountPredicate("owner")}
    UNION ALL
    SELECT owner.firebase_uid AS ownerUid, owner.business_name AS businessName, 'member' AS role,
      member.id AS memberId, member.display_name AS displayName, NULL AS managerName
    FROM trade_team_members member JOIN trade_accounts owner ON owner.firebase_uid = member.owner_uid
    WHERE member.member_uid = ? AND member.status = 'active' AND member.owner_uid <> ?
      AND owner.partner_type = 'installer' AND ${verifiedTradeAccountPredicate("owner")}
  `;
  // Use the same membership snapshot for both native sign-in paths. Registration
  // follows first sign-in, so a new phone has no device row yet.
  const device = request?.headers.get("x-aea-device-id")?.trim();
  const choices = device ? `SELECT b.*, d.status AS deviceStatus
    FROM (${memberships}) b LEFT JOIN trade_mobile_devices d
    ON d.owner_uid=b.ownerUid AND d.actor_uid=? AND d.device_id=?` : memberships;
  const values = [identity.uid, identity.uid, identity.uid];
  if (device) values.push(identity.uid, device);
  const membership = restore?.membership;
  const [list, members] = membership
    ? await db.batch<Record<string, unknown>>([db.prepare(choices).bind(...values), membership])
    : [await db.prepare(choices).bind(...values).all<Record<string, unknown>>()];
  if (!list || !Array.isArray(list.results) || list.success === false
    || (membership && (!members?.success || !Array.isArray(members.results)))) throw new Error("TRADE_ACCESS_UNAVAILABLE");
  const available = list.results.filter(row => !device || row.deviceStatus === null || row.deviceStatus === "active");
  const excludedDevice = available.length !== list.results.length;
  if (request && excludedDevice) {
    const selected = requestedTradeBusiness(request);
    if (!available.length || list.results.some(row => row.ownerUid === selected && !available.includes(row))) {
      throw new TradeBusinessContextError("DEVICE_REVOKED", 403,
        "This phone has been signed out of this business. Ask your manager to authorise it again.");
    }
  }
  const businesses = available.map((row): TradeBusinessChoice => {
    const { ownerUid, businessName, role, memberId, displayName, managerName } = row;
    if (typeof ownerUid !== "string" || typeof businessName !== "string" || typeof memberId !== "string"
      || typeof displayName !== "string" || (role !== "owner" && role !== "member")) throw new Error("TRADE_ACCESS_UNAVAILABLE");
    return { ownerUid, businessName, role, memberId, displayName,
      ...(role === "owner" && typeof managerName === "string" && managerName ? { managerName } : {}) };
  });
  // A duplicate active member within one business is ambiguous, never a reason to pick broader permissions.
  const owners = new Set<string>();
  for (const business of businesses) {
    if (owners.has(business.ownerUid)) throw new TradeBusinessContextError("BUSINESS_ACCESS_REQUIRED", 403,
      "Your team access needs checking. Ask the business administrator to review your membership.");
    owners.add(business.ownerUid);
  }
  businesses.sort((left, right) => Number(right.role === "owner") - Number(left.role === "owner")
    || left.businessName.localeCompare(right.businessName) || left.ownerUid.localeCompare(right.ownerUid));
  return { businesses, members: members?.results, excludedDevice };
}

export async function selectTradeBusiness(request: Request, identity: FirebaseIdentity): Promise<TradeBusinessChoice> {
  const requested = requestedTradeBusiness(request);
  const { businesses, excludedDevice } = await readTradeBusinessContext(identity, undefined, request);
  if (requested !== null) {
    const selected = businesses.find(business => business.ownerUid === requested);
    if (!selected) throw new TradeBusinessContextError("BUSINESS_ACCESS_REQUIRED", 403,
      "You no longer have access to this business. Choose another business.");
    return selected;
  }
  // Never silently switch an unscoped request to another business after revocation.
  if (excludedDevice || businesses.length > 1) throw new TradeBusinessContextError("BUSINESS_SELECTION_REQUIRED", 409,
    "Choose which business you want to open.");
  if (!businesses.length) throw new TradeBusinessContextError("TEAM_ACCESS_RECORD_REQUIRED", 403,
    "No active business access was found for this login.");
  return businesses[0];
}
