import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('../', import.meta.url));
const browserPath = [process.env.TEST_BROWSER_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium'].find(value => value && fs.existsSync(value));
const workflowOperation={kind:'invoice_reminder',jobQuery:'last week in Frankston',jobId:'job-john',invoiceId:'invoice-112',channel:'sms',body:'A friendly invoice reminder.'};
const workflowReview={state:'review',reviewId:'review-ready-123456',expiresAt:'2026-10-07T23:59:00Z',kind:'invoice_reminder',heading:'Send invoice reminder',summary:'Send a reminder for invoice INV-112.',confirmationLabel:'Send text',lines:[{label:'Recipient',value:'John Smith · 0412 345 678'},{label:'Invoice',value:'INV-112 · $1,650.00 outstanding'}],preview:{subject:'',body:'Hi John, a friendly reminder about invoice INV-112.'},target:{jobId:'job-john',workNumber:'TL-112',title:'Agreed replacement',customerName:'John Smith',address:'12 Example Street, Frankston VIC 3199',scheduledAt:'2026-10-01T01:00:00Z',completedAt:'2026-10-02T01:00:00Z'}};
const workflowReceipt={kind:'invoice_reminder',id:'message-saved-112',label:'Open submitted reminder',href:'/direct-trade/dashboard?workspace=work&jobId=job-john&jobTab=connect',status:'submitted',message:'Your reminder was accepted by the SMS provider. Delivery is not yet confirmed.'};
const fixtures = {
  auth: `export function onAuthStateChanged(_auth, callback) { window.wattzunFixtureAuth=callback; callback({uid:'synthetic-user',displayName:'Synthetic Organisation',emailVerified:true,getIdToken:async()=>'synthetic-token'}); return ()=>{}; }`,
  firebase: 'export const firebaseAuth = {};',
  business: `export {createTradeBusinessFetch} from './src/lib/trade-business-client';export const readTradeBusinessSelection = () => 'synthetic-business'; export const TRADE_BUSINESS_SELECTION_CHANGED_EVENT='tlink:business-selection-changed';`,
  link: `import React from 'react'; export default function Link({href,onNavigate,prefetch,...props}) { return <a {...props} href={href} onClick={event=>{ if(event.button||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey) return; event.preventDefault(); let prevented=false; onNavigate?.({preventDefault(){prevented=true;}}); if(!prevented){history.pushState(history.state,'',href);window.dispatchEvent(new Event('fixture:navigate'));}}}/>; }`,
  navigation: `import {useSyncExternalStore} from 'react'; export function usePathname(){return useSyncExternalStore(callback=>{window.addEventListener('popstate',callback);window.addEventListener('fixture:navigate',callback);return()=>{window.removeEventListener('popstate',callback);window.removeEventListener('fixture:navigate',callback);}},()=>location.pathname);}export const useRouter=()=>({push:href=>{history.pushState(history.state,'',href);window.dispatchEvent(new Event('fixture:navigate'));}});`,
  public: `export const LazyPublicEnergyAssistantWidget=()=>null;`,
  picker: `export const WattzunRecordPicker=()=>null;`,
  review: `import React from 'react';export function WattzunActionReview({onCreated,onCancel}) {return <section aria-label="Synthetic reviewed action"><button onClick={()=>onCreated({kind:'quote_draft',id:'saved-quote-23',workOrderId:'saved-job-23',versionId:'saved-version-23',href:'/direct-trade/dashboard?workspace=work&jobId=saved-job-23&jobTab=quote',label:'Open saved quote draft'})}>Confirm synthetic quote</button><button onClick={onCancel}>Cancel synthetic quote</button></section>;}`,
  quoteBusiness: `import {useMemo} from 'react';import {createTradeBusinessFetch} from './src/lib/trade-business-client';export const useTradeBusiness=()=>({ownerUid:'synthetic-business'});export const useTradeSupportReadOnly=()=>false;export const useTradeBusinessFetch=()=>useMemo(()=>createTradeBusinessFetch('synthetic-business',location.origin,window.fetch),[]);`,
  quoteLeaf: `export const TradeCustomerHubPanel=()=>null;export const TradeQuoteStockNotice=()=>null;export const TradeSolarEquipmentList=()=>null;export const TradeQuoteLivePreview=()=>null;`,
  // The real call lifecycle has deterministic clock tests. This fixture checks only the real UI wiring,
  // with no microphone, audio playback or provider access.
  voice: `
    export const createWattzunBrowserVoiceEnvironment = () => ({});
    export class WattzunVoiceCallError extends Error {
      constructor(message,reason) { super(message);this.name='WattzunVoiceCallError';this.reason=reason; }
    }
    export class WattzunVoiceCall {
      constructor(_environment,callbacks) { this.callbacks=callbacks; this.muted=false; window.wattzunFixtureCall=this; }
      async start() {
        window.wattzunFixtureCounters.started++;
        if(window.wattzunFixtureGreetingEnabled) {
          this.callbacks.status({state:'connecting',message:'Connecting to Wattzun.'});
          let audio;
          try { audio=await this.callbacks.greeting(new AbortController().signal); }
          catch(error) {this.requestFailed(error);return;}
          if(audio.mimeType!=='audio/pcm') throw new Error('Greeting must provide native PCM.');
          const reader=audio.stream.getReader();
          try {
            while(true) {
              const chunk=await reader.read();if(chunk.done) break;
              window.wattzunFixtureGreetingPcm.push(...chunk.value);
            }
          } finally { await reader.cancel();reader.releaseLock(); }
          this.callbacks.played?.(audio);
        }
        this.callbacks.status({state:'listening',message:'Listening for your question.'});
      }
      recover(message='That reply did not come through. Please say that last part again.') { this.callbacks.status({state:'recovering',message}); }
      resume() { this.callbacks.status({state:this.muted?'muted':'listening',message:'Listening for your question.'}); }
      requestFailed(error) {
        window.wattzunFixtureErrors.push({name:error.name,message:error.message,reason:error.reason});
        this.callbacks.status({state:error instanceof WattzunVoiceCallError?'error':'recovering',message:error.message});
      }
      async question() {
        this.callbacks.status({state:'thinking',message:''});
        try {
          const result=await this.callbacks.submit(new Blob([new Uint8Array(48)],{type:'audio/wav'}),new AbortController().signal);
          this.callbacks.reply(result);if(result.audio.mimeType==='audio/pcm') {
            if(window.wattzunFixtureLateTranscript){const reader=result.audio.stream.getReader();while(!(await reader.read()).done){}reader.releaseLock();}
            else await result.audio.stream.cancel();
          }
          if(window.wattzunFixturePlaybackIncomplete){this.recover('No spoken reply was completed. Your call is still connected and listening.');return;}
          this.callbacks.played?.(result.audio);window.wattzunFixtureDeliveredReplies.push(result.reply);this.resume();
        } catch(error) {this.requestFailed(error);}
      }
      async requestReply(request) {
        if(this.muted)return false;
        this.callbacks.status({state:'thinking',message:''});
        try {const result=await request(new AbortController().signal);this.callbacks.reply(result);if(result.audio.mimeType==='audio/pcm')await result.audio.stream.cancel();this.callbacks.played?.(result.audio);this.resume();}
        catch(error){this.requestFailed(error);}return true;
      }
      async transportTimeout() {
        const result=await this.callbacks.reconcile(new AbortController().signal);
        if(!result)return false;
        this.callbacks.reply(result);if(result.audio.mimeType==='audio/pcm')await result.audio.stream.cancel();
        this.callbacks.played?.(result.audio);window.wattzunFixtureDeliveredReplies.push(result.reply);this.resume();return true;
      }
      toggleMute() { this.muted=!this.muted; this.callbacks.status({state:this.muted?'muted':'listening',message:this.muted?'Microphone muted.':'Listening for your question.'}); }
      hangUp() { window.wattzunFixtureCounters.hungUp++; this.callbacks.status({state:'ended',message:'Call ended.'}); }
      dispose() { window.wattzunFixtureCounters.disposed++; }
      interrupt() {}
    }
  `,
};
const draftRead = '/api/trade-quotes?workOrderId=job-john';
const approvalRead = '/api/trade-quotes?approval=manage&workOrderId=job-john';
const bundle = await build({
  stdin: { resolveDir: root, loader: 'tsx', contents: `
    import React,{useMemo,useState} from 'react';
    import { createRoot } from 'react-dom/client';
    import { LazyEnergyAssistantWidget } from './src/components/LazyEnergyAssistantWidget';
    import { WattzunMascot } from './src/components/WattzunMascot';
    import { TradeQuotePanel } from './src/components/TradeQuotePanel';
    import { TRADE_QUOTE_DRAFT_SAVED_EVENT,notifyTradeQuoteDraftSaved } from './src/lib/trade-quote-client';
    import { WATTZUN_FORM_SAVED_EVENT } from './src/lib/wattzun-form-client';
    import { WATTZUN_HATS, WATTZUN_USAGE_CHANGED_EVENT, useWattzunPresentation, requestWattzunAssistant } from './src/lib/wattzun-appearance';
    window.wattzunFixtureOpen=requestWattzunAssistant;
    window.wattzunFixtureUsage=[];
    window.wattzunFixtureQuoteNotifications=[];
    window.wattzunFixtureFormNotifications=[];
    window.wattzunFixtureDeliveredReplies=[];
    window.wattzunFixtureNotifyQuote=notifyTradeQuoteDraftSaved;
    window.addEventListener(TRADE_QUOTE_DRAFT_SAVED_EVENT,event=>window.wattzunFixtureQuoteNotifications.push(event.detail));
    window.addEventListener(WATTZUN_FORM_SAVED_EVENT,event=>window.wattzunFixtureFormNotifications.push(event.detail));
    window.addEventListener(WATTZUN_USAGE_CHANGED_EVENT,event=>window.wattzunFixtureUsage.push(event.detail));
    window.wattzunFixtureRequests=[];
    window.wattzunFixtureSignals=[];
    window.wattzunFixtureCounters={started:0,hungUp:0,disposed:0};
    window.wattzunFixtureErrors=[];
    window.wattzunFixtureGreetingEnabled=window.wattzunFixtureGreetingEnabled??false;
    window.wattzunFixtureGreetingPcm=[];
    window.fetch=async (url,options={})=>{
      const body=options.body instanceof FormData?JSON.parse(options.body.get('request')):options.body?JSON.parse(options.body):null;
      const quoteRead=url==='${draftRead}'?structuredClone(window.wattzunFixtureQuoteServer):null;
      window.wattzunFixtureRequests.push({url,headers:options.headers,body,scope:new Headers(options.headers).get('X-TLink-Business')});
      window.wattzunFixtureSignals.push({url,signal:options.signal});
      if(window.wattzunFixtureDelayedEndpoint===url)await new Promise(resolve=>{window.wattzunFixtureResolveDelayed=()=>{window.wattzunFixtureDelayedEndpoint=null;resolve();};});
      const failure=window.wattzunFixtureFailures?.[url];
      if(failure?.network)throw new Error(failure.message);
      if(failure)return Response.json({ok:false,error:failure.message,...(failure.requestSummary||failure.transcript?{voiceTurnRecovery:{requestId:failure.requestId||body.requestId,requestSummary:failure.requestSummary||'',...(failure.transcript?{transcript:failure.transcript}:{})}}:{})},{status:failure.status});
      const reference=body?.workReference;
      const defaultContext=reference?{reference,title:'Work '+(reference.recordId||reference.period),sourceSha256:'a'.repeat(64),
        sources:[{label:'Saved work details',href:body.portal==='council'?'/council?workspace=reports':body.portal==='creditex'?'/creditex/compliance':'/direct-trade/dashboard?workspace=work&jobId='+reference.recordId}],limitations:['Saved answers only. Uploaded file and photo contents have not been read.']}:undefined;
      const workContext=window.wattzunFixtureWorkContext===undefined?defaultContext:window.wattzunFixtureWorkContext;
      if(url.startsWith('/api/wattzun/portal?portal=')) { const portal=new URL(url,location.origin).searchParams.get('portal');return Response.json({ok:true,scopes:window.wattzunFixtureScopes||[{portal,scopeId:portal==='trade'?'synthetic-business':'synthetic-'+portal,label:'Synthetic '+portal+' business',personalName:'Alex'}]}); }
      if(url==='/api/wattzun/workflows'&&options.method==='POST'){
        if(body.stage==='execute'&&window.wattzunFixtureQuoteSaved)window.wattzunFixtureQuoteServer=window.wattzunFixtureQuoteSaved;
        return Response.json({ok:true,result:body.stage==='prepare'?window.wattzunFixturePreparedWorkflow:window.wattzunFixtureExecutedWorkflow});
      }
      if(url==='${draftRead}')return Response.json(quoteRead);
      if(url==='${approvalRead}'&&options.method==='GET')return Response.json({ok:true,worker:null,current:null});
      if(url==='/api/trade-quotes'&&body?.action==='save_draft')return Response.json({...window.wattzunFixtureQuoteServer,draftVersionId:'version-john'});
      if(url.startsWith('/api/trade-job-quote-photos?'))return Response.json({ok:false},{status:404});
      if(url==='/api/wattzun/workflows/speech'&&options.method==='POST'){
        const workflow=window.wattzunFixtureExecutedWorkflow,receipt=workflow.receipt;
        const frames=[{type:'reply',transcript:'',reply:{kind:'answer',message:receipt.message,questions:[],links:[{label:receipt.label,href:receipt.href}],workflow}},
          {type:'audio',data:'EIAgAQ=='},{type:'done'}];
        return new Response(frames.map(frame=>JSON.stringify(frame)).join('\\n')+'\\n',{headers:{'Content-Type':'application/x-wattzun-realtime-voice+ndjson'}});
      }
      if(url==='/api/wattzun/greeting'&&options.method==='POST') {
        const frames=[{type:'reply',transcript:'',reply:{kind:'answer',message:"Hi Alex, I'm here. What can I help you with?",questions:[],links:[]}},
          {type:'audio',data:'EIAgAQ=='},{type:'done'}];
        return new Response(frames.map(frame=>JSON.stringify(frame)).join('\\n')+'\\n',
          {headers:{'Content-Type':'application/x-wattzun-realtime-voice+ndjson'}});
      }
      if((url==='/api/wattzun/form-guide'||url==='/api/wattzun/voice')&&body?.formGuide&&window.wattzunFixtureGuideReplies?.length) {
        const supplied=window.wattzunFixtureGuideReplies.shift();
        const progress={...supplied.formGuide,sessionId:body.formGuide.sessionId,requestedReference:body.workReference};
        const reply={...supplied,formGuide:progress,workContext:{...defaultContext,reference:progress.reference},
          formGuideRecovery:{requestId:body.formGuide.pendingRequestId||body.requestId,state:supplied.formGuideRecovery?.state||'not_saved'}};
        const frames=[{type:'reply',transcript:'',requestSummary:'Supplied synthetic form answer.',reply},{type:'audio',data:'EIAgAQ=='},{type:'done'}];
        return new Response(frames.map(frame=>JSON.stringify(frame)).join('\\n')+'\\n',{headers:{'Content-Type':'application/x-wattzun-realtime-voice+ndjson'}});
      }
      if(url==='/api/wattzun/voice'&&options.method==='POST') {
        const reply=window.wattzunFixtureVoiceReply||{kind:'answer',message:'Open Schedule to review your visits.',questions:[],links:[]};
        const frames=[{type:'reply',transcript:'',requestSummary:window.wattzunFixtureRequestSummary||'User asks how to find Schedule.',reply:{...reply,...(workContext?{workContext}:{})}},
          {type:'audio',data:'EIAgAQ=='},{type:'done',...(window.wattzunFixtureLateTranscript?{transcript:window.wattzunFixtureLateTranscript}:{})}];
        const bytes=new TextEncoder().encode(frames.map(frame=>JSON.stringify(frame)).join('\\n')+'\\n');
        return new Response(new ReadableStream({start(controller){controller.enqueue(bytes);},cancel(){window.wattzunFixtureAudioCanceled=(window.wattzunFixtureAudioCanceled||0)+1;}}),
          {headers:{'Content-Type':'application/x-wattzun-realtime-voice+ndjson'}});
      }
      if(url==='/api/wattzun/portal'&&options.method==='POST') return Response.json({ok:true,reply:window.wattzunFixtureTextReply?{...window.wattzunFixtureTextReply,...(workContext?{workContext}:{})}:{kind:'clarification',message:'I can help you follow up the sale. Tell me a little more so I can point you to the right next step.',questions:['Which job are you following up?','Do you want to call the customer or review the quote?'],links:window.wattzunFixtureLinks||[{label:'Open Sales',href:'/direct-trade/dashboard?workspace=sales'}],...(window.wattzunFixtureAction?{action:window.wattzunFixtureAction}:{}),...(workContext?{workContext}:{})}});
      throw new Error('Unexpected fixture request: '+url);
    };
    function FixtureTools() {
      const presentation=useWattzunPresentation({userUid:'synthetic-user',portal:'trade',scopeId:'synthetic-business'});
      window.wattzunFixturePresentation={speed:presentation.speed,hat:presentation.hat};
      const open=mode=>void requestWattzunAssistant({userUid:'synthetic-user',portal:'trade',scopeId:'synthetic-business',mode,initialMessage:mode==='message'?'Help me follow up the sale':undefined});
      return <section aria-label="Synthetic Tools"><WattzunMascot hat={presentation.hat}/><label>Wattzun hat<select aria-label="Wattzun hat" value={presentation.hat} onChange={event=>presentation.setHat(event.target.value)}>{WATTZUN_HATS.map(choice=><option key={choice.id} value={choice.id}>{choice.label}</option>)}</select></label><button onClick={()=>open('message')}>Message from Tools</button><button onClick={()=>open('call')}>Call from Tools</button></section>;
    }
    function FixtureQuoteEditor(){
      const [props,setProps]=useState({});window.wattzunFixtureQuoteProps=setProps;
      const user=useMemo(()=>({uid:'synthetic-user',getIdToken:async()=>'synthetic-token'}),[props.tokenRevision]);
      return <TradeQuotePanel user={user} workOrderId="job-john" available={props.available!==false} readOnly={props.readOnly===true}/>;
    }
    createRoot(document.getElementById('root')).render(<>{window.wattzunFixtureQuoteEditor&&<FixtureQuoteEditor/>}<FixtureTools/><LazyEnergyAssistantWidget /></>);
  ` },
  bundle: true, write: false, outfile: 'wattzun.js', format: 'iife', jsx: 'automatic', external:['/surge-mascot.webp'],
  plugins: [{ name: 'synthetic-wattzun-scope', setup(builder) {
    for (const [filter, fixture] of [
      [/^firebase\/auth$/, 'auth'], [/^@\/lib\/firebase-client$/, 'firebase'],
      [/^@\/lib\/trade-business-client$/, 'business'],
      [/^@\/lib\/wattzun-voice-client$/, 'voice'],
      [/^next\/link$/, 'link'], [/^next\/navigation$/, 'navigation'], [/LazyPublicEnergyAssistantWidget$/, 'public'],
      [/WattzunRecordPicker$/, 'picker'],
      [/WattzunActionReview$/, 'review'],
      [/TradeBusinessProvider$/, 'quoteBusiness'], [/TradeCustomerHubPanel$|TradeQuoteStockNotice$|TradeSolarEquipmentPicker$|TradeQuoteLivePreview$/, 'quoteLeaf'],
    ]) builder.onResolve({ filter }, () => ({ path: fixture, namespace: 'fixture' }));
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: fixtures[args.path], loader: 'tsx', resolveDir: root }));
    builder.onResolve({ filter: /^@\/lib\/wattzun-portal$/ }, () => ({ path: path.join(root, 'src/lib/wattzun-portal.ts') }));
    builder.onResolve({ filter: /^@\/lib\/wattzun-appearance$/ }, () => ({ path: path.join(root, 'src/lib/wattzun-appearance.ts') }));
    builder.onResolve({ filter: /^@\/lib\/wattzun-portal-path$/ }, () => ({ path: path.join(root, 'src/lib/wattzun-portal-path.ts') }));
    builder.onResolve({ filter: /^@\/lib\/wattzun-records$/ }, () => ({ path: path.join(root, 'src/lib/wattzun-records.ts') }));
    builder.onResolve({ filter: /^@\/lib\/wattzun-actions$/ }, () => ({ path: path.join(root, 'src/lib/wattzun-actions.ts') }));
    builder.onResolve({ filter: /^@\/lib\/wattzun-work-context$/ }, () => ({ path: path.join(root, 'src/lib/wattzun-work-context.ts') }));
    builder.onResolve({ filter: /^@\/lib\/wattzun-workflow$/ }, () => ({ path: path.join(root, 'src/lib/wattzun-workflow.ts') }));
  } }],
});
const script = bundle.outputFiles.find(file => file.path.endsWith('.js')).text;
const css = bundle.outputFiles.find(file => file.path.endsWith('.css')).text;
const modes = fs.readFileSync(path.join(root, 'src/app/tlink-colour-mode.css'), 'utf8');

test('Wattzun speed settings, clarifications and connected recovery remain usable in desktop and mobile day/night layouts', { skip: !browserPath && 'No installed browser for layout checks' }, async t => {
  const browser = await chromium.launch({ executablePath: browserPath, headless: true, args: ['--disable-gpu'] });
  try {
    for (const scenario of [{name:'desktop-day',width:1366,height:900,mode:'day'}, {name:'desktop-night',width:1366,height:900,mode:'night'}, {name:'mobile-day',width:390,height:844,mode:'day'}, {name:'mobile-night',width:390,height:844,mode:'night'}]) await t.test(scenario.name, async () => {
      const page = await browser.newPage({ viewport: { width: scenario.width, height: scenario.height } });
      const errors = []; page.on('pageerror', error => errors.push(error.message));
      await page.route('https://fixture.invalid/**', route => route.fulfill(route.request().url().endsWith('/surge-mascot.webp')
        ? {status:200,contentType:'image/webp',body:fs.readFileSync(path.join(root,'public/surge-mascot.webp'))}
        : {status:200,contentType:'text/html',body:'<!doctype html><html></html>'}));
      await page.goto('https://fixture.invalid/direct-trade/dashboard');
      await page.setContent(`<html data-tlink-colour-mode="${scenario.mode}"><head><style>html,body{margin:0;font-family:Arial,sans-serif}body{padding:16px;background:${scenario.mode==='night'?'#0c1c1b':'#e9f0ee'}}*{box-sizing:border-box}${modes}${css}</style></head><body><main class="trade-portal-shell"><div id="root"></div></main></body></html>`);
      await page.evaluate(() => localStorage.setItem('wattzun-preferences:v1:synthetic-user:trade:synthetic-business', JSON.stringify({speed:.85,voice:'obsolete',tone:'obsolete',personality:'Obsolete private preference'})));
      await page.addScriptTag({ content: script });
      const launcher = page.getByRole('button', {name:'Open Wattzun AI chat',exact:true});
      await launcher.waitFor();
      await page.getByRole('combobox',{name:'Wattzun hat',exact:true}).selectOption('hard-hat');
      await page.waitForFunction(()=>document.querySelectorAll('[data-wattzun-hat="hard-hat"]').length===3);
      await launcher.click();
      const dialog = page.getByRole('dialog', {name:'Wattzun',exact:true});
      await dialog.waitFor();
      assert.equal(await dialog.locator(':focus').count(), 1, 'Opening Wattzun moves focus into its modal');
      assert.equal(await dialog.evaluate(element=>getComputedStyle(element).backgroundColor), scenario.mode==='night'?'rgb(16, 38, 37)':'rgb(255, 255, 255)', 'The actual scoped theme colours apply');
      assert.equal(await dialog.getByRole('button', {name:'Call Wattzun',exact:true}).count(), 1);
      assert.equal(await dialog.locator('[data-wattzun-hat="hard-hat"]').count(),1);
      await dialog.getByText('Speech speed', {exact:true}).click();
      const speed = dialog.getByRole('combobox', {name:'Speaking speed',exact:true});
      assert.equal(await speed.inputValue(), '0.85', 'Legacy speed survives while the obsolete settings are removed');
      assert.equal(await dialog.getByRole('combobox').count(), 1);
      assert.equal(await dialog.getByLabel('Tone', {exact:true}).count(), 0);
      assert.equal(await dialog.getByLabel('Personality note', {exact:true}).count(), 0);
      await speed.selectOption('1.15');
      await page.waitForFunction(()=>localStorage.getItem('wattzun-preferences:v2:synthetic-user:trade:synthetic-business')==='{"speed":1.15}');
      assert.equal(await page.evaluate(()=>window.wattzunFixturePresentation.speed),1.15,'Tools and assistant share the same speed source');
      assert.equal(await page.evaluate(()=>localStorage.getItem('wattzun-preferences:v1:synthetic-user:trade:synthetic-business')), null);
      await screenshot(page, scenario.name, 'settings');
      await dialog.getByLabel('Message Wattzun', {exact:true}).fill('Help me follow up the sale');
      await dialog.getByRole('button', {name:'Send',exact:true}).click();
      const conversation = dialog.getByRole('log', {name:'Conversation with Wattzun'});
      await conversation.getByText('Which job are you following up?', {exact:true}).waitFor();
      assert.equal(await conversation.getByText('Do you want to call the customer or review the quote?', {exact:true}).count(), 1);
      assert.equal(await conversation.getByRole('link', {name:'Open Sales'}).getAttribute('href'), '/direct-trade/dashboard?workspace=sales');
      const requests = await page.evaluate(()=>window.wattzunFixtureRequests);
      assert.equal(requests.length, 2);
      assert.equal(requests[1].headers.Authorization, 'Bearer synthetic-token');
      assert.deepEqual(requests[1].body.preferences, {speed:1.15});
      assert.equal(requests[1].body.scopeId, 'synthetic-business');
      assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureUsage),[{userUid:'synthetic-user',portal:'trade',scopeId:'synthetic-business'}]);
      await screenshot(page, scenario.name, 'clarification');
      await dialog.getByRole('button', {name:'Call Wattzun',exact:true}).click();
      await dialog.getByText('Listening', {exact:true}).waitFor();
      assert.equal(await dialog.getByLabel('Message Wattzun', {exact:true}).isDisabled(), true);
      await page.evaluate(()=>window.wattzunFixtureCall.recover());
      await dialog.getByText('Still connected', {exact:true}).waitFor();
      await dialog.getByText('That reply did not come through. Please say that last part again.', {exact:true}).waitFor();
      for(const name of ['Mute microphone','Hang up']) assert.ok((await dialog.getByRole('button',{name,exact:true}).boundingBox()).height>=42);
      assert.equal(await dialog.getByRole('group',{name:'Call check-in',exact:true}).count(),0);
      assert.equal(await dialog.getByRole('button',{name:'Continue call',exact:true}).count(),0);
      await screenshot(page, scenario.name, 'call-recovery');
      await dialog.getByRole('button',{name:'Mute microphone',exact:true}).click();
      await dialog.getByRole('button',{name:'Unmute microphone',exact:true}).click();
      await dialog.getByRole('button', {name:'Hang up',exact:true}).click();
      await dialog.getByRole('button', {name:'Call Wattzun',exact:true}).waitFor();
      assert.equal((await page.evaluate(()=>window.wattzunFixtureCounters)).hungUp, 1);
      assert.equal(await dialog.getByLabel('Message Wattzun', {exact:true}).isDisabled(), false);
      await dialog.getByRole('button', {name:'Call Wattzun',exact:true}).click();
      await dialog.getByRole('button',{name:'Hang up',exact:true}).click();
      await dialog.getByText('Call ended.', {exact:true}).waitFor();
      assert.equal((await page.evaluate(()=>window.wattzunFixtureRequests)).length, 2, 'UI call fixtures never use a provider or microphone');
      await page.keyboard.press('Escape');
      await dialog.waitFor({state:'detached'});
      assert.equal(await launcher.evaluate(element=>document.activeElement===element), true, 'Closing restores launcher focus');
      assert.equal((await page.evaluate(()=>window.wattzunFixtureCounters)).disposed, 1, 'Restarting disposes the old call; minimising retains the ended call and conversation');
      await page.getByRole('button',{name:'Message from Tools'}).click();
      await dialog.waitFor();
      await page.waitForFunction(()=>document.querySelector('#wattzun-portal-message')?.value==='Help me follow up the sale');
      assert.equal(await dialog.getByLabel('Message Wattzun',{exact:true}).inputValue(),'Help me follow up the sale');
      assert.equal((await page.evaluate(()=>window.wattzunFixtureCounters)).started,2,'Message from Tools does not open the microphone');
      await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});
      await page.getByRole('button',{name:'Call from Tools'}).click();
      await dialog.getByText('Listening',{exact:true}).waitFor();
      assert.equal((await page.evaluate(()=>window.wattzunFixtureCounters)).started,3,'A deliberate Tools Call starts one call');
      await dialog.getByRole('button',{name:'Hang up',exact:true}).click();
      for(const hat of ['cap','cowboy','viking','pirate']) {
        await page.evaluate(hat=>{const key='wattzun-appearance:v1:synthetic-user:trade:synthetic-business';localStorage.setItem(key,JSON.stringify({hat}));window.dispatchEvent(new StorageEvent('storage',{key}));},hat);
        await page.waitForFunction(hat=>document.querySelectorAll('[data-wattzun-hat="'+hat+'"]').length===3,hat);
        await screenshot(page,scenario.name,`hat-${hat}`);
      }
      await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});
      assert.deepEqual(errors, []);
      await page.close();
    });
  } finally { await browser.close(); }
});

test('starting a call wires the literal greeting to the current authenticated portal without adding a question or conversation turn', { skip: !browserPath && 'No installed browser for greeting wiring checks' }, async t => {
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try {
    for(const layout of [{name:'desktop',width:1366,height:900,speed:0.85},{name:'mobile',width:390,height:844,speed:1.15}]) {
      for(const named of [true,false]) for(const [portal,pathname] of [['trade','/direct-trade/dashboard'],['council','/council'],['creditex','/creditex/compliance']]) await t.test(`${layout.name}-${portal}-${named?'named':'unnamed'}`,async()=>{
        const page=await browser.newPage({viewport:{width:layout.width,height:layout.height}});
        const errors=[];page.on('pageerror',error=>errors.push(error.message));
        await page.route('https://fixture.invalid/**',route=>route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html></html>'}));
        await page.goto('https://fixture.invalid'+pathname);
        await page.setContent(`<html><head><style>*{box-sizing:border-box}body{margin:0;font-family:Arial}${css}</style></head><body><div id="root"></div></body></html>`);
        const scopeId=portal==='trade'?'synthetic-business':'synthetic-'+portal;
        await page.evaluate(({portal,scopeId,speed,named})=>{
          window.wattzunFixtureGreetingEnabled=true;
          window.wattzunFixtureScopes=[{portal,scopeId,label:'Synthetic organisation',...(named?{personalName:'Alex'}:{})}];
          localStorage.setItem(`wattzun-preferences:v2:synthetic-user:${portal}:${scopeId}`,JSON.stringify({speed}));
        },{portal,scopeId,speed:layout.speed,named});
        await page.addScriptTag({content:script});
        await page.getByRole('button',{name:'Open Wattzun AI chat',exact:true}).click();
        const dialog=page.getByRole('dialog',{name:'Wattzun',exact:true});
        await dialog.getByRole('button',{name:'Call Wattzun',exact:true}).click();
        await dialog.getByText('Listening',{exact:true}).waitFor();
        const requests=await page.evaluate(()=>window.wattzunFixtureRequests);
        assert.equal(requests.length,2,'Only scope discovery and the greeting run when starting a call');
        const greeting=requests.find(request=>request.url==='/api/wattzun/greeting');
        assert.ok(greeting,'The actual React greeting callback submits its dedicated request');
        assert.equal(greeting.headers.Authorization,'Bearer synthetic-token');
        assert.equal(greeting.headers['Content-Type'],'application/json');
        assert.match(greeting.body.requestId,/^[A-Za-z0-9:_-]{16,72}$/);
        assert.deepEqual(greeting.body,{portal,scopeId,requestId:greeting.body.requestId,name:named?'Alex':'',preferences:{speed:layout.speed}},
          'Greeting uses the portal member first name or stays unnamed, never the organisational Firebase display name');
        assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureGreetingPcm),[0x10,0x80,0x20,0x01],
          'The fixture consumes the PCM returned through the real native frame parser');
        const conversation=dialog.getByRole('log',{name:'Conversation with Wattzun',exact:true});
        assert.equal(await conversation.locator('article').count(),0,'Greeting never appends a conversation turn');
        assert.equal(await dialog.getByText("Hi Alex, I'm here. What can I help you with?",{exact:true}).count(),0);
        assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureUsage),[],'Greeting never dispatches question usage');
        await dialog.getByRole('button',{name:'Hang up',exact:true}).click();
        await dialog.getByRole('textbox',{name:'Message Wattzun',exact:true}).fill('Help me find the next step');
        await dialog.getByRole('button',{name:'Send',exact:true}).click();
        await conversation.getByText('Which job are you following up?',{exact:true}).waitFor();
        const question=await page.evaluate(()=>window.wattzunFixtureRequests.find(request=>request.url==='/api/wattzun/portal'&&request.body));
        assert.deepEqual(question.body.history,[],'The first real question has no greeting in provider history');
        assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureUsage),[{userUid:'synthetic-user',portal,scopeId}],
          'Only the real question updates usage');
        assert.deepEqual(errors,[]);await page.close();
      });
    }
  } finally {await browser.close();}
});

async function screenshot(page, scenario, state) {
  const bounds = await page.getByRole('dialog').boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= page.viewportSize().width + 1, `${state}: the dialog fits the viewport`);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth), true, `${state}: no document overflow`);
  if (!process.env.WATTZUN_QA_OUTPUT) return;
  fs.mkdirSync(process.env.WATTZUN_QA_OUTPUT, {recursive:true});
  await page.screenshot({path:path.join(process.env.WATTZUN_QA_OUTPUT,`${scenario}-${state}.png`)});
}

test('voice-only conversations retain heard facts through a failed reply without displaying dictation or inventing delivered speech',{skip:!browserPath&&'No installed browser for voice continuity'},async()=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try {
    const page=await contextPage(browser,390),errors=[];page.on('pageerror',error=>errors.push(error.message));
    const dialog=page.getByRole('dialog',{name:'Wattzun',exact:true});
    await dialog.getByRole('button',{name:'Call Wattzun',exact:true}).click();
    assert.equal(await dialog.locator('#wattzun-portal-message').isVisible(),false);
    await page.evaluate(()=>{
      window.wattzunFixtureRequestSummary='Customer is Morgan Ellis, spelling M O R G A N E L L I S.';
      window.wattzunFixtureVoiceReply={kind:'clarification',message:'What is the street address?',questions:[],links:[]};
    });
    await page.evaluate(()=>window.wattzunFixtureCall.question());
    assert.equal(await dialog.getByText('What is the street address?',{exact:true}).isVisible(),false);
    await page.evaluate(()=>{window.wattzunFixtureFailures={'/api/wattzun/voice':{status:503,message:'The reply was incomplete.',requestSummary:'Address supplied is 12 Example Street, Frankston VIC 3199; still unverified.'}};});
    await page.evaluate(()=>window.wattzunFixtureCall.question());
    assert.equal(await page.evaluate(()=>window.wattzunFixtureDeliveredReplies.length),1);
    assert.equal(await dialog.getByRole('log',{name:'Conversation with Wattzun'}).locator('article').count(),1,'Failure memory is internal; no artificial assistant reply is rendered');
    await page.evaluate(()=>{
      window.wattzunFixtureFailures={};window.wattzunFixturePlaybackIncomplete=true;
      window.wattzunFixtureRequestSummary='Scope supplied is to replace the hot-water unit.';
      window.wattzunFixtureVoiceReply={kind:'clarification',message:'Undelivered private speech must not enter the conversation as heard.',questions:[],links:[]};
    });
    await page.evaluate(()=>window.wattzunFixtureCall.question());
    await dialog.getByText('No spoken reply was completed. Your call is still connected and listening.',{exact:true}).waitFor();
    await page.evaluate(()=>{
      window.wattzunFixturePlaybackIncomplete=false;window.wattzunFixtureRequestSummary='Labour supplied is 150 dollars excluding GST.';
      window.wattzunFixtureVoiceReply={kind:'clarification',message:'Does GST apply?',questions:[],links:[]};
    });
    await page.evaluate(()=>window.wattzunFixtureCall.question());
    const request=await page.evaluate(()=>window.wattzunFixtureRequests.filter(value=>value.url==='/api/wattzun/voice').at(-1));
    const history=JSON.stringify(request.body.history);
    assert.match(history,/Morgan Ellis/);assert.match(history,/12 Example Street/);assert.match(history,/replace the hot-water unit/);
    assert.match(history,/unconfirmed facts, not a transcript or saved record/);
    assert.match(history,/What is the street address/);assert.doesNotMatch(history,/Undelivered private speech/);
    assert.equal(await page.evaluate(()=>window.wattzunFixtureDeliveredReplies.length),2);
    assert.equal(await dialog.getByText('Does GST apply?',{exact:true}).isVisible(),false);
    assert.equal(await dialog.getByRole('log',{name:'Conversation with Wattzun'}).getAttribute('aria-live'),'off');
    assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureCounters),{started:1,hungUp:0,disposed:0});
    assert.equal(await page.evaluate(()=>window.wattzunFixtureRequests.some(value=>value.url==='/api/wattzun/workflows')),false);
    await dialog.getByRole('button',{name:'Hang up',exact:true}).click();
    await dialog.getByText('Does GST apply?',{exact:true}).waitFor();
    assert.equal(await dialog.getByText('Undelivered private speech must not enter the conversation as heard.',{exact:true}).isVisible(),false);
    assert.equal(await dialog.locator('#wattzun-portal-message').isVisible(),true);
    assert.deepEqual(errors,[]);await page.close();
  } finally {await browser.close();}
});

test('late spoken name address and corrections persist once in current call history without displaying dictation',{skip:!browserPath&&'No installed browser for native input memory'},async()=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try {
    const page=await contextPage(browser,390),dialog=page.getByRole('dialog',{name:'Wattzun',exact:true});
    await dialog.getByRole('button',{name:'Call Wattzun',exact:true}).click();
    const answers=['Morgan Example, spelled M O R G A N E X A M P L E.','152 Elizabeth Street, Melbourne, Victoria 3000.',
      'Correction: the unit number is 2. Keep the same street and customer.'];
    for(const transcript of answers) {
      await page.evaluate(transcript=>{
        window.wattzunFixtureLateTranscript=transcript;window.wattzunFixtureRequestSummary='User supplied details.';
        window.wattzunFixturePlaybackIncomplete=transcript.startsWith('Morgan');
        window.wattzunFixtureVoiceReply={kind:'clarification',message:'What work is needed?',questions:[],links:[]};
      },transcript);
      await page.evaluate(()=>window.wattzunFixtureCall.question());
    }
    await page.evaluate(()=>{window.wattzunFixtureLateTranscript='What name and address did I give you?';});
    await page.evaluate(()=>window.wattzunFixtureCall.question());
    const history=await page.evaluate(()=>window.wattzunFixtureRequests.filter(value=>value.url==='/api/wattzun/voice').at(-1).body.history);
    assert.deepEqual(history.filter(value=>value.role==='user').map(value=>value.content),answers);
    assert.ok(!history.some(value=>value.content.includes('User supplied details.')));
    await page.evaluate(()=>{window.wattzunFixtureFailures={'/api/wattzun/voice':{status:503,message:'Incomplete proposal.',transcript:'The labour price is 150 dollars excluding GST.'}};});
    await page.evaluate(()=>window.wattzunFixtureCall.question());
    await page.evaluate(()=>{window.wattzunFixtureFailures={};});
    await page.evaluate(()=>window.wattzunFixtureCall.question());
    const resumed=await page.evaluate(()=>window.wattzunFixtureRequests.filter(value=>value.url==='/api/wattzun/voice').at(-1).body.history);
    assert.ok(resumed.some(value=>value.role==='user'&&value.content==='The labour price is 150 dollars excluding GST.'));
    assert.equal(await dialog.locator('#wattzun-portal-message').isVisible(),false);
    await dialog.getByRole('button',{name:'Hang up',exact:true}).click();
    for(const answer of answers)assert.equal(await dialog.getByText(answer,{exact:true}).count(),0);
    assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureCounters),{started:1,hungUp:1,disposed:0});
    await page.close();
  } finally {await browser.close();}
});

test('delivered native history contains the exact single question spoken while its workflow retains all requirements',{skip:!browserPath&&'No installed browser for native narration history'},async()=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try {
    const page=await contextPage(browser,390),dialog=page.getByRole('dialog',{name:'Wattzun',exact:true});
    const questions=['Which job is this for?','Which invoice should the reminder use?','When should payment be requested?'];
    await dialog.getByRole('button',{name:'Call Wattzun',exact:true}).click();
    await page.evaluate(({operation,questions})=>{
      window.wattzunFixtureRequestSummary='Send an invoice reminder for last week in Frankston.';
      window.wattzunFixtureVoiceReply={kind:'clarification',message:'I need these details.',questions,links:[],action:operation,workflow:{state:'needs_details',questions}};
    },{operation:workflowOperation,questions});
    await page.evaluate(()=>window.wattzunFixtureCall.question());
    assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureDeliveredReplies[0].workflow.questions),questions);
    await page.evaluate(()=>{window.wattzunFixtureVoiceReply={kind:'answer',message:'Continue with this job.',questions:[],links:[]};});
    await page.evaluate(()=>window.wattzunFixtureCall.question());
    const history=await page.evaluate(()=>window.wattzunFixtureRequests.filter(value=>value.url==='/api/wattzun/voice').at(-1).body.history);
    assert.ok(history.some(value=>value.content==='I need these details.\n'+questions[0]));
    for(const later of questions.slice(1))assert.ok(!history.some(value=>value.content.includes(later)));
    await dialog.getByRole('button',{name:'Hang up',exact:true}).click();await page.close();
  } finally {await browser.close();}
});

test('failure-summary continuity rejects mismatched request IDs malformed text and context changes',{skip:!browserPath&&'No installed browser for failure memory gates'},async t=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try {
    for(const variant of ['wrong-id','unsafe-summary','context-change'])await t.test(variant,async()=>{
      const page=await contextPage(browser,390),dialog=page.getByRole('dialog',{name:'Wattzun',exact:true});
      await dialog.getByRole('button',{name:'Call Wattzun',exact:true}).click();
      await page.evaluate(variant=>{
        window.wattzunFixtureFailures={'/api/wattzun/voice':{status:503,message:'Incomplete reply.',requestSummary:variant==='unsafe-summary'?'DO_NOT_KEEP\u0000':'DO_NOT_KEEP',...(variant==='wrong-id'?{requestId:'different-request-0001'}:{})}};
        if(variant==='context-change')window.wattzunFixtureDelayedEndpoint='/api/wattzun/voice';
      },variant);
      if(variant==='context-change'){
        await page.evaluate(()=>{window.wattzunFixturePendingQuestion=window.wattzunFixtureCall.question();});
        await page.waitForFunction(()=>!!window.wattzunFixtureResolveDelayed);
        await selectFixtureWork(page,'job-b');
        await page.evaluate(()=>window.wattzunFixtureResolveDelayed());await page.evaluate(()=>window.wattzunFixturePendingQuestion);
      }else await page.evaluate(()=>window.wattzunFixtureCall.question());
      await page.evaluate(()=>{window.wattzunFixtureFailures={};});
      await page.evaluate(()=>window.wattzunFixtureCall.question());
      const latest=await page.evaluate(()=>window.wattzunFixtureRequests.filter(value=>value.url==='/api/wattzun/voice').at(-1));
      assert.doesNotMatch(JSON.stringify(latest.body.history),/DO_NOT_KEEP/);
      await dialog.getByRole('button',{name:'Hang up',exact:true}).click();await page.close();
    });
  } finally {await browser.close();}
});

test('actual greeting and voice callbacks distinguish terminal auth failures from recoverable provider failures', {skip:!browserPath&&'No installed browser for call error wiring'},async t=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try {
    for(const layout of [{name:'desktop',width:1366,height:900},{name:'mobile',width:390,height:844}]) {
      for(const failure of [
        {stage:'greeting',status:401,reason:'authentication'}, {stage:'greeting',status:403,reason:'access'},
        {stage:'voice',status:401,reason:'authentication'}, {stage:'voice',status:403,reason:'access'},
        {stage:'greeting',status:503}, {stage:'voice',status:503}, {stage:'voice',status:429}, {stage:'voice',network:true},
      ]) await t.test(`${layout.name}-${failure.stage}-${failure.status||'network'}`,async()=>{
        const page=await browser.newPage({viewport:{width:layout.width,height:layout.height}});
        const errors=[];page.on('pageerror',error=>errors.push(error.message));
        await page.route('https://fixture.invalid/**',route=>route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html></html>'}));
        await page.goto('https://fixture.invalid/direct-trade/dashboard');
        await page.setContent(`<html><head><style>*{box-sizing:border-box}body{margin:0;font-family:Arial}${css}</style></head><body><div id="root"></div></body></html>`);
        const endpoint='/api/wattzun/'+failure.stage;
        const message=`Specific ${failure.stage} ${failure.status||'network'} failure`;
        await page.evaluate(({endpoint,failure,message})=>{
          window.wattzunFixtureGreetingEnabled=failure.stage==='greeting';
          window.wattzunFixtureFailures={[endpoint]:{...failure,message}};
        },{endpoint,failure,message});
        await page.addScriptTag({content:script});
        await page.getByRole('button',{name:'Open Wattzun AI chat',exact:true}).click();
        const dialog=page.getByRole('dialog',{name:'Wattzun',exact:true});
        await dialog.getByRole('textbox',{name:'Message Wattzun',exact:true}).fill('Help me follow up the sale');
        await dialog.getByRole('button',{name:'Send',exact:true}).click();
        await dialog.getByRole('link',{name:'Open Sales'}).waitFor();
        await dialog.getByRole('button',{name:'Call Wattzun',exact:true}).click();
        if(failure.stage==='voice') {
          await dialog.getByText('Listening',{exact:true}).waitFor();
          await page.evaluate(()=>window.wattzunFixtureCall.question());
        }
        await dialog.getByText(message,{exact:true}).waitFor();
        const callError=await page.evaluate(()=>window.wattzunFixtureErrors.at(-1));
        assert.equal(callError.message,message,'The actual callback preserves the request error');
        assert.equal(callError.name,failure.reason?'WattzunVoiceCallError':'Error');
        assert.equal(callError.reason,failure.reason);
        assert.equal(await dialog.getByRole('log',{name:'Conversation with Wattzun'}).locator('article').count(),2,'A failed voice request does not append a fake reply or lose the conversation');
        const attempts=await page.evaluate(()=>window.wattzunFixtureRequests.filter(request=>['/api/wattzun/greeting','/api/wattzun/voice'].includes(request.url)).length);
        if(failure.reason) {
          assert.equal(await dialog.getByRole('button',{name:'Hang up',exact:true}).count(),0);
          assert.equal(await dialog.getByRole('textbox',{name:'Message Wattzun',exact:true}).isDisabled(),false);
          await dialog.getByRole('button',{name:'Call Wattzun',exact:true}).waitFor();
          assert.equal(await dialog.getByRole('alert').textContent(),message);
        } else {
          await dialog.getByText('Still connected',{exact:true}).waitFor();
          assert.equal(await dialog.getByRole('button',{name:'Call Wattzun',exact:true}).count(),0);
          assert.equal(await dialog.locator('#wattzun-portal-message').isDisabled(),true);
          assert.equal(await dialog.getByRole('button',{name:'Mute microphone',exact:true}).isEnabled(),true);
          await dialog.getByRole('link',{name:'Open Sales'}).click();
          const dock=page.getByRole('region',{name:'Wattzun call',exact:true});
          await dock.getByText('Still connected',{exact:true}).waitFor();
          await dock.getByText(message,{exact:true}).waitFor();
          assert.equal(new URL(page.url()).search,'?workspace=sales','Workflow navigation remains available during recovery');
          await dock.getByRole('button',{name:'Mute microphone',exact:true}).click();
          await dock.getByRole('button',{name:'Unmute microphone',exact:true}).click();
          assert.equal(await page.evaluate(()=>window.wattzunFixtureRequests.filter(request=>['/api/wattzun/greeting','/api/wattzun/voice'].includes(request.url)).length),attempts,'Navigation and mute never retry a failed request');
          await dock.getByRole('button',{name:'Open Wattzun',exact:true}).click();
          await page.evaluate(endpoint=>{delete window.wattzunFixtureFailures[endpoint];window.wattzunFixtureCall.resume();},endpoint);
          await dialog.getByText('Listening',{exact:true}).waitFor();
          await page.evaluate(()=>window.wattzunFixtureCall.question());
          await dialog.getByRole('log',{name:'Conversation with Wattzun'}).getByText('Open Schedule to review your visits.',{exact:true}).waitFor({state:'attached'});
          assert.equal(await page.evaluate(()=>window.wattzunFixtureCounters.started),1,'A deliberate new question reuses the connected call');
          await dialog.getByRole('button',{name:'Hang up',exact:true}).click();
        }
        assert.equal(await dialog.getByRole('group',{name:'Call check-in',exact:true}).count(),0);
        assert.equal(await dialog.getByRole('button',{name:'Continue call',exact:true}).count(),0);
        assert.deepEqual(errors,[]);await page.close();
      });
    }
  } finally {await browser.close();}
});

test('authentication, scope selection and pagehide still dispose a recovering call', {skip:!browserPath&&'No installed browser for call boundary wiring'},async t=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try {
    for(const boundary of ['authentication','scope','pagehide']) await t.test(boundary,async()=>{
      const page=await browser.newPage({viewport:{width:390,height:844}});
      const errors=[];page.on('pageerror',error=>errors.push(error.message));
      await page.route('https://fixture.invalid/**',route=>route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html></html>'}));
      await page.goto('https://fixture.invalid/direct-trade/dashboard');
      await page.setContent(`<html><head><style>*{box-sizing:border-box}body{margin:0;font-family:Arial}${css}</style></head><body><div id="root"></div></body></html>`);
      await page.addScriptTag({content:script});
      await page.getByRole('button',{name:'Open Wattzun AI chat',exact:true}).click();
      const dialog=page.getByRole('dialog',{name:'Wattzun',exact:true});
      await dialog.getByRole('button',{name:'Call Wattzun',exact:true}).click();
      await dialog.getByText('Listening',{exact:true}).waitFor();
      await page.evaluate(()=>window.wattzunFixtureCall.recover());
      await dialog.getByText('Still connected',{exact:true}).waitFor();
      await page.evaluate(boundary=>{
        if(boundary==='authentication')window.wattzunFixtureAuth(null);
        else if(boundary==='scope')window.dispatchEvent(new CustomEvent('tlink:business-selection-changed',{detail:{uid:'synthetic-user',ownerUid:'unauthorised-business'}}));
        else window.dispatchEvent(new Event('pagehide'));
      },boundary);
      await page.waitForFunction(()=>window.wattzunFixtureCounters.disposed===1);
      if(boundary!=='pagehide') {
        assert.equal(await page.getByRole('region',{name:'Wattzun call',exact:true}).count(),0);
        assert.equal(await page.getByRole('button',{name:'Hang up',exact:true}).count(),0);
      }
      assert.deepEqual(errors,[]);await page.close();
    });
  } finally {await browser.close();}
});

test('a call and its conversation survive guarded workspace links, client route changes and minimising until an explicit boundary', { skip: !browserPath && 'No installed browser for call navigation checks' }, async t => {
  const browser = await chromium.launch({ executablePath: browserPath, headless: true, args: ['--disable-gpu'] });
  try {
    for (const [portal, pathname] of [['trade','/direct-trade/dashboard'],['trade','/direct-trade/team'],['council','/council'],['creditex','/creditex/compliance']]) await t.test(portal+(pathname.endsWith('/team')?'-staff':''), async () => {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      const errors=[]; page.on('pageerror',error=>errors.push(error.message));
      await page.route('https://fixture.invalid/**', route=>route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html></html>'}));
      await page.goto('https://fixture.invalid'+pathname);
      await page.setContent(`<html><head><style>*{box-sizing:border-box}body{margin:0;font-family:Arial}${css}</style></head><body><div id="root"></div></body></html>`);
      await page.evaluate(({pathname,portal})=>{
        window.wattzunFixtureLinks=[{label:'Open workspace',href:pathname+'?workspace=finance'},{label:'Open file preview',href:'/api/synthetic-file.pdf'}];
        if(portal==='trade')window.wattzunFixtureLinks.push({label:'Open Connect',href:'/direct-trade/messages'});
        window.wattzunFixtureRejectedNavigation=0;
        window.addEventListener('popstate',()=>{
          if(window.wattzunFixtureGuardReject){history.replaceState(history.state,'',pathname);window.wattzunFixtureRejectedNavigation++;}
        });
      },{pathname,portal});
      await page.addScriptTag({content:script});
      const launcher=page.getByRole('button',{name:'Open Wattzun AI chat',exact:true});
      await launcher.click();
      const dialog=page.getByRole('dialog',{name:'Wattzun',exact:true});
      await dialog.getByRole('textbox',{name:'Message Wattzun',exact:true}).fill('Open my quote');
      await dialog.getByRole('button',{name:'Send',exact:true}).click();
      await dialog.getByRole('link',{name:'Open workspace',exact:false}).waitFor();
      await dialog.getByRole('button',{name:'Call Wattzun',exact:true}).click();
      await dialog.getByText('Listening',{exact:true}).waitFor();
      await page.evaluate(()=>{window.wattzunFixtureGuardReject=true;});
      await dialog.getByRole('link',{name:'Open workspace',exact:false}).click();
      await dialog.waitFor({state:'detached'});
      assert.equal(await page.evaluate(()=>window.wattzunFixtureRejectedNavigation),1,'Workspace navigation runs the existing popstate guard');
      assert.equal(new URL(page.url()).search,'','A rejected change keeps the previous workspace');
      const dock=page.getByRole('region',{name:'Wattzun call',exact:true});
      await dock.getByText('Listening',{exact:true}).waitFor();
      assert.ok((await dock.getByRole('button',{name:'Hang up',exact:true}).boundingBox()).height>=44);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'Docked call fits the mobile viewport');
      await dock.getByRole('button',{name:'Open Wattzun',exact:true}).click();
      await dialog.getByRole('log',{name:'Conversation with Wattzun',exact:true}).getByText('Open my quote',{exact:true}).waitFor({state:'attached'});
      await page.evaluate(()=>{window.wattzunFixtureGuardReject=false;});
      await dialog.getByRole('link',{name:'Open workspace',exact:false}).click();
      await dock.waitFor();
      assert.equal(new URL(page.url()).search,'?workspace=finance');
      await dock.getByRole('button',{name:'Open Wattzun',exact:true}).click();
      if(portal==='trade') {
        await dialog.getByRole('link',{name:'Open Connect',exact:false}).click();
        await dock.waitFor();
        assert.equal(new URL(page.url()).pathname,'/direct-trade/messages','Next client navigation changes the route');
        await dock.getByRole('button',{name:'Open Wattzun',exact:true}).click();
      }
      const file=dialog.getByRole('link',{name:'Open file preview',exact:false});
      assert.equal(await file.getAttribute('target'),'_blank');
      assert.equal(await file.getAttribute('rel'),'noopener noreferrer');
      const previewPromise=page.waitForEvent('popup');
      await file.click();
      const preview=await previewPromise; await preview.close();
      await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});
      await dialog.getByRole('button',{name:'Minimise Wattzun',exact:true}).click();
      await dock.waitFor();
      assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureCounters),{started:1,hungUp:0,disposed:0},'Navigation, background file previews and dismissal keep the same call instance');
      assert.equal(await page.evaluate(()=>window.wattzunFixtureRequests.filter(request=>request.url.startsWith('/api/wattzun/portal?')).length),1,'Client navigation retains the authorised portal assistant');
      await page.evaluate(()=>window.wattzunFixtureCall.recover());
      await dock.getByText('Still connected',{exact:true}).waitFor();
      await dock.getByText('That reply did not come through. Please say that last part again.',{exact:true}).waitFor();
      assert.equal(await dock.getByRole('button',{name:'Continue call',exact:true}).count(),0);
      await dock.getByRole('button',{name:'Mute microphone',exact:true}).click();
      await dock.getByRole('button',{name:'Unmute microphone',exact:true}).click();
      await dock.getByRole('button',{name:'Hang up',exact:true}).click();
      await dock.waitFor({state:'detached'});
      assert.equal(await page.evaluate(()=>window.wattzunFixtureCounters.hungUp),1,'Only explicit Hang up stops this call');
      await launcher.click();
      await dialog.getByRole('log',{name:'Conversation with Wattzun',exact:true}).getByText('Open my quote',{exact:true}).waitFor({state:'attached'});
      await dialog.getByRole('button',{name:'Call Wattzun',exact:true}).click();
      await dialog.getByText('Listening',{exact:true}).waitFor();
      await page.evaluate(()=>{history.pushState(history.state,'','/');window.dispatchEvent(new Event('fixture:navigate'));});
      await dialog.waitFor({state:'detached'});
      assert.equal(await page.evaluate(()=>window.wattzunFixtureCounters.disposed),2,'Restart disposes its predecessor and leaving authorised routes disposes the active call');
      assert.equal(await page.getByRole('button',{name:'Call Wattzun',exact:true}).count(),0,'Public AEA has no call control');
      assert.deepEqual(errors,[]); await page.close();
    });
  } finally { await browser.close(); }
});

test('a voice action opens its review, preserves the call through receipt confirmation and opens the saved quote on the staff route', { skip: !browserPath && 'No installed browser for action integration checks' }, async () => {
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try {
    const page=await browser.newPage({viewport:{width:1366,height:900}});
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.route('https://fixture.invalid/**',route=>route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html></html>'}));
    await page.goto('https://fixture.invalid/direct-trade/team');
    await page.setContent(`<html><head><style>*{box-sizing:border-box}body{margin:0;font-family:Arial}${css}</style></head><body><div id="root"></div></body></html>`);
    await page.addScriptTag({content:script});
    const launcher=page.getByRole('button',{name:'Open Wattzun AI chat',exact:true});
    await launcher.click();
    const dialog=page.getByRole('dialog',{name:'Wattzun',exact:true});
    await dialog.getByRole('button',{name:'Call Wattzun',exact:true}).click();
    await dialog.getByText('Listening',{exact:true}).waitFor();
    await dialog.getByRole('button',{name:'Minimise Wattzun',exact:true}).click();
    const deliverProposal=()=>page.evaluate(async()=>{window.wattzunFixtureVoiceReply={kind:'clarification',message:'Review the exact customer spelling, Google address and quote details.',questions:[],links:[],action:{kind:'prepare_quote',firstName:'Sam',lastName:'Example',email:'',phone:'',addressQuery:'',serviceCategory:'',description:'Install heat pump',lines:[]}};await window.wattzunFixtureCall.question();});
    await deliverProposal();
    const review=dialog.getByRole('region',{name:'Synthetic reviewed action',exact:true});
    await review.waitFor();
    assert.equal(await dialog.getByRole('button',{name:'Hang up',exact:true}).count(),1,'A voice proposal reveals review without ending the call');
    await review.getByRole('button',{name:'Cancel synthetic quote',exact:true}).click();
    await review.waitFor({state:'detached'});
    assert.equal(await dialog.getByText('Your quote draft has been saved in TLink. Open it to review the details.',{exact:true}).count(),0,'Cancelling never claims a record was saved');
    await deliverProposal();
    await review.getByRole('button',{name:'Confirm synthetic quote',exact:true}).click();
    await review.waitFor({state:'detached'});
    const receipt=dialog.getByRole('link',{name:'Open saved quote draft',exact:false});
    await receipt.waitFor();
    assert.equal(await receipt.getAttribute('href'),'/direct-trade/team?workspace=work&jobId=saved-job-23&jobTab=quote','Owner-form receipts are normalised to the active staff route');
    assert.equal(await dialog.getByText('Your quote draft has been saved in TLink. Open it to review the details.',{exact:true}).count(),1,'Success appears only after the review supplies its persisted receipt');
    await receipt.click();
    const dock=page.getByRole('region',{name:'Wattzun call',exact:true});
    await dock.waitFor();
    assert.equal(new URL(page.url()).pathname,'/direct-trade/team');
    assert.equal(new URL(page.url()).searchParams.get('jobId'),'saved-job-23');
    assert.equal(new URL(page.url()).searchParams.get('jobTab'),'quote');
    assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureCounters),{started:1,hungUp:0,disposed:0},'Review, confirmation and opening the saved quote retain the original call');
    await dock.getByRole('button',{name:'Hang up',exact:true}).click();
    await launcher.click();await dialog.getByRole('textbox',{name:'Message Wattzun',exact:true}).fill('What is my next step?');
    await dialog.getByRole('button',{name:'Send',exact:true}).click();
    await dialog.getByText('I can help you follow up the sale. Tell me a little more so I can point you to the right next step.',{exact:true}).waitFor();
    const followup=await page.evaluate(()=>window.wattzunFixtureRequests.filter(request=>request.body?.message==='What is my next step?').at(-1));
    assert.match(JSON.stringify(followup.body.history),/quote draft has been saved/);
    assert.doesNotMatch(JSON.stringify(followup.body.history),/saved-(?:quote|job|version)-23/,'Saved record identities stay in UI links instead of provider history');
    assert.deepEqual(errors,[]);await page.close();
  } finally {await browser.close();}
});

async function contextPage(browser,width=1366,portal='trade',configuration={}) {
  const page=await browser.newPage({viewport:{width,height:900}});
  await page.route('https://fixture.invalid/**',route=>route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html></html>'}));
  await page.goto('https://fixture.invalid'+(portal==='council'?'/council':portal==='creditex'?'/creditex/compliance':'/direct-trade/team'));
  await page.setContent(`<html><head><style>*{box-sizing:border-box}body{margin:0;font-family:Arial}${css}</style></head><body><div id="root"></div></body></html>`);
  await page.evaluate(configuration=>Object.assign(window,configuration),configuration);
  await page.addScriptTag({content:script});
  await page.getByRole('button',{name:'Open Wattzun AI chat',exact:true}).click();
  return page;
}
async function selectFixtureWork(page,recordId,initialMessage) {
  await page.evaluate(({recordId,initialMessage})=>void window.wattzunFixtureOpen({userUid:'synthetic-user',portal:'trade',scopeId:'synthetic-business',mode:'message',
    workReference:{kind:'trade_job',recordId},...(initialMessage===undefined?{}:{initialMessage})}),{recordId,initialMessage});
  await page.getByRole('region',{name:'Selected work',exact:true}).waitFor();
}

const guidedReference={kind:'trade_form',formKind:'work_pack',recordId:'pack-guide-one',jobId:'job-john'};
function guidedReply(index,state='question',options={}) {
  const reference={...guidedReference,recordId:`pack-guide-${index}`};
  const receipt=options.saved||state==='complete'?{kind:state==='complete'?'complete_form':'fill_form',id:reference.recordId,label:state==='complete'?'Form completed':'Answer saved',href:'/direct-trade/team?workspace=work&jobId=job-john&jobTab=files',status:state==='complete'?'submitted':'saved',message:state==='complete'?'Your form is complete.':'Your answer is saved.'}:undefined;
  const next=state==='question'?{kind:'question',fieldKey:index===1?'installed_model':'serial_number',label:index===1?'What is the installed model?':'What is the serial number?',type:'text',options:[]}
    :state==='capture'?{kind:'capture',fieldKey:'evidence_photo',label:'Take a photo of the installation.',type:'photo',options:[],capture:{minimumCount:1,maximumCount:4,savedCount:0,allowedContentTypes:['image/jpeg'],gpsRequired:false,captureTimeRequired:false,metadataRequired:false,originalRequired:false}}:null;
  return {kind:next?'clarification':'answer',message:state==='complete'?'Your form is complete.':state==='ready_to_complete'?'All required items are ready. Shall I complete this form?':'Let’s complete this form.',questions:next?[next.label]:[],links:[],
    formGuide:{sessionId:'00000000-0000-4000-8000-000000000000',requestedReference:guidedReference,reference,recordId:reference.recordId,revision:index,sourceSha256:String(index).repeat(64),state,next,
      counts:{visible:3,answered:state==='complete'||state==='ready_to_complete'?3:index-1,unanswered:state==='complete'||state==='ready_to_complete'?0:4-index,evidenceMissing:state==='capture'?1:0,manualMissing:0,skipped:0},skippedFieldKeys:[],
      completion:{ready:state==='ready_to_complete',missing:[],status:state==='complete'?'completed':'draft'},...(state==='complete'?{receipt}:{})},
    formGuideRecovery:{state:options.uncertain?'uncertain':receipt?'saved':'not_saved'},...(receipt?{workflow:{state:'complete',receipt}}:{})};
}

test('guided call saves successive spoken answers and completes the actual selected form without per-answer review clicks',{skip:!browserPath&&'No installed browser for hands-free form checks'},async t=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try { for(const width of [1366,390]) await t.test(String(width),async()=>{
    const first={...guidedReference,recordId:'pack-guide-1'};
    const page=await contextPage(browser,width,'trade',{wattzunFixtureGreetingEnabled:true,wattzunFixtureGuideReplies:[guidedReply(1),guidedReply(2,'question',{saved:true}),guidedReply(3,'ready_to_complete',{saved:true}),guidedReply(4,'complete')]});
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.evaluate(reference=>void window.wattzunFixtureOpen({userUid:'synthetic-user',portal:'trade',scopeId:'synthetic-business',mode:'call',guidedForm:true,workReference:reference}),first);
    const guide=page.getByRole('region',{name:'Guided form completion'});
    await guide.getByText('What is the installed model?',{exact:true}).waitFor();
    await page.getByText('Listening',{exact:true}).waitFor();
    await page.evaluate(()=>window.wattzunFixtureCall.question());
    await guide.getByText('What is the serial number?',{exact:true}).waitFor();
    assert.equal(await page.getByRole('region',{name:'Review Wattzun workflow',exact:true}).count(),0);
    await page.evaluate(()=>window.wattzunFixtureCall.question());
    await guide.getByText('All required items are ready. Tell Wattzun to complete the form.',{exact:true}).waitFor();
    assert.equal(await guide.getByText('Form completed',{exact:true}).count(),0,'The final answer never silently submits the form');
    await page.evaluate(()=>window.wattzunFixtureCall.question());
    assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureErrors),[],'Completion response accepted');
    await guide.getByText('Form completed',{exact:true}).waitFor();
    assert.equal(await page.getByRole('log',{name:'Conversation with Wattzun'}).locator('article:visible').count(),0,'The active guided call shows current progress without repeated chat or source cards');
    const requests=await page.evaluate(()=>window.wattzunFixtureRequests.filter(item=>item.body?.formGuide));
    assert.equal(requests.length,4);
    assert.deepEqual(requests.map(item=>item.body.workReference.recordId),['pack-guide-1','pack-guide-1','pack-guide-2','pack-guide-3']);
    assert.ok(requests.every(item=>!item.body.workflowReviewId&&!item.body.workflowProposal));
    assert.ok(requests.slice(1).every(item=>!item.body.formGuide.pendingRequestId),'Acknowledged answers clear pending recovery');
    assert.equal(new Set(requests.map(item=>item.body.formGuide.sessionId)).size,1);
    assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureCounters),{started:1,hungUp:0,disposed:0});
    assert.equal(await page.evaluate(()=>window.wattzunFixtureRequests.filter(item=>item.url==='/api/wattzun/workflows').length),0,'No second client-side write or review call');
    assert.deepEqual((await page.evaluate(()=>window.wattzunFixtureFormNotifications)).map(item=>item.formId),['pack-guide-1','pack-guide-1','pack-guide-2','pack-guide-1','pack-guide-3']);
    await page.getByRole('button',{name:'Hang up',exact:true}).click();
    assert.ok(await page.getByRole('log',{name:'Conversation with Wattzun'}).locator('article:visible').count()>0,'Saved conversation and sources remain available after hanging up');
    assert.deepEqual(errors,[]);await page.close();
  }); } finally {await browser.close();}
});

test('guided saves refresh a remounted editor at its current revision and keep the original in-flight cue',{skip:!browserPath&&'No installed browser for guided remount'},async()=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try {
    const page=await contextPage(browser,390,'trade',{wattzunFixtureGreetingEnabled:true,wattzunFixtureGuideReplies:[guidedReply(1),guidedReply(2,'question',{saved:true}),guidedReply(3,'capture',{saved:true})]});
    await page.evaluate(reference=>void window.wattzunFixtureOpen({userUid:'synthetic-user',portal:'trade',scopeId:'synthetic-business',mode:'call',guidedForm:true,workReference:reference}),{...guidedReference,recordId:'pack-guide-1'});
    await page.getByText('Listening',{exact:true}).waitFor();
    await page.evaluate(()=>window.wattzunFixtureCall.question());
    await page.getByRole('region',{name:'Guided form completion'}).getByText('What is the serial number?',{exact:true}).waitFor();
    await page.evaluate(()=>{
      history.pushState(history.state,'','/direct-trade/messages');window.dispatchEvent(new Event('fixture:navigate'));
    });
    await page.getByText('Listening',{exact:true}).waitFor();
    await page.evaluate(()=>{
      history.pushState(history.state,'','/direct-trade/team?workspace=work&jobId=job-john&jobTab=files');window.dispatchEvent(new Event('fixture:navigate'));
      // A newly mounted native editor only knows its loaded current revision.
      window.wattzunFixtureRemountedEditorCues=[];window.wattzunFixtureOriginalEditorCues=[];
      window.addEventListener('wattzun:form-saved',event=>{
        const detail=event.detail;
        if(detail.scopeId!=='synthetic-business'||detail.jobId!=='job-john'||detail.formKind!=='work_pack')return;
        if(detail.formId==='pack-guide-2')window.wattzunFixtureRemountedEditorCues.push(detail);
        if(detail.formId==='pack-guide-1')window.wattzunFixtureOriginalEditorCues.push(detail);
      });
    });
    await page.evaluate(()=>window.wattzunFixtureCall.question());
    const cues=await page.evaluate(()=>({current:window.wattzunFixtureRemountedEditorCues,original:window.wattzunFixtureOriginalEditorCues}));
    assert.deepEqual(cues.current,[{portal:'trade',scopeId:'synthetic-business',formKind:'work_pack',formId:'pack-guide-2',jobId:'job-john'}]);
    assert.deepEqual(cues.original,[{...cues.current[0],formId:'pack-guide-1'}]);
    assert.equal(await page.evaluate(()=>window.wattzunFixtureRequests.filter(item=>item.url==='/api/wattzun/voice').at(-1).body.workReference.recordId),'pack-guide-2');
    assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureCounters),{started:1,hungUp:0,disposed:0});
    assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureErrors),[]);
  } finally {await browser.close();}
});

test('a lost guided answer retains the exact pending request for read-only recovery and keeps the same call',{skip:!browserPath&&'No installed browser for guided recovery'},async()=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try {
    const page=await contextPage(browser,390,'trade',{wattzunFixtureGreetingEnabled:true,wattzunFixtureGuideReplies:[guidedReply(1)]});
    await page.evaluate(reference=>void window.wattzunFixtureOpen({userUid:'synthetic-user',portal:'trade',scopeId:'synthetic-business',mode:'call',guidedForm:true,workReference:reference}),{...guidedReference,recordId:'pack-guide-1'});
    await page.getByText('Listening',{exact:true}).waitFor();
    await page.evaluate(()=>{window.wattzunFixtureFailures={'/api/wattzun/voice':{network:true,message:'Synthetic response lost'}};});
    await page.evaluate(()=>window.wattzunFixtureCall.question());
    const lost=await page.evaluate(()=>window.wattzunFixtureRequests.at(-1).body.requestId);
    await page.evaluate(reply=>{window.wattzunFixtureFailures={};window.wattzunFixtureGuideReplies=[reply];window.wattzunFixtureCall.resume();},guidedReply(2,'question',{saved:true}));
    await page.evaluate(()=>window.wattzunFixtureCall.question());
    const recovery=await page.evaluate(()=>window.wattzunFixtureRequests.at(-1).body);
    assert.equal(recovery.formGuide.pendingRequestId,lost);
    await page.getByRole('region',{name:'Guided form completion'}).getByText('What is the serial number?',{exact:true}).waitFor();
    await page.evaluate(reply=>{window.wattzunFixtureGuideReplies=[reply];},guidedReply(3,'ready_to_complete',{saved:true}));
    await page.evaluate(()=>window.wattzunFixtureCall.question());
    assert.equal(await page.evaluate(()=>window.wattzunFixtureRequests.at(-1).body.formGuide.pendingRequestId),undefined);
    assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureCounters),{started:1,hungUp:0,disposed:0});
  } finally {await browser.close();}
});

test('transport timeout reconciliation reads the exact guided receipt without replaying the answer',{skip:!browserPath&&'No installed browser for guided recovery'},async()=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try {
    const page=await contextPage(browser,390,'trade',{wattzunFixtureGreetingEnabled:true,wattzunFixtureGuideReplies:[guidedReply(1)]});
    await page.evaluate(reference=>void window.wattzunFixtureOpen({userUid:'synthetic-user',portal:'trade',scopeId:'synthetic-business',mode:'call',guidedForm:true,workReference:reference}),{...guidedReference,recordId:'pack-guide-1'});
    await page.getByText('Listening',{exact:true}).waitFor();
    await page.evaluate(()=>{window.wattzunFixtureFailures={'/api/wattzun/voice':{network:true,message:'Synthetic response lost'}};});
    await page.evaluate(()=>window.wattzunFixtureCall.question());
    const lost=await page.evaluate(()=>window.wattzunFixtureRequests.at(-1).body.requestId);
    await page.evaluate(reply=>{window.wattzunFixtureFailures={};window.wattzunFixtureGuideReplies=[reply];},guidedReply(2,'question',{saved:true}));
    assert.equal(await page.evaluate(()=>window.wattzunFixtureCall.transportTimeout()),true);
    const requests=await page.evaluate(()=>window.wattzunFixtureRequests);
    const recovered=requests.at(-1);
    assert.equal(recovered.url,'/api/wattzun/form-guide');assert.equal(recovered.body.formGuide.pendingRequestId,lost);
    assert.equal(recovered.body.formGuide.stage,'resume');
    assert.equal(requests.filter(item=>item.url==='/api/wattzun/voice').length,1,'The audio answer is never sent twice');
    assert.equal(requests.filter(item=>item.url==='/api/wattzun/workflows').length,0,'Recovery performs no workflow mutation');
    await page.getByRole('region',{name:'Guided form completion'}).getByText('What is the serial number?',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureDeliveredReplies.at(-1).questions),['What is the serial number?']);
    await page.evaluate(reply=>{window.wattzunFixtureGuideReplies=[reply];},guidedReply(2));
    assert.equal(await page.evaluate(()=>window.wattzunFixtureCall.transportTimeout()),true,'A stalled question can reread its canonical step after the receipt was acknowledged');
    const repeated=await page.evaluate(()=>window.wattzunFixtureRequests.at(-1));
    assert.equal(repeated.url,'/api/wattzun/form-guide');assert.equal(repeated.body.formGuide.pendingRequestId,undefined);
    assert.equal(await page.evaluate(()=>window.wattzunFixtureRequests.filter(item=>item.url==='/api/wattzun/voice').length),1);
    assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureCounters),{started:1,hungUp:0,disposed:0});
  } finally {await browser.close();}
});

test('receipt reconciliation cannot retry an unestablished guide start',{skip:!browserPath&&'No installed browser for guided recovery'},async()=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try {
    const page=await contextPage(browser,390,'trade',{wattzunFixtureGreetingEnabled:true,wattzunFixtureFailures:{'/api/wattzun/form-guide':{network:true,message:'Synthetic start response lost'}}});
    await page.evaluate(reference=>void window.wattzunFixtureOpen({userUid:'synthetic-user',portal:'trade',scopeId:'synthetic-business',mode:'call',guidedForm:true,workReference:reference}),{...guidedReference,recordId:'pack-guide-1'});
    await page.waitForFunction(()=>window.wattzunFixtureErrors.length===1);
    const before=await page.evaluate(()=>window.wattzunFixtureRequests.length);
    assert.equal(await page.evaluate(()=>window.wattzunFixtureCall.transportTimeout()),false);
    assert.equal(await page.evaluate(()=>window.wattzunFixtureRequests.length),before,'An unknown guide start must not repeat its mutation');
  } finally {await browser.close();}
});

test('guided photo handoff advances only after the exact canonical capture notification and preserves the call',{skip:!browserPath&&'No installed browser for guided camera handoff'},async()=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try {
    const page=await contextPage(browser,390,'trade',{wattzunFixtureGreetingEnabled:true,wattzunFixtureGuideReplies:[guidedReply(1,'capture'),guidedReply(2)]});
    await page.evaluate(()=>{
      window.wattzunFixtureCameraClicks=0;
      window.addEventListener('wattzun:form-capture-prepare',event=>window.dispatchEvent(new CustomEvent('wattzun:form-capture-ready',{detail:{requestId:event.detail.requestId,result:{status:'ready',target:{...event.detail.target,formId:'pack-native-newer'}}}})));
      window.addEventListener('wattzun:form-capture',event=>{event.preventDefault();window.wattzunFixtureCameraClicks++;window.wattzunFixtureCaptureTarget=event.detail;});
    });
    await page.evaluate(reference=>void window.wattzunFixtureOpen({userUid:'synthetic-user',portal:'trade',scopeId:'synthetic-business',mode:'call',guidedForm:true,workReference:reference}),{...guidedReference,recordId:'pack-guide-1'});
    const guide=page.getByRole('region',{name:'Guided form completion'});
    await guide.getByRole('button',{name:'Take photo',exact:true}).click();
    assert.equal(await page.evaluate(()=>window.wattzunFixtureCameraClicks),1);
    assert.equal(await page.evaluate(()=>window.wattzunFixtureRequests.filter(item=>item.body?.formGuide).length),1,'Opening or cancelling a camera cannot advance');
    await page.evaluate(()=>window.dispatchEvent(new CustomEvent('wattzun:form-capture-saved',{detail:{...window.wattzunFixtureCaptureTarget,scopeId:'other-business',oldFormId:'pack-guide-1',formId:'pack-guide-2'}})));
    assert.equal(await page.evaluate(()=>window.wattzunFixtureRequests.filter(item=>item.body?.formGuide).length),1,'Foreign capture cannot advance');
    await page.evaluate(()=>window.dispatchEvent(new CustomEvent('wattzun:form-capture-saved',{detail:{...window.wattzunFixtureCaptureTarget,oldFormId:'pack-native-newer',formId:'pack-guide-2'}})));
    await guide.getByText('What is the serial number?',{exact:true}).waitFor();
    const resume=await page.evaluate(()=>window.wattzunFixtureRequests.at(-1).body);
    assert.equal(resume.workReference.recordId,'pack-guide-2');assert.equal(resume.formGuide.stage,'resume');
    assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureCounters),{started:1,hungUp:0,disposed:0});
  } finally {await browser.close();}
});

test('guided repeat pause and resume reuse the same microphone and preserve explicit paused intent',{skip:!browserPath&&'No installed browser for guided controls'},async()=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try {
    const page=await contextPage(browser,390,'trade',{wattzunFixtureGreetingEnabled:true,wattzunFixtureGuideReplies:[guidedReply(1),guidedReply(1),guidedReply(1,'paused'),guidedReply(1)]});
    await page.evaluate(reference=>void window.wattzunFixtureOpen({userUid:'synthetic-user',portal:'trade',scopeId:'synthetic-business',mode:'call',guidedForm:true,workReference:reference}),{...guidedReference,recordId:'pack-guide-1'});
    const guide=page.getByRole('region',{name:'Guided form completion'});
    await guide.getByRole('button',{name:'Repeat question',exact:true}).click();
    await page.getByText('Listening',{exact:true}).waitFor();
    await guide.getByRole('button',{name:'Pause form',exact:true}).click();
    await guide.getByText('Paused. Say “continue the form” when you are ready.',{exact:true}).waitFor();
    await guide.getByRole('button',{name:'Resume form',exact:true}).click();
    await guide.getByText('What is the installed model?',{exact:true}).waitFor();
    const controls=await page.evaluate(()=>window.wattzunFixtureRequests.filter(item=>item.body?.formGuideControl));
    assert.deepEqual(controls.map(item=>item.body.formGuideControl.command),['repeat','pause','resume']);
    assert.equal(controls[2].body.formGuide.paused,true,'Pause remains until the server handles the explicit resume control');
    assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureCounters),{started:1,hungUp:0,disposed:0});
  } finally {await browser.close();}
});

test('typing after hanging up uses normal chat while a subsequent call resumes its guided form',{skip:!browserPath&&'No installed browser for guided chat handoff'},async()=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try {
    const page=await contextPage(browser,390,'trade',{wattzunFixtureGreetingEnabled:true,wattzunFixtureGuideReplies:[guidedReply(1),guidedReply(1)]});
    await page.evaluate(reference=>void window.wattzunFixtureOpen({userUid:'synthetic-user',portal:'trade',scopeId:'synthetic-business',mode:'call',guidedForm:true,workReference:reference}),{...guidedReference,recordId:'pack-guide-1'});
    await page.getByText('Listening',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Hang up',exact:true}).click();
    await page.getByRole('textbox',{name:'Message Wattzun',exact:true}).fill('Explain the next field.');
    await page.getByRole('button',{name:'Send',exact:true}).click();
    await page.waitForFunction(()=>window.wattzunFixtureRequests.some(item=>item.body?.message==='Explain the next field.'));
    const typed=await page.evaluate(()=>window.wattzunFixtureRequests.find(item=>item.body?.message==='Explain the next field.').body);
    assert.equal(typed.formGuide,undefined,'Normal text never sends voice-only guided authority');
    assert.equal(typed.workReference.recordId,'pack-guide-1');
    await page.getByRole('button',{name:'Call Wattzun',exact:true}).click();
    await page.getByText('Listening',{exact:true}).waitFor();
    const resumed=await page.evaluate(()=>window.wattzunFixtureRequests.filter(item=>item.url==='/api/wattzun/form-guide').at(-1).body);
    assert.equal(resumed.formGuide.stage,'resume');
    assert.equal(resumed.workReference.recordId,'pack-guide-1');
    assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureErrors),[]);
  } finally {await browser.close();}
});

test('guided official product search persists the exact source query and refreshes a confirmed native step',{skip:!browserPath&&'No installed browser for product guide'},async()=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try {
    const product=guidedReply(1);
    product.action={kind:'search_form_products',dependencyKey:'product',search:'Example model'};
    product.formGuide.productSearch={dependencyKey:'product',search:'Example model'};
    product.formGuide.next={kind:'question',fieldKey:'$dependency.product',label:'Which approved product?',type:'official_product',options:[],step:{kind:'official_product',dependencyKey:'product',minimumCount:1,maximumCount:1,search:'Example model',truncated:false,choices:[{selectionId:'product-one',snapshotId:'snapshot-one',label:'Example model',brand:'Example',model:'model'}]}};
    const selected=guidedReply(2,'question',{saved:true});selected.workflow.receipt.kind='form_step';
    const page=await contextPage(browser,390,'trade',{wattzunFixtureGreetingEnabled:true,wattzunFixtureGuideReplies:[product,selected]});
    await page.evaluate(reference=>void window.wattzunFixtureOpen({userUid:'synthetic-user',portal:'trade',scopeId:'synthetic-business',mode:'call',guidedForm:true,workReference:reference}),{...guidedReference,recordId:'pack-guide-1'});
    await page.getByText('Listening',{exact:true}).waitFor();
    await page.evaluate(()=>window.wattzunFixtureCall.question());
    await page.getByRole('region',{name:'Guided form completion'}).getByText('What is the serial number?',{exact:true}).waitFor();
    const request=await page.evaluate(()=>window.wattzunFixtureRequests.at(-1).body);
    assert.deepEqual(request.formGuide.productSearch,{dependencyKey:'product',search:'Example model'});
    assert.equal((await page.evaluate(()=>window.wattzunFixtureFormNotifications)).length,1);
    assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureErrors),[]);
  } finally {await browser.close();}
});

test('a short signing handoff opens the native question and continues only after a matching saved control',{skip:!browserPath&&'No installed browser for signature handoff'},async()=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try {
    const signature=guidedReply(1,'manual');
    signature.formGuide.next={kind:'manual',fieldKey:'customer_signature',label:'Customer signature',type:'signature',options:[],reason:'Please review and sign this declaration on screen.'};
    const page=await contextPage(browser,390,'trade',{wattzunFixtureGreetingEnabled:true,wattzunFixtureGuideReplies:[signature,guidedReply(2,'ready_to_complete')]});
    await page.evaluate(()=>{window.wattzunFixtureFocused=[];window.addEventListener('wattzun:form-focus',event=>{event.preventDefault();window.wattzunFixtureFocused.push(event.detail);});});
    await page.evaluate(reference=>void window.wattzunFixtureOpen({userUid:'synthetic-user',portal:'trade',scopeId:'synthetic-business',mode:'call',guidedForm:true,workReference:reference}),{...guidedReference,recordId:'pack-guide-1'});
    const dock=page.getByRole('region',{name:'Wattzun call',exact:true});await dock.getByText('Listening',{exact:true}).waitFor();
    assert.equal((await page.evaluate(()=>window.wattzunFixtureFocused))[0].fieldKey,'customer_signature');
    assert.equal(await page.getByRole('dialog',{name:'Wattzun',exact:true}).count(),0,'The actual signing form is visible while the call stays docked');
    await page.evaluate(()=>window.dispatchEvent(new CustomEvent('wattzun:form-native-saved',{detail:{portal:'trade',scopeId:'other-business',formKind:'work_pack',oldFormId:'pack-guide-1',formId:'pack-signed',jobId:'job-john'}})));
    assert.equal(await page.evaluate(()=>window.wattzunFixtureRequests.filter(item=>item.body?.formGuide).length),1);
    await page.evaluate(()=>window.dispatchEvent(new CustomEvent('wattzun:form-native-saved',{detail:{portal:'trade',scopeId:'synthetic-business',formKind:'work_pack',oldFormId:'pack-guide-1',formId:'pack-signed',jobId:'job-john'}})));
    await page.waitForFunction(()=>window.wattzunFixtureRequests.filter(item=>item.body?.formGuide).length===2);
    await dock.getByText('Listening',{exact:true}).waitFor();
    const request=await page.evaluate(()=>window.wattzunFixtureRequests.filter(item=>item.body?.formGuide).at(-1).body);
    assert.equal(request.workReference.recordId,'pack-signed');assert.equal(request.formGuide.stage,'resume');
    assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureCounters),{started:1,hungUp:0,disposed:0});
    assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureErrors),[]);
  } finally {await browser.close();}
});

// Both reads use the same route. Each loaded revision and send review checks
// delegation separately, without reloading the draft or changing its recipient.
async function assertQuoteReads(page, expected, message) {
  await page.waitForFunction(count=>window.wattzunFixtureRequests.filter(item=>item.url.startsWith('/api/trade-quotes?')).length>=count,expected.length);
  const reads = await page.evaluate(()=>window.wattzunFixtureRequests.filter(item=>item.url.startsWith('/api/trade-quotes?')));
  assert.deepEqual(reads.map(item=>item.url),expected,message);
  assert.ok(reads.every(item=>item.scope==='synthetic-business'));
}

function quoteEditorResult(descriptions) {
  const items=descriptions.map((description,index)=>({id:'line-'+index,lineType:'product',description,quantityMilli:1000,unitPriceCents:100,taxCode:'none',sectionHeading:'Included work',priceBookItemId:'',jobPacketId:'',jobPacketLineId:'',totalCents:100}));
  return {ok:true,authorisedEmails:[],priceBookItems:[],jobPackets:[],access:{canManageQuotes:true,canSendQuotes:true,canManageCustomers:true,canApplyDiscounts:true},
    job:{customerId:'customer-john',customerName:'John Smith',workNumber:'TL-112',title:'Replacement',siteSummary:'12 Example Street',publicLead:false},
    business:{businessName:'Synthetic Trade',quoteDefaultTerms:'',quoteEmailIntro:'',brandThemeKey:'cobalt_aqua',brandBorderStyle:'soft',hasLogo:false},
    quote:{id:'quote-john',quoteNumber:'Q-112',status:'draft',currentVersionNumber:1,editableDraft:{id:'version-john',versionNumber:1,updatedAt:'revision-'+descriptions.length},
      versions:[{id:'version-john',versionNumber:1,status:'draft',customerEmail:'',terms:'',customerMessage:'',validUntil:'',equipment:{common:[],choices:[]},designId:'',roofImage:null,items,choices:[],subtotalCents:items.length*100,taxCents:0,totalCents:items.length*100,acceptance:null}],link:null,timeline:[],questions:[],deliveries:[]}};
}

test('saved Wattzun quotes refresh the mounted canonical editor and same-URL receipts preserve the active call',{skip:!browserPath&&'No installed browser for canonical quote refresh'},async t=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try {
    for(const confirmation of ['button','voice'])await t.test(confirmation,async()=>{
      const page=await contextPage(browser,1366,'trade',{wattzunFixtureQuoteEditor:true,wattzunFixtureQuoteServer:quoteEditorResult(['Existing line','Second existing line']),wattzunFixtureQuoteSaved:quoteEditorResult(['Existing line','Second existing line','Wattzun supplied line'])});
      const errors=[];page.on('pageerror',error=>errors.push(error.message));
      await page.getByLabel('Line 1 description',{exact:true}).waitFor();
      assert.equal(await page.getByLabel('Line 3 description',{exact:true}).count(),0);
      await page.evaluate(()=>history.replaceState(history.state,'','/direct-trade/team?workspace=work&jobId=job-john&jobTab=quote'));
      const operation={kind:'draft_job_quote',jobQuery:'John',jobId:'job-john',mode:'append',description:'Add supplied work',lines:[{lineType:'product',description:'Wattzun supplied line',quantity:'1',unitPrice:'1',taxCode:'none'}]};
      const review={...workflowReview,kind:'draft_job_quote',heading:'Save quote draft',summary:'Add one supplied line.',confirmationLabel:'Save quote draft',preview:undefined};
      const receipt={...workflowReceipt,kind:'draft_job_quote',id:'quote-john',label:'Open saved quote draft',href:'/direct-trade/dashboard?workspace=work&jobId=job-john&jobTab=quote',status:'saved',message:'The draft is saved in the real quote editor. It has not been issued or sent.'};
      await page.evaluate(({operation,review,receipt})=>{window.wattzunFixtureVoiceReply={kind:'clarification',message:'Review this quote draft.',questions:[],links:[],action:operation,workflow:review};window.wattzunFixtureExecutedWorkflow={state:'complete',receipt};},{operation,review,receipt});
      const dialog=page.getByRole('dialog',{name:'Wattzun',exact:true});
      await dialog.getByRole('button',{name:'Call Wattzun',exact:true}).click();await page.evaluate(()=>window.wattzunFixtureCall.question());
      if(confirmation==='button')await dialog.getByRole('button',{name:'Save quote draft',exact:true}).click();
      else{await page.evaluate(id=>{window.wattzunFixtureRequestSummary='yes save it';window.wattzunFixtureVoiceReply={kind:'answer',message:'Save it.',questions:[],links:[],action:{kind:'confirm_workflow',reviewId:id}};},review.reviewId);await page.evaluate(()=>window.wattzunFixtureCall.question());}
      await page.getByLabel('Line 3 description',{exact:true}).waitFor();
      assert.equal(await page.getByLabel('Line 3 description',{exact:true}).inputValue(),'Wattzun supplied line');
      assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureQuoteNotifications),[{actorUid:'synthetic-user',ownerUid:'synthetic-business',workOrderId:'job-john'}]);
      await dialog.getByRole('button',{name:'Open saved quote draft',exact:true}).click();
      await page.getByRole('region',{name:'Wattzun call',exact:true}).waitFor();
      await page.getByLabel('Line 3 description',{exact:true}).waitFor();
      assert.equal(await page.getByLabel('Line 3 description',{exact:true}).inputValue(),'Wattzun supplied line');
      assert.equal(new URL(page.url()).pathname,'/direct-trade/team');
      await assertQuoteReads(page,[draftRead,approvalRead,draftRead,approvalRead],'Opening the same receipt uses the refreshed editor without another roundtrip');
      assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureCounters),{started:1,hungUp:0,disposed:0});
      assert.deepEqual(errors,[]);await page.close();
    });
  }finally{await browser.close();}
});

test('canonical quote refresh ignores other actors businesses and jobs and retains manual edits until explicit load',{skip:!browserPath&&'No installed browser for manual quote refresh'},async()=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try{
    const page=await contextPage(browser,390,'trade',{wattzunFixtureQuoteEditor:true,wattzunFixtureQuoteServer:quoteEditorResult(['Existing line'])}),errors=[];
    page.on('pageerror',error=>errors.push(error.message));await page.getByLabel('Line 1 description',{exact:true}).waitFor();await page.keyboard.press('Escape');
    await page.getByLabel('Line 1 description',{exact:true}).fill('My unsaved manual scope');
    await page.evaluate(result=>{window.wattzunFixtureQuoteServer=result;for(const detail of [{actorUid:'other',ownerUid:'synthetic-business',workOrderId:'job-john'},{actorUid:'synthetic-user',ownerUid:'other',workOrderId:'job-john'},{actorUid:'synthetic-user',ownerUid:'synthetic-business',workOrderId:'other-job'}])window.wattzunFixtureNotifyQuote(detail);},quoteEditorResult(['Existing line','Saved addition']));
    assert.equal(await page.getByRole('button',{name:'Load saved quote',exact:true}).count(),0);
    await assertQuoteReads(page,[draftRead,approvalRead],'An unrelated save must not reload this job');
    await page.evaluate(()=>window.wattzunFixtureNotifyQuote({actorUid:'synthetic-user',ownerUid:'synthetic-business',workOrderId:'job-john'}));
    await page.getByRole('button',{name:'Load saved quote',exact:true}).waitFor();
    assert.equal(await page.getByLabel('Line 1 description',{exact:true}).inputValue(),'My unsaved manual scope');
    await assertQuoteReads(page,[draftRead,approvalRead],'Local edits prevent automatic replacement');
    await page.getByRole('button',{name:'Load saved quote',exact:true}).click();await page.getByLabel('Line 2 description',{exact:true}).waitFor();
    assert.equal(await page.getByLabel('Line 1 description',{exact:true}).inputValue(),'Existing line');assert.equal(await page.getByLabel('Line 2 description',{exact:true}).inputValue(),'Saved addition');
    assert.equal(await page.getByRole('button',{name:'Load saved quote',exact:true}).count(),0);assert.deepEqual(errors,[]);await page.close();
  }finally{await browser.close();}
});

test('a newer quote save during canonical refresh cannot be lost behind an older response',{skip:!browserPath&&'No installed browser for quote refresh races'},async()=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try{
    const page=await contextPage(browser,1366,'trade',{wattzunFixtureQuoteEditor:true,wattzunFixtureQuoteServer:quoteEditorResult(['Existing line'])}),errors=[];
    page.on('pageerror',error=>errors.push(error.message));await page.getByLabel('Line 1 description',{exact:true}).waitFor();await page.keyboard.press('Escape');
    await page.evaluate(result=>{window.wattzunFixtureQuoteServer=result;window.wattzunFixtureDelayedEndpoint='/api/trade-quotes?workOrderId=job-john';window.wattzunFixtureNotifyQuote({actorUid:'synthetic-user',ownerUid:'synthetic-business',workOrderId:'job-john'});},quoteEditorResult(['Existing line','First addition']));
    await page.waitForFunction(()=>Boolean(window.wattzunFixtureResolveDelayed));
    await page.evaluate(result=>{window.wattzunFixtureQuoteServer=result;window.wattzunFixtureNotifyQuote({actorUid:'synthetic-user',ownerUid:'synthetic-business',workOrderId:'job-john'});window.wattzunFixtureResolveDelayed();},quoteEditorResult(['Existing line','First addition','Second addition']));
    await page.getByLabel('Line 3 description',{exact:true}).waitFor();assert.equal(await page.getByLabel('Line 3 description',{exact:true}).inputValue(),'Second addition');
    await assertQuoteReads(page,[draftRead,approvalRead,draftRead,draftRead,approvalRead],'Only the latest refresh is applied and checked for delegation');
    assert.equal(await page.getByRole('button',{name:'Load saved quote',exact:true}).count(),0);assert.deepEqual(errors,[]);await page.close();
  }finally{await browser.close();}
});

test('quote refresh callback changes keep its request alive and availability cancellation releases only refresh-owned busy state',{skip:!browserPath&&'No installed browser for quote refresh lifecycle'},async()=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try{
    const page=await contextPage(browser,1366,'trade',{wattzunFixtureQuoteEditor:true,wattzunFixtureQuoteServer:quoteEditorResult(['Existing line'])}),errors=[];
    page.on('pageerror',error=>errors.push(error.message));await page.getByLabel('Line 1 description',{exact:true}).waitFor();await page.keyboard.press('Escape');
    await page.evaluate(result=>{window.wattzunFixtureQuoteServer=result;window.wattzunFixtureDelayedEndpoint='/api/trade-quotes?workOrderId=job-john';window.wattzunFixtureNotifyQuote({actorUid:'synthetic-user',ownerUid:'synthetic-business',workOrderId:'job-john'});},quoteEditorResult(['Existing line','Saved addition']));
    await page.waitForFunction(()=>Boolean(window.wattzunFixtureResolveDelayed));
    await page.evaluate(()=>window.wattzunFixtureQuoteProps({readOnly:true,tokenRevision:1}));
    await page.waitForFunction(()=>document.querySelector('.trade-quote-panel fieldset')?.disabled);
    assert.equal(await page.evaluate(url=>window.wattzunFixtureSignals.filter(item=>item.url===url).at(-1).signal.aborted,draftRead),false);
    await page.evaluate(()=>window.wattzunFixtureResolveDelayed());await page.getByLabel('Line 2 description',{exact:true}).waitFor();
    await page.evaluate(()=>window.wattzunFixtureQuoteProps({readOnly:false,tokenRevision:1}));
    await page.waitForFunction(()=>!document.querySelector('.trade-quote-panel fieldset')?.disabled);
    await page.evaluate(result=>{window.wattzunFixtureQuoteServer=result;window.wattzunFixtureResolveDelayed=null;window.wattzunFixtureDelayedEndpoint='/api/trade-quotes?workOrderId=job-john';window.wattzunFixtureNotifyQuote({actorUid:'synthetic-user',ownerUid:'synthetic-business',workOrderId:'job-john'});},quoteEditorResult(['Existing line','Saved addition','Newest addition']));
    await page.waitForFunction(()=>Boolean(window.wattzunFixtureResolveDelayed));
    await page.evaluate(()=>window.wattzunFixtureQuoteProps({available:false,tokenRevision:1}));await page.getByText('Direct quote unavailable',{exact:true}).waitFor();
    assert.equal(await page.evaluate(url=>window.wattzunFixtureSignals.filter(item=>item.url===url).at(-1).signal.aborted,draftRead),true);
    await page.evaluate(()=>{window.wattzunFixtureQuoteProps({available:true,tokenRevision:1});window.wattzunFixtureResolveDelayed();});
    await page.getByRole('button',{name:'Load saved quote',exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Load saved quote',exact:true}).isEnabled(),true);
    assert.equal(await page.getByLabel('Line 3 description',{exact:true}).count(),0,'Aborted older context does not apply its response');
    await page.getByRole('button',{name:'Load saved quote',exact:true}).click();await page.getByLabel('Line 3 description',{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Save draft',exact:true}).isEnabled(),true);assert.deepEqual(errors,[]);await page.close();
  }finally{await browser.close();}
});

test('an open quote send review retains its reviewed lines and consent until the saved draft is explicitly loaded',{skip:!browserPath&&'No installed browser for protected quote send review'},async()=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try{
    const before=quoteEditorResult(['Existing line']),after=quoteEditorResult(['Existing line','Saved addition']);
    for(const result of [before,after]){result.authorisedEmails=['john@example.test'];result.quote.versions[0].customerEmail='john@example.test';result.quote.versions[0].terms='Agreed supplied scope and completion terms.';}
    const page=await contextPage(browser,1366,'trade',{wattzunFixtureQuoteEditor:true,wattzunFixtureQuoteServer:before}),errors=[];
    page.on('pageerror',error=>errors.push(error.message));await page.getByLabel('Line 1 description',{exact:true}).waitFor();await page.keyboard.press('Escape');
    await page.getByRole('button',{name:'Preview and send',exact:true}).click();
    const review=page.getByRole('dialog',{name:'Review your quote',exact:true});await review.waitFor();
    await review.getByRole('checkbox',{name:'The customer asked to receive this quote by email.',exact:true}).check();
    await page.evaluate(result=>{window.wattzunFixtureQuoteServer=result;window.wattzunFixtureNotifyQuote({actorUid:'synthetic-user',ownerUid:'synthetic-business',workOrderId:'job-john'});},after);
    assert.equal(await review.isVisible(),true);assert.equal(await review.getByRole('checkbox').isChecked(),true);
    assert.equal(await page.getByLabel('Line 2 description',{exact:true}).count(),0);
    await assertQuoteReads(page,[draftRead,approvalRead,approvalRead],'Open reviewed preview blocks automatic draft replacement');
    await review.getByRole('button',{name:'Back to editing',exact:true}).click();await page.getByRole('button',{name:'Load saved quote',exact:true}).click();
    await page.getByLabel('Line 2 description',{exact:true}).waitFor();assert.equal(await review.count(),0);
    await page.getByRole('button',{name:'Preview and send',exact:true}).click();await review.waitFor();
    assert.equal(await review.getByRole('checkbox').isChecked(),false,'Old send consent is not reused for the new draft');
    assert.equal(await page.evaluate(()=>window.wattzunFixtureRequests.some(item=>item.body?.action==='issue_quote')),false);
    assert.deepEqual(errors,[]);await page.close();
  }finally{await browser.close();}
});

test('work selection discards stale text, isolates history and keeps drafts and sources usable on desktop/mobile',{skip:!browserPath&&'No installed browser for selected work checks'},async t=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try {
    for(const width of [1366,390])await t.test(String(width),async()=>{
      const page=await contextPage(browser,width);const errors=[];page.on('pageerror',error=>errors.push(error.message));
      const dialog=page.getByRole('dialog',{name:'Wattzun',exact:true});
      await selectFixtureWork(page,'job-a','Original question for A');
      assert.match(await dialog.getByRole('region',{name:'Selected work',exact:true}).textContent(),/AI provider.*File and photo contents are not read/);
      await page.evaluate(()=>window.wattzunFixtureDelayedEndpoint='/api/wattzun/portal');
      await dialog.getByRole('button',{name:'Send',exact:true}).click();await page.waitForFunction(()=>Boolean(window.wattzunFixtureResolveDelayed));
      await selectFixtureWork(page,'job-b');
      await page.waitForFunction(()=>window.wattzunFixtureSignals.find(item=>item.url==='/api/wattzun/portal').signal.aborted);
      assert.equal(await page.evaluate(()=>window.wattzunFixtureSignals.find(item=>item.url==='/api/wattzun/portal').signal.aborted),true,'Changing work aborts the previous text request');
      await dialog.getByRole('textbox',{name:'Message Wattzun',exact:true}).waitFor({state:'visible'});
      await page.waitForFunction(()=>!document.getElementById('wattzun-portal-message').disabled);
      assert.equal(await dialog.getByRole('textbox',{name:'Message Wattzun',exact:true}).inputValue(),'Original question for A','Selection preserves the unsent draft');
      await page.evaluate(()=>window.wattzunFixtureResolveDelayed());
      await dialog.getByRole('textbox',{name:'Message Wattzun',exact:true}).fill('New question for B');
      await dialog.getByRole('button',{name:'Send',exact:true}).click();
      await dialog.getByRole('region',{name:'Selected work',exact:true}).getByText('Work job-b',{exact:true}).waitFor();
      assert.equal(await dialog.getByRole('log',{name:'Conversation with Wattzun'}).locator('article').count(),2,'Only the selected reply appears');
      assert.equal(await dialog.getByText('Work job-a',{exact:true}).count(),0);
      await dialog.locator('summary').filter({hasText:'Sources and limits'}).click();
      const source=dialog.getByRole('link',{name:'Saved work details',exact:false});await source.waitFor();
      assert.equal(await source.getAttribute('href'),'/direct-trade/team?workspace=work&jobId=job-b');
      await dialog.getByText('Saved answers only. Uploaded file and photo contents have not been read.',{exact:true}).waitFor();
      const request=await page.evaluate(()=>window.wattzunFixtureRequests.find(item=>item.body?.message==='New question for B'));
      assert.deepEqual(request.body.workReference,{kind:'trade_job',recordId:'job-b'});assert.deepEqual(request.body.history,[]);
      assert.equal(Object.hasOwn(request.body,'facts'),false);assert.equal(Object.hasOwn(request.body,'workContext'),false);
      await dialog.getByRole('textbox',{name:'Message Wattzun',exact:true}).fill('Unsent draft after clearing');
      const clear=dialog.getByRole('button',{name:'Clear selected work',exact:true});assert.ok((await clear.boundingBox()).height>=44);await clear.click();
      await dialog.getByRole('region',{name:'Selected work',exact:true}).waitFor({state:'detached'});
      assert.equal(await dialog.getByRole('textbox',{name:'Message Wattzun',exact:true}).inputValue(),'Unsent draft after clearing');
      assert.equal(await dialog.getByRole('log',{name:'Conversation with Wattzun'}).locator('article').count(),0);
      assert.equal(await dialog.locator('summary').filter({hasText:'Sources and limits'}).count(),0);
      await dialog.getByRole('button',{name:'Send',exact:true}).click();
      await dialog.getByRole('log',{name:'Conversation with Wattzun'}).locator('article').first().waitFor();
      const next=await page.evaluate(()=>window.wattzunFixtureRequests.at(-1).body);assert.equal(Object.hasOwn(next,'workReference'),false);assert.deepEqual(next.history,[]);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.deepEqual(errors,[]);await page.close();
    });
  }finally{await browser.close();}
});

test('changing work during a pending voice reply cancels old audio and retains the same connected call',{skip:!browserPath&&'No installed browser for selected voice work checks'},async t=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try {
    for(const width of [1366,390])await t.test(String(width),async()=>{
      const page=await contextPage(browser,width);const errors=[];page.on('pageerror',error=>errors.push(error.message));
      const dialog=page.getByRole('dialog',{name:'Wattzun',exact:true});
      await selectFixtureWork(page,'job-a');await dialog.getByRole('button',{name:'Call Wattzun',exact:true}).click();await dialog.getByText('Listening',{exact:true}).waitFor();
      await page.evaluate(()=>{window.wattzunFixtureDelayedEndpoint='/api/wattzun/voice';void window.wattzunFixtureCall.question();});
      await page.waitForFunction(()=>Boolean(window.wattzunFixtureResolveDelayed));
      await selectFixtureWork(page,'job-b');
      await page.waitForFunction(()=>window.wattzunFixtureSignals.find(item=>item.url==='/api/wattzun/voice').signal.aborted);
      assert.equal(await page.evaluate(()=>window.wattzunFixtureSignals.find(item=>item.url==='/api/wattzun/voice').signal.aborted),true,'Changing work aborts the previous voice request');
      await page.evaluate(()=>window.wattzunFixtureResolveDelayed());
      await dialog.getByText('Still connected',{exact:true}).waitFor();
      await page.waitForFunction(()=>window.wattzunFixtureAudioCanceled===1);
      assert.equal(await dialog.getByRole('log',{name:'Conversation with Wattzun'}).locator('article').count(),0);
      assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureCounters),{started:1,hungUp:0,disposed:0});
      await page.evaluate(()=>window.wattzunFixtureCall.resume());await page.evaluate(()=>window.wattzunFixtureCall.question());
      await dialog.getByRole('region',{name:'Selected work',exact:true}).getByText('Work job-b',{exact:true}).waitFor();
      const requests=await page.evaluate(()=>window.wattzunFixtureRequests.filter(item=>item.url==='/api/wattzun/voice'));
      assert.deepEqual(requests.map(item=>item.body.workReference),[{kind:'trade_job',recordId:'job-a'},{kind:'trade_job',recordId:'job-b'}]);assert.deepEqual(requests[1].body.history,[]);
      await dialog.locator('summary').filter({hasText:'Sources and limits'}).click();await dialog.getByRole('link',{name:'Saved work details',exact:false}).click();
      const dock=page.getByRole('region',{name:'Wattzun call',exact:true});await dock.waitFor();await dock.getByText('Helping with: Work job-b',{exact:true}).waitFor();
      assert.equal(new URL(page.url()).pathname,'/direct-trade/team');assert.equal(new URL(page.url()).searchParams.get('jobId'),'job-b');
      assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureCounters),{started:1,hungUp:0,disposed:0});
      await dock.getByRole('button',{name:'Open Wattzun',exact:true}).click();await dialog.getByRole('button',{name:'Clear selected work',exact:true}).click();
      await page.evaluate(()=>window.wattzunFixtureCall.question());await dialog.getByText('Listening',{exact:true}).waitFor();
      const last=await page.evaluate(()=>window.wattzunFixtureRequests.at(-1).body);assert.equal(Object.hasOwn(last,'workReference'),false);assert.deepEqual(last.history,[]);
      assert.equal(await dialog.locator('summary').filter({hasText:'Sources and limits'}).count(),0);
      await dialog.getByRole('button',{name:'Hang up',exact:true}).click();assert.deepEqual(errors,[]);await page.close();
    });
  }finally{await browser.close();}
});

test('Council and Creditex selections use their exact portal reference in text and the same ongoing call',{skip:!browserPath&&'No installed browser for role-specific context checks'},async t=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try {
    for(const [portal,reference] of [['council',{kind:'council_report',period:'year'}],['creditex',{kind:'creditex_audit',recordId:'audit-one'}]])await t.test(portal,async()=>{
      const page=await contextPage(browser,390,portal);const errors=[];page.on('pageerror',error=>errors.push(error.message));
      const dialog=page.getByRole('dialog',{name:'Wattzun',exact:true});
      await page.evaluate(({portal,reference})=>void window.wattzunFixtureOpen({userUid:'synthetic-user',portal,scopeId:'synthetic-'+portal,mode:'message',workReference:reference,initialMessage:'Explain the selected work.'}),{portal,reference});
      await dialog.getByRole('region',{name:'Selected work',exact:true}).waitFor();
      await dialog.getByRole('button',{name:'Send',exact:true}).click();await dialog.getByRole('log',{name:'Conversation with Wattzun'}).locator('article').first().waitFor();
      await dialog.getByRole('button',{name:'Call Wattzun',exact:true}).click();await dialog.getByText('Listening',{exact:true}).waitFor();
      await page.evaluate(()=>window.wattzunFixtureCall.question());await dialog.getByText('Listening',{exact:true}).waitFor();
      const requests=await page.evaluate(()=>window.wattzunFixtureRequests.filter(item=>item.url==='/api/wattzun/portal'||item.url==='/api/wattzun/voice'));
      assert.equal(requests.length,2);assert.deepEqual(requests.map(item=>item.body.workReference),[reference,reference]);
      assert.ok(requests.every(item=>item.body.portal===portal&&item.body.scopeId==='synthetic-'+portal));
      assert.equal(requests[1].body.history.length,2,'The same selected work retains its text conversation in the call');
      assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureCounters),{started:1,hungUp:0,disposed:0});
      await dialog.locator('summary').filter({hasText:'Sources and limits'}).last().click();
      const source=dialog.getByRole('link',{name:'Saved work details',exact:false});
      assert.equal(await source.getAttribute('href'),portal==='council'?'/council?workspace=reports':'/creditex/compliance');
      await dialog.getByRole('button',{name:'Clear selected work',exact:true}).click();
      assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureCounters),{started:1,hungUp:0,disposed:0});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await dialog.getByRole('button',{name:'Hang up',exact:true}).click();assert.deepEqual(errors,[]);await page.close();
    });
  }finally{await browser.close();}
});

test('different-record or unsafe response context never reaches chat or voice playback',{skip:!browserPath&&'No installed browser for response context validation'},async()=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try {
    const page=await contextPage(browser,390);const errors=[];page.on('pageerror',error=>errors.push(error.message));const dialog=page.getByRole('dialog',{name:'Wattzun',exact:true});
    await selectFixtureWork(page,'job-a','Question for A');
    await page.evaluate(()=>window.wattzunFixtureWorkContext={reference:{kind:'trade_job',recordId:'job-b'},title:'Private other job',sourceSha256:'a'.repeat(64),sources:[{label:'Other job',href:'/direct-trade/dashboard'}],limitations:[]});
    await dialog.getByRole('button',{name:'Send',exact:true}).click();await dialog.getByRole('alert').getByText('Wattzun returned information for different work. Ask again about your selected work.',{exact:true}).waitFor();
    assert.equal(await dialog.getByText('Private other job',{exact:true}).count(),0);assert.equal(await dialog.getByRole('log',{name:'Conversation with Wattzun'}).locator('article').count(),0);
    await dialog.getByRole('button',{name:'Call Wattzun',exact:true}).click();await page.evaluate(()=>window.wattzunFixtureCall.question());await dialog.getByText('Still connected',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.wattzunFixtureAudioCanceled),1);assert.equal(await dialog.locator('summary').filter({hasText:'Sources and limits'}).count(),0);
    await page.evaluate(()=>{window.wattzunFixtureWorkContext.sources=[{label:'Unsafe',href:'https://outside.test'}];window.wattzunFixtureCall.resume();});
    await page.evaluate(()=>window.wattzunFixtureCall.question());await dialog.getByText('Still connected',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.wattzunFixtureAudioCanceled),2);assert.equal(await dialog.getByRole('log',{name:'Conversation with Wattzun'}).locator('article').count(),0);
    assert.equal(await dialog.getByRole('button',{name:'Hang up',exact:true}).count(),1);assert.deepEqual(errors,[]);await page.close();
  }finally{await browser.close();}
});

test('a server-prepared operational review appears without another prepare request and its actual receipt opens on the staff route',{skip:!browserPath&&'No installed browser for workflow integration checks'},async()=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try{
    const page=await contextPage(browser,390),errors=[];page.on('pageerror',error=>errors.push(error.message));
    const dialog=page.getByRole('dialog',{name:'Wattzun',exact:true});
    await page.evaluate(({operation,review,receipt})=>{
      window.wattzunFixtureTextReply={kind:'clarification',message:'Please review the exact reminder before sending.',questions:[],links:[],action:operation,workflow:review};
      window.wattzunFixturePreparedWorkflow=review;window.wattzunFixtureExecutedWorkflow={state:'complete',receipt};
    },{operation:workflowOperation,review:workflowReview,receipt:workflowReceipt});
    await dialog.getByRole('textbox',{name:'Message Wattzun',exact:true}).fill('Send John a quick invoice reminder.');
    await dialog.getByRole('button',{name:'Send',exact:true}).click();
    const review=dialog.getByRole('region',{name:'Review Wattzun workflow',exact:true});await review.waitFor();
    assert.match(await review.innerText(),/John Smith[\s\S]*12 Example Street/);
    assert.match(await review.getByLabel('Message preview').innerText(),/invoice INV-112/);
    assert.equal(await page.evaluate(()=>window.wattzunFixtureRequests.filter(request=>request.url==='/api/wattzun/workflows').length),0);
    await review.getByRole('button',{name:'Send text',exact:true}).click();
    const log=dialog.getByRole('log',{name:'Conversation with Wattzun'});
    await log.getByText(workflowReceipt.message,{exact:true}).first().waitFor({state:'attached'});
    const [execution]=await page.evaluate(()=>window.wattzunFixtureRequests.filter(request=>request.url==='/api/wattzun/workflows'));
    assert.equal(execution.body.stage,'execute');assert.equal(execution.body.reviewId,workflowReview.reviewId);assert.equal(execution.scope,'synthetic-business');
    const link=log.getByRole('link',{name:workflowReceipt.label,exact:true});await link.waitFor();
    assert.equal(await link.getAttribute('href'),'/direct-trade/team?workspace=work&jobId=job-john&jobTab=connect');
    await page.evaluate(()=>{window.wattzunFixtureTextReply={kind:'answer',message:'Ready for your next task.',questions:[],links:[]};});
    await dialog.getByRole('textbox',{name:'Message Wattzun',exact:true}).fill('Now help me with another customer.');
    await dialog.getByRole('button',{name:'Send',exact:true}).click();await log.getByText('Ready for your next task.',{exact:true}).waitFor();
    const next=await page.evaluate(()=>window.wattzunFixtureRequests.filter(request=>request.url==='/api/wattzun/portal'&&request.body).at(-1));
    assert.equal(Object.hasOwn(next.body,'workflowReviewId'),false,'A completed reminder is not an active review for the next task');
    assert.equal(Object.hasOwn(next.body,'workflowProposal'),false);
    await dialog.getByRole('button',{name:'Call Wattzun',exact:true}).click();await dialog.getByText('Listening',{exact:true}).waitFor();
    await link.click();await page.getByRole('region',{name:'Wattzun call',exact:true}).waitFor();
    assert.equal(new URL(page.url()).searchParams.get('jobId'),'job-john');
    assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureCounters),{started:1,hungUp:0,disposed:0});
    assert.deepEqual(errors,[]);await page.close();
  }finally{await browser.close();}
});

test('a spoken exact approval executes once and speaks the server-verified receipt on the same call',{skip:!browserPath&&'No installed browser for spoken workflow confirmation'},async()=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try{
    const page=await contextPage(browser,390),errors=[];page.on('pageerror',error=>errors.push(error.message));
    const dialog=page.getByRole('dialog',{name:'Wattzun',exact:true});
    await page.evaluate(({operation,review,receipt})=>{
      window.wattzunFixtureVoiceReply={kind:'clarification',message:'Please review this invoice reminder for John Smith.',questions:[],links:[],action:operation,workflow:review};
      window.wattzunFixturePreparedWorkflow=review;window.wattzunFixtureExecutedWorkflow={state:'complete',receipt};
    },{operation:workflowOperation,review:workflowReview,receipt:workflowReceipt});
    await dialog.getByRole('button',{name:'Call Wattzun',exact:true}).click();await dialog.getByText('Listening',{exact:true}).waitFor();
    await page.evaluate(()=>window.wattzunFixtureCall.question());
    await dialog.getByRole('button',{name:'Send text',exact:true}).waitFor();
    const canceledBeforeApproval=await page.evaluate(()=>window.wattzunFixtureAudioCanceled||0);
    await page.evaluate(id=>{
      window.wattzunFixtureRequestSummary='yes send it';
      window.wattzunFixtureVoiceReply={kind:'answer',message:'I will send the reviewed reminder.',questions:[],links:[],action:{kind:'confirm_workflow',reviewId:id}};
    },workflowReview.reviewId);
    await page.evaluate(()=>window.wattzunFixtureCall.question());
    await dialog.getByRole('log',{name:'Conversation with Wattzun'}).getByText(workflowReceipt.message,{exact:true}).first().waitFor({state:'attached'});
    const requests=await page.evaluate(()=>window.wattzunFixtureRequests);
    const execution=requests.filter(request=>request.url==='/api/wattzun/workflows');assert.equal(execution.length,1);
    assert.equal(execution[0].body.reviewId,workflowReview.reviewId);assert.equal(execution[0].body.reviewed,true);
    const speech=requests.filter(request=>request.url==='/api/wattzun/workflows/speech');assert.equal(speech.length,1);
    assert.equal(speech[0].body.workflowReviewId,workflowReview.reviewId);
    assert.equal(Object.hasOwn(speech[0].body,'message'),false,'Speech comes from the current server receipt rather than client-provided wording');
    const voice=requests.filter(request=>request.url==='/api/wattzun/voice');assert.equal(voice[1].body.workflowReviewId,workflowReview.reviewId);
    assert.equal(await page.evaluate(()=>window.wattzunFixtureAudioCanceled),canceledBeforeApproval+1,'The unverified approval audio is discarded before receipt speech');
    assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureCounters),{started:1,hungUp:0,disposed:0});
    await page.evaluate(()=>window.wattzunFixtureCall.question());
    assert.equal(await page.evaluate(()=>window.wattzunFixtureRequests.filter(request=>request.url==='/api/wattzun/workflows').length),1,'Reusing an old approval cannot send a second reminder');
    assert.deepEqual(errors,[]);await page.close();
  }finally{await browser.close();}
});

test('changing selected work revokes a pending workflow and an old voice approval never targets the new job',{skip:!browserPath&&'No installed browser for workflow selection boundaries'},async()=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try{
    const page=await contextPage(browser,390),errors=[];page.on('pageerror',error=>errors.push(error.message));
    const dialog=page.getByRole('dialog',{name:'Wattzun',exact:true});
    await selectFixtureWork(page,'job-john');
    await page.evaluate(({operation,review})=>window.wattzunFixtureVoiceReply={kind:'clarification',message:'Review John’s invoice reminder.',questions:[],links:[],action:operation,workflow:review},{operation:workflowOperation,review:workflowReview});
    await dialog.getByRole('button',{name:'Call Wattzun',exact:true}).click();await page.evaluate(()=>window.wattzunFixtureCall.question());
    await dialog.getByRole('button',{name:'Send text',exact:true}).waitFor();
    await selectFixtureWork(page,'job-other');await dialog.getByRole('button',{name:'Send text',exact:true}).waitFor({state:'detached'});
    await page.evaluate(id=>{window.wattzunFixtureRequestSummary='yes send it';window.wattzunFixtureVoiceReply={kind:'answer',message:'Send it now.',questions:[],links:[],action:{kind:'confirm_workflow',reviewId:id}};},workflowReview.reviewId);
    await page.evaluate(()=>window.wattzunFixtureCall.question());
    assert.equal(await page.evaluate(()=>window.wattzunFixtureRequests.filter(request=>request.url==='/api/wattzun/workflows').length),0);
    const voice=await page.evaluate(()=>window.wattzunFixtureRequests.filter(request=>request.url==='/api/wattzun/voice').at(-1));
    assert.deepEqual(voice.body.workReference,{kind:'trade_job',recordId:'job-other'});
    assert.equal(Object.hasOwn(voice.body,'workflowReviewId'),false);assert.equal(Object.hasOwn(voice.body,'workflowProposal'),false);
    assert.equal(await dialog.getByText(workflowReceipt.message,{exact:true}).count(),0);
    assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureCounters),{started:1,hungUp:0,disposed:0});
    assert.deepEqual(errors,[]);await page.close();
  }finally{await browser.close();}
});

test('a different review approval cannot execute the current workflow and a correct retry preserves the same call',{skip:!browserPath&&'No installed browser for exact workflow approval boundaries'},async()=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try{
    const page=await contextPage(browser,390),errors=[];page.on('pageerror',error=>errors.push(error.message));
    const dialog=page.getByRole('dialog',{name:'Wattzun',exact:true});
    await page.evaluate(({operation,review,receipt})=>{
      window.wattzunFixtureVoiceReply={kind:'clarification',message:'Review this invoice reminder.',questions:[],links:[],action:operation,workflow:review};
      window.wattzunFixtureExecutedWorkflow={state:'complete',receipt};
    },{operation:workflowOperation,review:workflowReview,receipt:workflowReceipt});
    await dialog.getByRole('button',{name:'Call Wattzun',exact:true}).click();await page.evaluate(()=>window.wattzunFixtureCall.question());
    await dialog.getByRole('button',{name:'Send text',exact:true}).waitFor();
    await page.evaluate(()=>{window.wattzunFixtureRequestSummary='yes send it';window.wattzunFixtureVoiceReply={kind:'answer',message:'Send it.',questions:[],links:[],action:{kind:'confirm_workflow',reviewId:'different-review-123456'}};});
    await page.evaluate(()=>window.wattzunFixtureCall.question());await dialog.getByText('Still connected',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.wattzunFixtureRequests.filter(request=>request.url==='/api/wattzun/workflows').length),0);
    await page.evaluate(id=>{window.wattzunFixtureVoiceReply.action.reviewId=id;window.wattzunFixtureCall.resume();},workflowReview.reviewId);
    await page.evaluate(()=>window.wattzunFixtureCall.question());
    await dialog.getByRole('log',{name:'Conversation with Wattzun'}).getByText(workflowReceipt.message,{exact:true}).first().waitFor({state:'attached'});
    const executions=await page.evaluate(()=>window.wattzunFixtureRequests.filter(request=>request.url==='/api/wattzun/workflows'));
    assert.equal(executions.length,1);assert.equal(executions[0].body.reviewId,workflowReview.reviewId);
    assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureCounters),{started:1,hungUp:0,disposed:0});
    assert.deepEqual(errors,[]);await page.close();
  }finally{await browser.close();}
});

test('a failed receipt narration retains the actual saved outcome in follow-up history and never repeats the send',{skip:!browserPath&&'No installed browser for completed workflow speech failures'},async()=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try{
    const page=await contextPage(browser,390),errors=[];page.on('pageerror',error=>errors.push(error.message));
    const dialog=page.getByRole('dialog',{name:'Wattzun',exact:true});
    await page.evaluate(({operation,review,receipt})=>{
      window.wattzunFixtureVoiceReply={kind:'clarification',message:'Review this invoice reminder.',questions:[],links:[],action:operation,workflow:review};
      window.wattzunFixtureExecutedWorkflow={state:'complete',receipt};
    },{operation:workflowOperation,review:workflowReview,receipt:workflowReceipt});
    await dialog.getByRole('button',{name:'Call Wattzun',exact:true}).click();await page.evaluate(()=>window.wattzunFixtureCall.question());
    await dialog.getByRole('button',{name:'Send text',exact:true}).waitFor();
    await page.evaluate(id=>{
      window.wattzunFixtureRequestSummary='yes send it';window.wattzunFixtureVoiceReply={kind:'answer',message:'Send it.',questions:[],links:[],action:{kind:'confirm_workflow',reviewId:id}};
      window.wattzunFixtureFailures={'/api/wattzun/workflows/speech':{status:503,message:'Receipt narration is temporarily unavailable.'}};
    },workflowReview.reviewId);
    await page.evaluate(()=>window.wattzunFixtureCall.question());await dialog.getByText('Still connected',{exact:true}).waitFor();
    await dialog.getByRole('log',{name:'Conversation with Wattzun'}).getByText(workflowReceipt.message,{exact:true}).first().waitFor({state:'attached'});
    await page.evaluate(()=>{
      window.wattzunFixtureFailures={};window.wattzunFixtureRequestSummary='What should I do next?';
      window.wattzunFixtureVoiceReply={kind:'answer',message:'You can continue with your next task.',questions:[],links:[]};window.wattzunFixtureCall.resume();
    });
    await page.evaluate(()=>window.wattzunFixtureCall.question());
    const requests=await page.evaluate(()=>window.wattzunFixtureRequests);
    assert.equal(requests.filter(request=>request.url==='/api/wattzun/workflows').length,1);
    const followup=requests.filter(request=>request.url==='/api/wattzun/voice').at(-1);
    assert.match(JSON.stringify(followup.body.history),/accepted by the SMS provider\. Delivery is not yet confirmed/);
    assert.equal(Object.hasOwn(followup.body,'workflowReviewId'),false);assert.equal(Object.hasOwn(followup.body,'workflowProposal'),false);
    assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureCounters),{started:1,hungUp:0,disposed:0});
    assert.deepEqual(errors,[]);await page.close();
  }finally{await browser.close();}
});

test('form voice UI wiring preserves selected context through two reviewed saves and emits exact editor refresh receipts',{skip:!browserPath&&'No installed browser for form voice UI wiring'},async()=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try{
    const page=await contextPage(browser,390),errors=[];page.on('pageerror',error=>errors.push(error.message));
    const dialog=page.getByRole('dialog',{name:'Wattzun',exact:true});
    const reference={kind:'trade_form',formKind:'work_pack',recordId:'pack-original-revision',jobId:'job-john'};
    const savedDetail={portal:'trade',scopeId:'synthetic-business',formKind:'work_pack',formId:reference.recordId,jobId:reference.jobId};
    const href='/direct-trade/dashboard?workspace=work&jobId=job-john&jobTab=files';
    await page.evaluate(reference=>void window.wattzunFixtureOpen({userUid:'synthetic-user',portal:'trade',scopeId:'synthetic-business',mode:'message',workReference:reference}),reference);
    await dialog.getByRole('region',{name:'Selected work',exact:true}).waitFor();
    await dialog.getByRole('button',{name:'Call Wattzun',exact:true}).click();await dialog.getByText('Listening',{exact:true}).waitFor();
    await page.evaluate(()=>{
      window.wattzunFixtureRequestSummary='Help me fill this selected form, one question at a time.';
      window.wattzunFixtureVoiceReply={kind:'clarification',message:'Let’s work through this form.',questions:['What is the installed model?'],links:[]};
    });
    await page.evaluate(()=>window.wattzunFixtureCall.question());
    await dialog.getByText('What is the installed model?',{exact:true}).waitFor({state:'attached'});
    assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureFormNotifications),[]);
    const reviewIds=[];
    for(const [index,answer,nextQuestion] of [
      [1,{fieldKey:'installed_model',value:'Synthetic model 42'},'What is the serial number?'],
      [2,{fieldKey:'serial_number',value:'SYNTHETIC-0088'},'What is the installation date?'],
    ]){
      const reviewId=`form-review-number-${index}-123456`;reviewIds.push(reviewId);
      const operation={kind:'fill_form',jobQuery:'',jobId:reference.jobId,formKind:reference.formKind,formId:reference.recordId,answers:[answer]};
      const review={state:'review',reviewId,expiresAt:'2026-10-07T23:59:00Z',kind:'fill_form',heading:'Save draft form answers',
        summary:'Save one supplied answer in the synthetic activity form. The form stays a draft.',confirmationLabel:'Save form answers',
        lines:[{label:index===1?'Installed model':'Serial number',value:answer.value}],href};
      const receipt={kind:'fill_form',id:`pack-saved-revision-${index+1}`,label:'Draft form answers saved',href,status:'saved',
        message:`Your draft answers are saved in the synthetic activity form. Next question: ${nextQuestion}`};
      await page.evaluate(({operation,review,receipt,answer})=>{
        window.wattzunFixtureRequestSummary='The user supplied '+answer.value;
        window.wattzunFixtureVoiceReply={kind:'clarification',message:'Review the answer before I save it.',questions:['Shall I save this answer?'],links:[],action:operation,workflow:review};
        window.wattzunFixtureExecutedWorkflow={state:'complete',receipt};
      },{operation,review,receipt,answer});
      await page.evaluate(()=>window.wattzunFixtureCall.question());
      const currentReview=dialog.getByRole('region',{name:'Review Wattzun workflow',exact:true});
      await currentReview.getByText(answer.value,{exact:true}).waitFor();
      assert.equal(await page.evaluate(()=>window.wattzunFixtureFormNotifications.length),index-1,'Preparing an answer never refreshes or claims a saved record');
      const prepareTurn=await page.evaluate(()=>window.wattzunFixtureRequests.filter(item=>item.url==='/api/wattzun/voice').at(-1));
      assert.deepEqual(prepareTurn.body.workReference,reference);
      assert.equal(Object.hasOwn(prepareTurn.body,'workflowReviewId'),false,'A previous completed form save is not reused as an active review');
      await page.evaluate(reviewId=>{
        window.wattzunFixtureRequestSummary='yes save these answers';
        window.wattzunFixtureVoiceReply={kind:'answer',message:'I will submit the reviewed answers now.',questions:[],links:[],action:{kind:'confirm_workflow',reviewId}};
      },reviewId);
      await page.evaluate(()=>window.wattzunFixtureCall.question());
      await dialog.getByRole('log',{name:'Conversation with Wattzun'}).getByText(receipt.message,{exact:true}).last().waitFor({state:'attached'});
      assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureFormNotifications),Array.from({length:index},()=>savedDetail),
        'Each completion refreshes the original selected form, even when canonical save returns a new work-pack revision ID');
      const delivered=await page.evaluate(()=>window.wattzunFixtureDeliveredReplies.at(-1));
      assert.equal(delivered.message,receipt.message,'The real voice callback receives the verified completion and its next question');
      assert.deepEqual(delivered.workContext.reference,reference);
      assert.equal(delivered.workflow.receipt.id,receipt.id);
      assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureCounters),{started:1,hungUp:0,disposed:0});
    }
    const requests=await page.evaluate(()=>window.wattzunFixtureRequests);
    const executions=requests.filter(item=>item.url==='/api/wattzun/workflows');
    assert.equal(executions.length,2);assert.deepEqual(executions.map(item=>item.body.reviewId),reviewIds);
    assert.ok(executions.every(item=>item.body.stage==='execute'&&item.body.reviewed===true&&item.scope==='synthetic-business'));
    assert.notEqual(executions[0].body.requestId,executions[1].body.requestId);
    const speech=requests.filter(item=>item.url==='/api/wattzun/workflows/speech');
    assert.deepEqual(speech.map(item=>item.body.workflowReviewId),reviewIds);
    assert.ok(speech.every(item=>!Object.hasOwn(item.body,'message')));
    const voice=requests.filter(item=>item.url==='/api/wattzun/voice');assert.equal(voice.length,5);
    assert.ok(voice.every(item=>JSON.stringify(item.body.workReference)===JSON.stringify(reference)));
    assert.match(JSON.stringify(voice[3].body.history),/Next question: What is the serial number/);
    assert.deepEqual(voice.filter(item=>item.body.workflowReviewId).map(item=>item.body.workflowReviewId),reviewIds);
    await dialog.getByRole('button',{name:'Hang up',exact:true}).click();
    assert.deepEqual(errors,[]);await page.close();
  }finally{await browser.close();}
});

test('a lost form-save acknowledgement recovers through the next voice reply and clears the old review',{skip:!browserPath&&'No installed browser for form receipt recovery'},async()=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try{
    const page=await contextPage(browser,390),errors=[];page.on('pageerror',error=>errors.push(error.message));
    const dialog=page.getByRole('dialog',{name:'Wattzun',exact:true});
    const operation={kind:'fill_form',jobQuery:'',jobId:'job-john',formKind:'job_form',formId:'form-123',answers:[{fieldKey:'notes',value:'Side gate'}]};
    const review={...workflowReview,kind:'fill_form',heading:'Save draft form answers',confirmationLabel:'Save form answers',preview:undefined};
    const receipt={kind:'fill_form',id:'form-123',status:'saved',label:'Draft form answers saved',href:'/direct-trade/dashboard?workspace=work&jobId=job-john&jobTab=files',message:'Your draft answers are saved. Next question: What is the installation date?'};
    await page.evaluate(({operation,review})=>{
      window.wattzunFixtureVoiceReply={kind:'clarification',message:'Review this answer.',questions:[],links:[],action:operation,workflow:review};
    },{operation,review});
    await dialog.getByRole('button',{name:'Call Wattzun',exact:true}).click();await page.evaluate(()=>window.wattzunFixtureCall.question());
    await dialog.getByRole('button',{name:'Save form answers',exact:true}).waitFor();
    await page.evaluate(reviewId=>{
      window.wattzunFixtureRequestSummary='yes save these answers';
      window.wattzunFixtureVoiceReply={kind:'answer',message:'Saving.',questions:[],links:[],action:{kind:'confirm_workflow',reviewId}};
      window.wattzunFixtureFailures={'/api/wattzun/workflows':{status:503,message:'The save acknowledgement was lost.'}};
    },review.reviewId);
    await page.evaluate(()=>window.wattzunFixtureCall.question());await dialog.getByText('Still connected',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureFormNotifications),[]);
    await page.evaluate(receipt=>{
      window.wattzunFixtureFailures={};window.wattzunFixtureRequestSummary='Did that save?';
      window.wattzunFixtureVoiceReply={kind:'answer',message:receipt.message,questions:[],links:[],action:null,workflow:{state:'complete',receipt}};
      window.wattzunFixtureCall.resume();
    },receipt);
    await page.evaluate(()=>window.wattzunFixtureCall.question());
    await dialog.getByRole('log',{name:'Conversation with Wattzun'}).getByText(receipt.message,{exact:true}).last().waitFor({state:'attached'});
    assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureFormNotifications),[{portal:'trade',scopeId:'synthetic-business',formKind:'job_form',formId:'form-123',jobId:'job-john'}]);
    await page.evaluate(()=>{window.wattzunFixtureVoiceReply={kind:'answer',message:'Let’s continue.',questions:[],links:[]};});
    await page.evaluate(()=>window.wattzunFixtureCall.question());
    const requests=await page.evaluate(()=>window.wattzunFixtureRequests);
    assert.equal(requests.filter(item=>item.url==='/api/wattzun/workflows').length,1);
    assert.equal(Object.hasOwn(requests.filter(item=>item.url==='/api/wattzun/voice').at(-1).body,'workflowReviewId'),false);
    assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureCounters),{started:1,hungUp:0,disposed:0});
    assert.deepEqual(errors,[]);await page.close();
  }finally{await browser.close();}
});

test('structured spoken workspace navigation opens the destination and docks the same call in each portal',{skip:!browserPath&&'No installed browser for voice navigation UI wiring'},async t=>{
  const browser=await chromium.launch({executablePath:browserPath,headless:true, args: ['--disable-gpu'] });
  try{
    for(const [portal,destinationId,expectedPath,expectedWorkspace] of [
      ['trade','trade_schedule','/direct-trade/team','schedule'],
      ['council','council_connect','/council','connect'],
      ['creditex','creditex_audits','/creditex/compliance','cases'],
      ['creditex','creditex_findings','/creditex/compliance','operations'],
    ])await t.test(portal,async()=>{
      const page=await contextPage(browser,390,portal),errors=[];page.on('pageerror',error=>errors.push(error.message));
      const dialog=page.getByRole('dialog',{name:'Wattzun',exact:true});
      await dialog.getByRole('button',{name:'Call Wattzun',exact:true}).click();await dialog.getByText('Listening',{exact:true}).waitFor();
      await page.evaluate(destinationId=>{
        window.wattzunFixtureRequestSummary='Open the requested workspace.';
        window.wattzunFixtureVoiceReply={kind:'answer',message:'Opening that workspace.',questions:[],links:[],action:{kind:'open_workspace',destinationId}};
      },destinationId);
      await page.evaluate(()=>window.wattzunFixtureCall.question());
      await page.getByRole('region',{name:'Wattzun call',exact:true}).waitFor();
      assert.equal(new URL(page.url()).pathname,expectedPath);assert.equal(new URL(page.url()).searchParams.get('workspace'),expectedWorkspace);
      assert.equal(await dialog.count(),0,'Navigation leaves the destination visible without an assistant modal covering it');
      assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureCounters),{started:1,hungUp:0,disposed:0});
      assert.equal(await page.evaluate(()=>window.wattzunFixtureRequests.some(item=>item.url==='/api/wattzun/workflows')),false);
      await page.getByRole('button',{name:'Open Wattzun',exact:true}).click();await dialog.waitFor();
      await page.evaluate(()=>{window.wattzunFixtureVoiceReply={kind:'answer',message:'I am ready to continue in this workspace.',questions:[],links:[]};});
      await page.evaluate(()=>window.wattzunFixtureCall.question());await dialog.getByText('I am ready to continue in this workspace.',{exact:true}).waitFor({state:'attached'});
      assert.deepEqual(await page.evaluate(()=>window.wattzunFixtureCounters),{started:1,hungUp:0,disposed:0});
      await dialog.getByRole('button',{name:'Hang up',exact:true}).click();assert.deepEqual(errors,[]);await page.close();
    });
  }finally{await browser.close();}
});
