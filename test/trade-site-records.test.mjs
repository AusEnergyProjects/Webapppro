import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import ts from "typescript";
import * as jsx from "react/jsx-runtime";
import * as lifecycle from "../src/lib/asset-lifecycle.mjs";
import * as handover from "../src/lib/trade-handover.mjs";
import { adminJobReadError, rejectAdminJobAccess } from "./helpers/admin-job-read-fixture.mjs";
import { certificateTestDependency } from "./helpers/creditex-training-fixture.mjs";

const access = certificateTestDependency("trade-access-server");
const read = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");
function load(file, modules, formData = FormData) {
  const compiled = ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const out = {};
  Function("require", "exports", "FormData", compiled)(name => { assert.ok(modules[name], name); return modules[name]; }, out, formData);
  return out;
}
function fixture(t) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  for (const migration of ["0016_fair_ultragirl", "0017_brief_timeslip", "0029_busy_deathstrike", "0049_customer_asset_timeline"]) {
    sql.exec(read("drizzle/" + migration + ".sql").replaceAll("--> statement-breakpoint", ""));
  }
  sql.exec(`
    CREATE TABLE trade_work_orders(id, firebase_uid, record_status, work_type, source_type, stage, work_number, title, created_at);
    CREATE TABLE trade_crm_job_details(work_order_id, firebase_uid, crm_customer_id, service_site_id, customer_source, pipeline_stage);
    CREATE TABLE trade_crm_customers(id, firebase_uid, record_status);
    CREATE TABLE trade_crm_service_sites(id, customer_id, firebase_uid, record_status);
    CREATE TABLE trade_crm_job_templates(id, name, title, service_category, task_titles, firebase_uid, record_status);
    CREATE TABLE trade_work_order_events(id, work_order_id, firebase_uid, event_type, summary, created_at);
    INSERT INTO trade_crm_customers VALUES('customer','owner','active');
    INSERT INTO trade_crm_service_sites VALUES('site','customer','owner','active'),('other','customer','owner','active');`);
  for (const [id, source, site, type] of [
    ["this", "trade_owned", "site", "internal"], ["past", "trade_owned", "site", "internal"],
    ["hidden", "platform_private", "site", "internal"], ["other", "trade_owned", "other", "internal"],
    ["lead", "trade_owned", "site", "opportunity"],
  ]) {
    sql.prepare("INSERT INTO trade_work_orders VALUES(?,'owner','active','job',?,'completed',?,?,'2026-01-01')").run(id, type, id, id);
    sql.prepare("INSERT INTO trade_crm_job_details VALUES(?,'owner','customer',?,?,'completed')").run(id, site, source);
    if (id !== "this") sql.prepare(`INSERT INTO trade_installed_assets
      (id,handover_pack_id,work_order_id,firebase_uid,asset_category,brand,model_number,record_status,created_at,updated_at,
        crm_customer_id,service_site_id,review_status,warranty_end)
      VALUES(?,'pack',?,'owner','battery','Battery',?,'active','2026-01-01','2026-01-01','customer',?,'confirmed','2030-06-30')`)
      .run(id + "-item", id, id, site);
  }
  const db = {
    prepare(query) { return { bind(...values) {
      const statement = sql.prepare(query);
      return {
        first: async () => statement.get(...values) || null,
        all: async () => ({ success: true, results: statement.all(...values) }),
        run: async () => statement.run(...values),
      };
    } }; },
    batch: statements => Promise.all(statements.map(statement => statement.all())),
  };
  const modules = {
    "../../../../db": { getD1: () => db },
    "@/lib/admin-server": { adminJson: (data, status = 200) => Response.json(data, { status }), sameOrigin: () => true,
      mfaErrorResponse: adminJobReadError, cleanAdminText: (text, n) => String(text ?? "").trim().slice(0, n) },
    "@/lib/trade-access-server": { ...access, async requireVerifiedTradeAccess(request, options) {
      rejectAdminJobAccess(request);
      assert.deepEqual(options.partnerTypes, ["installer"]);
      const identity = { uid: request.headers.get("actor") || "owner" };
      access.assertTradeOwnerContext(request, identity);
      return { identity };
    } },
    "@/lib/direct-trade-entitlements-server": { accountEntitlements: async uid => ({ features: { business_operations: uid !== "limited" } }) },
    "@/lib/asset-lifecycle.mjs": lifecycle, "@/lib/trade-handover.mjs": handover, "@/lib/trade-recurring-jobs-server": {},
  };
  const route = load("src/app/api/trade-site-records/route.ts", modules);
  const existing = load("src/app/api/trade-asset-lifecycle/route.ts", modules);
  return {
    sql, get: (id = "this", headers = {}) => route.GET(new Request("https://test.example/?workOrderId=" + id, { headers })),
    send: (method, fields) => existing[method](new Request("https://test.example/", { method, body: JSON.stringify({ workOrderId: "past", ...fields }) })),
  };
}

test("only the verified owner can open a direct job's exact site and active customer's records", async t => {
  const { get, sql } = fixture(t);
  for (const [id, headers, code] of [
    ["this", { actor: "staff" }, 404], ["this", { actor: "staff", "X-TLink-Business": "owner" }, 403],
    ["this", { "X-TLink-Admin-Job": "this" }, 403], ["this", { actor: "limited" }, 403],
    ["hidden", {}, 404], ["lead", {}, 404], ["", {}, 400],
  ]) {
    const response = await get(id, headers);
    assert.equal(response.status, code);
    assert.equal((await response.json()).records, undefined);
  }
  const { records } = await (await get("this&siteId=other")).json();
  assert.deepEqual(records.jobs.map(job => job.id), ["past"]);
  assert.deepEqual(records.assets.map(asset => asset.id), ["past-item"]);
  assert.equal(records.assets[0].warranty, "2030-06-30");
  assert.doesNotMatch(JSON.stringify(records), /hidden|lead|other-item|firebase_uid/);
  sql.exec("UPDATE trade_installed_assets SET review_status='pending_review'");
  assert.deepEqual((await (await get()).json()).records.assets, []);
  sql.exec("UPDATE trade_crm_service_sites SET record_status='deleted' WHERE id='site'");
  assert.equal((await get()).status, 404);
});

test("the existing plan, pause, resume and completion actions round-trip against installed equipment from an earlier job", async t => {
  const { get, send } = fixture(t);
  const readRecords = async () => (await (await get()).json()).records;
  const plan = { action: "create_plan", assetId: "past-item", serviceType: "annual_service",
    cadenceMonths: 12, nextDueAt: "2028-02-29", autoCreateEnabled: false, jobLeadDays: 14 };
  assert.equal((await send("POST", plan)).status, 201);
  const [saved] = (await readRecords()).plans;
  assert.equal(saved.auto, false);
  assert.equal(saved.next, "2028-02-29");
  for (const status of ["paused", "active"]) {
    assert.equal((await send("PATCH", { planId: saved.id, status })).status, 200);
    assert.equal((await readRecords()).plans[0].paused, status === "paused");
  }
  assert.equal((await send("POST", { action: "record_service", planId: saved.id, servicedAt: "2028-02-29", summary: "Filter checked" })).status, 201);
  const after = await readRecords();
  assert.equal(after.plans[0].next, "2029-02-28");
  assert.equal(after.events[0].summary, "Filter checked");
  assert.equal((await send("POST", { ...plan, serviceType: "filter_check", autoCreateEnabled: true })).status, 201);
  assert.equal((await readRecords()).plans.find(item => item.serviceType === "filter_check").auto, true);
});

const nodes = (tree, match) => !tree || typeof tree !== "object" ? [] : Array.isArray(tree)
  ? tree.flatMap(item => nodes(item, match))
  : [...(match(tree) ? [tree] : []), ...nodes(tree.props?.children, match)];
const flush = () => new Promise(resolve => setImmediate(resolve));
test("collapsed records do not load and recurring jobs need explicit opt-in on the selected equipment", async t => {
  const f = fixture(t);
  let role = "member";
  const calls = [];
  const request = async (url, init) => {
    calls.push({ url, init });
    if (!init.method) return f.get();
    return f.send(init.method, JSON.parse(init.body));
  };
  let index = 0;
  const state = [], effects = [];
  const { TradeSiteRecords } = load("src/components/TradeSiteRecords.tsx", {
    "./TradeBusinessProvider": { useTradeBusiness: () => ({ role, ownerUid: "owner" }), useTradeBusinessFetch: () => request },
    "./TradeHandoverHistory.module.css": { default: {} },
    "@/lib/asset-lifecycle.mjs": lifecycle, "@/lib/trade-handover.mjs": handover,
    "react/jsx-runtime": jsx,
    react: {
      useState(initial) {
        const i = index++;
        if (!(i in state)) state[i] = initial;
        return [state[i], value => { state[i] = typeof value === "function" ? value(state[i]) : value; }];
      },
      useEffect(fn, deps) {
        const i = index++;
        if (effects[i] && deps.every((dep, j) => dep === effects[i].deps[j])) return;
        effects[i]?.cleanup();
        effects[i] = { deps, cleanup: fn() };
      },
    },
  }, class extends Map { constructor(form) { super(Object.entries(form)); } });
  t.after(() => effects.forEach(effect => effect.cleanup()));
  const viewed = [];
  const props = { user: { uid: "owner", getIdToken: async () => "token" }, workOrderId: "this", onOpenJob: id => viewed.push(id) };
  function render() {
    index = 0;
    const outer = TradeSiteRecords(props);
    const inner = nodes(outer, node => typeof node.type === "function")[0];
    return inner ? inner.type(inner.props) : outer;
  }
  assert.equal(render(), null);
  role = "owner";
  const closed = render();
  assert.equal(calls.length, 0);
  closed.props.onToggle({ currentTarget: { open: true } });
  render();
  await flush();
  const tree = render();
  assert.equal(calls[0].url, "/api/trade-site-records?workOrderId=this");
  assert.equal(calls[0].init.headers.Authorization, "Bearer token");
  nodes(tree, node => node.type === "button" && node.props.children === "Open job")[0].props.onClick();
  assert.deepEqual(viewed, ["past"]);
  const auto = nodes(tree, node => node.props?.name === "auto")[0];
  assert.ok(auto && !auto.props.checked && !auto.props.defaultChecked);
  const form = nodes(tree, node => node.type === "form" && nodes(node, item => item === auto).length)[0];
  const values = { due: "2032-06-12", serviceType: "annual_service", months: "12" };
  form.props.onSubmit({ preventDefault() {}, currentTarget: values });
  await flush();
  assert.deepEqual(JSON.parse(calls[1].init.body), { action: "create_plan", workOrderId: "past", assetId: "past-item",
    serviceType: "annual_service", nextDueAt: "2032-06-12", cadenceMonths: 12, autoCreateEnabled: false, jobLeadDays: 14 });
  assert.equal(calls[1].url, "/api/trade-asset-lifecycle");
  render();
  await flush();
  const refreshed = render();
  const next = nodes(refreshed, node => node.type === "form" && nodes(node, item => item.props?.name === "auto").length)[0];
  assert.equal(nodes(next, node => node.props?.value === "annual_service").length, 0);
  next.props.onSubmit({ preventDefault() {}, currentTarget: { ...values, auto: "on", serviceType: "filter_check" } });
  await flush();
  assert.equal(JSON.parse(calls.at(-1).init.body).autoCreateEnabled, true);
});
