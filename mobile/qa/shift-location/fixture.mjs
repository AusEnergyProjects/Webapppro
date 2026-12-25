// Simulator-only process, with no upstream and no request logging. Never use a real login.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

// XCTest controls movement and locking. This host verifies only what the app sends and the display shows.
const [, , simulator, out] = process.argv;
const run = promisify(execFile);
// A cold simctl connection can take over 40 seconds on a hosted simulator.
const capture = name => run('xcrun', ['simctl','io',simulator,'screenshot',join(out,name+'.png')], { timeout:90_000 });
const record = name => writeFile(join(out,name+'.json'), JSON.stringify(proof));
async function beforeMovement() {
  await sleep(3000);
  await capture('03-lock-before');
  armed = Date.now();
}
async function checkMovement() {
  await capture('04-lock-after');
  await record('pre-resume');
  // Do not wake the phone until the screen-off proof and fresh fix both pass.
  const result = await run(process.execPath, ['check.mjs',out,'--locked']);
  console.log(result.stdout.trim());
}
const principal = {
  ownerId:'fixture',memberId:'sim',displayName:'Sample Technician',email:'',
  businessName:'Simulator only',
  permissions:{canCreateJobs:false,canManageCustomers:false,canViewCustomers:false}
};
const field=randomUUID(), bearer='review.'+randomUUID()+randomUUID(), id=randomUUID();
let started=0, armed=0;
const proof={first:false,background:false,stopped:false,confirmed:false,late:false,invalid:false};
const fleet='/api/trade-fleet/mobile';
const server=createServer(async (req,res)=>{
  const reply=(value,status=200)=>{
    res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});
    res.end(JSON.stringify(value));
  };
  const fail=()=>{proof.invalid=true;reply({ok:false},400)};
  try {
    const path=new URL(req.url,'http://127.0.0.1:39172').pathname;
    const post=req.method==='POST';
    if(path==='/observe' && req.method==='GET') return reply(proof);
    if(post && path.startsWith('/qa/') && simulator && out) {
      console.log('iPhone step', path);
      if (path==='/qa/disclosure' && !started) await capture('01-disclosure');
      else if (path==='/qa/sharing' && proof.first && !armed) await capture('02-sharing');
      else if (path==='/qa/locked' && proof.first && !armed) await beforeMovement();
      else if (path==='/qa/moved' && armed && !proof.stopped) await checkMovement();
      else if (path==='/qa/stopped' && proof.confirmed && proof.stopped) await capture('05-stopped');
      else if (path==='/qa/finished' && proof.confirmed && proof.stopped) await record('final');
      else return fail();
      return reply({ok:true});
    }
    let body='';
    for await(const part of req) { body+=part; if(body.length>100000) return fail(); }
    const data=body?JSON.parse(body):{};
    if(path==='/api/field/session' && post && data.platform==='ios' && data.displayName==='Fixture' && data.pin==='000000') {
      console.log('iPhone fixture accepted synthetic sign-in');
      return reply({ok:true,principal,token:field});
    }
    const auth=req.headers.authorization;
    if(path===fleet+'/fix'){
      if(!post || auth!=='Bearer '+bearer || data.id!==id || !started ||
        req.headers.cookie || req.headers['x-tlink-business'] || req.headers['x-aea-device-id']) return fail();
      if(data.action==='stop') {proof.stopped=true;return reply({ok:true})}
      if(proof.stopped){proof.late=true;return reply({ok:false},410)}
      if(data.action!=='point'||!Number.isSafeInteger(data.capturedAt)||data.capturedAt<started-2500||
         Math.abs(Date.now()-data.capturedAt)>60000||!(data.accuracy>0)||!Number.isFinite(data.lng)||!Number.isFinite(data.lat)) return fail();
      if(!armed && Math.abs(data.lat-37.331)<0.002 && Math.abs(data.lng+122.031)<0.002) proof.first=true;
      if(armed && data.capturedAt>=armed && Math.abs(data.lat-37.361)<0.003 && Math.abs(data.lng+122.051)<0.003) proof.background=true;
      return reply({ok:true});
    }
    if(auth!=='TLinkField '+field) return reply({ok:false},401);
    if(path==='/api/field/access') return reply({ok:true,...principal,ownerUid:principal.ownerId,mode:'trade_team',modes:['trade_team']});
    if(path==='/api/trade-team/devices') return reply({ok:true,registered:true});
    if(path==='/api/trade-team/sync') return reply({ok:true,contractVersion:3,bootstrap:true,serverTime:new Date().toISOString(),changes:[],nextCursor:'sim',hasMore:false,safetyChecks:[]});
    if(path===fleet && !post) {
      if(proof.stopped) proof.confirmed=true;
      return reply({ok:true,business:principal.businessName,mine:started&&!proof.stopped?{id,background:true,vehicle:null,endsAt:started+3600000}:null});
    }
    if(path===fleet && post){
      if(started || data.action!=='start' || data.consent!==true || data.hours!==1) return fail();
      started=Date.now();
      return reply({ok:true,id,token:bearer,endsAt:started+3600000});
    }
    return reply({ok:false},404);
  } catch (error) {
    if (req.url?.startsWith('/qa/')) console.error('Simulator proof failed', error.message);
    return fail();
  }
});
server.listen(39172,'127.0.0.1');
