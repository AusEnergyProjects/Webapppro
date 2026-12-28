import { GOVERNMENT_ACTIVITY_TEMPLATES } from "./australian-government-program-catalogue";
import { ENERGY_SERVICE_IDS, hasServiceCapability } from "./energy-service-catalogue.mjs";
import { rentalAssignmentCredentialSql, rentalAssignmentRequiredGates } from "./trade-rental-credentials";
import { normaliseLocalDateTime } from "./trade-schedule";
import { canAssignWithinScope } from "./trade-team-permission-policy.mjs";
import type { TeamAccess } from "./trade-team-server";
import { certificateRosterEligibilityPredicate, getCertificateActivityEligibility } from "./trade-training-server";

export type AssignmentCheck = {
  id: string;
  status: "ready" | "service" | "date" | "credential" | "rebate";
  guidance?: string;
  missingService?: string;
};
const jobServices = new Set([...ENERGY_SERVICE_IDS, "rental-inspection", "mounting-hardware", "controls"]);

function values(query: URLSearchParams, key: string, limit: number) {
  const items = [...new Set(query.getAll(key))];
  if (items.length > limit || items.some(item => !item.trim() || item.length > 180)) throw new Error("INVALID_WORKER_CHECK");
  return items;
}

/** Preview only. Creation and assignment still enforce their current guards at write time. */
export async function checkAssignmentRequirements(db: D1Database, access: TeamAccess, query: URLSearchParams) {
  if (access.supportWorkOrderId || access.fieldSessionId || (!access.isOwner && !access.canCreateJobs)) throw new Error("DISPATCH_REQUIRED");
  const requested = values(query, "worker", 50);
  const ids = requested.filter(id => id === access.memberId || ((access.isOwner || access.jobScope === "team")
    && canAssignWithinScope(access, "", id)));
  const service = query.get("service");
  const day = query.get("day");
  const modules = values(query, "module", 4);
  const activities = values(query, "activity", 12);
  const serviceState = query.get("state") || "";
  if (!service || !jobServices.has(service) || !requested.length || (day && !/^\d{4}-\d{2}-\d{2}$/.test(day))
      || modules.some(key => !["minimum_standards", "gas_safety_check", "electrical_safety_check", "smoke_alarm_check"].includes(key))
      || (activities.length && !["ACT", "NSW", "NT", "QLD", "SA", "TAS", "VIC", "WA"].includes(serviceState))) throw new Error("INVALID_WORKER_CHECK");
  if (day) normaliseLocalDateTime(day + "T00:00");
  if (!ids.length) return [];
  const services = new Set([service]);
  for (const activity of activities) {
    const template = GOVERNMENT_ACTIVITY_TEMPLATES.find(item => item.templateId === activity);
    if (!template) throw new Error("INVALID_WORKER_CHECK");
    services.add(template.serviceCategory);
  }
  if (query.get("rental") === "1") services.add("rental-inspection");
  if (query.get("gas") === "1") services.add("gas-safety-check");
  if (query.get("electrical") === "1") services.add("electrical-safety-check");
  const gates = rentalAssignmentRequiredGates(modules);
  const trainingInput = { ownerUid: access.ownerUid, actorMemberId: access.memberId, activityTemplateIds: activities, serviceState };
  const training = await certificateRosterEligibilityPredicate(trainingInput);
  const credentials = gates.length && day ? rentalAssignmentCredentialSql("candidate.id", "candidate.owner_uid") : "1=1";
  // One scoped read for the visible roster. No customer, document, hours or absence details leave this check.
  const { results } = await db.prepare(`SELECT candidate.id, candidate.member_uid,
      CASE WHEN json_valid(candidate.capabilities) THEN candidate.capabilities ELSE '[]' END capabilities,
      (${credentials}) has_credentials, (${training.sql}) rebate_ready
    FROM trade_team_members candidate
    WHERE candidate.owner_uid = ? AND candidate.status = 'active' AND candidate.id IN (SELECT value FROM json_each(?))`)
    .bind(...(gates.length && day ? [JSON.stringify(gates), day, day] : []),
      ...training.bindings, access.ownerUid, JSON.stringify(ids))
    .all<{ id: string; member_uid: string; capabilities: string; has_credentials: number; rebate_ready: number }>();
  const checks: AssignmentCheck[] = results.map(row => {
    const capabilities: unknown = JSON.parse(row.capabilities || "[]");
    if (row.member_uid !== access.ownerUid) {
      const missingService = [...services].find(category => !Array.isArray(capabilities) || !hasServiceCapability(capabilities, category));
      if (missingService) return { id: row.id, status: "service", missingService };
    }
    if (gates.length && !day) return { id: row.id, status: "date" };
    if (!row.has_credentials) return { id: row.id, status: "credential" };
    return { id: row.id, status: row.rebate_ready ? "ready" : "rebate" };
  });
  // A detailed diagnosis is only needed for the chosen, authorised worker.
  const selected = checks.find(item => item.id === query.get("selected"));
  if (selected?.status === "rebate" && (access.isOwner || access.canManageTeam || selected.id === access.memberId)) {
    const { reasons } = await getCertificateActivityEligibility(db, { ...trainingInput, assignedMemberId: selected.id });
    const first = reasons[0];
    if (first?.code === "ACTIVITY_TRAINING_REQUIRED") {
      selected.guidance = first.message + " Open Tasks & training, then My training.";
    } else if (first?.code === "MEMBER_SERVICE_REGION_REQUIRED" || first?.code === "EXTERNAL_INSTALLER_REQUIRED") {
      selected.guidance = first.message;
    } else if (first?.code === "CREDITEX_ONBOARDING_REQUIRED") {
      selected.guidance = "The business owner needs to complete Creditex setup before rebate work starts.";
    }
  }
  return checks;
}
