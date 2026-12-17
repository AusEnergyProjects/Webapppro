import { getCustomerProjectEvidenceBucket } from "../src/lib/customer-project-evidence-bucket";
import * as quotes from "../src/app/api/trade-quotes/route";
import * as invoices from "../src/app/api/trade-quick-invoices/route";

const sampleEmail = "sample@example.invalid";
const denied = () => Response.json({ok:false,error:"Only saved sample drafts can go to the local inbox."},{status:403});
function record(value: unknown): value is Record<string,unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

// A sample quote has a local destination only. Real send rights and the live
// issue/send handlers remain unavailable even when the local button is shown.
export async function sampleQuoteOptions(response: Response) {
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) return response;
  const result: unknown = await response.clone().json();
  if (!record(result) || !record(result.access) || result.access.canManageQuotes !== true ||
      !record(result.quote) || !Array.isArray(result.quote.versions) ||
      !result.quote.versions.some((item:unknown) => record(item) && item.status === "draft" && item.customerEmail === sampleEmail))
    return response;
  return Response.json({...result,access:{...result.access,canSendQuotes:true}}, {status:response.status});
}

// Read back the authorised document instead of taking any document contents
// or destination from the client. A replacement never issues a real invoice.
export async function captureSampleDocument(request: Request, body: Record<string,unknown>) {
  if (body.workOrderId !== "office-job" || body.consentConfirmed !== true ||
    request.headers.get("x-tlink-business") !== "store-review") return denied();
  const url = new URL(request.url);
  const quote = url.pathname === "/api/trade-quotes";
  if (body.action !== (quote ? "issue_quote" : "retry_delivery")) return denied();
  url.search = "?workOrderId=office-job";
  const headers = new Headers(request.headers);
  headers.delete("content-length");
  const read = new Request(url,{headers});
  const response = await (quote ? quotes.GET(read) : invoices.GET(read));
  if (!response.ok) return response;
  const result: unknown = await response.json();
  if (!record(result) || !record(result.access)) return denied();
  let document: unknown;
  if (quote) {
    const q = result.quote;
    if (!result.access.canManageQuotes || !record(q) || !record(q.editableDraft) ||
      !Array.isArray(q.versions) || q.editableDraft.id !== body.quoteVersionId) return denied();
    document = q.versions.find((v:unknown) => record(v) && v.id === body.quoteVersionId);
    if (!record(document) || document.status !== "draft" || document.customerEmail !== sampleEmail ||
      typeof body.expectedUpdatedAt !== "string" || document.updatedAt !== body.expectedUpdatedAt) return denied();
  } else {
    document = result.invoice;
    if (!result.access.canManageInvoices || !record(document) || document.status !== "draft" ||
      document.id !== body.invoiceId || !document.canCorrect || !Number.isSafeInteger(body.expectedRevision) ||
      document.revision !== body.expectedRevision || body.expectedRecipient !== sampleEmail ||
      document.deliveryEmail !== sampleEmail) return denied();
  }
  const kind = quote ? "quote" : "invoice";
  const copy = JSON.stringify({kind,recipient:sampleEmail,document,externalDelivery:false});
  await getCustomerProjectEvidenceBucket().put("review-inbox/"+kind+".json",new TextEncoder().encode(copy).buffer,
    {httpMetadata:{contentType:"application/json"}});
  const message = "Saved in the sample inbox. No email sent.";
  if (quote) return sampleQuoteOptions(Response.json({...result,delivery:{status:"local",message}}));
  return Response.json({...result,invoice:{...document,deliveryStatus:message}});
}
