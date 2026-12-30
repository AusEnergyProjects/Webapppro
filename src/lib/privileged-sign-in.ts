import type { FirebaseIdentity } from "./firebase-server";

export const ACCESS_CHANGE_WINDOW_MINUTES = 30;

// Only the verified sign-in time counts. Refreshing a token must not renew this window.
export function recentAccessSignIn(identity: Pick<FirebaseIdentity, "authTime"> | undefined, now = Math.floor(Date.now() / 1000)) {
  const signedInAt = identity?.authTime;
  return typeof signedInAt === "number" && Number.isSafeInteger(signedInAt) && signedInAt > 0
    && signedInAt <= now && now - signedInAt <= ACCESS_CHANGE_WINDOW_MINUTES * 60;
}
