import { getD1 } from "../../../../../db";
import { ADMIN_ROLES, adminError, adminJson, cleanAdminText, requireAdminIdentity, sameOrigin, writeAdminAudit, type AdminRole } from "@/lib/admin-server";
import { createAdminNotification } from "@/lib/admin-notifications";
import { ACCESS_CHANGE_WINDOW_MINUTES, recentAccessSignIn } from "@/lib/privileged-sign-in";

export const runtime = "edge";
const STATUSES = new Set(["active", "suspended"]);

function signInRequired() {
  return adminJson({ ok: false, code: "RECENT_AUTH_REQUIRED",
    error: `No access changed. Sign in again as an owner and retry within ${ACCESS_CHANGE_WINDOW_MINUTES} minutes.` }, 403);
}

export async function GET(request: Request) {
  if (!sameOrigin(request)) return adminJson({ ok: false, error: "Request origin was not accepted." }, 403);
  try {
    await requireAdminIdentity(request, ["owner"]);
    const rows = await getD1().prepare(`SELECT id, email, display_name, role, status, invited_by_uid, last_login_at, created_at, updated_at,
      CASE WHEN firebase_uid LIKE 'pending:%' THEN 1 ELSE 0 END pending
      FROM admin_users ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'reviewer' THEN 2 ELSE 3 END, created_at`).all<Record<string, unknown>>();
    return adminJson({ ok: true, admins: rows.results });
  } catch (error) { return adminError(error); }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return adminJson({ ok: false, error: "Request origin was not accepted." }, 403);
  try {
    const admin = await requireAdminIdentity(request, ["owner"]);
    let body: Record<string, unknown>;
    try { body = await request.json() as Record<string, unknown>; }
    catch { return adminJson({ ok: false, error: "Invalid administrator invitation." }, 400); }
    const email = cleanAdminText(body.email, 254).toLowerCase();
    const displayName = cleanAdminText(body.displayName, 120);
    const role = cleanAdminText(body.role, 30) as AdminRole;
    if (!/^\S+@\S+\.\S+$/.test(email) || !ADMIN_ROLES.includes(role)) return adminJson({ ok: false, error: "Enter a valid email and operations role." }, 400);
    if (!recentAccessSignIn(admin)) return signInRequired();
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const invitation = await getD1().prepare(`INSERT INTO admin_users
      (id, firebase_uid, email, display_name, role, status, invited_by_uid, last_login_at, created_at, updated_at)
      SELECT ?, ?, ?, ?, ?, 'active', ?, '', ?, ?
      WHERE EXISTS (SELECT 1 FROM admin_users WHERE firebase_uid = ? AND role = 'owner' AND status = 'active')
      ON CONFLICT DO NOTHING`)
      .bind(id, `pending:${id}`, email, displayName, role, admin.uid, now, now, admin.uid).run();
    if (!invitation.meta.changes) return adminJson({ ok: false, error: "Refresh the access register. Check your owner access and whether this email is already listed." }, 409);
    await writeAdminAudit(admin, "admin.invite", "admin_user", id, `Invited ${email} as ${role}.`);
    await createAdminNotification({
      eventKey: `admin-invite:${id}`,
      eventType: "security.admin_invited",
      category: "security",
      priority: role === "owner" || role === "admin" ? "high" : "normal",
      title: "Operations account invited",
      summary: `An operations account was invited with the ${role} role. Owners can review the access register and revoke the invitation if it was not expected.`,
      entityType: "admin_user",
      entityId: id,
      actorType: "admin",
      actorUid: admin.uid,
      requiresAction: false,
      metadata: { role },
    });
    return adminJson({ ok: true }, 201);
  } catch (error) { return adminError(error); }
}

export async function PATCH(request: Request) {
  if (!sameOrigin(request)) return adminJson({ ok: false, error: "Request origin was not accepted." }, 403);
  try {
    const admin = await requireAdminIdentity(request, ["owner"]);
    let body: Record<string, unknown>;
    try { body = await request.json() as Record<string, unknown>; }
    catch { return adminJson({ ok: false, error: "Invalid administrator update." }, 400); }
    const id = cleanAdminText(body.id, 180);
    const role = cleanAdminText(body.role, 30) as AdminRole;
    const status = cleanAdminText(body.status, 30);
    if (!id || !ADMIN_ROLES.includes(role) || !STATUSES.has(status)) return adminJson({ ok: false, error: "Choose a valid administrator role and status." }, 400);
    const db = getD1();
    const target = await db.prepare("SELECT id, firebase_uid, email, role, status FROM admin_users WHERE id = ?").bind(id).first<Record<string, unknown>>();
    if (!target) return adminJson({ ok: false, error: "Operations account not found." }, 404);
    if (target.firebase_uid === admin.uid && (status !== "active" || role !== "owner")) return adminJson({ ok: false, error: "You cannot suspend or demote your own owner account." }, 409);
    // An owner can still suspend an account immediately in an emergency.
    if ((role !== target.role || (target.status !== "active" && status === "active")) && !recentAccessSignIn(admin)) return signInRequired();
    if (target.role === "owner" && (role !== "owner" || status !== "active")) {
      const owners = await db.prepare("SELECT COUNT(*) count FROM admin_users WHERE role = 'owner' AND status = 'active'").first<{ count: number }>();
      if ((owners?.count || 0) <= 1) return adminJson({ ok: false, error: "At least one active owner account is required." }, 409);
    }
    const now = new Date().toISOString();
    const update = await db.prepare(`UPDATE admin_users SET role = ?, status = ?, updated_at = ?
      WHERE id = ? AND firebase_uid = ? AND role = ? AND status = ?
        AND EXISTS (SELECT 1 FROM admin_users actor WHERE actor.firebase_uid = ? AND actor.role = 'owner' AND actor.status = 'active')`)
      .bind(role, status, now, id, target.firebase_uid, target.role, target.status, admin.uid).run();
    if (!update.meta.changes) return adminJson({ ok: false, error: "Access changed while you were editing. Refresh the register and check both accounts." }, 409);
    await writeAdminAudit(admin, "admin.update", "admin_user", id, `Updated ${target.email} to ${role}, ${status}.`, { before: { role: target.role, status: target.status } });
    await createAdminNotification({
      eventKey: `admin-access-update:${id}:${now}`,
      eventType: "security.admin_access_changed",
      category: "security",
      priority: target.role === "owner" || role === "owner" || status === "suspended" ? "high" : "normal",
      title: "Operations access changed",
      summary: `An operations account changed from ${String(target.role)}, ${String(target.status)} to ${role}, ${status}. The full decision remains in the administrator audit history.`,
      entityType: "admin_user",
      entityId: id,
      actorType: "admin",
      actorUid: admin.uid,
      requiresAction: false,
      metadata: { beforeRole: target.role, beforeStatus: target.status, role, status },
    });
    return adminJson({ ok: true });
  } catch (error) { return adminError(error); }
}
