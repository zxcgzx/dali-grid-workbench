/** Presentation timing, explicit modes and cancellation with virtual clocks. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import {harness,clone,deferred} from '../app/tests/dynamic-harness.mjs';

const source=fs.readFileSync(new URL('../app/dispatch-presentation.js',import.meta.url),'utf8');
const flush=async()=>{for(let index=0;index<30;index++)await Promise.resolve();};
function clockHarness(){
  let time=0,sequence=0,peak=0;const timers=new Map();
  const scope={PA:{},Date:{now:()=>time},setTimeout(fn,delay){const id=++sequence;timers.set(id,{fn,at:time+delay});peak=Math.max(peak,timers.size);return id;},clearTimeout:id=>timers.delete(id)};
  scope.window=scope;vm.runInNewContext(source,scope);
  const advance=async(milliseconds)=>{
    const until=time+milliseconds;
    while(true){
      const next=[...timers].filter(([,timer])=>timer.at<=until).sort((a,b)=>a[1].at-b[1].at)[0];
      if(!next)break;const[id,timer]=next;timers.delete(id);time=timer.at;timer.fn();await flush();
    }
    time=until;await flush();
  };
  return{PP:scope.PA.dispatchPresentation,advance,get now(){return time;},get pending(){return timers.size;},get peak(){return peak;}};
}

test('stages finish immediately and only available content requests a cancellable frame',async()=>{
  const env=clockHarness(),{PP}=env;
  for(const stage of ['request','model','solve','result']){
    const token=PP.begin(stage);
    const view=PP.viewSnapshot();assert.equal(PP.viewSnapshot(),view);
    const wait=PP.nextFrame(token);
    assert.equal(env.pending,1);
    await env.advance(40);await wait;
    assert.equal(PP.finish(token).status,'complete');assert.equal(env.pending,0);
    const completed=PP.viewSnapshot();await env.advance(30000);assert.equal(PP.viewSnapshot(),completed);
  }
  assert.equal(env.peak,1);
});

test('stop or replacement cancels the current content frame and invalidates old stage tokens',async()=>{
  const env=clockHarness(),{PP}=env;
  for(const action of ['cancel','reset','begin']){
    const token=PP.begin('model');
    const pending=PP.nextFrame(token),rejection=assert.rejects(pending,error=>error.name==='AbortError');
    if(action==='begin')PP.begin('request');else PP[action]();
    await rejection;assert.equal(env.pending,0);
    assert.throws(()=>PP.assert(token),error=>error.name==='AbortError');
  }
  PP.configure({enabled:false});
  const token=PP.begin('result');await PP.nextFrame(token);assert.equal(env.pending,0);
  PP.finish(token);assert.equal(env.now,0);
});

function setup(){
  const env=harness({benchmark:true,dispatch:true,manualTimers:true,presentation:true});
  env.control.reducedMotion=false;
  return{...env,D:env.P.dispatch,PP:env.P.dispatchPresentation};
}
// Let real hash/Response work finish between virtual presentation deadlines.
// No service request or result is replaced with fabricated numerical content.
async function settle(env,promise,{maxMs=180000}={}){
  let done=false,error,result;const start=env.clock.now;
  promise.then(value=>{done=true;result=value;},value=>{done=true;error=value;});
  for(let turn=0;!done&&turn<5000;turn++){
    await flush();await new Promise(resolve=>setTimeout(resolve,1));
    if(done)break;
    if(env.clock.pending)env.clock.next();
    if(env.clock.now-start>maxMs)throw Error('Presentation exceeded its expected duration');
  }
  assert.equal(done,true,'The operation must settle without orphaned waiters');
  if(error)throw error;return result;
}

for(const id of ['BAS-LOAD','Q1'])test(id+' manual stages remain on the current page until the corresponding explicit action',async()=>{
  const env=setup(),{P,s,D,PP,clock}=env;
  D.chooseExample(id);assert.equal(s.page,'request');assert.equal(s.draft,null);assert.equal(s.compiled,null);assert.equal(clock.pending,0);
  assert.equal(D.state.input,P.benchmark.task(id).prompt);
  for(const [stage,page,action] of [
    ['request','request',()=>D.analyze(D.state.input)],
    ['model','model',()=>D.build()],
    ['solve','solve',()=>D.run()],
    ['result','result',()=>D.openResults()]
  ]){
    const started=clock.now;await settle(env,action());
    assert.equal(PP.snapshot().stage,stage);
    if(stage==='solve')assert.equal(D.state.progress.percent,100);
    assert.equal(s.page,page);assert.equal(s.busy,false);assert.equal(D.isAutoRunning(),false);
    const elapsed = clock.now - started;
    const range = {request:[900,8000],model:[900,8500],solve:[900,4500],result:[900,8500]}[stage];
    assert.ok(elapsed>=range[0] && elapsed<=range[1],stage+' reading time: '+elapsed+'ms');
    assert.equal(clock.pending,0);const snapshot=clone(D.state);clock.advance(60000);await flush();
    assert.equal(s.page,page);assert.deepEqual(clone(D.state),snapshot,'Manual reading has no automatic continuation');
  }
  assert.equal(D.currentResult().question_id,id);assert.equal(D.currentResult().solver_executed_now,false);
  const result=s.result,now=clock.now;P.go('model','studio');await D.openResults();
  assert.equal(s.result,result);assert.equal(clock.now,now,'Revisiting an already presented result does not replay animation');assert.equal(clock.pending,0);
});

for(const id of ['BAS-LOAD','Q1'])test(id+' one-click mode advances as soon as the previous stage finishes',async()=>{
  const env=setup(),{PP,D,P,s,clock}=env,starts=[],finishes=[],begin=PP.begin,finish=PP.finish;
  PP.begin=(stage,options)=>{starts.push({stage,at:clock.now});return begin(stage,options);};
  PP.finish=token=>{finishes.push({stage:token.stage,at:clock.now});return finish(token);};
  const result=await settle(env,D.autoDispatch(P.benchmark.task(id).prompt));
  assert.deepEqual(starts.map(item=>item.stage),['request','model','solve','result']);
  // Stage transitions have no extra reading hold.
  assert.deepEqual(starts.slice(1).map(item=>item.at),finishes.slice(0,3).map(item=>item.at));
  assert.equal(D.state.progress.percent,100);
  assert.equal(starts[0].at,0);assert.equal(finishes.at(-1).at,clock.now);
  assert.ok(clock.now>=12000 && clock.now<=23000);assert.equal(clock.pending,0);assert.equal(s.busy,false);assert.equal(D.isAutoRunning(),false);
  assert.equal(s.page,'result');assert.equal(result.question_id,id);assert.equal(PP.snapshot().status,'complete');
});

test('stopping one-click during streamed content cancels navigation and allows a fresh manual task',async()=>{
  const env=setup(),{P,s,D,PP,clock}=env;
  const running=D.autoDispatch(P.benchmark.task('Q1').prompt),rejection=assert.rejects(running,error=>error.name==='AbortError');
  await flush();assert.equal(PP.snapshot().stage,'request');
  await assert.rejects(D.analyze(P.benchmark.task('BAS-LOAD').prompt),/一键调度/);
  D.chooseExample('BAS-LOAD');assert.equal(s.prompt,P.benchmark.task('Q1').prompt);
  D.stop();D.stop();await rejection;assert.equal(clock.pending,0);assert.equal(D.isAutoRunning(),false);assert.equal(s.busy,false);
  D.chooseExample('BAS-LOAD');await settle(env,D.analyze(D.state.input));
  assert.equal(s.page,'request');assert.equal(s.draft.level,'L-Bas');assert.equal(s.compiled,null);assert.equal(clock.pending,0);
});
test('elapsed presentation time cannot convert a pending or failed service request into success',async()=>{
  const env=setup(),{P,s,D,PP,clock}=env,entered=deferred(),response=deferred(),api=P.api;
  P.api=async(path,...args)=>{if(path==='/api/analyze'){entered.resolve();return response.promise;}return api(path,...args);};
  const running=D.analyze(P.benchmark.task('BAS-LOAD').prompt),rejected=assert.rejects(running,/接口测试故障/);
  await entered.promise;clock.advance(60000);await flush();
  assert.equal(s.busy,true);assert.equal(s.draft,null);assert.equal(s.compiled,null);assert.equal(PP.snapshot().active,true);assert.equal(clock.pending,0);
  response.reject(Error('接口测试故障'));await rejected;
  assert.equal(s.busy,false);assert.equal(PP.snapshot().active,false);assert.equal(clock.pending,0);assert.match(D.state.error,/接口测试故障/);
  P.api=api;await settle(env,D.analyze(D.state.input));assert.equal(s.draft.level,'L-Bas');assert.equal(s.page,'request');assert.equal(D.state.error,'');
});

test('manual stage navigation is blocked during work and cannot cause an unexpected completion page jump',async()=>{
  const env=setup(),{P,s,D}=env;
  const identifying=D.analyze(P.benchmark.task('BAS-LOAD').prompt);P.go('result','benchmark');
  assert.equal(s.page,'request');assert.match(env.records.toasts.at(-1),/当前步骤/);
  await settle(env,identifying);assert.equal(s.page,'request');
  await settle(env,D.build());const running=D.run();P.go('result','benchmark');assert.equal(s.page,'solve');
  await settle(env,running);assert.equal(s.page,'solve');assert.ok(D.currentResult());
});

test('waiting for a real calculation never advances to completion or publishes interim results',async()=>{
  const env=setup(),{P,s,D,clock,scope}=env;
  await settle(env,D.analyze(P.benchmark.task('BAS-LOAD').prompt));await settle(env,D.build());
  const entered=deferred(),release=deferred(),fetch=scope.fetch;
  scope.fetch=async(url,...args)=>{
    if(String(url)==='data/lbas-operating-results.json'){entered.resolve();await release.promise;}
    return fetch(url,...args);
  };
  const running=D.run();await entered.promise;await flush();
  while(clock.pending){clock.next();await flush();}
  const percent=D.state.progress.percent;assert.equal(percent,33);
  clock.advance(30000);await flush();
  assert.ok(percent<100);assert.equal(D.state.progress.percent,percent);assert.equal(D.currentResult(),null);
  release.resolve();await settle(env,running);
  assert.equal(D.state.progress.percent,100);assert.equal(D.currentResult().question_id,'BAS-LOAD');assert.equal(s.page,'solve');assert.equal(clock.pending,0);
});
