import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { SignJWT } from 'jose';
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
const mobile = 'trade-fleet/mobile';
const startShift = { action:'start', consent:true, hours:1 };
const sampleFix = (f,shift,body={},extra={}) => f.dispatch(path+mobile+'/fix',{
  method:'POST', headers:{'X-TLink-Review-Key':key,'X-TLink-Review-Reference':ref,
    Authorization:'Bearer '+shift.token,'Content-Type':'application/json',...extra},
  body:JSON.stringify({action:'point',id:shift.id,lat:-37.81,lng:144.96,accuracy:14,capturedAt:Date.now(),...body}),
});
async function verifyDiscardedFix(f,shift) {
  assert.match(shift.token,/^review\.[a-f0-9-]{72}$/);
  assert.equal((await sampleFix(f,shift,{lat:91})).status,400);
  const capturedAt=Date.now();
  assert.equal((await sampleFix(f,shift,{capturedAt})).status,200);
  const stored=await f.db.prepare('SELECT lat,lng,accuracy,captured_at FROM trade_fleet_shares WHERE id=?')
    .bind(shift.id).first();
  assert.deepEqual(stored,{lat:null,lng:null,accuracy:null,captured_at:capturedAt});
}
const bundle = async (entry,plugins=[]) => (await build({
  plugins,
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
  assert.equal(access.permissions.canManageQuotes,false);
  assert.equal(access.permissions.canManageInvoices,false);
  const sync = await read(await call('trade-team/sync'));
  assert.equal(sync.changes.length,1);
  const job = sync.changes[0].entity;
  assert.equal(job.title,'Sample home energy assessment');
  assert.equal(access.openingJobs,undefined);
  const opening=await read(await call('field/access?openingJobs=1'));
  assert.deepEqual(opening.openingJobs.map(row=>[row.id,row.title]),[[job.id,job.title]]);
  assert.deepEqual(Object.keys(opening.openingJobs[0]).sort(),
    ['appointmentStartsAt','id','lifecycleStatus','scheduledStart','stage','title','workNumber']);
  await f.db.prepare("UPDATE trade_accounts SET verified_abn='' WHERE firebase_uid='store-review'").run();
  const expiredApproval=await call('field/access?openingJobs=1');
  assert.equal(expiredApproval.ok,false);
  assert.doesNotMatch(await expiredApproval.text(),/openingJobs|Sample home energy assessment/);
  await f.db.prepare("UPDATE trade_accounts SET verified_abn=abn WHERE firebase_uid='store-review'").run();
  assert.equal((await read(await call('field/access?openingJobs=1'))).openingJobs[0].id,job.id);
  assert.match(JSON.stringify(job),/Pre-start risk and site readiness/);
  const schedule='trade-crm?mode=index&resource=jobs&filter=field_jobs&pageSize=25&total=0&search=alex';
  const matches=await read(await call(schedule));
  assert.equal(matches.access.permissions.jobScope,'own');
  assert.deepEqual(matches.items.map(item=>item.id),[job.id]);
  assert.deepEqual(Object.keys(matches.items[0].jobRegister),['operationalStatus']);
  assert.equal(matches.items[0].customerDisplayName,'');
  const record=schedule.replace('alex','')+'&fieldRecord='+encodeURIComponent(job.id);
  const history=await read(await call(record));
  assert.deepEqual(history.items.map(item=>item.id),[job.id]);
  assert.ok(history.items[0].history);
  assert.deepEqual((await read(await call(schedule.replace('alex','')+'&fieldRecord=other-business'))).items,[]);
  for (const invalid of [record+'&search=alex',record+'&cursor=next',record+'&fieldRecord=another',schedule+'&fieldRecord=example']) {
    assert.equal((await call(invalid)).status,403);
  }
  assert.deepEqual((await read(await call(schedule.replace('field_jobs','field_completed')))).items,[]);
  for (const invalid of ['trade-crm',schedule.replace('jobs&','customers&'),schedule.replace('field_jobs','all'),
    schedule+'&filter=all',schedule+'&operationalStatus=deleted',schedule.replace('alex','')]) {
    assert.equal((await call(invalid)).status,403);
  }
  assert.equal((await call(schedule,first,device,{method:'POST'})).status,403);
  const formList='trade-job-forms?mode=index&includeReportRecipient=1&workOrderId='+encodeURIComponent(job.id);
  const index=await read(await call(formList));
  assert.equal(index.workOrderId,job.id);
  assert.equal(index.canManage,true);
  assert.equal(index.forms.length,1);
  assert.equal(index.forms[0].title,'Pre-start risk and site readiness');
  assert.equal(index.forms[0].key,'business:'+job.forms[0].id);
  assert.equal(index.forms[0].removalKey,index.forms[0].key);
  assert.equal(index.forms[0].removed,false);
  assert.ok(!('businessReportRecipient' in index));
  assert.ok(!('answers' in index.forms[0]) && !('templateSnapshot' in index.forms[0]));
  const inbox = await read(await call('trade-messages'));
  assert.equal(inbox.threads.length,1);
  assert.match(inbox.threads[0].latest,/Welcome to the review workspace/);
  const prefs=await read(await call('trade-push?deviceId='+device));
  assert.equal(prefs.native.registered,false);
  assert.equal((await call('trade-push?deviceId=different-device')).status,403);
  assert.equal((await call('trade-push?deviceId='+device,first,device,{method:'POST'})).status,403);
  assert.equal(inbox.canUseSms,false);
  const secondDevice='device-other-review-02';
  const other=await read(await login(secondDevice));
  const shiftAction=body=>call(mobile,first,device,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await call('trade-fleet')).status,403);
  assert.equal((await shiftAction({...startShift,consent:false})).status,400);
  const shift=await read(await shiftAction(startShift));
  assert.equal((await read(await call(mobile,other,secondDevice))).mine,null);
  const mine=await read(await call(mobile));
  assert.equal(mine.mine.id,shift.id);
  assert.equal(mine.mine.background,true);
  assert.equal('shares' in mine || 'token' in mine.mine,false);
  for (const extra of [
    {'X-TLink-Review-Key':'wrong'},{'X-TLink-Review-Reference':'e'.repeat(64)},
    {'X-TLink-Business':'store-review'},{Authorization:'Bearer '+shift.token.replace('review.','mobile.')},
    {Authorization:'Bearer '+shift.token.slice(0,-1)},{Authorization:'TLinkField '+first.token.slice(7)},
  ]) assert.equal((await sampleFix(f,shift,{},extra)).status,403);
  for (const route of [mobile,mobile+'/fix','field/access']) {
    assert.equal((await call(route,first,device,{headers:{Authorization:'Bearer '+shift.token}})).status,403);
  }
  await verifyDiscardedFix(f,shift);
  await f.db.prepare("UPDATE trade_team_members SET status='suspended' WHERE id=?").bind(first.principal.memberId).run();
  assert.equal((await sampleFix(f,shift)).status,410);
  await f.db.prepare("UPDATE trade_team_members SET status='active' WHERE id=?").bind(first.principal.memberId).run();
  const session=await f.db.prepare('SELECT id,expires_at FROM trade_field_sessions WHERE team_member_id=?').bind(first.principal.memberId).first();
  await f.db.prepare("UPDATE trade_field_sessions SET expires_at='2000-01-01T00:00:00.000Z' WHERE id=?").bind(session.id).run();
  assert.equal((await sampleFix(f,shift)).status,410);
  await f.db.prepare('UPDATE trade_field_sessions SET expires_at=? WHERE id=?').bind(session.expires_at,session.id).run();
  await f.db.prepare('UPDATE trade_fleet_shares SET expires_at=0 WHERE id=?').bind(shift.id).run();
  assert.equal((await sampleFix(f,shift)).status,410);
  assert.equal(await f.db.prepare('SELECT 1 FROM trade_fleet_shares WHERE id=?').bind(shift.id).first(),null);
  const endsAt=Date.now()+27*60*1000;
  const scheduled=await read(await shiftAction({action:'start',consent:true,endsAt}));
  assert.equal(scheduled.endsAt,endsAt);
  await verifyDiscardedFix(f,scheduled);
  assert.equal((await shiftAction({action:'stop',id:scheduled.id})).status,200);
  assert.equal((await sampleFix(f,scheduled)).status,410);
  assert.equal((await call('trade-sms?customerId=office-customer&workOrderId=office-job',other,secondDevice)).status,403);
  assert.notEqual(other.principal.memberId,first.principal.memberId);
  assert.ok([401,403].includes((await call('field/access',other,device)).status));
  const otherSync=await read(await call('trade-team/sync',other,secondDevice));
  assert.equal(otherSync.changes.length,1);
  assert.notEqual(otherSync.changes[0].entity.id,job.id);
  assert.equal((await call(formList,other,secondDevice)).status,404);
  const otherChat=await read(await call('trade-messages',other,secondDevice));
  assert.equal(otherChat.threads.length,1);
  assert.notEqual(otherChat.threads[0].id,inbox.threads[0].id);
  assert.ok(!otherChat.members.some(member=>member.id===first.principal.memberId));
  const ring=(payload,session=first,id=device)=>call('trade-team-calls',session,id,{method:'POST',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  const start={action:'start',threadId:inbox.threads[0].id,mode:'audio',sessionId:'sample-session-01',requestId:'sample-call-01'};
  const outgoing=await read(await ring(start));
  assert.equal(outgoing.call.status,'active');
  assert.equal(outgoing.call.participants.length,1);
  assert.equal(outgoing.memberId,first.principal.memberId);
  const ice={action:'ice',callId:outgoing.call.id,sessionId:start.sessionId};
  assert.equal((await ring(start,other,secondDevice)).status,403);
  assert.equal((await ring(ice,other,secondDevice)).status,403);
  assert.equal((await ring({...ice,sessionId:'another-session-id'})).status,403);
  assert.equal((await ring({...ice,action:'join'})).status,403);
  assert.equal((await ring({...ice,action:'signal'})).status,403);
  assert.deepEqual((await read(await ring(ice))).iceServers,[{urls:'stun:global.stun.twilio.com:3478'}]);
  assert.equal((await read(await ring({...ice,action:'leave'}))).call.status,'ended');
  assert.notEqual((await ring(ice)).status,200);
  const target=inbox.threads[0].members.find(m=>m.id!==first.principal.memberId);
  const change=(action)=>call('trade-messages',first,device,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action,memberId:target.id,threadId:inbox.threads[0].id})});
  assert.equal((await change('block')).status,200);
  assert.equal((await ring({...start,requestId:'sample-blocked-call'})).status,403);
  assert.equal((await read(await call('trade-messages'))).threads.length,0);
  assert.equal((await change('unblock')).status,200);
  assert.equal((await read(await call('trade-messages'))).threads.length,1);
  assert.equal((await call('trade-messages?view=thread&threadId='+inbox.threads[0].id,other,secondDevice)).status,403);
  const loggedOut=await read(await shiftAction(startShift));
  assert.equal((await call('field/session',first,device,{method:'DELETE'})).status,200);
  assert.equal((await sampleFix(f,loggedOut)).status,410);
  assert.ok([401,403].includes((await call('field/access')).status));
  assert.ok([401,403].includes((await call('field/access?openingJobs=1')).status));
  const again=await read(await login(device));
  assert.notEqual(again.token,first.token);
  assert.equal(again.principal.memberId,first.principal.memberId);
  await f.db.prepare("UPDATE trade_mobile_devices SET status='revoked',revoked_at=? WHERE owner_uid='store-review' AND device_id=?")
    .bind(new Date().toISOString(),device).run();
  for(const route of ["field/access","field/access?openingJobs=1"]) {
    const blocked=await call(route,again);
    assert.equal(blocked.status,403);
    const body=await blocked.json();
    assert.equal(body.code,"DEVICE_REVOKED");
    assert.equal(body.openingJobs,undefined);
    assert.equal(body.permissions,undefined);
  }
  assert.equal((await call("field/access",other,secondDevice)).status,200);
  await f.db.prepare("UPDATE trade_mobile_devices SET status='active',revoked_at='' WHERE owner_uid='store-review' AND device_id=?")
    .bind(device).run();
  await f.db.prepare("UPDATE trade_accounts SET account_status='suspended'").run();
  assert.ok([401,403].includes((await call('field/access',again)).status));
});

function namedIssuer() {
  const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const project='australian-energy-assessments';
  const token=(sub='test-office',verified=true)=>new SignJWT({email:'sample@example.invalid',email_verified:verified})
    .setProtectedHeader({alg:'RS256',kid:'fixture'}).setIssuer('https://securetoken.google.com/'+project)
    .setSubject(sub).setAudience(project).setIssuedAt().setExpirationTime('10m').sign(privateKey);
  // Only the test account digest changes. Both services verify the signed token using the test issuer.
  const pinFixture={name:'test-review-account',setup(b){
    b.onLoad({filter:/store-review-identity\.ts$/},async args=>{
      const src=await readFile(args.path,'utf8');
      const hash=createHash('sha256').update('test-office').digest('hex');
      return {contents:src.replace(/const accountHash = "[a-f0-9]{64}";/,'const accountHash = "'+hash+'";'),loader:'ts'};
    });
  }};
  const keys=()=>WorkerResponse.json({keys:[{...publicKey.export({format:'jwk'}),kid:'fixture',alg:'RS256',use:'sig'}]});
  return {token,pinFixture,keys};
}

test('gateway requires active ABR evidence and never forwards a live login or cookies', {timeout:120000}, async t => {
  const name='review-'+'9'.repeat(32);
  const credential=createHash('sha256').update(name+':123456').digest('hex');
  const outbound=[];
  const {token,pinFixture,keys}=namedIssuer();
  const f=await migratedDataforceD1({
    workerScript:await bundle({resolveDir:process.cwd(),contents:`
      import {routeStoreReview} from "./src/lib/store-review-gateway";
      export default {async fetch(request){
        // Production ingress can expose a zero-byte stream on a GET.
        if (request.method==='GET') Object.defineProperty(request,'body',{get(){return new ReadableStream({start(c){c.close()}})}});
        return routeStoreReview(request,request.method==='POST'?await request.json():undefined);
      }}`},[pinFixture]),
    bindings:{TLINK_REVIEW_KEY:key,TLINK_REVIEW_LOGIN_SHA256:credential,TLINK_REVIEW_SERVICE_TOKEN:'private-test'},
    compatibilityFlags:['nodejs_compat','nodejs_compat_populate_process_env'],
    outboundService:async req=>{
      if(new URL(req.url).hostname==='www.googleapis.com') return keys();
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
  const named='Bearer '+await token();
  for(const invalid of [await token('other'),await token('test-office',false)]) {
    assert.equal((await request('Bearer '+invalid)).status,403);
  }
  assert.equal((await request(named,{'x-tlink-business':'live'})).status,403);
  assert.equal(outbound.length,3);
  assert.equal((await request(named,{'x-tlink-business':'store-review',Cookie:'session=private'})).status,200);
  assert.equal(outbound[3].headers.get('authorization'),named);
  assert.equal(outbound[3].headers.get('x-tlink-business'),'store-review');
  assert.equal(outbound[3].headers.has('cookie'),false);
  await db.prepare("UPDATE trade_accounts SET account_status='suspended'").run();
  assert.equal((await request(review)).status,403);
  assert.equal((await login()).status,403);
  assert.equal((await request(named)).status,403);
  assert.equal(outbound.length,4);
});

test('verified named login supports assigned office drafts and a separate Creditex sample membership', {timeout:120000}, async t => {
  const {token,pinFixture,keys}=namedIssuer();
  const f=await migratedDataforceD1({
    workerScript:await bundle('store-review/worker.ts',[pinFixture]),
    bindings:{TLINK_REVIEW_KEY:key, TLINK_FIELD_PIN_PEPPER:'z'.repeat(64)},
    compatibilityFlags:['nodejs_compat','nodejs_compat_populate_process_env'],r2Buckets:['EVIDENCE'],
    outboundService: async req=>{
      assert.equal(new URL(req.url).hostname,'www.googleapis.com');
      return keys();
    },
  });
  t.after(f.close);
  // The D1 fixture copies schema only. Production migrations also seed the partner row.
  const lifecycle=await readFile(new URL('../drizzle/0097_creditex_operations_lifecycle.sql',import.meta.url),'utf8');
  const seed=lifecycle.split('\n').map(sql=>sql.trim()).find(sql=>
    sql.startsWith('INSERT OR IGNORE INTO `compliance_organisations`'));
  assert.ok(seed);
  await f.db.prepare(seed).run();
  const auth=await token();
  const office=(route,body,bearer=auth,extra={},method=body?'POST':'GET')=>f.dispatch(path+route,{method,
    headers:{...headers,Authorization:'Bearer '+bearer,'content-type':'application/json',
      'x-aea-platform':'android','x-aea-app-version':'1.3.4','x-aea-device-id':'device-review-office-01',...extra},
    body:body?JSON.stringify(body):undefined});
  const read=async (response,status=200)=>{
    const body=await response.text();
    assert.equal(response.status,status,response.ok?'ok':body.slice(0,410));
    return JSON.parse(body);
  };
  for(const bearer of ['bad',await token('someone-else'),await token('test-office',false)]){
    assert.equal((await office('trade-businesses',null,bearer)).status,403);
  }
  assert.equal((await office('trade-businesses',null,auth,{'x-tlink-business':'live'})).status,403);
  assert.equal((await f.db.prepare('SELECT count(*) n FROM compliance_users').first()).n,0);
  // A new D1 database installs the governed Creditex triggers one batch per request.
  let business=await office('trade-businesses');
  for (let i=0; i<10 && business.status===503; i++) {
    assert.equal((await business.json()).code,'CREDITEX_SCHEMA_GUARDS_INSTALLING');
    business=await office('trade-businesses');
  }
  assert.equal((await read(business)).businesses[0].memberId,'office-review');
  // Exercise the upgrade path from the deployed version, which already has these rows.
  await f.db.batch([
    f.db.prepare("UPDATE trade_team_members SET can_manage_price_book=0,can_send_sms=0 WHERE id='office-review'"),
    f.db.prepare("UPDATE trade_crm_customers SET phone='' WHERE id='office-customer'"),
    f.db.prepare("DELETE FROM trade_sms_connections WHERE id='sample-local'"),
  ]);
  const access=await read(await office('field/access'));
  assert.equal(access.permissions.canManageInvoices,true);
  assert.equal(access.permissions.canViewQuotes,true);
  assert.equal(access.permissions.canManageQuotes,true);
  assert.notEqual(access.permissions.canCreateQuickQuotes,true);
  assert.deepEqual(await f.db.prepare("SELECT role,job_scope,schedule_scope FROM trade_team_members WHERE id='office-review'").first(),
    {role:'member',job_scope:'own',schedule_scope:'own'});
  assert.equal(access.permissions.canCreateJobs,true);
  assert.equal(access.permissions.canManagePriceBook,true);
  const item={action:'create',itemType:'labour',name:'Sample visit',description:'Sample visit',
    unitLabel:'each',supplierCost:'0',sellPrice:'120',taxCode:'gst'};
  const created=await read(await office('trade-price-book',item),201);
  assert.equal(created.item.name,item.name);
  assert.equal((await office('trade-price-book',{...item,action:'delete'})).status,403);
  assert.equal(access.permissions.canSendQuotes,false);
  const registration={deviceId:'device-review-office-01',platform:'android',appVersion:'1.3.4',deviceName:'Sample',
    pushToken:'',pushProvider:'fcm',nativeCallCapable:false,voipPushToken:''};
  assert.equal((await office('trade-team/devices',{...registration,deviceId:device})).status,403);
  assert.equal((await read(await office('trade-team/devices',registration),201)).registered,true);
  const selected={'x-tlink-business':'store-review'};
  assert.equal(access.openingJobs,undefined);
  const launchPath='field/access?openingJobs=1';
  assert.equal((await office(launchPath)).status,403);
  const opening=await read(await office(launchPath,null,auth,selected));
  assert.deepEqual(opening.openingJobs.map(job=>job.id),['office-job']);
  const restorePath='trade-businesses?restoreAccess=1';
  assert.equal((await office(restorePath)).status,403);
  const restored=await read(await office(restorePath,null,auth,selected));
  assert.equal(restored.requiresSelection,false);
  assert.equal(restored.businesses.length,1);
  assert.equal(restored.access.ownerUid,restored.businesses[0].ownerUid);
  assert.equal(restored.access.memberId,restored.businesses[0].memberId);
  assert.deepEqual(restored.access.openingJobs,opening.openingJobs);
  assert.deepEqual(restored.access.permissions,access.permissions);
  const unknownPhone=await read(await office(restorePath,null,auth,{...selected,'x-aea-device-id':'separate-device-012'}));
  assert.equal(unknownPhone.access.openingJobs,undefined);
  const otherDevice=await read(await office(launchPath,null,auth,{...selected,'x-aea-device-id':'separate-device-012'}));
  assert.equal(otherDevice.openingJobs,undefined);
  const team=await read(await office('trade-team?pageSize=1&assigneePageSize=1',null,auth,selected));
  assert.equal(team.access.memberId,'office-review');
  assert.equal(team.access.isOwner,false);
  assert.equal(team.access.canManageTeam,false);
  assert.equal(team.access.permissions.jobScope,'own');
  assert.deepEqual(team.members,[]);
  const activityProgress='trade-activity-forms?workOrderId=office-job';
  for (const route of ['trade-team','trade-crm?mode=index&resource=quotes','field/appointment-actions?workOrderId=office-job',activityProgress]) {
    assert.equal((await office(route)).status,403);
    assert.equal((await office(route,null,auth,{'x-tlink-business':'live'})).status,403);
    assert.equal((await office(route,{},auth,selected,'PATCH')).status,403);
    assert.equal((await office(route,{},auth,selected,'POST')).status,403);
  }
  await read(await office('field/appointment-actions?workOrderId=office-job',null,auth,selected));
  assert.ok(Array.isArray((await read(await office(activityProgress,null,auth,selected))).records));
  for (const path of ['trade-activity-forms',activityProgress+'&view=pdf',activityProgress+'&reportToken=token',
    activityProgress+'&workOrderId=office-job','trade-activity-forms?workOrderId=other']) {
    assert.equal((await office(path,null,auth,selected)).status,403);
  }
  const quotes=await read(await office('trade-crm?mode=index&resource=quotes',null,auth,selected));
  assert.ok(quotes.items.every(item=>item.id==='office-job'));
  const schedule=await read(await office('trade-crm?mode=index&resource=jobs&filter=field_jobs&pageSize=25&total=0&search=%2B61%20491%20570%20006',null,auth,selected));
  assert.deepEqual(schedule.items.map(item=>item.id),['office-job']);
  assert.equal('estimatedValueCents' in schedule.items[0],false);
  assert.ok(!JSON.stringify(schedule.items).includes('0491570006'));
  assert.equal((await office('trade-crm?mode=index&resource=customers',null,auth,selected)).status,403);
  assert.equal((await office('trade-fleet',null,auth,selected)).status,403);
  const presence=(body,extra={})=>office('trade-team-presence',body,auth,{...selected,...extra},body?'PATCH':'GET');
  assert.equal((await read(await presence())).status,'online');
  assert.equal((await read(await presence({status:'busy'}))).status,'busy');
  assert.equal((await read(await presence())).status,'busy');
  assert.equal((await office('trade-team-presence')).status,403);
  assert.equal((await office('trade-team-presence',{status:'online'},auth,selected)).status,403);
  assert.equal((await office('trade-team/devices',registration,auth,selected,'PATCH')).status,403);
  assert.equal((await presence({status:'offline'},{'x-tlink-business':'live'})).status,403);
  assert.equal((await presence({status:'offline'},{'x-aea-device-id':'device-unregistered'})).status,401);
  assert.equal((await presence({status:'offline',memberId:'somebody-else'})).status,400);
  assert.deepEqual(await f.db.prepare('SELECT owner_uid,member_id,status FROM trade_team_presence').first(),
    {owner_uid:'store-review',member_id:'office-review',status:'busy'});
  assert.equal((await read(await presence({status:'online'}))).status,'online');
  const time=(sessions,extra={})=>office('trade-work-time',{sessions},auth,{...selected,...extra});
  const heartbeat={id:crypto.randomUUID(),kind:'app',source:'native',formKind:'',formId:'',workOrderId:'',
    pageKey:'',pageTitle:'',startedAt:new Date(Date.now()-30000).toISOString(),endedAt:new Date().toISOString()};
  const visit={...heartbeat,id:crypto.randomUUID(),workOrderId:'office-job'};
  assert.equal((await office('trade-work-time',null,auth,selected)).status,403);
  assert.equal((await office('trade-work-time',{sessions:[visit]})).status,403);
  assert.equal((await time([visit],{'x-aea-device-id':'device-unregistered'})).status,403);
  assert.equal((await time([visit],{'x-tlink-business':'live'})).status,403);
  assert.equal((await time([{...visit,source:'web'}])).status,403);
  assert.equal((await time([{...visit,workOrderId:'different-job'}])).status,403);
  assert.equal((await time([{...visit,kind:'form',formKind:'job_form',formId:'missing-form',pageKey:'one',pageTitle:'Sample'}])).status,409);
  assert.equal((await f.db.prepare('SELECT count(*) n FROM trade_work_time_sessions').first()).n,0);
  assert.deepEqual((await read(await time([heartbeat,visit]))).accepted,[heartbeat.id,visit.id]);
  assert.deepEqual((await read(await time([visit]))).accepted,[visit.id]);
  assert.deepEqual((await f.db.prepare('SELECT owner_uid,member_id,work_order_id FROM trade_work_time_sessions ORDER BY work_order_id').all()).results,
    [heartbeat,visit].map(row=>({owner_uid:'store-review',member_id:'office-review',work_order_id:row.workOrderId})));
  const sharing=(body)=>office(mobile,body,auth,{'x-tlink-business':'store-review'});
  assert.equal((await office('trade-fleet')).status,403);
  assert.equal((await office(mobile+'/fix',{action:'point'})).status,403);
  const shift=await read(await sharing(startShift));
  assert.equal((await read(await sharing())).mine.id,shift.id);
  await verifyDiscardedFix(f,shift);
  await f.db.prepare("UPDATE trade_accounts SET account_status='suspended'").run();
  assert.equal((await sampleFix(f,shift)).status,410);
  await f.db.prepare("UPDATE trade_accounts SET account_status='active'").run();
  assert.equal((await sampleFix(f,shift,{action:'stop'})).status,200);
  assert.equal((await sampleFix(f,shift)).status,410);
  assert.equal((await read(await sharing())).mine,null);
  const settings=await read(await office('trade-push?deviceId='+registration.deviceId));
  assert.equal(settings.native.registered,false);
  assert.equal((await office('trade-push?deviceId=unrelated')).status,403);
  const mail=(path,body)=>office(path,body,auth,{'x-tlink-business':'store-review'});
  const inbox=await read(await mail('trade-messages?search=&page=1'));
  assert.equal(inbox.canUseSms,true);
  const contacts=await read(await mail('trade-messages?view=customers&page=1'));
  assert.equal(contacts.customerThreads.length,1);
  const {customerId,workOrderId}=contacts.customerThreads[0];
  assert.equal(workOrderId,'office-job');
  const smsPath='trade-sms?customerId='+customerId+'&workOrderId='+workOrderId;
  const smsPost=body=>mail('trade-sms',{customerId,workOrderId,...body});
  const sms={action:'send',requestId:'test-review-service-message',body:'Sample arrival update'};
  assert.equal((await read(await mail(smsPath))).consent,'required');
  assert.equal((await smsPost({action:'consent',consentNote:'short'})).status,400);
  assert.equal((await smsPost(sms)).status,403);
  assert.equal((await smsPost({action:'connect'})).status,403);
  assert.equal((await smsPost({...sms,workOrderId:'another-job'})).status,403);
  assert.equal((await smsPost({action:'consent',consentNote:'Sample customer requested a service update'})).status,200);
  const stored=await read(await smsPost(sms));
  assert.equal(stored.message.status,'canceled');
  assert.equal((await read(await smsPost(sms))).message.id,stored.message.id);
  assert.equal((await smsPost({...sms,body:'Different request'})).status,409);
  assert.equal((await smsPost({...sms,body:'x'.repeat(481)})).status,400);
  const history=await read(await mail(smsPath));
  assert.equal(history.messages.length,1);
  assert.match(history.messages[0].body,/Sample arrival update/);
  assert.match(history.connection.number,/sample/i);
  assert.equal((await f.db.prepare("SELECT COUNT(*) n FROM trade_sms_messages WHERE provider_message_sid<>'' OR status<>'canceled'").first()).n,0);
  assert.equal((await office(smsPath)).status,403);
  assert.equal((await mail("trade-messages?view=thread&threadId=another")).status,403);
  assert.equal((await mail('trade-messages',{action:'send',body:'Not a team message'})).status,403);
  assert.equal((await office(smsPath,null,auth,{'x-tlink-business':'store-review','x-aea-device-id':'unknown-device-01'})).status,403);
  const synced=await read(await office('trade-team/sync?deviceId='+registration.deviceId));
  assert.equal(synced.changes.length,1);
  assert.equal(synced.changes[0].entity.id,'office-job');
  const creditex=await read(await office('creditex/app-access'));
  assert.equal(creditex.member.organisationId,'org_creditex_au');
  const orgs=await f.db.prepare('SELECT id FROM compliance_organisations').all();
  assert.deepEqual(orgs.results.map(row=>row.id),['org_creditex_au']);
  assert.equal(creditex.capabilities.jobs,true);
  assert.equal(creditex.capabilities.tasks,true);
  assert.equal((await read(await office('creditex/job-intents'))).items.length,1);
  await read(await office('creditex/job-audit?view=dashboard'));
  await read(await office('creditex/customers'));
  assert.match(JSON.stringify(await read(await office('portal-team-workspace?workspace=creditex&mode=tasks'))),/Review the sample job/);
  for (const path of ['admin/accounts','trade-messages','trade-sms','portal-team-workspace?workspace=admin&mode=people']){
    assert.equal((await office(path)).status,403);
  }
  assert.equal((await office('trade-crm',{action:'delete_job'})).status,403);
  for (const action of ['find_quick_quote_customers','create_quick_quote_job']) {
    assert.equal((await office('trade-crm',{action},auth,selected)).status,403);
  }
  await f.db.batch([
    f.db.prepare(`INSERT INTO trade_crm_customer_contacts (id,firebase_uid,customer_id,email,created_at,updated_at)
      VALUES ('linked','store-review','office-customer','linked@example.invalid','',''),
        ('unlinked','store-review','office-customer','unlinked@example.invalid','','')`),
    f.db.prepare(`INSERT INTO trade_crm_site_contacts (id,firebase_uid,service_site_id,customer_contact_id,created_at,updated_at)
      VALUES ('assigned-link','store-review','office-site','linked','','')`),
  ]);
  const quoteEditor=await read(await office('trade-quotes?workOrderId=office-job',null,auth,selected));
  assert.equal(quoteEditor.access.canManageQuotes,true);
  assert.deepEqual(quoteEditor.authorisedEmails,['linked@example.invalid','sample@example.invalid']);
  assert.doesNotMatch(JSON.stringify(quoteEditor),/unlinked@example\.invalid/);
  const commercial=(route,body)=>office(route,{workOrderId:'office-job',...body});
  for (const route of ['trade-quotes','trade-quick-invoices']) {
    await read(await office(route+'?workOrderId=office-job'));
    for (const action of ['issue_quote','send_quote','retry_delivery','issue_credit']) {
      assert.equal((await commercial(route,{action})).status,403);
    }
  }
  const date=new Date(Date.now()+14*86400000).toISOString().slice(0,10);
  const draftDetails={action:'save_draft',validUntil:date,
    lines:[{description:'Sample assessment',quantity:'1',unitPrice:'100',taxCode:'gst',lineType:'product',sectionHeading:'Included work'}],
    choices:[],terms:'Sample service',customerMessage:'Sample only',customerEmail:''};
  const expectRestrictedRecipient=async email=>{
    const denial=await read(await commercial('trade-quotes',{...draftDetails,customerEmail:email}),400);
    assert.match(denial.error,/contact linked to this property/);
  };
  await expectRestrictedRecipient('unlinked@example.invalid');
  await f.db.prepare("UPDATE trade_crm_site_contacts SET record_status='archived' WHERE id='assigned-link'").run();
  await expectRestrictedRecipient('linked@example.invalid');
  const draft=await read(await commercial('trade-quotes',draftDetails));
  assert.ok(draft.quote);
  const invoiceTemplate=async ()=>(await read(await office('trade-quick-invoices?workOrderId=office-job'))).quoteTemplate;
  const estimate=async ()=>(await read(await office('trade-crm?mode=index&resource=jobs',null,auth,selected)))
    .items.find(item=>item.id==='office-job').estimatedValueCents;
  await f.db.prepare("UPDATE trade_crm_job_details SET estimated_value_cents=42123 WHERE id='office-detail'").run();
  assert.equal(await estimate(),42123);
  assert.equal((await invoiceTemplate()).terms,'Sample service');
  await f.db.prepare("UPDATE trade_team_members SET can_view_quotes=0,can_manage_quotes=0 WHERE id='office-review'").run();
  assert.equal(await estimate(),0);
  assert.equal(await invoiceTemplate(),null);
  const deniedCopy=await commercial('trade-quick-invoices',{action:'create_from_quote',quoteVersionId:draft.quote.versions[0].id});
  assert.equal(deniedCopy.status,403);
  assert.match((await deniedCopy.json()).error,/permission to view quotes/);
  await f.db.batch([
    f.db.prepare("UPDATE trade_team_members SET can_view_quotes=1,can_manage_quotes=1 WHERE id='office-review'"),
    f.db.prepare("UPDATE trade_crm_service_sites SET record_status='archived' WHERE id='office-site'"),
  ]);
  assert.equal(await invoiceTemplate(),null);
  await f.db.prepare("UPDATE trade_crm_service_sites SET record_status='active' WHERE id='office-site'").run();
  assert.equal((await invoiceTemplate()).terms,'Sample service');
  const bill=await read(await commercial('trade-quick-invoices',{action:'create_draft',dueAt:date,discountCents:0,
    lines:[{description:'Sample assessment',unitPriceCentsExGst:10000,taxCode:'gst',priceBookItemId:''}]}),201);
  assert.equal(bill.invoice.status,'draft');
  const invoicePreview={workOrderId:'office-job',action:'retry_delivery',invoiceId:bill.invoice.id,
    consentConfirmed:true,expectedRevision:bill.invoice.revision,expectedRecipient:'sample@example.invalid'};
  assert.equal((await mail('trade-quick-invoices',{...invoicePreview,expectedRecipient:'real@example.com'})).status,403);
  assert.equal((await mail('trade-quick-invoices',{...invoicePreview,expectedRevision:0})).status,403);
  assert.equal((await office('trade-quick-invoices',invoicePreview)).status,403);
  const copy=await read(await mail('trade-quick-invoices',invoicePreview));
  assert.match(copy.invoice.deliveryStatus,/No email sent/);
  assert.equal(copy.invoice.status,'draft');
  const saved=await read(await mail('trade-quotes',{action:'save_draft',workOrderId:'office-job',validUntil:date,
    expectedVersionId:draft.quote.versions[0].id,expectedUpdatedAt:draft.quote.versions[0].updatedAt,
    lines:[{description:'Sample assessment',quantity:'1',unitPrice:'100',taxCode:'gst',lineType:'product',sectionHeading:'Included work'}],
    choices:[],terms:'Sample service',customerMessage:'Sample only',customerEmail:'sample@example.invalid'}));
  assert.equal(saved.access.canSendQuotes,true);
  const version=saved.quote.versions.find(v=>v.id===saved.quote.editableDraft.id);
  const quotePreview={workOrderId:'office-job',action:'issue_quote',quoteVersionId:version.id,
    expectedUpdatedAt:version.updatedAt,consentConfirmed:true};
  assert.equal((await mail('trade-quotes',{...quotePreview,consentConfirmed:false})).status,403);
  assert.equal((await mail('trade-quotes',{...quotePreview,quoteVersionId:'other'})).status,403);
  assert.equal((await mail('trade-quotes',{...quotePreview,expectedUpdatedAt:'stale'})).status,403);
  assert.equal((await mail('trade-quotes',{...quotePreview,action:'send_quote'})).status,403);
  const receipt=await read(await mail('trade-quotes',quotePreview));
  assert.match(receipt.delivery.message,/No email sent/);
  assert.equal(receipt.quote.versions[0].status,'draft');
  assert.equal((await read(await office('field/access'))).permissions.canSendQuotes,false);
  await f.db.prepare("UPDATE compliance_organisations SET created_by_uid='other' WHERE id='org_creditex_au'").run();
  assert.equal((await office('creditex/app-access')).status,403);
  assert.equal((await office('trade-businesses')).status,403);
});
