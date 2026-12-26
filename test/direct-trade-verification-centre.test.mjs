import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as jsx from "react/jsx-runtime";
import ts from "typescript";

const source = readFileSync(new URL("../src/components/DirectTradeVerificationCentre.tsx", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
} }).outputText;
const document = { id: "doc-1", fileName: "synthetic.pdf", category: "business-registration",
  sizeBytes: 1024, createdAt: "2026-12-26T00:00:00Z" };
const pdf = () => new File(["synthetic"], document.fileName, { type: "application/pdf" });

function nodes(tree) {
  if (!tree || typeof tree !== "object") return [];
  return Array.isArray(tree) ? tree.flatMap(nodes) : [tree, ...nodes(tree.props?.children)];
}

function harness({ profile = {}, documents = [], upload = { ok: true, document } } = {}) {
  const slots = [], effects = [], pending = [], requests = [];
  let index = 0, tree, reset = 0, focused;
  const user = { uid: "synthetic-owner", getIdToken: async () => "synthetic-test-token" };
  const hooks = {
    useState(initial) {
      const n = index++;
      if (!(n in slots)) slots[n] = initial;
      return [slots[n], value => { slots[n] = typeof value === "function" ? value(slots[n]) : value; }];
    },
    useEffect(fn, deps) {
      const n = index++;
      if (!effects[n] || deps.some((dep, i) => dep !== effects[n][i])) { effects[n] = deps; pending.push(fn); }
    },
    useCallback(fn, deps) {
      const n = index++;
      if (!slots[n] || deps.some((dep, i) => dep !== slots[n].deps[i])) slots[n] = { fn, deps };
      return slots[n].fn;
    },
    useMemo(fn) { return fn(); },
  };
  const imports = {
    react: hooks, "react/jsx-runtime": jsx,
    "firebase/auth": { onAuthStateChanged: (_, listener) => { listener(user); return () => {}; } },
    "@/lib/firebase-client": { firebaseAuth: {} }, "./ComparatorChrome": { SiteFooter: "footer" },
    "./TLinkChrome": { TLinkHeader: "header" }, "./DirectTradeVerificationCentre.module.css": { default: {} },
  };
  async function fetch(path, init) {
    assert.equal(init.headers.Authorization, "Bearer synthetic-test-token");
    requests.push({ path, ...init });
    const result = init.method === "POST" ? upload : init.method === "DELETE" ? { ok: true }
      : path === "/api/trade-profile" ? { ok: true, profile: { businessName: "Synthetic Trade", verificationStatus: "submitted",
        emailVerified: true, partnerType: "installer", ...profile } } : { ok: true, documents };
    return { ok: result.ok, json: async () => result };
  }
  const exports = {};
  Function("require", "exports", "fetch", "window", compiled)(id => {
    assert.ok(id in imports, id); return imports[id];
  }, exports, fetch, { confirm: () => true });
  function render() {
    index = 0;
    const wrapper = exports.DirectTradeVerificationCentre();
    tree = wrapper.type(wrapper.props);
    pending.splice(0).forEach(fn => fn());
  }
  const find = type => nodes(tree).find(node => node.type === type);
  return {
    requests, find, get reset() { return reset; }, get focused() { return focused; },
    text: () => JSON.stringify(tree),
    async load() {
      for (let i = 0; i < 4; i++) { render(); await new Promise(resolve => setImmediate(resolve)); }
    },
    category(value) { find("select").props.onChange({ target: { value } }); render(); },
    file(file) { nodes(tree).find(n => n.props.type === "file").props.onChange({ target: { files: [file] } }); render(); },
    async submit() {
      const event = { preventDefault() {}, currentTarget: {
        querySelector: selector => ({ focus() { focused = selector; } }), reset() { reset++; },
      } };
      const sending = find("form").props.onSubmit(event);
      event.currentTarget = null; // React only exposes the form during the event handler.
      await sending;
      render();
    },
    async remove() {
      nodes(tree).find(node => node.type === "button" && node.props.children === "Remove").props.onClick();
      await new Promise(resolve => setImmediate(resolve)); render();
    },
  };
}

test("missing category and invalid files give targeted guidance before any upload", async () => {
  const h = harness(); await h.load(); await h.submit();
  assert.equal(h.focused, "select");
  assert.match(h.text(), /Choose the category that matches/);
  assert.match(h.text(), /Choose a document from your photos/);
  h.category("insurance");
  assert.match(h.text(), /insured business, cover and expiry/);
  for (const [file, message] of [
    [new File([], "empty.pdf", { type: "application/pdf" }), /file is empty/],
    [new File(["synthetic"], "image.heic", { type: "image/heic" }), /HEIC photo/],
    [{ name: "big.jpg", size: 8 * 1024 * 1024 + 1, type: "image/jpeg" }, /exceeds 8 MB/],
  ]) {
    h.file(file); await h.submit();
    assert.equal(h.focused, 'input[type="file"]');
    assert.match(h.text(), message);
  }
  assert.equal(h.requests.length, 2);
  assert.equal(h.reset, 0);
});

test("success resets the captured form, shows the file, and mirrors review and last deletion states", async () => {
  const h = harness(); await h.load();
  assert.match(h.text(), /Submitted for review/);
  h.category(document.category); h.file(pdf()); await h.submit();
  assert.equal(h.reset, 1);
  assert.equal(h.requests.at(-1).body.get("category"), document.category);
  assert.equal(h.requests.at(-1).body.get("file").name, document.fileName);
  assert.equal(h.find("select").props.value, "");
  assert.match(h.text(), /Under review/);
  assert.match(h.text(), /synthetic.pdf uploaded under Legal business identity/);
  assert.doesNotMatch(h.text(), /could not confirm|later release|review access is not enabled/i);
  await h.remove();
  assert.match(h.text(), /Submitted for review/);
  assert.match(h.text(), /No documents stored/);
});

test("failed or incomplete responses retain the selected document and never claim success", async () => {
  for (const upload of [{ ok: false, error: "Sign in to continue." }, { ok: true }]) {
    const h = harness({ upload }); await h.load();
    h.category(document.category); h.file(pdf()); await h.submit();
    assert.equal(h.reset, 0);
    assert.equal(h.find("select").props.value, document.category);
    assert.match(h.text(), /synthetic.pdf/);
    assert.match(h.text(), /Sign in to continue|could not confirm this upload/);
    assert.doesNotMatch(h.text(), /uploaded under|Under review/);
  }
});

test("the review decision reflects the current evidence state and approved business access", async () => {
  for (const [verificationStatus, expected] of [
    ["under_review", /Under review/], ["needs_information", /More information requested/],
    ["expired", /Verification expired/], ["rejected", /Application rejected/], ["approved", /approval needs confirmation/],
  ]) {
    const h = harness({ profile: { verificationStatus, businessApprovalApproved: false } });
    await h.load(); assert.match(h.text(), expected);
  }
  const h = harness({ profile: { verificationStatus: "approved", businessApprovalApproved: true, emailVerified: false } });
  await h.load(); h.category(document.category); h.file(pdf()); await h.submit();
  assert.match(h.text(), /Business approved/);
  assert.match(h.text(), /Confirm your account email/);
  await h.remove(); assert.match(h.text(), /Business approved/);
});
