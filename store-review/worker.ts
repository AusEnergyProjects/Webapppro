import { getD1 } from "../db";
import { revokeCurrentFieldSession } from "../src/lib/trade-field-session-server";
import { clearExpiredFleetShares } from "../src/lib/trade-fleet-server";
import { startReview } from "./workspace";
import { namedReviewRequest } from "./named";
import * as fieldAccess from "../src/app/api/field/access/route";
import * as fieldAppointmentActions from "../src/app/api/field/appointment-actions/route";
import * as fieldJobActivities from "../src/app/api/field/job-activities/route";
import * as fieldJobOptions from "../src/app/api/field/job-options/route";
import * as tradeTeamDevices from "../src/app/api/trade-team/devices/route";
import * as tradeTeamSync from "../src/app/api/trade-team/sync/route";
import { GET as searchSchedule } from "../src/app/api/trade-crm/route";
import * as tradeTeamMedia from "../src/app/api/trade-team/media/route";
import * as tradeTeamWorkPacks from "../src/app/api/trade-team/work-packs/route";
import * as tradeTeamWorkPacksReferenceDocument from "../src/app/api/trade-team/work-packs/reference-document/route";
import * as tradeTeamWorkPacksFinalRecord from "../src/app/api/trade-team/work-packs/final-record/route";
import * as tradeFieldWork from "../src/app/api/trade-field-work/route";
import * as tradeJobForms from "../src/app/api/trade-job-forms/route";
import * as tradeJobFormLibrary from "../src/app/api/trade-job-form-library/route";
import * as tradeFormTemplates from "../src/app/api/trade-form-templates/route";
import * as tradeMessages from "../src/app/api/trade-messages/route";
import * as tradePush from "../src/app/api/trade-push/route";
import * as tradeMessageMedia from "../src/app/api/trade-message-media/route";
import * as tradeTeamPresence from "../src/app/api/trade-team-presence/route";
import * as tradeTeamCalls from "../src/app/api/trade-team-calls/route";
import { sampleCall } from "./sample-calls";
import * as tradePersonalProfile from "../src/app/api/trade-personal-profile/route";
import * as tradeTraining from "../src/app/api/trade-training/route";
import * as tradeWorkTime from "../src/app/api/trade-work-time/route";
import * as tradeFleetMobile from "../src/app/api/trade-fleet/mobile/route";
import * as tradeFleetFix from "../src/app/api/trade-fleet/mobile/fix/route";
import * as tradeRentalInspections from "../src/app/api/trade-rental-inspections/route";
import * as tradeSafetyChecks from "../src/app/api/trade-safety-checks/route";
import * as tradeSwms from "../src/app/api/trade-swms/route";
import * as tradeActivityForms from "../src/app/api/trade-activity-forms/route";
import * as tradeVeuElectricalAssessments from "../src/app/api/trade-veu-electrical-assessments/route";

type Handler = (request: Request) => Promise<Response>;
export type Route = Partial<Record<"GET" | "POST" | "PUT" | "DELETE" | "PATCH", Handler>>;

// The private sample service has no scheduled maintenance worker.
async function reviewShift(request: Request) {
  await clearExpiredFleetShares(getD1(), Date.now());
  return request.method === "GET" ? tradeFleetMobile.GET(request) : tradeFleetMobile.POST(request);
}

// No general app router, admin APIs, live customer communications, billing or account management.
const routes = new Map<string, Route>([
  ["/api/field/access", fieldAccess],
  ["/api/field/appointment-actions", fieldAppointmentActions],
  ["/api/field/job-activities", fieldJobActivities],
  ["/api/field/job-options", fieldJobOptions],
  ["/api/trade-team/devices", tradeTeamDevices],
  ["/api/trade-team/sync", tradeTeamSync],
  ["/api/trade-team/media", tradeTeamMedia],
  ["/api/trade-team/work-packs", tradeTeamWorkPacks],
  ["/api/trade-team/work-packs/reference-document", tradeTeamWorkPacksReferenceDocument],
  ["/api/trade-team/work-packs/final-record", tradeTeamWorkPacksFinalRecord],
  ["/api/trade-field-work", tradeFieldWork],
  ["/api/trade-job-forms", tradeJobForms],
  ["/api/trade-job-form-library", tradeJobFormLibrary],
  ["/api/trade-form-templates", tradeFormTemplates],
  ["/api/trade-messages", tradeMessages],
  ["/api/trade-push", { GET:tradePush.GET }],
  ["/api/trade-message-media", tradeMessageMedia],
  ["/api/trade-team-presence", tradeTeamPresence],
  ["/api/trade-team-calls", {GET:tradeTeamCalls.GET,POST:sampleCall}],
  ["/api/trade-personal-profile", tradePersonalProfile],
  ["/api/trade-training", tradeTraining],
  ["/api/trade-work-time", tradeWorkTime],
  ["/api/trade-fleet/mobile", { GET: reviewShift, POST: reviewShift }],
  ["/api/trade-rental-inspections", tradeRentalInspections],
  ["/api/trade-safety-checks", tradeSafetyChecks],
  ["/api/trade-swms", tradeSwms],
  ["/api/trade-activity-forms", tradeActivityForms],
  ["/api/trade-veu-electrical-assessments", tradeVeuElectricalAssessments],
]);

const deny = () => new Response(null, { status: 403, headers: { "Cache-Control": "no-store" } });

export default {
  async fetch(request: Request, env: { TLINK_REVIEW_KEY?: string }) {
    const key = env.TLINK_REVIEW_KEY;
    const reference = request.headers.get("X-TLink-Review-Reference") || "";
    if (!key || key.length < 43 || request.headers.get("X-TLink-Review-Key") !== key
      || !/^[a-f0-9]{64}$/.test(reference) || request.headers.has("cookie")) return deny();
    const path = new URL(request.url).pathname;
    const { method } = request;
    const authorization = request.headers.get("authorization") || "";
    const fix = path === "/api/trade-fleet/mobile/fix";
    // A shift credential can only submit fixes. It is never a Firebase or field session.
    if (fix) {
      if (method !== "POST" || !/^Bearer review\.[a-f0-9-]{72}$/.test(authorization)) return deny();
    } else if (authorization.startsWith("Bearer review.")) return deny();
    const named = !fix && authorization.startsWith("Bearer ");
    const business = request.headers.get("x-tlink-business");
    if (business !== null && (!named || business !== "store-review")) return deny();
    if (path === "/api/trade-push" && (!request.headers.get("x-aea-device-id")
      || new URL(request.url).searchParams.get("deviceId") !== request.headers.get("x-aea-device-id"))) return deny();
    if (path === "/api/field/session" && method === "POST" && !request.headers.has("authorization")) {
      return startReview(request, reference);
    }
    if (named) {
      return namedReviewRequest(request, reference, routes);
    }
    if (!fix && !/^TLinkField [A-Za-z0-9_-]{43}$/.test(authorization)) return deny();
    const current = await getD1().prepare("SELECT 1 FROM trade_accounts WHERE firebase_uid='store-review' AND verification_review_id=?")
      .bind(reference).first();
    if (!current) return deny();
    const headers = new Headers(request.headers);
    headers.delete("X-TLink-Review-Key");
    headers.delete("X-TLink-Review-Reference");
    const fieldRequest = new Request(request, { headers });
    if (path === "/api/trade-crm") {
      // The field PIN can request only the reduced Schedule search response.
      // Keep full CRM resources, alternate filters and all writes out of this lane.
      const params = new URL(fieldRequest.url).searchParams;
      const record = params.get("fieldRecord")?.trim();
      const byId = Boolean(record && record.length <= 180 && !params.get("search") && !params.has("cursor"));
      if (method !== "GET" || params.get("mode") !== "index" || params.get("resource") !== "jobs"
        || !["field_jobs", "field_completed"].includes(params.get("filter") || "")
        || params.get("pageSize") !== "25" || params.get("total") !== "0"
        || (params.has("fieldRecord") ? !byId : !params.get("search")?.trim())) return deny();
      for (const name of params.keys()) {
        if (!["mode", "resource", "filter", "pageSize", "total", "search", "cursor", "fieldRecord"].includes(name)
          || params.getAll(name).length !== 1) return deny();
      }
      return searchSchedule(fieldRequest);
    }
    if (fix) {
      const response = await tradeFleetFix.POST(fieldRequest);
      if (response.status === 410) await clearExpiredFleetShares(getD1(), Date.now());
      return response;
    }
    if (path === "/api/field/session" && method === "DELETE") {
      await revokeCurrentFieldSession(fieldRequest);
      return Response.json({ ok: true });
    }
    if (method !== "GET" && method !== "POST" && method !== "PATCH" && method !== "PUT" && method !== "DELETE") return deny();
    const handle = routes.get(path)?.[method];
    if (!handle) return deny();
    return handle(fieldRequest);
  },
};
