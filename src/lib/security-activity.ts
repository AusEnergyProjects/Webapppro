import type { AdminNotificationInput } from "./admin-notifications";

// Local to the operations inbox. Even a shared office connection can produce a
// high count, so these signals never lock accounts or withhold successful work.
const signals = {
  access: {
    title: "Repeated sign-in or access refusals",
    summary: "One connection exceeded the usual sign-in or access refusal threshold. Check recent sign-ins and device changes before restricting access.",
  },
  files: {
    title: "High document download volume",
    summary: "One connection requested over 40 documents in an hour. Check for a planned export and review access to customer records.",
  },
  unavailable: {
    title: "Security activity counters unavailable",
    summary: "Check the activity counter store and its configuration. Sign-in and document alerts may be delayed.",
  },
};

type Signal = keyof typeof signals;
type Counter = { check(key: string): Promise<{ allowed: boolean; unavailable?: boolean }> };
type Counters = Record<"access" | "files", Counter>;

export function securityActivity(path: string, method: string, response: Response) {
  if (!path.startsWith("/api/")) return;
  if (response.status === 429 && ["/api/field/session", "/api/auth/password-reset", "/api/admin/session"].includes(path)) return "throttled";
  if ((response.status === 401 || response.status === 403) &&
    /^\/api\/(?:admin\/|customer-|trade-|creditex\/|field\/|auth\/)/.test(path)) return "access";
  if (method === "GET" && response.status === 200 && (
    /^attachment\b/i.test(response.headers.get("content-disposition") || "") ||
    /^application\/(?:pdf|zip)\b|^text\/csv\b/i.test(response.headers.get("content-type") || "")
  )) return "files";
}

export async function securityNotice(
  activity: NonNullable<ReturnType<typeof securityActivity>>,
  request: Request,
  counters: Counters,
  now = Date.now(),
): Promise<AdminNotificationInput | undefined> {
  let signal: Signal = "access";
  if (activity !== "throttled") {
    const connection = request.headers.get("cf-connecting-ip")?.trim();
    if (!connection) return;
    // Only the existing HMAC-backed counter sees the address. Do not retain
    // request URLs, credentials, IPs, email addresses or customer file names.
    const result = await counters[activity].check(`security:${activity}:${connection}`);
    if (result.allowed) return;
    signal = result.unavailable ? "unavailable" : activity;
  }
  const eventType = `security.activity.${signal}`;
  return {
    ...signals[signal], eventKey: `${eventType}:${Math.floor(now / 3600000)}`,
    category: "security", priority: "high", eventType, requiresAction: true,
    entityType: "security_activity", entityId: signal, occurredAt: new Date(now).toISOString(),
  };
}
