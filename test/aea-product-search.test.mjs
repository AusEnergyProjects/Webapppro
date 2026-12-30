import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import * as site from "../src/lib/public-site.ts";
import * as ratings from "../src/lib/product-ratings.ts";
import * as hotWater from "../src/lib/product-hot-water.ts";
import * as cards from "../src/components/product-comparison-data.ts";

// Exercise the server HTML around the comparison widget. product-guides.test.mjs
// checks the interactive cards themselves, including the default solar list.
function load(path, imports = {}) {
  const file = new URL("../src/" + path, import.meta.url);
  const require = createRequire(file);
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  const exports = {};
  Function("require", "exports", outputText)(name => {
    if (name.endsWith(".json")) return { default: require(name) };
    return imports[name] ?? require(name);
  }, exports);
  return exports;
}

const guides = load("lib/product-guides.ts");
const shared = { "@/lib/product-guides": guides, "@/lib/public-site": site };
const comparison = load("components/ProductComparisonPage.tsx", {
  ...shared,
  "next/link": { default: "a" },
  "@/lib/product-ratings": ratings,
  "@/lib/product-comparison-item": load("lib/product-comparison-item.ts", { "./product-ratings": ratings, "./product-hot-water": hotWater }),
  "./product-comparison-data": cards,
  "./ComparatorChrome": { SiteHeader: () => null, SiteFooter: () => null },
  "./JsonLd": load("components/JsonLd.tsx"),
  "./ProductComparisonBrowser": { ProductComparisonBrowser: () => null },
});
const routes = { ...shared, "@/components/ProductComparisonPage": comparison };
const overview = load("app/guides/products/page.tsx", routes);
const detail = load("app/guides/products/[category]/page.tsx", routes);
const root = "/guides/products";

function readPage(element, meta, path) {
  const html = renderToStaticMarkup(element);
  const headings = [...html.matchAll(/<h1>([^<]+)<\/h1>/g)];
  assert.equal(headings.length, 1, path);
  const heading = headings[0][1];
  const schema = JSON.parse(html.match(/<script type="application\/ld\+json">(.+?)<\/script>/)[1]);
  assert.equal(schema["@type"], "CollectionPage");
  assert.equal(schema.name, heading);
  assert.equal(schema.url, site.PUBLIC_SITE.apexUrl + path);
  assert.equal(meta.alternates.canonical, schema.url);
  assert.equal(meta.openGraph.url, schema.url);
  assert.ok(meta.title.startsWith(heading) && meta.title.length <= 60, meta.title);
  assert.ok(meta.description.length > 0 && meta.description.length <= 160, meta.description);
  return { html, schema, heading, ...meta };
}

test("the comparison directory lists real model counts and links to every category", async () => {
  const page = readPage(await overview.default(), overview.metadata, root);
  const links = [...page.html.matchAll(/<a href="(\/guides\/products\/[^"]+)">(.+?)<\/a>/g)];
  assert.equal(links.length, guides.PRODUCT_GUIDE_CATEGORIES.length);
  assert.ok(page.html.includes('href="/guides/home-energy-upgrades"'));
  assert.equal(page.schema.mainEntity, undefined);
  assert.deepEqual(page.schema.hasPart.map(item => item.url), links.map(link => site.PUBLIC_SITE.apexUrl + link[1]));
  for (const category of guides.PRODUCT_GUIDE_CATEGORIES) {
    const link = links.find(entry => entry[1] === root + "/" + category.slug);
    assert.ok(link[2].includes(category.title));
    assert.ok(link[2].includes(category.options.length + " models"));
    for (const method of ratings.productRatingMethods(category.slug)) assert.ok(link[2].includes(method.label));
  }
});

test("category pages have distinct search text, product schema, active navigation and relevant next steps", async () => {
  const pages = [readPage(await overview.default(), overview.metadata, root)];
  for (const category of guides.PRODUCT_GUIDE_CATEGORIES) {
    const path = root + "/" + category.slug;
    const args = { params: Promise.resolve({ category: category.slug }) };
    const page = readPage(await detail.default(args), await detail.generateMetadata(args), path);
    assert.equal(page.schema.isPartOf.url, pages[0].schema.url);
    assert.equal(page.schema.description, page.description);
    assert.equal(page.schema.mainEntity.numberOfItems, category.options.length);
    assert.equal(page.html.split('aria-current="page"').length - 1, 1);
    assert.ok(page.html.includes('href="' + path + '" aria-current="page"'));
    for (const href of [root, category.comparePath, category.guide.path]) {
      assert.ok(page.html.includes('href="' + href + '"'), path + " missing " + href);
      assert.ok(existsSync(new URL("../src/app" + href + "/page.tsx", import.meta.url)), href);
    }
    if (category.slug === "solar") assert.match(page.heading, /^Compare solar panels\b/);
    pages.push(page);
  }
  for (const field of ["title", "heading", "description"]) {
    assert.equal(new Set(pages.map(page => page[field])).size, pages.length, field);
  }
});
