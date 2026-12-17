import type { AdminIdentity } from "./admin-server";
import type { ComplianceIdentity } from "./compliance-access-server";
import { CREDITEX_NAMED_OWNER_EMAIL, CREDITEX_NAMED_OWNER_NAME } from "./creditex-field-master-access.ts";

const BOOTSTRAP_INVITATION_ID = "invite_creditex_aea_info";
const CONFIRMATION_EVENT = "membership.named_owner_confirmed";

type OwnerCandidate = { membership_id: string; admin_id: string; display_name: string; confirmation_count: number };
type OwnerIdentity = Pick<ComplianceIdentity, "uid" | "email" | "emailVerified" | "membershipId" | "organisationId" | "organisationCode" | "role">;

export class CreditexNamedOwnerError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(message: string, status: 403 | 409 = 403) {
    super(message);
    this.status = status;
    this.code = status === 409 ? "CREDITEX_NAMED_OWNER_CONFLICT" : "CREDITEX_NAMED_OWNER_REQUIRED";
  }
}

// Both capability reads and activation require the same existing owner and
// original bootstrap claim. An email address or editable display name alone
// never grants this exception to the shared-mailbox policy.
const bootstrapBindings = [
  CONFIRMATION_EVENT, CREDITEX_NAMED_OWNER_NAME, BOOTSTRAP_INVITATION_ID, BOOTSTRAP_INVITATION_ID,
  CREDITEX_NAMED_OWNER_EMAIL,
] as const;
const bootstrapQuery = `SELECT member.id membership_id, owner.id admin_id, member.display_name,
    member.organisation_id, member.firebase_uid, member.governance_identity_verified,
    (SELECT COUNT(*) FROM compliance_audit_events event
      WHERE event.organisation_id = member.organisation_id
        AND event.actor_uid = member.firebase_uid
        AND event.actor_type = 'compliance' AND event.event_type = ?
        AND event.target_type = 'compliance_user' AND event.target_id = member.id
        AND json_extract(event.metadata, '$.adminId') = owner.id
        AND json_extract(event.metadata, '$.displayName') = ?
        AND json_extract(event.metadata, '$.bootstrapInvitationId') = ?) confirmation_count
  FROM compliance_users member
  JOIN compliance_organisations organisation ON organisation.id = member.organisation_id
  JOIN admin_users owner ON owner.firebase_uid = member.firebase_uid
    AND owner.email = member.email COLLATE NOCASE AND owner.role = 'owner' AND owner.status = 'active'
  JOIN compliance_invitations invitation ON invitation.id = ?
    AND invitation.organisation_id = member.organisation_id
    AND invitation.email = member.email COLLATE NOCASE
    AND invitation.status = 'claimed' AND invitation.claimed_by_uid = member.firebase_uid
    AND invitation.role = 'admin' AND invitation.invited_by_uid = 'platform:creditex-partnership'
  WHERE member.email = ? COLLATE NOCASE AND member.role = 'admin' AND member.status = 'active'
    AND organisation.organisation_code = 'CREDITEX-AU' AND organisation.status = 'active'`;

const candidateQuery = `${bootstrapQuery}
    AND member.id = ? AND member.organisation_id = ? AND member.firebase_uid = ?`;

async function ownerCandidate(database: D1Database, identity: OwnerIdentity) {
  if (!identity.emailVerified || identity.email.trim().toLowerCase() !== CREDITEX_NAMED_OWNER_EMAIL
    || identity.organisationCode !== "CREDITEX-AU" || identity.role !== "admin") return null;
  return database.prepare(candidateQuery).bind(
    ...bootstrapBindings, identity.membershipId, identity.organisationId, identity.uid,
  ).first<OwnerCandidate>();
}

export async function creditexNamedOwnerCapabilities(database: D1Database, identity: OwnerIdentity) {
  const candidate = await ownerCandidate(database, identity);
  return {
    canConfirmNamedOwner: Boolean(candidate && Number(candidate.confirmation_count) === 0),
    namedOwnerConfirmed: Boolean(candidate && Number(candidate.confirmation_count) === 1 && candidate.display_name === CREDITEX_NAMED_OWNER_NAME),
  };
}

export async function confirmCreditexNamedOwner(database: D1Database, identity: OwnerIdentity) {
  const candidate = await ownerCandidate(database, identity);
  if (!candidate) throw new CreditexNamedOwnerError("This action requires the existing verified Australian Energy Assessments owner and Creditex bootstrap membership.");
  const confirmed = () => ({ displayName: CREDITEX_NAMED_OWNER_NAME, role: "admin" as const, namedOwnerConfirmed: true as const });
  if (Number(candidate.confirmation_count) === 1 && candidate.display_name === CREDITEX_NAMED_OWNER_NAME) return { ...confirmed(), reused: true };
  if (Number(candidate.confirmation_count) !== 0) throw new CreditexNamedOwnerError("The named owner record needs an access review before it can be confirmed again.");
  const now = new Date().toISOString();
  const auditId = crypto.randomUUID();
  // Recheck all authority in the write itself. The changes() guard makes the
  // display-name update and its immutable audit receipt one atomic operation.
  try {
    await database.batch([
      database.prepare(`UPDATE compliance_users SET display_name = ?, updated_at = ?
        WHERE id = ? AND EXISTS (SELECT 1 FROM (${candidateQuery}) candidate
          WHERE candidate.membership_id = compliance_users.id AND candidate.confirmation_count = 0)`)
        .bind(CREDITEX_NAMED_OWNER_NAME, now, candidate.membership_id,
          ...bootstrapBindings, identity.membershipId, identity.organisationId, identity.uid),
      database.prepare(`INSERT INTO compliance_write_guards (id, organisation_id, operation_id, step_number, verified, created_at)
        VALUES (?, ?, ?, 1, CASE WHEN changes() = 1 THEN 1 ELSE 0 END, ?)`)
        .bind(crypto.randomUUID(), identity.organisationId, auditId, now),
      database.prepare(`INSERT INTO compliance_audit_events
        (id, organisation_id, actor_type, actor_uid, event_type, target_type, target_id, summary, metadata, created_at)
        VALUES (?, ?, 'compliance', ?, ?, 'compliance_user', ?, ?, ?, ?)`)
        .bind(auditId, identity.organisationId, identity.uid, CONFIRMATION_EVENT, candidate.membership_id,
          "The existing Australian Energy Assessments owner confirmed their Creditex administrator identity as James Morris.",
          JSON.stringify({ adminId: candidate.admin_id, displayName: CREDITEX_NAMED_OWNER_NAME,
            previousDisplayName: candidate.display_name, bootstrapInvitationId: BOOTSTRAP_INVITATION_ID,
            governanceIdentityChanged: false }), now),
    ]);
  } catch (error) {
    if (error instanceof Error && /compliance_write_guards|CHECK constraint failed: verified/.test(error.message)) {
      if ((await creditexNamedOwnerCapabilities(database, identity)).namedOwnerConfirmed) return { ...confirmed(), reused: true };
      throw new CreditexNamedOwnerError("Owner access changed before confirmation completed. Refresh and try again.", 409);
    }
    throw error;
  }
  return { ...confirmed(), reused: false };
}

type Verifier = Pick<AdminIdentity, "uid" | "adminId" | "email" | "emailVerified" | "role" | "authTime">;
type VerificationCandidate = OwnerCandidate & {
  organisation_id: string;
  firebase_uid: string;
  governance_identity_verified: number;
};

const activeVerifier = `SELECT 1 FROM admin_users verifier
  WHERE verifier.id = ? AND verifier.firebase_uid = ? AND verifier.email = ? COLLATE NOCASE
    AND verifier.role = 'owner' AND verifier.status = 'active'`;

async function verificationCandidate(database: D1Database, verifier: Verifier) {
  if (!verifier.emailVerified || verifier.role !== "owner" || !verifier.uid || verifier.uid.startsWith("pending:")) {
    throw new CreditexNamedOwnerError("A signed-in platform owner is required.");
  }
  return database.prepare(`${bootstrapQuery} AND EXISTS (${activeVerifier})`)
    .bind(...bootstrapBindings, verifier.adminId, verifier.uid, verifier.email).first<VerificationCandidate>();
}

function reviewState(candidate: VerificationCandidate | null, verifier: Verifier) {
  if (!candidate || candidate.confirmation_count !== 1 || candidate.display_name !== CREDITEX_NAMED_OWNER_NAME) {
    return { state: "unavailable" } as const;
  }
  if (candidate.governance_identity_verified === 1) return { state: "verified" } as const;
  if (candidate.firebase_uid === verifier.uid || candidate.admin_id === verifier.adminId
    || verifier.email.trim().toLowerCase() === CREDITEX_NAMED_OWNER_EMAIL) return { state: "self" } as const;
  return { state: "review", membershipId: candidate.membership_id } as const;
}

export async function creditexOwnerReview(database: D1Database, verifier: Verifier) {
  return reviewState(await verificationCandidate(database, verifier), verifier);
}

// Only the independently signed-in platform owner can attest to an external check.
// The request cannot supply a verifier, timestamp, role, or arbitrary verification text.
export async function verifyCreditexOwner(database: D1Database, verifier: Verifier, input: unknown) {
  if (!input || typeof input !== "object" || Object.keys(input).length !== 3
    || !("membershipId" in input) || typeof input.membershipId !== "string"
    || !("confirmed" in input) || input.confirmed !== true
    || !("method" in input) || (input.method !== "in_person" && input.method !== "video_call")) {
    throw new CreditexNamedOwnerError("Confirm the identity check and exclusive control of the login.");
  }
  const now = new Date();
  const age = Math.floor(now.getTime() / 1000) - verifier.authTime;
  if (!Number.isSafeInteger(age) || age < 0 || age > 60 * 60) {
    throw new CreditexNamedOwnerError("Sign in again as a different platform owner and complete the check within one hour.");
  }
  const candidate = await verificationCandidate(database, verifier);
  const review = reviewState(candidate, verifier);
  if (!candidate || review.state !== "review" || review.membershipId !== input.membershipId) {
    throw new CreditexNamedOwnerError("This login cannot verify the selected owner. Refresh Team to check their status.");
  }
  const checkedAt = now.toISOString();
  const method = input.method === "in_person" ? "in person" : "by live video";
  const basis = `Platform owner checked ${CREDITEX_NAMED_OWNER_NAME} ${method} against business records and confirmed sole control of the login.`;
  const auditId = crypto.randomUUID();
  try {
    await database.batch([
      database.prepare(`UPDATE compliance_users SET governance_identity_verified = 1,
          governance_identity_verified_by_uid = ?, governance_identity_verified_at = ?,
          governance_identity_verification_basis = ?, updated_at = ?
        WHERE id = ? AND governance_identity_verified = 0 AND firebase_uid <> ?
          AND EXISTS (${activeVerifier}) AND EXISTS (
            SELECT 1 FROM (${candidateQuery}) confirmed
            WHERE confirmed.membership_id = compliance_users.id AND confirmed.confirmation_count = 1
              AND confirmed.display_name = ? AND confirmed.admin_id = ? AND confirmed.admin_id <> ?
          )`).bind(verifier.uid, checkedAt, basis, checkedAt, candidate.membership_id, verifier.uid,
          verifier.adminId, verifier.uid, verifier.email, ...bootstrapBindings,
          candidate.membership_id, candidate.organisation_id, candidate.firebase_uid,
          CREDITEX_NAMED_OWNER_NAME, candidate.admin_id, verifier.adminId),
      database.prepare(`INSERT INTO compliance_write_guards (id, organisation_id, operation_id, step_number, verified, created_at)
        VALUES (?, ?, ?, 1, CASE WHEN changes() = 1 THEN 1 ELSE 0 END, ?)`)
        .bind(crypto.randomUUID(), candidate.organisation_id, auditId, checkedAt),
      database.prepare(`INSERT INTO compliance_audit_events
        (id, organisation_id, actor_type, actor_uid, event_type, target_type, target_id, summary, metadata, created_at)
        VALUES (?, ?, 'platform', ?, 'membership.governance_identity_verified', 'compliance_user', ?, ?, ?, ?)`)
        .bind(auditId, candidate.organisation_id, verifier.uid, candidate.membership_id, basis,
          JSON.stringify({ method: input.method, verifierAdminId: verifier.adminId, ownerAdminId: candidate.admin_id }), checkedAt),
    ]);
  } catch (error) {
    if (error instanceof Error && /compliance_write_guards|CHECK constraint failed: verified|COMPLIANCE_GOVERNANCE_IDENTITY/.test(error.message)) {
      throw new CreditexNamedOwnerError("Access changed during review. Refresh Team to check the result.", 409);
    }
    throw error;
  }
  return { state: "verified" } as const;
}
