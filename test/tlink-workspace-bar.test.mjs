import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import test from "node:test";
import ts from "typescript";
import * as jsx from "react/jsx-runtime";
import * as portals from "../src/lib/tlink-portals.ts";

const source = readFileSync(new URL("../src/components/TLinkWorkspaceBar.tsx", import.meta.url), "utf8");
const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
const nodes = (node, matches) => !node || typeof node !== "object" ? [] : Array.isArray(node) ? node.flatMap(child => nodes(child, matches)) : [...(matches(node) ? [node] : []), ...nodes(node.props?.children, matches)];

function harness() {
  const properties = new Map(), observers = [], effects = [];
  const element = { offsetHeight: 56, parentElement: { style: { setProperty: (key, value) => properties.set(key, value), removeProperty: key => properties.delete(key) } } };
  const dependencies = { react: { useRef: () => ({ current: element }), useEffect: callback => effects.push(callback) }, "react/jsx-runtime": jsx,
    "@/lib/tlink-portals": portals, "./TLinkPortalSwitcher": { TLinkPortalSwitcher: "portal-switcher" },
    "./TLinkWorkspaceBar.module.css": { default: { bar: "bar", context: "context", tools: "tools", actions: "actions", selector: "selector" } } };
  class ResizeObserver {
    constructor(callback) { this.callback = callback; observers.push(this); }
    observe(target) { this.target = target; }
    disconnect() { this.disconnected = true; }
  }
  const exports = {};
  Function("require", "exports", "ResizeObserver", code)(id => {
    assert.ok(Object.hasOwn(dependencies, id), id); return dependencies[id];
  }, exports, ResizeObserver);
  return { properties, observers, element, effects, render: props => exports.TLinkWorkspaceBar(props) };
}

test("all four workspaces use the same context-first, selector-last row and preserve navigation guards", () => {
  const h = harness(), user = { uid: "reviewer" }, guard = () => false;
  for (const { id } of portals.TLINK_PORTALS) {
    const action = jsx.jsx("button", { children: "Manage workspace" });
    const tree = h.render({ current: id, user, organisation: "Example organisation", displayName: "James", actions: action, onBeforeSwitch: guard, businessContext: id === "trade" });
    assert.equal(tree.props["data-workspace-portal"], id);
    assert.equal(tree.props["data-tlink-business-switcher"], id === "trade" ? true : undefined);
    const disclosure = tree.props.children[0];
    assert.equal(disclosure.type, "details");
    assert.equal(Boolean(disclosure.props.open), false);
    const [summary, panel] = disclosure.props.children;
    assert.equal(summary.type, "summary");
    assert.equal(summary.props.children[1].props.children, portals.TLINK_PORTALS.find(portal=>portal.id===id).label);
    assert.equal(panel.props.children[0].props.className, "context");
    const tools = panel.props.children[1];
    assert.equal(tools.props.children[0].props.children, action);
    const selector = nodes(tools.props.children.at(-1), node => node.type === "portal-switcher");
    assert.equal(selector.length, 1);
    assert.equal(selector[0].props.current, id);
    assert.equal(selector[0].props.user, user);
    assert.equal(selector[0].props.onBeforeSwitch, guard);
  }
});

test("the bar measures its wrapped height and clears the sticky offset on unmount", () => {
  const h = harness();
  h.render({ current: "council", user: null });
  const cleanup = h.effects[0]();
  assert.equal(h.properties.get("--tlink-workspace-bar-height"), "56px");
  assert.equal(h.observers[0].target, h.element);
  h.element.offsetHeight = 112;
  h.observers[0].callback();
  assert.equal(h.properties.get("--tlink-workspace-bar-height"), "112px");
  cleanup();
  assert.equal(h.observers[0].disconnected, true);
  assert.equal(h.properties.has("--tlink-workspace-bar-height"), false);
});

test("closing workspace details with Escape restores focus and leaves account errors visible",()=>{
  const h=harness();const tree=h.render({current:"trade",user:{uid:"trade"},error:"Unable to switch business."});
  const [details,error]=tree.props.children;
  assert.equal(error.props.role,"alert");
  assert.equal(error.props.children,"Unable to switch business.");
  let focused=false;
  const currentTarget={open:true,querySelector:selector=>selector==="summary"?{focus(){focused=true;}}:null};
  details.props.onKeyDown({key:"Escape",currentTarget});
  assert.equal(currentTarget.open,false);assert.equal(focused,true);
});

const browserPath = [process.env.FORM_QA_BROWSER, "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find(path => path && existsSync(path));

test("each dashboard keeps account details out of the way until opened on desktop or phone", {skip: !browserPath && "Browser unavailable"}, async t => {
  const { outputFiles } = await build({
    stdin: { loader:"tsx",resolveDir:process.cwd(),contents:`
      import { createRoot } from "react-dom/client";
      import { TLinkWorkspaceBar } from "./src/components/TLinkWorkspaceBar";
      import { TLINK_PORTALS } from "./src/lib/tlink-portals";
      const user={uid:"local",getIdToken:async()=>"fixture"};
      createRoot(document.getElementById("fixture")).render(TLINK_PORTALS.map(({id})=>
        <section key={id}>
          <TLinkWorkspaceBar current={id} user={user} displayName="Local reviewer" organisation="Example Australian Services"
            actions={id==="trade" && <button>Switch business</button>} businessContext={id==="trade"} onBeforeSwitch={()=>false} />
        </section>));
    `},
    bundle:true,write:false,jsx:"automatic",format:"iife",outfile:"bar.js"
  });
  const browser=await chromium.launch({executablePath:browserPath,headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.route("**/*",route=>new URL(route.request().url()).pathname==="/api/tlink/portals"
    ? route.fulfill({json:{ok:true,portals:portals.TLINK_PORTALS.map(({id})=>({id,status:"ready",available:true}))}})
    : route.fulfill({contentType:"text/html",body:'<!doctype html><style>body{margin:0}</style><div id="fixture"></div>'}));
  await page.goto("https://fixture.invalid/");
  await page.addStyleTag({content:outputFiles.find(file=>file.path.endsWith(".css")).text});
  await page.addScriptTag({content:outputFiles.find(file=>file.path.endsWith(".js")).text});
  for(const width of [1440,390]) {
    await page.setViewportSize({width,height:850});
    for(const {id,label} of portals.TLINK_PORTALS){
      const bar=page.locator('[data-workspace-portal="'+id+'"]');
      const control=bar.locator("summary");
      const selector=bar.getByLabel("TLink dashboard");
      await control.waitFor();
      assert.ok((await control.innerText()).includes(label));
      assert.equal(await selector.isVisible(),false);
      assert.ok((await bar.boundingBox()).height<=42);
      await control.press("Enter");
      await selector.waitFor();
      assert.equal(await selector.inputValue(),id);
      assert.ok(await bar.getByText("Welcome Local reviewer").isVisible());
      if(id==="trade")assert.ok(await bar.getByRole("button",{name:"Switch business"}).isVisible());
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      await control.press("Escape");
      assert.equal(await selector.isVisible(),false);
      assert.equal(await control.evaluate(el=>document.activeElement===el),true);
    }
  }
});
