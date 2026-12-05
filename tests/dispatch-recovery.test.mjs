/** Failure recovery uses real workflow modules while isolating transport failures. */
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {harness,clone,deferred} from '../app/tests/dynamic-harness.mjs';
import {createWorker} from '../worker/index.js';

const flush=async()=>{for(let i=0;i<30;i++)await Promise.resolve();};
function setup(){
  const env=harness({benchmark:true,dispatch:true,manualTimers:true});
  env.P.dispatchStream.configure({enabled:false});
  return {...env,D:env.P.dispatch,S:env.P.dispatchStream};
}
function assertReleased({s,D,S,clock}){
  assert.equal(s.busy,false);assert.equal(s.busyText,'');assert.equal(D.isAutoRunning(),false);
  assert.equal(S.snapshot().isActive,false);
  assert.equal(clock.pending,0,'A failed current operation leaves no stream timers');
}

test('the homepage load example keeps its canonical type and original result without a service call',async()=>{
  const env=setup(),{P,s,D,records}=env;
  D.chooseExample('BAS-LOAD');await D.analyze(D.state.input);await D.build();await D.run();
  assert.equal(s.draft.level,'L-Bas');assert.equal(s.compiled.spec.level,'L-Bas');
  assert.equal(D.currentResult().question_id,'BAS-LOAD');assert.equal(s.result.solver_executed_now,false);
  assert.ok(!records.fetch.some(row=>row.url==='/api/analyze'));
});

test('editing the homepage load example to twelve percent traverses the actual current Worker contract',async()=>{
  const env=setup(),{P,s,D,scope}=env,site='https://current-model.example.chatgpt.site',calls=[],upstream=[];
  const assets=Object.fromEntries(['case905.json','file16-benchmark.json'].map(name=>['/data/'+name,{type:'application/json',encoding:'utf8',body:fs.readFileSync(new URL('../app/data/'+name,import.meta.url),'utf8')}]));
  const worker=createWorker({assets,fetchImpl:async(url)=>{upstream.push(url);throw Error('Legacy model service must not be used');}});
  const fetch=scope.fetch;scope.fetch=async(url,options={})=>{
    if(!String(url).startsWith('/api/'))return fetch(url,options);
    calls.push(String(url));const headers=new Headers(options.headers);if(options.method==='POST')headers.set('Origin',site);
    return worker.fetch(new Request(site+url,{...options,headers}));
  };
  D.chooseExample('BAS-LOAD');await D.submit(D.state.input.replace('10%','12%'));await D.build();
  assert.equal(s.draft.level,'L-Bas');assert.equal(s.draft.R.periods,1);assert.equal(s.draft.benchmark,undefined);
  assert.equal(s.compiled.spec.delta_pi[0].value,1.12);assert.equal(s.compiled.spec.delta_pi[0].time_to,1);
  assert.equal(s.compiled.changes[0].after,P.case.buses.find(row=>row.id==='B3').raw.PD*1.12);
  await assert.rejects(D.run(),/MATLAB \+ COPT 计算服务/);
  assert.equal(s.report.spec_hash,s.compiled.spec_hash);assert.equal(s.report.counts.block,0);
  assert.equal(D.currentResult(),null);assert.equal(D.solverRequest().spec.delta_pi[0].value,1.12);
  for(const path of ['/api/analyze','/api/compile','/api/validate'])assert.ok(calls.includes(path));
  assert.equal(upstream.length,0,'Neither the old session nor the old model service is called');
  assert.doesNotMatch(D.state.error,/类型.*不兼容|仅支持/);
});

test('stopping an analysis aborts its pending session request rather than leaving it running',async()=>{
  const env=setup(),{P,s,D,control,records}=env,entered=deferred();let signal;
  control.sessionFactory=options=>new Promise((resolve,reject)=>{
    signal=options.signal;signal.addEventListener('abort',()=>reject(new DOMException('Stopped','AbortError')),{once:true});entered.resolve();
  });
  const prompt='将母线B3的有功负荷上调12%，保持现有模型结构不变。';
  const pending=D.analyze(prompt),rejected=assert.rejects(pending,error=>error.name==='AbortError');await entered.promise;
  assert.equal(signal.aborted,false);D.stop();await rejected;
  assert.equal(signal.aborted,true);assertReleased(env);assert.equal(D.state.input,prompt);assert.equal(s.draft,null);
  assert.equal(records.fetch.filter(item=>item.url==='/api/analyze').length,0,'Stopped session cannot later submit the model request');
  control.sessionFactory=null;await D.analyze(prompt);assert.equal(s.draft.level,'L-Bas');
});

test('stopping an analysis also aborts its already submitted model request',async()=>{
  const env=setup(),{P,s,D,scope}=env,entered=deferred(),fetch=scope.fetch;let signal;
  scope.fetch=async(url,options={})=>{
    if(url!=='/api/analyze')return fetch(url,options);
    signal=options.signal;entered.resolve();return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new DOMException('Stopped','AbortError')),{once:true}));
  };
  const pending=D.analyze('将母线B3的有功负荷上调12%，保持现有模型结构不变。'),rejected=assert.rejects(pending,error=>error.name==='AbortError');await entered.promise;
  D.stop();await rejected;assert.equal(signal.aborted,true);assertReleased(env);assert.equal(s.draft,null);
});

for(const automatic of [false,true])test((automatic?'automatic':'manual')+' type failure releases the flow and allows a corrected retry',async()=>{
  const env=setup(),{P,s,D}=env,prompt=P.benchmark.task('BAS-LOAD').prompt,api=P.api;
  P.api=async(path,...args)=>{
    if(path==='/api/analyze'){const spec=clone(P.benchmark.task('BAS-LOAD').spec);spec.level='L1';return spec;}
    return api(path,...args);
  };
  await assert.rejects(automatic?D.autoDispatch(prompt):D.analyze(prompt),/L-Bas \/ L-Pro/);
  assertReleased(env);assert.equal(D.state.status,'error');assert.equal(D.state.input,prompt);
  assert.equal(s.draft,null);assert.equal(s.compiled,null);assert.equal(s.result,null);
  P.api=api;
  if(automatic)await D.autoDispatch(D.state.input);else await D.analyze(D.state.input);
  assert.equal(D.state.error,'');assert.equal(s.draft.level,'L-Bas');assert.equal(s.busy,false);
  if(automatic)assert.equal(D.currentResult().question_id,'BAS-LOAD');
});

for(const automatic of [false,true])test((automatic?'automatic':'manual')+' upstream interruption releases stream timers even when Stop was not pressed',async()=>{
  const env=setup(),{P,s,D}=env,prompt=P.benchmark.task('BAS-LOAD').prompt,api=P.api;
  P.api=async(path,...args)=>{if(path==='/api/analyze'){const error=Error('连接已中断');error.name='AbortError';throw error;}return api(path,...args);};
  await assert.rejects(automatic?D.autoDispatch(prompt):D.analyze(prompt),error=>error.name==='AbortError');
  assertReleased(env);assert.equal(D.state.status,'cancelled');assert.equal(D.state.input,prompt);assert.equal(s.draft,null);
  P.api=api;await D.analyze(D.state.input);
  assert.equal(D.state.status,'parsed');assert.equal(s.draft.level,'L-Bas');
});

test('a late failure from a stopped request cannot cancel or overwrite its replacement',async()=>{
  const env=setup(),{P,s,D,S,clock}=env,api=P.api,first=deferred(),second=deferred();let count=0;
  P.api=async(path,...args)=>{
    if(path==='/api/analyze'){count++;if(count===1)return first.promise;if(count===2)return second.promise;}
    return api(path,...args);
  };
  const previous=D.autoDispatch(P.benchmark.task('BAS-LOAD').prompt);
  const stopped=assert.rejects(previous,error=>error.name==='AbortError');await flush();D.stop();D.stop();
  const retry=D.analyze(P.benchmark.task('Q2').prompt);await flush();
  const stream=S.snapshot();assert.equal(s.busy,true);assert.equal(S.snapshot().isActive,true);
  first.reject(Error('旧连接失败'));await stopped;
  assert.equal(S.snapshot().isActive,true);assert.equal(S.snapshot().id,stream.id);
  assert.equal(D.state.error,'');assert.equal(s.busy,true);assert.equal(s.prompt,P.benchmark.task('Q2').prompt);
  second.resolve(clone(P.benchmark.task('Q2').spec));await retry;
  assert.equal(s.draft.benchmark.id,'Q2');assert.equal(D.state.status,'parsed');assert.equal(clock.pending,0);
});

test('compile failure preserves requirements and releases the active model stream before retry',async()=>{
  const env=setup(),{P,s,D}=env,api=P.api;
  await D.analyze(P.benchmark.task('BAS-LOAD').prompt);
  P.api=async(path,...args)=>{if(path==='/api/compile')throw Error('模型服务版本不一致');return api(path,...args);};
  await assert.rejects(D.build(),/版本不一致/);assertReleased(env);
  assert.equal(s.draft.level,'L-Bas');assert.equal(s.compiled,null);assert.equal(D.state.status,'error');
  P.api=api;await D.build();assert.ok(s.compiled?.spec_hash);assert.equal(D.state.status,'ready');
});

test('Stop also aborts the existing generic edit service and leaves the input ready for retry',async()=>{
  const env=setup(),{P,s,D,control}=env;
  await D.analyze('将母线B3的有功负荷上调12%，保持现有模型结构不变。');await D.build();
  const entered=deferred(),text='将机组G1的有功出力上限设置为31MW。';
  control.streamFactory=(_body,options)=>new Promise((resolve,reject)=>{
    options.signal.addEventListener('abort',()=>{const error=Error('已停止');error.name='AbortError';reject(error);},{once:true});entered.resolve();
  });
  const pending=D.addConstraint(text),rejection=assert.rejects(pending,/更新|停止/);await entered.promise;
  D.stop();await rejection;
  assertReleased(env);assert.equal(D.state.status,'cancelled');assert.equal(D.state.pendingConstraint,text);assert.equal(D.state.input,text);
  assert.equal(s.compiled,null);assert.equal(s.result,null);
  control.streamFactory=null;await D.addConstraint(text);
  assert.equal(D.state.pendingConstraint,'');assert.equal(D.state.status,'ready');
  assert.ok(s.draft.delta_pi.some(row=>row.entity_id==='G1'&&row.field==='PMAX'&&row.value===31));
});

test('progress frames use the local DOM updater when it is available',async()=>{
  const env=setup(),{P,D}=env;
  await D.analyze(P.benchmark.task('BAS-LOAD').prompt);await D.build();
  let updates=0;P.dispatchDOM={...P.dispatchDOM,update:()=>{updates++;return true;}};
  await D.run();assert.ok(updates>=6);assert.equal(D.state.progress.percent,100);
});
