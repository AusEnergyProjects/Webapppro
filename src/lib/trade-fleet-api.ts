import { getD1 } from "../../db";
import { adminJson, mfaErrorResponse, sameOrigin } from "@/lib/admin-server";
import { TradeAccessError } from "@/lib/trade-access-server";
import { TradeBusinessContextError } from "@/lib/trade-business-context-server";
import { requireInstallerTeamAccess } from "@/lib/trade-team-server";
import { BoundedJsonRequestError, readBoundedJsonRequest } from "@/lib/bounded-json-request";
import { FleetError, fleetState, updateFleet, mobileShift, mobileFix } from "@/lib/trade-fleet-server";

export async function fleetRequest(request: Request, source: "web" | "mobile" | "fix") {
  if (!sameOrigin(request)) return adminJson({ error: "Request origin was not accepted." }, 403);
  try {
    if (source === "fix") {
      const body = await readBoundedJsonRequest(request, 1024);
      return adminJson(await mobileFix(getD1(), request.headers.get("authorization") || "", body, Date.now()));
    }
    const actor = await requireInstallerTeamAccess(request);
    const body = request.method === "POST" ? await readBoundedJsonRequest(request) : undefined;
    const db = getD1();
    const now = Date.now();
    if (source === "mobile") return adminJson(await mobileShift(db, actor, now, body));
    return adminJson(request.method === "POST" ? await updateFleet(db, actor, body, now) : await fleetState(db, actor, now));
  } catch (error) {
    const mfa = mfaErrorResponse(error);
    if (mfa) return mfa;
    if (error instanceof TradeBusinessContextError) return adminJson({ error: error.publicMessage, code: error.code }, error.status);
    if (error instanceof FleetError || error instanceof TradeAccessError || error instanceof BoundedJsonRequestError)
      return adminJson({ error: error.message }, error.status);
    const code = error instanceof Error ? error.message : "";
    if (code === "AUTH_REQUIRED") return adminJson({ error: "Sign in again to continue." }, 401);
    if (code.endsWith("_REQUIRED") || code.endsWith("_ONLY") || code === "ACCOUNT_INACTIVE")
      return adminJson({ error: "Your account cannot access this business." }, 403);
    return adminJson({ error: "Team locations are unavailable. Try again shortly." }, 503);
  }
}
