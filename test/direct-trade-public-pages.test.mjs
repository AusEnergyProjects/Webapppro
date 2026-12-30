import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const require = createRequire(import.meta.url);
const { outputFiles } = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL("../", import.meta.url)),
    contents: `
      export { default as brief } from "./src/app/direct-trade/page";
      export { default as integrations, metadata } from "./src/app/direct-trade/integrations/page";
      export { default as standards } from "./src/app/direct-trade/standards/page";
    `,
  },
  bundle: true, write: false, platform: "node", format: "cjs", jsx: "automatic",
  external: ["react", "next/*", "*.css"],
});
const pages = { exports: {} };
function Link({ href, children }) {
  return React.createElement("a", { href }, children);
}

new Function("require", "module", "exports", outputFiles[0].text)(name => {
  if (name === "next/navigation") return { useRouter: () => ({}), usePathname: () => "/direct-trade" };
  if (name === "next/image") return () => null;
  if (name === "next/link") return Link;
  if (name.endsWith(".css")) return {};
  return require(name);
}, pages, pages.exports);

for (const page of ["brief", "integrations", "standards"]) {
  test(`TLink ${page} has one focusable skip link target after navigation`, () => {
    const html = renderToStaticMarkup(React.createElement(pages.exports[page]));
    assert.equal(html.match(/id="site-content"/g)?.length ?? 0, 1);
    assert.match(html, /<[^>]+id="site-content"[^>]+tabindex="-1"/i);
    assert.match(html, /<\/header>[\s\S]*?id="site-content"/);
    assert.ok(html.indexOf('id="site-content"') < html.indexOf("<h1"));
  });
}

test("integration sharing previews use the page description and a real image", () => {
  const { metadata } = pages.exports;
  for (const preview of [metadata.openGraph, metadata.twitter]) {
    assert.equal(preview.description, metadata.description);
    assert.ok(preview.images?.length);
    const image = preview.images[0];
    const url = new URL(image.url ?? image, "https://ausenergyassessments.com");
    assert.equal(url.origin, "https://ausenergyassessments.com");
    assert.ok(existsSync(new URL("../public" + url.pathname, import.meta.url)));
  }
});
