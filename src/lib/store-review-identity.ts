import { decodeJwt } from "jose";

// Pin the dedicated reviewer account independently of its changeable email address.
// A decoded claim can only select a route. Both servers still verify the Firebase signature.
const accountHash = "acb7068950f4e96198f35effb92ee069fc6e2762737a322f0aa08dc12778af04";

export async function isReviewUid(uid: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(uid));
  return Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, "0")).join("") === accountHash;
}

export async function isNamedReviewRequest(request: Request) {
  const auth = request.headers.get("authorization");
  if (!auth?.startsWith("Bearer ")) return false;
  let sub: string | undefined;
  try {
    sub = decodeJwt(auth.slice(7).trim()).sub;
  } catch {
    // Non-Firebase bearer tokens still go through their existing handlers.
    return false;
  }
  return typeof sub === "string" && sub.length <= 128 && isReviewUid(sub);
}
