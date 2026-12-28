import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { after, afterEach, beforeEach } from "node:test";
import ts from "typescript";
import * as collaboration from "../src/lib/trade-job-collaboration.ts";
import * as schedule from "../src/lib/trade-schedule.ts";
import * as accounting from "../src/lib/trade-accounting.ts";
import * as templates from "../src/lib/trade-quote-invoice-template.ts";
import * as register from "../src/lib/trade-invoice-register.ts";
import * as leads from "../src/lib/public-lead-quote-workflow.mjs";
import * as support from "./helpers/admin-job-read-fixture.mjs";
import { migratedDataforceSqlite } from "./helpers/trade-dataforce-database.mjs";

// Synthetic sessions enter after sign-in. Exercise actual assignment, permission and query code.
function load(path, deps = {}) {
  const source = readFileSync(new URL(`../src/${path}.ts`, import.meta.url), "utf8");
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  new Function("require", "exports", code)(name => deps[name] ?? {}, exports);
  return exports;
}

const { sqlite } = migratedDataforceSqlite();
after(() => sqlite.close());
sqlite.exec(`
  INSERT INTO trade_work_orders (id,firebase_uid,partner_type,assignee_member_id,work_number,title,created_at,updated_at)
    VALUES ('job','owner','installer','member','J-1','Install','',''), ('other','owner','installer','other-member','J-2','Other','','');
  INSERT INTO trade_crm_customers (id,firebase_uid,customer_number,created_at,updated_at) VALUES ('customer','owner','C-1','','');
  INSERT INTO trade_crm_service_sites (id,firebase_uid,customer_id,created_at,updated_at) VALUES ('site','owner','customer','','');
  INSERT INTO trade_crm_job_details (id,work_order_id,firebase_uid,customer_source,crm_customer_id,service_site_id,created_at,updated_at)
    VALUES ('detail','job','owner','trade_owned','customer','site','','');
  INSERT INTO trade_crm_quotes (id,work_order_id,firebase_uid,crm_customer_id,service_site_id,quote_number,created_at,updated_at)
    VALUES ('quote','job','owner','customer','site','Q-1','','');
  INSERT INTO trade_crm_quote_versions (id,quote_id,firebase_uid,version_number,terms,created_at,updated_at)
    VALUES ('version','quote','owner',1,'Private draft terms','','');
  INSERT INTO trade_crm_quote_items (id,quote_version_id,firebase_uid,position,line_type,description,quantity_milli,
    unit_price_cents,tax_code,subtotal_cents,tax_cents,total_cents,created_at)
    VALUES ('line','version','owner',1,'material','Draft item',1000,10000,'gst',10000,1000,11000,'');
  INSERT INTO trade_price_book_items (id,firebase_uid,item_code,name,item_type,sell_price_cents_ex_gst,created_by_uid,updated_by_uid,created_at,updated_at)
    VALUES ('product','owner','P-1','Panel','material',10000,'owner','owner','',''),
      ('foreign','other','P-2','Other panel','material',10000,'other','other','','');
`);
const queries = [];
const db = { getD1: () => ({ prepare(sql) {
  queries.push(sql);
  return { bind: (...args) => ({
    first: async () => sqlite.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
  }) };
} }) };
const admin = load("lib/admin-server", {
  "./admin-job-read-error": support, "@/lib/firebase-mfa": { FirebaseMfaRequiredError: class extends Error {} },
});
const team = load("lib/trade-team-server", { "../../db": db, "./trade-job-collaboration": collaboration });
const trade = load("lib/trade-access-server", {
  "./trade-account-predicates": load("lib/trade-account-predicates"),
});
let access;
beforeEach(() => {
  sqlite.exec("BEGIN");
  queries.length = 0;
  access = { ownerUid: "owner", actorUid: "subcontractor", memberId: "member", jobScope: "own", isOwner: false };
});
afterEach(() => sqlite.exec("ROLLBACK"));
const deps = {
  "../../../../db": db,
  "@/lib/admin-server": admin,
  "@/lib/admin-job-read-access": support,
  "@/lib/trade-access-server": trade,
  "@/lib/trade-team-server": { ...team, requireInstallerTeamAccess: async () => access },
  "@/lib/trade-quote-invoice-template": templates,
  "@/lib/public-lead-quote-workflow.mjs": leads,
  "@/lib/trade-schedule": schedule,
  "@/lib/trade-invoice-register": register,
  "@/lib/trade-integrations-server": { requireInstallerOperations: async request => {
    const identity = { uid: access.actorUid };
    trade.assertTradeOwnerContext(request, identity);
    return identity;
  } },
};
const quick = load("app/api/trade-quick-invoices/route", deps);
const quotes = load("app/api/trade-quotes/route", deps);
const invoices = load("app/api/trade-invoices/route", deps);
const prices = load("app/api/trade-price-book/route", deps);
function request(query = "workOrderId=job", data) {
  return new Request(`https://example.test/?${query}`, { headers: { "X-TLink-Business": "owner" },
    method: data ? "POST" : "GET", body: data ? JSON.stringify(data) : undefined });
}
const copyQuote = () => quick.POST(request("", { action: "create_from_quote", workOrderId: "job", quoteVersionId: "old" }));

test("assigned subcontractor without finance permissions cannot read invoice, quote PDF, price book or business register", async () => {
  for (const response of [await quick.GET(request()), await quotes.GET(request("workOrderId=job&media=pdf&versionId=version")),
    await prices.GET(request("mode=document_products")), await invoices.GET(request())]) {
    assert.equal(response.status, 403);
    assert.equal((await response.json()).ok, false);
  }
  assert.equal(queries.length, 0);
});

test("invoice permission alone never reads or copies draft quotes, even for an invoice manager", async () => {
  access.canViewInvoices = true;
  assert.equal((await copyQuote()).status, 403);
  access.canManageInvoices = true;
  const result = await quick.GET(request());
  assert.equal(result.status, 200);
  assert.equal((await result.json()).quoteTemplate, null);
  const denied = await copyQuote();
  assert.equal(denied.status, 403);
  assert.match((await denied.json()).error, /permission to view quotes/);
  assert.equal(queries.some(sql => sql.includes("trade_crm_quote")), false);
});

test("invoice and quote permissions allow only the current assigned quote, and stale copies fail safely", async () => {
  Object.assign(access, { canViewInvoices: true, canManageInvoices: true, canViewQuotes: true });
  assert.equal((await quick.GET(request("workOrderId=other"))).status, 403);
  const template = (await (await quick.GET(request())).json()).quoteTemplate;
  assert.equal(template.terms, "Private draft terms");
  assert.equal(template.lines[0].description, "Draft item");
  assert.equal((await copyQuote()).status, 409);
  sqlite.exec("UPDATE trade_crm_job_details SET crm_customer_id='changed'");
  assert.equal((await (await quick.GET(request())).json()).quoteTemplate, null);
  sqlite.exec("UPDATE trade_crm_job_details SET crm_customer_id='customer', service_site_id='changed'");
  assert.equal((await (await quick.GET(request())).json()).quoteTemplate, null);
});

test("owner can see the register but only gets templates for active, disclosed customers and sites", async () => {
  Object.assign(access, { isOwner: true, actorUid: "owner" });
  assert.equal((await invoices.GET(request())).status, 200);
  const template = async () => (await (await quick.GET(request())).json()).quoteTemplate;
  assert.equal((await template()).quoteNumber, "Q-1");
  sqlite.exec("UPDATE trade_crm_job_details SET customer_source='platform_private'");
  assert.equal(await template(), null);
  sqlite.exec("UPDATE trade_work_orders SET source_type='public_lead'; UPDATE trade_crm_job_details SET customer_source='public_lead_released'");
  assert.equal(await template(), null);
  sqlite.prepare("UPDATE trade_crm_job_details SET accepted_disclosure_sha256=?").run("a".repeat(64));
  assert.equal((await template()).quoteNumber, "Q-1");
  sqlite.exec("UPDATE trade_crm_service_sites SET record_status='archived'");
  assert.equal(await template(), null);
});

test("price-book readers see their business products without gaining change rights", async () => {
  access.canViewPriceBook = true;
  const result = await prices.GET(request("mode=document_products"));
  assert.deepEqual((await result.json()).products, [{ id: "product", itemCode: "P-1", name: "Panel" }]);
  assert.equal((await prices.POST(request("", { action: "create" }))).status, 403);
});

test("accounting exports require invoice management and an assigned job", async () => {
  const check = (job, manage) => accounting.requireAccountingJobAccess(access, job, manage, () => team.assignedJob(access, job));
  await assert.rejects(check("job", false), /ACCOUNTING_ACCESS_REQUIRED/);
  access.canViewInvoices = true;
  assert.equal(await check("job", false), "owner");
  await assert.rejects(check("job", true), /ACCOUNTING_ACCESS_REQUIRED/);
  access.canManageInvoices = true;
  await assert.rejects(check("other", true), /JOB_NOT_ASSIGNED/);
  assert.equal(await check("job", true), "owner");
});
