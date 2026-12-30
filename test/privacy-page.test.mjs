import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const directory = path.dirname(fileURLToPath(import.meta.url));
const read = (relativePath) => fs.readFileSync(path.resolve(directory, relativePath), "utf8");
const privacy = read("../src/app/privacy/page.tsx");
const analyticsConsent = read("../src/components/AnalyticsConsent.tsx");
const lazyAssistant = read("../src/components/LazyEnergyAssistantWidget.tsx");
const layout = read("../src/app/layout.tsx");
const integrations = read("../src/app/direct-trade/integrations/page.tsx");
const siteFooter = read("../src/components/SiteFooter.tsx");
const upload = read("../src/components/JobInformationUpload.tsx");
const sitemap = read("../src/app/sitemap.ts");

test("the public privacy route covers the operational data boundary", () => {
  assert.match(privacy, /Privacy notice/);
  assert.match(privacy, /Protected leads and direct customers/);
  assert.match(privacy, /Wattzun AI conversations/);
  assert.match(privacy, /Calling Wattzun in protected workspaces/);
  assert.match(privacy, /sent to OpenAI for transcription/);
  assert.match(privacy, /does not save recordings or conversations to our server/);
  assert.match(privacy, /preferences are saved in that browser for the signed-in user and selected workspace/);
  assert.match(privacy, /Up to 40 recent messages, a small conversation summary and the home profile/);
  assert.match(privacy, /kept in that browser for up to 30 days/);
  assert.match(privacy, /stateless guide endpoint/);
  assert.match(privacy, /bounded set of recent conversation turns/);
  assert.match(privacy, /bounded home-profile summary/);
  assert.match(privacy, /relevant maintained energy guidance to an external AI processing provider/);
  assert.match(privacy, /provider-side response storage disabled/);
  assert.match(privacy, /Planner photos, document attachments and contact details are not included in that question context/);
  assert.match(privacy, /processed transiently and not saved to server storage or sent to an external AI provider/);
  assert.match(privacy, /Newer details you tell Wattzun AI override conflicting profile or saved-plan answers/);
  assert.match(privacy, /does not create or read a server-side conversation record/);
  assert.match(privacy, /conversation text is not placed in analytics/);
  assert.match(privacy, /random first-party security cookie and short-lived, one-way security counters/);
  assert.match(privacy, /do not contain conversation text, a raw network address or a cross-device identity/);
  assert.match(privacy, /Wattzun AI does not use a visitor fingerprint/);
  assert.match(privacy, /Basic website analytics/);
  assert.match(privacy, /uses Google Analytics on public information pages to count visits/);
  assert.match(privacy, /Google Analytics stays off until you choose Allow/);
  assert.match(privacy, /does not create Google Analytics cookies/);
  assert.match(privacy, /sends a manual page view when a public page path changes and turns off the tag's automatic initial page view/);
  assert.match(privacy, /Google signals, advertising storage and advertising personalisation are turned off/);
  assert.match(privacy, /outside Australia, including in the United States/);
  assert.match(privacy, /Turning analytics off stops future measurement and clears the analytics cookies/);
  assert.match(privacy, /<AnalyticsPrivacyControl \/>/);
  assert.match(privacy, /Measurement stays disabled on protected account, operations, job-link and report-link pages/);
  assert.doesNotMatch(privacy, /No customer question or conversation content is sent to a paid external AI service/);
  assert.match(privacy, /Optional Energy Guide contact requests/);
  assert.match(privacy, /Marketing consent is separate and off/);
  assert.match(privacy, /does not attach the raw conversation/);
  assert.match(privacy, /separately chooses trade sharing/);
  assert.match(privacy, /Customer evidence must relate directly to the requested work/);
  assert.match(privacy, /Google Calendar, Outlook, Xero, MYOB or QuickBooks/);
  assert.match(privacy, /does not offer payment-provider connections or initiate customer payments/);
  assert.match(privacy, /do not sell personal information/i);
  assert.match(privacy, /info@ausenergyassessments\.com/);
  assert.match(privacy, /Email, name and phone are shared only when the household ticks those choices/);
  assert.doesNotMatch(privacy, /\bCreditex\b/);
  assert.match(privacy, /Telnyx processes the phone numbers, call connection and audio/);
  assert.match(privacy, /press 1 to agree/);
  assert.match(privacy, /saved privately against that audit/);
  assert.match(privacy, /Open trade workspace/);
});

test("optional analytics stays off until an explicit cookie choice and continues to exclude advertising", () => {
  assert.match(layout, /<AnalyticsConsent \/>/);
  assert.match(analyticsConsent, /G-3PGGJ0JX4H/);
  assert.match(analyticsConsent, /australian-energy-assessments-analytics-consent-v1/);
  assert.match(analyticsConsent, /if \(preference === undefined\) return/);
  assert.match(analyticsConsent, /PRIVATE_PATH_PREFIXES/);
  assert.match(analyticsConsent, /PRIVATE_PATH_PREFIXES = \[[\s\S]*?"\/direct-trade\/reset-password"[\s\S]*?\];/);
  assert.match(lazyAssistant, /print\|pdf\|reset-password/);
  assert.match(analyticsConsent, /pathname\.includes\("\/print\/"\)/);
  assert.match(analyticsConsent, /pathname\.includes\("\/pdf\/"\)/);
  assert.match(analyticsConsent, /choice === CONSENT_DENIED/);
  assert.match(analyticsConsent, /preference !== "enabled" \|\| !analyticsAllowed/);
  assert.match(analyticsConsent, /document\.createElement\("script"\)/);
  assert.match(analyticsConsent, /googletagmanager\.com\/gtag\/js\?id=/);
  assert.match(analyticsConsent, /localStorage\.setItem\(CONSENT_STORAGE_KEY, choice\)/);
  assert.match(analyticsConsent, /"consent", "default"/);
  assert.match(analyticsConsent, /ad_personalization: "denied"/);
  assert.match(analyticsConsent, /ad_storage: "denied"/);
  assert.match(analyticsConsent, /ad_user_data: "denied"/);
  assert.match(analyticsConsent, /analytics_storage: "denied"/);
  assert.equal(analyticsConsent.match(/analytics_storage: "granted"/g)?.length, 1);
  assert.match(analyticsConsent, /readAnalyticsPreference\(\) !== "enabled"/);
  assert.match(analyticsConsent, /PUBLIC_PATHS\.has\(pathname\)/);
  assert.match(analyticsConsent, /allow_ad_personalization_signals: false/);
  assert.match(analyticsConsent, /allow_google_signals: false/);
  assert.match(analyticsConsent, /send_page_view: false/);
  assert.match(analyticsConsent, /trackPageView\(pathname\)/);
  assert.doesNotMatch(analyticsConsent, /send_page_view: true/);
  assert.match(analyticsConsent, /function disableGoogleAnalytics\(\)[\s\S]*?window\["ga-disable-G-3PGGJ0JX4H"\] = true;[\s\S]*?clearGoogleAnalyticsCookies\(\);/);
  assert.match(analyticsConsent, /navigator\.globalPrivacyControl === true/);
  assert.match(analyticsConsent, /navigator\.doNotTrack === "1"/);
  assert.match(analyticsConsent, /PREFERENCE_CHANGE_EVENT/);
  assert.match(analyticsConsent, /new CustomEvent\(PREFERENCE_CHANGE_EVENT, \{ detail: choice \}\)/);
  assert.match(analyticsConsent, /Turn off analytics cookies/);
  assert.match(analyticsConsent, /Allow analytics cookies/);
  assert.doesNotMatch(analyticsConsent, /Help us improve this website/);
  assert.doesNotMatch(analyticsConsent, /position: "fixed"/);
  assert.doesNotMatch(layout, /googletagmanager|G-3PGGJ0JX4H/);
  assert.doesNotMatch(analyticsConsent, /dangerouslySetInnerHTML/);
  assert.equal(analyticsConsent.match(/"page_view"/g)?.length, 1);
});

test("private safety report capabilities never become public analytics paths", () => {
  const prefixes = analyticsConsent.match(/const PRIVATE_PATH_PREFIXES = \[[\s\S]*?\];/)?.[0];
  const allowed = analyticsConsent.match(/function analyticsAllowedOnPath\(pathname: string\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(prefixes && allowed, "Actual analytics path guard must exist");
  const guard = vm.runInNewContext(`${prefixes}\n${allowed.replace("pathname: string", "pathname")}\nanalyticsAllowedOnPath`);
  for (const pathname of ["/reports/safety", "/reports/safety/record.secret", "/reports/safety/record.secret/", "/rental-report/record.secret", "/direct-trade/dashboard", "/creditex/compliance"]) {
    assert.equal(guard(pathname), false, pathname);
  }
  for (const pathname of ["/guides/products/hot-water", "/compare", "/reports/safety-guide"]) assert.equal(guard(pathname), true, pathname);
});

test("Worker response retains private safety report headers on HTML, API and downloads", async () => {
  const worker = read("../worker/index.ts");
  const guard = worker.match(/function secureResponse\([\s\S]*?\n\}/)?.[0];
  assert.ok(guard, "Actual response guard must exist");
  const runtime = guard.replace("response: Response, request: Request, environment?: unknown", "response, request, environment");
  const secure = vm.runInNewContext(`${runtime}\nsecureResponse`, {
    Headers, Response, URL, PRIVATE_HTML_CACHE_CONTROL: "private, no-store, max-age=0", releaseIdentityFromEnvironment: () => "",
  });
  for (const [pathname, contentType] of [["/reports/safety/id.secret", "text/html;charset=utf-8"], ["/api/trade-safety-check-report?token=id.secret", "application/json"], ["/api/trade-safety-check-report?token=id.secret&view=pdf", "application/pdf"]]) {
    const response = secure(new Response("example", { headers: { "content-type": contentType, "cache-control": "private, no-store", "referrer-policy": "no-referrer" } }), new Request(`https://ausenergyassessments.com${pathname}`));
    assert.match(response.headers.get("cache-control"), /private, no-store/);
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    assert.match(response.headers.get("x-robots-tag"), /noindex, nofollow/);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  }
  const ordinary = secure(new Response("public", { headers: { "content-type": "text/html" } }), new Request("https://ausenergyassessments.com/compare"));
  assert.equal(ordinary.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.equal(ordinary.headers.get("x-robots-tag"), null);
});

test("business mailbox privacy distinguishes send access and retained records from disconnection", () => {
  assert.match(privacy, /Business email connections/);
  assert.match(privacy, /Google or Microsoft mailbox/);
  assert.match(privacy, /authorised team members[\s\S]*within their existing permissions/);
  assert.match(privacy, /account identifier and email address/);
  assert.match(privacy, /encrypts stored access and refresh tokens/);
  assert.match(privacy, /does not read inbox messages or import replies/);
  assert.match(privacy, /recipient, subject, message and attachments/);
  assert.match(privacy, /sender, recipient, subject, acting user, time and provider result/);
  assert.match(privacy, /clears the stored tokens and disables further use of the connection/);
  assert.match(privacy, /does not delete sent mail, customer documents or retained submission records/);
  assert.match(privacy, /revoked separately through Google or Microsoft/);
  assert.match(privacy, /request review or deletion of retained information/);
  assert.match(privacy, /https:\/\/developers\.google\.com\/terms\/api-services-user-data-policy/);
  assert.match(privacy, /Limited Use requirements/);
});

test("customer evidence and shared navigation resolve to the public privacy route", () => {
  assert.match(upload, /href="\/privacy"/);
  assert.match(siteFooter, /href="\/privacy"[^>]*>Privacy and analytics/);
  assert.match(sitemap, /"\/privacy"/);
});

test("the public integration route explains the TLink OAuth application purpose", () => {
  assert.match(integrations, /Connect your business tools to TLink/);
  assert.match(integrations, /applicationName: "TLink"/);
  assert.match(integrations, /siteName: "TLink"/);
  assert.match(integrations, /canonical: "\/direct-trade\/integrations"/);
  assert.match(integrations, /calendar\.events permission/);
  assert.match(integrations, /calendar connection does not read Gmail or contacts/);
  assert.match(integrations, /reading accepted external events in the displayed schedule\s+period/);
  assert.match(integrations, /external calendar view is private to the business owner/);
  assert.match(integrations, /Business email is a separate sending connection/);
  assert.match(integrations, /does not\s+ask for your mailbox password or read your inbox through this connection/);
  assert.match(integrations, /provider&apos;s own website/);
  assert.match(sitemap, /"\/direct-trade\/integrations"/);
});
