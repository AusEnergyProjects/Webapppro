import { CreditexComplianceError, creditexMutationConflict, creditexWriteGuard } from "@/lib/creditex-onboarding-server";
import { assertTradeJobCanCancel,tradeJobCancellationGuard,cancelledJobAppointmentsStatement,reconcileCancelledJobCalendars } from "@/lib/trade-job-cancellation-server";
import { certificateLeadEligibilitySql } from "@/lib/trade-certificate-leads";
import { getD1 } from "../../../../db";
import { visibleImportedJobEventSummary } from "@/lib/trade-import-labels";
import { assertCertificateJobEligibility, certificateJobEligibilityGuards } from "@/lib/trade-certificate-eligibility";
import { mfaErrorResponse, adminJson, cleanAdminText, parseJsonList, sameOrigin } from "@/lib/admin-server";
import { accountEntitlements } from "@/lib/direct-trade-entitlements-server";
import { requireVerifiedTradeAccess, TradeAccessError } from "@/lib/trade-access-server";
import { nextTlinkJobNumber, nextTradeWorkNumber } from "@/lib/trade-job-number-server";
import type { PartnerType } from "@/lib/direct-trade-entitlements";
import {
  guardedOnlineChildMutationBatch,
  guardedOnlineJobMutationBatch,
  jobSyncChangeStatements,
  nextJobRevision,
  type SyncOperation,
} from "@/lib/trade-team-sync-server";
import { queueAppointmentNotifications } from "@/lib/appointment-notification-server";
import {
  isTradeComplianceIntentScheduleConflict,
  plannedComplianceIntentReplanStatements,
} from "@/lib/trade-compliance-intent-replan-server";
import { ENERGY_SERVICE_IDS } from "@/lib/energy-service-catalogue.mjs";
import {
  assignedJob,
  canManageJobs,
  requireInstallerTeamAccess, canCreateJobs, canManageLeads,
  type TeamAccess,
} from "@/lib/trade-team-server";
import {
  assertTradeJobReadyForScheduling,
  isTradeJobScheduleEligibilityConflict,
  tradeJobScheduleEligibilityGuardStatement,
} from "@/lib/trade-schedule-server";

import { guardedTradeLeadMutationBatch, tradeLeadAccessChanged } from "@/lib/trade-lead-access-server";

export const runtime = "edge";

const MEMBER_ACTIVE_LIMIT = 500;
const MEMBER_TASK_LIMIT = 50;
const STAGES = new Set([
  "backlog",
  "ready",
  "scheduled",
  "in_progress",
  "blocked",
  "completed",
  "cancelled",
]);
const PRIORITIES = new Set(["low", "standard", "high", "urgent"]);
const SOURCE_TYPES = new Set(["internal", "opportunity", "product_enquiry"]);
const SERVICE_CATEGORIES = new Set([
  ...ENERGY_SERVICE_IDS,
  "product-fulfilment",
]);
const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const PHONE_PATTERN = /(?:\+?\d[\s().-]*){8,}/;

type TradeIdentity = {
  uid: string;
  partnerType: PartnerType;
  businessName: string;
  fullAccess: boolean;
  teamAccess: boolean;
};

function privateDataDetected(value: string) {
  return EMAIL_PATTERN.test(value) || PHONE_PATTERN.test(value);
}

function dateValue(value: unknown) {
  const clean = cleanAdminText(value, 10);
  if (!clean) return "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean) || Number.isNaN(Date.parse(`${clean}T00:00:00Z`))) {
    throw new Error("INVALID_DATE");
  }
  return clean;
}

function eventStatement(
  db: D1Database,
  firebaseUid: string,
  workOrderId: string,
  eventType: string,
  summary: string,
  createdAt: string,
  actorUid = firebaseUid,
) {
  return db.prepare(`INSERT INTO trade_work_order_events
    (id, work_order_id, firebase_uid, actor_uid, event_type, summary, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .bind(crypto.randomUUID(), workOrderId, firebaseUid, actorUid, eventType, summary, createdAt);
}

function offlineSyncStatements(
  db: D1Database,
  identity: TradeIdentity,
  workOrderId: string,
  revision: number,
  changedAt: string,
  audienceMemberId = "",
  previousAudienceMemberId = "",
  operation: SyncOperation = "upsert",
) {
  return identity.partnerType === "installer" ? jobSyncChangeStatements(db, { ownerUid: identity.uid, workOrderId,
    revision, changedAt, audienceMemberId, previousAudienceMemberId, operation }) : [];
}

async function tradeIdentity(request: Request): Promise<TradeIdentity> {
  const access = await requireVerifiedTradeAccess(request, { partnerTypes: ["installer", "supplier"] });
  const partnerType = access.partnerType;
  const entitlements = await accountEntitlements(access.identity.uid, partnerType);
  if (!entitlements.features.business_operations) throw new Error("FULL_ACCESS_REQUIRED");
  return {
    uid: access.identity.uid,
    partnerType,
    businessName: access.businessName || "Trade business",
    fullAccess: entitlements.features.business_operations,
    teamAccess: entitlements.features.team_access,
  };
}

async function mutationIdentity(request: Request, action: string, body?: Record<string, unknown>): Promise<{
  identity: TradeIdentity;
  teamAccess: TeamAccess | null;
}> {
  if (action === "create_work_order" && body?.sourceType === "opportunity") {
    const teamAccess = await requireInstallerTeamAccess(request);
    if (!canManageLeads(teamAccess) || !canCreateJobs(teamAccess) || (!teamAccess.isOwner && teamAccess.jobScope !== "team")) {
      throw new Error("JOB_MANAGEMENT_REQUIRED");
    }
    return { identity: { uid: teamAccess.ownerUid, partnerType: "installer", businessName: teamAccess.businessName,
      fullAccess: true, teamAccess: true }, teamAccess };
  }
  try {
    return { identity: await tradeIdentity(request), teamAccess: null };
  } catch (ownerError) {
    if (action !== "add_task" && action !== "update_task") throw ownerError;
    const teamAccess = await requireInstallerTeamAccess(request);
    if (!canManageJobs(teamAccess)) {
      throw new Error("JOB_MANAGEMENT_REQUIRED");
    }
    return {
      identity: {
        uid: teamAccess.ownerUid,
        partnerType: "installer",
        businessName: teamAccess.businessName,
        fullAccess: true,
        teamAccess: true,
      },
      teamAccess,
    };
  }
}

function errorResponse(error: unknown) {
  if (tradeLeadAccessChanged(error)) return adminJson({ ok: false, error: "Your team access changed. Refresh before creating the job." }, 403);
  const mfa = mfaErrorResponse(error);
  if (mfa) return mfa;
  const conflict = creditexMutationConflict(error);
  if (conflict) return adminJson({ ok: false, code: conflict.code, error: conflict.message }, conflict.status);
  if (error instanceof CreditexComplianceError) return adminJson({ ok: false, code: error.code, error: error.message, trainingModules: error.trainingModules }, error.status);
  const code = error instanceof TradeAccessError ? error.code : error instanceof Error ? error.message : "";
  if (code === "JOB_SCHEDULE_ACCEPTANCE_REQUIRED" || isTradeJobScheduleEligibilityConflict(error)) {
    return adminJson({ ok: false, error: "Wait for the customer to accept the current Australian Energy Assessments quote before scheduling this job." }, 409);
  }
  if (isTradeComplianceIntentScheduleConflict(error)) {
    return adminJson({ ok: false, code: "REVISION_CONFLICT", error: "This work record or its compliance plan changed elsewhere. Refresh it before saving." }, 409);
  }
  if (code.includes("Compliance-linked job activity date cannot change without case supersession")) {
    return adminJson({ ok: false, error: "This job is linked to a compliance case, so its planned installation date is locked. Governed case supersession is not available yet." }, 409);
  }
  if (code === "AUTH_REQUIRED") return adminJson({ ok: false, error: "Sign in to continue." }, 401);
  if (code === "PROFILE_REQUIRED") return adminJson({ ok: false, error: "Complete the trade profile first." }, 404);
  if (code === "ACCOUNT_INACTIVE") return adminJson({ ok: false, error: "This trade account is not active." }, 403);
  if (code === "TRADE_ROLE_REQUIRED") return adminJson({ ok: false, error: "Business Hub is available to installer and wholesaler accounts." }, 403);
  if (code === "FULL_ACCESS_REQUIRED" || code === "ABN_REVIEW_REQUIRED" || code === "EMAIL_VERIFICATION_REQUIRED") return adminJson({ ok: false, error: "Complete trade verification before converting platform work." }, 403);
  if (code === "TEAM_ACCESS_REQUIRED") return adminJson({ ok: false, error: "Complete trade verification before assigning a crew." }, 403);
  if (code === "TEAM_ACCESS_RECORD_REQUIRED" || code === "JOB_MANAGEMENT_REQUIRED") return adminJson({ ok: false, error: "You do not have permission to manage this checklist." }, 403);
  if (code === "JOB_NOT_ASSIGNED") return adminJson({ ok: false, error: "This job is not assigned to you." }, 403);
  if (code === "MEMBER_LIMIT_REACHED") return adminJson({ ok: false, error: "This workspace has reached its active work-record fair-use limit." }, 409);
  if (code === "JOB_NUMBER_UNAVAILABLE") return adminJson({ ok: false, error: "The next work number could not be reserved. Please try again." }, 503);
  if (code === "TASK_LIMIT_REACHED") return adminJson({ ok: false, error: "This work record has reached its checklist limit." }, 409);
  if (code === "WORK_NOT_FOUND") return adminJson({ ok: false, error: "Work record not found." }, 404);
  if (code === "TERMINAL_JOB_LOCKED") return adminJson({ ok: false, error: "Imported jobs must first be started in TLink. Completed and cancelled jobs are locked." }, 409);
  if(code.includes("JOB_CANCEL_COMPLETED"))return adminJson({ok:false,error:"A job that has been completed cannot be cancelled. Its completed records must be retained."},409);
  if (code === "RENTAL_SCHEDULE_WORKFLOW_REQUIRED") return adminJson({ ok: false, error: "Use TLink Schedule to change a rental assessment appointment or assessor." }, 409);
  if (code === "ONLINE_MUTATION_CONFLICT") return adminJson({ ok: false, code: "REVISION_CONFLICT", error: "This work record changed elsewhere. Refresh it before saving." }, 409);
  if (code === "SOURCE_NOT_FOUND") return adminJson({ ok: false, error: "That platform work item is no longer available to convert." }, 404);
  if (code === "SOURCE_ALREADY_USED") return adminJson({ ok: false, error: "That platform work item already has a Business Hub record." }, 409);
  if (code === "PRIVATE_DATA") return adminJson({ ok: false, error: "Keep names, email addresses and phone numbers out of Business Hub labels and checklists." }, 400);
  if (code === "INVALID_DATE") return adminJson({ ok: false, error: "Choose a valid schedule or due date." }, 400);
  if (code === "ASSET_RECORD_RETAINED") return adminJson({ ok: false, error: "Work records with an installed asset or handover history stay available in the completed view." }, 409);
  return adminJson({ ok: false, error: "The Business Hub request could not be completed." }, 500);
}

async function sourceOptions(identity: TradeIdentity) {
  const db = getD1();
  if (identity.partnerType === "installer") {
    const rows = await db.prepare(`SELECT m.id, o.title, o.state, m.matched_categories
      FROM trade_opportunity_matches m
      JOIN trade_opportunities o ON o.id = m.opportunity_id
      WHERE m.firebase_uid = ? AND m.status IN ('interested', 'connected')
        AND ${certificateLeadEligibilitySql("m.firebase_uid", "m.matched_categories", "o.state")}
        AND (o.source_reference NOT LIKE 'customer-project:%' OR EXISTS (
          SELECT 1 FROM customer_project_quotes q
          JOIN customer_project_contact_releases r ON r.opportunity_match_id = q.opportunity_match_id
            AND r.installer_uid = q.installer_uid AND r.status = 'active'
          WHERE q.opportunity_match_id = m.id AND q.installer_uid = m.firebase_uid
            AND q.status = 'submitted' AND q.customer_decision = 'accepted' AND m.status = 'connected'
        ))
        AND NOT EXISTS (
          SELECT 1 FROM trade_work_orders w
          WHERE w.firebase_uid = m.firebase_uid AND w.source_type = 'opportunity'
            AND w.source_reference = m.id
        )
      ORDER BY m.updated_at DESC LIMIT 50`).bind(identity.uid).all<Record<string, unknown>>();
    return rows.results.map((row: Record<string, unknown>) => {
      const categories = parseJsonList(row.matched_categories)
        .filter((item) => SERVICE_CATEGORIES.has(item));
      return {
        id: row.id,
        sourceType: "opportunity",
        label: row.title,
        serviceCategory: categories[0] || "other",
        serviceCategories: categories.length ? categories : ["other"],
        siteArea: row.state,
      };
    });
  }
  const rows = await db.prepare(`SELECT e.id, l.name
    FROM supplier_product_enquiries e
    JOIN installer_product_lists l ON l.id = e.list_id
    WHERE e.supplier_uid = ? AND e.status IN ('new', 'viewed', 'responded')
      AND NOT EXISTS (
        SELECT 1 FROM trade_work_orders w
        WHERE w.firebase_uid = e.supplier_uid AND w.source_type = 'product_enquiry'
          AND w.source_reference = e.id
      )
    ORDER BY e.updated_at DESC LIMIT 50`).bind(identity.uid).all<Record<string, unknown>>();
  return rows.results.map((row: Record<string, unknown>) => ({
    id: row.id,
    sourceType: "product_enquiry",
    label: `Product request: ${String(row.name || "installer equipment list")}`,
    serviceCategory: "product-fulfilment",
    serviceCategories: ["product-fulfilment"],
    siteArea: "",
  }));
}

async function workOrderPayload(identity: TradeIdentity) {
  const db = getD1();
  const orderRows = await db.prepare(`SELECT id, partner_type, work_type, source_type, source_reference,
    work_number, title, service_category, service_categories, site_area, stage, priority, scheduled_start, scheduled_end,
    assignee_label, revision, record_status, created_at, updated_at
    FROM trade_work_orders WHERE firebase_uid = ? AND record_status = 'active'
    ORDER BY CASE stage
      WHEN 'in_progress' THEN 0 WHEN 'scheduled' THEN 1 WHEN 'ready' THEN 2
      WHEN 'blocked' THEN 3 WHEN 'backlog' THEN 4 WHEN 'completed' THEN 5 ELSE 6 END,
      scheduled_start = '', scheduled_start, updated_at DESC LIMIT 500`)
    .bind(identity.uid).all<Record<string, unknown>>();
  const ids = orderRows.results.map((row: Record<string, unknown>) => String(row.id));
  let tasks: Record<string, unknown>[] = [];
  let events: Record<string, unknown>[] = [];
  let handoverPacks: Record<string, unknown>[] = [];
  if (ids.length) {
    const [taskRows, eventRows, handoverRows] = await Promise.all([
      db.prepare(`SELECT id, work_order_id, title, due_at, status, completed_at, revision, sort_order, created_at, updated_at
        FROM trade_work_order_tasks t
        WHERE t.firebase_uid = ? AND EXISTS (
          SELECT 1 FROM trade_work_orders w
          WHERE w.id = t.work_order_id AND w.firebase_uid = ? AND w.record_status = 'active'
        )
        ORDER BY status = 'done', sort_order, due_at = '', due_at, created_at`)
        .bind(identity.uid, identity.uid).all<Record<string, unknown>>(),
      db.prepare(`SELECT id, work_order_id, event_type, summary, created_at
        FROM trade_work_order_events e
        WHERE e.firebase_uid = ? AND EXISTS (
          SELECT 1 FROM trade_work_orders w
          WHERE w.id = e.work_order_id AND w.firebase_uid = ? AND w.record_status = 'active'
        )
        ORDER BY created_at DESC LIMIT 100`)
        .bind(identity.uid, identity.uid).all<Record<string, unknown>>(),
      db.prepare(`SELECT work_order_id, status FROM trade_handover_packs p
        WHERE p.firebase_uid = ? AND EXISTS (
          SELECT 1 FROM trade_work_orders w
          WHERE w.id = p.work_order_id AND w.firebase_uid = ? AND w.record_status = 'active'
        )`).bind(identity.uid, identity.uid).all<Record<string, unknown>>(),
    ]);
    tasks = taskRows.results;
    events = eventRows.results.map((event) => ({ ...event, summary: visibleImportedJobEventSummary(event, event.work_order_id) }));
    handoverPacks = handoverRows.results;
  }
  const activeCount = orderRows.results.filter((row: Record<string, unknown>) => !["imported", "completed", "cancelled"].includes(String(row.stage))).length;
  return {
    workOrders: orderRows.results.map((row: Record<string, unknown>) => {
      const workTasks = tasks.filter((task) => task.work_order_id === row.id);
      const lastEvent = events.find((event) => event.work_order_id === row.id);
      const handover = handoverPacks.find((item) => item.work_order_id === row.id);
      return {
        id: row.id,
        partnerType: row.partner_type,
        workType: row.work_type,
        sourceType: row.source_type,
        sourceReference: row.source_reference,
        workNumber: row.work_number,
        title: row.title,
        serviceCategory: row.service_category,
        serviceCategories: (() => {
          const categories = parseJsonList(row.service_categories)
            .filter((item) => SERVICE_CATEGORIES.has(item));
          return categories.length ? categories : [String(row.service_category || "other")];
        })(),
        siteArea: row.site_area,
        stage: row.stage,
        priority: row.priority,
        scheduledStart: row.scheduled_start,
        scheduledEnd: row.scheduled_end,
        assigneeLabel: row.assignee_label,
        revision: Number(row.revision || 1),
        handoverStatus: handover?.status || "",
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        tasks: workTasks.map((task) => ({
          id: task.id,
          title: task.title,
          dueAt: task.due_at,
          status: task.status,
          completedAt: task.completed_at,
          revision: Number(task.revision || 1),
          sortOrder: Number(task.sort_order),
          createdAt: task.created_at,
          updatedAt: task.updated_at,
        })),
        lastEvent: lastEvent ? {
          eventType: lastEvent.event_type,
          summary: lastEvent.summary,
          createdAt: lastEvent.created_at,
        } : null,
      };
    }),
    recentActivity: events.slice(0, 8).map((event) => ({
      id: event.id,
      workOrderId: event.work_order_id,
      eventType: event.event_type,
      summary: event.summary,
      createdAt: event.created_at,
    })),
    sourceOptions: await sourceOptions(identity),
    access: {
      fullAccess: identity.fullAccess,
      teamAccess: identity.teamAccess,
      activeCount,
      activeLimit: MEMBER_ACTIVE_LIMIT,
      taskLimit: MEMBER_TASK_LIMIT,
    },
  };
}

export async function GET(request: Request) {
  if (!sameOrigin(request)) return adminJson({ ok: false, error: "Request origin was not accepted." }, 403);
  try {
    const identity = await tradeIdentity(request);
    return adminJson({ ok: true, ...(await workOrderPayload(identity)) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return adminJson({ ok: false, error: "Request origin was not accepted." }, 403);
  try {
    let body: Record<string, unknown>;
    try { body = await request.json() as Record<string, unknown>; }
    catch { return adminJson({ ok: false, error: "Invalid Business Hub request." }, 400); }
    const action = cleanAdminText(body.action, 40) || "create_work_order";
    const { identity, teamAccess } = await mutationIdentity(request, action, body);
    const db = getD1();
    const now = new Date().toISOString();

    if (action === "add_task") {
      const workOrderId = cleanAdminText(body.workOrderId, 180);
      const title = cleanAdminText(body.title, 180);
      const dueAt = dateValue(body.dueAt);
      if (!workOrderId || !title) return adminJson({ ok: false, error: "Add a checklist item." }, 400);
      if (teamAccess) await assignedJob(teamAccess, workOrderId);
      if (privateDataDetected(title)) throw new Error("PRIVATE_DATA");
      const order = await db.prepare(`SELECT id, stage, revision, assignee_member_id
        FROM trade_work_orders WHERE id = ? AND firebase_uid = ? AND record_status = 'active'`)
        .bind(workOrderId, identity.uid).first<Record<string, unknown>>();
      if (!order) throw new Error("WORK_NOT_FOUND");
      if (["imported", "completed", "cancelled"].includes(String(order.stage))) throw new Error("TERMINAL_JOB_LOCKED");
      const count = await db.prepare("SELECT COUNT(*) count FROM trade_work_order_tasks WHERE work_order_id = ? AND firebase_uid = ?")
        .bind(workOrderId, identity.uid).first<Record<string, unknown>>();
      if (Number(count?.count || 0) >= MEMBER_TASK_LIMIT) throw new Error("TASK_LIMIT_REACHED");
      const taskId = crypto.randomUUID();
      const revision = nextJobRevision(order.revision);
      const jobStage = String(order.stage);
      await guardedOnlineChildMutationBatch(db, [
        db.prepare(`INSERT INTO trade_work_order_tasks
          (id, work_order_id, firebase_uid, title, due_at, status, completed_at, sort_order, created_at, updated_at)
          SELECT ?, ?, ?, ?, ?, 'pending', '', ?, ?, ?
          WHERE EXISTS (
            SELECT 1 FROM trade_work_orders work_order
            WHERE work_order.id = ? AND work_order.firebase_uid = ?
              AND work_order.record_status = 'active'
              AND work_order.stage = ?
              AND work_order.stage NOT IN ('imported', 'completed', 'cancelled')
              AND work_order.revision = ?
          )`)
          .bind(taskId, workOrderId, identity.uid, title, dueAt, Number(count?.count || 0), now, now,
            workOrderId, identity.uid, jobStage, Number(order.revision)),
        db.prepare(`UPDATE trade_work_orders SET revision = ?, updated_at = ?
          WHERE id = ? AND firebase_uid = ? AND record_status = 'active'
            AND stage = ? AND stage NOT IN ('imported', 'completed', 'cancelled') AND revision = ?
            AND EXISTS (
              SELECT 1 FROM trade_work_order_tasks child
              WHERE child.id = ? AND child.work_order_id = trade_work_orders.id
                AND child.firebase_uid = trade_work_orders.firebase_uid
                AND child.revision = 1 AND child.updated_at = ?
            )`)
          .bind(revision, now, workOrderId, identity.uid, jobStage, Number(order.revision), taskId, now),
        eventStatement(db, identity.uid, workOrderId, "task_added", `Checklist item added: ${title}`, now),
        ...offlineSyncStatements(db, identity, workOrderId, revision, now, String(order.assignee_member_id || "")),
      ], {
        childKind: "task",
        childId: taskId,
        childRevision: 1,
        jobRevision: revision,
        jobStage,
        ownerUid: identity.uid,
        updatedAt: now,
        workOrderId,
      });
      return adminJson(teamAccess ? { ok: true } : { ok: true, ...(await workOrderPayload(identity)) });
    }

    if (action !== "create_work_order") return adminJson({ ok: false, error: "Unsupported Business Hub action." }, 400);
    const current = await db.prepare(`SELECT COUNT(*) count FROM trade_work_orders
      WHERE firebase_uid = ? AND record_status = 'active' AND stage NOT IN ('imported', 'completed', 'cancelled')`)
      .bind(identity.uid).first<Record<string, unknown>>();
    const activeCount = Number(current?.count || 0);
    if (activeCount >= MEMBER_ACTIVE_LIMIT) throw new Error("MEMBER_LIMIT_REACHED");

    const requestedSourceType = cleanAdminText(body.sourceType, 40) || "internal";
    const sourceType = SOURCE_TYPES.has(requestedSourceType) ? requestedSourceType : "internal";
    const sourceReference = cleanAdminText(body.sourceReference, 180);
    let title = cleanAdminText(body.title, 160);
    let serviceCategory = cleanAdminText(body.serviceCategory, 60);
    let serviceCategories = SERVICE_CATEGORIES.has(serviceCategory) ? [serviceCategory] : ["other"];
    let siteArea = cleanAdminText(body.siteArea, 80);
    let selectedArrival: { proposalId: string; startsAt: string; endsAt: string; revision: number } | null = null;
    if (!SERVICE_CATEGORIES.has(serviceCategory)) serviceCategory = "other";
    if (privateDataDetected(`${title} ${siteArea}`)) throw new Error("PRIVATE_DATA");

    if (sourceType === "opportunity") {
      if (identity.partnerType !== "installer" || !sourceReference) throw new Error("SOURCE_NOT_FOUND");
      const source = await db.prepare(`SELECT o.title, o.state, m.matched_categories,
        ap.id arrival_proposal_id, ap.selected_window arrival_selected_window, ap.revision arrival_revision
        FROM trade_opportunity_matches m JOIN trade_opportunities o ON o.id = m.opportunity_id
        LEFT JOIN customer_project_arrival_proposals ap ON ap.opportunity_match_id = m.id
          AND ap.installer_uid = m.firebase_uid AND ap.status = 'selected'
        WHERE m.id = ? AND m.firebase_uid = ? AND m.status IN ('interested', 'connected')
          AND ${certificateLeadEligibilitySql("m.firebase_uid", "m.matched_categories", "o.state")}
          AND (o.source_reference NOT LIKE 'customer-project:%' OR EXISTS (
            SELECT 1 FROM customer_project_quotes q
            JOIN customer_project_contact_releases r ON r.opportunity_match_id = q.opportunity_match_id
              AND r.installer_uid = q.installer_uid AND r.status = 'active'
            WHERE q.opportunity_match_id = m.id AND q.installer_uid = m.firebase_uid
              AND q.status = 'submitted' AND q.customer_decision = 'accepted' AND m.status = 'connected'
          ))`)
        .bind(sourceReference, identity.uid).first<Record<string, unknown>>();
      if (!source) throw new Error("SOURCE_NOT_FOUND");
      const categories = parseJsonList(source.matched_categories)
        .filter((item) => SERVICE_CATEGORIES.has(item));
      title = cleanAdminText(source.title, 160);
      serviceCategories = categories.length ? categories : ["other"];
      serviceCategory = serviceCategories.includes(serviceCategory)
        ? serviceCategory
        : serviceCategories[0];
      siteArea = cleanAdminText(source.state, 80);
      if (source.arrival_proposal_id) {
        try {
          const selected = JSON.parse(String(source.arrival_selected_window || "{}")) as { startsAt?: unknown; endsAt?: unknown };
          const startsAt = cleanAdminText(selected.startsAt, 24);
          const endsAt = cleanAdminText(selected.endsAt, 24);
          if (startsAt && endsAt && endsAt > startsAt) selectedArrival = {
            proposalId: String(source.arrival_proposal_id), startsAt, endsAt, revision: Number(source.arrival_revision || 1),
          };
        } catch { selectedArrival = null; }
      }
    } else if (sourceType === "product_enquiry") {
      if (identity.partnerType !== "supplier" || !sourceReference) throw new Error("SOURCE_NOT_FOUND");
      const source = await db.prepare(`SELECT l.name FROM supplier_product_enquiries e
        JOIN installer_product_lists l ON l.id = e.list_id
        WHERE e.id = ? AND e.supplier_uid = ? AND e.status IN ('new', 'viewed', 'responded')`)
        .bind(sourceReference, identity.uid).first<Record<string, unknown>>();
      if (!source) throw new Error("SOURCE_NOT_FOUND");
      title = `Product request: ${cleanAdminText(source.name, 130) || "equipment list"}`;
      serviceCategory = "product-fulfilment";
      serviceCategories = ["product-fulfilment"];
      siteArea = "";
    }
    if (privateDataDetected(`${title} ${siteArea}`)) throw new Error("PRIVATE_DATA");
    if (!title) return adminJson({ ok: false, error: "Add a short work title without customer details." }, 400);
    if (sourceType !== "internal") {
      const used = await db.prepare(`SELECT id FROM trade_work_orders
        WHERE firebase_uid = ? AND source_type = ? AND source_reference = ? LIMIT 1`)
        .bind(identity.uid, sourceType, sourceReference).first<Record<string, unknown>>();
      if (used) throw new Error("SOURCE_ALREADY_USED");
    }
    const priority = PRIORITIES.has(cleanAdminText(body.priority, 20)) ? cleanAdminText(body.priority, 20) : "standard";
    const scheduledStart = dateValue(body.scheduledStart);
    const scheduledEnd = dateValue(body.scheduledEnd);
    if (scheduledStart && scheduledEnd && scheduledEnd < scheduledStart) {
      return adminJson({ ok: false, error: "The planned finish cannot be before the planned start." }, 400);
    }
    const requestedAssignee = cleanAdminText(body.assigneeLabel, 80);
    if (requestedAssignee && !identity.teamAccess) throw new Error("TEAM_ACCESS_REQUIRED");
    if (privateDataDetected(requestedAssignee)) throw new Error("PRIVATE_DATA");
    const workOrderId = crypto.randomUUID();
    const prefix = identity.partnerType === "supplier" ? "FUL" : "JOB";
    const workNumber = prefix === "JOB"
      ? await nextTlinkJobNumber(db, now)
      : await nextTradeWorkNumber(db, identity.uid, prefix, now);
    const workType = identity.partnerType === "supplier" ? "fulfilment" : "job";
    const appointmentId = selectedArrival ? crypto.randomUUID() : "";
    const createStatements = [
      ...(sourceType === "opportunity" ? [creditexWriteGuard(db, identity.uid,
        `EXISTS (SELECT 1 FROM trade_opportunity_matches m JOIN trade_opportunities o ON o.id=m.opportunity_id
          WHERE m.id=? AND m.firebase_uid=? AND ${certificateLeadEligibilitySql("m.firebase_uid", "m.matched_categories", "o.state")})`,
        [sourceReference, identity.uid])] : []),
      db.prepare(`INSERT INTO trade_work_orders
        (id, firebase_uid, partner_type, work_type, source_type, source_reference, work_number, title,
         service_category, service_categories, site_area, stage, priority, scheduled_start, scheduled_end, assignee_label,
         record_status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'backlog', ?, ?, ?, ?, 'active', ?, ?)`)
        .bind(workOrderId, identity.uid, identity.partnerType, workType, sourceType, sourceReference,
          workNumber, title, serviceCategory, JSON.stringify(serviceCategories), siteArea, priority, scheduledStart, scheduledEnd,
          requestedAssignee, now, now),
      eventStatement(db, identity.uid, workOrderId, "work_created", `${workNumber} created in Business Hub.`, now, teamAccess?.actorUid || identity.uid),
      ...offlineSyncStatements(db, identity, workOrderId, 1, now),
    ];
    if (selectedArrival) createStatements.push(
      db.prepare(`INSERT INTO trade_crm_appointments
        (id, work_order_id, firebase_uid, appointment_type, title, starts_at, ends_at, assignee_member_id,
         assignee_label, status, notes, revision, created_at, updated_at)
        VALUES (?, ?, ?, 'site_visit', ?, ?, ?, '', '', 'scheduled', ?, 1, ?, ?)`)
        .bind(appointmentId, workOrderId, identity.uid, title, selectedArrival.startsAt, selectedArrival.endsAt,
          "Customer-selected arrival window. Dispatch must assign staff before attendance.", now, now),
      db.prepare(`INSERT INTO trade_crm_appointment_revisions
        (id, appointment_id, work_order_id, firebase_uid, revision, starts_at, ends_at, assignee_member_id,
         assignee_label, change_source, source_reference, changed_by_uid, created_at)
        VALUES (?, ?, ?, ?, 1, ?, ?, '', '', 'customer_arrival', ?, ?, ?)`)
        .bind(crypto.randomUUID(), appointmentId, workOrderId, identity.uid, selectedArrival.startsAt,
          selectedArrival.endsAt, selectedArrival.proposalId, teamAccess?.actorUid || identity.uid, now),
      db.prepare(`UPDATE trade_work_orders SET stage = 'scheduled', scheduled_start = ?, scheduled_end = ?, updated_at = ?
        WHERE id = ? AND firebase_uid = ?`).bind(selectedArrival.startsAt.slice(0, 10), selectedArrival.endsAt.slice(0, 10), now, workOrderId, identity.uid),
      db.prepare(`UPDATE customer_project_arrival_proposals SET crm_work_order_id = ?, crm_appointment_id = ?, updated_at = ?
        WHERE id = ? AND installer_uid = ? AND status = 'selected' AND revision = ? AND crm_appointment_id = ''`)
        .bind(workOrderId, appointmentId, now, selectedArrival.proposalId, identity.uid, selectedArrival.revision),
      eventStatement(db, identity.uid, workOrderId, "customer_arrival_materialised", "Customer-selected arrival window created as an unassigned CRM appointment for dispatch review.", now, teamAccess?.actorUid || identity.uid),
    );
    if (teamAccess) await guardedTradeLeadMutationBatch(db, teamAccess, "conversion", createStatements);
    else await db.batch(createStatements);
    if (appointmentId) await queueAppointmentNotifications({ appointmentId, ownerUid: identity.uid,
      eventType: "appointment_created", appointmentRevision: 1, origin: new URL(request.url).origin, occurredAt: now });
    return adminJson({ ok: true, createdWorkOrderId: workOrderId, workNumber, createdAppointmentId: appointmentId, ...(teamAccess && !teamAccess.isOwner ? {} : await workOrderPayload(identity)) }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request) {
  if (!sameOrigin(request)) return adminJson({ ok: false, error: "Request origin was not accepted." }, 403);
  try {
    let body: Record<string, unknown>;
    try { body = await request.json() as Record<string, unknown>; }
    catch { return adminJson({ ok: false, error: "Invalid Business Hub update." }, 400); }
    const action = cleanAdminText(body.action, 40);
    const { identity, teamAccess } = await mutationIdentity(request, action, body);
    const db = getD1();
    const now = new Date().toISOString();

    if (action === "update_task") {
      const taskId = cleanAdminText(body.taskId, 180);
      const status = cleanAdminText(body.status, 20);
      if (!taskId || !["pending", "done"].includes(status)) return adminJson({ ok: false, error: "Choose a valid checklist status." }, 400);
      const task = await db.prepare(`SELECT t.work_order_id, t.title, t.revision, w.stage job_stage,
          w.revision job_revision, w.assignee_member_id
        FROM trade_work_order_tasks t
        JOIN trade_work_orders w ON w.id = t.work_order_id
        WHERE t.id = ? AND t.firebase_uid = ? AND w.firebase_uid = ? AND w.record_status = 'active'`)
        .bind(taskId, identity.uid, identity.uid).first<Record<string, unknown>>();
      if (!task) throw new Error("WORK_NOT_FOUND");
      if (teamAccess) await assignedJob(teamAccess, String(task.work_order_id));
      if (["imported", "completed", "cancelled"].includes(String(task.job_stage))) throw new Error("TERMINAL_JOB_LOCKED");
      const taskRevision = nextJobRevision(task.revision); const jobRevision = nextJobRevision(task.job_revision);
      const jobStage = String(task.job_stage);
      await guardedOnlineChildMutationBatch(db, [
        db.prepare(`UPDATE trade_work_order_tasks SET status = ?, completed_at = ?, revision = ?, updated_at = ?
          WHERE id = ? AND firebase_uid = ? AND revision = ?
            AND EXISTS (
              SELECT 1 FROM trade_work_orders work_order
              WHERE work_order.id = trade_work_order_tasks.work_order_id
                AND work_order.firebase_uid = trade_work_order_tasks.firebase_uid
                AND work_order.record_status = 'active'
                AND work_order.stage = ?
                AND work_order.stage NOT IN ('imported', 'completed', 'cancelled')
                AND work_order.revision = ?
            )`)
          .bind(status, status === "done" ? now : "", taskRevision, now, taskId, identity.uid,
            Number(task.revision), jobStage, Number(task.job_revision)),
        db.prepare(`UPDATE trade_work_orders SET revision = ?, updated_at = ?
          WHERE id = ? AND firebase_uid = ? AND record_status = 'active'
            AND stage = ? AND stage NOT IN ('imported', 'completed', 'cancelled') AND revision = ?
            AND EXISTS (
              SELECT 1 FROM trade_work_order_tasks child
              WHERE child.id = ? AND child.work_order_id = trade_work_orders.id
                AND child.firebase_uid = trade_work_orders.firebase_uid
                AND child.revision = ? AND child.updated_at = ?
            )`)
          .bind(jobRevision, now, task.work_order_id, identity.uid, jobStage,
            Number(task.job_revision), taskId, taskRevision, now),
        eventStatement(db, identity.uid, String(task.work_order_id), status === "done" ? "task_completed" : "task_reopened", `${status === "done" ? "Completed" : "Reopened"}: ${String(task.title)}`, now),
        ...offlineSyncStatements(db, identity, String(task.work_order_id), jobRevision, now,
          String(task.assignee_member_id || "")),
      ], {
        childKind: "task",
        childId: taskId,
        childRevision: taskRevision,
        jobRevision,
        jobStage,
        ownerUid: identity.uid,
        updatedAt: now,
        workOrderId: String(task.work_order_id),
      });
      return adminJson(teamAccess ? { ok: true } : { ok: true, ...(await workOrderPayload(identity)) });
    }

    const workOrderId = cleanAdminText(body.workOrderId, 180);
    if (action === "archive_crm_job" || action === "restore_crm_job") {
      if (identity.partnerType !== "installer") return adminJson({ ok: false, error: "Only the business owner can change the job bin." }, 403);
      const previousStatus = action === "archive_crm_job" ? "active" : "archived";
      const nextStatus = previousStatus === "active" ? "archived" : "active";
      const job = await db.prepare(`SELECT w.id, w.stage, w.revision, w.assignee_member_id
        FROM trade_work_orders w JOIN trade_crm_job_details d ON d.work_order_id=w.id AND d.firebase_uid=w.firebase_uid
        WHERE w.id=? AND w.firebase_uid=? AND w.partner_type='installer' AND w.record_status=?
          AND d.customer_source IN ('trade_owned','public_lead_released') AND w.source_type <> 'opportunity'`)
        .bind(workOrderId, identity.uid, previousStatus).first<Record<string, unknown>>();
      if (!job) return adminJson({ ok: false, error: "This job is unavailable or its visibility has changed. Refresh the list." }, 409);
      const expectedRevision = Number(body.expectedRevision);
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== Number(job.revision)) {
        return adminJson({ ok: false, code: "REVISION_CONFLICT", error: "This job changed. Refresh it before changing the bin." }, 409);
      }
      const revision = nextJobRevision(job.revision);
      // The event's NOT NULL summary rolls back the whole batch if a concurrent
      // edit wins. All source, financial and compliance records remain intact.
      try {
        await db.batch([
          db.prepare(`UPDATE trade_work_orders SET record_status=?, revision=?, updated_at=?
            WHERE id=? AND firebase_uid=? AND record_status=? AND revision=?`)
            .bind(nextStatus, revision, now, workOrderId, identity.uid, previousStatus, expectedRevision),
          db.prepare(`INSERT INTO trade_work_order_events(id,work_order_id,firebase_uid,event_type,summary,created_at)
            VALUES(?,?,?, ?, CASE WHEN changes()=1 THEN ? ELSE NULL END,?)`)
            .bind(crypto.randomUUID(), workOrderId, identity.uid, nextStatus === "archived" ? "work_archived" : "work_restored",
              nextStatus === "archived" ? "Moved to the recoverable job bin. Source and audit history retained." : "Restored from the job bin.", now),
          ...offlineSyncStatements(db, identity, workOrderId, revision, now, String(job.assignee_member_id || ""), "", nextStatus === "archived" ? "delete" : "upsert"),
        ]);
      } catch (error) {
        if (error instanceof Error && error.message.includes("trade_work_order_events.summary")) {
          return adminJson({ ok: false, code: "REVISION_CONFLICT", error: "This job changed. Refresh it before changing the bin." }, 409);
        }
        throw error;
      }
      return adminJson({ ok: true, recordStatus: nextStatus, revision });
    }
    const current = await db.prepare(`SELECT id, stage, priority, scheduled_start, scheduled_end, assignee_member_id, assignee_label, service_category, revision
      FROM trade_work_orders WHERE id = ? AND firebase_uid = ? AND record_status = 'active'`)
      .bind(workOrderId, identity.uid).first<Record<string, unknown>>();
    if (!current) throw new Error("WORK_NOT_FOUND");

    if (action === "archive_work_order") {
      if (!["completed", "cancelled"].includes(String(current.stage))) {
        return adminJson({ ok: false, error: "Complete or cancel the work record before archiving it." }, 409);
      }
      const handover = await db.prepare("SELECT status FROM trade_handover_packs WHERE work_order_id = ? AND firebase_uid = ?")
        .bind(workOrderId, identity.uid).first<Record<string, unknown>>();
      if (handover) throw new Error("ASSET_RECORD_RETAINED");
      const revision = nextJobRevision(current.revision);
      await db.batch([
        db.prepare("UPDATE trade_work_orders SET record_status = 'archived', revision = ?, updated_at = ? WHERE id = ? AND firebase_uid = ?")
          .bind(revision, now, workOrderId, identity.uid),
        eventStatement(db, identity.uid, workOrderId, "work_archived", "Work record archived.", now),
        ...offlineSyncStatements(db, identity, workOrderId, revision, now, String(current.assignee_member_id || ""), "", "delete"),
      ]);
      return adminJson({ ok: true, ...(await workOrderPayload(identity)) });
    }
    if (String(current.stage) === "imported") return adminJson({ ok: false, code: "IMPORTED_JOB_INACTIVE", error: "Start this imported job in TLink before assigning or recording work." }, 409);
    if (action !== "update_work_order") return adminJson({ ok: false, error: "Unsupported Business Hub update." }, 400);
    if (["completed", "cancelled"].includes(String(current.stage))) throw new Error("TERMINAL_JOB_LOCKED");
    if (String(current.service_category || "") === "rental-inspection"
      && (body.assigneeLabel !== undefined || body.scheduledStart !== undefined || body.scheduledEnd !== undefined)) {
      throw new Error("RENTAL_SCHEDULE_WORKFLOW_REQUIRED");
    }

    const requestedStage = body.stage === undefined ? String(current.stage) : cleanAdminText(body.stage, 30);
    if (requestedStage === "completed" && await db.prepare(`SELECT 1 FROM trade_crm_appointments
      WHERE work_order_id = ? AND firebase_uid = ? AND status IN ('scheduled', 'en_route', 'arrived', 'in_progress') LIMIT 1`)
      .bind(workOrderId, identity.uid).first()) return adminJson({ ok: false, code: "ACTIVE_VISITS_REMAIN", error: "Finish the remaining team visits before completing this job." }, 409);
    if(requestedStage==="cancelled")await assertTradeJobCanCancel(db,identity.uid,workOrderId);
    const requestedPriority = body.priority === undefined ? String(current.priority) : cleanAdminText(body.priority, 20);
    if (!STAGES.has(requestedStage) || !PRIORITIES.has(requestedPriority)) {
      return adminJson({ ok: false, error: "Choose a valid work stage and priority." }, 400);
    }
    const scheduledStart = requestedStage==="cancelled"?"":body.scheduledStart === undefined ? String(current.scheduled_start) : dateValue(body.scheduledStart);
    const scheduledEnd = requestedStage==="cancelled"?"":body.scheduledEnd === undefined ? String(current.scheduled_end) : dateValue(body.scheduledEnd);
    if (scheduledStart && scheduledEnd && scheduledEnd < scheduledStart) {
      return adminJson({ ok: false, error: "The planned finish cannot be before the planned start." }, 400);
    }
    const scheduleChanged = scheduledStart !== current.scheduled_start || scheduledEnd !== current.scheduled_end;
    if (scheduleChanged && requestedStage!=="cancelled" && identity.partnerType === "installer") {
      await assertTradeJobReadyForScheduling(identity.uid, workOrderId);
    }
    const assigneeLabel = body.assigneeLabel === undefined ? String(current.assignee_label) : cleanAdminText(body.assigneeLabel, 80);
    const assigneeMemberId = body.assigneeLabel === undefined ? String(current.assignee_member_id) : "";
    const certificateTeamAccess = identity.partnerType === "installer" ? teamAccess || await requireInstallerTeamAccess(request) : null;
    const certificateAccess = { ownerUid: identity.uid, actorMemberId: certificateTeamAccess?.memberId || "",
      assignedMemberId: assigneeMemberId, workOrderId };
    const checkRebateWork = identity.partnerType === "installer" && (requestedStage === "in_progress" || requestedStage === "completed");
    if (checkRebateWork) await assertCertificateJobEligibility(db, certificateAccess);
    if (assigneeLabel && !identity.teamAccess) throw new Error("TEAM_ACCESS_REQUIRED");
    if (privateDataDetected(assigneeLabel)) throw new Error("PRIVATE_DATA");
    const changes: string[] = [];
    if (requestedStage !== current.stage) changes.push(`Stage changed to ${requestedStage.replaceAll("_", " ")}.`);
    if (requestedPriority !== current.priority) changes.push(`Priority changed to ${requestedPriority}.`);
    if (scheduleChanged) changes.push("Schedule updated.");
    if (assigneeLabel !== current.assignee_label) changes.push(assigneeLabel ? `Assigned to ${assigneeLabel}.` : "Crew assignment cleared.");
    const revision = nextJobRevision(current.revision);
    const complianceIntentStatements = requestedStage!=="cancelled"&&scheduledStart !== current.scheduled_start
      ? await plannedComplianceIntentReplanStatements(db, {
        actorUid: identity.uid,
        changedAt: now,
        ownerUid: identity.uid,
        plannedStart: scheduledStart,
        workOrderId,
      })
      : [];
    await guardedOnlineJobMutationBatch(db, [
      ...(requestedStage==="cancelled"?[tradeJobCancellationGuard(db,identity.uid,workOrderId)]:[]),
      ...complianceIntentStatements,
      ...(checkRebateWork ? await certificateJobEligibilityGuards(db, certificateAccess) : []),
      db.prepare(`UPDATE trade_work_orders SET stage = ?, priority = ?, scheduled_start = ?, scheduled_end = ?,
        assignee_member_id = ?, assignee_label = ?, revision = ?, updated_at = ?
        WHERE id = ? AND firebase_uid = ? AND record_status = 'active'
          AND stage = ? AND stage NOT IN ('imported', 'completed', 'cancelled') AND revision = ?`)
        .bind(requestedStage, requestedPriority, scheduledStart, scheduledEnd, assigneeMemberId,
          assigneeLabel, revision, now, workOrderId, identity.uid,
          String(current.stage), Number(current.revision)),
      eventStatement(db, identity.uid, workOrderId, "work_updated", changes.join(" ") || "Work record reviewed.", now),
      ...(requestedStage==="cancelled"?[cancelledJobAppointmentsStatement(db,identity.uid,workOrderId,now)]:[]),
      ...(scheduleChanged && requestedStage!=="cancelled" && identity.partnerType === "installer"
        ? [await tradeJobScheduleEligibilityGuardStatement(db, { ownerUid: identity.uid, workOrderId, changedAt: now })]
        : []),
      ...offlineSyncStatements(db, identity, workOrderId, revision, now, assigneeMemberId,
        String(current.assignee_member_id || "")),
    ], {
      kind: "work_order",
      assigneeLabel,
      assigneeMemberId,
      jobPriority: requestedPriority,
      jobRevision: revision,
      jobStage: requestedStage,
      ownerUid: identity.uid,
      scheduledEnd,
      scheduledStart,
      updatedAt: now,
      workOrderId,
    });
    const calendarSync=requestedStage==="cancelled"?await reconcileCancelledJobCalendars(db,identity.uid,workOrderId):undefined;
    return adminJson({ ok: true, ...(await workOrderPayload(identity)),...(calendarSync?{calendarSync}:{}) });
  } catch (error) {
    return errorResponse(error);
  }
}
