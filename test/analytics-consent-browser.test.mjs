import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";

const root = fileURLToPath(new URL("../", import.meta.url));
const executablePath = [process.env.TEST_BROWSER_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(p => p && existsSync(p));
const origin = "https://ausenergyassessments.com";
const key = "australian-energy-assessments-analytics-consent-v1";

test("optional Analytics cookies require a new choice and respect withdrawal across tabs", async t => {
  assert.ok(executablePath, "Set TEST_BROWSER_PATH to a Chromium browser");
  const bundle = await build({
    stdin: { resolveDir: root, loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import { AnalyticsConsent, AnalyticsPrivacyControl } from "./src/components/AnalyticsConsent";
      createRoot(document.getElementById("app")).render(<>
        <AnalyticsConsent />
        {location.pathname === "/privacy" && <AnalyticsPrivacyControl />}
      </>);
    ` },
    jsx: "automatic", bundle: true, write: false,
    plugins: [{ name: "test-route", setup(builder) {
      builder.onResolve({ filter: /^next[/]navigation$/ }, () => ({ path: "navigation", namespace: "fixture" }));
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ contents: "export const usePathname = () => location.pathname;" }));
    } }],
  });
  const browser = await chromium.launch({ executablePath, headless: true });
  t.after(() => browser.close());
  const context = await browser.newContext();
  const requests = [];
  // Intercept everything. No visits, cookies or enquiries reach a real service.
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.fulfill({ contentType: "text/html",
      body: '<!doctype html><title>AEA</title><div id="app"></div>' });
    requests.push(url.href);
    return route.fulfill({ contentType: "text/javascript", body: "" });
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  async function mount(tab, path) {
    await tab.goto(origin + path);
    await tab.addScriptTag({ content: bundle.outputFiles[0].text });
    await tab.waitForFunction(() => typeof window["ga-disable-G-3PGGJ0JX4H"] === "boolean");
  }
  const commands = () => page.evaluate(() => (window.dataLayer || []).map(command => Array.from(command)));
  const button = (tab, name) => tab.getByRole("button", { name, exact: true });
  await mount(page, "/");
  await button(page, "Decline").click();
  assert.equal(await page.evaluate(key => localStorage.getItem(key), key), "denied");
  await mount(page, "/guides/products");
  assert.equal(await button(page, "Allow").count(), 0);
  assert.deepEqual(await commands(), []);
  await page.evaluate(key => localStorage.setItem(key, "granted"), key);
  await mount(page, "/plan?email=private@example.test#private");
  assert.deepEqual(requests, []);
  assert.deepEqual(await commands(), []);
  await button(page, "Allow").click();
  await page.waitForFunction(() => window.dataLayer?.some(command => command[1] === "page_view"));
  const events = await commands();
  assert.deepEqual(events.map(e => e[0]), ["consent", "consent", "js", "config", "event"]);
  assert.equal(events[0][2].analytics_storage, "denied");
  assert.equal(events[1][2].analytics_storage, "granted");
  for (const field of ["ad_storage", "ad_user_data", "ad_personalization"]) assert.equal(events[1][2][field], "denied");
  assert.equal(events[3][2].send_page_view, false);
  assert.equal(events[3][2].allow_google_signals, false);
  assert.equal(events[3][2].cookie_expires, 90 * 86400);
  assert.equal(events[4][2].page_location, origin + "/plan");
  assert.doesNotMatch(JSON.stringify(events), /private|email=/);
  assert.deepEqual(requests, ["https://www.googletagmanager.com/gtag/js?id=G-3PGGJ0JX4H"]);

  const tab = await context.newPage();
  for (const path of ["/customer-hub/private", "/reports/safety/secret", "/direct-trade/dashboard", "/account", "/unknown/secret"]) {
    await mount(tab, path);
    assert.equal(await button(tab, "Allow").count(), 0);
    assert.equal(await tab.evaluate(() => window.dataLayer), undefined);
  }
  assert.equal(requests.length, 1);
  await mount(tab, "/privacy");
  await tab.evaluate(() => { document.cookie = "_ga=fake; path=/"; document.cookie = "theme=light; path=/"; });
  await button(tab, "Turn off analytics cookies").click();
  await page.waitForFunction(() => window["ga-disable-G-3PGGJ0JX4H"] === true);
  assert.equal((await commands()).at(-1)[2].analytics_storage, "denied");
  assert.equal(await tab.evaluate(() => document.cookie), "theme=light");
  await button(tab, "Allow analytics cookies").click();
  await page.waitForFunction(() => window["ga-disable-G-3PGGJ0JX4H"] === false);
  assert.equal((await commands()).filter(e => e[1] === "page_view").length, 2);
  const count = requests.length;
  await tab.addInitScript(() => Object.defineProperty(navigator, "globalPrivacyControl", { value: true }));
  await mount(tab, "/");
  assert.equal(requests.length, count);
  assert.equal(await tab.evaluate(() => window.dataLayer), undefined);
  const dnt = await context.newPage();
  await dnt.addInitScript(() => Object.defineProperty(navigator, "doNotTrack", { value: "1" }));
  await mount(dnt, "/plan");
  assert.equal(await dnt.evaluate(() => window.dataLayer), undefined);
  const blocked = await context.newPage();
  await blocked.addInitScript(() => Object.defineProperty(window, "localStorage", {
    get() { throw new DOMException("Storage blocked", "SecurityError"); },
  }));
  await mount(blocked, "/privacy");
  await button(blocked, "Allow").click();
  await blocked.getByText(/could not save your choice/).waitFor();
  assert.equal(await blocked.evaluate(() => window.dataLayer), undefined);
  assert.equal(requests.length, count);
  assert.deepEqual(errors, []);
});
