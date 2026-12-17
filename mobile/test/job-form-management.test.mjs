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
    useCallback: fn => fn, useMemo: fn => fn(),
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
    if(init.method==='PATCH'){edits.push(JSON.parse(init.body));return {ok:true};}
    assert.match(path,/mode=revision.*formId=a&version=1/);
    return {form:{id:'a',amendmentNumber:1,answers:{model:'first'}}};
  });
  let returned=0;
  const props={form,workOrderId:job.id,online:true,canManage:true,entry:{key:'business:a',amendmentNumber:1},
    onBack:()=>returned++,children:(current,revising,save)=>({current,revising,save})};
  h.render('CompletedJobForm',props);await flush();
  const tree=h.render('CompletedJobForm',props);
  tree.props.children[0].props.children[2].props.onPress();
  const editor=h.render('CompletedJobForm',props).props.children[1];
  assert.equal(editor.current.answers.model,'first');
  assert.equal(editor.revising,true);
  await editor.save({model:'second'});
  assert.deepEqual(edits,[{action:'revise',workOrderId:job.id,formKey:'business:a',version:1,answers:{model:'second'}}]);
  assert.equal(returned,1);
  assert.equal(form.answers.model,'original');
});
