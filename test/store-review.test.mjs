import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { Response as WorkerResponse } from 'miniflare';
import { migratedDataforceD1 } from './helpers/trade-dataforce-database.mjs';

const key = 'a'.repeat(64), ref = 'b'.repeat(64);
const device = 'device-review-android-01';
const headers = {
  'X-TLink-Review-Key':key, 'X-TLink-Review-Reference':ref,
  'X-TLink-Review-Business':'Test%20installer','X-TLink-Review-Date':'2026-01-01T00:00:00.000Z',
  'X-TLink-Review-Approver':'c'.repeat(64),
};
const path = 'https://review.example.invalid/api/';
const bundle = async entry => (await build({
  ...(typeof entry === "string" ? {entryPoints:[entry]} : {stdin:entry}),bundle:true,format:'esm',platform:'neutral',mainFields:['module','main'],
  conditions:['worker','browser'],loader:{'.png':'dataurl','.ttf':'dataurl','.pdf':'dataurl'},
  external:['cloudflare:workers','node:*'],target:'es2022',minify:true,write:false,
})).outputFiles[0].text;

test('review service isolates devices and runs real field, job, form and chat APIs', {timeout:120000}, async t => {
  const f = await migratedDataforceD1({
    workerScript: await bundle('store-review/worker.ts'),
    bindings:{ TLINK_REVIEW_KEY:key, TLINK_FIELD_PIN_PEPPER:'z'.repeat(64) },
    compatibilityFlags:['nodejs_compat','nodejs_compat_populate_process_env'],r2Buckets:['EVIDENCE'],
  });
  t.after(f.close);
  const login = (id,h=headers) => f.dispatch(path+'field/session',{method:'POST',headers:h,
    body:JSON.stringify({deviceId:id,platform:'android',appVersion:'1.3.4'})});
  assert.equal((await login(device,{})).status,403);
  assert.equal((await login(device,{...headers,'X-TLink-Review-Key':'wrong'})).status,403);
  assert.equal((await f.db.prepare("SELECT count(*) n FROM trade_accounts").first()).n,0);
  const read = async response => {
    const text = await response.text();
    assert.equal(response.status,200,response.status===200?'ok':text.slice(0,380));
    return JSON.parse(text);
  };
  const first = await read(await login(device));
  assert.match(first.token,/^review\.[\w-]{43}$/);
  assert.equal(first.principal.ownerId,'store-review');
  const call = (route,session=first,id=device,init={}) => f.dispatch(path+route,{
    ...init,headers:{...headers,Authorization:'TLinkField '+session.token.slice(7),
      'x-aea-device-id':id,'x-aea-app-version':'1.3.4','x-aea-platform':'android',...init.headers}});
  assert.equal((await call('admin/accounts')).status,403);
  assert.equal((await call('trade-sms')).status,403);
  assert.equal((await call('field/access',first,device,{headers:{'X-TLink-Business':'other'}})).status,403);
  assert.equal((await call('field/access',first,device,{headers:{'X-TLink-Review-Reference':'e'.repeat(64)}})).status,403);
  const access = await read(await call('field/access'));
  assert.equal(access.mode,'trade_team');
  assert.equal(access.isOwner,false);
  assert.equal(access.permissions.canSendQuotes,false);
  const sync = await read(await call('trade-team/sync'));
  assert.equal(sync.changes.length,1);
  const job = sync.changes[0].entity;
  assert.equal(job.title,'Sample home energy assessment');
  assert.match(JSON.stringify(job),/Pre-start risk and site readiness/);
  const inbox = await read(await call('trade-messages'));
  assert.equal(inbox.threads.length,1);
  assert.match(inbox.threads[0].latest,/Welcome to the review workspace/);
  const secondDevice='device-other-review-02';
  const other=await read(await login(secondDevice));
  assert.notEqual(other.principal.memberId,first.principal.memberId);
  assert.ok([401,403].includes((await call('field/access',other,device)).status));
  const otherSync=await read(await call('trade-team/sync',other,secondDevice));
  assert.equal(otherSync.changes.length,1);
  assert.notEqual(otherSync.changes[0].entity.id,job.id);
  const otherChat=await read(await call('trade-messages',other,secondDevice));
  assert.equal(otherChat.threads.length,1);
  assert.notEqual(otherChat.threads[0].id,inbox.threads[0].id);
  assert.ok(!otherChat.members.some(member=>member.id===first.principal.memberId));
  const target=inbox.threads[0].members.find(m=>m.id!==first.principal.memberId);
  const change=(action)=>call('trade-messages',first,device,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action,memberId:target.id,threadId:inbox.threads[0].id})});
  assert.equal((await change('block')).status,200);
  assert.equal((await read(await call('trade-messages'))).threads.length,0);
  assert.equal((await change('unblock')).status,200);
  assert.equal((await read(await call('trade-messages'))).threads.length,1);
  assert.equal((await call('trade-messages?view=thread&threadId='+inbox.threads[0].id,other,secondDevice)).status,403);
  assert.equal((await call('field/session',first,device,{method:'DELETE'})).status,200);
  assert.ok([401,403].includes((await call('field/access')).status));
  const again=await read(await login(device));
  assert.notEqual(again.token,first.token);
  assert.equal(again.principal.memberId,first.principal.memberId);
  await f.db.prepare("UPDATE trade_accounts SET account_status='suspended'").run();
  assert.ok([401,403].includes((await call('field/access',again)).status));
});

test('gateway requires active ABR evidence and never forwards a live login or cookies', {timeout:120000}, async t => {
  const name='review-'+'9'.repeat(32);
  const credential=createHash('sha256').update(name+':123456').digest('hex');
  const outbound=[];
  const f=await migratedDataforceD1({
    workerScript:await bundle({resolveDir:process.cwd(),contents:`
      import {routeStoreReview} from "./src/lib/store-review-gateway";
      export default {async fetch(request){
        // Production ingress can expose a zero-byte stream on a GET.
        if (request.method==='GET') Object.defineProperty(request,'body',{get(){return new ReadableStream({start(c){c.close()}})}});
        return routeStoreReview(request,request.method==='POST'?await request.json():undefined);
      }}`}),
    bindings:{TLINK_REVIEW_KEY:key,TLINK_REVIEW_LOGIN_SHA256:credential,TLINK_REVIEW_SERVICE_TOKEN:'private-test'},
    compatibilityFlags:['nodejs_compat','nodejs_compat_populate_process_env'],
    outboundService:async req=>{
      outbound.push({url:req.url,headers:req.headers,body:await req.text()});
      if (new URL(req.url).search === '?redirect') return new WorkerResponse(null,{status:302,headers:{Location:'https://other.invalid'}});
      return new WorkerResponse('ok',{headers:{'Set-Cookie':'prevent=this'}});
    },
  });
  t.after(f.close);
  const db=f.db;
  const login=(pin='123456')=>f.dispatch(path+'field/session',{method:'POST',
    headers:{Cookie:'personal=true',Authorization:'Bearer private-user-token'},
    body:JSON.stringify({displayName:name,pin,deviceId:device,platform:'android',appVersion:'1.3.4'})});
  assert.equal((await login()).status,403);
  await db.prepare(`INSERT INTO trade_accounts (firebase_uid,email,business_name,contact_name,consent_version,consent_at,created_at,
    updated_at,abn,partner_type,account_status,verification_status,verified_abn,verification_review_id,verification_reviewed_at,verification_reviewed_by_uid)
    VALUES ('live','a@example.invalid','Test installer','Sample','','','','','73675233557','installer','active','approved','73675233557','test-review','2026-01-01','admin')`).run();
  assert.equal((await login()).status,403);
  await db.prepare(`INSERT INTO trade_account_verification_reviews (id,firebase_uid,abn,business_name,partner_type,legal_entity_name,decision,review_method,
    note,reviewed_by_uid,reviewed_at) VALUES ('test-review','live','73675233557','Test installer','installer','Test','approved','official_abr_lookup','','admin','2026-01-01')`).run();
  assert.equal((await login('000000')).status,403);
  const request=(authorization,extra={})=>f.dispatch(path+'field/access',{headers:{authorization,...extra}});
  assert.equal((await request('Bearer live-account')).status,403);
  assert.equal((await request('TLinkField '+'a'.repeat(43))).status,403);
  const review='TLinkField review.'+'a'.repeat(43);
  assert.equal((await request(review,{'X-TLink-Business':'live'})).status,403);
  assert.equal(outbound.length,0);
  const response=await login();
  assert.equal(response.status,200,response.ok ? "ok" : (await response.text()).slice(0,360));
  assert.equal(response.headers.has('set-cookie'),false);
  const first=outbound[0];
  assert.deepEqual(JSON.parse(first.body),{deviceId:device,platform:'android',appVersion:'1.3.4'});
  assert.equal(first.headers.get('cookie'),null);
  assert.equal(first.headers.get('authorization'),null);
  assert.notEqual(first.headers.get('x-tlink-review-approver'),'admin');
  assert.equal(first.headers.get('oai-sites-authorization'),'Bearer private-test');
  assert.equal(first.url,'https://tlink-store-review.info294029.chatgpt.site/api/field/session');
  assert.equal((await request(review,{'x-aea-device-id':device})).status,200);
  assert.equal(outbound[1].headers.get('authorization'),'TLinkField '+'a'.repeat(43));
  assert.equal(outbound[1].headers.get('x-aea-device-id'),device);
  assert.equal(outbound[1].body,'');
  assert.equal((await f.dispatch(path+'field/access?redirect',{headers:{authorization:review}})).status,403);
  await db.prepare("UPDATE trade_accounts SET account_status='suspended'").run();
  assert.equal((await request(review)).status,403);
  assert.equal((await login()).status,403);
  assert.equal(outbound.length,3);
});
