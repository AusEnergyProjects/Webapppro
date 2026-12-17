import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { gemsCountReview, gemsReviewProgress, gemsReviewWasPublished } from "../src/lib/creditex-gems-count-review.ts";

function status(message, overrides = {}) {
  return {
    registryCode: "gems-products", status: "stale", recordCount: 50,
    lastAttempt: { status: "failed", checkedAt: "2026-11-25T04:01:00Z", message },
    ...overrides,
  };
}
const failure = pairs => `Official source counts decreased (${pairs}). Exact reviewed approval is required.`;

test("review supplies every observed GEMS pair and ignores other registries", () => {
  const registry = status(failure("gems-air-conditioners:33->31, gems-electric-motors:17->15"));
  const review = gemsCountReview([{ ...registry, registryCode: "different" }, registry]);
  assert.deepEqual(review.sources, [
    { sourceKey: "gems-air-conditioners", previousRecordCount: 33, acceptedRecordCount: 31 },
    { sourceKey: "gems-electric-motors", previousRecordCount: 17, acceptedRecordCount: 15 },
  ]);
  assert.equal(review.attemptAt, registry.lastAttempt.checkedAt);
  assert.equal(gemsCountReview([]), null);
});

test("partial messages, unrelated failures, duplicates and invalid counts cannot be approved", () => {
  for (const message of [
    failure("gems-chillers:33->31").slice(0, -1),
    failure("gems-chillers:33->31, another-source:10->2"),
    failure("gems-chillers:33->31, gems-chillers:33->31"),
    failure("gems-chillers:4->5"), failure("gems-chillers:4->0"),
    failure("gems-chillers:9999999999999999999999->2"),
    "The last controlled registry refresh did not complete.",
  ]) assert.deepEqual(gemsCountReview([status(message)]).sources, []);
  const registry = status(failure("gems-chillers:33->31"));
  for (const attempt of [{...registry.lastAttempt, checkedAt: null}, {...registry.lastAttempt, status: "success"}]) {
    assert.deepEqual(gemsCountReview([{...registry, lastAttempt: attempt}]).sources, []);
  }
});

test("a review succeeds only when the returned reviewed snapshot is current with its published count", () => {
  const result = {registryCode: "gems-products", snapshotId: "registered-snapshot", recordCount: 31, reviewedCountDecrease: true};
  const registry = { ...result, status: "current" };
  const response = {ok: true, results: [result], registries: [registry]};
  assert.equal(gemsReviewWasPublished(response).recordCount, 31);
  for (const changed of [{snapshotId: "previous"}, {status: "stale"}, {recordCount: 33}]) {
    assert.equal(gemsReviewWasPublished({...response, registries: [{...registry, ...changed}]}), null);
  }
  assert.equal(gemsReviewWasPublished({...response, results: [{...result, reviewedCountDecrease: false}]}), null);
  assert.equal(gemsReviewWasPublished({ok: true, queued: true}), null);
});

test("only verified GEMS staging progress can advance a review", () => {
  const key = "f".repeat(64);
  const pending = { registryCode: "gems-products", complete: false, gemsReviewStep: key,
    stagedRecordCount: 7, recordCount: 10 };
  const response = { ok: true, results: [pending] };
  assert.deepEqual(gemsReviewProgress(response), { step: key, staged: 7, total: 10 });
  assert.equal(gemsReviewWasPublished(response), null);
  for (const changed of [{ complete: true }, { gemsReviewStep: "start" }, { stagedRecordCount: 11 },
    { stagedRecordCount: -1 }, { recordCount: 0 }, { registryCode: "other" }]) {
    assert.equal(gemsReviewProgress({ ...response, results: [{ ...pending, ...changed }] }), null);
  }
});

const browserPath = [process.env.FORM_QA_BROWSER, "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(path => path && existsSync(path));

test("GEMS controls follow server approval access without extra login or client-supplied authority", {
  skip: !browserPath && "Native browser unavailable",
}, async () => {
  const { outputFiles } = await build({
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import { CreditexGemsCountReview } from "./src/components/CreditexGemsCountReview";
      const api = async (path, init, options) => {
        window.requests.push([path, init?.method ?? "GET"]);
        if (init?.body) {
          window.body = JSON.parse(init.body);
          window.reviewTimeout = options?.requestTimeoutMs;
          if (window.body.gemsReviewStep === "start") {
            await new Promise(done => { window.finishReview = done; });
            return { ok: true, results: [{ registryCode: "gems-products", complete: false,
              gemsReviewStep: "a".repeat(64), stagedRecordCount: 0, recordCount: 10 }] };
          }
        }
        return {registries: [window.registry], canReviewGems: window.allowed};
      };
      createRoot(document.body.appendChild(document.createElement("div"))).render(
        <CreditexGemsCountReview api={api} />);
    ` }, outfile: "gems-count-review.js", jsx: "automatic", format: "iife", bundle: true, write: false,
  });
  const script = outputFiles.find(file => file.path.endsWith(".js")).text;
  const browser = await chromium.launch({ executablePath: browserPath, headless: true });
  try {
    for (const allowed of [undefined, false, true]) {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      await page.addStyleTag({ content: outputFiles.find(file => file.path.endsWith(".css")).text });
      await page.evaluate(state => Object.assign(window, state), {
        registry: status(failure("gems-chillers:12->10")), requests: [], allowed,
      });
      await page.addScriptTag({ content: script });
      await page.getByText("Review GEMS product counts", { exact: true }).click();
      await page.getByRole("button", { name: "Check latest GEMS status" }).click();
      await page.getByRole("row", { name: "chillers 12 10" }).waitFor();
      assert.equal(await page.getByText(/Only Creditex administrators/).count(), allowed ? 0 : 1);
      assert.equal(await page.getByRole("textbox", { name: /Reason for accepting/ }).count(), allowed ? 1 : 0);
      assert.equal(await page.getByRole("button", { name: /Approve these decreases/ }).count(), allowed ? 1 : 0);
      assert.equal(await page.locator('input[type="password"]').count(), 0);
      assert.deepEqual(await page.evaluate(() => window.requests), [["/api/creditex/official-products", "GET"]]);
      for (const night of [false, true]) {
        const colors = await page.evaluate(dark => {
          const style = document.body.style;
          style.color = "#603700";
          style.setProperty("--portal-ink", dark ? "#edf8f4" : "#123b3c");
          style.setProperty("--portal-soft", dark ? "#203a43" : "#f3f7f8");
          const panel = document.querySelector("details");
          return {
            text: [...panel.querySelectorAll("summary, p, caption, th, td, label")].map(el => getComputedStyle(el).color),
            background: getComputedStyle(panel).backgroundColor,
            overflow: document.documentElement.scrollWidth > window.innerWidth,
          };
        }, night);
        assert.equal(colors.overflow, false);
        assert.equal(colors.background, night ? "rgb(32, 58, 67)" : "rgb(243, 247, 248)");
        assert.deepEqual([...new Set(colors.text)], [night ? "rgb(237, 248, 244)" : "rgb(18, 59, 60)"]);
      }
      if (allowed) {
        const approve = page.getByRole("button", { name: /Approve these decreases/ });
        assert.equal(await approve.isEnabled(), false);
        await page.getByRole("textbox", { name: /Reason for accepting/ }).fill("The official source files agree with this change.");
        await approve.click();
        assert.equal(await page.evaluate(() => window.reviewTimeout), 300_000);
        assert.equal(await approve.isEnabled(), false);
        await page.getByText(/Keep this tab open/).waitFor();
        await page.evaluate(() => window.finishReview());
        await page.getByText(/Publication could not be verified/).waitFor();
        assert.deepEqual(await page.evaluate(() => window.requests.map(r => r[1])), ["GET", "POST", "POST"]);
        assert.deepEqual(await page.evaluate(() => window.body), {
          action: "refresh-reviewed-decrease", registryCode: "gems-products", gemsReviewStep: "a".repeat(64),
          reviewNote: "The official source files agree with this change.",
          sources: [{ sourceKey: "gems-chillers", previousRecordCount: 12, acceptedRecordCount: 10 }],
        });
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
});

test("the owner cannot verify their own login and a separate reviewer must actively attest again after a method change", {
  skip: !browserPath && "Native browser unavailable",
}, async () => {
  const { outputFiles } = await build({
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import { AdminCreditexOwnerVerification } from "./src/components/AdminCreditexOwnerVerification";
      const api = async (path, init) => {
        if (!init?.body) return {ok: true, state: window.mode, membershipId: "owner-id"};
        window.posted.push([path, JSON.parse(init.body)]);
        return {ok: true, state: "verified"};
      };
      createRoot(document.body.appendChild(document.createElement("div"))).render(
        <AdminCreditexOwnerVerification api={api} />);
    ` }, outfile: "owner.js", jsx: "automatic", format: "iife", bundle: true, write: false,
  });
  const browser = await chromium.launch({ executablePath: browserPath, headless: true });
  try {
    for (const mode of ["self", "review", "verified", "unavailable"]) {
      const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
      await page.evaluate(value => { window.mode = value; window.posted = []; }, mode);
      await page.addScriptTag({ content: outputFiles.find(file => file.path.endsWith(".js")).text });
      await page.getByText({
        self: /A different platform owner must sign in/,
        unavailable: /Check the named administrator/,
        verified: /James Morris is verified/,
        review: /Verify James Morris/,
      }[mode]).waitFor();
      const button = page.getByRole("button", { name: "Record permanent verification" });
      if (mode === "review") {
        await page.getByText("Verify James Morris", { exact: true }).click();
        assert.equal(await button.isEnabled(), false);
        const method = page.getByRole("combobox");
        const check = page.getByRole("checkbox");
        await method.selectOption("video_call");
        await check.check();
        assert.equal(await button.isEnabled(), true);
        await method.selectOption("in_person");
        assert.equal(await button.isEnabled(), false);
        await check.check();
        await button.click();
        await page.getByText(/James Morris is verified/).waitFor();
        assert.deepEqual(await page.evaluate(() => window.posted), [["/api/admin/creditex-owner-verification",
          { membershipId: "owner-id", method: "in_person", confirmed: true }]]);
      } else {
        assert.deepEqual(await page.evaluate(() => window.posted), []);
      }
      assert.equal(await page.locator("button").count(), 0);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
