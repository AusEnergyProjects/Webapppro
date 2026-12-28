import { requireFirebaseIdentity, FirebaseAuthError } from "../src/lib/firebase-server";
import { isReviewUid } from "../src/lib/store-review-identity";
import { ensureBusinessRestoreGuards } from "../src/lib/trade-business-context-server";
import { ensureCreditexSchemaGuards } from "../src/lib/creditex-schema-guards";
import { MOBILE_CLIENT_ID_PATTERN } from "../src/lib/trade-mobile-server";
import { readBoundedJsonRequest, BoundedJsonRequestError } from "../src/lib/bounded-json-request";
import { readReviewBusiness } from "./workspace";
import { prepareNamedWorkspace, readNamedWorkspace } from "./named-workspace";
import type { Route } from "./worker";
import * as businesses from "../src/app/api/trade-businesses/route";
import * as quotes from "../src/app/api/trade-quotes/route";
import { sampleMessages } from "./sample-messages";
import { captureSampleDocument, sampleQuoteOptions } from "./sample-documents";
import * as prices from "../src/app/api/trade-price-book/route";
import * as invoices from "../src/app/api/trade-quick-invoices/route";
import * as crm from "../src/app/api/trade-crm/route";
import { GET as teamAccess } from "../src/app/api/trade-team/route";
import { GET as appointment } from "../src/app/api/field/appointment-actions/route";
import * as localities from "../src/app/api/address-localities/route";
import * as suggestions from "../src/app/api/trade-address-suggestions/route";
import * as creditex from "../src/app/api/creditex/app-access/route";
import * as customers from "../src/app/api/creditex/customers/route";
import * as audit from "../src/app/api/creditex/job-audit/route";
import * as jobs from "../src/app/api/creditex/job-intents/route";
import * as notifications from "../src/app/api/creditex/notifications/route";
import * as portal from "../src/app/api/portal-team-workspace/route";

const namedRoutes = new Map<string, Route>([
  ["/api/trade-sms",{GET:sampleMessages,POST:sampleMessages}],
  ["/api/trade-businesses",{GET:businesses.GET}],
  ["/api/trade-team",{GET:teamAccess}],
  ["/api/field/appointment-actions",{GET:appointment}],
  ["/api/creditex/app-access",{GET:creditex.GET}],
  ["/api/creditex/customers",{GET:customers.GET}],
  ["/api/creditex/job-audit",{GET:audit.GET}],
  ["/api/creditex/job-intents",{GET:jobs.GET}],
  ["/api/creditex/notifications",notifications],
  ["/api/portal-team-workspace",portal],
  ["/api/trade-quotes",quotes],
  ["/api/trade-price-book",{POST:prices.POST}],
  ["/api/trade-quick-invoices",invoices],
  ["/api/trade-crm",crm],
  ["/api/address-localities",localities],
  ["/api/trade-address-suggestions",suggestions],
]);
const presencePath = "/api/trade-team-presence";
const workTimePath = "/api/trade-work-time";
const activityFormsPath = "/api/trade-activity-forms";
const officePaths = new Set([presencePath,workTimePath,"/api/field/access","/api/field/job-options","/api/field/job-activities",
  activityFormsPath,
  "/api/trade-team/devices","/api/trade-team/sync","/api/trade-job-form-library","/api/trade-job-forms",
  "/api/trade-training","/api/trade-personal-profile","/api/trade-push","/api/trade-messages",
  "/api/trade-fleet/mobile"]);
const allowedActions = new Map<string, string[]>([
  ["/api/trade-quotes",["save_draft"]],
  ["/api/trade-price-book",["create"]],
  ["/api/trade-quick-invoices",["create_draft","correct_draft","create_from_quote"]],
  ["/api/trade-crm",["find_field_customer_by_email","create_scheduled_job"]],
  ["/api/creditex/notifications",["read"]],
  ["/api/portal-team-workspace",["read_messages","send_message","task_status","create_task","edit_task"]],
]);
const deny = () => Response.json({ok:false,error:"This action is unavailable in the sample workspace."},{status:403});

export async function namedReviewRequest(request: Request, reference: string, fieldRoutes: ReadonlyMap<string, Route>) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  if (method !== "GET" && method !== (path === presencePath ? "PATCH" : "POST")) return deny();
  const workTime = path === workTimePath;
  if (workTime && method !== "POST") return deny();
  if (path === activityFormsPath && (method !== "GET" || request.headers.get("x-tlink-business") !== "store-review"
    || url.searchParams.get("workOrderId") !== "office-job" || Array.from(url.searchParams).length !== 1)) return deny();
  if (path === "/api/portal-team-workspace" && url.searchParams.get("workspace") !== "creditex") return deny();
  if (path === "/api/trade-crm" && method === "GET") {
    const resource = url.searchParams.get("resource");
    const review = url.searchParams.get("mode") === "day-review" && Array.from(url.searchParams).length === 1
      && request.headers.get("x-tlink-business") === "store-review";
    if (!review && (url.searchParams.get("mode") !== "index" || (resource !== "jobs" && resource !== "quotes"))) return deny();
    if (resource === "quotes" && request.headers.get("x-tlink-business") !== "store-review") return deny();
  }
  if ((path === "/api/trade-team" || path === "/api/field/appointment-actions")
    && request.headers.get("x-tlink-business") !== "store-review") return deny();
  const communication = path === "/api/trade-messages" || path === "/api/trade-sms" || path === presencePath;
  if ((communication || workTime) && request.headers.get("x-tlink-business") !== "store-review") return deny();
  if (path === "/api/trade-messages" && (method !== "GET" || url.searchParams.has("threadId")
    || !["","unread","customers"].includes(url.searchParams.get("view") || ""))) return deny();
  const handler = (officePaths.has(path) ? fieldRoutes : namedRoutes).get(path)?.[method];
  if (!handler) return deny();
  try {
    const identity = await requireFirebaseIdentity(request);
    if (!identity.emailVerified || !await isReviewUid(identity.uid)) return deny();
    // Only overlap reads. Both checks must pass before provisioning any sample data.
    const [workspace, named] = await Promise.all([
      readReviewBusiness(request, reference),
      readNamedWorkspace(identity),
    ]);
    if (workspace instanceof Response) return workspace;
    if (!named) return deny();
    if (path === "/api/trade-businesses" && method === "GET" && url.searchParams.get("restoreAccess") === "1") {
      await ensureBusinessRestoreGuards(workspace.db);
    } else {
      await ensureCreditexSchemaGuards(workspace.db);
    }
    await workspace.ensureBusiness();
    await prepareNamedWorkspace(named);
    const headers = new Headers(request.headers);
    for (const name of Array.from(headers.keys())) if (name.startsWith("x-tlink-review-")) headers.delete(name);
    // A phone can test both sign-in flows. A real device record belongs to one team member,
    // so give named sign-in a distinct device identity inside this isolated database.
    const mobileFleet = path === "/api/trade-fleet/mobile";
    const openingJobs = method === "GET" && (
      (path === "/api/field/access" && url.searchParams.get("openingJobs") === "1")
      || (path === "/api/trade-businesses" && url.searchParams.get("restoreAccess") === "1")
    );
    if (openingJobs && request.headers.get("x-tlink-business") !== "store-review") return deny();
    if (path === "/api/trade-team/devices" || path === "/api/trade-team/sync" || path === "/api/trade-push" || communication || mobileFleet || workTime || openingJobs) {
      const id = headers.get("x-aea-device-id") || "";
      if (!MOBILE_CLIENT_ID_PATTERN.test(id) || (url.searchParams.has("deviceId") && url.searchParams.get("deviceId") !== id)) return deny();
      const bytes = await crypto.subtle.digest("SHA-256",new TextEncoder().encode("office:"+id));
      const deviceId = "office-" + Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,"0")).join("");
      headers.set("x-aea-device-id",deviceId);
      if (url.searchParams.has("deviceId")) url.searchParams.set("deviceId",deviceId);
      if (workTime) {
        // The shared handler also serves web users. Require this sample's registered
        // native device here, then let the handler verify each job and form link.
        const registered = await workspace.db.prepare(`SELECT 1 FROM trade_mobile_devices d
          JOIN trade_team_members m ON m.owner_uid=d.owner_uid AND m.id=d.member_id
          WHERE d.owner_uid='store-review' AND d.member_id='office-review' AND d.device_id=? AND d.status='active'
            AND m.member_uid=? AND m.status='active' AND m.role='member' AND m.job_scope='own'`)
          .bind(deviceId,identity.uid).first();
        if (!registered) return deny();
        const batch = await readBoundedJsonRequest(request.clone(),48_000);
        if (!batch || typeof batch !== "object" || !("sessions" in batch) || !Array.isArray(batch.sessions)
          || batch.sessions.some((row: unknown) => !row || typeof row !== "object" || !("source" in row) || row.source !== "native")) return deny();
      }
      if (communication || mobileFleet || workTime) return handler(new Request(request,{headers}));
      if (method === "GET") return handler(new Request(url,{headers}));
      const packet: unknown = await readBoundedJsonRequest(request, 1024 * 1024);
      if (!packet || typeof packet !== "object" || !("deviceId" in packet) || packet.deviceId !== id) return deny();
      const payload = path === "/api/trade-team/devices"
        ? {...packet,deviceId,pushToken:"",voipPushToken:"",nativeCallCapable:false} : {...packet,deviceId};
      headers.delete("content-length");
      return handler(new Request(url,{method,headers,body:JSON.stringify(payload)}));
    }
    const actions = allowedActions.get(path);
    if (method === "GET" && path === "/api/trade-quotes" && url.searchParams.has("approval")) {
      if (url.searchParams.get("approval") !== "mine" || request.headers.get("x-tlink-business") !== "store-review") return deny();
      // This sample tenant has no customer deliveries or live quote grants.
      return Response.json({ ok: true, approval: null }, { headers: { "Cache-Control": "no-store" } });
    }
    let sampleQuote = path === "/api/trade-quotes" && url.searchParams.get("workOrderId") === "office-job";
    if (method === "POST" && actions) {
      const body: unknown = await readBoundedJsonRequest(request.clone(), 512 * 1024);
      if (!body || typeof body !== "object" || !("action" in body) || typeof body.action !== "string") return deny();
      if ((path === "/api/trade-quotes" && body.action === "issue_quote") ||
        (path === "/api/trade-quick-invoices" && body.action === "retry_delivery"))
        return captureSampleDocument(new Request(request,{headers}),body);
      if (!actions.includes(body.action)) return deny();
      sampleQuote = path === "/api/trade-quotes" && "workOrderId" in body && body.workOrderId === "office-job";
    }
    const response = await handler(new Request(request, {headers}));
    return sampleQuote && request.headers.get("x-tlink-business") === "store-review"
      ? sampleQuoteOptions(response) : response;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("CREDITEX_SCHEMA_GUARDS_INSTALLING:")) {
      return Response.json({ok:false,code:"CREDITEX_SCHEMA_GUARDS_INSTALLING"},{status:503});
    }
    if (error instanceof FirebaseAuthError || error instanceof BoundedJsonRequestError) return deny();
    throw error;
  }
}
