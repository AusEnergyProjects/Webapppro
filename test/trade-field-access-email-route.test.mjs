import { mfaErrorResponse } from "./helpers/admin-response-fixture.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import ts from "typescript";

import { tradeFieldAccessEmail } from "../src/lib/trade-field-access-email.ts";
import * as delegation from "../src/lib/trade-team-delegation.ts";
import { migratedDataforceSqlite } from "./helpers/trade-dataforce-database.mjs";

const source = fs.readFileSync(new URL("../src/app/api/trade-team/field-access/route.ts", import.meta.url), "utf8");

const { sqlite } = migratedDataforceSqlite();
test.after(() => sqlite.close());
sqlite.exec(`
  INSERT INTO trade_team_members (id,owner_uid,member_uid,email,display_name,status,can_manage_team,invited_at,created_at,updated_at)
    VALUES ('manager','owner-1','manager-uid','manager@example.test','Manager','active',1,'','',''),
           ('member-1','owner-1','worker-uid','worker@example.test','Worker','active',0,'','','');
`);
test.beforeEach(() => sqlite.exec("BEGIN"));
test.afterEach(() => sqlite.exec("ROLLBACK"));

function loadRoute({ configured = true, deliveryFails = false, issueError = "", access, beforeWrite } = {}) {
  const sent = [];
  const revoked = [];
  let issueCalls = 0;
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    fileName: "src/app/api/trade-team/field-access/route.ts",
  }).outputText;
  const moduleRecord = { exports: {} };
  const mocks = {
    "../../../../../db": { getD1: () => ({
      prepare: sql => ({ bind: (...values) => ({
        first: async () => sqlite.prepare(sql).get(...values),
        run: () => { beforeWrite?.(); sqlite.prepare(sql).run(...values); },
      }) }),
    }) },
    "@/lib/trade-team-delegation": delegation,
    "@/lib/admin-server": { mfaErrorResponse,
      adminJson: (value, status = 200) => Response.json(value, { status }),
      cleanAdminText: (value, maximum) => String(value || "").trim().slice(0, maximum),
      sameOrigin: () => true,
    },
    "@/lib/trade-mobile-device-revocation": { abortMemberDeviceUploads: async () => {} },
    "@/lib/trade-field-session-server": {
      issueFieldSetupPin: async ({ signInCheck }) => {
        if (access && !access.isOwner) signInCheck.run();
        issueCalls += 1;
        if (issueError) throw new Error(issueError);
        return {
          id: "code-1",
          displayName: "Test Worker",
          username: "test1",
          pin: "123456",
          expiresAt: "2026-08-31T10:00:00.000Z",
          recipientEmail: "worker@example.com",
        };
      },
      revokeIssuedFieldSetupPin: async (ownerUid, memberId, codeId) => revoked.push({ ownerUid, memberId, codeId }),
      revokeMemberFieldAccess: async (ownerUid, memberId, actorUid, signInCheck) => {
        if (actorUid !== ownerUid) signInCheck.run();
        revoked.push({ ownerUid, memberId });
      },
    },
    "@/lib/trade-field-access-email": { tradeFieldAccessEmail },
    "@/lib/service-reminder-delivery": {
      serviceReminderProviderConfiguration: () => ({ email: { configured } }),
      sendServiceReminderProviderMessage: async (message) => {
        sent.push(message);
        if (deliveryFails) throw new Error("provider rejected message");
        return { provider: "resend", providerMessageId: "email-1", providerStatus: "sent" };
      },
    },
    "@/lib/trade-team-server": {
      requireInstallerTeamAccess: async () => access ?? { ownerUid: "owner-1", actorUid: "owner-1", isOwner: true },
      canManageTeam: actor => actor.isOwner || actor.canManageTeam,
    },
  };
  const require = (specifier) => {
    if (Object.hasOwn(mocks, specifier)) return mocks[specifier];
    throw new Error(`Unexpected module dependency: ${specifier}`);
  };
  new Function("require", "module", "exports", output)(require, moduleRecord, moduleRecord.exports);
  return { route: moduleRecord.exports, sent, revoked, issueCalls: () => issueCalls };
}

function issue(route, action = "issue_pin", memberId = "member-1") {
  return route.POST(new Request("https://compare.example/api/trade-team/field-access", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, memberId }),
  }));
}

const manager = { ownerUid: "owner-1", actorUid: "manager-uid", memberId: "manager", isOwner: false,
  canManageTeam: true, jobScope: "own", scheduleScope: "own" };

test("delegated managers cannot issue or revoke the owner's sign-in or a member's broader permissions", async () => {
  const context = loadRoute({ access: manager });
  for (const change of ["member_uid='owner-1'", "can_view_invoices=1", "can_edit_team_permissions=1",
    "job_scope='team'", "schedule_scope='team'"]) {
    sqlite.exec(`SAVEPOINT target; UPDATE trade_team_members SET ${change} WHERE id='member-1'`);
    for (const action of ["issue_pin", "revoke"]) {
      const response = await issue(context.route, action);
      assert.equal(response.status, 403);
      const payload = await response.json();
      assert.equal(payload.setup, undefined);
      assert.match(payload.error, /business owner/);
    }
    assert.equal(context.issueCalls(), 0);
    assert.deepEqual(context.sent, []);
    assert.deepEqual(context.revoked, []);
    sqlite.exec("ROLLBACK TO target; RELEASE target");
  }
});

test("a manager can issue and revoke within their grants and retain their own setup, only in the selected business", async () => {
  const context = loadRoute({ access: manager });
  assert.equal((await issue(context.route)).status, 201);
  assert.equal((await issue(context.route, "revoke")).status, 200);
  assert.equal((await issue(context.route, "issue_pin", manager.memberId)).status, 201);
  assert.equal(context.sent.length, 2);
  assert.equal(context.revoked.length, 1);
  const other = loadRoute({ access: { ...manager, ownerUid: "other" } });
  assert.equal((await issue(other.route)).status, 404);
  assert.equal(other.issueCalls(), 0);
});

test("a permission editor still cannot issue access beyond their grants, including new saved grants", () => {
  const target = sqlite.prepare("SELECT * FROM trade_team_members WHERE id='member-1'").get();
  const admin = { ...manager, canEditTeamPermissions: true };
  assert.equal(delegation.canManageMemberSignIn(admin, target), true);
  assert.equal(delegation.canManageMemberSignIn(admin, { ...target, owner_uid: "other" }), false);
  for (const key of Object.keys(target).filter(key => key.startsWith("can_"))) {
    const hasGrant = key === "can_manage_team" || key === "can_edit_team_permissions";
    assert.equal(delegation.canManageMemberSignIn(admin, { ...target, [key]: 1 }), hasGrant, key);
  }
});

test("issue and revoke recheck the actor, target rights and delivery address before changing access", async () => {
  for (const change of ["can_manage_team=0 WHERE id='manager'", "can_view_quotes=1 WHERE id='member-1'",
    "email='changed@example.test' WHERE id='member-1'"]) {
    for (const action of ["issue_pin", "revoke"]) {
      sqlite.exec("SAVEPOINT stale");
      const context = loadRoute({ access: manager, beforeWrite: () => sqlite.exec(`UPDATE trade_team_members SET ${change}`) });
      const response = await issue(context.route, action);
      assert.equal(response.status, 409);
      assert.equal((await response.json()).code, "MEMBER_SIGN_IN_CHANGED");
      assert.equal(context.issueCalls(), 0);
      assert.deepEqual(context.sent, []);
      assert.deepEqual(context.revoked, []);
      sqlite.exec("ROLLBACK TO stale; RELEASE stale");
    }
  }
});

test("TLink PIN email contains the exact username, PIN, expiry and app link", () => {
  const email = tradeFieldAccessEmail({
    recipientName: "Test <Worker>",
    username: "test1",
    pin: "123456",
    expiresAt: "2026-08-31T10:00:00.000Z",
    appUrl: "https://compare.example/direct-trade/field-app",
  });
  assert.match(email.subject, /TLink app username and PIN/);
  assert.match(email.body, /Username: test1/);
  assert.match(email.body, /One-time PIN: 123456/);
  assert.match(email.body, /Open or install TLink/);
  assert.match(email.html, /Test &lt;Worker&gt;/);
  assert.doesNotMatch(`${email.subject}\n${email.body}\n${email.html}`, /[\u2013\u2014]/);
});

test("successful PIN creation emails the saved address and returns a one-time display", async () => {
  const context = loadRoute();
  const response = await issue(context.route);
  const payload = await response.json();
  assert.equal(response.status, 201, payload.error);
  assert.equal(payload.setup.username, "test1");
  assert.equal(payload.setup.pin, "123456");
  assert.equal(payload.setup.deliveredTo, "worker@example.com");
  assert.equal("id" in payload.setup, false);
  assert.equal(context.sent.length, 1);
  assert.equal(context.sent[0].recipient, "worker@example.com");
  assert.equal(context.sent[0].messageType, "tlink_field_setup");
  assert.deepEqual(context.revoked, []);
});

test("provider failure cancels the new PIN and returns a clear retryable error", async () => {
  const context = loadRoute({ deliveryFails: true });
  const response = await issue(context.route);
  const payload = await response.json();
  assert.equal(response.status, 502);
  assert.equal(payload.code, "FIELD_EMAIL_DELIVERY_FAILED");
  assert.match(payload.error, /PIN was cancelled/);
  assert.deepEqual(context.revoked, [{ ownerUid: "owner-1", memberId: "member-1", codeId: "code-1" }]);
});

test("missing provider configuration fails before a PIN is created", async () => {
  const context = loadRoute({ configured: false });
  const response = await issue(context.route);
  const payload = await response.json();
  assert.equal(response.status, 503);
  assert.equal(payload.code, "FIELD_EMAIL_NOT_CONFIGURED");
  assert.equal(context.issueCalls(), 0);
  assert.equal(context.sent.length, 0);
});

test("missing worker email is reported without a generic server error", async () => {
  const context = loadRoute({ issueError: "FIELD_EMAIL_REQUIRED" });
  const response = await issue(context.route);
  const payload = await response.json();
  assert.equal(response.status, 409);
  assert.equal(payload.code, "FIELD_EMAIL_REQUIRED");
  assert.match(payload.error, /Add and save an email address/);
});
