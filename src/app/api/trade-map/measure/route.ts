import { adminJson, mfaErrorResponse, sameOrigin } from "@/lib/admin-server";
import { BoundedJsonRequestError, readBoundedJsonRequest } from "@/lib/bounded-json-request";
import { TradeAccessError } from "@/lib/trade-access-server";
import { decryptProtectedPayload, encryptProtectedPayload } from "@/lib/trade-integration-crypto";
import { tlinkMapConfiguration, tradeMapConfiguration } from "@/lib/trade-map-configuration";
import { prepareTradeMapAddress } from "@/lib/trade-record-map";
import { requireInstallerTeamAccess } from "@/lib/trade-team-server";

export const runtime = "edge";

const purpose = "tlink:satellite-measure:v1";
const expiryMs = 60_000;
const expired = () => adminJson({ ok: false, error: "Open the satellite map again from the TLink app." }, 403);
const unavailable = () => adminJson({ ok: false, error: "Satellite maps are unavailable. Please try again later." }, 503);

function measureConfig(preferDesign = false) {
  const satellite = tlinkMapConfiguration(process.env);
  const design = tradeMapConfiguration(process.env);
  if (satellite.configured && !(preferDesign && design.configured)) {
    return { provider: satellite.provider, apiKey: satellite.apiKey };
  }
  return design.configured ? { apiKey: design.apiKey, mapId: design.mapId } : null;
}

// A browser opened by iOS or Android has no access to the native session.
// Return only one provider's website-restricted settings and the address
// entered in the app. The envelope never contains a login or grants CRM access.
export async function POST(request: Request) {
  if (!sameOrigin(request)) return expired();
  try {
    const input = await readBoundedJsonRequest(request, 8192);
    if (!input || typeof input !== "object" || Object.keys(input).length !== 1) return expired();
    if ("launch" in input) {
      if (typeof input.launch !== "string" || !/^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{24,4096}$/.test(input.launch)) return expired();
      const payload = await decryptProtectedPayload(input.launch);
      const now = Date.now();
      if (payload.purpose !== purpose || typeof payload.expiresAt !== "number"
        || payload.expiresAt <= now || payload.expiresAt > now + expiryMs || typeof payload.address !== "string") return expired();
      const config = measureConfig(new URL(request.url).searchParams.get("provider") === "design");
      if (!config) return unavailable();
      return adminJson({ ok: true, ...config, address: payload.address });
    }
    if (!("address" in input) || typeof input.address !== "string") return expired();
    await requireInstallerTeamAccess(request);
    if (!measureConfig()) return unavailable();
    const launch = await encryptProtectedPayload({
      purpose, expiresAt: Date.now() + expiryMs, address: prepareTradeMapAddress(input.address) || "",
    });
    return adminJson({ ok: true, launch });
  } catch (error) {
    const mfa = mfaErrorResponse(error);
    if (mfa) return mfa;
    if (error instanceof BoundedJsonRequestError || error instanceof TradeAccessError) {
      return adminJson({ ok: false, error: error.message }, error.status);
    }
    if (error instanceof Error) {
      if (error.message === "INTEGRATION_CREDENTIALS_INVALID") return expired();
      if (error.message === "AUTH_REQUIRED") return adminJson({ ok: false, error: "Sign in to open the satellite map." }, 401);
      if (/(_REQUIRED|_ONLY|_INACTIVE|_REVOKED)$/.test(error.message)) {
        return adminJson({ ok: false, error: "Sign in with an active installer team account." }, 403);
      }
    }
    return unavailable();
  }
}
