import { requireFirebaseIdentity, FirebaseAuthError } from "./firebase-server";
import { isReviewShiftFix, isReviewUid } from "./store-review-identity";
import { getD1 } from "../../db";
import { PUBLIC_SITE } from "./public-site";
import { verifiedTradeAccountPredicate } from "./trade-account-predicates";
import { normalizeAbn } from "./trade-abn";

// Fixed destination. Client headers, query parameters and redirect responses cannot change it.
const reviewOrigin = "https://tlink-store-review.info294029.chatgpt.site";
const denied = () => Response.json({ ok: false, error: "Review access is unavailable." },
  { status: 403, headers: { "Cache-Control": "no-store" } });

async function digest(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

type Login = {
  displayName: string; pin: string; deviceId: string; platform: string; appVersion: string;
};

// This endpoint never creates a trade account, team member or field session in the live DB.
export async function routeStoreReview(request: Request, login?: Login): Promise<Response> {
  const url = new URL(request.url);
  const shift = !login && isReviewShiftFix(request);
  const named = !login && !shift && request.headers.get("authorization")?.startsWith("Bearer ");
  const business = request.headers.get("x-tlink-business");
  const key = process.env.TLINK_REVIEW_KEY;
  const credential = process.env.TLINK_REVIEW_LOGIN_SHA256;
  const serviceToken = process.env.TLINK_REVIEW_SERVICE_TOKEN;
  if (!serviceToken || !key || key.length < 43 || !credential || !/^[0-9a-f]{64}$/.test(credential)
    || !url.pathname.startsWith("/api/") || (business !== null && (!named || business !== "store-review"))
    || (request.headers.has("origin") && request.headers.get("origin") !== url.origin)) return denied();

  const headers = new Headers({ "X-TLink-Review-Key": key, "OAI-Sites-Authorization": "Bearer " + serviceToken });
  let body: BodyInit | null;
  if (login) {
    // The high-entropy review username and PIN are never sent to the sample service.
    if (url.pathname !== "/api/field/session" || request.method !== "POST"
      || !/^review-[a-f0-9]{32}$/.test(login.displayName) || !/^\d{6}$/.test(login.pin)
      || await digest(login.displayName + ":" + login.pin) !== credential) return denied();
    headers.set("Content-Type", "application/json");
    body = JSON.stringify({ deviceId: login.deviceId, platform: login.platform, appVersion: login.appVersion });
  } else {
    const authorization = request.headers.get("authorization") || "";
    if (shift) {
      // Only the private service can match the shift hash. No other route accepts this credential.
      headers.set("Authorization", authorization);
    } else if (named) {
      try {
        const identity = await requireFirebaseIdentity(request);
        if (!identity.emailVerified || !await isReviewUid(identity.uid)) return denied();
      } catch (error) {
        if (error instanceof FirebaseAuthError) return denied();
        throw error;
      }
      headers.set("Authorization", authorization);
      if (business) headers.set("X-TLink-Business", business);
    } else {
      const token = /^TLinkField review\.([A-Za-z0-9_-]{43})$/.exec(authorization);
      if (!token || (request.method === "POST" && url.pathname === "/api/field/session")) return denied();
      headers.set("Authorization", "TLinkField " + token[1]);
    }
    for (const name of ["x-aea-device-id", "x-aea-platform", "x-aea-app-version", "content-type", "range", "if-none-match"]) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }
    // The edge can expose an empty stream even for a request with no payload.
    body = request.method === "GET" || request.method === "HEAD" ? null : request.body;
  }
  // Revoking or replacing the authoritative Australian Energy Assessments review cuts off existing sessions.
  const approval = await getD1().prepare(`SELECT a.business_name, a.verification_review_id,
    a.verification_reviewed_at, a.verification_reviewed_by_uid
    FROM trade_accounts a WHERE a.verified_abn=? AND a.partner_type='installer'
    AND ${verifiedTradeAccountPredicate("a")}`)
    .bind(normalizeAbn(PUBLIC_SITE.abn)).first<{
      business_name: string; verification_review_id: string;
      verification_reviewed_at: string; verification_reviewed_by_uid: string;
    }>();
  if (!approval) return denied();
  const ref = await digest(approval.verification_review_id);
  headers.set("X-TLink-Review-Reference", ref);
  if (login || named) {
    headers.set("X-TLink-Review-Business", encodeURIComponent(approval.business_name));
    headers.set("X-TLink-Review-Date", approval.verification_reviewed_at);
    headers.set("X-TLink-Review-Approver", await digest(approval.verification_reviewed_by_uid));
  }
  const response = await fetch(reviewOrigin + url.pathname + url.search, {
    method: request.method, headers, ...(body ? { body } : {}), redirect: "manual",
  });
  if (response.status >= 300 && response.status < 400 && response.status !== 304) return denied();
  if (response.status >= 500) return Response.json({ ok: false, error: "The review service is temporarily unavailable." },
    { status: 503, headers: { "Cache-Control": "no-store" } });
  const outgoing = new Headers({ "Cache-Control": "private, no-store" });
  for (const name of ["content-type", "content-disposition", "content-range", "accept-ranges", "etag"]) {
    const value = response.headers.get(name);
    if (value) outgoing.set(name, value);
  }
  return new Response(response.body, { status: response.status, headers: outgoing });
}
