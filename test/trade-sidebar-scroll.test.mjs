import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { chromium } from "playwright-core";
import { renderToStaticMarkup } from "react-dom/server";
import * as jsx from "react/jsx-runtime";
import ts from "typescript";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const dashboard = ts.createSourceFile("DirectTradeDashboard.tsx", read("../src/components/DirectTradeDashboard.tsx"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const compile = source => ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
function find(node, predicate) {
  if (predicate(node)) return node;
  let result;
  ts.forEachChild(node, child => { result ||= find(child, predicate); });
  return result;
}
const navigation = find(dashboard, node => ts.isJsxElement(node) && node.openingElement.tagName.getText(dashboard) === "nav"
  && node.openingElement.getText(dashboard).includes('aria-label="TLink installer account"'));
const headerObserver = find(dashboard, node => ts.isVariableDeclaration(node) && node.name.getText(dashboard) === "observePortalHeader").initializer.arguments[0];
const triggerSource = ts.createSourceFile("TLinkMenuTrigger.tsx", read("../src/components/TLinkMenuTrigger.tsx"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const trigger = find(triggerSource, node => ts.isReturnStatement(node) && node.expression && ts.isJsxElement(node.expression)).expression;
const menuButton = Function("require", "exports", "menuTrigger", "menuOpen", `${compile(`const button = (${trigger.getText(triggerSource)});`)}\nreturn button;`)(() => jsx, {}, null, false);
const context = { menuButton, setJobMenu() {}, hasBusinessOperations: true, require: () => jsx, exports: {}, workspace: "account", activeWorkView: "today", offeredCount: 0,
  user: { uid: "installer" }, TradeFleetButton: () => jsx.jsx("button", { type: "button", children: "Locate team" }),
  TLinkNavigationIcon: () => jsx.jsx("svg", { className: "tlink-navigation-icon", "aria-hidden": true }), TradeMessageUnreadBadge: () => null };
const markup = renderToStaticMarkup(Function(...Object.keys(context), `${compile(`const navigation = (${navigation.getText(dashboard)});`)}\nreturn navigation;`)(...Object.values(context)));
const styles = ["../src/app/globals.css", "../src/app/protected-workspaces.css", "../src/components/TLinkChrome.css", "../src/app/tlink-colour-mode.css", "../src/components/TradeBusinessProvider.module.css", "../src/components/TLinkWorkspaceBar.module.css"].map(read).join("\n");
const salesStyles = read("../src/components/TradeSalesWorkspace.module.css");
const salesBoard = `<section class="workspace" style="min-height:2400px"><div class="board">${Array.from({ length: 8 }, (_, index) =>
  `<section class="column"><header><h3>Stage ${index}</h3></header><div class="cards"><article class="card"><h4>${"LongJobTitle".repeat(8)}</h4><label class="stageControl">Stage<select><option>${"Long stage ".repeat(8)}</option></select></label><div class="cardActions"><button>Open job</button><button>Open quote</button><button>Edit</button></div></article></div></section>`
).join("")}</div></section>`;
const browserPath = [process.env.TEST_BROWSER_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium", "/usr/bin/google-chrome"].find(path => path && existsSync(path));

test("verified dashboard footer remains inside the shell containing the sticky header and rail", () => {
  const footer = find(dashboard, node => ts.isVariableDeclaration(node) && node.name.getText(dashboard) === "dashboardFooter");
  assert.match(footer.initializer.getText(dashboard), /workspaceVisible\s*\? <footer className="tlink-team-footer">/);
  assert.match(footer.initializer.getText(dashboard), /\{standards\}.*href="\/privacy"/);
  assert.match(footer.initializer.getText(dashboard), /<summary>Trade obligations<\/summary>\{obligations\}/);
  const shell = find(dashboard, node => ts.isJsxElement(node) && node.openingElement.getText(dashboard).includes('className={`trade-portal-shell '));
  assert.ok(shell.children.some(node => ts.isJsxExpression(node) && node.expression?.getText(dashboard) === "dashboardFooter"));
});

test("workspace navigation remains reachable through the footer at phone and desktop sizes", { skip: !browserPath && "No installed browser is available for layout checks" }, async t => {
  const browser = await chromium.launch({ executablePath: browserPath, headless: true, args: ['--disable-gpu'] });
  try {
    for (const scenario of [
      { name: "live desktop with business context bar", width: 2276, height: 1030, headerHeight: 72 },
      { name: "short laptop", width: 1366, height: 600, headerHeight: 72 },
      { name: "dashboard mounts after the document has scrolled", width: 1366, height: 600, headerHeight: 72, initialScroll: 300 },
      { name: "125 percent zoom equivalent CSS viewport", width: 1093, height: 614, headerHeight: 72 },
      { name: "wrapped narrow desktop header", width: 900, height: 600, headerHeight: 124 },
      { name: "mobile workspace menu", width: 390, height: 844, headerHeight: 190, mobile: true },
      { name: "short mobile screen", width: 390, height: 600, headerHeight: 190, mobile: true },
      { name: "landscape screen", width: 844, height: 390, headerHeight: 124 },
    ]) await t.test(scenario.name, async () => {
      const page = await browser.newPage({ viewport: { width: scenario.width, height: scenario.height } });
      await page.route("**/*", route => route.abort());
      await page.setContent(`<style>* { box-sizing: border-box; } html, body { margin: 0; font-family: Arial, sans-serif; } ${styles} ${salesStyles}</style><div id="business-context" data-tlink-business-switcher data-tlink-workspace-bar class="bar" style="height:56px"><div><small data-tlink-welcome>Welcome James</small><strong>Australian Energy Assessments</strong></div></div><main class="direct-trade-dashboard-page"><div class="trade-portal-shell is-installer"><header class="dashboard-hero" style="height:${scenario.headerHeight}px">TLink</header>${markup}${salesBoard}<footer class="site-footer" style="min-height:520px"><p>Free TLink access does not replace trade licensing or customer obligations.</p><p><a href="/privacy">Privacy and analytics</a></p><p>Australian Energy Assessments</p></footer></div></main>`);
      const initialScroll = scenario.initialScroll || 0;
      await page.evaluate(y => window.scrollTo(0, y), initialScroll);
      await page.evaluate(compile(`const observe = ${headerObserver.getText(dashboard)}; window.cleanupHeaderObserver = observe(document.querySelector('.dashboard-hero'));`));
      const rail = page.locator('.dashboard-workspace-nav');
      const business = rail.getByRole('button', { name: /^Business\b/ });
      assert.equal(await rail.getByRole('button', { includeHidden: true, name: /^Design & Measure\b/ }).count(), 1);
      await page.waitForFunction(() => document.querySelector('.trade-portal-shell').style.getPropertyValue('--trade-header-stack-height'));
      const assertStickyBars = async () => {
        const overflow = await page.evaluate(() => [document.documentElement, document.querySelector(".board"), ...document.querySelectorAll(".column")].map(el => el.scrollWidth - el.clientWidth));
        assert.ok(overflow.every(value => value <= 1), "No horizontal scrolling on Sales or its stages: " + overflow);
        const bar = await page.locator('#business-context').boundingBox();
        const header = await page.locator('.dashboard-hero').boundingBox();
        const bounds = await rail.boundingBox();
        assert.ok(Math.abs(bar.y) <= 1, `Business bar stays at viewport top, received ${bar.y}`);
        if (scenario.mobile && await page.evaluate(() => window.scrollY > 0)) {
          assert.ok(Math.abs(bounds.y - bar.height) <= 1, "The collapsed menu sticks below the business bar");
          assert.ok(bounds.height <= 72, "The menu leaves room for the form");
          return;
        }
        assert.ok(Math.abs(header.y - bar.height) <= 1, "Dashboard header stays immediately below the business bar");
        assert.ok(Math.abs(bounds.y - header.y - header.height) <= 1, "Navigation starts directly below both bars");
        if (!scenario.mobile) assert.ok(Math.abs(bounds.y + bounds.height - scenario.height) <= 1, `Rail fills to viewport bottom, received ${bounds.y + bounds.height}`);
      };
      await assertStickyBars();
      if (scenario.mobile) {
        assert.equal(await page.locator('[data-tlink-welcome]').isVisible(), true, "The greeting remains visible on mobile");
        const toggle = rail.getByRole("button", { name: "Menu" });
        assert.ok(await toggle.isVisible());
        assert.ok(await business.isVisible(), "Current workspace remains visible");
        assert.equal(await rail.getByRole("button").count(), 2);
        assert.ok(await rail.evaluate(node => node.scrollWidth <= node.clientWidth));
        await toggle.evaluate(node => node.setAttribute("aria-expanded", "true"));
        assert.ok(await rail.getByRole("button").count() >= 18);
        assert.ok(await rail.evaluate(node => node.scrollWidth <= node.clientWidth));
        await business.focus();
        const last = await business.boundingBox();
        assert.ok(last.y >= 0 && last.y + last.height <= scenario.height, "The last menu item is reachable");
        await toggle.evaluate(node => node.setAttribute("aria-expanded", "false"));
      } else {
        const railBounds = await rail.boundingBox();
        assert.ok(railBounds.y + railBounds.height <= scenario.height + 1, "The complete scroll container fits below the actual header");
        const overflow = await rail.evaluate(node => node.scrollHeight > node.clientHeight);
        assert.equal(await rail.evaluate(node => getComputedStyle(node).overflowY), "auto", "The menu retains independent scrolling when its content exceeds the viewport");
        if (scenario.height <= 614) assert.ok(overflow, "Short screens must exercise the independent scroll range");
        await rail.hover();
        await page.mouse.wheel(0, 5000);
        await page.waitForFunction(() => { const nav = document.querySelector('.dashboard-workspace-nav'); return Math.abs(nav.scrollHeight - nav.clientHeight - nav.scrollTop) < 2; });
        assert.equal(await page.evaluate(() => window.scrollY), initialScroll, "Wheel input over the menu must not scroll the workspace");
        const last = await business.boundingBox();
        assert.ok(last.y >= railBounds.y && last.y + last.height <= scenario.height, "Business is fully visible after scrolling the menu");
        await page.mouse.wheel(0, 5000);
        await page.waitForTimeout(100);
        assert.equal(await page.evaluate(() => window.scrollY), initialScroll, "Wheel input at the menu boundary must not chain to the page");
        await rail.evaluate(node => { node.scrollTop = 0; });
        await rail.getByRole('button').first().focus();
        for (let index = 1; index < await rail.locator('button:visible, summary:visible').count(); index++) await page.keyboard.press('Tab');
        assert.equal(await business.evaluate(node => document.activeElement === node), true);
        if (overflow) assert.ok(await rail.evaluate(node => node.scrollTop > 0), "Keyboard focus reveals the bottom destination inside the menu");
        assert.equal(await page.evaluate(() => window.scrollY), initialScroll);
        await page.locator('#business-context').evaluate(node => { node.style.height = '80px'; });
        await page.waitForFunction(expected => Number.parseFloat(document.querySelector('.trade-portal-shell').style.getPropertyValue('--trade-header-stack-height')) === expected, scenario.headerHeight + 80);
        const resizedBounds = await rail.boundingBox();
        assert.ok(resizedBounds.y + resizedBounds.height <= scenario.height + 1, "A growing business context bar cannot push the rail below the viewport");
        await page.evaluate(() => window.scrollTo(0, 300));
        await rail.hover();
        await page.mouse.wheel(0, 5000);
        await page.waitForTimeout(100);
        assert.equal(await page.evaluate(() => window.scrollY), 300, "The sticky rail keeps wheel input independent after the page scrolls");
        const stickyLast = await business.boundingBox();
        assert.ok(stickyLast.y >= 0 && stickyLast.y + stickyLast.height <= scenario.height, "Business stays visible in the sticky rail");
      }
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.waitForTimeout(100);
      assert.ok(await page.evaluate(() => window.scrollY > 2000), "The check reaches the real document footer");
      await assertStickyBars();
      const footer = await page.locator('.site-footer').boundingBox();
      assert.ok(footer.y < scenario.height && footer.y + footer.height <= scenario.height + 1, "The footer is included in the scroll boundary");
      // Signed-in dashboards use the compact footer. Public link colours are too pale on its day background.
      const contrast = await page.locator('.site-footer').evaluate(footer => {
        footer.className = 'tlink-team-footer';
        const link = footer.querySelector("a");
        const luminance = rgb => rgb.match(/\d+/g).slice(0, 3).reduce((total, part, index) => {
          const c = Number(part) / 255;
          return total + [0.2126, 0.7152, 0.0722][index] * (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
        }, 0);
        return ["day", "night"].map(mode => {
          document.documentElement.dataset.tlinkColourMode = mode;
          let background = link;
          while (background && getComputedStyle(background).backgroundColor === "rgba(0, 0, 0, 0)") background = background.parentElement;
          const bg = luminance(background ? getComputedStyle(background).backgroundColor : "rgb(255,255,255)");
          const fg = luminance(getComputedStyle(link).color);
          return (Math.max(bg, fg) + .05) / (Math.min(bg, fg) + .05);
        });
      });
      for (const ratio of contrast) assert.ok(ratio >= 4.5, "Footer link contrast " + ratio);
      await page.evaluate(() => window.cleanupHeaderObserver());
      assert.equal(await page.locator('.trade-portal-shell').evaluate(node => node.style.getPropertyValue('--trade-header-stack-height')), "");
      assert.equal(await page.locator('.trade-portal-shell').evaluate(node => node.style.getPropertyValue('--trade-business-bar-height')), "");
      await page.close();
    });
  } finally { await browser.close(); }
});
