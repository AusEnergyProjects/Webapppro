import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import ts from "typescript";
import * as recent from "../src/lib/privileged-sign-in.ts";

test("a refreshed token cannot extend administrator sign-in recency", () => {
  const now = 2_000_000_000;
  assert.equal(recent.recentAccessSignIn({ authTime: now - 1800 }, now), true);
  assert.equal(recent.recentAccessSignIn(undefined, now), false);
  for (const authTime of [now - 1801, now + 1, now - 0.5, String(now), NaN, Infinity, 0, undefined]) {
    assert.equal(recent.recentAccessSignIn({ authTime, iat: now, secondFactor: "phone" }, now), false);
  }
});

const output = ts.transpileModule(fs.readFileSync(new URL("../src/app/api/admin/admins/route.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`CREATE TABLE admin_users (
    id TEXT PRIMARY KEY, firebase_uid TEXT UNIQUE NOT NULL, email TEXT UNIQUE NOT NULL,
    display_name TEXT, role TEXT, status TEXT, invited_by_uid TEXT, last_login_at TEXT, created_at TEXT, updated_at TEXT
  );
  INSERT INTO admin_users (id, firebase_uid, email, role, status) VALUES
    ('owner','owner-uid','owner@example.test','owner','active'),
    ('staff','staff-uid','staff@example.test','support','active');`);
  const admin = { uid: "owner-uid", authTime: 0 };
  const alerts = [], audits = [];
  const state = { db, admin, alerts, audits, beforeWrite: () => {} };
  const deps = {
    "../../../../../db": { getD1: () => ({
      prepare: sql => ({ bind: (...args) => ({
        first: async () => db.prepare(sql).get(...args),
        run: async () => { state.beforeWrite(); return { meta: db.prepare(sql).run(...args) }; },
      }) }),
    }) },
    "@/lib/privileged-sign-in": recent,
    "@/lib/admin-server": {
      ADMIN_ROLES: ["owner", "admin", "reviewer", "support"],
      requireAdminIdentity: async (_, roles) => { assert.deepEqual(roles, ["owner"]); return admin; },
      adminJson: (body, status = 200) => Response.json(body, { status }),
      adminError: error => { throw error; }, sameOrigin: () => true,
      cleanAdminText: value => value || "", writeAdminAudit: async (...args) => audits.push(args),
    },
    "@/lib/admin-notifications": { createAdminNotification: async alert => alerts.push(alert) },
  };
  const route = {};
  new Function("exports", "require", output)(route, key => {
    assert.ok(Object.hasOwn(deps, key), key);
    return deps[key];
  });
  const send = (method, body) => route[method](new Request("https://example.test/api/admin/admins", {
    method, body: JSON.stringify(body),
  }));
  return { state, send };
}

test("new access requires fresh verified sign-in, but suspension can proceed immediately", async t => {
  const { state, send } = fixture(t);
  const now = Math.floor(Date.now() / 1000);
  const invite = { email: "new@example.test", role: "admin", authTime: now };
  const promote = { id: "staff", role: "owner", status: "active" };
  assert.equal((await send("POST", invite)).status, 403);
  assert.equal((await send("PATCH", promote)).status, 403);
  assert.equal(state.alerts.length, 0);
  assert.equal(state.audits.length, 0);
  assert.equal((await send("PATCH", { ...promote, role: "support", status: "suspended" })).status, 200);
  assert.equal((await send("PATCH", { ...promote, role: "support" })).status, 403);
  state.admin.authTime = now;
  assert.equal((await send("POST", invite)).status, 201);
  assert.equal((await send("POST", invite)).status, 409);
  assert.equal((await send("PATCH", promote)).status, 200);
  assert.equal((await send("PATCH", { id: "owner", role: "owner", status: "suspended" })).status, 409);
  assert.equal(state.db.prepare("SELECT role FROM admin_users WHERE id='staff'").get().role, "owner");
  assert.equal(state.audits.length, 3);
  assert.deepEqual(state.alerts.map(alert => alert.eventType), [
    "security.admin_access_changed", "security.admin_invited", "security.admin_access_changed",
  ]);
  assert.ok(state.alerts.every(alert => !JSON.stringify(alert).includes("@example.test")));
});

test("administrator writes recheck the acting owner's role at commit time", async t => {
  const { state, send } = fixture(t);
  state.admin.authTime = Math.floor(Date.now() / 1000);
  state.beforeWrite = () => state.db.exec("UPDATE admin_users SET status='suspended' WHERE id='owner'");
  assert.equal((await send("PATCH", { id: "staff", role: "admin", status: "active" })).status, 409);
  state.db.exec("UPDATE admin_users SET status='active' WHERE id='owner'");
  assert.equal((await send("POST", { email: "new@example.test", role: "owner" })).status, 409);
  assert.equal(state.db.prepare("SELECT COUNT(*) n FROM admin_users").get().n, 2);
  assert.equal(state.db.prepare("SELECT role FROM admin_users WHERE id='staff'").get().role, "support");
  assert.equal(state.alerts.length, 0);
  assert.equal(state.audits.length, 0);
});
