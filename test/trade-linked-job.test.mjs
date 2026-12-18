import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import ts from "typescript";

const source = fs.readFileSync(new URL("../src/lib/use-linked-job.ts", import.meta.url), "utf8");
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;

function open(t, { visible = true, getIdToken = async () => "auth" } = {}) {
  const document = Object.assign(new EventTarget(), { visibilityState: visible ? "visible" : "hidden" });
  let expire;
  const window = { setTimeout(fn) { expire = fn; }, clearTimeout() { expire = undefined; } };
  const hooks = { useRef: current => ({ current }), useCallback: fn => fn, useEffect(fn) { const cleanup = fn(); if (cleanup) t.after(cleanup); } };
  const api = {};
  new Function("exports", "require", "document", "window", code)(api, () => hooks, document, window);
  const user = { getIdToken };
  const calls = [];
  const request = async (url, init) => {
    calls.push({ url, init });
    return new Response("ok");
  };
  const take = api.useLinkedJob("a/b", user, request);
  const controller = new AbortController();
  return { user, request, calls, take, api, controller, claim: () => take("a/b", user, request, controller.signal),
    expire: () => expire(), hide: () => document.dispatchEvent(new Event("visibilitychange")) };
}

test("the linked job can be claimed once, only by the requesting business, user and job", async t => {
  const f = open(t);
  const { signal } = f.controller;
  assert.equal(f.take("other", f.user, f.request, signal), undefined);
  assert.equal(f.take("a/b", { ...f.user }, f.request, signal), undefined);
  assert.equal(f.take("a/b", f.user, async () => {}, signal), undefined);
  const opening = f.claim();
  assert.equal(f.claim(), undefined);
  assert.equal(await (await opening).text(), "ok");
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].url, "/api/trade-crm?mode=detail&resource=job&id=a%2Fb");
  assert.equal(f.calls[0].init.headers.Authorization, "Bearer auth");
  assert.equal(f.calls[0].init.cache, "no-store");
});

test("hidden, expired and abandoned job reads cannot supply stale detail", async t => {
  const hidden = open(t, { visible: false });
  assert.equal(hidden.claim(), undefined);
  assert.equal(hidden.calls.length, 0);
  for (const action of ["hide", "expire"]) {
    const f = open(t);
    await Promise.resolve();
    f[action]();
    assert.equal(f.calls[0].init.signal.aborted, true);
    assert.equal(f.claim(), undefined);
  }
  const f = open(t);
  const opening = f.claim();
  f.controller.abort();
  await assert.rejects(opening, { name: "AbortError" });
  assert.equal(f.calls.length, 0);
});

test("a failed token surfaces the error and a retry can fetch fresh detail", async t => {
  const f = open(t, { getIdToken: async () => { throw new Error("Expired"); } });
  await assert.rejects(f.claim(), /Expired/);
  assert.equal(f.calls.length, 0);
  assert.equal(f.claim(), undefined);
  f.user.getIdToken = async () => "fresh";
  await f.api.readJob(f.request, f.user, "a/b", f.controller.signal);
  assert.equal(f.calls[0].init.headers.Authorization, "Bearer fresh");
});

test('focus and pointer share one job read and changing rows drops the old one', async t => {
  const f = open(t);
  await f.claim();
  const list = f.api.useJobOpening(f.user, f.request);
  const take = id => list.take(id, f.user, f.request, f.controller.signal);
  list.prepare('A');
  list.prepare('A');
  await Promise.resolve();
  assert.equal(f.calls.length, 2);
  list.prepare('B');
  assert.equal(f.calls[1].init.signal.aborted, true);
  assert.equal(take('A'), undefined);
  assert.equal(await (await take('B')).text(), 'ok');
  assert.equal(take('B'), undefined);
  assert.equal(f.calls.length, 3);
  list.prepare('C');
  f.hide();
  assert.equal(take('C'), undefined);
});

test("the mounted dashboard reuses one matching gate read and never supplies it to a different job", async t => {
  const f = open(t);
  const scoped = (...args) => f.request(...args);
  const take = f.api.useLinkedJob("a/b", f.user, scoped, { request: f.request, take: f.take });
  assert.equal(await (await take("a/b", f.user, scoped, f.controller.signal)).text(), "ok");
  assert.equal(f.calls.length, 1);
  assert.equal(f.claim(), undefined);
  const other = f.api.useLinkedJob("other", f.user, scoped, { request: f.request, take: f.take });
  assert.ok((await other("other", f.user, scoped, f.controller.signal)).ok);
  assert.equal(f.calls.length, 2);
  assert.match(f.calls[1].url, /id=other$/);
});
