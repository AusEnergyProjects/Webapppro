import { getD1 } from "../../../../../db";
import { adminError, adminJson, requireAdminIdentity, sameOrigin } from "@/lib/admin-server";
import { BoundedJsonRequestError, readBoundedJsonRequest } from "@/lib/bounded-json-request";
import {
  CreditexNamedOwnerError,
  creditexOwnerReview,
  verifyCreditexOwner,
} from "@/lib/creditex-named-owner-server";
import { ensureCreditexSchemaGuards } from "@/lib/creditex-schema-guards";

export const runtime = "edge";
export const dynamic = "force-dynamic";

async function handle(request: Request) {
  if (!sameOrigin(request)) return adminJson({ ok: false, error: "Request origin was not accepted." }, 403);
  const write = request.method === "POST";
  if (write && request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return adminJson({ ok: false, error: "Send the review as JSON." }, 415);
  }
  try {
    const owner = await requireAdminIdentity(request, ["owner"]);
    const database = getD1();
    await ensureCreditexSchemaGuards(database);
    const review = write
      ? await verifyCreditexOwner(database, owner, await readBoundedJsonRequest(request))
      : await creditexOwnerReview(database, owner);
    return adminJson({ ok: true, ...review });
  } catch (error) {
    if (error instanceof CreditexNamedOwnerError || error instanceof BoundedJsonRequestError) {
      return adminJson({ ok: false, code: error.code, error: error.message }, error.status);
    }
    return adminError(error);
  }
}

export const GET = handle;
export const POST = handle;
