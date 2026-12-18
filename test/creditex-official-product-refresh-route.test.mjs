import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as bounded from "../src/lib/bounded-json-request.ts";
import { CreditexOfficialProductError } from "../src/lib/creditex-official-product-registry.ts";
import { canReviewGemsCounts } from "../src/lib/creditex-official-product-registry-server.ts";
import {
  CREDITEX_COMPLETE_REGISTER_TIMEOUT_MS,
  creditexProductRegistryRefreshDue,
  creditexRequiresCompleteRegisterImport,
} from "../src/lib/creditex-product-registry-maintenance.ts";

const source = fs.readFileSync(new URL("../src/app/api/creditex/official-products/route.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const dispatchHeader = "X-AEA-Creditex-Product-Registry-Dispatch";
const registryCode = "veu-approved-products";

function fixture({ reviewer, status = "stale", failed = true, queued = true, due = true, concurrentFutureRetry = false,
  continuationCode = registryCode, finishDuringWait = false } = {}) {
  const calls = [];
  const now = new Date();
  const registry = {
    registryCode, status, snapshotId: "accepted", recordCount: 76495,
    sourceSha256: "a".repeat(64), freshnessWindowHours: 48,
    lastCheckedAt: new Date(now.getTime() - (status === "current" ? 0 : 72 * 60 * 60 * 1000)).toISOString(),
    lastAttempt: { status: failed ? "failed" : "success", checkedAt: now.toISOString(), message: "" },
  };
  const result = { registry, products: [{ id: "accepted-product" }], brands: [], models: [] };
  const database = {};
  const targets = [{ registryCode: continuationCode }];
  const mocks = {
    "cloudflare:workers": { env: {} },
    "../../../../../db": { getD1: () => database },
    "@/lib/bounded-json-request": bounded,
    "@/lib/compliance-access-server": {
      ComplianceAccessError: class extends Error {},
      requireComplianceAccess: async (_, options) => {
        assert.deepEqual(options, { requiredPermission: "governance_manage", allowedRoles: ["admin"] });
        return { ...reviewer };
      },
    },
    "@/lib/creditex-calculator-access-server": {
      CreditexCalculatorAccessError: class extends Error {},
      requireCreditexCalculatorAccess: async () => ({ accessType: "compliance", identity: { ...reviewer } }),
    },
    "@/lib/creditex-calculator-route-response": {
      projectCreditexCalculatorReadResponse: (_access, value) => value,
      describeCreditexCalculatorRouteError: () => null,
    },
    "@/lib/creditex-official-product-registry": {
      CreditexOfficialProductError, CREDITEX_CALCULATOR_REQUIRED_PRODUCT_REGISTRY_CODES: [],
    },
    "@/lib/creditex-official-product-registry-server": {
      canReviewGemsCounts,
      searchOfficialProducts: async () => result,
      loadOfficialProductRegistryStatus: async () => registry,
      syncOfficialProductRegistry: async (_, target, options) => {
        calls.push({ target: target.registryCode, review: options.reviewedCountDecrease, step: options.gemsReviewStep });
        return {};
      },
    },
    "@/lib/creditex-official-product-registry-definitions": {
      creditexAutomaticProductRegistries: () => targets,
      creditexAutomaticProductRegistry: code => ({ registryCode: code }),
    },
    "@/lib/creditex-sres-registry-server": {},
    "@/lib/creditex-product-registry-maintenance": {
      CREDITEX_PRODUCT_REGISTRY_DISPATCH_HEADER: dispatchHeader,
      CREDITEX_COMPLETE_REGISTER_TIMEOUT_MS,
      creditexProductRegistryRefreshDue,
      creditexRequiresCompleteRegisterImport,
      withCreditexProductRegistryFleetLease: async (_, fn) => fn({ leaseId: "test-only" }),
      creditexAutomaticProductRegistryMaintenanceTargets: () => targets,
      seedDueCreditexProductRegistryRefreshRequests: async options => {
        assert.deepEqual(options, { database, targets });
        calls.push("seed");
        if (status === "stale") { queued = true; due = true; }
      },
      maintainNextCreditexProductRegistry: async (options) => {
        assert.deepEqual(options, { database, preferredRegistryCode: continuationCode, queuedOnly: true,
          returnScheduledFailures: true, scheduledOperationTimeoutMs: 120_000, targets });
        calls.push("maintain");
        if (finishDuringWait) { queued = false; due = false; }
      },
      hasDueCreditexProductRegistryRefreshRequest: async (db, codes) => {
        assert.equal(db, database); assert.deepEqual(codes, [continuationCode]);
        calls.push("due"); return queued && due;
      },
      hasQueuedCreditexProductRegistryRefreshRequest: async (db, codes) => {
        assert.equal(db, database); assert.deepEqual(codes, [continuationCode]);
        calls.push("queued"); return queued;
      },
      enqueueCreditexProductRegistryRefresh: async (db, code) => {
        assert.equal(db, database); assert.equal(code, registryCode);
        calls.push("enqueue"); queued = true; due = !concurrentFutureRetry;
      },
    },
  };
  const loadedModule = { exports: {} };
  new Function("require", "module", "exports", compiled)((name) => {
    if (!Object.hasOwn(mocks, name)) throw new Error(`Unexpected dependency: ${name}`);
    return mocks[name];
  }, loadedModule, loadedModule.exports);
  const get = () => loadedModule.exports.GET(new Request(
    "https://example.test/api/creditex/official-products?productKind=veu_air_conditioner&installationDate=2026-09-24",
  ));
  const continueRefresh = prefer => loadedModule.exports.GET(new Request(
    `https://example.test/api/creditex/official-products?continueRegistry=${continuationCode}`,
    { headers: prefer ? { Prefer: prefer } : {} },
  ));
  const url = "https://example.test/api/creditex/official-products";
  const statusRead = async () => (await loadedModule.exports.GET(new Request(url))).json();
  const submit = (code, extra = {}) => loadedModule.exports.POST(new Request(url, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "refresh-reviewed-decrease", registryCode: code,
      reviewNote: "Compared government CSV and JSON records.", sources: [
        { sourceKey: "gems-chillers", previousRecordCount: 12, acceptedRecordCount: 10 },
      ], ...extra }),
  }));
  return { get, continueRefresh, calls, result, registry, statusRead, submit };
}

test("GEMS uses the current signed-in administrator, rechecks access and cannot approve another registry", async () => {
  const reviewer = { uid: "admin-user", membershipId: "member", emailVerified: true, role: "admin",
    organisationCode: "CREDITEX-AU", organisationId: "org", governanceIdentityVerified: false };
  const { submit, calls, statusRead } = fixture({ reviewer });
  assert.equal((await statusRead()).canReviewGems, true);
  assert.equal((await submit("all")).status, 403);
  assert.equal((await submit("veu-approved-products")).status, 403);
  assert.equal((await submit("gems-products", { reviewedByUid: "other" })).status, 400);
  assert.equal((await submit("gems-products", { gemsAdmin: {} })).status, 400);
  assert.equal(calls.length, 0);
  assert.equal((await submit("gems-products")).status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].target, "gems-products");
  const { review } = calls[0];
  assert.equal(review.reviewedByUid, "admin-user");
  assert.equal(review.governanceIdentityVerified, undefined);
  assert.equal(review.gemsAdmin.membershipId, "member");
  assert.equal(await review.gemsAdmin.recheck(), true);
  reviewer.uid = "other-user";
  assert.equal(await review.gemsAdmin.recheck(), false);
  reviewer.uid = "admin-user";
  reviewer.permissions = ["governance"];
  assert.equal(await review.gemsAdmin.recheck(), false);
  assert.equal((await statusRead()).canReviewGems, false);
  assert.equal((await submit("gems-products")).status, 403);
  reviewer.permissions = ["governance", "governance_manage"];
  reviewer.organisationCode = "OTHER";
  assert.equal((await submit("gems-products")).status, 403);
  reviewer.organisationCode = "CREDITEX-AU";
  reviewer.governanceIdentityVerified = true;
  assert.equal((await submit("veu-approved-products")).status, 200);
  assert.equal(calls[1].review.governanceIdentityVerified, true);
  assert.equal(calls[1].review.gemsAdmin, undefined);
});

test("review steps require an authorised GEMS request with a valid continuation", async () => {
  const reviewer = { uid: "admin-user", membershipId: "member", emailVerified: true, role: "admin",
    organisationCode: "CREDITEX-AU", organisationId: "org", governanceIdentityVerified: false };
  const { submit, calls } = fixture({ reviewer });
  for (const gemsReviewStep of ["start", "b".repeat(64)]) {
    assert.equal((await submit("gems-products", { gemsReviewStep })).status, 200);
    assert.equal(calls.at(-1).step, gemsReviewStep);
    assert.equal(calls.at(-1).review.reviewedByUid, reviewer.uid);
  }
  assert.equal((await submit("gems-products", { gemsReviewStep: "invalid" })).status, 400);
  assert.equal((await submit("veu-approved-products", { gemsReviewStep: "start" })).status, 400);
  reviewer.permissions = ["governance"];
  assert.equal((await submit("gems-products", { gemsReviewStep: "b".repeat(64) })).status, 403);
  assert.equal(calls.length, 2);
});

test("ordinary picker continuation polls stay asynchronous and only dispatch due work", async () => {
  for (const [continuationCode, preference, due] of [
    ["gems-products", undefined, true], ["cer_sres_swh", "wait=119", true],
    ["gems-products", "invalid", false], [registryCode, "wait=120", true],
  ]) {
    const h = fixture({ continuationCode, due });
    const response = await h.continueRefresh(preference);
    assert.equal(response.status, due ? 202 : 200);
    assert.equal(response.headers.get(dispatchHeader), due ? continuationCode : null);
    assert.equal(response.headers.get("Preference-Applied"), null);
    assert.deepEqual(h.calls, ["queued", "due"]);
  }
});

test("waiting for an exact whole-register import returns current queue state without a second dispatch", async () => {
  for (const continuationCode of ["gems-products", "cer_sres_swh"]) {
    for (const [queued, due, finishDuringWait] of [[true, true, true], [true, true, false], [true, false, false], [false, false, false]]) {
      const h = fixture({ continuationCode, queued, due, finishDuringWait, status: "current", failed: false });
      const response = await h.continueRefresh("wait=120");
      const stillDue = due && !finishDuringWait;
      assert.equal(response.status, stillDue ? 202 : 200);
      assert.equal(response.headers.get("Preference-Applied"), "wait=120");
      assert.equal(response.headers.get("Retry-After"), stillDue ? "3" : null);
      assert.equal(response.headers.get(dispatchHeader), null);
      assert.deepEqual(await response.json(), { ok: true, refreshQueued: queued && !finishDuringWait, continuationDue: stillDue });
      const expected = due && queued ? ["due", "maintain", "queued", "due"] : ["due", "queued", "due"];
      if (continuationCode === "gems-products") expected.unshift("queued", ...queued ? [] : ["seed"]);
      assert.deepEqual(h.calls, expected);
    }
  }
});

test("stale picker searches dispatch a due durable retry during failed-attempt backoff", async () => {
  const h = fixture();
  assert.equal(creditexProductRegistryRefreshDue(h.registry), false);
  const response = await h.get();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get(dispatchHeader), registryCode);
  assert.deepEqual(await response.json(), { ok: true, ...h.result });
  assert.deepEqual(h.calls, ["due"]);
});

test("a waiting GEMS check can start due work without traffic or a health request", async () => {
  const h = fixture({ continuationCode: "gems-products", queued: false, due: false, failed: false });
  const response = await h.continueRefresh("wait=120");
  assert.equal(response.status, 202);
  assert.deepEqual(h.calls, ["queued", "seed", "due", "maintain", "queued", "due"]);
});

test("future retries remain deferred without repeated enqueue writes", async () => {
  for (const failed of [true, false]) {
    const h = fixture({ failed, due: false });
    for (let poll = 0; poll < 2; poll += 1) {
      const response = await h.get();
      assert.equal(response.status, 200);
      assert.equal(response.headers.get(dispatchHeader), null);
    }
    assert.equal(h.calls.includes("enqueue"), false);
    assert.deepEqual(h.calls, failed ? ["due", "due"] : ["due", "queued", "due", "queued"]);
  }
});

test("healthy current picker searches do not query the refresh queue", async () => {
  const h = fixture({ status: "current", failed: false, queued: false, due: false });
  const response = await h.get();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get(dispatchHeader), null);
  assert.deepEqual(h.calls, []);
});

test("an accepted current snapshot can still resume an already-due failed refresh", async () => {
  const h = fixture({ status: "current" });
  const response = await h.get();
  assert.equal(response.headers.get(dispatchHeader), registryCode);
  assert.deepEqual(h.calls, ["due"]);
});

test("a stale registry without queued work enqueues once and checks actual retry eligibility", async () => {
  for (const concurrentFutureRetry of [false, true]) {
    const h = fixture({ failed: false, queued: false, due: false, concurrentFutureRetry });
    const response = await h.get();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get(dispatchHeader), concurrentFutureRetry ? null : registryCode);
    assert.deepEqual(h.calls, ["due", "queued", "enqueue", "due"]);
  }
});
