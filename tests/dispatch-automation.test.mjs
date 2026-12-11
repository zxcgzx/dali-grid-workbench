/** Public one-click flow, navigation intent, and live calculation milestones. */
import assert from 'node:assert/strict';
import test from 'node:test';
import {harness,clone,deferred} from '../app/tests/dynamic-harness.mjs';

const sourceResults = new Set(['data/file16-operating-results.json','data/lbas-operating-results.json']);
function setup() {
  const env = harness({benchmark:true,dispatch:true,manualTimers:true});
  return {...env,D:env.P.dispatch};
}
const flush = async () => {for (let i=0;i<12;i++) await Promise.resolve();};
async function built(env,id='Q2') {
  await env.D.analyze(env.P.benchmark.task(id).prompt);await env.D.build();
}
function modelBytes(env) {
  const {s}=env;
  return JSON.stringify({revision:s.revision,prompt:s.prompt,draft:s.draft,compiled:s.compiled,active:s.active,result:s.result,modelResult:s.modelResult});
}

test('one click runs the current task through all four pages with its own verified result',async()=>{
  const env=setup(),{P,s,D,clock}=env,seen=[],render=P.render;
  P.render=()=>{
    render();
    seen.push({page:s.page,active:D.isAutoRunning(),step:D.state.automation.step});
    if (D.isAutoRunning()) assert.doesNotMatch(env.nodes.get('view').innerHTML,/class="[^"]*\bdw-next-step\b/);
  };
  const result=await D.autoDispatch(P.benchmark.task('BAS-LOAD').prompt);
  assert.equal(result.question_id,'BAS-LOAD');assert.equal(result.spec_hash,s.compiled.spec_hash);
  assert.equal(result.model_version,s.active);assert.equal(result.solver_executed_now,false);
  assert.equal(D.currentResult(),result);assert.equal(s.page,'result');assert.equal(D.state.progress.percent,100);
  assert.equal(D.isAutoRunning(),false);assert.equal(s.busy,false);assert.equal(clock.pending,0);
  const pages=seen.map(item=>item.page).filter((page,index,array)=>index===0||page!==array[index-1]);
  assert.deepEqual(pages.slice(-4),['request','model','solve','result']);
  assert.ok(seen.some(item=>item.page==='model'&&item.active));
  assert.ok(seen.some(item=>item.page==='solve'&&item.active));
});

test('manual dispatch stays on the summary and the finished model until each explicit action',async()=>{
  const {P,s,D,clock}=setup();
  await D.analyze(P.benchmark.task('BAS-LOAD').prompt);
  clock.advance(60000);await flush();
  assert.equal(s.page,'request');assert.equal(s.compiled,null);
  assert.match(P.views.request(),/data-dispatch-home-view="summary" aria-pressed="true"/);
  await P.actions['dispatch-build']();
  clock.advance(60000);await flush();
  assert.equal(s.page,'model');assert.ok(s.compiled.spec_hash);
  assert.equal(D.currentResult(),null);assert.equal(clock.pending,0);
  assert.match(P.views.model(),/data-action="dispatch-open-solve"[^>]*>下一步/);
});

test('duplicate one-click requests are rejected and a stopped analysis cannot continue to calculation',async()=>{
  const env=setup(),{P,s,D}=env,entered=deferred(),release=deferred(),api=P.api;
  P.api=async(path,...args)=>{if(path==='/api/analyze'){entered.resolve();await release.promise;}return api(path,...args);};
  const running=D.autoDispatch(P.benchmark.task('Q2').prompt);
  const rejected=assert.rejects(running,error=>error.name==='AbortError');
  await entered.promise;
  await assert.rejects(D.autoDispatch(P.benchmark.task('Q3').prompt),/一键调度/);
  assert.equal(D.isAutoRunning(),true);D.stop();assert.equal(D.isAutoRunning(),false);assert.equal(s.busy,false);
  release.resolve();await rejected;
  assert.equal(s.compiled,null);assert.equal(D.currentResult(),null);assert.equal(s.versions.length,0);
  assert.ok(!env.records.fetch.some(item=>sourceResults.has(item.url)));
});

test('missing information stops on requirements and does not compile or substitute an answer',async()=>{
  const env=setup(),{D,s}=env;
  await assert.rejects(D.autoDispatch('高温使线路L151的热稳定裕度下降，需要收紧线路容量，具体调整幅度尚待确认，保持模型结构不变。'),/幅度|具体|额定|容量|请|补充/);
  assert.equal(s.page,'request');assert.equal(s.compiled,null);assert.equal(D.currentResult(),null);
  assert.ok(D.missing().length>0);assert.equal(D.isAutoRunning(),false);assert.equal(s.busy,false);
});

test('one click preserves additional constraints and stops for a required new solver result',async()=>{
  const env=setup(),{P,s,D}=env;
  await D.autoDispatch(P.benchmark.task('Q2').prompt);
  const oldHash=s.compiled.spec_hash;
  await assert.rejects(D.autoDispatch('新增约束：母线B3电压上限为1.05 p.u.。'),/计算服务|重新|新.*结果/);
  assert.notEqual(s.compiled.spec_hash,oldHash);assert.equal(D.currentResult(),null);
  assert.equal(s.page,'solve');assert.equal(D.isAutoRunning(),false);assert.equal(s.busy,false);
  assert.match(D.state.error,/计算服务|结果/);assert.ok(D.state.progress.percent<100);
});

test('calculation milestones follow actual completion, then manual mode waits for the result action',async()=>{
  const env=setup(),{P,s,D,clock,scope}=env;await built(env);
  const entered=deferred(),release=deferred(),fetch=scope.fetch;
  scope.fetch=async(url,...args)=>{if(sourceResults.has(String(url))){entered.resolve();await release.promise;}return fetch(url,...args);};
  const calculation=D.run();await entered.promise;await flush();
  assert.equal(s.page,'solve');assert.equal(D.currentResult(),null);assert.ok(D.state.progress.percent<100);
  clock.advance(60000);await flush();assert.equal(D.currentResult(),null);assert.ok(D.state.progress.percent<100,'Elapsed time cannot manufacture a calculation result');
  release.resolve();await calculation;
  assert.equal(D.state.progress.percent,100);assert.equal(s.page,'solve');assert.ok(D.currentResult());assert.equal(clock.pending,0);
  assert.match(env.nodes.get('view').innerHTML,/dispatch-open-result/);
  const result=s.result;await D.openResults();assert.equal(s.page,'result');assert.equal(s.result,result);
});

test('stopping an actual pending calculation ignores its late result and releases the workflow',async()=>{
  const env=setup(),{P,s,D,clock,scope}=env;await built(env);
  const entered=deferred(),release=deferred(),fetch=scope.fetch;
  scope.fetch=async(url,...args)=>{if(sourceResults.has(String(url))){entered.resolve();await release.promise;}return fetch(url,...args);};
  const calculation=D.run(),rejection=assert.rejects(calculation,error=>error.name==='AbortError');
  await entered.promise;D.stop();release.resolve();await rejection;
  assert.equal(clock.pending,0);assert.equal(s.page,'solve');assert.equal(D.currentResult(),null);
  assert.equal(s.result,null);assert.equal(s.modelResult,null);assert.equal(s.busy,false);assert.ok(s.compiled);
  assert.equal(D.state.progress.done,false);assert.equal(D.state.progress.label,'计算已停止');
  const stopped=clone(D.state.progress);clock.advance(10000);await flush();assert.deepEqual(clone(D.state.progress),stopped);
});

test('stopping queued calculation updates never publishes the verified candidate on a later frame',async()=>{
  const env=setup(),{P,D,s,clock,control}=env;
  await built(env);
  P.dispatchPresentation.configure({enabled:true});
  control.reducedMotion=false;
  const verified=deferred(),verify=P.workflow.runVerified;
  P.workflow.runVerified=async options=>{
    const result=await verify(options);verified.resolve();return result;
  };
  const run=D.run(),stopped=assert.rejects(run,{name:'AbortError'});
  await verified.promise;await flush();
  assert.equal(D.state.progress.percent,0,'The initial local thinking state can still be visible after verification has returned');
  assert.equal(clock.pending,1);assert.equal(D.currentResult(),null);
  D.stop();await stopped;clock.advance(5000);await flush();
  assert.equal(clock.pending,0);assert.equal(s.result,null);assert.equal(D.state.progress.done,false);
  control.reducedMotion=true;
  await D.run();assert.equal(D.state.progress.percent,100);assert.equal(D.currentResult().question_id,'Q2');
});

test('an actual calculation error ends immediately without a completed indicator or result',async()=>{
  const env=setup(),{P,s,D,clock,scope}=env;await built(env);const fetch=scope.fetch;
  scope.fetch=async(url,...args)=>sourceResults.has(String(url))?new Response('{"invalid":true}'):fetch(url,...args);
  await assert.rejects(D.run(),/校验|不完整|不一致|计算/);
  assert.equal(clock.pending,0);assert.equal(D.currentResult(),null);assert.equal(s.result,null);
  assert.equal(D.state.progress.done,false);assert.ok(D.state.error);
});

test('chat navigation changes pages and tabs without invalidating the active model or result',async()=>{
  const env=setup(),{P,s,D}=env;await D.autoDispatch(P.benchmark.task('Q1').prompt);
  for(const [id,title] of [['model-config','模型配置'],['system-data','系统数据']]) {
    if(!P.nav.some(item=>item[0]===id))P.nav.push([id,title,'']);
    if(!P.views[id])P.views[id]=()=>'<section>'+title+'</section>';
  }
  const before=modelBytes(env),calls=[],api=P.api;P.api=async(...args)=>{calls.push(args[0]);return api(...args);};
  for(const [command,page,tab] of [
    ['跳转到需求摘要页','request'],['打开动态建模界面','model','studio'],['去方案计算','solve'],
    ['请打开结果分析页面','result','benchmark'],['打开首页地图','request'],['查看电气拓扑图','result','map'],
    ['进入节点与测点','data','mapping'],['打开计算服务','data','services'],
    ['跳转到模型配置','model-config'],['进入导入系统数据页面','system-data']
  ]) {
    const response=await D.submit(command);assert.equal(response.navigation,true,command);
    assert.equal(s.page,page,command);if(tab)assert.equal(s.tabs[page],tab,command);
    assert.equal(modelBytes(env),before,command);assert.equal(D.state.input,'');
  }
  assert.equal(calls.length,0);assert.equal(D.state.requestView,'map');assert.ok(D.currentResult());
  assert.equal(D.navigateCommand('将母线B3电压上限调整为1.05 p.u.后查看结果分析'),false);
  assert.equal(D.navigateCommand('查看4小时运行计划'),false);
});

test('keyboard navigation clears the focused composer without waiting for a full DOM replacement',async()=>{
  const {P,D,s}=setup(),field={value:'打开首页'},get=P.el;
  P.el=id=>id==='dispatch-message'?field:get(id);
  const response=await D.submit(field.value);
  assert.equal(response.navigation,true);assert.equal(s.page,'request');assert.equal(D.state.input,'');assert.equal(field.value,'');
});
