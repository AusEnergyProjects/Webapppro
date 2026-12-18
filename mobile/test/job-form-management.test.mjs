import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const code = ts.transpileModule(fs.readFileSync(new URL('../src/components/job-form-management.tsx', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 }}).outputText;
const flush = () => new Promise(resolve => setImmediate(resolve));

function screen(request) {
  const state = [], effects = [], queue = [], alerts = [];
  let cursor = 0;
  const react = {
    useCallback: fn => fn, useMemo: fn => fn(), useRef(initial) {
      const i = cursor++;
      return state[i] ??= {current: initial};
    },
    useState(initial) {
      const i = cursor++;
      if (!(i in state)) state[i] = initial;
      return [state[i], value => { state[i] = typeof value === 'function' ? value(state[i]) : value; }];
    },
    useEffect(fn, deps) {
      const i = cursor++;
      if (!effects[i] || deps.some((d,n) => d !== effects[i].deps[n])) {
        effects[i]?.cleanup?.();
        queue.push(() => { effects[i] = {deps, cleanup:fn()}; });
      }
    },
  };
  const jsx = (type, props) => ({type,props});
  const imports = {
    react, 'react/jsx-runtime': {jsx,jsxs:jsx}, 'expo-file-system':{},'expo-crypto':{},
    'react-native': {StyleSheet:{create:value=>value},Alert:{alert:(...args)=>alerts.push(args)},AppState:{addEventListener:()=>({remove(){}})}},
    '@/lib/use-business-api':{useBusinessApi:()=>request}, '@/lib/theme':{colours:{},spacing:{}},
    '@/providers/app-provider':{useApp:()=>({user:{localOwnerKey:'test'}})}, '@/lib/api':{}, './field-button':{FieldButton:'button'},
  };
  const exports = {};
  Function('require','exports',code)(id=>{assert.ok(id in imports,id);return imports[id];},exports);
  return { alerts,render(name,...args) {
    cursor=0;
    const result = exports[name](...args);
    while(queue.length) queue.shift()();
    return result;
  }};
}

const job = {id:'job',forms:[{id:'a'},{id:'b'}],rentalInspection:{id:'inspection'}};
const item = {key:'rental:module',removalKey:'rental:inspection',removed:false};
test('one index request supplies a job and its removed forms, restore keeps the same rental modules',async()=>{
  let removed=false;
  const calls=[];
  const h=screen(async (path,init)=>{
    calls.push(path);
    if(init.method==='PATCH'){
      const body=JSON.parse(init.body);
      assert.equal(body.formKey,item.removalKey);
      assert.equal(body.workOrderId,job.id);
      removed=body.action==='remove';
      return {ok:true};
    }
    return {forms:[{...item,removed},{...item,key:'rental:second',removed}],workOrderId:job.id,canManage:true};
  });
  const draw=()=>h.render('useJobForms',job,true,true);
  draw(); await flush();
  let view=draw();
  assert.deepEqual(calls,['/api/trade-job-forms?mode=index&workOrderId=job']);
  await view.change(item);
  view=draw();
  assert.equal(view.visible.rentalInspection,undefined);
  assert.equal(view.index.forms.every(row=>row.removed),true);
  assert.deepEqual(view.visible.forms,job.forms);
  await flush();
  view=draw();
  await view.change(view.index.forms[0]);
  assert.equal(draw().visible.rentalInspection.id,'inspection');
  assert.equal(job.rentalInspection.id,'inspection');
});
test('a wrong job response, network failure or read-only access cannot remove a local draft',async()=>{
  for(const data of [{workOrderId:'wrong',forms:[item],canManage:true},{workOrderId:job.id,forms:[item],canManage:false},null]){
    const h=screen(async (_path,init)=>{assert.equal(init.method,undefined);if(!data)throw Error('Disconnected');return data;});
    const draw=()=>h.render('useJobForms',job,true,true);
    draw();await flush();const view=draw();
    assert.equal(view.visible,job);
    await assert.rejects(view.change(item),/Reconnect/);
    if(!data || data.workOrderId!=='job') assert.ok(view.error);
  }
});
test('a completed business revision edits the retained version and submits a new report without overwriting the old answers',async()=>{
  const edits=[];
  const form={id:'a',answers:{model:'original'}};
  const h=screen(async (path,init)=>{
    if(init.method==='PATCH'){edits.push(JSON.parse(init.body));return {ok:true, delivery:{status:'accepted'}};}
    assert.match(path,/mode=revision.*formId=a&version=1/);
    return {form:{id:'a',amendmentNumber:1,answers:{model:'first'}}};
  });
  let returned=0;
  const props={form,workOrderId:job.id,online:true,canManage:true,recipient:'client@example.test',entry:{key:'business:a',amendmentNumber:1},
    onBack:()=>returned++,children:(current,revising,save)=>({current,revising,save})};
  h.render('CompletedJobForm',props);await flush();
  const tree=h.render('CompletedJobForm',props);
  const edit = tree.props.children[0].props.children[0];
  assert.equal(edit.props.children.join(''),'Edit V2');
  edit.props.onPress();
  const editor=h.render('CompletedJobForm',props).props.children[1];
  assert.equal(editor.current.answers.model,'first');
  assert.equal(editor.revising,true);
  const submission = editor.save({model:'second'});
  assert.equal(h.alerts.at(-1)[0],'Resubmit V3?');
  h.alerts.at(-1)[2].find(action=>action.text==='Save and email').onPress();
  await submission;
  assert.deepEqual(edits,[{action:'revise',workOrderId:job.id,formKey:'business:a',version:1,answers:{model:'second'},expectedRecipientEmail:'client@example.test'}]);
  assert.equal(returned,1);
  assert.equal(form.answers.model,'original');
});

test('a missing business recipient blocks editing until access and customer details are checked', () => {
  const h=screen(async ()=>assert.fail('No write without a confirmed recipient'));
  const panel=h.render('CompletedJobForm',{form:{id:'a',answers:{}},workOrderId:job.id,online:true,canManage:true,
    entry:{key:'business:a',amendmentNumber:0},children:()=>null});
  assert.equal(panel.props.children[0].props.children[0].props.disabled,true);
});

test('business email lookup is requested only while a completed report is open and never leaks into a different job', async () => {
  const calls=[];
  const h=screen(async path => {
    calls.push(path);
    return {workOrderId:job.id,forms:[item],canManage:true,...path.includes('includeReportRecipient=1') && {businessReportRecipient:'client@example.test'}};
  });
  const draw=(open,current=job)=>h.render('useJobForms',current,true,true,open);
  draw(false);await flush();
  assert.equal(draw(false).index.businessReportRecipient,undefined);
  assert.equal(draw(true).reportReady,false);
  await flush();
  assert.equal(draw(true).index.businessReportRecipient,'client@example.test');
  assert.equal(draw(true).reportReady,true);
  assert.equal(draw(false).reportReady,false);
  assert.equal(draw(true,{...job,id:'other'}).index,undefined);
  assert.deepEqual(calls.slice(0,2),['/api/trade-job-forms?mode=index&workOrderId=job','/api/trade-job-forms?mode=index&workOrderId=job&includeReportRecipient=1']);
});

test('saving with email confirms the recipient and retries only V2 delivery without creating V3', async () => {
  const calls=[];
  const h=screen(async (_path,init,_identity,options) => {
    assert.equal(options.operation,'report');
    const body=JSON.parse(init.body); calls.push(body);
    return {ok:true,delivery:body.action==='revise'?{status:'failed',message:'No mail sent'}:{status:'accepted',message:'Accepted'}};
  });
  const recipient='client@example.test',entry={key:'business:a',amendmentNumber:0};
  let returned=0;
  const props={form:{id:'a',answers:{model:'old'}},workOrderId:job.id,online:true,canManage:true,entry,recipient,
    onBack:()=>returned++,children:(current,revising,save,busy,version)=>({current,revising,save,busy,version})};
  const draw=()=>h.render('CompletedJobForm',props);
  const choose=text=>h.alerts.at(-1)[2].find(action=>action.text===text).onPress();
  draw().props.children[0].props.children[0].props.onPress();
  const editor=draw().props.children[1];
  assert.equal(editor.version,2);
  const save=editor.save({model:'new'});
  await editor.save({model:'duplicate'});
  assert.equal(h.alerts.length,1);
  assert.equal(h.alerts[0][0],'Resubmit V2?');
  assert.deepEqual(h.alerts[0][2].map(action => action.text), ['Cancel', 'Save and email']);
  assert.match(h.alerts[0][1],/client@example.test/);
  assert.equal(calls.length,0);
  choose('Save and email');await save;
  assert.equal(returned,0);
  const result=draw().props.children;
  assert.equal(result[0].props.children.join(''),'V2 saved');
  assert.equal(result[1].props.children,'No mail sent');
  result[2].props.onPress();
  choose('Email PDF');await flush();
  assert.deepEqual(calls,[
    {action:'revise',workOrderId:'job',formKey:entry.key,version:0,answers:{model:'new'},expectedRecipientEmail:recipient},
    {action:'email_revision',workOrderId:'job',formKey:entry.key,version:1,expectedRecipientEmail:recipient},
  ]);
  assert.equal(returned,1);
});

test('cancelling preserves the V2 draft and a competing version cannot be silently overwritten', async () => {
  let writes=0;
  const h=screen(async (_path,init)=>{
    if(init.method==='PATCH')writes++;
    return {form:{id:'a',amendmentNumber:1,answers:{model:'theirs'}}};
  });
  const props={form:{id:'a',answers:{model:'old'}},workOrderId:job.id,online:true,canManage:true,
    entry:{key:'business:a',amendmentNumber:0},recipient:'client@example.test',
    onBack:()=>assert.fail('should stay in the editor'),children:(current,revising,save,busy,version)=>({current,revising,save,busy,version})};
  const draw=()=>h.render('CompletedJobForm',props);
  draw().props.children[0].props.children[0].props.onPress();
  const save=draw().props.children[1].save({model:'mine'});
  h.alerts.at(-1)[2].find(item=>item.text==='Cancel').onPress();
  await save;
  assert.equal(draw().props.children[1].revising,true);
  props.entry={...props.entry,amendmentNumber:1};
  draw(); await flush();
  const editor=draw().props.children[1];
  assert.equal(editor.current.answers.model,'old');
  assert.equal(editor.version,2);
  await assert.rejects(editor.save({model:'mine'}),/newer version/);
  assert.equal(writes,0);
});
