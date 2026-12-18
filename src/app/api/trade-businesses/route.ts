import { adminJson, mfaErrorResponse } from "@/lib/admin-server";
import { requireFirebaseIdentity } from "@/lib/firebase-server";
import { listTradeBusinesses, TradeBusinessContextError } from "@/lib/trade-business-context-server";

export const runtime = "edge";

export async function GET(request: Request) {
  try {
    const started = performance.now();
    const identity = await requireFirebaseIdentity(request);
    const verified = performance.now();
    const businesses = await listTradeBusinesses(identity);
    const response = adminJson({ ok: true, businesses, requiresSelection: businesses.length > 1 });
    response.headers.set("Server-Timing", `identity;dur=${Math.round(verified - started)}, businesses;dur=${Math.round(performance.now() - verified)}`);
    return response;
  } catch (error) {
    if (error instanceof TradeBusinessContextError) {
      return adminJson({ ok: false, code: error.code, error: error.publicMessage }, error.status);
    }
    const mfa = mfaErrorResponse(error);
    if (mfa) return mfa;
    if (error instanceof Error && error.message === "AUTH_REQUIRED") {
      return adminJson({ ok: false, code: "AUTH_REQUIRED", error: "Sign in to choose your business." }, 401);
    }
    return adminJson({ ok: false, error: "Your businesses could not be loaded. Please try again." }, 503);
  }
}
