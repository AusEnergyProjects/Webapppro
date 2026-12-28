import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import ts from "typescript";
import { homeAgenda } from "../src/lib/trade-home-dashboard.ts";
import { loadHomeDashboard, loadRecordChecks } from "../src/lib/trade-home-dashboard-server.ts";
import { ReportInputError } from "../src/lib/trade-business-reports.ts";
import { requireAdminJobReadAccess } from "./helpers/admin-job-read-fixture.mjs";

const now = new Date("2026-10-01T03:00:00Z");
const schema = readFileSync(new URL("../db/schema.ts", import.meta.url), "utf8");
const defaultAccess = {
  ownerUid: "owner", actorEmail: "worker@example.test", memberId: "me", businessName: "Test trade", isOwner: false,
  jobScope: "own", scheduleScope: "own", canRunReports: false, canViewInvoices: false,
  canViewQuotes: false, canViewPriceBook: false,
};
function fixture() {
  const database = new DatabaseSync(":memory:");
  const queries = [];
  const tables = ["trade_accounts", "trade_work_orders", "trade_crm_job_details", "trade_crm_service_sites",
    "trade_crm_quick_invoices", "trade_crm_accepted_invoices", "trade_crm_quick_invoice_credits", "trade_crm_quotes",
    "trade_crm_quote_versions", "trade_crm_quote_acceptances", "trade_work_order_events", "trade_crm_accounting_documents",
    "trade_crm_appointments", "trade_team_members", "trade_work_order_tasks", "trade_crm_job_notes", "trade_crm_job_plans",
    "trade_crm_job_plan_requirements", "trade_crm_job_actuals", "trade_crm_commercial_handovers",
    "trade_job_forms", "trade_job_form_removals", "trade_rental_inspections"];
  for (const table of tables) {
    const start = schema.indexOf(`sqliteTable("${table}", {`);
    assert.ok(start >= 0, table);
    const block = schema.slice(start, schema.indexOf("}, (table)", start));
    const columns = [...block.matchAll(/(?:text|integer|real)\("([a-z_]+)"/g)].map(match => match[1]);
    database.exec(`CREATE TABLE ${table} (${columns.map(name => `${name} ${/^can_|cents|revision|minutes/.test(name) ? "INTEGER DEFAULT 0" : "TEXT DEFAULT ''"}`).join(",")})`);
  }
  // These three tables are defined in SQL migrations outside schema.ts.
  database.exec(`CREATE TABLE trade_job_swms (id TEXT, firebase_uid TEXT, work_order_id TEXT, status TEXT);
    CREATE TABLE trade_safety_checks (id TEXT, owner_uid TEXT, work_order_id TEXT, status TEXT);
    CREATE TABLE trade_veu_electrical_assessments (id TEXT, owner_uid TEXT, work_order_id TEXT, status TEXT)`);
  database.exec(readFileSync(new URL('../drizzle/0231_trade_crews.sql', import.meta.url), 'utf8'));
  const insert = (table, values) => database.prepare(`INSERT INTO ${table} (${Object.keys(values).join(",")}) VALUES (${Object.keys(values).map(() => "?").join(",")})`).run(...Object.values(values));
  insert("trade_accounts", { firebase_uid: "owner", address_state: "VIC" });
  const job = (id, values = {}, detail = {}) => {
    insert("trade_work_orders", { id, firebase_uid: "owner", partner_type: "installer", record_status: "active", source_type: "internal",
      work_number: `TLJ-${id}`, title: `Job ${id}`, assignee_member_id: "me", stage: "backlog", service_category: "hot-water", created_at: "2026-10-01T00:00:00Z", ...values });
    insert("trade_crm_job_details", { id: `d-${id}`, firebase_uid: values.firebase_uid || "owner", work_order_id: id,
      customer_source: "trade_owned", invoice_status: "not_started", ...detail });
  };
  const visit = (id, jobId, startsAt = "2026-10-01T09:00", values = {}) => insert("trade_crm_appointments", {
    id, firebase_uid: "owner", work_order_id: jobId, title: `Visit ${id}`, assignee_member_id: "me", assignee_label: "Worker",
    status: "scheduled", starts_at: startsAt, ends_at: startsAt.slice(0, 10) + "T10:00", ...values,
  });
  const task = (id, jobId, values = {}) => insert("trade_work_order_tasks", {
    id, firebase_uid: "owner", work_order_id: jobId, title: `Task ${id}`, status: "pending", due_at: "2026-09-30", ...values,
  });
  const issue = (id, jobId, values = {}) => insert("trade_crm_job_notes", {
    id, firebase_uid: "owner", work_order_id: jobId, body: `Issue ${id}`, note_type: "issue", issue_status: "open", created_at: "2026-10-01", ...values,
  });
  const invoice = (id, jobId, values = {}) => insert("trade_crm_quick_invoices", {
    id, work_order_id: jobId, firebase_uid: "owner", status: "issued", currency: "AUD", sent_at: "2026-10-01T00:00:00Z",
    total_cents: 11000, tax_cents: 1000, due_at: "2026-09-30", ...values,
  });
  const quote = (jobId, options = {}) => {
    const ownerUid = options.ownerUid || "owner";
    const customerId = options.customerId || `customer-${jobId}`;
    const quoteId = `quote-${jobId}`;
    const versionId = `version-${jobId}`;
    insert("trade_crm_quotes", { id: quoteId, work_order_id: jobId, firebase_uid: ownerUid,
      crm_customer_id: customerId, status: "accepted", current_version_number: 1, ...options.quote });
    insert("trade_crm_quote_versions", { id: versionId, quote_id: quoteId, firebase_uid: ownerUid,
      version_number: 1, status: "accepted", ...options.version });
    if (options.acceptance !== false) insert("trade_crm_quote_acceptances", { id: `acceptance-${jobId}`,
      quote_id: quoteId, quote_version_id: versionId, work_order_id: jobId, firebase_uid: ownerUid,
      crm_customer_id: customerId, decision: "accepted", ...options.acceptance });
  };
  const prepare = (sql, values = []) => ({ sql, values, bind: (...args) => prepare(sql, args),
    first: async () => { queries.push(sql); return database.prepare(sql).get(...values) || null; },
    all: async () => { queries.push(sql); return { results: database.prepare(sql).all(...values) }; } });
  const db = { prepare, async batch(statements) {
    return statements.map(statement => { queries.push(statement.sql); return { results: database.prepare(statement.sql).all(...statement.values) }; });
  } };
  return { database, db, queries, insert, job, visit, task, issue, invoice, quote,
    home: (permissions = {}, query = {}, date = now) => loadHomeDashboard(db, "owner", { ...defaultAccess, ...permissions }, new URLSearchParams(query), "VIC", date) };
}

test("record checks group one job across services and clear as the original records change", async t => {
  const f = fixture(); t.after(() => f.database.close());
  f.job("work", { stage: "in_progress" }, { crm_customer_id: "customer-work", quote_status: "issued" });
  f.quote("work", { quote: { status: "issued" }, version: { status: "issued", valid_until: "2026-10-01" }, acceptance: false });
  f.visit("earlier", "work", "2026-09-28T09:00");
  f.visit("latest", "work", "2026-09-30T09:00");
  f.visit("tomorrow", "work", "2026-10-02T09:00");
  for (const id of ["open", "complete", "removed", "foreign"]) f.insert("trade_job_forms", {
    id, work_order_id: "work", firebase_uid: id === "foreign" ? "other" : "owner",
    status: id === "complete" ? "complete" : "draft", answers: "Private field answers",
  });
  f.insert("trade_job_form_removals", { owner_uid: "owner", work_order_id: "work", form_key: "business:removed" });
  const check = async permissions => (await f.home(permissions)).recordChecks;
  const item = { job: { id: "work", title: "Job work", workNumber: "TLJ-work", protected: false },
    pastBooking: "2026-09-30", unfinishedForms: 1, quoteUntil: "2026-10-01" };
  assert.deepEqual(await check({ isOwner: true }), { total: 1, items: [item] });
  for (const permissions of [{}, { canViewFieldEvidence: true }, { canManageFieldEvidence: true }, { canRunReports: true }]) {
    assert.deepEqual(await check(permissions), { total: 0, items: [] });
  }
  assert.deepEqual((await check({ canRescheduleJobs: true })).items, [{ ...item, unfinishedForms: 0, quoteUntil: "" }]);
  assert.deepEqual((await check({ canViewQuotes: true })).items, [{ ...item, unfinishedForms: 0, pastBooking: "" }]);
  assert.deepEqual((await check({ canViewFieldEvidence: true, canManageFieldEvidence: true })).items, [{ ...item, quoteUntil: "", pastBooking: "" }]);
  f.database.exec("UPDATE trade_crm_appointments SET status='completed' WHERE id='latest'");
  assert.equal((await check({ isOwner: true })).items[0].pastBooking, "2026-09-28");
  f.database.exec(`UPDATE trade_crm_appointments SET status='cancelled' WHERE id='earlier';
    UPDATE trade_job_forms SET status='complete' WHERE id='open';
    UPDATE trade_crm_quotes SET status='accepted'`);
  assert.deepEqual(await check({ isOwner: true }), { total: 0, items: [] });
});

test("job paperwork counts open drafts across services without counting removed, submitted or signed records", async t => {
  const f = fixture(); t.after(() => f.database.close());
  f.job("site", { stage: "in_progress" });
  for (const [table, owner, statuses] of [
    ["trade_safety_checks", "owner_uid", ["draft", "complete", "draft"]],
    ["trade_veu_electrical_assessments", "owner_uid", ["draft"]],
    ["trade_job_swms", "firebase_uid", ["draft"]],
    ["trade_rental_inspections", "firebase_uid", ["in_progress"]],
  ]) {
    for (const [index, status] of statuses.entries()) f.insert(table, { id: String(index), work_order_id: "site", [owner]: "owner", status });
    f.insert(table, { id: "other", work_order_id: "site", [owner]: "other", status: "draft" });
  }
  f.insert("trade_job_form_removals", { owner_uid: "owner", work_order_id: "site", form_key: "safety:2" });
  const check = async () => (await f.home({ isOwner: true })).recordChecks;
  assert.equal((await check()).items[0].unfinishedForms, 4);
  f.database.exec(`UPDATE trade_safety_checks SET status='complete' WHERE id='0';
    UPDATE trade_veu_electrical_assessments SET status='complete' WHERE id='0';
    UPDATE trade_job_swms SET status='complete' WHERE id='0';
    UPDATE trade_rental_inspections SET status='submitted' WHERE id='0'`);
  assert.deepEqual(await check(), { total: 0, items: [] });
});

test("record checks respect job, crew, schedule and business boundaries, overnight bookings and local midnight", async t => {
  const f = fixture(); t.after(() => f.database.close());
  for (const [id, work, detail, visit] of [
    ["own"], ["crew", {}, {}, { assignee_member_id: "teammate" }], ["other", {}, {}, { assignee_member_id: "outsider" }],
    ["overlap", {}, {}, { ends_at: "2026-10-02T01:00" }], ["complete", {}, {}, { status: "completed" }],
    ["cancelled", {}, {}, { status: "cancelled" }], ["private", {}, { customer_source: "platform_private" }],
    ["protected", { source_type: "opportunity" }], ["lost", {}, { pipeline_stage: "lost" }],
    ["imported", { stage: "imported" }], ["archived", { record_status: "archived" }], ["done", { stage: "completed" }],
    ["foreign", { firebase_uid: "foreign" }, {}, { firebase_uid: "foreign" }],
    ["unassigned", { assignee_member_id: "other" }, {}, { assignee_member_id: "other" }],
  ]) {
    f.job(id, work, detail); f.visit(id, id, "2026-10-01T09:00", visit);
  }
  const ids = async (permissions, at = "2026-10-01T14:01:00Z") =>
    (await f.home({ canRescheduleJobs: true, ...permissions }, {}, new Date(at))).recordChecks.items.map(row => row.job.id);
  assert.deepEqual(await ids({ isOwner: true }, "2026-10-01T13:59:00Z"), []);
  assert.deepEqual(await ids({}), ["own"]);
  assert.deepEqual(await ids({ jobScope: "team", scheduleScope: "team", crewId: "crew", crewMemberIds: ["me", "teammate"] }), ["crew", "own"]);
  assert.deepEqual(await ids({ scheduleScope: "team" }), ["crew", "other", "own"]);
  assert.deepEqual(await ids({ isOwner: true }), ["crew", "other", "own", "unassigned"]);
});

test("record checks use the current issued quote for the same customer within a week of its valid-until date", async t => {
  const f = fixture(); t.after(() => f.database.close());
  for (const [id, valid_until, quote, version] of [
    ["edge1", "2026-09-24"], ["edge2", "2026-10-08"], ["today", "2026-10-01"], ["older", "2026-09-23"],
    ["future", "2026-10-09"], ["missing", ""], ["invalid", "2026-09-31"], ["old-version", "2026-10-01", { current_version_number: 2 }],
    ["draft", "2026-10-01", { status: "draft" }], ["declined", "2026-10-01", {}, { status: "declined" }],
    ["customer", "2026-10-01", { crm_customer_id: "different" }], ["owner", "2026-10-01", { firebase_uid: "other" }],
  ]) {
    f.job(id, {}, { crm_customer_id: "customer-" + id, quote_status: "issued" });
    f.quote(id, { quote: { status: "issued", ...quote }, version: { status: "issued", valid_until, ...version }, acceptance: false });
  }
  const result = await f.home({ canViewQuotes: true }, { period: "last_quarter" });
  assert.deepEqual(result.recordChecks.items.map(row => row.job.id), ["today", "edge1", "edge2"]);
  assert.equal(result.financial, null);
});

test("record check totals cover all open jobs and cap only the job preview", async t => {
  const f = fixture(); t.after(() => f.database.close());
  for (let i = 0; i < 15; i++) {
    const id = String(i);
    f.job(id, { stage: i === 14 ? "backlog" : "in_progress" });
    f.insert("trade_job_forms", { id, work_order_id: id, firebase_uid: "owner", status: "draft" });
  }
  const result = await f.home({ canViewFieldEvidence: true, canManageFieldEvidence: true });
  assert.equal(result.recordChecks.total, 14);
  assert.equal(result.recordChecks.items.length, 12);
  const access = { ...defaultAccess, canViewFieldEvidence: true, canManageFieldEvidence: true };
  const tail = await loadRecordChecks(f.db, "owner", access, 12, "VIC", now);
  assert.equal(tail.total, 14);
  assert.equal(tail.items.length, 2);
  assert.equal(new Set([...result.recordChecks.items, ...tail.items].map(row => row.job.id)).size, 14);
  assert.deepEqual(await loadRecordChecks(f.db, "owner", defaultAccess, 12, "VIC", now), { total: 0, items: [] });
  assert.deepEqual(await loadRecordChecks(f.db, "other", access, 12, "VIC", now), { total: 0, items: [] });
});

test("dispatch attention uses the appointment assignment and respects own schedule visibility", async t => {
  const f = fixture(); t.after(() => f.database.close());
  f.job("booked");
  f.visit("empty", "booked", undefined, { assignee_member_id: "", assignee_label: "" });
  f.visit("label", "booked", undefined, { assignee_member_id: "", assignee_label: "Contractor" });
  f.visit("id", "booked", undefined, { assignee_member_id: "me", assignee_label: "" });
  const all = await f.home({ scheduleScope: "team", jobScope: "team" });
  assert.deepEqual(all.upcomingAppointments.filter(row => row.unassigned).map(row => row.id), ["empty"]);
  assert.deepEqual((await f.home()).upcomingAppointments.map(row => row.id), ["id"]);
});

test("operational Home is available without reports and scopes counts, previews and collaborator assignments", async t => {
  const f = fixture(); t.after(() => f.database.close());
  f.job("lead"); f.visit("lead-mine", "lead"); f.visit("lead-other", "lead", undefined, { assignee_member_id: "other" });
  f.job("collaborator", { assignee_member_id: "other" }); f.visit("collaborator-mine", "collaborator");
  f.job("unrelated", { assignee_member_id: "other" }); f.visit("unrelated-other", "unrelated", undefined, { assignee_member_id: "other" });
  f.job("cancelled-assignment", { assignee_member_id: "other" }); f.visit("cancelled", "cancelled-assignment", undefined, { status: "cancelled" });
  f.job("foreign-assignment", { assignee_member_id: "other" }); f.visit("foreign-binding", "foreign-assignment", undefined, { firebase_uid: "another-owner" });
  f.job("foreign", { firebase_uid: "another-owner" }); f.visit("foreign", "foreign", undefined, { firebase_uid: "another-owner" });
  f.job("archived", { record_status: "archived" }); f.visit("archived", "archived");
  f.job("distributor", { partner_type: "distributor" }); f.visit("distributor", "distributor");
  for (const id of ["lead", "collaborator", "unrelated", "cancelled-assignment", "foreign-assignment", "foreign", "archived", "distributor"]) {
    f.task(`task-${id}`, id); f.issue(`issue-${id}`, id);
  }
  f.task("foreign-child", "lead", { firebase_uid: "another-owner" });
  f.issue("foreign-child", "lead", { firebase_uid: "another-owner" });
  const result = await f.home();
  assert.equal(result.financial, null);
  assert.equal(result.metrics.openJobs, 2);
  assert.equal(result.metrics.todayJobs, 2); assert.equal(result.metrics.todayVisits, 2);
  assert.equal(result.metrics.overdueTasks, 2); assert.equal(result.metrics.openIssues, 2);
  assert.deepEqual(result.upcomingAppointments.map(item => item.id).sort(), ["collaborator-mine", "lead-mine"]);
  assert.deepEqual(result.overdueTasks.map(item => item.job.id).sort(), ["collaborator", "lead"]);
  assert.equal(f.queries.some(sql => sql.includes("native_invoices")), false, "Staff Home never loads financial sources without authority");
});

test("jobScope and scheduleScope restrict independent dimensions of Home", async t => {
  const f = fixture(); t.after(() => f.database.close());
  f.job("one"); f.visit("own", "one"); f.visit("colleague", "one", undefined, { assignee_member_id: "other" });
  f.job("two", { assignee_member_id: "other" }); f.visit("unrelated", "two", undefined, { assignee_member_id: "other" });
  const ownJobsTeamSchedule = await f.home({ scheduleScope: "team" });
  assert.equal(ownJobsTeamSchedule.metrics.openJobs, 1); assert.equal(ownJobsTeamSchedule.metrics.todayVisits, 2);
  const teamJobsOwnSchedule = await f.home({ jobScope: "team" });
  assert.equal(teamJobsOwnSchedule.metrics.openJobs, 2); assert.equal(teamJobsOwnSchedule.metrics.todayVisits, 1);
  const owner = await f.home({ isOwner: true });
  assert.equal(owner.metrics.openJobs, 2); assert.equal(owner.metrics.todayVisits, 3);
});

test('crew Home aggregates crew jobs and visits without exposing other crews or their visits on shared jobs', async t => {
  const f = fixture(); t.after(() => f.database.close());
  for (const member of ['me','teammate','other']) f.insert('trade_team_members', {
    id: member, owner_uid: 'owner', member_uid: `${member}-user`, status: 'active',
  });
  f.insert('trade_crews', { id: 'crew', owner_uid: 'owner', name: 'Crew', lead_member_id: 'me', created_at: 'now', updated_at: 'now' });
  for (const member of ['me','teammate']) f.insert('trade_crew_members', { owner_uid: 'owner', crew_id: 'crew', member_id: member, created_at: 'now' });
  f.job('mine'); f.visit('mine', 'mine');
  f.job('crew-job', { assignee_member_id: 'teammate' }); f.visit('crew-visit', 'crew-job', undefined, { assignee_member_id: 'teammate' });
  f.visit('outside-shared', 'crew-job', undefined, { assignee_member_id: 'other' });
  f.job('outside-job', { assignee_member_id: 'other' }); f.visit('outside-visit', 'outside-job', undefined, { assignee_member_id: 'other' });
  f.job('unassigned', { assignee_member_id: '' });
  const access = { crewId: 'crew', crewLead: true, crewMemberIds: ['me','teammate'] };
  const lead = await f.home(access);
  assert.equal(lead.metrics.openJobs, 2); assert.equal(lead.metrics.todayVisits, 2);
  assert.deepEqual(lead.upcomingAppointments.map(item => item.id).sort(), ['crew-visit','mine']);
  const worker = await f.home({ ...access, memberId: 'teammate', crewLead: false, crewMemberIds: ['teammate'] });
  assert.equal(worker.metrics.openJobs, 1); assert.equal(worker.metrics.todayVisits, 1);
  assert.deepEqual(worker.upcomingAppointments.map(item => item.id), ['crew-visit']);
  f.database.prepare("DELETE FROM trade_crew_members WHERE member_id='teammate'").run();
  const removed = await f.home({ ...access, crewMemberIds: ['me'] });
  assert.equal(removed.metrics.openJobs, 1); assert.equal(removed.metrics.todayVisits, 1);
});

test("weekly outlook starts this Monday, counts distinct jobs separately from visits, and keeps completed visits", async t => {
  const f = fixture(); t.after(() => f.database.close());
  f.job("one"); f.job("two");
  f.visit("last-week", "one", "2026-09-27T09:00");
  f.visit("this-monday", "one", "2026-09-28T09:00", { status: "completed" });
  f.visit("today", "one"); f.visit("this-sunday", "one", "2026-10-04T09:00");
  f.visit("next-monday", "one", "2026-10-05T09:00");
  f.visit("next-second", "two", "2026-10-07T09:00", { ends_at: "" });
  f.visit("third-week", "two", "2026-10-12T09:00"); f.visit("fourth-week", "two", "2026-10-25T09:00");
  f.visit("outside-outlook", "two", "2026-10-26T09:00");
  f.visit("cancelled", "one", undefined, { status: "cancelled" }); f.visit("imported", "one", undefined, { status: "imported" });
  const result = await f.home();
  assert.equal(result.today, "2026-10-01"); assert.equal(result.timeZone, "Australia/Melbourne");
  assert.deepEqual(result.workload.map(week => [week.weekStart, week.weekEnd, week.jobs, week.visits]), [
    ["2026-09-28", "2026-10-04", 1, 3], ["2026-10-05", "2026-10-11", 2, 2],
    ["2026-10-12", "2026-10-18", 1, 1], ["2026-10-19", "2026-10-25", 1, 1],
  ]);
  assert.equal(result.metrics.thisWeekJobs, 1); assert.equal(result.metrics.thisWeekVisits, 3);
  assert.equal(result.metrics.nextWeekJobs, 2); assert.equal(result.metrics.nextWeekVisits, 2);
  assert.equal(result.workload[0].bookedMinutes, 180); assert.equal(result.workload[1].missingDurations, 1);
  assert.ok(!result.upcomingAppointments.some(item => item.status === "completed"));
});

test("full Home aggregates are not capped by previews and ignore invalid or undated task and visit dates", async t => {
  const f = fixture(); t.after(() => f.database.close());
  for (let index = 0; index < 75; index++) {
    const id = String(index); f.job(id); f.visit(`v-${id}`, id); f.task(`t-${id}`, id); f.issue(`n-${id}`, id);
  }
  f.task("no-date", "0", { due_at: "" }); f.task("bad-date", "0", { due_at: "bad" });
  f.task("today", "0", { due_at: "2026-10-01" }); f.task("done", "0", { status: "done" });
  f.visit("bad-date", "0", "bad"); f.visit("no-date", "0", "");
  const result = await f.home();
  assert.equal(result.metrics.openJobs, 75); assert.equal(result.metrics.overdueTasks, 75);
  assert.equal(result.metrics.openIssues, 75); assert.equal(result.workload[0].jobs, 75); assert.equal(result.workload[0].visits, 75);
  assert.equal(result.upcomingAppointments.length, 6); assert.equal(result.overdueTasks.length, 5); assert.equal(result.openIssues.length, 5);
  assert.equal(result.metrics.awaitingSchedule, 0); assert.equal(result.metrics.todayJobs, 75); assert.equal(result.metrics.todayVisits, 75);
});

test("scheduling attention requires accepted or explicitly approved work, not a quote awaiting response", async t => {
  const cases = [
    { name: "new enquiry", pipeline: "enquiry", expected: 0 },
    { name: "qualifying", pipeline: "qualifying", expected: 0 },
    { name: "quoting", pipeline: "quoting", expected: 0 },
    { name: "ready work-board label only", stage: "ready", pipeline: "enquiry", expected: 0 },
    { name: "scheduled work-board label only", stage: "scheduled", pipeline: "quoting", expected: 0 },
    { name: "explicitly approved without a quote", pipeline: "approved", expected: 1 },
    { name: "approved return visit", stage: "scheduled", pipeline: "scheduled", expected: 1 },
    { name: "started follow-on work", stage: "in_progress", pipeline: "in_progress", expected: 1 },
    { name: "approved label with draft quote", pipeline: "approved", quoteStatus: "draft", quote: { quote: { status: "draft" }, version: { status: "draft" }, acceptance: false }, expected: 0 },
    { name: "approved label with unanswered quote", pipeline: "approved", quoteStatus: "issued", quote: { quote: { status: "issued" }, version: { status: "issued" }, acceptance: false }, expected: 0 },
    { name: "sent quote without response", pipeline: "scheduled", quoteStatus: "sent", expected: 0 },
    { name: "declined quote", pipeline: "approved", quoteStatus: "declined", expected: 0 },
    { name: "accepted quote still on enquiry board", pipeline: "enquiry", quoteStatus: "accepted", quote: {}, expected: 1 },
    { name: "accepted quote still on quoting board", pipeline: "quoting", quoteStatus: "accepted", quote: {}, expected: 1 },
    { name: "CRM accepted label without acceptance", pipeline: "approved", quoteStatus: "accepted", quote: { acceptance: false }, expected: 0 },
    { name: "new draft after accepted version", pipeline: "approved", quoteStatus: "accepted", quote: { quote: { current_version_number: 2 } }, expected: 0 },
    { name: "current version is not accepted", pipeline: "approved", quoteStatus: "accepted", quote: { version: { status: "issued" } }, expected: 0 },
    { name: "completed work", stage: "completed", pipeline: "approved", quoteStatus: "accepted", quote: {}, expected: 0 },
    { name: "cancelled work", stage: "cancelled", pipeline: "approved", expected: 0 },
    { name: "imported work", stage: "imported", pipeline: "approved", expected: 0 },
    { name: "imported pipeline", pipeline: "imported", quoteStatus: "accepted", quote: {}, expected: 0 },
    { name: "complete pipeline", pipeline: "complete", quoteStatus: "accepted", quote: {}, expected: 0 },
    { name: "invoiced pipeline", pipeline: "invoiced", quoteStatus: "accepted", quote: {}, expected: 0 },
    { name: "paid pipeline", pipeline: "paid", quoteStatus: "accepted", quote: {}, expected: 0 },
    { name: "lost pipeline", pipeline: "lost", quoteStatus: "accepted", quote: {}, expected: 0 },
    { name: "archived work", pipeline: "approved", recordStatus: "archived", expected: 0 },
  ];
  for (const item of cases) await t.test(item.name, async () => {
    const f = fixture();
    try {
      f.job("one", { stage: item.stage || "backlog", record_status: item.recordStatus || "active" }, {
        crm_customer_id: "customer-one", pipeline_stage: item.pipeline, quote_status: item.quoteStatus || "not_started",
      });
      if (item.quote) f.quote("one", item.quote);
      assert.equal((await f.home()).metrics.awaitingSchedule, item.expected);
    } finally { f.database.close(); }
  });
});

test("released public leads require the accepted current quote for the same owner, job and customer", async t => {
  const cases = [
    { name: "accepted current quote", expected: 1 },
    { name: "arbitrary approved board stage", quoteStatus: "not_started", quote: false, expected: 0 },
    { name: "manual accepted label only", quote: false, expected: 0 },
    { name: "unanswered quote", quote: { quote: { status: "issued" }, version: { status: "issued" }, acceptance: false }, expected: 0 },
    { name: "superseded acceptance", quote: { quote: { current_version_number: 2 } }, expected: 0 },
    { name: "foreign quote owner", quote: { ownerUid: "foreign" }, expected: 0 },
    { name: "foreign acceptance owner", quote: { acceptance: { firebase_uid: "foreign" } }, expected: 0 },
    { name: "other job acceptance", quote: { acceptance: { work_order_id: "other-job" } }, expected: 0 },
    { name: "other customer acceptance", quote: { acceptance: { crm_customer_id: "other-customer" } }, expected: 0 },
    { name: "old customer quote", quote: { customerId: "previous-customer" }, expected: 0 },
    { name: "declined acceptance", quote: { acceptance: { decision: "declined" } }, expected: 0 },
  ];
  for (const item of cases) await t.test(item.name, async () => {
    const f = fixture();
    try {
      f.job("one", { source_type: "public_lead" }, { customer_source: "public_lead_released",
        crm_customer_id: "customer-one", pipeline_stage: "approved", quote_status: item.quoteStatus || "accepted" });
      if (item.quote !== false) f.quote("one", item.quote);
      assert.equal((await f.home()).metrics.awaitingSchedule, item.expected);
    } finally { f.database.close(); }
  });
});

test("future visits suppress approved-work suggestions; intentional enquiry visits remain on Home", async t => {
  const f = fixture(); t.after(() => f.database.close());
  for (const id of ["approved", "follow-on", "invalid", "cancelled-visit"]) {
    f.job(id, {}, { pipeline_stage: "approved" });
  }
  f.visit("future-other-worker", "approved", "2026-10-02T09:00", { assignee_member_id: "other" });
  f.visit("finished-visit", "follow-on", "2026-09-30T09:00", { status: "completed" });
  f.visit("invalid", "invalid", "bad");
  f.visit("cancelled", "cancelled-visit", undefined, { status: "cancelled" });
  f.job("quote-visit", {}, { pipeline_stage: "quoting", quote_status: "issued" });
  f.visit("intentional-quote-visit", "quote-visit", undefined, { appointment_type: "site_visit" });
  const result = await f.home();
  assert.equal(result.metrics.awaitingSchedule, 3);
  assert.equal(result.metrics.openJobs, 5, "Sales jobs still belong in the open-jobs total");
  assert.equal(result.metrics.todayVisits, 1);
  assert.equal(result.metrics.thisWeekVisits, 2);
  assert.deepEqual(result.upcomingAppointments.map(item => item.id), ["intentional-quote-visit"]);
});

test("lost jobs leave operational attention and workload even with lingering records, while finance remains intact", async t => {
  const f = fixture(); t.after(() => f.database.close());
  f.job("active", {}, { pipeline_stage: "approved" });
  f.task("active", "active"); f.issue("active", "active"); f.visit("active", "active");
  for (const stage of ["backlog", "blocked", "cancelled"]) {
    f.job(`lost-${stage}`, { stage }, { pipeline_stage: "lost" });
    f.task(`lost-${stage}`, `lost-${stage}`); f.issue(`lost-${stage}`, `lost-${stage}`);
    f.visit(`lost-${stage}`, `lost-${stage}`); f.invoice(`lost-${stage}`, `lost-${stage}`);
  }
  const result = await f.home({ canRunReports: true, canViewInvoices: true });
  assert.equal(result.metrics.openJobs, 1); assert.equal(result.metrics.waitingJobs, 0);
  assert.equal(result.metrics.awaitingSchedule, 0); assert.equal(result.metrics.overdueTasks, 1); assert.equal(result.metrics.openIssues, 1);
  assert.equal(result.metrics.todayJobs, 1); assert.equal(result.metrics.todayVisits, 1);
  assert.deepEqual(result.workStages, { backlog: 1 });
  assert.equal(result.workload[0].jobs, 1); assert.equal(result.workload[0].visits, 1);
  for (const items of [result.upcomingAppointments, result.overdueTasks, result.openIssues]) {
    assert.deepEqual(items.map(item => item.job.id), ["active"]);
  }
  assert.equal(result.financial.current.invoicedCents, 30000);
  assert.equal(result.financial.receivables.outstandingCents, 33000);
});

test("imported, archived and cancelled work does not become operational work; protected previews redact free text", async t => {
  const f = fixture(); t.after(() => f.database.close());
  f.job("protected", { title: "Private customer name", source_type: "opportunity" });
  f.visit("private", "protected", undefined, { title: "Private property address", notes: "Private access code" });
  f.task("private", "protected", { title: "Private tenant details" }); f.issue("private", "protected", { body: "Private phone number" });
  f.job("platform", { title: "Platform private name" }, { customer_source: "platform_private" }); f.issue("platform", "platform", { body: "Platform private address" });
  for (const stage of ["imported", "completed", "cancelled"]) {
    f.job(stage, { stage }); f.task(stage, stage); if (stage !== "completed") f.issue(stage, stage);
  }
  const result = await f.home();
  assert.equal(result.metrics.openJobs, 2); assert.equal(result.metrics.overdueTasks, 1);
  assert.deepEqual(result.workStages, { backlog: 2 });
  assert.equal(result.upcomingAppointments[0].title, "Scheduled work");
  assert.equal(result.upcomingAppointments[0].job.title, "Protected job");
  assert.equal(result.upcomingAppointments[0].job.protected, true);
  assert.equal(result.overdueTasks[0].title, "Assigned task");
  assert.ok(result.openIssues.every(item => item.body === "Protected job issue"));
  assert.doesNotMatch(JSON.stringify(result), /Private customer|Private property|Private access|Private tenant|Private phone|Platform private/);
});

test("finance requires reports plus invoice access, with separate recorded-cost authority and canonical values", async t => {
  const f = fixture(); t.after(() => f.database.close());
  f.job("one", {}, { paid_value_cents: 2000 }); f.invoice("one", "one");
  f.insert("trade_crm_quick_invoice_credits", { id: "credit", firebase_uid: "owner", work_order_id: "one", invoice_id: "one",
    status: "issued", created_at: "2026-10-01T01:00:00Z", total_cents: 2200, tax_cents: 200 });
  for (const permissions of [{}, { canRunReports: true }, { canViewInvoices: true }]) assert.equal((await f.home(permissions)).financial, null);
  const allowed = { canRunReports: true, canViewInvoices: true };
  const report = (await f.home(allowed)).financial;
  assert.equal(report.period.preset, "monthly"); assert.equal(report.current.invoicedCents, 8000);
  assert.equal(report.receivables.outstandingCents, 6800); assert.equal(report.receivables.paidCents, 2000);
  assert.deepEqual(report.recordedGst, { invoiceGstCents: 1000, creditGstCents: 200, netGstCents: 800 });
  assert.equal(report.profitability, null); assert.equal(report.current.wonCents, null);
  assert.ok((await f.home({ ...allowed, canViewPriceBook: true })).financial.profitability);
  for (const period of ["weekly", "monthly", "quarterly", "fytd"]) assert.equal((await f.home(allowed, { period })).financial.period.preset, period);
});

test("the local agenda keeps active work ahead of stale bookings across the daylight saving change", async t => {
  const f = fixture(); t.after(() => f.database.close());
  f.job("one");
  f.visit("finished", "one", "2026-10-05T06:00", { status: "completed" });
  f.visit("past", "one", "2026-10-05T07:00", { ends_at: "2026-10-05T08:00" });
  f.visit("meeting", "one", "2026-10-05T08:30", { ends_at: "2026-10-05T09:00", appointment_type: "phone_call" });
  f.visit("later", "one", "2026-10-05T09:00");
  f.visit("tomorrow", "one", "2026-10-06T09:00");
  const agenda = async at => homeAgenda(await f.home({}, {}, new Date(at))).map(row => [row.visit.id, row.label]);
  assert.deepEqual(await agenda("2026-10-04T21:30:00Z"), [
    ["meeting", "Scheduled now"], ["later", "Next"], ["past", "Earlier today"],
  ]);
  assert.deepEqual(await agenda("2026-10-04T23:00:00Z"), [
    ["tomorrow", "Next"], ["past", "Earlier today"], ["meeting", "Earlier today"], ["later", "Earlier today"],
  ]);
});

test("local dates roll through DST and invalid report periods fail before querying", async t => {
  const f = fixture(); t.after(() => f.database.close());
  assert.equal((await f.home({}, {}, new Date("2026-10-04T13:30:00Z"))).today, "2026-10-05");
  const before = f.queries.length;
  for (const params of [{ period: "nope" }, { anchor: "2099-01-01" }, { period: "custom", from: "2026-10-02", to: "2026-10-01" }, { period: "custom" }]) {
    await assert.rejects(() => f.home({}, params), ReportInputError);
  }
  assert.equal(f.queries.length, before);
});

test("last revenue periods include whole calendars, leap days, year rollovers and business-local boundaries", async t => {
  const f = fixture(); t.after(() => f.database.close());
  const cases = [
    { period: "last_week", now: "2026-01-01T01:00:00Z", start: "2025-12-22", end: "2025-12-28", previousStart: "2025-12-15", previousEnd: "2025-12-21" },
    { period: "last_month", now: "2024-02-29T13:30:00Z", start: "2024-02-01", end: "2024-02-29", previousStart: "2024-01-01", previousEnd: "2024-01-31", startUtc: "2024-01-31T13:00:00.000Z", endUtc: "2024-02-29T13:00:00.000Z" },
    { period: "last_month", now: "2026-01-01T01:00:00Z", start: "2025-12-01", end: "2025-12-31", previousStart: "2025-11-01", previousEnd: "2025-11-30" },
    { period: "last_quarter", now: "2026-01-01T01:00:00Z", start: "2025-10-01", end: "2025-12-31", previousStart: "2025-07-01", previousEnd: "2025-09-30" },
    { period: "last_financial_year", now: "2026-06-30T13:30:00Z", start: "2024-07-01", end: "2025-06-30", previousStart: "2023-07-01", previousEnd: "2024-06-30" },
    { period: "last_financial_year", now: "2026-06-30T14:30:00Z", start: "2025-07-01", end: "2026-06-30", previousStart: "2024-07-01", previousEnd: "2025-06-30" },
    { period: "last_week", now: "2026-10-04T13:30:00Z", start: "2026-09-28", end: "2026-10-04", previousStart: "2026-09-21", previousEnd: "2026-09-27", startUtc: "2026-09-27T14:00:00.000Z", endUtc: "2026-10-04T13:00:00.000Z" },
  ];
  for (const item of cases) await t.test(`${item.period} at ${item.now}`, async () => {
    const result = await loadHomeDashboard(f.db, "owner", { ...defaultAccess, canRunReports: true, canViewInvoices: true }, new URLSearchParams({ period: item.period }), "NSW", new Date(item.now));
    const period = result.financial.period;
    assert.deepEqual([period.start, period.end, period.previous.start, period.previous.end], [item.start, item.end, item.previousStart, item.previousEnd]);
    if (item.startUtc) assert.deepEqual([period.startUtc, period.endUtc], [item.startUtc, item.endUtc]);
    assert.equal(period.timeZone, "Australia/Sydney");
    assert.equal(result.today, period.today);
  });
});

test("last-month revenue uses issued dates and leaves current workload and current outstanding balances intact", async t => {
  const f = fixture(); t.after(() => f.database.close());
  for (const [id, sentAt, total] of [
    ["previous", "2026-08-31T13:59:59Z", 22000], ["first", "2026-08-31T14:00:00Z", 11000],
    ["last", "2026-09-30T13:59:59Z", 33000], ["current", "2026-09-30T14:00:00Z", 44000],
  ]) { f.job(id); f.invoice(id, id, { sent_at: sentAt, total_cents: total, tax_cents: total / 11 }); }
  f.visit("today", "current");
  const params = new URLSearchParams({ period: "last_month" });
  const result = await loadHomeDashboard(f.db, "owner", { ...defaultAccess, canRunReports: true, canViewInvoices: true }, params, "NSW", now);
  assert.equal(result.financial.current.invoicedCents, 40000);
  assert.equal(result.financial.previous.invoicedCents, 20000);
  assert.equal(result.financial.recordedGst.netGstCents, 4000);
  assert.equal(result.financial.receivables.outstandingCents, 110000);
  assert.equal(result.metrics.todayVisits, 1); assert.equal(result.today, "2026-10-01");
  assert.equal(result.workload[0].weekStart, "2026-09-28");
  assert.equal(params.get("period"), "last_month", "Request parameters remain immutable");
  for (const permissions of [{}, { canRunReports: true }, { canViewInvoices: true }]) {
    assert.equal((await f.home(permissions, { period: "last_month" })).financial, null);
  }
});

// Run the actual GET and crmIdentity functions against SQLite. Authentication,
// schema setup and JSON transport are isolated; all dashboard SQL is executed.
const routeSource = ts.createSourceFile("route.ts", readFileSync(new URL("../src/app/api/trade-crm/route.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
const routeCode = ts.transpileModule(["crmIdentity", "businessState", "GET"].map(name => {
  const declaration = routeSource.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
  assert.ok(declaration); return declaration.getText(routeSource);
}).join("\n"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
function api(f, overrides = {}, options = {}) {
  let authCalls = 0;
  const dependencies = {
    requireAdminJobReadAccess,
    loadRecordChecks: (db, uid, access, offset, state) => loadRecordChecks(db, uid, access, offset, state, now),
    loadBusinessReport: options.report,
    crmDetail: async (identity, resource, id) => ({ [resource]: { id, uid: identity.uid } }),
    requireInstallerTeamAccess: async () => { authCalls++; if (options.authError) throw new Error(options.authError); return { ...defaultAccess, ...overrides }; },
    ensureTlinkSchemaGuards: async () => {}, getD1: () => f.db, loadHomeDashboard: (db, uid, access, params, state) => loadHomeDashboard(db, uid, access, params, state, now),
    sameOrigin: () => options.sameOrigin !== false, cleanAdminText: (value, maximum) => String(value || "").trim().slice(0, maximum),
    ReportInputError, adminJson: (body, status = 200) => Response.json(body, { status }),
    errorResponse: error => Response.json({ ok: false, error: error.message }, { status: error.message === "AUTH_REQUIRED" ? 401 : 403 }),
  };
  const exports = {};
  Function("exports", ...Object.keys(dependencies), routeCode)(exports, ...Object.values(dependencies));
  return { get: query => exports.GET(new Request(`https://example.test/api/trade-crm?${query}`)), authCalls: () => authCalls };
}

test("the end-of-day review checks access before loading any business figures and limits the response", async t => {
  const f = fixture(); t.after(() => f.database.close());
  let calls = 0;
  const options = { report: async (_, uid, access, query) => {
    calls++;
    assert.equal(uid, "owner");
    assert.equal(access.memberId, "me");
    assert.equal(query.get("period"), "monthly");
    return { permissions: { invoices: true }, work: { completedUninvoiced: 7 },
      receivables: { buckets: [{ key: "Not overdue", count: 6 }, { key: "No due date", count: 5 }, { key: "1-30 days", count: 2 }] },
      profitability: access.canViewPriceBook ? { marginCents: 120, completeJobs: 2, jobs: 4, privateNotes: "hidden" } : null };
  } };
  const grants = { canRunReports: true, canViewInvoices: true };
  const review = async overrides => (await (await api(f, overrides, options).get("mode=day-review&ownerUid=other")).json()).review;
  for (const restricted of [{}, { canRunReports: true }, { canViewInvoices: true }, { ...grants, crewId: "a" }]) {
    assert.equal(await review(restricted), null);
  }
  assert.equal(calls, 0);
  assert.deepEqual(await review(grants), { unbilled: 7, overdue: 2, profitability: null });
  assert.deepEqual(await review({ ...grants, canViewPriceBook: true }), {
    unbilled: 7, overdue: 2, profitability: { marginCents: 120, completeJobs: 2, jobs: 4 },
  });
  assert.equal(calls, 2);
});

test("record checks validate paging and retain field job scope", async t => {
  const f = fixture(); t.after(() => f.database.close());
  f.job("other", { firebase_uid: "foreign" });
  const staff = api(f);
  for (const value of ["-12", "1", "x", "1.2"]) assert.equal((await staff.get("mode=record-checks&offset=" + value)).status, 400);
  assert.deepEqual(await (await staff.get("mode=record-checks&offset=12&ownerUid=foreign")).json(),
    { ok: true, checks: { total: 0, items: [] } });
});

test("Opening a job skips the account timezone query while Home retains it", async t => {
  const f = fixture(); t.after(() => f.database.close());
  const owner = api(f, { isOwner: true });
  const detail = await owner.get("mode=detail&resource=job&id=one");
  assert.equal(detail.status, 200);
  assert.match(detail.headers.get("server-timing"), /^access;dur=\d+, detail;dur=\d+$/);
  assert.deepEqual((await detail.json()).job, { id: "one", uid: "owner" });
  const timezoneReads = () => f.queries.filter(sql => sql.includes("SELECT address_state FROM trade_accounts")).length;
  assert.equal(timezoneReads(), 0);
  assert.equal((await owner.get("mode=home")).status, 200);
  assert.equal(timezoneReads(), 1);
  assert.equal(owner.authCalls(), 2);
});

test("Home API uses authenticated business, validates origin/auth/dates and leaves report gates intact", async t => {
  const f = fixture(); t.after(() => f.database.close());
  f.job("one"); f.job("foreign", { firebase_uid: "foreign" });
  const staff = api(f);
  const response = await staff.get("mode=home&ownerUid=foreign");
  assert.equal(response.status, 200); const body = await response.json();
  assert.equal(body.ok, true); assert.equal(body.dashboard.metrics.openJobs, 1); assert.equal(body.dashboard.financial, null);
  assert.equal((await staff.get("mode=reports")).status, 403); assert.equal((await staff.get("mode=summary")).status, 403);
  assert.equal((await staff.get("mode=home&period=invalid")).status, 400);
  const foreignOrigin = api(f, {}, { sameOrigin: false });
  assert.equal((await foreignOrigin.get("mode=home")).status, 403); assert.equal(foreignOrigin.authCalls(), 0);
  assert.equal((await api(f, {}, { authError: "AUTH_REQUIRED" }).get("mode=home")).status, 401);
  assert.equal((await api(f, {}, { authError: "ABN_REVIEW_REQUIRED" }).get("mode=home")).status, 403);
});

test("Home API accepts every previous-period selector and keeps financial authority on the server", async t => {
  const f = fixture(); t.after(() => f.database.close());
  const permitted = api(f, { canRunReports: true, canViewInvoices: true });
  const staff = api(f);
  for (const [period, start, end] of [
    ["last_week", "2026-09-21", "2026-09-27"], ["last_month", "2026-09-01", "2026-09-30"],
    ["last_quarter", "2026-07-01", "2026-09-30"], ["last_financial_year", "2025-07-01", "2026-06-30"],
  ]) {
    const response = await permitted.get(`mode=home&period=${period}`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual([body.dashboard.financial.period.start, body.dashboard.financial.period.end], [start, end]);
    assert.equal((await (await staff.get(`mode=home&period=${period}`)).json()).dashboard.financial, null);
  }
});

test("Home query batches execute within Cloudflare D1 limits with SQLite-equivalent scoped results", async () => {
  const { Miniflare } = await import("miniflare");
  const runtime = new Miniflare({ modules: true, script: 'export default { fetch() { return new Response("ok"); } }',
    compatibilityDate: "2025-04-01", d1Databases: { DB: "trade-home-regression" }, port: 0 });
  const f = fixture();
  try {
    f.job("one"); f.visit("one", "one"); f.task("one", "one"); f.issue("one", "one"); f.invoice("one", "one");
    f.visit("last-week", "one", "2026-09-25T09:00");
    f.job("site", { stage: "in_progress" }, { crm_customer_id: "customer-site", quote_status: "issued" });
    f.insert("trade_safety_checks", { id: "safety", owner_uid: "owner", work_order_id: "site", status: "draft" });
    f.quote("site", { quote: { status: "issued" }, version: { status: "issued", valid_until: "2026-10-02" }, acceptance: false });
    f.job("other", { assignee_member_id: "other" }); f.visit("other", "other", undefined, { assignee_member_id: "other" });
    f.job("accepted", {}, { crm_customer_id: "customer-accepted", pipeline_stage: "quoting", quote_status: "accepted" });
    f.quote("accepted");
    const db = await runtime.getD1Database("DB");
    for (const table of f.database.prepare("SELECT name,sql FROM sqlite_master WHERE type='table'").all()) {
      await db.prepare(table.sql).run();
      for (const row of f.database.prepare(`SELECT * FROM ${table.name}`).all()) {
        await db.prepare(`INSERT INTO ${table.name} (${Object.keys(row).join(",")}) VALUES (${Object.keys(row).map(() => "?").join(",")})`).bind(...Object.values(row)).run();
      }
    }
    for (const permissions of [{}, { isOwner: true, canViewInvoices: true, canViewQuotes: true }]) {
      const actual = await loadHomeDashboard(db, "owner", { ...defaultAccess, ...permissions }, new URLSearchParams(), "VIC", now);
      assert.deepEqual(actual, await f.home(permissions));
    }
  } finally { f.database.close(); await runtime.dispose(); }
});
