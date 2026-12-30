import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const read = file => readFileSync(new URL(`../src/components/${file}.tsx`, import.meta.url), "utf8");
const compile = source => ts.transpileModule(source, { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
} }).outputText;
const hook = compile(readFileSync(new URL("../src/components/useConfirmedEnquiryAnalytics.ts", import.meta.url), "utf8"));
const consent = compile(read("AnalyticsConsent"));
const origin = "https://ausenergyassessments.com";
const accepted = { ok: true, reference: "AEA-20261230-12345678ABCD4ABC" };

function form(pathname = "/plan") {
  const events = [];
  const window = Object.assign(new EventTarget(), {
    location: { origin, pathname, search: "?email=private@example.com", hash: "#customer-id" },
    localStorage: { getItem: () => "analytics-cookies-v2" },
    requestAnimationFrame: () => 1,
    gtag: (...args) => events.push(args),
  });
  const document = {
    title: "Private", cookie: "", getElementById: () => ({}),
    documentElement: { hasAttribute: () => true, removeAttribute() {} },
  };
  const navigator = {};
  const dependencies = {
    react: { useRef: current => ({ current }), useState: () => ["enabled"], useEffect: callback => callback() },
    "react/jsx-runtime": {},
    "@/app/sitemap": { default: () => [{ url: origin + "/plan" }, { url: origin + "/" }] },
    "@/lib/public-site": { PUBLIC_SITE: { apexUrl: origin } },
  };
  function load(compiled) {
    const exported = {};
    new Function("require", "exports", "window", "document", "navigator", compiled)(
      name => {
        assert.ok(dependencies[name], `Unexpected dependency: ${name}`);
        return dependencies[name];
      }, exported, window, document, navigator,
    );
    return exported;
  }
  const standalone = load(hook);
  const track = standalone.useConfirmedEnquiryAnalytics();
  dependencies["./useConfirmedEnquiryAnalytics"] = standalone;
  dependencies["next/navigation"] = { usePathname: () => pathname };
  load(consent).AnalyticsConsent();
  events.length = 0;
  return { window, document, navigator, events, track };
}

test("one count per confirmed enquiry without reference, input values, title, referrer or query", () => {
  const { track, events } = form();
  track({ ...accepted, email: "private@example.com", notes: "Private" });
  track(accepted);
  const event = ["event", "generate_lead", { page_location: origin + "/plan", page_path: "/plan", page_referrer: "" }];
  assert.deepEqual(events, [event]);
  track({ ...accepted, reference: "AEA-20261230-00000000ABCD4ABC" });
  track(accepted);
  assert.deepEqual(events, [event, event]);
});

test("unconfirmed, filtered, replayed and malformed responses do not count", () => {
  const { track, events } = form();
  for (const result of [
    { ok: true, filtered: true }, { ...accepted, filtered: true }, { ...accepted, duplicate: true },
    { ...accepted, ok: false, received: true }, { ...accepted, ok: "true" }, { ok: true, reference: "contact@example.com" },
  ]) track(result);
  assert.deepEqual(events, []);
});

test("protected pages, opt-outs and navigation while sending suppress the event", () => {
  for (const path of ["/account", "/direct-trade/dashboard", "/direct-trade/messages", "/direct-trade/security",
    "/plan/print", "/council/program/demo", "/reports/safety/token", "/job-information/token", "/customer-hub/token"]) {
    const { track, events } = form(path);
    track(accepted);
    assert.deepEqual(events, [], path);
  }
  for (const disable of [
    f => { f.window.location.origin = "https://partner.example.com"; },
    f => { f.window.location.pathname = "/account"; },
    f => { f.window.localStorage.getItem = () => "denied"; },
    f => { f.window.localStorage.getItem = () => "granted"; },
    f => { f.window.localStorage.getItem = () => null; },
    f => { f.navigator.globalPrivacyControl = true; },
    f => { f.navigator.doNotTrack = "1"; },
    f => { f.window["ga-disable-G-3PGGJ0JX4H"] = true; },
    f => { f.document.documentElement.hasAttribute = () => false; },
  ]) {
    const instance = form();
    disable(instance);
    instance.track(accepted);
    assert.deepEqual(instance.events, []);
  }
});

test("analytics failures cannot make a saved enquiry look unsuccessful", () => {
  const { window, track } = form("/");
  window.gtag = () => { throw new Error("Google tag unavailable"); };
  assert.doesNotThrow(() => track(accepted));
});

test("only the four active enquiry forms measure after HTTP success, excluding demo and council requests", () => {
  for (const name of ["QuickUpgradeEnquiryDialog", "PublicRentalAssessmentRequestForm", "PublicPlanEnquiryForm", "EnergyAssistantWidget"]) {
    const source = read(name);
    assert.equal(source.match(/\btrackConfirmedEnquiry\(/g)?.length, 1, name);
    assert.match(source, /if \(!response\.ok \|\| (?:!result\.ok|record\?\.ok !== true)\)[\s\S]*?throw new Error\([\s\S]*?trackConfirmedEnquiry\((?:result|record)\)/);
  }
  assert.match(read("QuickUpgradeEnquiryDialog"), /if \(demonstration\)[\s\S]*?return;[\s\S]*?if \(!councilReference && !councilBranding\) trackConfirmedEnquiry/);
  assert.doesNotMatch(read("electricity/NativeElectricityComparator"), /trackConfirmedEnquiry/);
});
