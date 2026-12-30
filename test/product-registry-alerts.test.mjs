import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { projectCreditexCalculatorReadResponse } from "../src/lib/creditex-calculator-route-response.ts";
import { CREDITEX_CALCULATOR_REQUIRED_PRODUCT_REGISTRY_CODES, CREDITEX_PRODUCT_REGISTRY_REFRESH_DESIGNS } from "../src/lib/creditex-official-product-registry.ts";

const { outputFiles } = await build({
  entryPoints: ["src/components/ProductRegistryAlerts.tsx"], write: false, bundle: true, format: "cjs",
  external: ["react", "react/jsx-runtime"], outfile: "product-alerts.js",
});
const compiled = { exports: {} };
Function("module", "require", outputFiles.find(file => file.path.endsWith(".js")).text)(compiled, () => ({}));
const { productRegistryAlerts } = compiled.exports;

function healthy() {
  return { ok: true, registries: CREDITEX_CALCULATOR_REQUIRED_PRODUCT_REGISTRY_CODES.map(registryCode =>
    CREDITEX_PRODUCT_REGISTRY_REFRESH_DESIGNS[registryCode].refreshMode === "automatic"
      ? { registryCode, status: "current", lastCheckedAt: "2026-12-16T00:00:00Z", lastAttempt: { status: "unchanged" },
          readiness: { calculatorReady: true, refreshReady: true } }
      : { registryCode, status: "unavailable", lastCheckedAt: null, lastAttempt: null, readiness: { refreshReady: false } }) };
}

test("a failed update appears even if the last published snapshot can still serve the calculator", () => {
  const body = healthy();
  assert.deepEqual(productRegistryAlerts(body), []);
  const gems = body.registries.find(row => row.registryCode === "gems-products");
  gems.lastAttempt = { status: "failed", message: "private detail" };
  const alerts = productRegistryAlerts(body);
  assert.deepEqual(alerts.map(row => row.code), ["gems-products"]);
  assert.doesNotMatch(JSON.stringify(alerts), /private detail/);
  gems.status = "stale";
  gems.lastAttempt.status = "success";
  assert.equal(productRegistryAlerts(body)[0].reason, "update overdue");
});

test("a GEMS 503 explains automatic recovery without leaking an internal diagnostic", () => {
  const body = healthy();
  const gems = body.registries.find(row => row.registryCode === "gems-products");
  gems.lastAttempt = { status: "failed", message: "Official source gems-air-conditioners returned HTTP 503." };
  for (const access of ["compliance", "installer", "public_quote"]) {
    const payload = projectCreditexCalculatorReadResponse(access, body);
    const [issue] = productRegistryAlerts(payload);
    assert.equal(issue.outage, true);
    assert.match(issue.reason, /government appliance list was unavailable/);
    assert.match(issue.reason, /retry automatically/);
    assert.doesNotMatch(issue.reason, /503|gems-air-conditioners/);
    if (access !== "compliance") assert.doesNotMatch(JSON.stringify(payload), /503|gems-air-conditioners/);
  }
  gems.lastAttempt.message += " private diagnostic";
  const installer = projectCreditexCalculatorReadResponse("installer", body);
  assert.doesNotMatch(JSON.stringify(installer), /private diagnostic|503|gems-air-conditioners/);
  assert.equal(productRegistryAlerts(installer)[0].reason, "update failed");
  gems.lastAttempt.message = "Official source gems-air-conditioners returned HTTP 500.";
  assert.equal(productRegistryAlerts(body)[0].reason, "update failed");
  gems.lastAttempt.status = "unchanged";
  assert.deepEqual(productRegistryAlerts(body), []);
});

test("a confirmed GEMS review hold has an actionable reason for both dashboard projections", () => {
  const body = healthy();
  const gems = body.registries.find(row => row.registryCode === "gems-products");
  gems.lastAttempt = { status: "failed", checkedAt: "2026-12-17T00:00:00Z" };
  assert.equal(productRegistryAlerts(body)[0].reason, "update failed");
  gems.countReviewRequired = true;
  const reason = productRegistryAlerts(body)[0].reason;
  assert.match(reason, /Administrator review required/);
  delete gems.countReviewRequired;
  gems.recordCount = 50;
  gems.lastAttempt.message = "Official source counts decreased (gems-chillers:33->31). Exact reviewed approval is required.";
  assert.equal(productRegistryAlerts(body)[0].reason, reason);
});

test("missing, duplicated and malformed registry responses cannot look healthy", () => {
  const body = healthy();
  body.registries = body.registries.filter(row => row.registryCode !== "nsw-tessa-products");
  body.registries.push(body.registries.find(row => row.registryCode === "cer_sres_swh"));
  assert.deepEqual(productRegistryAlerts(body).map(row => row.code), ["cer_sres_swh", "nsw-tessa-products"]);
  for (const value of [null, {}, { ok: false, registries: [] }]) assert.throws(() => productRegistryAlerts(value));
});
