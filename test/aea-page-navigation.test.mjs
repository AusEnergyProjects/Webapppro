import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { build } from "esbuild";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const routes = [
  "basix-nsw", "nathers-for-new-homes", "nathers-whole-of-home", "home-energy-rating-for-existing-homes",
  "minimum-rental-standards", "commercial-and-industrial-assessments", "communities-schools", "trusted-suppliers",
  "blower-door-thermal-imaging", "guides", ...[
    "batteries", "solar", "cooking", "hot-water", "certificate-prices", "ev-charging", "heating", "heat-pumps",
    "home-energy-assessment-myths", "home-energy-upgrades", "project-preparation", "insulation-draught-proofing",
    "green-building-certifications-australia", "prepare-for-home-energy-assessment", "free-home-energy-assessments",
    "ncc-nathers-basix",
  ].map((slug) => `guides/${slug}`),
];

// Render the route templates with the site chrome and interactive widgets excluded.
const require = createRequire(import.meta.url);
const { outputFiles } = await build({
  stdin: {
    contents: routes.map((route, index) => `export { default as page${index} } from "./src/app/${route}/page";`).join("\n"),
    resolveDir: fileURLToPath(new URL("../", import.meta.url)),
  },
  bundle: true, write: false, platform: "node", format: "cjs", jsx: "automatic",
  external: ["react", "next/link", "next/image", "*.css", "*/ComparatorChrome", "*/AeaServiceEnquiryButton", "*/CertificatePriceTracker"],
});
const pages = { exports: {} };
new Function("require", "module", "exports", outputFiles[0].text)((name) => {
  if (name.endsWith("/ComparatorChrome")) return { SiteHeader: () => null, SiteFooter: () => null };
  if (name.endsWith("/CertificatePriceTracker")) return { CertificatePriceTracker: () => null };
  if (name.endsWith("/AeaServiceEnquiryButton")) return { AeaServiceEnquiryButton: () => React.createElement("button", null, "Enquire") };
  if (name.endsWith(".css")) return {};
  if (name === "next/link") return "a";
  if (name === "next/image") return () => null;
  return require(name);
}, pages, pages.exports);

const nextSteps = {
  "guides/heat-pumps": ["/guides/products/hot-water", "/guides/products/air-conditioning"],
  "guides/free-home-energy-assessments": ["/assessments#existing-home-choice", "/book-an-assessment"],
  "guides/certificate-prices": ["/calculator", "/wholesale-electricity"],
  "guides/cooking": ["/guides/project-preparation", "/plan"],
  "guides/ev-charging": ["/guides/products/ev-chargers", "/compare"],
};

for (const [index, route] of routes.entries()) {
  test(`/${route} has one usable route to each listed section`, () => {
    const html = renderToStaticMarkup(React.createElement(pages.exports[`page${index}`]));
    const hero = html.match(/<header class="guide-hero[^"]*">([\s\S]*?)<\/header>/)?.[1];
    assert.ok(hero);
    for (const href of nextSteps[route] ?? []) assert.ok(html.includes('href="' + href + '"'), href);
    if (route.startsWith("guides")) {
      const graphs = [...html.matchAll(/<script type="application\/ld\+json">(.+?)<\/script>/g)].map(match => JSON.parse(match[1]));
      const nodes = graphs.flatMap(graph => graph["@graph"] ?? [graph]);
      const page = nodes.find(node => ["WebPage", "CollectionPage"].includes(node["@type"]));
      assert.equal(page?.url, "https://ausenergyassessments.com/" + route);
      const trail = page.breadcrumb?.itemListElement ?? nodes.find(node => node["@type"] === "BreadcrumbList").itemListElement;
      assert.equal(trail.at(-1).item, page.url);
    }
    if (["guides", "guides/solar", "guides/batteries", "guides/certificate-prices"].includes(route)) {
      assert.doesNotMatch(hero, /On this page/);
      return;
    }
    assert.match(hero, /<summary>On this page<\/summary>/);
    const targets = [...hero.matchAll(/href="#([^"]+)"/g)].map((match) => match[1]);
    assert.ok(targets.length >= 3);
    assert.equal(new Set(targets).size, targets.length);
    for (const id of targets) {
      assert.equal(html.split(`id="${id}"`).length - 1, 1, id);
      assert.match(html, new RegExp(`<h2 [^>]*id="${id}"[^>]*tabindex="-1"`, "i"));
    }
    if (route === "guides/home-energy-assessment-myths") assert.match(hero, /Myth 1\. NatHERS/);
    if (route === "guides/project-preparation") assert.match(html, /id="evidence-first"/);
    if (route === "basix-nsw") assert.match(hero, /href="#assessment-service-contact"/);
    if (route === "nathers-for-new-homes") {
      assert.doesNotMatch(hero, /Booking and contact/);
      assert.equal(html.match(/<button>Enquire<\/button>/g)?.length, 1);
    }
  });
}
