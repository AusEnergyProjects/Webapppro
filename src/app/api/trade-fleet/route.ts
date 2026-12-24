import { getD1 } from "../../../../db";
import { adminJson, mfaErrorResponse, sameOrigin } from "@/lib/admin-server";
import { TradeAccessError } from "@/lib/trade-access-server";
import { TradeBusinessContextError } from "@/lib/trade-business-context-server";
import { requireInstallerTeamAccess } from "@/lib/trade-team-server";
import { BoundedJsonRequestError, readBoundedJsonRequest } from "@/lib/bounded-json-request";
import { FleetError, fleetState, updateFleet } from "@/lib/trade-fleet-server";

export const runtime = "edge";

async function handle(request: Request, write: boolean) {
  if (!sameOrigin(request)) return adminJson({ error: "Request origin was not accepted." }, 403);
  try {
    const actor = await requireInstallerTeamAccess(request);
    if (!write) return adminJson(await fleetState(getD1(), actor, Date.now()));
    const body = await readBoundedJsonRequest(request);
    return adminJson(await updateFleet(getD1(), actor, body, Date.now()));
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

export function GET(request: Request) { return handle(request, false); }
export function POST(request: Request) { return handle(request, true); }
