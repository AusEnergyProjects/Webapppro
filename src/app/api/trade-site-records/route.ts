import { getD1 } from "../../../../db";
import { adminJson, mfaErrorResponse, sameOrigin } from "@/lib/admin-server";
import { accountEntitlements } from "@/lib/direct-trade-entitlements-server";
import { requireVerifiedTradeAccess, TradeAccessError } from "@/lib/trade-access-server";

export const runtime = "edge";

// Resolve the property from a directly owned job. Never accept a customer or site
// identifier from a caller, or include protected work sharing a street address.
const property = `WITH property AS (
  SELECT w.firebase_uid, w.id, d.crm_customer_id, d.service_site_id
  FROM trade_work_orders w
  JOIN trade_crm_job_details d ON d.firebase_uid=w.firebase_uid AND d.work_order_id=w.id
  JOIN trade_crm_customers c ON c.firebase_uid=w.firebase_uid AND c.id=d.crm_customer_id AND c.record_status='active'
  JOIN trade_crm_service_sites s ON s.firebase_uid=w.firebase_uid AND s.customer_id=c.id
    AND s.id=d.service_site_id AND s.record_status='active'
  WHERE w.firebase_uid=? AND w.id=? AND w.record_status='active' AND w.work_type='job'
    AND w.source_type='internal' AND d.customer_source='trade_owned'
    AND w.stage<>'imported' AND d.pipeline_stage NOT IN ('lost','imported')
)`;
const siteJobs = `${property}, site_jobs AS (
  SELECT w.id, w.firebase_uid, w.work_number, w.title, w.stage, w.created_at
  FROM property p JOIN trade_crm_job_details d ON d.firebase_uid=p.firebase_uid
    AND d.crm_customer_id=p.crm_customer_id AND d.service_site_id=p.service_site_id
  JOIN trade_work_orders w ON w.firebase_uid=p.firebase_uid AND w.id=d.work_order_id
  WHERE w.record_status='active' AND w.work_type='job' AND w.source_type='internal'
    AND d.customer_source='trade_owned' AND w.stage<>'imported' AND d.pipeline_stage NOT IN ('lost','imported')
)`;
const siteAssets = `${siteJobs}, equipment AS (
  SELECT a.id, a.work_order_id, a.firebase_uid, a.brand, a.model_number, a.serial_number,
    a.installed_at, a.warranty_end, a.asset_status
  FROM property p JOIN trade_installed_assets a ON a.firebase_uid=p.firebase_uid
    AND a.crm_customer_id=p.crm_customer_id AND a.service_site_id=p.service_site_id
  WHERE a.record_status='active' AND a.review_status='confirmed'
    AND ((a.work_order_id='' AND a.source_type='manual') OR a.work_order_id IN (SELECT id FROM site_jobs))
  ORDER BY a.asset_status='active' DESC, a.installed_at DESC, a.id LIMIT 100
)`;

async function siteRecords(uid: string, id: string) {
  const db = getD1();
  const query = (sql: string) => db.prepare(sql).bind(uid, id);
  const [context, jobs, assets, plans, events] = await db.batch<Record<string, string>>([
    query(`${property} SELECT COALESCE(h.status,'') pack FROM property p
      LEFT JOIN trade_handover_packs h ON h.firebase_uid=p.firebase_uid AND h.work_order_id=p.id`),
    query(`${siteJobs} SELECT id, work_number, title, stage, created_at FROM site_jobs
      WHERE id<>(SELECT id FROM property) ORDER BY created_at DESC, id LIMIT 12`),
    query(`${siteAssets} SELECT * FROM equipment ORDER BY asset_status='active' DESC, installed_at DESC, id`),
    query(`${siteAssets} SELECT p.id, p.asset_id, p.service_type, p.cadence_months, p.next_due_at,
      p.status, p.auto_create_enabled, p.job_lead_days, p.last_generated_due_at
      FROM equipment a JOIN trade_asset_service_plans p ON p.firebase_uid=a.firebase_uid
        AND p.asset_id=a.id AND p.work_order_id=a.work_order_id WHERE a.work_order_id<>''
      ORDER BY p.next_due_at, p.id`),
    query(`${siteAssets} SELECT e.id, e.asset_id, e.serviced_at, e.summary FROM equipment a
      JOIN trade_asset_service_events e ON e.firebase_uid=a.firebase_uid AND e.asset_id=a.id
        AND e.work_order_id=a.work_order_id WHERE a.work_order_id<>''
      ORDER BY e.serviced_at DESC, e.id LIMIT 20`),
  ]);
  if (!context.results.length) return null;
  return {
    pack: context.results[0].pack,
    jobs: jobs.results.map(row => ({ id: row.id, number: row.work_number, title: row.title, stage: row.stage, created: row.created_at })),
    assets: assets.results.map(row => ({ id: row.id, workOrderId: row.work_order_id, name: [row.brand, row.model_number].filter(Boolean).join(" "),
      serial: row.serial_number, installed: row.installed_at, warranty: row.warranty_end, status: row.asset_status })),
    plans: plans.results.map(row => ({ id: row.id, assetId: row.asset_id, serviceType: row.service_type, months: Number(row.cadence_months),
      next: row.next_due_at, paused: row.status === "paused", auto: Number(row.auto_create_enabled) === 1, lead: Number(row.job_lead_days),
      generated: row.next_due_at === row.last_generated_due_at })),
    events: events.results.map(row => ({ id: row.id, assetId: row.asset_id, date: row.serviced_at, summary: row.summary })),
  };
}

export type SiteRecords = NonNullable<Awaited<ReturnType<typeof siteRecords>>>;

export async function GET(request: Request) {
  if (!sameOrigin(request)) return adminJson({ ok: false, error: "Request origin was not accepted." }, 403);
  try {
    const access = await requireVerifiedTradeAccess(request, { partnerTypes: ["installer"] });
    const uid = access.identity.uid;
    const entitlements = await accountEntitlements(uid, "installer");
    if (!entitlements.features.business_operations) return adminJson({ ok: false, error: "Business operations access is required for property records." }, 403);
    const id = new URL(request.url).searchParams.get("workOrderId")?.trim();
    if (!id || id.length > 180) return adminJson({ ok: false, error: "Open a job with a saved customer and service site." }, 400);
    const records = await siteRecords(uid, id);
    if (!records) return adminJson({ ok: false, error: "Open a current job for your own customer and check its service address." }, 404);
    return adminJson({ ok: true, records });
  } catch (error) {
    const response = mfaErrorResponse(error);
    if (response) return response;
    if (error instanceof TradeAccessError) return adminJson({ ok: false, error: error.message }, error.status);
    if (error instanceof Error && error.message === "AUTH_REQUIRED") return adminJson({ ok: false, error: "Sign in to view property records." }, 401);
    return adminJson({ ok: false, error: "Property records could not be loaded. Please try again." }, 500);
  }
}
