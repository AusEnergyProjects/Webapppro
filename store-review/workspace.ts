// Imported only by the separate review Worker. Never run this against TLink's live DB.
import { getD1 } from "../db";
import { normalizeAbn } from "../src/lib/trade-abn";
import { PUBLIC_SITE } from "../src/lib/public-site";
import { issueFieldSetupPin, redeemFieldSetupPin } from "../src/lib/trade-field-session-server";
import { MOBILE_CLIENT_ID_PATTERN, MOBILE_PLATFORMS, mobileAppPolicy } from "../src/lib/trade-mobile-server";
import { tradeFormTemplate } from "../src/lib/trade-form-library.mjs";
import { teamThreadInput } from "../src/lib/trade-messages";

export async function startReview(request: Request, reference: string) {
  const input: unknown = await request.json();
  if (!input || typeof input !== "object" || !("deviceId" in input) || !("platform" in input) || !("appVersion" in input)) {
    return new Response(null, { status: 400 });
  }
  const { deviceId, platform, appVersion } = input;
  if (typeof deviceId !== "string" || !MOBILE_CLIENT_ID_PATTERN.test(deviceId)
    || (platform !== "android" && platform !== "ios") || !MOBILE_PLATFORMS.has(platform)
    || typeof appVersion !== "string" || !appVersion || appVersion.length > 40) {
    return new Response(null, { status: 400 });
  }
  const workspace = await readReviewBusiness(request, reference);
  if (workspace instanceof Response) return workspace;
  await workspace.ensureBusiness();
  const { db, owner, now } = workspace;
  // Each review device gets its own assigned work and private two-person crew.
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(platform + ":" + deviceId));
  const id = Array.from(new Uint8Array(bytes).slice(0, 16), b => b.toString(16).padStart(2,"0")).join("");
  const member = "tech-" + id, peer = "guide-" + id, job = "job-" + id, thread = "chat-" + id;
  const exists = await db.prepare("SELECT 1 FROM trade_team_members WHERE id=? AND owner_uid=?").bind(member,owner).first();
  if (!exists) {
    const template = tradeFormTemplate("pre-start-risk-readiness", 1, "assessment");
    if (!template) throw new Error("Sample job form unavailable");
    const start = new Date(Date.now() + 30 * 60000).toISOString();
    const end = new Date(Date.now() + 90 * 60000).toISOString();
    const team = (key: string, name: string) => db.prepare(`INSERT INTO trade_team_members
      (id,owner_uid,email,display_name,field_username,field_username_normalized,role,status,invited_at,
       accepted_at,created_at,updated_at,job_scope,schedule_scope,can_view_field_evidence,can_manage_field_evidence)
      VALUES (?,?,?,?,?,?,'member','active',?,?,?,?,'own','own',1,1)`)
      .bind(key,owner,key+"@example.invalid",name,key,key,now,now,now,now);
    await db.batch([
      team(member,"Review Technician"), team(peer,"Sample Colleague"),
      db.prepare(`INSERT INTO trade_crews (id,owner_uid,name,company_name,lead_member_id,created_at,updated_at)
        VALUES (?,?,?,'Sample jobs only',?,?,?)`).bind(id,owner,"Review "+id,peer,now,now),
      db.prepare(`INSERT INTO trade_crew_members (owner_uid,crew_id,member_id,created_at) VALUES (?,?,?,?),(?,?,?,?)`)
        .bind(owner,id,member,now,owner,id,peer,now),
      db.prepare(`INSERT INTO trade_crm_customers (id,firebase_uid,customer_number,first_name,last_name,suburb,address_state,postcode,created_at,updated_at)
        VALUES (?,?,?,'Alex','Sample','Melbourne','VIC','3000',?,?)`).bind(id,owner,"DEMO-"+id,now,now),
      db.prepare(`INSERT INTO trade_work_orders (id,firebase_uid,partner_type,work_number,title,service_category,stage,
        scheduled_start,scheduled_end,site_area,assignee_member_id,assignee_label,created_at,updated_at)
        VALUES (?,?,'installer',?,'Sample home energy assessment','assessment','scheduled',?,?,
        'Melbourne VIC 3000',?,'Review Technician',?,?)`).bind(job,owner,"TLJ-"+id.slice(0,8).toUpperCase(),start,end,member,now,now),
      db.prepare(`INSERT INTO trade_crm_job_details (id,work_order_id,firebase_uid,crm_customer_id,description,created_at,updated_at)
        VALUES (?,?,?,?,'Sample job for app review. Use fictional details and sample photos only.',?,?)`)
        .bind(id,job,owner,id,now,now),
      db.prepare(`INSERT INTO trade_job_forms (id,work_order_id,firebase_uid,template_key,template_version,template_name,
        jurisdiction,template_snapshot,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
        .bind("form-"+id,job,owner,template.key,template.version,template.name,template.jurisdiction,JSON.stringify(template),now,now),
      db.prepare(`INSERT INTO trade_message_threads (id,owner_uid,kind,dm_key,created_by_member_id,request_id,creation_hash,created_at,updated_at)
        VALUES (?,?,'dm',?,?,?,?,?,?)`).bind(thread,owner,teamThreadInput({memberIds:[member]},peer).dmKey,peer,id,id,now,now),
      db.prepare(`INSERT INTO trade_message_participants (thread_id,owner_uid,member_id) VALUES (?,?,?),(?,?,?)`)
        .bind(thread,owner,member,thread,owner,peer),
      db.prepare(`INSERT INTO trade_internal_messages (id,owner_uid,thread_id,sequence,actor_member_id,actor_name,body,request_id,created_at)
        VALUES (?,?,?,1,?,'Sample Colleague','Welcome to the review workspace. Your sample job is in Schedule. Open its pre-start form to try it.',?,?)`)
        .bind(id,owner,thread,peer,id,now),
    ]);
  }
  // Keep the normal field PIN, session, approval and device checks. The PIN never leaves this Worker.
  const setup = await issueFieldSetupPin({ ownerUid: owner, actorUid: owner, teamMemberId: member });
  const session = await redeemFieldSetupPin({ request, displayName: setup.username, pin: setup.pin,
    deviceId, platform, appVersion, deviceName: "Review device" });
  return Response.json({ ok: true, ...session, token: "review." + session.token, policy: mobileAppPolicy(platform) });
}

export async function readReviewBusiness(request: Request, reference: string) {
  const business = decodeURIComponent(request.headers.get("X-TLink-Review-Business") || "");
  const reviewed = request.headers.get("X-TLink-Review-Date") || "";
  const approver = request.headers.get("X-TLink-Review-Approver") || "";
  if (!business || !Number.isFinite(Date.parse(reviewed)) || !/^[a-f0-9]{64}$/.test(approver)) {
    return new Response(null, { status: 400 });
  }
  const db = getD1();
  const owner = "store-review";
  const current = await db.prepare("SELECT verification_review_id FROM trade_accounts WHERE firebase_uid=?")
    .bind(owner).first<{ verification_review_id: string }>();
  if (current && current.verification_review_id !== reference) return new Response(null, { status: 403 });
  const abn = normalizeAbn(PUBLIC_SITE.abn);
  const now = new Date().toISOString();
  // Project the existing ABR review into this database with pseudonymous identifiers.
  // There is no new approval and no account that can sign in as owner.
  async function ensureBusiness() {
    if (current) return;
    await db.batch([
      db.prepare(`INSERT INTO trade_accounts (firebase_uid,email,business_name,contact_name,consent_version,consent_at,
        created_at,updated_at,abn,partner_type,account_status,verification_status,verified_abn,verification_review_id,
        verification_reviewed_at,verification_reviewed_by_uid)
        VALUES (?,'workspace@example.invalid',?,'Store review','', '',?,?,?,'installer','active','approved',?,?,?,?)
        ON CONFLICT(firebase_uid) DO NOTHING`).bind(owner,business,now,now,abn,abn,reference,reviewed,approver),
      db.prepare(`INSERT INTO trade_account_verification_reviews (id,firebase_uid,abn,business_name,partner_type,
        legal_entity_name,decision,review_method,note,reviewed_by_uid,reviewed_at)
        VALUES (?,?,?,?,'installer',?,'approved','official_abr_lookup','Read-only reference to the live ABR review',?,?)
        ON CONFLICT(id) DO NOTHING`).bind(reference,owner,abn,business,PUBLIC_SITE.legalName,approver,reviewed),
    ]);
  }
  return { db, owner, now, ensureBusiness };
}
