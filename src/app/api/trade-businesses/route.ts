import { adminJson, mfaErrorResponse } from "@/lib/admin-server";
import { requireFirebaseIdentity } from "@/lib/firebase-server";
import { listTradeBusinesses, TradeBusinessContextError } from "@/lib/trade-business-context-server";
import { recordTeamActivity, restoreInstallerBusiness } from "@/lib/trade-team-server";
import { readOpeningJobs } from "@/lib/trade-opening-jobs";
import { tradeFieldPermissions } from "@/lib/trade-field-permissions";

export const runtime = "edge";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    if (url.searchParams.get("restoreAccess") === "1") {
      const origin = request.headers.get("origin");
      if (origin && origin !== url.origin) {
        return adminJson({ ok: false, code: "ORIGIN_REJECTED", error: "Request origin was not accepted." }, 403);
      }
      const { businesses, access } = await restoreInstallerBusiness(request, await requireFirebaseIdentity(request));
      const [openingJobs] = await Promise.all([
        access && readOpeningJobs(request, access),
        access && !access.isOwner && recordTeamActivity(access),
      ]);
      // Project only the mobile fields. Never return a Firebase identity or the raw team record.
      return adminJson({ ok: true, businesses, requiresSelection: businesses.length > 1,
        access: access ? {
          mode: "trade_team", modes: ["trade_team"], isOwner: access.isOwner,
          ownerUid: access.ownerUid, memberId: access.memberId,
          displayName: access.displayName, businessName: access.businessName, fieldUsername: access.fieldUsername || "",
          permissions: tradeFieldPermissions(access), openingJobs,
        } : undefined,
      });
    }
    const started = performance.now();
    const identity = await requireFirebaseIdentity(request);
    const verified = performance.now();
    const businesses = await listTradeBusinesses(identity, request);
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
