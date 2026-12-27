import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { after, beforeEach, afterEach } from "node:test";
import ts from "typescript";
import { migratedDataforceSqlite } from "./helpers/trade-dataforce-database.mjs";
import * as support from "./helpers/admin-job-read-fixture.mjs";
import * as policy from "../src/lib/trade-quote-delivery-policy.mjs";
import * as leads from "../src/lib/public-lead-quote-workflow.mjs";
import * as math from "../src/lib/trade-quote.ts";
import * as mapQuote from "../src/lib/trade-map-quote.ts";
import * as options from "../src/lib/trade-quote-options.ts";
import * as discounts from "../src/lib/trade-discount-permissions.ts";
import * as equipment from "../src/lib/trade-quote-equipment.ts";
import * as documents from "../src/lib/trade-quote-product-documents.ts";
import * as roofs from "../src/lib/trade-quote-roof-image.ts";
import * as collaboration from "../src/lib/trade-job-collaboration.ts";

function load(path, dependencies) {
  const source = readFileSync(new URL(`../src/${path}.ts`, import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const exports = {};
  new Function("require", "exports", code)(key => dependencies[key] ?? {}, exports);
  return exports;
}

const { sqlite } = migratedDataforceSqlite();
after(() => sqlite.close());
sqlite.exec(`
  INSERT INTO trade_work_orders (id,firebase_uid,partner_type,assignee_member_id,work_number,title,created_at,updated_at)
    VALUES ('job','owner','installer','worker','J-1','Install','','');
  INSERT INTO trade_crm_customers (id,firebase_uid,customer_number,email,created_at,updated_at)
    VALUES ('customer','owner','C-1','PRIMARY@example.test','','');
  INSERT INTO trade_crm_service_sites (id,firebase_uid,customer_id,created_at,updated_at)
    VALUES ('site','owner','customer','',''), ('elsewhere','owner','customer','','');
  INSERT INTO trade_crm_job_details (id,work_order_id,firebase_uid,customer_source,crm_customer_id,service_site_id,created_at,updated_at)
    VALUES ('detail','job','owner','trade_owned','customer','site','','');
  INSERT INTO trade_crm_customer_contacts (id,firebase_uid,customer_id,email,record_status,created_at,updated_at)
    VALUES ('here','owner','customer','Here@example.test','active','',''),
      ('other','owner','customer','other@example.test','active','',''),
      ('unlinked','owner','customer','unlinked@example.test','active','',''),
      ('old','owner','customer','old@example.test','archived','',''),
      ('foreign','else','customer','foreign@example.test','active','','');
  INSERT INTO trade_crm_site_contacts (id,firebase_uid,service_site_id,customer_contact_id,record_status,created_at,updated_at)
    VALUES ('a','owner','site','here','active','',''), ('b','owner','elsewhere','other','active','',''),
      ('c','owner','site','other','archived','',''), ('d','owner','site','old','active','',''),
      ('e','else','site','unlinked','active','',''), ('f','owner','site','foreign','active','','');
`);

let access;
beforeEach(() => {
  sqlite.exec("BEGIN");
  access = { ownerUid: "owner", actorUid: "subcontractor", memberId: "worker", isOwner: false,
    canViewQuotes: true, canManageQuotes: true, canSendQuotes: true, canViewCustomers: false, jobScope: "own" };
});
afterEach(() => sqlite.exec("ROLLBACK"));
const db = { getD1: () => ({
  prepare: sql => ({ bind: (...values) => ({
    first: async () => sqlite.prepare(sql).get(...values) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...values) }),
    run: async () => ({ meta: sqlite.prepare(sql).run(...values) }),
  }) }),
  batch: async statements => Promise.all(statements.map(statement => statement.run())),
}) };
const team = load("lib/trade-team-server", { "../../db": db, "./trade-job-collaboration": collaboration });
const route = load("app/api/trade-quotes/route", {
  "../../../../db": db, "@/lib/admin-job-read-access": support,
  "@/lib/admin-server": load("lib/admin-server", {
    "./admin-job-read-error": support, "@/lib/firebase-mfa": { FirebaseMfaRequiredError: class extends Error {} },
  }),
  "@/lib/trade-team-server": { ...team, requireInstallerTeamAccess: async () => access },
  "@/lib/trade-quote-delivery-policy.mjs": policy, "@/lib/public-lead-quote-workflow.mjs": leads,
  "@/lib/trade-quote": math, "@/lib/trade-quote-options": options, "@/lib/trade-discount-permissions": discounts,
  "@/lib/trade-quote-equipment": equipment, "@/lib/trade-quote-product-documents": documents,
  "@/lib/trade-quote-roof-image": roofs, "@/lib/trade-map-quote": mapQuote,
  "@/lib/trade-photo-request-delivery": { maskPhotoRequestEmail: email => email },
  "@/lib/trade-price-book-server": { resolvePriceBookQuoteLines: async (_, lines) => ({ lines, references: [] }), priceBookItemsForQuote: async () => [] },
  "@/lib/trade-job-packet-server": { resolveJobPacketQuoteLines: async (_, lines) => ({ lines, references: [] }), jobPacketsForQuote: async () => [] },
  "@/lib/trade-quote-product-documents-server": { resolveQuoteProductDocuments: async () => [] },
});
const url = "https://example.test/?workOrderId=job";
const get = async () => (await route.GET(new Request(url))).json();
const post = (action, data = {}) => route.POST(new Request(url, {
  method: "POST", body: JSON.stringify({ action, workOrderId: "job", consentConfirmed: true, ...data }),
}));
const save = customerEmail => post("save_draft", { customerEmail,
  lines: [{ lineType: "product", description: "Panels", quantity: "1", unitPrice: "100", taxCode: "gst" }] });

test("assigned quote staff see the primary and active site contact only, with no access to other customer records", async () => {
  assert.deepEqual((await get()).authorisedEmails, ["here@example.test", "primary@example.test"]);
  assert.equal((await post("add_quote_recipient", { firstName: "New", email: "new@example.test" })).status, 403);
  access.memberId = "not-assigned";
  assert.equal((await route.GET(new Request(url))).status, 403);
  assert.equal((await save("here@example.test")).status, 403);
  access.memberId = "worker";
  sqlite.exec("UPDATE trade_crm_service_sites SET record_status='archived' WHERE id='site'");
  assert.equal((await route.GET(new Request(url))).status, 404);
});

test("customer readers and owners retain authorised customer contacts, while a public lead stays limited to its release", async () => {
  const all = ["here@example.test", "other@example.test", "primary@example.test", "unlinked@example.test"];
  access.canViewCustomers = true;
  assert.deepEqual((await get()).authorisedEmails, all);
  access.canViewCustomers = false;
  access.isOwner = true;
  assert.deepEqual((await get()).authorisedEmails, all);
  sqlite.exec("UPDATE trade_work_orders SET source_type='public_lead'");
  sqlite.prepare("UPDATE trade_crm_job_details SET customer_source='public_lead_released',accepted_disclosure_sha256=?").run("a".repeat(64));
  assert.deepEqual((await get()).authorisedEmails, ["primary@example.test"]);
  sqlite.exec("UPDATE trade_crm_customers SET email=''");
  assert.deepEqual((await get()).authorisedEmails, []);
});

test("draft saves accept assigned recipients, reject unrelated contacts and stop using a removed site link", async () => {
  const otherSite = await save("other@example.test");
  assert.equal(otherSite.status, 400);
  assert.match((await otherSite.json()).error, /linked to this property/);
  assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM trade_crm_quotes").get().n, 0);
  const saved = await save("HERE@example.test");
  const payload = await saved.json();
  assert.equal(saved.status, 200, payload.error);
  assert.equal(payload.quote.versions[0].customerEmail, "here@example.test");
  assert.equal(payload.quote.versions[0].internalSummary, undefined);
  sqlite.exec("UPDATE trade_crm_site_contacts SET record_status='archived' WHERE id='a'");
  const version = { quoteVersionId: payload.draftVersionId };
  assert.equal((await get()).quote.versions[0].customerEmail, "");
  assert.equal((await route.GET(new Request(url + "&media=pdf&versionId=" + version.quoteVersionId))).status, 403);
  const denied = await post("issue_quote", version);
  assert.equal(denied.status, 400);
  assert.match((await denied.json()).error, /authorised customer email/);
  access.canSendQuotes = false;
  assert.equal((await post("issue_quote", version)).status, 403);
});

test("issued quotes hide unrelated recipients and signers and block replay, send and retry without dispatch", async () => {
  sqlite.exec(`
    INSERT INTO trade_crm_quotes (id,work_order_id,firebase_uid,crm_customer_id,service_site_id,quote_number,created_at,updated_at)
      VALUES ('quote','job','owner','customer','site','Q-1','','');
    INSERT INTO trade_crm_quote_versions (id,quote_id,firebase_uid,version_number,status,acceptance_email,created_at,updated_at)
      VALUES ('version','quote','owner',1,'issued','other@example.test','','');
    INSERT INTO trade_crm_quote_links (id,quote_id,quote_version_id,work_order_id,firebase_uid,crm_customer_id,token_hash,expires_at,created_at,updated_at)
      VALUES ('link','quote','version','job','owner','customer','test','2099-01-01','','');
    INSERT INTO trade_crm_quote_acceptances (id,quote_id,quote_version_id,work_order_id,firebase_uid,crm_customer_id,
      customer_firebase_uid,actor_email,signer_name,decision,consent_statement,decided_at,created_at)
      VALUES ('decision','quote','version','job','owner','customer','customer-user','other@example.test','Other Tenant','accepted','','','');
  `);
  const payload = await get();
  assert.equal(payload.quote.versions[0].acceptance.actorEmail, "");
  assert.doesNotMatch(JSON.stringify(payload), /other@example.test|Other Tenant/);
  for (const action of ["issue_quote", "send_quote", "retry_quote_delivery"]) {
    const result = await post(action, { quoteVersionId: "version" });
    assert.equal(result.status, 409);
    assert.match((await result.json()).error, /recipient/);
  }
  assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM trade_crm_quote_deliveries").get().n, 0);
  access.canViewCustomers = true;
  assert.equal((await get()).quote.versions[0].acceptance.actorEmail, "other@example.test");
});
