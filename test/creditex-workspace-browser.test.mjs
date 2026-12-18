import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright-core";

const browserPath = [process.env.FORM_QA_BROWSER, "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(path => path && existsSync(path));

// Keep the real portal, permissions, navigation, profile, dashboard and queue. Only the
// framework boundary and features outside this journey are substituted.
const fixtures = {
  "firebase/auth": `
    export function onAuthStateChanged(auth, notify) { notify(auth.currentUser); return () => {}; }
    const unexpected = () => { throw new Error("Unexpected account operation"); };
    export const browserPopupRedirectResolver = {}, GoogleAuthProvider = unexpected,
      signInWithEmailAndPassword = unexpected, signInWithPopup = unexpected, signOut = unexpected;`,
  "@/lib/firebase-client": "export const firebaseAuth = { currentUser: { uid: 'test-auditor', emailVerified: true, getIdToken: async () => 'local' } };",
  "./FirebaseMfa": "export const useFirebaseMfaChallenge = () => ({}), FirebaseAccountSecurity = () => null, FirebaseMfaChallenge = () => null;",
  "./CreditexInvitationSetup": "export const CreditexInvitationSetup = () => null;",
  "./CreditexJobAuditDesk": "export const CreditexJobAuditDesk = () => null;",
  "next/image": "export default function Image({ priority, ...props }) { return <img {...props}/>; }",
  "next/link": "export default function Link(props) { return <a {...props}/>; }",
};

async function portalBundle() {
  const { outputFiles } = await build({
    stdin: { loader: "tsx", resolveDir: process.cwd(), contents: `
      import { createRoot } from "react-dom/client";
      import { CreditexCompliancePortal } from "./src/components/CreditexCompliancePortal";
      createRoot(document.querySelector("#app")).render(<CreditexCompliancePortal/>);
    ` },
    bundle: true, write: false, jsx: "automatic", format: "iife", outfile: "creditex.js",
    alias: { "next/dynamic": "vinext/shims/dynamic" },
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [{ name: "local-portal", setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => {
        if (Object.hasOwn(fixtures, args.path)) return { path: args.path, namespace: "fixture" };
        if (args.kind === "dynamic-import" && args.path !== "./CreditexPlannedIntakeQueue") return { path: args.path, external: true };
      });
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: fixtures[args.path], loader: "tsx", resolveDir: process.cwd() }));
    } }],
  });
  return { script: outputFiles.find(file => file.path.endsWith(".js")).text,
    style: readFileSync("node_modules/tailwindcss/preflight.css", "utf8") + "\nbody{font-family:Arial,sans-serif}\n" + outputFiles.find(file => file.path.endsWith(".css")).text };
}

const displayName = "Alexandra " + "LongSurname".repeat(6);
const organisation = { code: "LOCAL", tradingName: "Southern Independent Electrical and Renewable Energy Services Australia" };
const member = { displayName, organisation, role: "auditor", permissions: ["jobs", "audit", "corrections", "customers", "tasks", "calculator"] };
const dashboard = { countsUnit: "activities", total: 9, awaitingAudit: 4, auditCompleted: 2, correctionsRequired: 1, readyForSubmission: 1, inProgress: 2 };
const job = { id: "fixture", jobId: "demo", jobNumber: "TLJ-TEST1234", customerName: "Customer" + "LongBusinessName".repeat(4),
  activityTitle: "Residential reverse cycle air conditioner replacement", serviceAddress: "301 Sample Parade, Melbourne VIC 3000",
  programCode: "VEU", certificateType: "VEEC", registryActivityCode: "6", installerBusiness: organisation.tradingName,
  assigneeLabel: displayName, lifecycle: { status: "complete", label: "Complete" }, createdAt: "2026-11-12T01:00:00Z" };

async function checkLayout(page, label, target) {
  const result = await target.evaluate(el => {
    let parent = el;
    while (parent && getComputedStyle(parent).backgroundColor === "rgba(0, 0, 0, 0)") parent = parent.parentElement;
    return { foreground: getComputedStyle(el).color, background: getComputedStyle(parent).backgroundColor,
      overflow: [...document.querySelectorAll("html, body, main, [role=tabpanel], [role=region]")]
        .filter(node => node.scrollWidth > node.clientWidth + 1).map(node => [node.id || node.nodeName, node.scrollWidth, node.clientWidth]) };
  });
  if (process.env.CREDITEX_QA_SCREENSHOTS) await page.screenshot({ path: join(process.env.CREDITEX_QA_SCREENSHOTS, label + ".png") });
  assert.deepEqual(result.overflow, [], label);
  const luminance = rgb => rgb.match(/\d+/g).slice(0, 3).map(channel => Number(channel) / 255)
    .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
    .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
  const [dark, light] = [result.foreground, result.background].map(luminance).sort((a, b) => a - b);
  assert.ok((light + 0.05) / (dark + 0.05) >= 4.5, JSON.stringify({ label, ...result }));
}

async function checkWorkspaceBar(page, label) {
  const summary = page.locator("[data-tlink-workspace-bar] summary");
  const selector = page.getByRole("combobox", { name: "TLink dashboard" });
  assert.equal(await summary.evaluate(el => el.closest("details").open), false);
  assert.equal(await selector.isVisible(), false);
  await summary.press("Enter");
  await selector.waitFor();
  assert.equal(await selector.inputValue(), "creditex");
  assert.ok(await selector.evaluate(el => {
    const { left, right, top, bottom } = el.getBoundingClientRect();
    return [left + 8, right - 8].every(x => [top + 8, bottom - 8].every(y => document.elementFromPoint(x, y) === el));
  }), "All four corners of the dashboard selector should be reachable");
  await checkLayout(page, label + "-expanded", selector);
  await summary.click();
  assert.equal(await selector.isVisible(), false);
  assert.equal(await summary.evaluate(el => el.closest("details").open), false);
}

test("Creditex links dashboard activity counts to the matching queue without a search delay", { skip: !browserPath && "Native browser unavailable" }, async t => {
  const { script, style } = await portalBundle();
  const browser = await chromium.launch({ executablePath: browserPath, headless: true });
  t.after(() => browser.close());
  for (const width of [1440, 390]) await t.test(width + "px workspace", async t => {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    t.after(() => page.close());
    page.setDefaultTimeout(10000);
    const errors = [], queries = [];
    const refresh = Promise.withResolvers();
    t.after(() => refresh.resolve());
    page.on("pageerror", error => { t.diagnostic(error.message); errors.push(error.message); });
    await page.route("**/*", route => {
      const request = route.request();
      const { pathname, searchParams } = new URL(request.url());
      const ok = body => route.fulfill({ json: { ok: true, ...body } });
      switch (pathname) {
        case "/creditex/compliance": return route.fulfill({ contentType: "text/html", body: '<!doctype html><div id="app"></div>' });
        case "/tlink-icon-192.png": return route.fulfill({ path: "public/tlink-icon-192.png" });
        case "/api/creditex/session": return ok({ member });
        case "/api/creditex/job-audit": return ok({ dashboard: queries.length ? dashboard : { ...dashboard, awaitingAudit: 0 } });
        case "/api/creditex/notifications": return ok({ items: [], unreadCount: 0 });
        case "/api/tlink/portals": return ok({ portals: ["trade", "admin", "creditex", "council"].map(id => ({ id, available: id === "creditex", status: id === "creditex" ? "ready" : "no_access" })) });
        case "/api/portal-profile-avatar": return ok({ memberId: "local", revision: "" });
        case "/api/portal-workspace-profile": return ok({ profile: request.postDataJSON() || { displayName, themeKey: "ocean_mint", colourMode: "day" } });
        case "/api/creditex/job-intents": {
          const audit = searchParams.get("audit");
          queries.push(audit);
          if (queries.length === 1) return refresh.promise.then(() => ok({ items: [job], total: 1, page: 1, totalPages: 1 }));
          return ok({ items: [{ ...job, auditCompleted: audit === "completed" }], total: 1, page: 1, totalPages: 1 });
        }
        default: errors.push("Unexpected request " + pathname); return route.abort();
      }
    });
    await page.goto("https://local.test/creditex/compliance");
    await page.addStyleTag({ content: style });
    await page.addScriptTag({ content: script });
    // Count scheduled search debounces instead of asserting wall time on shared CI.
    await page.evaluate(() => {
      const schedule = window.setTimeout;
      window.debounces = 0;
      document.addEventListener("click", () => performance.mark("navigate"), { capture: true });
      window.setTimeout = (fn, delay, ...args) => {
        if (delay === 180) window.debounces++;
        return schedule(fn, delay, ...args);
      };
    });
    const search = page.getByRole("search", { name: "Find in workspace" }).getByRole("combobox");
    for (const [mode, label, audit] of [["day", "Awaiting audit", "awaiting"], ["night", "Audits completed", "completed"]]) {
      const metric = page.getByRole("meter", { name: label });
      await metric.waitFor();
      if (mode === "night") await page.getByRole("button", { name: "Night mode" }).click();
      await page.locator('main[data-portal-mode="' + mode + '"]').waitFor();
      assert.equal(await page.getByRole("meter", { name: "Ready for submission" }).count(), 0);
      await checkLayout(page, width + "-" + mode + "-home", page.getByText(label, { exact: true }));
      await checkWorkspaceBar(page, width + "-" + mode);
      await page.evaluate(() => { window.debounces = 0; });
      if (mode === "day") await page.evaluate(() => {
        const watch = () => {
          const jobs = document.getElementById("creditex-panel-cases");
          if (jobs?.innerText.includes("Checking for updates")) performance.mark("emptyPreview");
          else requestAnimationFrame(watch);
        };
        document.addEventListener("click", () => requestAnimationFrame(watch), { capture: true, once: true });
      });
      await page.getByRole("button", { name: new RegExp(label) }).click();
      if (mode === "day") {
        // Hold the live response until the verified zero is actually visible.
        await page.getByText("No matching jobs", { exact: true }).waitFor();
        assert.equal(await page.getByText(/0 matching records · Checking for updates/).count(), 1);
        await page.waitForFunction(() => performance.getEntriesByName("emptyPreview").length);
        const elapsed = await page.evaluate(() => Math.round(performance.measure("firstEmpty", "navigate", "emptyPreview").duration));
        t.diagnostic("Local fixture, click to first empty preview frame before response " + elapsed + "ms");
        refresh.resolve();
      }
      const openJob = page.getByRole("button", { name: "Open job " + job.jobNumber });
      await openJob.waitFor();
      assert.equal(await page.getByText("No matching jobs", { exact: true }).count(), 0);
      const { elapsed, top } = await openJob.evaluate(button => {
        const request = performance.getEntriesByType("resource").findLast(entry => entry.name.includes("/api/creditex/job-intents?"));
        const click = performance.getEntriesByName("navigate").at(-1);
        return { elapsed: Math.round(request.startTime - click.startTime), top: Math.round(button.getBoundingClientRect().top) };
      });
      t.diagnostic(mode + " local fixture, click to queue request " + elapsed + "ms, first job at " + top + "px");
      assert.equal(new URL(page.url()).searchParams.get("workspace"), "cases");
      assert.equal(queries.at(-1), audit);
      assert.equal(await page.evaluate(() => window.debounces), 0);
      assert.ok(await page.getByRole("button", { name: label + " · Clear filter" }).isVisible());
      await checkLayout(page, width + "-" + mode + "-jobs", page.getByText(job.customerName, { exact: true }));
      assert.ok(top > 0 && top + 44 < page.viewportSize().height, "The first job must fit above the fold");
      if (width < 600) {
        const more = page.getByRole("button", { name: "Sort & more" });
        const sort = page.getByRole("button", { name: "Customer", exact: true });
        assert.equal(await sort.isVisible(), false);
        await more.click();
        await sort.waitFor();
        await checkLayout(page, width + "-" + mode + "-options", page.getByText("Certificate type", { exact: true }));
        await page.getByRole("button", { name: "Less", exact: true }).click();
        await more.waitFor();
        assert.equal(await sort.isVisible(), false);
      }
      if (mode === "day") {
        await search.fill("Submissions");
        assert.equal(await page.getByRole("listbox").getByRole("option", { name: "Submissions" }).count(), 0,
          "Job access alone must not offer the submission workspace");
        await search.fill("Home");
        await page.getByRole("listbox", { name: "Workspace sections" }).getByRole("option", { name: "Home dashboard" }).click();
      } else if (width < 600) {
        await page.getByRole("combobox", { name: "Workspace", exact: true }).selectOption("home");
      } else {
        await page.getByRole("tab", { name: "Home dashboard" }).click();
      }
      await page.getByRole("heading", { name: "Home dashboard" }).waitFor();
      assert.equal(new URL(page.url()).searchParams.get("workspace"), "home");
    }
    assert.deepEqual(queries, ["awaiting", "completed"]);
    await page.getByRole("button", { name: "Audit a job", exact: true }).click();
    await page.getByRole("button", { name: "Open job " + job.jobNumber }).waitFor();
    assert.equal(queries.at(-1), "awaiting", "The audit shortcut must open jobs waiting for review");
    await page.getByRole("button", { name: "Awaiting audit · Clear filter" }).waitFor();
    await search.fill(job.jobNumber);
    const searched = page.waitForRequest(request => {
      const url = new URL(request.url());
      return url.pathname === "/api/creditex/job-intents" && url.searchParams.get("search") === job.jobNumber;
    });
    await search.press("Enter");
    await searched;
    await page.getByRole("button", { name: "Open job " + job.jobNumber }).waitFor();
    assert.equal(await page.getByRole("searchbox", { name: "Search jobs" }).inputValue(), job.jobNumber);
    assert.deepEqual(queries, ["awaiting", "completed", "awaiting", null], "A job search must clear the prior audit filter");
    assert.deepEqual(errors, []);
  });
});
