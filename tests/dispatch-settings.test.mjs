/** Model-provider and system-snapshot integration through the shipped modules. */
import assert from 'node:assert/strict';
import test from 'node:test';
import {harness,clone,engine} from '../app/tests/dynamic-harness.mjs';

const KEY='dali-system-snapshot-v1';
const MODEL_KEY='dali-model-provider-v1';
const setup=()=>harness({benchmark:true,dispatch:true,manualTimers:true});
const modelConfig={id:'external',baseUrl:'https://models.example/v1',path:'/chat/completions',model:'configured-grid-model',apiKey:'private-test-model-key',format:'json_object'};
const snapshot=()=>({observed_at:'2026-12-02T09:00:00Z',records:[
  {entity_id:'B3',field:'PD',value:8.5,unit:'MW'},
  {entity_id:'G1',field:'PG',value:12,unit:'MW'},
  {entity_id:'L1',field:'RATE_A',value:160,unit:'A'}
]});
const businessState=({s,P})=>JSON.stringify({case:P.case,revision:s.revision,prompt:s.prompt,draft:s.draft,compiled:s.compiled,active:s.active,result:s.result,modelResult:s.modelResult});

test('model configuration defaults to the built-in provider and rejects unavailable or unsafe choices',()=>{
  const {P,storage}=setup();
  assert.equal(P.modelSettings.current().id,'builtin');
  assert.match(P.views['model-config'](),/<input[^>]+value="test"[^>]+disabled/);
  assert.doesNotMatch(P.views['model-config'](),/展示节奏|阅读停留|sc-pace-|presentation-config-/);
  assert.equal(P.presentationSettings,undefined);
  assert.equal(P.actions['presentation-config-save'],undefined);assert.equal(P.actions['presentation-config-reset'],undefined);
  assert.throws(()=>P.modelSettings.save({id:'test'}),/暂不可用/);
  assert.equal(P.modelSettings.current().id,'builtin');assert.equal(storage.has(MODEL_KEY),false);
  for(const value of [
    {...modelConfig,baseUrl:'https://user:pass@models.example'},
    {...modelConfig,baseUrl:'https://models.example/?key=private'},
    {...modelConfig,path:'//other.example/path'},
    {...modelConfig,path:'/../secrets'},
    {...modelConfig,model:''},
    {...modelConfig,apiKey:'key\nInjected: value'}
  ]) assert.throws(()=>P.modelSettings.save(value));
  assert.equal(P.modelSettings.current().id,'builtin');assert.equal(storage.has(MODEL_KEY),false);
});

test('a saved external model is really called and its returned specification is compiled before acceptance',async()=>{
  const env=setup(),{P,records,storage}=env;
  const prompt='将母线B3的有功负荷提高12%，保持模型结构不变。';
  const returned=engine({operation:'analyze',prompt});returned.conditions.forEach(row=>{row.confirmed=true;});
  const calls=[];P.llm=async(...args)=>{calls.push(args);return {spec:clone(returned)};};
  P.modelSettings.save(modelConfig);
  const accepted=await P.api('/api/analyze',{prompt});
  assert.equal(calls.length,1);assert.equal(calls[0][0],'primary');
  assert.equal(calls[0][1].prompt,prompt);assert.equal(calls[0][2],P.schema);
  assert.equal(P.config.primary.model,modelConfig.model);assert.equal(P.keys.primary,modelConfig.apiKey);
  assert.equal(storage.get(MODEL_KEY),'external');
  assert.ok(!JSON.stringify([...storage]).includes(modelConfig.apiKey),'API keys stay in session memory');
  assert.equal(records.compile.length,1,'External output must use the existing compiler');
  assert.ok(records.compile[0].conditions.every(row=>row.confirmed===false));
  assert.equal(accepted.level,'L-Bas');assert.equal(accepted.case_id,'DALI905');
  assert.equal(accepted.delta_pi.find(row=>row.entity_id==='B3').value,1.12);
  P.modelSettings.save({id:'builtin'});
  await P.api('/api/analyze',{prompt});assert.equal(calls.length,1,'Switching back restores the built-in path');
});

test('external model responses with a legacy level or unknown equipment fail without a successful draft',async()=>{
  const {P,records}=setup();P.modelSettings.save(modelConfig);
  const prompt='将母线B3的有功负荷提高12%，保持模型结构不变。';
  const spec=engine({operation:'analyze',prompt});
  for(const mutate of [value=>{value.level='L3';},value=>{value.conditions[0].objects=['B999999'];}]) {
    const invalid=clone(spec);mutate(invalid);P.llm=async()=>invalid;
    await assert.rejects(P.api('/api/analyze',{prompt}),/规格|对象|L-Bas/);
  }
  assert.equal(records.compile.length,0,'Obvious schema errors are rejected before compiler work');
  const invalid=clone(spec);invalid.delta_pi[0].entity_id='B999999';P.llm=async()=>invalid;
  await assert.rejects(P.api('/api/analyze',{prompt}));
});

test('external type aliases are canonicalized before compilation without changing numerical fields',async()=>{
  const {P,records}=setup();P.modelSettings.save(modelConfig);
  const prompt='将母线B3的有功负荷提高12%，保持模型结构不变。';
  const spec=engine({operation:'analyze',prompt}),returned=clone(spec);returned.level=' L-Base ';
  P.llm=async()=>({spec:returned});const accepted=await P.api('/api/analyze',{prompt});
  assert.equal(accepted.level,'L-Bas');assert.equal(records.compile.at(-1).level,'L-Bas');
  assert.deepEqual(clone(accepted.delta_pi),spec.delta_pi);assert.deepEqual(clone(accepted.R),spec.R);
  assert.equal(returned.level,' L-Base ','Boundary normalization does not mutate the provider response');
});

test('external model format, system and equipment errors are not mislabeled as unsupported types',async()=>{
  const {P}=setup();P.modelSettings.save(modelConfig);
  const prompt='将母线B3的有功负荷提高12%，保持模型结构不变。',spec=engine({operation:'analyze',prompt});
  for(const [mutate,pattern] of [
    [value=>{value.schema_version='1.0';},/规格版本/],
    [value=>{value.case_id='OTHER';},/系统数据/],
    [value=>{value.data_sha256='wrong';},/系统数据/],
    [value=>{value.conditions={};},/结构不完整/],
    [value=>{value.conditions[0].objects=['B999999'];},/对象|设备编号/]
  ]){
    const value=clone(spec);mutate(value);P.llm=async()=>value;
    await assert.rejects(P.api('/api/analyze',{prompt}),error=>{assert.match(error.message,pattern);assert.doesNotMatch(error.message,/仅支持 L-Bas/);return true;});
  }
});

test('JSON import previews then commits, persists and exports a separate snapshot without changing the model',async()=>{
  const env=setup(),{P,s,storage,records}=env,D=P.systemData;
  await P.dispatch.autoDispatch(P.benchmark.task('Q2').prompt);const before=businessState(env);
  const prepared=await D.importText(JSON.stringify(snapshot()),'运行快照.json');
  assert.equal(D.current(),null);assert.equal(storage.has(KEY),false);assert.equal(D.ui.pending.records.length,3);
  assert.match(prepared.fingerprint,/^[a-f0-9]{64}$/);assert.equal(prepared.base_data_sha256,P.case.sha256);
  assert.deepEqual(clone(D.summary(prepared)),{records:3,buses:1,generators:1,branches:1});
  const committed=D.commit();assert.equal(D.ui.pending,null);assert.deepEqual(clone(D.current()),clone(committed));
  assert.equal(JSON.parse(storage.get(KEY)).fingerprint,prepared.fingerprint);
  committed.records[0].value=999;assert.notEqual(D.current().records[0].value,999,'Callers cannot mutate stored snapshot through a returned object');
  await P.actions['system-data-export']();
  assert.equal(records.downloads.at(-1).name,'系统数据快照.json');assert.deepEqual(clone(records.downloads.at(-1).value),clone(D.current()));
  const second=setup();second.storage.set(KEY,storage.get(KEY));
  assert.deepEqual(clone(second.P.systemData.current()),clone(D.current()),'The snapshot is read from persistent browser storage');
  assert.equal(businessState(env),before);assert.equal(P.dispatch.currentResult(),s.result);
});

test('CSV accepts canonical measurements and rejects invalid records atomically without replacing saved data',async()=>{
  const env=setup(),D=env.P.systemData;await D.importText(JSON.stringify(snapshot()),'before.json');D.commit();
  const before=JSON.stringify(D.current()),saved=env.storage.get(KEY);
  const bad=[
    'entity_id,field,value,unit\nB999999,PD,2,MW',
    'entity_id,field,value,unit\nB3,PD,2,MW\nB3,PD,3,MW',
    'entity_id,field,value,unit\nB3,PD,2,kW',
    'entity_id,field,value,unit\nB3,PD,NaN,MW',
    'entity_id,field,value,unit\nB3,PD,Infinity,MW',
    'entity_id,field,value,unit\nB3,PD,,MW',
    'entity_id,field,value,unit\nG1,GEN_STATUS,2,binary',
    'entity_id,field,value,unit\nB3,VMIN,1.1,p.u.\nB3,VMAX,1.0,p.u.',
    'entity_id,field,value,unit\nG1,PMIN,12,MW\nG1,PMAX,10,MW',
    'entity_id,field,value,unit\nL1,RATE_A,-1,A',
    'entity_id,field,value,unit\nB3,PD,2,MW,extra'
  ];
  for(const text of bad) {
    await assert.rejects(D.importText(text,'bad.csv'));
    assert.equal(JSON.stringify(D.current()),before);assert.equal(env.storage.get(KEY),saved);assert.equal(D.ui.pending,null);
  }
  const prepared=await D.importText('\uFEFFentity_id,field,value,unit,timestamp\r\n"B3","PD","9.25","MW","2026-12-02T09:00:00Z"\r\nG1,PG,13,MW,2026-12-02T09:00:00Z\r\n','readings.csv');
  assert.equal(prepared.records[0].value,9.25);assert.equal(prepared.records.length,2);
  assert.equal(prepared.observed_at,'2026-12-02T09:00:00.000Z');assert.equal(JSON.stringify(D.current()),before);
  D.discard();assert.equal(D.ui.pending,null);assert.equal(JSON.stringify(D.current()),before);
});

test('JSON values must be finite scalar measurements and keep system, unit and time identity',async()=>{
  const {P}=setup(),D=P.systemData;
  for(const value of [null,true,[],[5],{},'','NaN','Infinity',1e13]) {
    const invalid=snapshot();invalid.records[0].value=value;
    await assert.rejects(D.importText(JSON.stringify(invalid),'bad.json'),undefined,'Invalid scalar: '+JSON.stringify(value));
  }
  for(const mutate of [
    value=>{value.case_id='OTHER';},value=>{value.base_data_sha256='wrong';},
    value=>{value.observed_at='not-a-date';},value=>{value.records[0].field='UNKNOWN';},
    value=>{value.records[0].unit='kW';},
    value=>{value.records[0].timestamp='2026-12-02T09:00:00Z';value.records[1].timestamp='2026-12-02T10:00:00Z';}
  ]) {const invalid=snapshot();mutate(invalid);await assert.rejects(D.importText(JSON.stringify(invalid),'bad.json'));}
  const prepared=await D.prepare({buses:[{id:'B3',raw:{PD:9.5,VMIN:.95,VMAX:1.05}}],generators:[{id:'G1',pg:12}],branches:[{id:'L1',rate:200}]},'wide.json');
  assert.equal(prepared.records.length,5);assert.equal(prepared.records.find(row=>row.field==='RATE_A').unit,'A');
});

test('real-time adapter issues a GET request and applies the same snapshot validation before commit',async()=>{
  const env=setup(),{P,control,records,storage}=env,D=P.systemData;
  await assert.rejects(D.fetchRealtime(),/配置/);
  P.saveConfig('topic2Data',{baseUrl:'https://telemetry.example',path:'/api/snapshot',apiKey:'private-test-data-key'});
  control.proxyResponse={snapshot:snapshot()};
  const received=await D.fetchRealtime();
  const request=records.fetch.find(item=>item.url==='/api/proxy');
  assert.equal(request.body.service,'topic2Data');assert.equal(request.body.method,'GET');
  assert.equal(request.body.url,'https://telemetry.example/api/snapshot');assert.equal(request.body.payload,null);
  assert.equal(request.body.api_key,'private-test-data-key');assert.equal(received.source_name,'实时系统快照');
  assert.equal(D.current(),null);D.commit();const before=JSON.stringify(D.current());
  const invalid=snapshot();invalid.records[0].unit='kW';control.proxyResponse={snapshot:invalid};
  await assert.rejects(D.fetchRealtime(),/单位/);assert.equal(JSON.stringify(D.current()),before);
  assert.ok(!JSON.stringify([...storage]).includes('private-test-data-key'));
  assert.equal(D.contract().transport.method,'GET');assert.equal(D.contract().transport.path,'/api/snapshot');
});

test('calculation-service page is focused, and both added pages preserve the current model and result',async()=>{
  const env=setup(),{P,s}=env;await P.dispatch.autoDispatch(P.benchmark.task('BAS-LOAD').prompt);
  const before=businessState(env);
  for(const command of ['打开模型配置','进入系统数据','打开计算服务']) {
    assert.equal((await P.dispatch.submit(command)).navigation,true);
    assert.equal(businessState(env),before);assert.equal(P.dispatch.currentResult(),s.result);
  }
  const html=P.views.data();
  assert.match(html,/MATLAB \+ COPT/);assert.match(html,/api-solver-base/);assert.match(html,/api-solver-path/);
  assert.doesNotMatch(html,/905|断面数据|批量测评|数据质量|data-tab-page|api-primary/);
  P.modelSettings.save(modelConfig);assert.equal(businessState(env),before,'Choosing a provider applies to later requests only');
});
