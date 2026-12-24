import { getD1 } from "../../../../../db";
import { adminJson } from "@/lib/admin-server";
import { BoundedJsonRequestError, readBoundedJsonRequest } from "@/lib/bounded-json-request";
import { FleetError, receiveBolt } from "@/lib/trade-fleet-server";

export const runtime = "edge";

export async function POST(request: Request) {
  try {
    await receiveBolt(getD1(), request.headers.get("authorization") || "",
      () => readBoundedJsonRequest(request, 1024 * 1024), Date.now());
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof FleetError) return adminJson({ error: error.message }, error.status);
    if (error instanceof BoundedJsonRequestError) return adminJson({ error: "Invalid or oversized device payload." }, error.status);
    return adminJson({ error: "Device service unavailable." }, 503);
  }
}
