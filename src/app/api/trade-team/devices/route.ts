import { getD1 } from "../../../../../db";
import { mfaErrorResponse, adminJson, cleanAdminText, sameOrigin } from "@/lib/admin-server";
import { canManageTeam, requireInstallerTeamAccess } from "@/lib/trade-team-server";
import {
  appVersionAccepted,
  mobileAppPolicy,
  MOBILE_CLIENT_ID_PATTERN,
  MOBILE_PLATFORMS,
  mobileErrorResponse,
} from "@/lib/trade-mobile-server";
import { abortDeviceUploads } from "@/lib/trade-mobile-device-revocation";
import { normaliseDeviceListQuery } from "@/lib/trade-mobile-device-list-policy.mjs";
import { nativePushRegistration } from "@/lib/trade-push";
import { nativeCallDiagnosticSnapshot } from "@/lib/trade-native-call-diagnostics";

export const runtime = "edge";

function deviceError(error: unknown) {
  const mfa = mfaErrorResponse(error);
  if (mfa) return mfa;
  const mobile = mobileErrorResponse(error);
  if (mobile) return adminJson({ ok: false, code: mobile.code, error: mobile.error,
    ...(mobile.minimumVersion ? { minimumVersion: mobile.minimumVersion } : {}) }, mobile.status);
  const code = error instanceof Error ? error.message : "";
  if (code === "PUSH_INPUT_INVALID") return adminJson({ ok: false, code, error: "This phone's notification registration is invalid. Retry notification setup." }, 400);
  if (code === "AUTH_REQUIRED") return adminJson({ ok: false, error: "Sign in to continue." }, 401);
  if (code === "TEAM_ACCESS_RECORD_REQUIRED") return adminJson({ ok: false, error: "No active installer team access was found." }, 404);
  if (code === "TEAM_ACCESS_REQUIRED") return adminJson({ ok: false, error: "Mobile devices require team access on the installer account." }, 403);
  if (code === "ACCOUNT_INACTIVE") return adminJson({ ok: false, error: "This installer account is not active." }, 403);
  if (code === "INSTALLER_ONLY") return adminJson({ ok: false, error: "Mobile field access is available to installer teams only." }, 403);
  if (code === "DEVICE_REAUTHORISATION_REQUIRED") return adminJson({ ok: false, code,
    error: "This device was revoked. The business owner must authorise it again before local data can be restored." }, 403);
  if (code === "DEVICE_NOT_FOUND") return adminJson({ ok: false, error: "Device not found." }, 404);
  if (code === "MEMBER_INACTIVE") return adminJson({ ok: false, error: "Reactivate this team member before authorising their device." }, 409);
  if (code === "OWNER_REQUIRED") return adminJson({ ok: false, error: "Only the business owner can manage another person's device." }, 403);
  return adminJson({ ok: false, error: "The mobile device request could not be completed." }, 500);
}

type DeviceListQuery = ReturnType<typeof normaliseDeviceListQuery>;

function defaultDeviceListQuery() {
  return normaliseDeviceListQuery(new URLSearchParams());
}

async function devicePayload(ownerUid: string, actorUid: string, ownerView: boolean,
  query: DeviceListQuery = defaultDeviceListQuery()) {
  const db = getD1();
  const filters = `d.owner_uid = ? AND (? = 1 OR d.actor_uid = ?)
    AND (? = '' OR d.status = ?)
    AND (? = '' OR d.member_id = ?)
    AND (? = '' OR LOWER(d.device_name) LIKE ? ESCAPE '\\'
      OR LOWER(d.device_id) LIKE ? ESCAPE '\\'
      OR LOWER(COALESCE(m.display_name, '')) LIKE ? ESCAPE '\\'
      OR LOWER(COALESCE(m.email, '')) LIKE ? ESCAPE '\\')`;
  const bindings = [ownerUid, ownerView ? 1 : 0, actorUid,
    query.status, query.status, query.memberId, query.memberId,
    query.searchLike, query.searchLike, query.searchLike, query.searchLike, query.searchLike];
  const [rows, count, pending] = await Promise.all([
    db.prepare(`SELECT d.id, d.actor_uid, d.member_id, d.device_id, d.platform, d.device_name,
      d.app_version, d.push_provider, d.push_token <> '' push_connected, d.status, d.registered_at,
      d.last_seen_at, d.revoked_at, d.updated_at, COALESCE(m.display_name, '') member_name,
      COALESCE(m.email, '') member_email, COALESCE(m.status, 'active') member_status
    FROM trade_mobile_devices d LEFT JOIN trade_team_members m ON m.id = d.member_id AND m.owner_uid = d.owner_uid
    WHERE ${filters}
    ORDER BY d.status = 'active' DESC, d.last_seen_at DESC, d.id ASC LIMIT ? OFFSET ?`)
      .bind(...bindings, query.pageSize, query.offset).all<Record<string, unknown>>(),
    db.prepare(`SELECT COUNT(*) count FROM trade_mobile_devices d
      LEFT JOIN trade_team_members m ON m.id = d.member_id AND m.owner_uid = d.owner_uid
      WHERE ${filters}`).bind(...bindings).first<Record<string, unknown>>(),
    db.prepare(`SELECT COUNT(*) count FROM trade_mobile_push_outbox
      WHERE owner_uid = ? AND status = 'pending'`).bind(ownerUid).first<Record<string, unknown>>(),
  ]);
  const total = Number(count?.count || 0);
  return {
    devices: rows.results.map((row) => ({
      id: row.id, deviceId: row.device_id, deviceName: row.device_name, platform: row.platform,
      appVersion: row.app_version, pushProvider: row.push_provider, pushConnected: Boolean(row.push_connected),
      status: row.status, memberId: row.member_id, memberName: row.member_name || (row.member_id ? "Team member" : "Business owner"),
      memberEmail: row.member_email, registeredAt: row.registered_at, lastSeenAt: row.last_seen_at,
      memberStatus: row.member_status,
      revokedAt: row.revoked_at, updatedAt: row.updated_at,
    })),
    pagination: { page: query.page, pageSize: query.pageSize, total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)) },
    pendingPushEvents: Number(pending?.count || 0),
  };
}

export async function GET(request: Request) {
  if (!sameOrigin(request)) return adminJson({ ok: false, error: "Request origin was not accepted." }, 403);
  try {
    const access = await requireInstallerTeamAccess(request);
    const url = new URL(request.url);
    const platform = cleanAdminText(url.searchParams.get("platform"), 20);
    const policyPlatform = MOBILE_PLATFORMS.has(platform) ? platform : "ios";
    return adminJson({ ok: true, policy: mobileAppPolicy(policyPlatform),
      ...(await devicePayload(access.ownerUid, access.actorUid, canManageTeam(access),
        normaliseDeviceListQuery(url.searchParams))) });
  } catch (error) { return deviceError(error); }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return adminJson({ ok: false, error: "Request origin was not accepted." }, 403);
  try {
    const access = await requireInstallerTeamAccess(request);
    let body: Record<string, unknown>;
    try { body = await request.json() as Record<string, unknown>; }
    catch { return adminJson({ ok: false, error: "The device registration is invalid." }, 400); }
    const deviceId = cleanAdminText(body.deviceId, 120);
    const platform = cleanAdminText(body.platform, 20);
    const appVersion = cleanAdminText(body.appVersion, 40);
    const deviceName = cleanAdminText(body.deviceName, 100) || "Field device";
    const push = nativePushRegistration(body, platform);
    if (!MOBILE_CLIENT_ID_PATTERN.test(deviceId) || !MOBILE_PLATFORMS.has(platform)) {
      return adminJson({ ok: false, error: "Add a stable device ID and choose iOS or Android." }, 400);
    }
    if (!appVersionAccepted(platform, appVersion)) {
      const policy = mobileAppPolicy(platform);
      return adminJson({ ok: false, code: "APP_UPDATE_REQUIRED", error: "Update the field app before registering this device.",
        minimumVersion: policy.minimumVersion, policy }, 426);
    }
    const db = getD1(); const now = new Date().toISOString();
    const current = await db.prepare(`SELECT id, actor_uid, member_id, status FROM trade_mobile_devices
      WHERE owner_uid = ? AND device_id = ?`).bind(access.ownerUid, deviceId).first<Record<string, unknown>>();
    if (current?.status === "revoked") throw new Error("DEVICE_REAUTHORISATION_REQUIRED");
    if (current && (current.actor_uid !== access.actorUid || current.member_id !== access.memberId)) {
      throw new Error("DEVICE_REAUTHORISATION_REQUIRED");
    }
    const saved = await db.prepare(`INSERT INTO trade_mobile_devices
      (id, owner_uid, actor_uid, member_id, device_id, platform, device_name, app_version, push_provider, voip_push_token, native_call_capable,
       push_token, push_token_updated_at, status, registered_at, last_seen_at, revoked_at, revoked_by_uid, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, '', '', ?)
      ON CONFLICT(owner_uid, device_id) DO UPDATE SET platform = excluded.platform,
        device_name = excluded.device_name, app_version = excluded.app_version,
        push_provider = excluded.push_provider, push_token = excluded.push_token,
        voip_push_token = excluded.voip_push_token, native_call_capable = excluded.native_call_capable,
        push_token_updated_at = CASE WHEN excluded.push_token <> trade_mobile_devices.push_token THEN excluded.updated_at ELSE trade_mobile_devices.push_token_updated_at END,
        last_seen_at = excluded.last_seen_at, updated_at = excluded.updated_at
        WHERE trade_mobile_devices.status='active' AND trade_mobile_devices.actor_uid=excluded.actor_uid
          AND trade_mobile_devices.member_id=excluded.member_id`)
      .bind(current?.id || crypto.randomUUID(), access.ownerUid, access.actorUid, access.memberId, deviceId,
        platform, deviceName, appVersion, push.provider, push.voipToken, Number(push.nativeCallCapable), push.token, push.token ? now : "", now, now, now).run();
    if (!saved.meta.changes) throw new Error("DEVICE_REAUTHORISATION_REQUIRED");
    const diagnostics = platform === "ios"
      ? nativeCallDiagnosticSnapshot(body.nativeCallDiagnostics, body.appVersion, Date.parse(now)) : null;
    if (diagnostics) console.info("tlink_native_call_diagnostics", diagnostics);
    // Background registration needs the write acknowledgement, not a paginated
    // management view of the business's devices, totals and pending uploads.
    if (body.registrationOnly === true) {
      return adminJson({ ok: true, registered: true, policy: mobileAppPolicy(platform) }, 201);
    }
    return adminJson({ ok: true, registered: true, policy: mobileAppPolicy(platform),
      ...(await devicePayload(access.ownerUid, access.actorUid, canManageTeam(access))) }, 201);
  } catch (error) { return deviceError(error); }
}

export async function PATCH(request: Request) {
  if (!sameOrigin(request)) return adminJson({ ok: false, error: "Request origin was not accepted." }, 403);
  try {
    const access = await requireInstallerTeamAccess(request);
    let body: Record<string, unknown>;
    try { body = await request.json() as Record<string, unknown>; }
    catch { return adminJson({ ok: false, error: "The device update is invalid." }, 400); }
    const action = cleanAdminText(body.action, 40); const id = cleanAdminText(body.id, 180);
    const db = getD1();
    const current = await db.prepare(`SELECT id, actor_uid, member_id, device_id, status, platform FROM trade_mobile_devices
      WHERE id = ? AND owner_uid = ?`).bind(id, access.ownerUid).first<Record<string, unknown>>();
    if (!current) throw new Error("DEVICE_NOT_FOUND");
    const ownDevice = current.actor_uid === access.actorUid;
    if (!ownDevice && !canManageTeam(access)) throw new Error("OWNER_REQUIRED");
    const now = new Date().toISOString();
    if (action === "revoke_device") {
      // End existing field sessions in the same transaction. Reauthorising
      // the phone later must never reactivate a previous sign-in.
      const revokeDevice = db.prepare(`UPDATE trade_mobile_devices
        SET status = 'revoked', push_token = '', voip_push_token = '', native_call_capable = 0, push_token_updated_at = ?,
          revoked_at = ?, revoked_by_uid = ?, updated_at = ?
        WHERE id = ? AND owner_uid = ? AND device_id = ? AND member_id = ? AND (actor_uid = ? OR ? = 1 OR EXISTS (
          SELECT 1 FROM trade_team_members actor WHERE actor.id = ? AND actor.owner_uid = ?
            AND actor.member_uid = ? AND actor.status = 'active' AND actor.can_manage_team = 1))`)
        .bind(now, now, access.actorUid, now, id, access.ownerUid, current.device_id, current.member_id, access.actorUid,
          access.isOwner ? 1 : 0, access.memberId, access.ownerUid, access.actorUid);
      const endSessions = db.prepare(`UPDATE trade_field_sessions
        SET status = 'revoked', revoked_at = ?, updated_at = ?
        WHERE changes() = 1 AND owner_uid = ? AND team_member_id = ? AND device_id = ? AND status = 'active'`)
        .bind(now, now, access.ownerUid, current.member_id, current.device_id);
      const [changed] = await db.batch([revokeDevice, endSessions]);
      if (!changed.meta.changes) throw new Error("OWNER_REQUIRED");
      await abortDeviceUploads(access.ownerUid, String(current.device_id));
    } else if (action === "authorise_device") {
      if (!canManageTeam(access)) throw new Error("OWNER_REQUIRED");
      if (current.member_id) {
        const activeTarget = await getD1().prepare(`SELECT 1 active FROM trade_team_members
          WHERE id = ? AND owner_uid = ? AND status = 'active'`)
          .bind(current.member_id, access.ownerUid).first();
        if (!activeTarget) throw new Error("MEMBER_INACTIVE");
      }
      const changed = await getD1().prepare(`UPDATE trade_mobile_devices SET status = 'active', revoked_at = '', revoked_by_uid = '',
        last_seen_at = ?, updated_at = ? WHERE id = ? AND owner_uid = ? AND (? = 1 OR EXISTS (
          SELECT 1 FROM trade_team_members actor WHERE actor.id = ? AND actor.owner_uid = ?
            AND actor.member_uid = ? AND actor.status = 'active' AND actor.can_manage_team = 1))`)
        .bind(now, now, id, access.ownerUid, access.isOwner ? 1 : 0,
          access.memberId, access.ownerUid, access.actorUid).run();
      if (!changed.meta.changes) throw new Error("OWNER_REQUIRED");
    } else if (action === "update_push_token") {
      if (!ownDevice || current.status !== "active") throw new Error("DEVICE_REVOKED");
      const push = nativePushRegistration(body, current.platform);
      await getD1().prepare(`UPDATE trade_mobile_devices SET push_provider = ?, push_token = ?, voip_push_token = ?, native_call_capable = ?, push_token_updated_at = ?,
        last_seen_at = ?, updated_at = ? WHERE id = ? AND owner_uid = ? AND actor_uid = ? AND status = 'active'`)
        .bind(push.provider, push.token, push.voipToken, Number(push.nativeCallCapable), now, now, now, id, access.ownerUid, access.actorUid).run();
    } else return adminJson({ ok: false, error: "Unsupported device update." }, 400);
    return adminJson({ ok: true, ...(await devicePayload(access.ownerUid, access.actorUid, canManageTeam(access))) });
  } catch (error) { return deviceError(error); }
}
