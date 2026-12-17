import { installEmptyTradeCrews } from "./helpers/trade-crews-fixture.mjs";
import * as presence from '../src/lib/trade-team-presence.ts';
import * as personalNames from '../src/lib/trade-team-personal-name.ts';
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import ts from "typescript";
import * as pure from "../src/lib/trade-messages.ts";
import * as bounded from "../src/lib/bounded-request-body.mjs";

const read = path => fs.readFileSync(new URL(path, import.meta.url), "utf8");
function load(path, dependencies) {
  const output = ts.transpileModule(read(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, fileName: path }).outputText;
  const record = { exports: {} };
  new Function("require", "module", "exports", output)(name => {
    assert.ok(Object.hasOwn(dependencies, name), `Unexpected dependency ${name}`); return dependencies[name];
  }, record, record.exports);
  return record.exports;
}
const mediaAccess = load("../src/lib/trade-message-media-access.ts", {});
const mediaPure = load("../src/lib/trade-message-media.ts", { "./private-image-evidence": load("../src/lib/private-image-evidence.ts", {}) });
const mediaServer = load("../src/lib/trade-message-media-server.ts", { "./trade-message-media-access": mediaAccess, "./trade-message-media": mediaPure });
const receiptServer = load("../src/lib/trade-message-receipts-server.ts", { "./trade-message-media-access": mediaAccess });
const owner = { ownerUid: "business-a", actorUid: "business-a", memberId: "owner", displayName: "Owner", isOwner: true, canSendSms: true };
const jane = { ...owner, actorUid: "jane-uid", memberId: "jane", displayName: "Jane", isOwner: false };
const john = { ...owner, actorUid: "john-uid", memberId: "john", displayName: "John", isOwner: false };
const foreign = { ...owner, ownerUid: "business-b", actorUid: "other-uid", memberId: "other" };
function fixture() {
  const sqlite = new DatabaseSync(":memory:");
  installEmptyTradeCrews(sqlite);
  sqlite.function('strftime', (format, value) => {
    assert.equal(format, '%Y-%m-%dT%H:%M:%fZ'); assert.equal(value, 'now');
    return new Date().toISOString();
  });
  sqlite.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE trade_accounts(firebase_uid TEXT PRIMARY KEY,manager_name TEXT NOT NULL DEFAULT '');
    INSERT INTO trade_accounts VALUES('business-a',''),('business-b','');
    CREATE TABLE trade_team_members(id TEXT PRIMARY KEY,owner_uid TEXT,member_uid TEXT,status TEXT,display_name TEXT,job_scope TEXT,can_send_sms INTEGER,can_view_quotes INTEGER DEFAULT 0,phone TEXT DEFAULT '');
    INSERT INTO trade_team_members VALUES('owner','business-a','business-a','active','Owner','team',1,1,'0412 000 000'),('jane','business-a','jane-uid','active','Jane','own',1,0,'0412 111 111'),('john','business-a','john-uid','active','John','own',1,0,'0412 111 111'),('other','business-b','other-uid','active','Other owner','team',1,1,'0412 000 000'),('inactive','business-a','inactive-uid','suspended','Inactive','own',0,0,'');
    CREATE TABLE trade_field_sessions(id TEXT,owner_uid TEXT,team_member_id TEXT,status TEXT,expires_at TEXT);
    CREATE TABLE trade_crm_customers(id TEXT PRIMARY KEY,firebase_uid TEXT,first_name TEXT,last_name TEXT,business_name TEXT,phone TEXT,record_status TEXT);
    CREATE TABLE trade_work_orders(id TEXT PRIMARY KEY,firebase_uid TEXT,partner_type TEXT,record_status TEXT,source_type TEXT,assignee_member_id TEXT,work_number TEXT,created_at TEXT);
    CREATE TABLE trade_crm_job_details(work_order_id TEXT,firebase_uid TEXT,crm_customer_id TEXT,customer_source TEXT);
    CREATE TABLE trade_crm_quote_questions(id TEXT,work_order_id TEXT,firebase_uid TEXT,question TEXT,status TEXT,asked_at TEXT);
    CREATE TABLE trade_sms_messages(id TEXT PRIMARY KEY,firebase_uid TEXT,customer_id TEXT,work_order_id TEXT,body TEXT,created_at TEXT);
    CREATE TABLE trade_sms_connections(id TEXT PRIMARY KEY,firebase_uid TEXT,provider TEXT,status TEXT,phone_number TEXT,account_sid TEXT);
    CREATE TABLE trade_sms_accounts(owner_uid TEXT PRIMARY KEY,status TEXT,subaccount_id TEXT);
    CREATE TABLE trade_sms_number_orders(id TEXT PRIMARY KEY,owner_uid TEXT,connection_id TEXT,number TEXT,status TEXT,renewal_at TEXT,inbound_rule_id TEXT,receipt_rule_id TEXT);
    CREATE TABLE trade_sms_ledger(id TEXT PRIMARY KEY,owner_uid TEXT,amount_micro INTEGER);
    INSERT INTO trade_crm_customers VALUES('customer','business-a','Test','Customer','','0412 345 678','active'),('foreign-customer','business-b','Other','Customer','','0412 987 654','active');
    INSERT INTO trade_work_orders VALUES('job-1','business-a','installer','active','manual','jane','TLJ-ONE12345','2026-01-01'),('job-2','business-a','installer','active','manual','john','TLJ-TWO12345','2026-01-01'),('private-job','business-a','installer','active','opportunity','jane','TLJ-SEC12345','2026-01-01');
    INSERT INTO trade_crm_job_details VALUES('job-1','business-a','customer','internal'),('job-2','business-a','customer','internal'),('private-job','business-a','customer','platform_private');
    INSERT INTO trade_sms_messages VALUES('sms-1','business-a','customer','job-1','Jane job message','2026-09-01'),('sms-2','business-a','customer','job-2','Other job confidential','2026-09-02');`);
  sqlite.exec(read("../drizzle/0214_trade_messages.sql").replaceAll("--> statement-breakpoint", ""));
  sqlite.exec(read("../drizzle/0265_trade_message_blocks.sql").replaceAll("--> statement-breakpoint", ""));
  sqlite.exec(read("../drizzle/0215_trade_message_media.sql").replaceAll("--> statement-breakpoint", ""));
  sqlite.exec(read("../drizzle/0219_trade_team_presence.sql").replaceAll("--> statement-breakpoint", ""));
  sqlite.exec(read("../drizzle/0222_trade_message_receipts.sql").replaceAll("--> statement-breakpoint", ""));
  const statement = (sql, values = []) => ({ bind: (...params) => statement(sql, params), first: async () => sqlite.prepare(sql).get(...values) || null,
    all: async () => ({ results: sqlite.prepare(sql).all(...values) }), runSync: () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values).changes) } }), run() { return Promise.resolve(this.runSync()); } });
  let beforeBatch;
  const db = { prepare: statement, batch: async statements => { if (beforeBatch) { const hook=beforeBatch; beforeBatch=null; hook(); } sqlite.exec("BEGIN"); try { const out = []; for (const s of statements) out.push(s.runSync()); sqlite.exec("COMMIT"); return out; } catch (error) { sqlite.exec("ROLLBACK"); throw error; } } };
  const server = load("../src/lib/trade-messages-server.ts", { "../../db": { getD1: () => db }, "./trade-messages": pure, "./trade-team-presence": presence,
    "./trade-message-media-access": mediaAccess, "./trade-message-media": mediaPure, "./trade-message-media-server": mediaServer,
    "./trade-message-receipts-server": receiptServer, "./trade-team-personal-name": personalNames });
  return { sqlite, db, server, setBeforeBatch: hook => { beforeBatch=hook; }, close: () => sqlite.close() };
}
const request = number => `message-request-${String(number).padStart(8, "0")}`;
const create = (f, actor, memberIds, subject = "", requestId = request(1)) => f.server.createTeamConversation(actor, { memberIds, subject, requestId }, f.db);

function safetyFixture(f) {
  const notices = [];
  const actions = load("../src/lib/trade-message-safety-server.ts", {
    "../../db": { getD1: () => f.db }, "./trade-message-media-access": mediaAccess,
    "./trade-team-personal-name": personalNames, "./trade-message-safety": load("../src/lib/trade-message-safety.ts", {}),
    "./admin-notifications": { createAdminNotification: async input => notices.push(input) },
  });
  let actor = jane;
  const route = load("../src/app/api/trade-messages/route.ts", {
    "@/lib/admin-server": { sameOrigin: () => true, mfaErrorResponse: () => null, adminJson: (body, status = 200) => Response.json(body, { status }) },
    "@/lib/trade-access-server": { TradeAccessError: class extends Error {} },
    "@/lib/trade-communications-access": { requireTeamCommunicationAccess: async () => actor },
    "cloudflare:workers": { waitUntil: () => assert.fail("Safety actions must not notify the reported team member") },
    "@/lib/trade-push-server": {}, "@/lib/bounded-request-body.mjs": bounded,
    "@/lib/trade-messages-server": f.server, "@/lib/trade-message-safety-server": actions,
  });
  const url = "https://tlink.test/api/trade-messages";
  return { notices, as: value => { actor = value; },
    post: input => route.POST(new Request(url, { method: "POST", body: JSON.stringify(input) })),
    blocked: async () => (await route.GET(new Request(url + "?view=blocked"))).json() };
}

test("a block denies both ends of a direct chat, counts and old links, but leaves other group members connected", async () => {
  const f = fixture();
  try {
    const api = safetyFixture(f);
    const dm = await create(f, owner, ["jane"]);
    const group = await create(f, owner, ["jane", "john"], "Crew", request(2));
    await f.server.sendTeamMessage(owner, dm.id, "private", request(3), f.db);
    await f.server.sendTeamMessage(owner, group.id, "crew", request(4), f.db);
    assert.equal((await f.server.unreadTeamMessages(jane, f.db)).unreadCount, 2);
    const block = { action: "block", threadId: dm.id, memberId: "owner" };
    for (const memberId of ["jane", "other", "john", "missing"]) {
      assert.equal((await api.post({ ...block, memberId })).ok, false);
    }
    api.as(foreign);
    assert.equal((await api.post(block)).status, 403);
    api.as(jane);
    assert.equal((await api.post(block)).status, 200);
    assert.deepEqual((await api.blocked()).members, [{ id: "owner", name: "Owner" }]);
    assert.equal((await f.server.messagesWorkspace(jane, "", 1, f.db)).threads.length, 0);
    assert.equal((await f.server.unreadTeamMessages(jane, f.db)).unreadCount, 0);
    assert.equal((await f.server.searchMessageContacts(owner, "Jane", f.db)).members.length, 0);
    for (const actor of [owner, jane]) {
      await assert.rejects(f.server.teamConversation(actor, dm.id, 0, f.db), /MESSAGE_ACCESS_REQUIRED/);
      await assert.rejects(f.server.sendTeamMessage(actor, dm.id, "blocked", request(5), f.db), /MESSAGE_ACCESS_REQUIRED/);
      await assert.rejects(f.server.readTeamConversation(actor, dm.id, 1, f.db), /MESSAGE_ACCESS_REQUIRED/);
    }
    await assert.rejects(create(f, owner, ["jane"], "", request(6)), /MESSAGE_MEMBERS_INVALID/);
    await assert.rejects(create(f, owner, ["jane", "john"], "New group", request(7)), /MESSAGE_MEMBERS_INVALID/);
    await assert.rejects(f.server.teamConversation(jane, group.id, 0, f.db), /MESSAGE_ACCESS_REQUIRED/);
    await f.server.sendTeamMessage(owner, group.id, "still open", request(8), f.db);
    assert.equal((await f.server.teamConversation(john, group.id, 0, f.db)).messages.length, 2);
    api.as(john);
    assert.deepEqual((await api.blocked()).members, []);
    assert.equal((await api.post({ action: "unblock", memberId: "owner" })).status, 403);
    api.as(jane);
    assert.equal((await api.post({ action: "unblock", memberId: "owner" })).status, 200);
    assert.equal((await f.server.teamConversation(jane, dm.id, 0, f.db)).messages[0].body, "private");
    assert.equal((await f.server.messagesWorkspace(jane, "", 1, f.db)).threads.length, 2);
    assert.deepEqual(api.notices, []);
  } finally { f.close(); }
});

test("reports bind the original author, message, thread, business and live session without copying chat content", async () => {
  const f = fixture();
  try {
    const api = safetyFixture(f);
    const group = await create(f, owner, ["jane", "john"], "Private crew");
    const dm = await create(f, owner, ["jane"], "", request(2));
    const message = await f.server.sendTeamMessage(owner, group.id, "confidential work detail", request(3), f.db);
    const input = { action: "report", memberId: "owner", threadId: group.id, messageId: message.id, reason: "Privacy concern" };
    for (const change of [{ memberId: "john" }, { memberId: "jane" }, { threadId: dm.id }, { messageId: "" }, { reason: "free text" }]) {
      assert.equal((await api.post({ ...input, ...change })).ok, false);
    }
    api.as(foreign);
    assert.equal((await api.post(input)).status, 403);
    api.as({ ...jane, fieldSessionId: "expired" });
    assert.equal((await api.post(input)).status, 403);
    assert.equal((await api.post({ ...input, action: "block" })).status, 403);
    assert.equal(api.notices.length, 0);
    api.as(jane);
    assert.ok((await api.post(input)).ok);
    assert.ok((await api.post(input)).ok);
    assert.ok((await api.post({ ...input, messageId: undefined })).ok);
    const [first, retry, member] = api.notices;
    assert.equal(first.eventKey, retry.eventKey);
    assert.notEqual(first.eventKey, member.eventKey);
    assert.equal(first.entityId, message.id);
    assert.equal(member.entityId, owner.memberId);
    assert.equal(first.requiresAction, true);
    assert.equal(first.priority, "high");
    assert.deepEqual(first.metadata, { ownerUid: owner.ownerUid, reporterMemberId: jane.memberId,
      reportedMemberId: owner.memberId, threadId: group.id });
    assert.doesNotMatch(JSON.stringify(api.notices), /confidential work detail|Private crew/);
  } finally { f.close(); }
});

test("crew discovery is live and limited to crew plus an already-connected owner, while joined conversations remain available", async () => {
  const f=fixture(); try {
    f.sqlite.exec("INSERT INTO trade_team_members VALUES('outside','business-a','outside-uid','active','Outside','own',0,0,'0412 999 999')");
    const ownerThread=await create(f,owner,['jane']);
    const existing=await create(f,jane,['outside'],'',request(2));
    f.sqlite.exec("INSERT INTO trade_crews(id,owner_uid,lead_member_id) VALUES('crew','business-a','jane'); INSERT INTO trade_crew_members(owner_uid,crew_id,member_id) VALUES('business-a','crew','jane'),('business-a','crew','john')");
    // The actor object predates crew assignment. The query must use the database.
    const workspace=await f.server.messagesWorkspace(jane,'',1,f.db);
    assert.deepEqual(workspace.members.map(member=>member.id).sort(),['jane','john','owner']);
    assert.ok(workspace.threads.some(thread=>thread.id===existing.id));
    assert.ok(workspace.threads.some(thread=>thread.id===ownerThread.id));
    assert.deepEqual((await f.server.searchMessageContacts(jane,'Outside',f.db)).members,[]);
    assert.deepEqual((await f.server.searchMessageContacts(jane,'0412999999',f.db)).members,[]);
    assert.equal((await create(f,jane,['outside'],'',request(3))).id,existing.id);
    await f.server.sendTeamMessage(jane,existing.id,'Existing conversation retained',request(4),f.db);
    await assert.rejects(create(f,jane,['outside','john'],'New group',request(5)),/MESSAGE_MEMBERS_INVALID/);
    assert.equal((await f.server.messagesWorkspace(owner,'',1,f.db)).members.length,4);
    f.sqlite.exec("DELETE FROM trade_message_participants WHERE thread_id='"+ownerThread.id+"' AND member_id='jane'");
    assert.deepEqual((await f.server.searchMessageContacts(jane,'Owner',f.db)).members,[]);
  } finally { f.close(); }
});

test("new crew conversation recipients are rechecked inside the write transaction", async () => {
  const f=fixture(); try {
    f.sqlite.exec("INSERT INTO trade_crews(id,owner_uid,lead_member_id) VALUES('crew','business-a','jane'); INSERT INTO trade_crew_members(owner_uid,crew_id,member_id) VALUES('business-a','crew','jane'),('business-a','crew','john')");
    await assert.rejects(create(f,jane,['owner']),/MESSAGE_MEMBERS_INVALID/);
    f.setBeforeBatch(()=>f.sqlite.exec("DELETE FROM trade_crew_members WHERE member_id='john'"));
    await assert.rejects(create(f,jane,['john'],'',request(2)),/MESSAGE_MEMBERS_INVALID/);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM trade_message_threads').get().n,0);
    f.sqlite.exec("INSERT INTO trade_crew_members(owner_uid,crew_id,member_id) VALUES('business-a','crew','john')");
    assert.ok((await create(f,jane,['john'],'',request(3))).id);
  } finally { f.close(); }
});

test('saved owner personal names appear to staff immediately in threads, member search and unread labels without owner login or rewriting history', async () => {
  const f=fixture();try {
    const thread=await create(f,owner,['jane']);
    await f.server.sendTeamMessage(owner,thread.id,'Earlier message',request(990),f.db);
    f.sqlite.prepare("UPDATE trade_accounts SET manager_name='James Morris' WHERE firebase_uid='business-a'").run();
    const workspace=await f.server.messagesWorkspace(jane,'James',1,f.db);
    assert.equal(workspace.members.find(member=>member.id===owner.memberId).name,'James Morris');
    assert.equal(workspace.threads.length,1);
    assert.equal(workspace.threads[0].members.find(member=>member.id===owner.memberId).name,'James Morris');
    assert.equal((await f.server.searchMessageContacts(jane,'James',f.db)).members[0].name,'James Morris');
    assert.equal((await f.server.unreadTeamMessages(jane,f.db)).threads[0].name,'James Morris');
    assert.equal((await f.server.teamConversation(jane,thread.id,0,f.db)).messages[0].senderName,'Owner');
    assert.equal(f.sqlite.prepare("SELECT display_name FROM trade_team_members WHERE id='owner'").get().display_name,'Owner');
    f.sqlite.prepare("UPDATE trade_accounts SET manager_name='Other owner' WHERE firebase_uid='business-b'").run();
    assert.equal((await f.server.messagesWorkspace(jane,'Other owner',1,f.db)).threads.length,0);
    f.sqlite.prepare("UPDATE trade_accounts SET manager_name='' WHERE firebase_uid='business-a'").run();
    assert.equal((await f.server.messagesWorkspace(jane,'Owner',1,f.db)).members.find(member=>member.id===owner.memberId).name,'Owner');
  }finally{f.close();}
});

function managedSms(f) {
  f.sqlite.exec(`INSERT INTO trade_sms_connections VALUES('sms-connection','business-a','clicksend','connected','+61400000001','123');
    INSERT INTO trade_sms_accounts VALUES('business-a','ready','123');
    INSERT INTO trade_sms_number_orders VALUES('sms-rental','business-a','sms-connection','+61400000001','active','2099-01-01T00:00:00.000Z','inbound-1','receipt-1');`);
}

test("message overview shows exact owner credit before setup while texting remains locked and team chat stays available", async () => {
  const f = fixture(); try {
    f.sqlite.exec("INSERT INTO trade_sms_ledger VALUES('topup','business-a',50000000),('part','business-a',-99000),('foreign-credit','business-b',200000000)");
    const thread = await create(f, owner, ["jane"]);
    await f.server.sendTeamMessage(owner, thread.id, "Team chat works before SMS setup", request(902), f.db);
    const overview = await f.server.messagesWorkspace(owner, "", 1, f.db);
    assert.equal(overview.smsReady, false); assert.equal(overview.smsBalanceMicro, 49_901_000); assert.equal(overview.canUseSms, true);
    assert.equal(overview.threads[0].latest, "Team chat works before SMS setup"); assert.equal(overview.canUseQuotes, true);
    assert.equal((await f.server.messagesWorkspace(foreign, "", 1, f.db)).smsBalanceMicro, 200_000_000);
  } finally { f.close(); }
});

test("managed SMS overview requires the owned connected Australian number, ready account and complete paid rental routing", async () => {
  const f = fixture(); try {
    managedSms(f);
    assert.equal((await f.server.messagesWorkspace(owner, "", 1, f.db)).smsReady, true);
    assert.equal((await f.server.messagesWorkspace(owner, "", 1, f.db)).smsBalanceMicro, 0, "An empty wallet must not hide a ready number");
    assert.equal((await f.server.messagesWorkspace(foreign, "", 1, f.db)).smsReady, false);
    for (const [mutation, restore] of [
      ["UPDATE trade_sms_connections SET status='connecting'", "UPDATE trade_sms_connections SET status='connected'"],
      ["UPDATE trade_sms_connections SET phone_number='+15551234567'", "UPDATE trade_sms_connections SET phone_number='+61400000001'"],
      ["UPDATE trade_sms_accounts SET status='payment_review'", "UPDATE trade_sms_accounts SET status='ready'"],
      ["UPDATE trade_sms_accounts SET subaccount_id='456'", "UPDATE trade_sms_accounts SET subaccount_id='123'"],
      ["UPDATE trade_sms_number_orders SET status='registering'", "UPDATE trade_sms_number_orders SET status='active'"],
      ["UPDATE trade_sms_number_orders SET status='cancel_requested'", "UPDATE trade_sms_number_orders SET status='active'"],
      ["UPDATE trade_sms_number_orders SET status='suspended'", "UPDATE trade_sms_number_orders SET status='active'"],
      ["UPDATE trade_sms_number_orders SET renewal_at='2000-01-01T00:00:00.000Z'", "UPDATE trade_sms_number_orders SET renewal_at='2099-01-01T00:00:00.000Z'"],
      ["UPDATE trade_sms_number_orders SET inbound_rule_id=''", "UPDATE trade_sms_number_orders SET inbound_rule_id='inbound-1'"],
      ["UPDATE trade_sms_number_orders SET receipt_rule_id=''", "UPDATE trade_sms_number_orders SET receipt_rule_id='receipt-1'"],
      ["UPDATE trade_sms_number_orders SET owner_uid='business-b'", "UPDATE trade_sms_number_orders SET owner_uid='business-a'"],
      ["UPDATE trade_sms_number_orders SET connection_id='foreign-connection'", "UPDATE trade_sms_number_orders SET connection_id='sms-connection'"],
      ["UPDATE trade_sms_number_orders SET number='+61400000002'", "UPDATE trade_sms_number_orders SET number='+61400000001'"],
    ]) {
      f.sqlite.exec(mutation);
      assert.equal((await f.server.messagesWorkspace(owner, "", 1, f.db)).smsReady, false, mutation);
      f.sqlite.exec(restore);
    }
    assert.equal((await f.server.messagesWorkspace(owner, "", 1, f.db)).smsReady, true);
  } finally { f.close(); }
});

test("legacy connected Twilio number remains ready without a managed account or rental", async () => {
  const f = fixture(); try {
    f.sqlite.exec("INSERT INTO trade_sms_connections VALUES('legacy','business-a','twilio','connected','+61400000001','legacy-account')");
    assert.equal((await f.server.messagesWorkspace(owner, "", 1, f.db)).smsReady, true);
    f.sqlite.exec("UPDATE trade_sms_connections SET status='disconnected'");
    assert.equal((await f.server.messagesWorkspace(owner, "", 1, f.db)).smsReady, false);
  } finally { f.close(); }
});

test("SMS overview exposes readiness and credit only to currently permitted staff and never exposes number or credentials", async () => {
  const f = fixture(); try {
    managedSms(f); f.sqlite.exec("INSERT INTO trade_sms_ledger VALUES('topup','business-a',12000000)");
    const permitted = await f.server.messagesWorkspace(jane, "", 1, f.db);
    assert.equal(permitted.smsReady, true); assert.equal(permitted.smsBalanceMicro, 12_000_000);
    assert.equal(permitted.canCreateSmsContact, false);
    assert.doesNotMatch(JSON.stringify(permitted), /\+61400000001|sms-connection|subaccount|credentials|callback|apiKey/);
    const quoteOnly = await f.server.messagesWorkspace({ ...jane, canSendSms: false, canViewQuotes: true }, "", 1, f.db);
    assert.equal(quoteOnly.smsReady, false); assert.equal(quoteOnly.smsBalanceMicro, null); assert.equal(quoteOnly.canUseQuotes, true);
    f.sqlite.exec("UPDATE trade_team_members SET can_send_sms=0 WHERE id='jane'");
    const revoked = await f.server.messagesWorkspace(jane, "", 1, f.db);
    assert.equal(revoked.smsReady, false); assert.equal(revoked.smsBalanceMicro, null);
    assert.equal((await f.server.messagesWorkspace(owner, "", 1, f.db)).smsBalanceMicro, 12_000_000);
  } finally { f.close(); }
});

test("SMS overview never substitutes a zero balance when the ledger read fails", async () => {
  const f = fixture(); try {
    f.sqlite.exec("DROP TABLE trade_sms_ledger");
    await assert.rejects(f.server.messagesWorkspace(owner, "", 1, f.db), /no such table: trade_sms_ledger/);
    const forbidden = await f.server.messagesWorkspace({ ...jane, canSendSms: false }, "", 1, f.db);
    assert.equal(forbidden.smsReady, false); assert.equal(forbidden.smsBalanceMicro, null);
  } finally { f.close(); }
});

test("global unread counts include every conversation, exclude sent messages, and respect business membership and read receipts", async () => {
  const f = fixture(); try {
    for (let i=1;i<=55;i++) {
      const thread = await create(f,owner,["jane","john"],`Group ${i}`,request(500+i));
      await f.server.sendTeamMessage(owner,thread.id,"Hello",request(600+i),f.db);
    }
    const unseen = await f.server.unreadTeamMessages(jane,f.db);
    assert.equal(unseen.unreadCount,55);assert.equal(unseen.threads.length,55);
    assert.equal((await f.server.unreadTeamMessages(owner,f.db)).unreadCount,0);
    assert.deepEqual(await f.server.unreadTeamMessages(foreign,f.db),{unreadCount:0,threads:[]});
    await f.server.readTeamConversation(jane,unseen.threads[0].id,1,f.db);
    assert.equal((await f.server.unreadTeamMessages(jane,f.db)).unreadCount,54);
    assert.equal((await f.server.unreadTeamMessages(john,f.db)).unreadCount,55);
    f.sqlite.prepare("UPDATE trade_team_members SET status='suspended' WHERE id='jane'").run();
    await assert.rejects(f.server.unreadTeamMessages(jane,f.db),/MESSAGE_ACCESS_REQUIRED/);
  } finally {f.close();}
});

test("conversation previews distinguish attachments and show the teammate's call availability",async()=>{
  const f=fixture();try{
    const thread=await create(f,owner,["jane"]);
    await f.server.sendTeamMessage(owner,thread.id,"temporary fixture",request(991),f.db);
    f.sqlite.prepare("UPDATE trade_internal_messages SET body='' WHERE thread_id=?").run(thread.id);
    f.sqlite.prepare("INSERT INTO trade_team_presence(owner_uid,member_id,status,updated_at) VALUES('business-a','jane','busy','2026-09-29')").run();
    const result=await f.server.messagesWorkspace(owner,"",1,f.db);
    assert.equal(result.threads[0].latest,"Shared an attachment");
    assert.equal(result.threads[0].members.find(member=>member.id==='jane').presence,'busy');
  }finally{f.close();}
});

test("overview and contacts expose tenant-correlated presence while inactive thread members have none", async () => {
  const f = fixture(); try {
    const thread = await create(f, owner, ["jane", "john"], "Team presence");
    f.sqlite.exec(`INSERT INTO trade_team_presence VALUES('business-a','jane','busy','2026-09-30'),
      ('business-a','john','offline','2026-09-30'),('business-b','owner','offline','2026-09-30'),
      ('business-b','jane','online','2026-09-30')`);
    const overview = await f.server.messagesWorkspace(owner, "", 1, f.db);
    assert.deepEqual(Object.fromEntries(overview.members.map(member => [member.id, member.presence])), { jane: "busy", john: "offline", owner: "online" });
    const contacts = await f.server.searchMessageContacts(owner, "", f.db);
    assert.deepEqual(contacts.members.map(member => [member.id, member.presence]), [["jane", "busy"], ["john", "offline"]]);
    f.sqlite.exec("UPDATE trade_team_members SET status='suspended' WHERE id='jane'");
    const suspended = await f.server.messagesWorkspace(owner, "", 1, f.db, thread.id);
    assert.equal(suspended.threads[0].members.find(member => member.id === "jane").presence, null);
    assert.equal(suspended.members.some(member => member.id === "jane"), false);
    await assert.rejects(f.server.searchMessageContacts(jane, "", f.db), /MESSAGE_ACCESS_REQUIRED/);
  } finally { f.close(); }
});

test("delivery requires an explicit device ACK; reads imply delivery with stable first-observed timestamps", async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-09-30T00:00:00Z') });
  const f = fixture(); try {
    const thread = await create(f, owner, ["jane"]);
    const sent = await f.server.sendTeamMessage(owner, thread.id, "Receipt test", request(8001), f.db);
    assert.equal(sent.receipt.status, "sent"); assert.equal(sent.receipt.recipientCount, 1);
    assert.equal(sent.receipt.deliveredAt, null);
    assert.equal((await f.server.teamConversation(jane, thread.id, 0, f.db)).messages[0].receipt, null);
    await f.server.messagesWorkspace(jane, "", 1, f.db); await f.server.unreadTeamMessages(jane, f.db);
    assert.equal((await f.server.teamConversation(owner, thread.id, 0, f.db)).messages[0].receipt.status, "sent", "GET and push scheduling are not device delivery");
    assert.equal((await f.server.messagesWorkspace(jane, "", 1, f.db)).threads[0].latestSequence, sent.sequence);
    t.mock.timers.tick(1000);
    await f.server.deliveredTeamConversation(jane, thread.id, sent.sequence, f.db);
    const deliveredAt = '2026-09-30T00:00:01.000Z';
    let receipt = (await f.server.teamConversation(owner, thread.id, 0, f.db)).messages[0].receipt;
    assert.equal(receipt.status, "delivered"); assert.equal(receipt.deliveredAt, deliveredAt); assert.equal(receipt.readAt, null);
    assert.equal((await f.server.unreadTeamMessages(jane, f.db)).unreadCount, 1);
    t.mock.timers.tick(1000); await f.server.deliveredTeamConversation(jane, thread.id, 1, f.db);
    await f.server.readTeamConversation(jane, thread.id, 1, f.db);
    receipt = (await f.server.teamConversation(owner, thread.id, 0, f.db)).messages[0].receipt;
    assert.equal(receipt.status, "read"); assert.equal(receipt.deliveredAt, deliveredAt); assert.equal(receipt.readAt, '2026-09-30T00:00:02.000Z');
    t.mock.timers.tick(1000); await f.server.readTeamConversation(jane, thread.id, 1, f.db);
    await f.server.deliveredTeamConversation(jane, thread.id, 0, f.db);
    const retriedSend = await f.server.sendTeamMessage(owner, thread.id, "Receipt test", request(8001), f.db);
    assert.deepEqual(retriedSend.receipt, receipt, "idempotent sends retain current receipts and first timestamps");
    assert.equal((await f.server.unreadTeamMessages(jane, f.db)).unreadCount, 0);
  } finally { f.close(); }
});

test("group aggregates require every snapshot recipient and expose partial details only to the sender", async () => {
  const f = fixture(); try {
    const thread = await create(f, owner, ["jane", "john"], "Group receipts");
    const message = await f.server.sendTeamMessage(owner, thread.id, "Everyone", request(8002), f.db);
    await f.server.readTeamConversation(jane, thread.id, message.sequence, f.db);
    let receipt = (await f.server.teamConversation(owner, thread.id, 0, f.db)).messages[0].receipt;
    assert.equal(receipt.status, "sent"); assert.equal(receipt.recipientCount, 2); assert.equal(receipt.readCount, 1); assert.equal(receipt.deliveredCount, 1);
    assert.equal(receipt.readAt, null); assert.equal(receipt.recipients.find(person => person.memberId === "jane").status, "read");
    assert.ok(receipt.recipients.find(person => person.memberId === "jane").readAt);
    assert.equal((await f.server.teamConversation(john, thread.id, 0, f.db)).messages[0].receipt, null);
    await f.server.deliveredTeamConversation(john, thread.id, message.sequence, f.db);
    receipt = (await f.server.teamConversation(owner, thread.id, 0, f.db)).messages[0].receipt;
    assert.equal(receipt.status, "delivered"); assert.equal(receipt.readCount, 1);
    await f.server.readTeamConversation(john, thread.id, message.sequence, f.db);
    receipt = (await f.server.teamConversation(owner, thread.id, 0, f.db)).messages[0].receipt;
    assert.equal(receipt.status, "read"); assert.equal(receipt.readCount, 2); assert.ok(receipt.readAt);
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM trade_message_receipts WHERE message_id=?").get(message.id).n, 2);
  } finally { f.close(); }
});

test("receipt ACKs preserve tenant, participant, actor and cursor guards including revocation immediately before commit", async () => {
  const f = fixture(); try {
    const thread = await create(f, owner, ["jane"]);
    const message = await f.server.sendTeamMessage(owner, thread.id, "Private", request(8003), f.db);
    for (const actor of [foreign, john, { ...jane, ownerUid: 'business-b' }, { ...jane, actorUid: 'wrong-uid' }]) {
      await assert.rejects(f.server.deliveredTeamConversation(actor, thread.id, message.sequence, f.db), /MESSAGE_ACCESS_REQUIRED/);
      await assert.rejects(f.server.readTeamConversation(actor, thread.id, message.sequence, f.db), /MESSAGE_ACCESS_REQUIRED/);
    }
    for (const cursor of [-1, 1.5, '1', Number.MAX_SAFE_INTEGER + 1]) await assert.rejects(f.server.deliveredTeamConversation(jane, thread.id, cursor, f.db), /MESSAGE_CURSOR_INVALID/);
    await assert.rejects(f.server.readTeamConversation(jane, thread.id, 2, f.db), /MESSAGE_ACCESS_REQUIRED/);
    const revokedDb = { ...f.db, batch: statements => {
      f.sqlite.exec("UPDATE trade_team_members SET status='suspended' WHERE id='jane'");
      return f.db.batch(statements);
    } };
    await assert.rejects(f.server.readTeamConversation(jane, thread.id, 1, revokedDb), /MESSAGE_ACCESS_REQUIRED/);
    const row = f.sqlite.prepare("SELECT delivered_at,read_at FROM trade_message_receipts WHERE message_id=?").get(message.id);
    assert.equal(row.delivered_at, ''); assert.equal(row.read_at, '');
    assert.equal(f.sqlite.prepare("SELECT last_read_sequence FROM trade_message_participants WHERE thread_id=? AND member_id='jane'").get(thread.id).last_read_sequence, 0);
  } finally { f.close(); }
});

test("migration preserves historical read knowledge with unknown timestamps even after new ACKs", async () => {
  const f = fixture(); try {
    const thread = await create(f, owner, ["jane", "john"], "History receipts");
    await f.server.sendTeamMessage(owner, thread.id, "Historical", request(8004), f.db);
    f.sqlite.exec("DROP TRIGGER trade_message_receipts_snapshot; DROP TRIGGER trade_message_receipts_read; DROP TABLE trade_message_receipts");
    f.sqlite.prepare("UPDATE trade_message_participants SET last_read_sequence=1 WHERE thread_id=? AND member_id='jane'").run(thread.id);
    f.sqlite.exec(read("../drizzle/0222_trade_message_receipts.sql").replaceAll("--> statement-breakpoint", ""));
    await f.server.readTeamConversation(jane, thread.id, 1, f.db);
    await f.server.readTeamConversation(john, thread.id, 1, f.db);
    const receipt = (await f.server.teamConversation(owner, thread.id, 0, f.db)).messages[0].receipt;
    assert.equal(receipt.status, "read"); assert.equal(receipt.readCount, 2); assert.equal(receipt.readAt, null);
    const historical = receipt.recipients.find(person => person.memberId === 'jane');
    assert.equal(historical.status, 'read'); assert.equal(historical.readAt, null); assert.equal(historical.deliveredAt, null);
    assert.ok(receipt.recipients.find(person => person.memberId === 'john').readAt);
    const next = await f.server.sendTeamMessage(owner, thread.id, "New", request(8005), f.db);
    await f.server.readTeamConversation(jane, thread.id, next.sequence, f.db);
    const page = await f.server.teamConversation(owner, thread.id, 0, f.db);
    assert.ok(page.messages[1].receipt.recipients.find(person => person.memberId === 'jane').readAt);
    assert.equal(page.messages[0].receipt.recipients.find(person => person.memberId === 'jane').readAt, null);
  } finally { f.close(); }
});

test("receipt status remains correct across history pages and newer messages are never acknowledged by an older cursor", async () => {
  const f = fixture(); try {
    const thread = await create(f, owner, ["jane"]);
    for (let i = 1; i <= 45; i++) await f.server.sendTeamMessage(owner, thread.id, `Page message ${i}`, request(8100 + i), f.db);
    await f.server.readTeamConversation(jane, thread.id, 10, f.db);
    await f.server.deliveredTeamConversation(jane, thread.id, 40, f.db);
    const latest = await f.server.teamConversation(owner, thread.id, 0, f.db);
    assert.equal(latest.messages.length, 40); assert.equal(latest.hasOlder, true);
    for (const message of latest.messages) assert.equal(message.receipt.status, message.sequence <= 10 ? 'read' : message.sequence <= 40 ? 'delivered' : 'sent');
    const older = await f.server.teamConversation(owner, thread.id, latest.messages[0].sequence, f.db);
    assert.equal(older.messages.length, 5); assert.equal(older.hasOlder, false);
    assert.ok(older.messages.every(message => message.receipt.status === 'read' && message.receipt.readAt));
    assert.equal((await f.server.unreadTeamMessages(jane, f.db)).unreadCount, 35);
  } finally { f.close(); }
});

test("database triggers capture sends and reads from an old Worker during rolling publication", async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-09-30T03:00:00Z') });
  const f = fixture(); try {
    const thread = await create(f, owner, ['jane']);
    // Match the old Worker's message INSERT and participant cursor UPDATE;
    // neither statement knows the new receipt table or helper functions.
    f.sqlite.prepare(`INSERT INTO trade_internal_messages
      (id,owner_uid,thread_id,sequence,actor_member_id,actor_name,body,request_id,created_at)
      VALUES('rolling-message','business-a',?,1,'owner','Owner','Old Worker message','old-worker-request',?)`)
      .run(thread.id, new Date().toISOString());
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM trade_message_receipts WHERE message_id='rolling-message'").get().n, 1);
    t.mock.timers.tick(1000);
    f.sqlite.prepare("UPDATE trade_message_participants SET last_read_sequence=MAX(last_read_sequence,1) WHERE thread_id=? AND owner_uid='business-a' AND member_id='jane'").run(thread.id);
    const receipt = (await f.server.teamConversation(owner, thread.id, 0, f.db)).messages[0].receipt;
    assert.equal(receipt.status, 'read'); assert.equal(receipt.readAt, '2026-09-30T03:00:01.000Z'); assert.equal(receipt.deliveredAt, receipt.readAt);
    t.mock.timers.tick(1000);
    f.sqlite.prepare("UPDATE trade_message_participants SET last_read_sequence=MAX(last_read_sequence,1) WHERE thread_id=? AND owner_uid='business-a' AND member_id='jane'").run(thread.id);
    assert.deepEqual((await f.server.teamConversation(owner, thread.id, 0, f.db)).messages[0].receipt, receipt);
  } finally { f.close(); }
});

test("delivered and read API actions acknowledge only the authenticated recipient without returning message contents", async () => {
  const f = fixture(); try {
    const thread = await create(f, owner, ['jane']);
    await f.server.sendTeamMessage(owner, thread.id, 'Private body', request(8200), f.db);
    let actor = jane, originAllowed = true;
    const route = load('../src/app/api/trade-messages/route.ts', {
      '@/lib/trade-message-safety-server': {},
      '@/lib/admin-server': { sameOrigin: () => originAllowed, mfaErrorResponse: () => null, adminJson: (body, status = 200) => Response.json(body, { status }) },
      '@/lib/trade-access-server': { TradeAccessError: class extends Error {} },
      '@/lib/trade-communications-access': { requireTeamCommunicationAccess: async () => actor },
      'cloudflare:workers': { waitUntil: () => assert.fail('Receipt ACK must not send a push') },
      '@/lib/trade-push-server': {}, '@/lib/bounded-request-body.mjs': bounded,
      '@/lib/trade-messages-server': f.server,
    });
    const ack = action => route.POST(new Request('https://tlink.test/api/trade-messages', { method: 'POST', body: JSON.stringify({ action, threadId: thread.id, throughSequence: 1 }) }));
    for (const action of ['delivered', 'read']) { const response = await ack(action); assert.equal(response.status, 200); assert.deepEqual(await response.json(), { ok: true }); }
    actor = foreign; assert.equal((await ack('delivered')).status, 403);
    actor = jane; originAllowed = false; assert.equal((await ack('read')).status, 403);
  } finally { f.close(); }
});

test("revoking a field session before ACK commit cannot publish delivery or read receipts", async () => {
  const f = fixture(); try {
    const thread = await create(f, owner, ['jane']);
    const message = await f.server.sendTeamMessage(owner, thread.id, 'Field-only', request(8201), f.db);
    f.sqlite.exec("INSERT INTO trade_field_sessions VALUES('field-session','business-a','jane','active','2099-01-01T00:00:00.000Z')");
    const fieldActor = { ...jane, actorUid: 'field-principal', fieldSessionId: 'field-session' };
    const revokedDb = { ...f.db, batch: statements => {
      f.sqlite.exec("UPDATE trade_field_sessions SET status='revoked' WHERE id='field-session'");
      return f.db.batch(statements);
    } };
    await assert.rejects(f.server.deliveredTeamConversation(fieldActor, thread.id, 1, revokedDb), /MESSAGE_ACCESS_REQUIRED/);
    assert.equal((await f.server.teamConversation(owner, thread.id, 0, f.db)).messages[0].receipt.status, 'sent');
    assert.equal(f.sqlite.prepare('SELECT delivered_at FROM trade_message_receipts WHERE message_id=?').get(message.id).delivered_at, '');
  } finally { f.close(); }
});

test("a new business team inbox returns HTTP 200 with no threads and its available teammates", async () => {
  const f = fixture(); try {
    const route = load("../src/app/api/trade-messages/route.ts", {
      "@/lib/trade-message-safety-server": {},
      "@/lib/admin-server": { sameOrigin: () => true, mfaErrorResponse: () => null, adminJson: (body, status = 200) => Response.json(body, { status }) },
      "@/lib/trade-access-server": { TradeAccessError: class extends Error {} },
      "@/lib/trade-communications-access": { requireTeamCommunicationAccess: async () => jane },
      "cloudflare:workers": { waitUntil: () => assert.fail("Reading an empty inbox cannot send a notification") },
      "@/lib/trade-push-server": {}, "@/lib/bounded-request-body.mjs": bounded,
      "@/lib/trade-messages-server": f.server,
    });
    const response = await route.GET(new Request("https://tlink.test/api/trade-messages"));
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.ok, true); assert.equal(result.memberId, jane.memberId);
    assert.deepEqual(result.threads, []); assert.equal(result.hasMore, false);
    assert.deepEqual(result.members.map(member => member.id).sort(), ["jane", "john", "owner"]);
    assert.equal(result.error, undefined);
  } finally { f.close(); }
});

test("message route rejects oversized UTF-8 bodies before any conversation mutation", async () => {
  const route = load("../src/app/api/trade-messages/route.ts", {
    "@/lib/trade-message-safety-server": {},
    "@/lib/admin-server": { sameOrigin:()=>true, mfaErrorResponse:()=>null, adminJson:(body,status=200)=>Response.json(body,{status}) },
    "@/lib/trade-access-server": {TradeAccessError:class extends Error {}},
    "@/lib/trade-communications-access": {requireTeamCommunicationAccess:async()=>owner},
    "cloudflare:workers":{waitUntil:()=>assert.fail("Oversized body scheduled notification")},
    "@/lib/trade-push-server":{notifyTeamMessage:()=>assert.fail("Oversized body dispatched notification")},
    "@/lib/bounded-request-body.mjs":bounded,
    "@/lib/trade-messages-server": {sendTeamMessage:()=>assert.fail("Oversized body reached message mutation")},
  });
  const response = await route.POST(new Request("https://tlink.test/api/trade-messages",{method:"POST",body:JSON.stringify({action:"send",body:"é".repeat(7000)})}));
  assert.equal(response.status,413);
});

test("notification deep links select an authorised conversation beyond the first inbox page",async()=>{
  const f=fixture();try{
    const target=await create(f,owner,["jane"]);
    f.sqlite.prepare("UPDATE trade_message_threads SET updated_at='2000-01-01' WHERE id=?").run(target.id);
    for(let i=1;i<=55;i++)await create(f,owner,["jane","john"],`Newer group ${i}`,request(i+100));
    const inbox=await f.server.messagesWorkspace(jane,"",1,f.db);
    assert.equal(inbox.threads.length,50);assert.equal(inbox.hasMore,true);assert.ok(!inbox.threads.some(thread=>thread.id===target.id));
    const selected=await f.server.messagesWorkspace(jane,"",1,f.db,target.id);
    assert.equal(selected.threads.length,1);assert.equal(selected.threads[0].id,target.id);assert.equal(selected.hasMore,false);
    for(const actor of [john,foreign])await assert.rejects(f.server.messagesWorkspace(actor,"",1,f.db,target.id),/MESSAGE_ACCESS_REQUIRED/);
    await assert.rejects(f.server.messagesWorkspace(jane,"",1,f.db,"missing-thread"),/MESSAGE_ACCESS_REQUIRED/);
    f.sqlite.exec("UPDATE trade_team_members SET status='suspended' WHERE id='jane'");
    await assert.rejects(f.server.messagesWorkspace(jane,"",1,f.db,target.id),/MESSAGE_ACCESS_REQUIRED/);
  }finally{f.close();}
});

function messageRouteFixture({sendFailure="",authFailure="",deferSave=false,deferPush=false}={}){
  const events=[],background=[];let releaseSave,releasePush,saved=false;
  const server={sendTeamMessage:async(actor,threadId,body,requestId,_db,attachmentIds)=>{events.push("send");assert.equal(actor,owner);assert.equal(threadId,"thread-a");assert.equal(body,"Hello");assert.equal(requestId,request(99));assert.deepEqual(attachmentIds,[]);if(deferSave)await new Promise(resolve=>{releaseSave=resolve;});if(sendFailure)throw new Error(sendFailure);saved=true;events.push("saved");return{id:"message-a",body:"Hello"};},
    messagesWorkspace:async(...args)=>{events.push({name:"workspace",args});return{threads:[{id:"thread-a",kind:"dm",members:[]}]};}};
  const route=load("../src/app/api/trade-messages/route.ts",{
    "@/lib/trade-message-safety-server": {},
    "@/lib/admin-server":{sameOrigin:()=>true,mfaErrorResponse:()=>null,adminJson:(body,status=200)=>Response.json(body,{status})},
    "@/lib/trade-access-server":{TradeAccessError:class extends Error{}},
    "@/lib/trade-communications-access":{requireTeamCommunicationAccess:async()=>{events.push("access");if(authFailure)throw new Error(authFailure);return owner;}},
    "cloudflare:workers":{waitUntil:promise=>{events.push("waitUntil");background.push(promise);}},
    "@/lib/trade-push-server":{notifyTeamMessage:async(actor,threadId,messageId)=>{assert.equal(saved,true);assert.equal(actor,owner);assert.equal(threadId,"thread-a");assert.equal(messageId,"message-a");events.push("notify");if(deferPush)await new Promise(resolve=>{releasePush=resolve;});return{failed:1};}},
    "@/lib/bounded-request-body.mjs":bounded,"@/lib/trade-messages-server":server,
  });
  return{route,events,background,releaseSave:()=>releaseSave(),releasePush:()=>releasePush()};
}
const sendRequest=()=>new Request("https://tlink.test/api/trade-messages",{method:"POST",body:JSON.stringify({action:"send",threadId:"thread-a",body:"Hello",requestId:request(99),attachmentIds:[]})});

test("saved messages schedule background notification without waiting for push acceptance",async()=>{
  const f=messageRouteFixture({deferSave:true,deferPush:true}),pending=f.route.POST(sendRequest());
  await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(f.events,["access","send"]);assert.equal(f.background.length,0);
  f.releaseSave();const response=await pending;assert.equal(response.status,200);assert.deepEqual(f.events,["access","send","saved","notify","waitUntil"]);
  assert.equal((await response.json()).message.id,"message-a");f.releasePush();await Promise.all(f.background);
});

test("failed authentication or message save never starts notification delivery",async()=>{
  for(const [options,status] of [[{authFailure:"AUTH_REQUIRED"},401],[{sendFailure:"MESSAGE_ACCESS_REQUIRED"},403],[{sendFailure:"MESSAGE_REQUEST_CONFLICT"},409]]){
    const f=messageRouteFixture(options);assert.equal((await f.route.POST(sendRequest())).status,status);assert.ok(!f.events.includes("notify"));assert.equal(f.background.length,0);
  }
});

test("thread view forwards the exact deep-link ID to the participant-scoped workspace lookup",async()=>{
  const f=messageRouteFixture(),response=await f.route.GET(new Request("https://tlink.test/api/trade-messages?view=thread&threadId=thread-a"));
  assert.equal(response.status,200);assert.deepEqual(f.events.at(-1),{name:"workspace",args:[owner,"",1,undefined,"thread-a"]});
  assert.deepEqual(await response.json(),{ok:true,thread:{id:"thread-a",kind:"dm",members:[]}});
});

test("team message input is bounded, plain text and gives groups a required simple name", () => {
  assert.equal(pure.teamMessageBody(" Hi "), "Hi");
  for (const body of ["", "a".repeat(2001), "bad\0", 123]) assert.throws(() => pure.teamMessageBody(body), /MESSAGE_INVALID/);
  assert.deepEqual(pure.teamThreadInput({ memberIds: ["jane", "jane"] }, "owner"), { memberIds: ["jane", "owner"], kind: "dm", subject: "", dmKey: '["jane","owner"]' });
  assert.throws(() => pure.teamThreadInput({ memberIds: ["jane", "john"] }, "owner"), /MESSAGE_SUBJECT_INVALID/);
  assert.throws(() => pure.teamThreadInput({ memberIds: ["owner"] }, "owner"), /MESSAGE_MEMBERS_INVALID/);
});

test("DMs are deterministic across both senders and a business owner cannot read other participants' DMs", async () => {
  const f = fixture(); try {
    const a = await create(f, jane, ["john"]), b = await create(f, john, ["jane"]);
    assert.equal(a.id, b.id);
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) count FROM trade_message_threads").get().count, 1);
    await f.server.sendTeamMessage(jane, a.id, "Private team message", request(2), f.db);
    assert.equal((await f.server.teamConversation(john, a.id, 0, f.db)).messages[0].senderName, "Jane");
    await assert.rejects(f.server.teamConversation(owner, a.id, 0, f.db), /MESSAGE_ACCESS_REQUIRED/);
    await assert.rejects(f.server.sendTeamMessage(owner, a.id, "Intercept", request(3), f.db), /MESSAGE_ACCESS_REQUIRED/);
    assert.equal((await f.server.messagesWorkspace(owner, "", 1, f.db)).threads.length, 0);
    assert.equal((await f.server.messagesWorkspace(jane, "", 1, f.db)).threads.length, 1);
  } finally { f.close(); }
});

test("group membership is business-bound and suspended or foreign people cannot be added", async () => {
  const f = fixture(); try {
    for (const memberIds of [["other"], ["inactive"], ["missing"]]) await assert.rejects(create(f, owner, memberIds), /MESSAGE_MEMBERS_INVALID/);
    const group = await create(f, owner, ["jane", "john"], "Installation crew");
    await f.server.sendTeamMessage(owner, group.id, "Team update", request(2), f.db);
    assert.equal((await f.server.teamConversation(jane, group.id, 0, f.db)).messages.length, 1);
    await assert.rejects(f.server.teamConversation(foreign, group.id, 0, f.db), /MESSAGE_ACCESS_REQUIRED/);
    f.sqlite.exec("UPDATE trade_team_members SET status='suspended' WHERE id='jane'");
    await assert.rejects(f.server.teamConversation(jane, group.id, 0, f.db), /MESSAGE_ACCESS_REQUIRED/);
    await assert.rejects(f.server.sendTeamMessage(jane, group.id, "Blocked", request(3), f.db), /MESSAGE_ACCESS_REQUIRED/);
    assert.equal((await f.server.teamConversation(john, group.id, 0, f.db)).messages.length, 1);
  } finally { f.close(); }
});

test("send replay is idempotent, actor-bound and conflicting request content is rejected", async () => {
  const f = fixture(); try {
    const thread = await create(f, owner, ["jane"]);
    const [one, two] = await Promise.all([1,2].map(() => f.server.sendTeamMessage(owner, thread.id, "Hello", request(2), f.db)));
    assert.equal(one.id, two.id);
    await assert.rejects(f.server.sendTeamMessage(owner, thread.id, "Different", request(2), f.db), /MESSAGE_REQUEST_CONFLICT/);
    const next = await f.server.sendTeamMessage(jane, thread.id, "Hi", request(2), f.db);
    assert.notEqual(next.id, one.id); assert.equal(next.sequence, 2);
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) count FROM trade_internal_messages").get().count, 2);
  } finally { f.close(); }
});

test("unread counts and older pages remain participant-only and read markers never move backwards", async () => {
  const f = fixture(); try {
    const thread = await create(f, owner, ["jane"]);
    for (let i=1;i<=45;i++) await f.server.sendTeamMessage(owner, thread.id, `Message ${i}`, request(i+1), f.db);
    assert.equal((await f.server.messagesWorkspace(jane, "", 1, f.db)).threads[0].unread, 45);
    const latest = await f.server.teamConversation(jane, thread.id, 0, f.db);
    assert.equal(latest.messages.length, 40); assert.equal(latest.hasOlder, true); assert.equal(latest.messages[0].sequence, 6);
    const older = await f.server.teamConversation(jane, thread.id, 6, f.db); assert.equal(older.messages.length, 5); assert.equal(older.hasOlder, false);
    await f.server.readTeamConversation(jane, thread.id, 45, f.db); await f.server.readTeamConversation(jane, thread.id, 2, f.db);
    assert.equal((await f.server.messagesWorkspace(jane, "", 1, f.db)).threads[0].unread, 0);
    await assert.rejects(f.server.readTeamConversation(john, thread.id, 45, f.db), /MESSAGE_ACCESS_REQUIRED/);
    await assert.rejects(f.server.readTeamConversation(jane, thread.id, 999, f.db), /MESSAGE_ACCESS_REQUIRED/);
  } finally { f.close(); }
});

test("SMS inbox lists only current authorised jobs and never includes another job's preview", async () => {
  const f = fixture(); try {
    const own = await f.server.customerMessageThreads(owner, "", 1, f.db); assert.equal(own.customerThreads.length, 1); assert.equal(own.customerThreads[0].latest, "Other job confidential");
    const staff = await f.server.customerMessageThreads(jane, "", 1, f.db); assert.equal(staff.customerThreads.length, 1); assert.equal(staff.customerThreads[0].jobNumber, "TLJ-ONE12345"); assert.equal(staff.customerThreads[0].latest, "Jane job message");
    assert.equal((await f.server.customerMessageThreads(jane, "TWO12345", 1, f.db)).customerThreads.length, 0);
    await assert.rejects(f.server.customerMessageThreads({ ...jane, canSendSms: false }, "", 1, f.db), /MESSAGE_SMS_ACCESS_REQUIRED/);
    f.sqlite.exec("UPDATE trade_team_members SET can_send_sms=0 WHERE id='jane'");
    assert.equal((await f.server.customerMessageThreads(jane, "", 1, f.db)).customerThreads.length, 0);
  } finally { f.close(); }
});

test("new-chat directory includes the owner, excludes other businesses and suspended members; field sessions revoke access", async () => {
  const f = fixture(); try {
    assert.deepEqual((await f.server.messagesWorkspace(jane, "", 1, f.db)).members.map(m => m.id).sort(), ["jane", "john", "owner"]);
    f.sqlite.exec("INSERT INTO trade_field_sessions VALUES('field','business-a','jane','active','2099-01-01')");
    const field = { ...jane, actorUid: "field-member:jane", fieldSessionId: "field" };
    await f.server.messagesWorkspace(field, "", 1, f.db);
    f.sqlite.exec("UPDATE trade_field_sessions SET status='revoked'");
    await assert.rejects(f.server.messagesWorkspace(field, "", 1, f.db), /MESSAGE_ACCESS_REQUIRED/);
  } finally { f.close(); }
});

test("quote questions remain available without SMS and respect current quote permission and job assignment", async () => {
  const f = fixture(); try {
    f.sqlite.exec("INSERT INTO trade_crm_quote_questions VALUES('q1','job-1','business-a','Can you explain the system?','open','2026-09-01'),('q2','job-2','business-a','Other job question','open','2026-09-02'),('q3','private-job','business-a','Protected question','open','2026-09-03'); UPDATE trade_team_members SET can_send_sms=0,can_view_quotes=1 WHERE id='jane'");
    const actor = { ...jane, canSendSms: false, canViewQuotes: true };
    const result = await f.server.customerMessageThreads(actor, "", 1, f.db);
    assert.deepEqual(result.questions.map(q => q.id), ["q1"]); assert.equal(result.customerThreads.length, 0);
    assert.equal((await f.server.messagesWorkspace(actor, "", 1, f.db)).canUseQuotes, true);
    f.sqlite.exec("UPDATE trade_team_members SET can_view_quotes=0 WHERE id='jane'");
    assert.equal((await f.server.customerMessageThreads(actor, "", 1, f.db)).questions.length, 0);
  } finally { f.close(); }
});

test("unified contact search normalises phone numbers but does not grant customer access or leak teammate phone fields", async () => {
  const f = fixture(); try {
    for (const phone of ["0412345678", "+61 412 345 678"]) assert.equal((await f.server.searchMessageContacts(owner, phone, f.db)).customerThreads[0].customerId, "customer");
    const staff = await f.server.searchMessageContacts({ ...jane, canSendSms: false }, "0412345678", f.db); assert.deepEqual(staff.customerThreads, []);
    const teammate = await f.server.searchMessageContacts(owner, "+61412111111", f.db); assert.deepEqual(teammate.members.map(m => m.id), ["jane", "john"]);
    assert.equal("phone" in teammate.members[0], false);
    assert.equal((await f.server.messagesWorkspace(jane, "", 1, f.db)).members.find(m => m.id === "owner").isOwner, true);
  } finally { f.close(); }
});

test("media-only send attaches once, rejects changed replay and cannot use another participant's upload", async () => {
  const f = fixture(); try {
    const thread = await create(f, owner, ["jane"]);
    const add = (id, uploader = "owner") => f.sqlite.prepare("INSERT INTO trade_message_media VALUES(?, 'business-a',?,'message','image',?,'','',?,'image/png',100,'pending','2026','2099')").run(id,uploader,thread.id,id);
    add("attachment-one-123456"); add("attachment-two-123456"); add("attachment-jane-12345", "jane");
    const saved = await f.server.sendTeamMessage(owner, thread.id, "", request(2), f.db, ["attachment-one-123456"]);
    const again = await f.server.sendTeamMessage(owner, thread.id, "", request(2), f.db, ["attachment-one-123456"]);
    assert.equal(saved.id, again.id); assert.equal(saved.attachments[0].id, "attachment-one-123456");
    await assert.rejects(f.server.sendTeamMessage(owner, thread.id, "", request(2), f.db, ["attachment-two-123456"]), /MESSAGE_REQUEST_CONFLICT/);
    await assert.rejects(f.server.sendTeamMessage(owner, thread.id, "", request(3), f.db, ["attachment-jane-12345"]), /MESSAGE_ACCESS_REQUIRED/);
    await assert.rejects(f.server.sendTeamMessage(owner, thread.id, "", request(4), f.db), /MESSAGE_INVALID/);
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) count FROM trade_internal_messages").get().count, 1);
    assert.equal(f.sqlite.prepare("SELECT state FROM trade_message_media WHERE id='attachment-two-123456'").get().state, "pending");
    assert.equal((await f.server.teamConversation(jane, thread.id, 0, f.db)).messages[0].attachments.length, 1);
  } finally { f.close(); }
});

test("membership revoked between initial access and atomic send prevents a message", async () => {
  const f = fixture(); try {
    const thread = await create(f, owner, ["jane"]), batch = f.db.batch;
    f.db.batch = async statements => { f.sqlite.exec("UPDATE trade_team_members SET status='suspended' WHERE id='jane'"); return batch(statements); };
    await assert.rejects(f.server.sendTeamMessage(jane, thread.id, "Blocked", request(2), f.db), /MESSAGE_ACCESS_REQUIRED/);
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) count FROM trade_internal_messages").get().count, 0);
  } finally { f.close(); }
});
