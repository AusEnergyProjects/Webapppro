import { getD1 } from "../db";
import { GOVERNMENT_ACTIVITY_TEMPLATES, GOVERNMENT_PROGRAM_TEMPLATES } from "../src/lib/australian-government-program-catalogue";
import { CREDITEX_PARTNER_ORGANISATION_CODE, resolveTradeComplianceIntent, stableTradeComplianceIntentJson } from "../src/lib/trade-compliance-intent";
import type { FirebaseIdentity } from "../src/lib/firebase-server";

// Only the isolated database receives these memberships. The same verified test identity
// can exercise the app's two named sign-in flows without a staff role on the live service.
export async function readNamedWorkspace(identity: FirebaseIdentity) {
  const db = getD1();
  const office = "office-review";
  const [exists, organisation] = await Promise.all([
    db.prepare("SELECT member_uid,can_manage_price_book,can_send_sms FROM trade_team_members WHERE id=? AND owner_uid='store-review'")
      .bind(office).first<{member_uid:string;can_manage_price_book:number;can_send_sms:number}>(),
    // Migration 0097 provisions the partner in this private database. Never create a
    // second partner or attach the reviewer to an independently configured organisation.
    db.prepare(`SELECT id FROM compliance_organisations
      WHERE id='org_creditex_au' AND organisation_code=? AND status='active'
      AND created_by_uid='platform:creditex-partnership'
      AND NOT EXISTS (SELECT 1 FROM compliance_users WHERE organisation_id='org_creditex_au'
        AND id NOT IN ('review-auditor','review-guide'))`)
      .bind(CREDITEX_PARTNER_ORGANISATION_CODE).first<{id:string}>(),
  ]);
  if (!organisation || (exists && exists.member_uid !== identity.uid)) return null;
  return { db, identity, office, exists, organisation };
}

export async function prepareNamedWorkspace(workspace: NonNullable<Awaited<ReturnType<typeof readNamedWorkspace>>>) {
  const { db, identity, office, exists, organisation } = workspace;
  async function prepareSampleTools() {
    // Only the seeded fictional customer is available to the local inbox. Both
    // telephone numbers are from ACMA's reserved range for creative works.
    const time = new Date().toISOString();
    await db.batch([
      db.prepare(`UPDATE trade_team_members SET can_manage_price_book=1,can_send_sms=1
        WHERE id=? AND owner_uid='store-review' AND member_uid=? AND status='active' AND can_view_price_book=1`)
        .bind(office,identity.uid),
      db.prepare(`UPDATE trade_crm_customers SET phone='0491570006' WHERE id='office-customer'
        AND firebase_uid='store-review' AND customer_number='DEMO-OFFICE' AND phone=''`),
      db.prepare(`INSERT INTO trade_sms_connections
        (id,firebase_uid,account_sid,account_label,account_type,number_sid,phone_number,encrypted_credentials,
         callback_url,status,created_at,updated_at)
        VALUES ('sample-local','store-review','','Sample inbox','local','','+61491570156','','','connected',?,?)
        ON CONFLICT(id) DO NOTHING`).bind(time,time),
    ]);
  }
  if (exists) {
    if (!exists.can_manage_price_book || !exists.can_send_sms) await prepareSampleTools();
    return;
  }
  const now = new Date().toISOString();
  const activity = GOVERNMENT_ACTIVITY_TEMPLATES.find(a => a.programCode === "VEU" && a.registryActivityCode === "1");
  const program = GOVERNMENT_PROGRAM_TEMPLATES.find(p => p.programCode === "VEU");
  if (!program || !activity) throw new Error("Review catalogue entry unavailable");
  const planned = resolveTradeComplianceIntent({ mode:"planned",programTemplateId:program.templateId,
    activityTemplateId:activity.templateId,siteJurisdiction:"VIC",buildingType:"house_townhouse",plannedStart:now });
  if (!planned) throw new Error("Review activity unavailable");
  const snapshot = stableTradeComplianceIntentJson(planned.snapshot);
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(snapshot));
  const hash = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,"0")).join("");
  const permissions = JSON.stringify(["jobs","audit","customers","messages","messages_send","tasks",
    "tasks_create","tasks_assign","tasks_edit","tasks_complete","calculator"]);
  const colleague = (id:string, uid:string, email:string, name:string) => db.prepare(`INSERT INTO compliance_users
    (id,organisation_id,firebase_uid,email,display_name,role,status,created_by_uid,created_at,updated_at,permissions_json)
    VALUES (?,?,?,?,?,'auditor','active','store-review',?,?,?) ON CONFLICT(id) DO NOTHING`)
    .bind(id,organisation.id,uid,email,name,now,now,permissions);
  await db.batch([
    db.prepare(`INSERT INTO trade_team_members (id,owner_uid,member_uid,email,display_name,role,status,invited_at,
      accepted_at,created_at,updated_at,job_scope,schedule_scope,can_create_jobs,can_manage_jobs,
      can_view_quotes,can_manage_quotes,can_view_invoices,can_manage_invoices,can_view_price_book,
      can_view_field_evidence,can_manage_field_evidence)
      VALUES (?,'store-review',?,?,'Sample Office','member','active',?,?,?,?,'own','own',1,1,1,1,1,1,1,1,1)
      ON CONFLICT(id) DO NOTHING`).bind(office,identity.uid,identity.email,now,now,now,now),
    db.prepare(`INSERT INTO trade_crm_customers
      (id,firebase_uid,customer_number,first_name,last_name,email,suburb,address_state,postcode,created_at,updated_at)
      VALUES ('office-customer','store-review','DEMO-OFFICE','Sam','Sample','sample@example.invalid','Melbourne','VIC','3000',?,?)
      ON CONFLICT(id) DO NOTHING`).bind(now,now),
    db.prepare(`INSERT INTO trade_crm_service_sites (id,firebase_uid,customer_id,site_label,address_line_1,
      suburb,address_state,postcode,is_primary,created_at,updated_at)
      VALUES ('office-site','store-review','office-customer','Sample property','1 Sample Street','Melbourne','VIC','3000',1,?,?)
      ON CONFLICT(id) DO NOTHING`).bind(now,now),
    db.prepare(`INSERT INTO trade_work_orders (id,firebase_uid,partner_type,work_number,title,service_category,stage,
      scheduled_start,scheduled_end,site_area,assignee_member_id,assignee_label,created_at,updated_at)
      VALUES ('office-job','store-review','installer','TLJ-SAMPLE','Sample hot water upgrade',?,'scheduled',?,?,
      'Melbourne VIC 3000',?,'Sample Office',?,?) ON CONFLICT(id) DO NOTHING`)
      .bind(planned.activity.serviceCategory,now,new Date(Date.now()+3600000).toISOString(),office,now,now),
    db.prepare(`INSERT INTO trade_crm_job_details (id,work_order_id,firebase_uid,crm_customer_id,service_site_id,customer_source,description,created_at,updated_at)
      VALUES ('office-detail','office-job','store-review','office-customer','office-site','trade_owned','Sample only. Use fictional details for draft documents.',?,?)
      ON CONFLICT(id) DO NOTHING`).bind(now,now),
    colleague("review-auditor",identity.uid,identity.email,"Sample Auditor"),
    colleague("review-guide","unassigned-review-guide","guide@example.invalid","Sample Colleague"),
    db.prepare(`INSERT INTO portal_team_tasks (id,workspace,scope_id,title,detail,assignee_id,creator_id,creator_uid,creator_name,created_at,updated_at)
      VALUES ('review-task','creditex',?,'Review the sample job','Open Jobs and check the sample hot water upgrade.',
      'review-auditor','review-guide','unassigned-review-guide','Sample Colleague',?,?) ON CONFLICT(id) DO NOTHING`).bind(organisation.id,now,now),
    db.prepare(`INSERT INTO trade_work_order_compliance_intents
      (id,work_order_id,installer_uid,compliance_organisation_id,program_template_id,activity_template_id,program_code,
      registry_activity_code,service_category,site_jurisdiction,planned_start,catalogue_reviewed_on,intent_snapshot,
      intent_snapshot_sha256,status,created_by_uid,created_at,updated_at)
      VALUES ('office-intent','office-job','store-review',?,?,?,?,?,?,'VIC',?,?,?,?,'planned',?,?,?)
      ON CONFLICT(id) DO NOTHING`).bind(organisation.id,planned.program.templateId,planned.activity.templateId,planned.program.programCode,
        planned.activity.registryActivityCode,planned.activity.serviceCategory,now,planned.snapshot.catalogueReviewedOn,
        snapshot,hash,identity.uid,now,now),
  ]);
  await prepareSampleTools();
}
