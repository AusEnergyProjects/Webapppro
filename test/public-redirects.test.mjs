import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  canonicalAliasRedirectsEnabled,
  canonicalPublicTarget,
  publicRedirectTarget,
  shouldApplyCanonicalHostRedirect,
} from "../src/lib/public-redirects.mjs";

test("legacy public redirects are one-hop apex URLs and preserve the full query", () => {
  assert.equal(
    publicRedirectTarget("https://compare.ausenergyassessments.com/blog?cutover_audit=1&topic=solar&topic=battery"),
    "https://ausenergyassessments.com/guides?cutover_audit=1&topic=solar&topic=battery",
  );
  assert.equal(
    publicRedirectTarget("https://compare.ausenergyassessments.com/sitemap?source=legacy"),
    "https://ausenergyassessments.com/sitemap.xml?source=legacy",
  );
});

test("reviewed booking, resource and service URLs reach their canonical pages in one hop", () => {
  const aliases = [
    ["/book", "/book-an-assessment"],
    ["/e-learning-resource", "/guides"],
  ];
  for (const [source, target] of aliases) {
    const page = readFileSync(new URL(`../src/app${source}/page.tsx`, import.meta.url), "utf8");
    assert.ok(page.includes(`permanentRedirect("${target}")`), source);
  }
  for (const [source, target] of [
    ...aliases,
    ["/blog/commercial-energy-assessments-in-victoria--what-businesses-need-to-know", "/commercial-and-industrial-assessments"],
    ["/blog/how-to-choose-the-right-melbourne-energy-efficiency-services-for-your-home", "/trusted-suppliers"],
    ["/blog/melbourne-energy-efficiency-services--choosing-the-right-provider", "/trusted-suppliers"],
    ["/blog/enhancing-energy-efficiency--top-services-available-in-melbourne", "/assessments"],
    ["/blog/top-melbourne-energy-efficiency-services-to-boost-your-home-s-performance", "/assessments"],
  ]) {
    const destination = publicRedirectTarget(`https://www.ausenergyassessments.com${source}/?ref=legacy&ref=search`);
    assert.equal(destination, `https://ausenergyassessments.com${target}?ref=legacy&ref=search`, source);
    assert.equal(publicRedirectTarget(destination), null, source);
  }
});

test("unmatched aliases, promoted brands and unsupported article claims stay retired", () => {
  for (const path of [
    "/book/unknown",
    "/e-learning-resource-2",
    "/blog/how-to-conduct-a-diy-energy-audit-for-your-melbourne-home",
    "/blog/get-off-gas--leading-the-charge-for-a-greener-future",
    "/blog/maximizing-property-value-with-melbourne-property-energy-audits",
    "/blog/affordable-property-inspections-in-victoria--what-to-expect",
    "/blog/case-study--successful-energy-upgrades-in-melbourne-homes",
  ]) {
    assert.equal(publicRedirectTarget(`https://ausenergyassessments.com${path}`), null, path);
  }
});

test("approved article redirects tolerate a trailing slash and unknown paths fail closed", () => {
  assert.equal(
    publicRedirectTarget("https://compare.ausenergyassessments.com/blog/heat-pumps-in-australia--a-comprehensive-guide-for-homeowners/?ref=old"),
    "https://ausenergyassessments.com/guides/heat-pumps?ref=old",
  );
  assert.equal(
    publicRedirectTarget("https://compare.ausenergyassessments.com/blog/unreviewed-article"),
    null,
  );
  assert.equal(
    publicRedirectTarget("https://compare.ausenergyassessments.com/not-a-real-page"),
    null,
  );
});

test("public aliases and plain HTTP apex canonicalise in one hop", () => {
  for (const source of [
    "https://www.ausenergyassessments.com/faq?from=www",
    "https://compare.ausenergyassessments.com/faq?from=compare",
    "https://aea-energy-comparison.info294029.chatgpt.site/faq?from=sites",
    "http://ausenergyassessments.com/faq?from=http",
  ]) {
    const target = canonicalPublicTarget(source);
    assert.equal(new URL(target).origin, "https://ausenergyassessments.com");
    assert.equal(new URL(target).pathname, "/faq");
    assert.equal(new URL(target).search, new URL(source).search);
  }
});

test("canonical host redirects never absorb API posts or unknown hosts", () => {
  assert.equal(canonicalPublicTarget("https://ausenergyassessments.com/faq"), null);
  assert.equal(canonicalPublicTarget("https://compare.ausenergyassessments.com/api/leads"), null);
  assert.equal(canonicalPublicTarget("https://compare.ausenergyassessments.com/faq", "POST"), null);
  assert.equal(canonicalPublicTarget("https://attacker.example/faq"), null);
});

test("alias redirects remain off during candidate testing and turn on only with the exact cutover flag", () => {
  assert.equal(canonicalAliasRedirectsEnabled(undefined), false);
  assert.equal(canonicalAliasRedirectsEnabled({ APEX_CANONICAL_REDIRECTS_ENABLED: "false" }), false);
  assert.equal(canonicalAliasRedirectsEnabled({ APEX_CANONICAL_REDIRECTS_ENABLED: "TRUE" }), true);
  assert.equal(
    shouldApplyCanonicalHostRedirect("https://compare.ausenergyassessments.com/faq", {}),
    false,
  );
  assert.equal(
    shouldApplyCanonicalHostRedirect("https://compare.ausenergyassessments.com/faq", {
      APEX_CANONICAL_REDIRECTS_ENABLED: "true",
    }),
    true,
  );
  assert.equal(
    shouldApplyCanonicalHostRedirect("http://ausenergyassessments.com/faq", {}),
    true,
  );
});
