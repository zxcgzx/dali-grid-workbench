/** Timed verified-result output and cached derivation; no browser is launched. */
import assert from 'node:assert/strict';
import test from 'node:test';
import {harness} from '../app/tests/dynamic-harness.mjs';

async function setup(id='BAS-LOAD') {
  const env=harness({benchmark:true,dispatch:true,manualTimers:true});
  env.D=env.P.dispatch;
  env.P.dispatchPresentation?.configure({enabled:false});
  await env.D.autoDispatch(env.P.benchmark.task(id).prompt);
  env.result=env.D.currentResult();assert.ok(env.result);return env;
}

test('disabled presentation timing exposes verified groups immediately and completed results stay stable',async()=>{
  const {P,s,D,clock,result}=await setup('Q1');
  const original=JSON.stringify({result:s.result,compiled:s.compiled}),pending=clock.pending;
  const html=P.views.result();
  for(const text of ['最低运行点电压','机组总出力','设备调整前后对比','运行分析'])assert.ok(html.includes(text));
  assert.doesNotMatch(html,/dr-result-group is-pending|展示已暂停|继续展示|跳过等待/);
  assert.equal(D.resultUI.hasPresented(result),true);
  assert.equal(clock.pending,pending);assert.equal(D.currentResult(),result);
  assert.equal(JSON.stringify({result:s.result,compiled:s.compiled}),original);
  assert.equal(P.views.result(),html,'Repeating a render does not restart output or alter timing');
});

const flush=async()=>{for(let index=0;index<10;index++)await Promise.resolve();};

async function timedResult(id='Q1') {
  const env=await setup(id),{P,D,result}=env;
  env.control.reducedMotion=false;P.dispatchPresentation.configure({enabled:true});
  D.resultUI.resetPresentation();D.resultUI.preparePresentation(result);
  env.started=env.clock.now;
  env.token=P.dispatchPresentation.begin('result');
  return env;
}

async function finishGroups(clock,output) {
  while (clock.pending) {
    clock.next();
    await flush();
  }
  return output;
}

test('verified result groups appear in order with reading time between complete groups',async()=>{
  const {P,D,s,clock,result,token,started}=await timedResult();
  const original=JSON.stringify({result:s.result,compiled:s.compiled}),UI=D.resultUI;
  const output=UI.present(token);await flush();
  assert.deepEqual([...UI.presentationSnapshot().visibleGroups],[]);
  assert.match(UI.overviewHTML(result),/dr-result-group is-pending/);
  assert.match(UI.overviewHTML(result),/aria-hidden="true" inert/);
  clock.advance(899);await flush();assert.deepEqual([...UI.presentationSnapshot().visibleGroups],[]);
  let previous=new Map(),samples=0;
  while(clock.pending){
    clock.next();await flush();
    const snap=UI.presentationSnapshot();
    const visible=snap.lines.filter(row=>row.text);
    assert.deepEqual([...snap.visibleGroups],Array.from(visible,row=>row.id),'A complete card arrives with its matching first words');
    for(const {id,text} of visible){
      assert.ok(text.startsWith(previous.get(id)||''));
      if(text!==previous.get(id))samples++;
      previous.set(id,text);
    }
  }
  await output;P.dispatchPresentation.finish(token);
  assert.ok(samples>20,'Narration advances in small batches');
  assert.ok(clock.now-started<9000);assert.equal(JSON.stringify({result:s.result,compiled:s.compiled}),original);
  assert.equal(UI.hasPresented(result),true);assert.equal(clock.pending,0);
  const html=UI.overviewHTML(result),snapshot=UI.presentationSnapshot();
  await UI.present(token);clock.advance(60000);
  assert.equal(UI.presentationSnapshot(),snapshot);assert.equal(UI.overviewHTML(result),html);
  assert.equal(clock.pending,0,'Completed analysis has no timer and cannot replay');
});

test('stopping analysis keeps the verified result and already revealed groups, then resumes once',async()=>{
  const {P,D,clock,result,token}=await timedResult(),UI=D.resultUI;
  const original=JSON.stringify(result),output=UI.present(token);await flush();clock.advance(900);await flush();
  P.dispatchPresentation.cancel();await assert.rejects(output,{name:'AbortError'});
  assert.equal(clock.pending,0);assert.equal(D.currentResult(),result);assert.equal(JSON.stringify(result),original);
  assert.equal(UI.hasPresented(result),false);
  assert.deepEqual([...UI.presentationSnapshot().visibleGroups],['voltage']);
  UI.preparePresentation(result);const restarted=P.dispatchPresentation.begin('result');
  const resumed=UI.present(restarted);await flush();
  assert.deepEqual([...UI.presentationSnapshot().visibleGroups],['voltage']);
  await finishGroups(clock,resumed);P.dispatchPresentation.finish(restarted);
  assert.equal(UI.hasPresented(result),true);assert.equal(clock.pending,0);
  assert.equal(JSON.stringify(result),original);
});

test('public Stop cancels analysis without invalidating the result and explicit reentry finishes once',async()=>{
  const {P,D,s,clock,control,result}=await setup('BAS-LOAD'),UI=D.resultUI;
  control.reducedMotion=false;P.dispatchPresentation.configure({enabled:true});UI.resetPresentation();s.page='solve';
  const revision=s.revision,original=JSON.stringify(result),output=D.openResults();await flush();clock.advance(900);await flush();
  assert.equal(s.page,'result');assert.equal(s.busy,true);
  assert.equal(UI.presentationSnapshot().visibleGroups.length,1);
  await assert.rejects(D.openResults(),/请等待当前操作完成/);
  D.stop();D.stop();await assert.rejects(output,{name:'AbortError'});
  assert.equal(s.busy,false);assert.equal(s.revision,revision);assert.equal(D.currentResult(),result);
  assert.equal(D.state.progress.done,true);assert.equal(clock.pending,0);assert.equal(JSON.stringify(result),original);
  const resumed=D.openResults();await flush();await finishGroups(clock,resumed);
  assert.equal(s.busy,false);assert.equal(UI.hasPresented(result),true);assert.equal(clock.pending,0);
  s.page='solve';await D.openResults();assert.equal(s.page,'result');assert.equal(clock.pending,0);
  assert.equal(JSON.stringify(result),original);
});

test('manual calculation exposes the existing result action without adding a waiting stage',async()=>{
  const {P,s,D,clock,result}=await setup();s.page='solve';D.state.progress.done=true;D.state.progress.percent=100;
  const html=P.views.solve();assert.match(html,/data-action="dispatch-open-result"/);assert.match(html,/data-action="dispatch-open-result"[^>]*>下一步/);
  assert.doesNotMatch(html,/id="dispatch-lowest-voltage"|data-result-pending|逐步查看/);
  assert.equal(D.resultUI.current(),result);assert.equal(clock.pending,0);
  s.page='result';assert.match(P.views.result(),/id="dispatch-lowest-voltage"/);assert.equal(clock.pending,0);
});

test('result derivation caches the same result and period, and invalidates changed period identity',async()=>{
  const {D,s,result}=await setup('Q1'),UI=D.resultUI,original=JSON.stringify(result);
  const metrics=UI.metrics(result),adjustments=UI.deviceAdjustments(result);
  assert.equal(UI.metrics(result),metrics);assert.equal(UI.deviceAdjustments(result),adjustments);
  UI.overviewHTML(result);UI.generatorsHTML(result);assert.equal(UI.metrics(result),metrics);
  const other=structuredClone(result);assert.notEqual(UI.metrics(other),metrics);assert.notEqual(UI.deviceAdjustments(other),adjustments);
  const cachedOther=UI.metrics(other);other.periods[0]={...other.periods[0]};assert.notEqual(UI.metrics(other),cachedOther);
  s.revision++;assert.notEqual(UI.metrics(result),metrics);assert.notEqual(UI.deviceAdjustments(result),adjustments);
  assert.equal(JSON.stringify(result),original);
});

test('result periods each retain their own derived cache without modifying electrical values',async()=>{
  const {P,s,D}=await setup();D.setRange('4h');await D.autoDispatch(P.dispatchHorizon.archivePrompt);
  const result=D.currentResult(),original=JSON.stringify(result);assert.equal(result.periods.length,16);
  s.period=0;const first=D.resultUI.metrics(result),firstAdjustments=D.resultUI.deviceAdjustments(result);
  const firstText=D.resultUI.presentationSnapshot().lines.find(row=>row.id==='voltage').text;
  s.period=15;const last=D.resultUI.metrics(result);
  const lastText=D.resultUI.presentationSnapshot().lines.find(row=>row.id==='voltage').text;
  assert.notEqual(lastText,firstText);assert.ok(lastText.includes(P.num(last.minimum,5)));
  assert.equal(D.resultUI.hasPresented(result),true);assert.equal(last.period,result.periods[15]);assert.notEqual(first,last);
  s.period=0;assert.equal(D.resultUI.metrics(result),first);assert.equal(D.resultUI.deviceAdjustments(result),firstAdjustments);
  assert.equal(JSON.stringify(result),original);
});

test('new task never displays stale results and detail navigation does not start timers',async()=>{
  const {P,s,D,clock}=await setup();s.tabs.result='generators';D.state.resultTab='generators';
  assert.match(P.views.result(),/<td><strong class="dispatch-number">/);
  s.tabs.result='benchmark';D.state.resultTab='overview';assert.match(P.views.result(),/运行分析/);assert.equal(clock.pending,0);
  P.actions['new-task']();assert.equal(D.currentResult(),null);assert.doesNotMatch(P.views.result(),/id="dispatch-lowest-voltage"/);
});

test('result module exports panel fragments for stable incremental rendering',async()=>{
  const {D,result}=await setup(),UI=D.resultUI;
  assert.match(UI.processHTML(result,false),/class="dw-panel dr-process-panel"/);
  assert.match(UI.resultsHTML(result,false),/class="dw-panel dr-result-panel"/);
  assert.equal(UI.current(),result);
});

test('result view and exported report identify imports, archived records and external solver receipts',async()=>{
  const {P,s,D,result,records}=await setup('Q1');
  for(const [source,expected] of [
    [{origin:'imported',solver_executed_now:false},'导入文件中的计算结果'],
    [{origin:'imported',solver_executed_now:true},'导入文件中的计算结果'],
    [{origin:'archive',solver_executed_now:false},'历史运行计划'],
    [{origin:'external',solver_executed_now:true},'外部求解服务已返回本次求解的执行记录'],
    [{origin:'external',solver_executed_now:false},'外部求解服务返回已有计算结果'],
    [{origin:'external',solver_executed_now:undefined},'外部求解服务返回结果']
  ]){
    const returned={...result,...source};
    s.result=returned;
    assert.ok(D.resultUI.processHTML(returned,false).includes(expected));
    P.actions['export-run']();
    const html=records.downloads.at(-1).value;
    assert.ok(html.includes(expected));
    assert.doesNotMatch(html,/本次复核记录|本次执行方案数据与约束复核/);
  }
});

test('the same result SVG is fitted and bound once; a replacement SVG is initialized independently',async()=>{
  const {P,scope}=await setup();let boxes=0,listeners=0;
  function graphics(){
    const world={getBBox(){boxes++;return {x:10,y:20,width:800,height:500};},setAttribute(){}};
    const svg={querySelector:id=>id==='#map-world'?world:null,setAttribute(){},addEventListener(){listeners++;}};
    const controls=[{dataset:{mapAction:'in'},addEventListener(){listeners++;}}];
    return {svg,stage:{querySelector:id=>id==='#network-svg'?svg:null,querySelectorAll:()=>controls,addEventListener(){listeners++;}}};
  }
  let value=graphics();scope.document.querySelector=selector=>selector==='.dr-network-view [data-map-stage]'?value.stage:null;
  P.bindGraphics();const count=listeners;assert.equal(boxes,1);assert.ok(count>0);
  P.bindGraphics();P.bindGraphics();assert.equal(boxes,1);assert.equal(listeners,count);
  value=graphics();P.bindGraphics();assert.equal(boxes,2);assert.equal(listeners,count*2);
});

test('device adjustments use the current period before/after values and retain verified L-Bas parameters',async()=>{
  const q1=await setup('Q1');
  const resultBefore=JSON.stringify(q1.result);
  const row=q1.D.resultUI.deviceAdjustments(q1.result).find(item=>item.id==='G81');
  assert.equal(row.before,6);assert.equal(row.after,5);assert.equal(row.delta,-1);assert.equal(row.unit,'MW');
  const html=q1.D.resultUI.overviewHTML(q1.result);
  assert.match(html,/data-id="G81"/);
  assert.match(html,/<strong class="dispatch-number">6<\/strong> MW → <strong class="dispatch-number">5<\/strong> MW/);
  assert.match(html,/调减 <strong class="dispatch-number">1<\/strong> MW/);
  assert.equal(JSON.stringify(q1.result),resultBefore);
  const bas=await setup('BAS-VOLTAGE'),parameter=bas.D.resultUI.deviceAdjustments(bas.result)[0];
  assert.equal(parameter.id,'B3');assert.equal(parameter.label,'电压上限');
  assert.equal(parameter.before,1.05);assert.equal(parameter.after,1.04);assert.equal(parameter.unit,'p.u.');
  const withoutBefore={...q1.result,periods:q1.result.periods.map(period=>({...period,before:null}))};
  assert.equal(q1.D.resultUI.deviceAdjustments(withoutBefore).length,0,'Missing before data never produces an invented change');
});

test('real BAS-VOLTAGE summary omits indistinguishable generator changes while retaining the B3 adjustment',async()=>{
  const {P,D,s,result}=await setup('BAS-VOLTAGE');
  const original=JSON.stringify(result),index=P.resultGenIndex(result).G233;
  const delta=result.periods[0].after.pg[index]-result.periods[0].before.pg[index];
  assert.ok(Math.abs(delta)>0,'The regression uses the actual nonzero generator adjustment');
  assert.equal(P.num(Math.abs(delta),3),'0');
  const rows=D.resultUI.deviceAdjustments(result);
  assert.equal(rows.some(row=>row.id==='G233'),false);
  assert.equal(rows[0].id,'B3');assert.equal(rows[0].before,1.05);assert.equal(rows[0].after,1.04);
  const html=D.resultUI.overviewHTML(result);
  assert.doesNotMatch(html,/data-id="G233"|调(?:增|减) <strong class="dispatch-number">0<\/strong> MW/);
  assert.match(html,/<strong class="dispatch-number">1.05<\/strong> p.u. → <strong class="dispatch-number">1.04<\/strong> p.u./);
  assert.match(html,/调减 <strong class="dispatch-number">0.01<\/strong> p.u./);
  s.chartGen='G233';assert.match(D.resultUI.generatorsHTML(result),/data-id="G233"/,'The original detailed generator view still exposes the device');
  assert.equal(JSON.stringify(result),original);
});

test('an involved generator with a small meaningful adjustment receives sufficient summary precision',async()=>{
  const {P,D,result}=await setup('Q1'),original=JSON.stringify(result),adjusted=structuredClone(result);
  const index=P.resultGenIndex(result).G81;
  adjusted.periods[0].after.pg[index]=5.99996;
  const row=D.resultUI.deviceAdjustments(adjusted).find(item=>item.id==='G81');
  assert.ok(row);assert.equal(row.digits,5);
  const html=D.resultUI.overviewHTML(adjusted);
  assert.match(html,/<strong class="dispatch-number">6<\/strong> MW → <strong class="dispatch-number">5.99996<\/strong> MW/);
  assert.match(html,/调减 <strong class="dispatch-number">0.00004<\/strong> MW/);
  assert.doesNotMatch(html,/调(?:增|减) <strong class="dispatch-number">0<\/strong> MW/);
  assert.equal(JSON.stringify(result),original);
});

test('numeric emphasis keeps device IDs whole, preserves all text and escapes user markup', () => {
  const {P}=harness({benchmark:true,dispatch:true,manualTimers:true});
  const text='G81 从 6 MW 调减 1 MW，调整后为 5 MW；B3 电压 1.05，L235 限额 80%。<img src=x onerror="bad()"> -1.2e-3';
  const html=P.dispatchNumericText(text);
  for(const token of ['G81','B3','L235','6','1','5','1.05','80%','-1.2e-3'])assert.ok(html.includes('<strong class="dispatch-number">'+token+'</strong>'));
  assert.doesNotMatch(html,/<img|G<strong|B<strong|L<strong/);
  assert.equal(html.replace(/<\/?strong(?: class="dispatch-number")?>/g,''),P.h(text));
});
