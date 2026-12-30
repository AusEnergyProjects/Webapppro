import test from "node:test";
import assert from "node:assert/strict";
import { securityActivity, securityNotice } from "../src/lib/security-activity.ts";
import { createMemoryLeadRateLimiter } from "../src/lib/lead-rate-limit.mjs";

const request = new Request("https://example.invalid/api/field/session?name=private-name", {
  headers: { authorization: "Bearer private-token", "cf-connecting-ip": "192.0.2.1" },
});
const counters = () => ({
  files: createMemoryLeadRateLimiter({ limit: 40 }), access: createMemoryLeadRateLimiter({ limit: 12 }),
});

test("monitor only protected refusals, throttled logins and successful downloads", () => {
  const classify = (path, status, headers = {}, method = "GET") =>
    securityActivity(path, method, new Response(null, { status, headers }));
  for (const path of ["/api/field/session", "/api/auth/password-reset", "/api/admin/session"]) {
    assert.equal(classify(path,429),"throttled");
    assert.equal(classify(path,401),"access");
    assert.equal(classify(path,200),undefined);
  }
  assert.equal(classify("/api/trade-team/sync",403),"access");
  assert.equal(classify("/api/customer-project-evidence",403),"access");
  assert.equal(classify("/api/gas-plans",403),undefined);
  assert.equal(classify("/api/trade-team/sync",200,{"content-type":"application/json"}),undefined);
  assert.equal(classify("/api/private",200,{"content-type":"application/pdf"}),"files");
  assert.equal(classify("/api/private",200,{"content-disposition":"attachment; filename=files.zip"}),"files");
  assert.equal(classify("/api/private",206,{"content-type":"application/pdf"}),undefined);
  assert.equal(classify("/api/private",200,{"content-type":"application/pdf"},"HEAD"),undefined);
});

test("threshold alerts are deduplicated by hour and do not expose the connection or customer", async () => {
  const limits = counters();
  for (const [kind, count] of [["files",40],["access",12]]) {
    for (let i=0;i<count;i++) assert.equal(await securityNotice(kind, request, limits),undefined);
    const notice = await securityNotice(kind,request,limits,0);
    assert.equal(notice.category,"security");
    assert.equal(notice.priority,"high");
    assert.equal(notice.requiresAction,true);
    assert.doesNotMatch(JSON.stringify(notice),/private-|192\.0|Bearer|example\.invalid/);
    assert.equal((await securityNotice(kind, request, limits, 3599999)).eventKey, notice.eventKey);
    assert.notEqual((await securityNotice(kind,request,limits,3600000)).eventKey, notice.eventKey);
    const different = new Request(request.url,{headers:{"cf-connecting-ip":"192.0.2.2"}});
    assert.equal(await securityNotice(kind,different,limits),undefined);
  }
});

test("throttling alerts immediately, missing counters have their own alert and untrusted headers are ignored",async()=>{
  const limits=counters();
  const missing={check:async()=>({allowed:false,unavailable:true})};
  assert.equal((await securityNotice("throttled",request,limits)).eventType,"security.activity.access");
  assert.equal((await securityNotice("files",request,{...limits,files:missing})).eventType,"security.activity.unavailable");
  const noAddress=new Request(request.url,{headers:{"x-forwarded-for":"192.0.2.1"}});
  assert.equal(await securityNotice("files",noAddress,{...limits,files:missing}),undefined);
});
