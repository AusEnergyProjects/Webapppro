import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { after, beforeEach, afterEach } from "node:test";
import ts from "typescript";
import { migratedDataforceSqlite } from "./helpers/trade-dataforce-database.mjs";
import * as support from "./helpers/admin-job-read-fixture.mjs";
import * as policy from "../src/lib/trade-quote-delivery-policy.mjs";
import * as leads from "../src/lib/public-lead-quote-workflow.mjs";
import * as equipment from "../src/lib/trade-quote-equipment.ts";
import * as documents from "../src/lib/trade-quote-product-documents.ts";
import * as roofs from "../src/lib/trade-quote-roof-image.ts";
import * as collaboration from "../src/lib/trade-job-collaboration.ts";
import * as profiles from "../src/lib/trade-google-business-profile.mjs";
import * as grants from "../src/lib/trade-quote-send-grants.ts";
import * as dispatch from "../src/lib/trade-quote-delivery-dispatch.ts";
import { drainTradeQuoteDeliveries } from "../src/lib/trade-quote-delivery-server.ts";

function load(path, deps) {
  const source = readFileSync(new URL(`../src/${path}.ts`, import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const exports = {};
  new Function("require", "exports", code)(key => deps[key] ?? {}, exports);
  return exports;
}

const { sqlite } = migratedDataforceSqlite();
after(() => sqlite.close());
const db = { getD1: () => ({
  prepare: sql => ({ bind: (...values) => ({
    first: async () => sqlite.prepare(sql).get(...values) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...values) }),
    run: async () => ({ meta: sqlite.prepare(sql).run(...values) }),
  }) }),
  batch: async statements => {
    sqlite.exec("SAVEPOINT d1");
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      sqlite.exec("RELEASE d1");
      return results;
    } catch (error) {
      sqlite.exec("ROLLBACK TO d1; RELEASE d1");
      throw error;
    }
  },
}) };
const owner = { isOwner: true, memberId: "manager", ownerUid: "owner", actorUid: "owner", jobScope: "team" };
const worker = { isOwner: false, memberId: "worker", ownerUid: "owner", actorUid: "sub", jobScope: "own" };
let access, beforeCommit;
beforeEach(() => {
  access = owner;
  beforeCommit = null;
  sqlite.exec(`BEGIN;
    INSERT INTO trade_accounts(firebase_uid,email,business_name,contact_name,consent_version,consent_at,created_at,updated_at)
      VALUES('owner','test@example.test','Sample','Owner','1','','','');
    INSERT INTO trade_team_members(id,owner_uid,member_uid,email,display_name,status,invited_at,created_at,updated_at)
      VALUES('manager','owner','owner','owner@example.test','Boss','active','','',''),
        ('worker','owner','sub','worker@example.test','Sam','active','','','w1');
    INSERT INTO trade_work_orders (id,firebase_uid,partner_type,assignee_member_id,work_number,title,created_at,updated_at)
      VALUES ('job','owner','installer','worker','J-1','Install','','');
    INSERT INTO trade_crm_customers(id,firebase_uid,customer_number,email,created_at,updated_at)
      VALUES('cust','owner','C-1','customer@example.test','','');
    INSERT INTO trade_crm_service_sites(id,firebase_uid,customer_id,created_at,updated_at) VALUES('site','owner','cust','','');
    INSERT INTO trade_crm_job_details(id,work_order_id,firebase_uid,customer_source,crm_customer_id,service_site_id,created_at,updated_at)
      VALUES('d','job','owner','trade_owned','cust','site','','');
    INSERT INTO trade_crm_quotes(id,work_order_id,firebase_uid,crm_customer_id,service_site_id,quote_number,created_at,updated_at)
      VALUES('q','job','owner','cust','site','Q-1','','');
    INSERT INTO trade_crm_quote_versions(id,quote_id,firebase_uid,version_number,acceptance_email,terms,total_cents,created_at,updated_at)
      VALUES('v','q','owner',1,'customer@example.test','Install only',9900,'','r1');
    INSERT INTO trade_crm_quote_items(id,quote_version_id,firebase_uid,position,line_type,description,quantity_milli,unit_price_cents,tax_code,subtotal_cents,tax_cents,total_cents,created_at)
      VALUES('i','v','owner',1,'product','Fixture',1000,9000,'gst',9000,900,9900,'');`);
});
afterEach(() => sqlite.exec("ROLLBACK"));

const team = load("lib/trade-team-server", { "../../db": db, "./trade-job-collaboration": collaboration });
const snapshots = load("lib/trade-quote-review-server", { "../../db": db, "./trade-google-business-profile.mjs": profiles,
  "./trade-quote-roof-image": roofs, "./trade-quote-equipment": equipment, "./trade-quote-product-documents": documents });
const pdf = { objectKey: "private/pdf", sha256: "a".repeat(64), sizeBytes: 12 };
const route = load("app/api/trade-quotes/route", {
  "../../../../db": db, "@/lib/admin-job-read-access": support, "@/lib/trade-quote-send-grants": grants,
  "@/lib/admin-server": load("lib/admin-server", {
    "./admin-job-read-error": support, "@/lib/firebase-mfa": { FirebaseMfaRequiredError: class extends Error {} },
  }),
  "@/lib/trade-team-server": { ...team, requireInstallerTeamAccess: async () => access },
  "@/lib/trade-quote-delivery-policy.mjs": policy, "@/lib/public-lead-quote-workflow.mjs": leads,
  "@/lib/trade-quote-review-server": snapshots, "@/lib/trade-quote-delivery-dispatch": dispatch,
  "@/lib/trade-quote-execution-server": { buildQuoteExecutionSnapshot: async () => ({
    sourceKind: "manual", packets: [], expectedDurationMinutes: 30, suggestedCrewSize: 1, requiredCapabilities: [],
  }) },
  "@/lib/trade-solar-stock-server": { buildQuoteSolarStockSnapshot: async () => [] },
  "@/lib/trade-quote-pdf-server": { renderTradeQuotePdf: async () => new Uint8Array(12), tradeQuotePdfFilename: () => "quote.pdf" },
  "@/lib/trade-quote-issued-pdf-server": { prepareTradeQuoteIssuedPdfReference: async () => pdf,
    storeTradeQuoteIssuedPdf: async () => { beforeCommit?.(); return pdf; }, verifyTradeQuoteIssuedPdf: async () => {},
    deleteTradeQuoteIssuedPdf: async () => {} },
  "@/lib/trade-issued-document-cleanup": { stageTradeIssuedDocumentCleanup: async () => {}, activateTradeIssuedDocumentCleanup: async () => {} },
  "@/lib/trade-quote-links": { newQuoteLinkSecret: () => "test", quoteReviewPath: () => "/quote-review/link",
    hashQuoteLinkSecret: async () => "proof", protectQuoteLinkSecret: async () => "protected" },
  "@/lib/trade-quote-hub-email-server": { tradeQuoteCustomerHubEmailUrl: async () => "" },
  "@/lib/trade-quote-email": { buildTradeQuoteEmail: () => ({ subject: "Example" }),
    tradeQuoteEmailContentSha256: async () => "content", CURRENT_TRADE_QUOTE_EMAIL_RENDERER_REVISION: 3 },
  "@/lib/trade-photo-request-delivery": { maskPhotoRequestEmail: () => "private" },
  "@/lib/trade-quote-delivery-server": {
    tradeQuoteRecipientEmailSha256: async () => "recipient",
    latestTradeQuoteDeliveryStatus: async () => sqlite.prepare("SELECT id,status FROM trade_crm_quote_deliveries").get(),
  },
});
const url = "https://example.test/?workOrderId=job";
const get = async query => route.GET(new Request(url + query));
const post = (action, data = {}) => route.POST(new Request(url, {
  method: "POST", body: JSON.stringify({ action, workOrderId: "job", consentConfirmed: true, ...data }),
}));
const approve = changes => post("approve_quote_send", { quoteVersionId: "v", customerEmail: "customer@example.test",
  assigneeId: "worker", expectedUpdatedAt: "r1", ...changes });
const send = (approvalId, changes) => post("send_approved_quote", { approvalId, ...changes });
const queued = () => sqlite.prepare("SELECT COUNT(*) n FROM trade_crm_quote_deliveries").get().n;
async function grant() {
  const result = await approve();
  const data = await result.json();
  assert.equal(result.status, 200, JSON.stringify(data));
  assert.equal(queued(), 0);
  assert.ok(Date.parse(data.approval.expiresAt) <= Date.now() + 86400000);
  access = worker;
  return data.approval.id;
}

test("assigned worker can submit the frozen quote once without receiving a customer, a quote link or edit rights", async () => {
  const info = await (await get("&approval=manage")).json();
  assert.equal(info.worker.name, "Sam");
  const id = await grant();
  const available = await (await get("&approval=mine")).json();
  assert.deepEqual(Object.keys(available.approval).sort(), ["expiresAt", "id", "quoteNumber", "versionNumber"]);
  assert.equal(available.approval.id, id);
  assert.equal((await get("")).status, 403);
  assert.equal((await post("save_draft")).status, 403);
  assert.equal((await post("issue_quote")).status, 403);
  assert.equal((await post("revoke_quote_send", { approvalId: id })).status, 403);
  for (const change of [{ customerEmail: "other@example.test" }, { quoteVersionId: "other" }, { totalCents: 2 }, { consentConfirmed: false }]) {
    assert.equal((await send(id, change)).status, 400);
  }
  const response = await send(id);
  const result = await response.json();
  assert.equal(response.status, 202, JSON.stringify(result));
  assert.deepEqual(result, { ok: true, deliveryState: "queued" });
  const delivery = sqlite.prepare("SELECT id FROM trade_crm_quote_deliveries").get();
  const record = sqlite.prepare("SELECT used_by,delivery_id FROM trade_quote_send_grants").get();
  assert.equal(record.used_by, "sub");
  assert.equal(record.delivery_id, delivery.id);
  assert.equal((await send(id)).status, 409);
  assert.equal((await (await get("&approval=mine")).json()).approval, null);
  assert.equal(queued(), 1);
});
test("a grant cannot move to another person, business or job", async () => {
  const id = await grant();
  for (const change of [{ memberId: "another" }, { ownerUid: "other" }, { crewId: "crew" }]) {
    access = { ...worker, ...change };
    assert.equal((await send(id)).status, 409);
  }
  access = worker;
  assert.equal((await send(id, { workOrderId: "other" })).status, 409);
  assert.equal((await send("unknown")).status, 409);
  assert.equal(queued(), 0);
});
test("a manager must have quote and team rights, confirm consent and approve the saved revision and assignee", async () => {
  assert.equal((await approve({ consentConfirmed: false })).status, 400);
  for (const change of [{ customerEmail: "other@example.test" }, { expectedUpdatedAt: "r0" }, { assigneeId: "other" }]) {
    assert.equal((await approve(change)).status, 409);
  }
  access = { ...worker, canViewQuotes: true, canManageQuotes: true, canSendQuotes: true };
  assert.equal((await approve()).status, 403);
  assert.equal(queued(), 0);
});
test("revocation stops an unused grant and permits a new approval", async () => {
  const id = await grant();
  access = owner;
  assert.equal((await post("revoke_quote_send", { approvalId: id })).status, 200);
  const replacement = await grant();
  assert.notEqual(id, replacement);
  assert.equal((await send(id)).status, 409);
  assert.equal(queued(), 0);
});
for (const revoked of [false, true]) test(`a field worker's session is checked again at commit, revoked=${revoked}`, async () => {
  const id = await grant();
  sqlite.exec(`INSERT INTO trade_field_sessions
    (id,owner_uid,team_member_id,token_hash,device_id,platform,app_version,expires_at,last_seen_at,created_at,updated_at)
    VALUES('pin','owner','worker',lower(hex(zeroblob(32))),'pixel','android','test','2099-01-01','2026-01-01','2026-01-01','2026-01-01')`);
  access = { ...worker, fieldSessionId: "pin", actorUid: "field-member:worker" };
  if (revoked) beforeCommit = () => sqlite.exec("UPDATE trade_field_sessions SET status='revoked'");
  const response = await send(id);
  assert.equal(response.status, revoked ? 409 : 202);
  assert.equal(queued(), revoked ? 0 : 1);
});
test("a delegated manager can approve but losing team controls blocks an outstanding grant", async () => {
  sqlite.exec(`UPDATE trade_team_members SET member_uid='manager-account', can_manage_team=1,
    can_edit_team_permissions=1, can_view_quotes=1, can_manage_quotes=1, can_send_quotes=1, job_scope='team'
    WHERE id='manager'`);
  access = { ...owner, isOwner: false, actorUid: "manager-account", canManageTeam: true, canEditTeamPermissions: true,
    canViewQuotes: true, canManageQuotes: true, canSendQuotes: true };
  const id = await grant();
  assert.equal((await (await get("&approval=mine")).json()).approval.id, id);
  beforeCommit = () => sqlite.exec("UPDATE trade_team_members SET can_edit_team_permissions=0 WHERE id='manager'");
  assert.equal((await send(id)).status, 409);
  assert.equal(queued(), 0);
});
function useLinkedContact() {
  sqlite.exec(`UPDATE trade_crm_customers SET email='owner@example.test' WHERE id='cust';
    INSERT INTO trade_crm_customer_contacts(id,firebase_uid,customer_id,email,created_at,updated_at)
      VALUES('contact','owner','cust','customer@example.test','','');
    INSERT INTO trade_crm_service_sites(id,firebase_uid,customer_id,created_at,updated_at) VALUES('elsewhere','owner','cust','','');
    INSERT INTO trade_crm_site_contacts(id,firebase_uid,service_site_id,customer_contact_id,created_at,updated_at)
      VALUES('link','owner','site','contact','',''),('other','owner','elsewhere','contact','','');`);
}
const unlinkSite = () => sqlite.exec("UPDATE trade_crm_site_contacts SET record_status='archived' WHERE id='link'");

test("removing the contact from this property during PDF preparation prevents grant consumption", async () => {
  useLinkedContact();
  const id = await grant();
  beforeCommit = unlinkSite;
  assert.equal((await send(id)).status, 409);
  assert.equal(queued(), 0);
  assert.equal(sqlite.prepare("SELECT used_at FROM trade_quote_send_grants").get().used_at, "");
  assert.equal(sqlite.prepare("SELECT status FROM trade_crm_quote_versions").get().status, "draft");
});

for (const state of ["linked", "unlinked", "unlinked retry"]) test(`delegated outbox rechecks the site after email preparation (${state})`, async () => {
  useLinkedContact();
  const id = await grant();
  assert.equal((await send(id)).status, 202);
  if (state === "unlinked retry") {
    sqlite.exec("UPDATE trade_crm_quote_deliveries SET retry_of_delivery_id=id, id='retry', delivery_generation=2");
  }
  let submissions = 0;
  const result = await drainTradeQuoteDeliveries({
    db: db.getD1(), emailConfigured: true,
    prepareMessage: async () => {
      if (state !== "linked") unlinkSite();
      return { recipient: "customer@example.test" };
    },
    sendEmail: async () => {
      submissions++;
      return { provider: "test", providerMessageId: "mock", providerStatus: "accepted" };
    },
  });
  assert.equal(submissions, state === "linked" ? 1 : 0);
  const [outcome] = result.outcomes;
  if (state === "linked") assert.equal(outcome.status, "provider_accepted");
  else {
    assert.equal(outcome.code, "QUOTE_DELIVERY_ACCESS_ENDED");
    assert.equal(sqlite.prepare("SELECT last_attempt_at FROM trade_crm_quote_deliveries").get().last_attempt_at, "");
  }
});

test("concurrent attempts cannot enqueue a second quote", async () => {
  const id = await grant();
  const results = await Promise.all([send(id), send(id)]);
  assert.deepEqual(results.map(response => response.status).sort(), [202, 409]);
  assert.equal(queued(), 1);
});
for (const [label, change] of [
  ["price", "UPDATE trade_crm_quote_items SET unit_price_cents=1"],
  ["terms", "UPDATE trade_crm_quote_versions SET terms='changed'"],
  ["draft revision", "UPDATE trade_crm_quote_versions SET updated_at='r2'"],
  ["recipient", "UPDATE trade_crm_quote_versions SET acceptance_email='moved@example.test'"],
  ["assignee", "UPDATE trade_work_orders SET assignee_member_id='other'"],
  ["crew", "INSERT INTO trade_crews(id,owner_uid,name,lead_member_id,created_at,updated_at) VALUES ('crew','owner','Crew','worker','',''); INSERT INTO trade_crew_members VALUES ('owner','crew','worker','')"],
  ["member status", "UPDATE trade_team_members SET status='archived' WHERE id='worker'"],
  ["customer scope", "UPDATE trade_crm_job_details SET customer_source='platform_private'"],
  ["approver status", "UPDATE trade_team_members SET status='archived' WHERE id='manager'"],
  ["expiry", "UPDATE trade_quote_send_grants SET authorised_at='2020-01-01',expires_at='2020-01-02'"],
]) test(`changing ${label} stops approval`, async () => {
  const id = await grant();
  sqlite.exec(change);
  assert.equal((await send(id)).status, 409);
  assert.equal(queued(), 0);
  assert.equal(sqlite.prepare("SELECT status FROM trade_crm_quote_versions").get().status, "draft");
});
for (const [label, change] of [
  ["revocation", "UPDATE trade_quote_send_grants SET revoked_at='revoked'"],
  ["reassignment", "UPDATE trade_work_orders SET assignee_member_id='new-worker'"],
  ["suspension", "UPDATE trade_team_members SET status='archived' WHERE id='worker'"],
]) test(`the final outbox transaction catches concurrent ${label}`, async () => {
  const id = await grant();
  beforeCommit = () => sqlite.exec(change);
  assert.equal((await send(id)).status, 409);
  assert.equal(queued(), 0);
  assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM trade_crm_quote_links").get().n, 0);
  assert.equal(sqlite.prepare("SELECT status FROM trade_crm_quote_versions").get().status, "draft");
});
