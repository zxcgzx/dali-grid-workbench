/** V1.0 public workflow integration: shipped modules and source bytes, without animation timers. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {harness,clone,deferred} from '../app/tests/dynamic-harness.mjs';

const ids=['Q1','Q2','Q3','Q4','BAS-LOAD','BAS-VOLTAGE','BAS-RATING'];
const archive=JSON.parse(fs.readFileSync(new URL('../app/data/reference_result.json',import.meta.url),'utf8'));
const resultPaths=new Set(['data/reference_result.json','/api/archive/ACOTS','data/file16-operating-results.json','data/lbas-operating-results.json']);
const storageKey='platform-a-workspace-v6';
const sum=values=>values.reduce((total,value)=>total+value,0);
function setup(){
  const env=harness({benchmark:true,dispatch:true,manualTimers:true});
  assert.equal(env.control.reducedMotion,true);
  assert.ok(env.P.dispatchHorizon&&env.P.dispatchStream&&env.P.dispatch.resultUI,'The production entry loads all V1.0 modules');
  return {...env,D:env.P.dispatch,H:env.P.dispatchHorizon,S:env.P.dispatchStream};
}
async function model(env,id){
  await env.D.analyze(env.P.benchmark.task(id).prompt);
  await env.D.build();
  assert.ok(env.s.compiled?.spec_hash);assert.ok(env.s.active);
}
async function archiveModel(env){
  env.D.chooseExample('PLAN-4H');
  await env.D.analyze(env.D.state.input);
  assert.equal(env.D.canBuild(),true);
  await env.D.build();
  assert.equal(env.H.isArchive(env.s.compiled.spec),true);
  assert.equal(env.s.compiled.spec.R.periods,16);
}
async function archiveResult(env){
  await archiveModel(env);await env.D.run();
  assert.ok(env.D.currentResult());return env.D.currentResult();
}
function noCurrent(env){
  assert.equal(env.D.currentResult(),null);assert.equal(env.s.result,null);assert.equal(env.s.modelResult,null);
  assert.equal(env.s.compiled,null);assert.equal(env.s.active,null);assert.equal(env.s.draft,null);
  assert.equal(env.D.state.progress.percent,0);assert.equal(env.s.page,'request');
}
function stableCurrent(env){
  const {s,D,S}=env;
  return JSON.stringify({task:s.task,revision:s.revision,prompt:s.prompt,draft:s.draft,compiled:s.compiled,active:s.active,versions:s.versions,result:s.result,
    busy:s.busy,busyText:s.busyText,dispatch:D.state,stream:S.snapshot()});
}

test('switching calculation range clears active results and never lets a cached archive hide a new single-snapshot answer',async()=>{
  const env=setup(),{P,s,D,clock}=env;
  const old=await archiveResult(env),oldHash=old.spec_hash;
  assert.equal(s.resultScope,'operating');assert.equal(D.state.range,'4h');
  D.setRange('single');noCurrent(env);
  assert.equal(D.rangeInfo().periods,1);assert.equal(D.state.range,'single');
  await model(env,'BAS-LOAD');await D.run();
  const single=D.currentResult();
  assert.ok(single);assert.equal(single.question_id,'BAS-LOAD');assert.equal(single.periods.length,1);
  assert.equal(s.resultScope,'model');assert.notEqual(single.spec_hash,oldHash);
  assert.equal(P.resultGenerators(single).length,237);
  D.setRange('4h');noCurrent(env);
  assert.equal(D.rangeInfo().periods,16);
  s.modelResult=single;s.operatingResult=old;
  assert.equal(D.currentResult(),null,'Merely restoring a cached result cannot revive an invalidated model');
  assert.equal(clock.pending,0,'Reduced motion never schedules streaming timers');
});

test('choosing an example only prefills an editable request and does not analyze, build, fetch or solve automatically',async()=>{
  const env=setup(),{P,s,D,S,records,nodes,scope,clock}=env;
  const input=scope.document.createElement('textarea');input.id='dispatch-message';nodes.set(input.id,input);
  const api=P.api,calls=[];
  P.api=async(path,...args)=>{calls.push(path);return api(path,...args);};
  const combos=Array.from({length:13},(_,i)=>'C'+String(i+1).padStart(2,'0'));
  assert.deepEqual([...D.examples()].map(item=>item.id).sort(),[...ids,...combos].sort());
  assert.equal((D.examplesHTML().match(/data-dispatch-example=/g)||[]).length,4);
  assert.match(D.examplesHTML(), /data-ad-route="scenarios"[^>]*>更多调度场景/);
  const library = P.views.scenarios();
  assert.equal((library.match(/data-dispatch-example=/g)||[]).length,20);
  assert.doesNotMatch(library.replace(/<[^>]+>/g,''), /\b(?:Q\d+|C\d{2}|BAS-[A-Z]+)\b|参考答案|题库/);
  for (const id of [...ids,...combos]){
    const task=P.benchmark.task(id);
    assert.ok(library.includes(P.h(task.title)) && library.includes(P.h(task.prompt)));
  }
  D.setRange('4h');
  P.go('scenarios');
  const card={dataset:{dispatchExample:'C13'}};
  const clickTarget={closest:selector=>selector==='[data-dispatch-example]'?card:null};
  for(const listener of env.listeners.get('click')) listener({target:clickTarget});
  assert.equal(D.state.range,'single');
  assert.equal(s.page,'request');
  assert.equal(input.value,P.benchmark.task('C13').prompt);
  for(const id of [...ids,...combos]){
    D.chooseExample(id);
    assert.equal(D.state.input,P.benchmark.task(id).prompt);assert.equal(input.value,D.state.input);
    assert.equal(s.draft,null);assert.equal(s.compiled,null);assert.equal(s.busy,false);assert.equal(S.snapshot().status,'idle');
  }
  assert.equal(calls.length,0);assert.equal(records.fetch.length,0);
  D.chooseExample('BAS-LOAD');
  const edited=D.state.input.replace('上调10%','上调12%');
  assert.notEqual(edited,P.benchmark.task('BAS-LOAD').prompt);
  input.value=edited;D.state.input=edited;
  await P.actions['dispatch-submit']();
  assert.equal(D.state.error,'');assert.equal(s.prompt,edited);assert.equal(s.draft.prompt,edited);
  const patch=s.draft.delta_pi.find(item=>item.entity_id==='B3'&&item.field==='PD');
  assert.equal(patch.operation,'scale');assert.equal(patch.value,1.12);
  assert.equal(P.benchmark.forSpec(s.draft),null,'Editing the example cannot silently retain its previous benchmark answer');
  assert.equal(s.compiled,null);assert.equal(D.currentResult(),null);
  assert.ok(!records.fetch.some(item=>resultPaths.has(item.url)));
  D.chooseExample('PLAN-4H');
  assert.equal(D.state.range,'4h');assert.equal(D.state.input,env.H.archivePrompt);assert.equal(s.draft,null);assert.equal(s.compiled,null);
  assert.equal(D.examples()[0].id,'PLAN-4H');assert.equal(clock.pending,0);
});

test('the full 4-hour workflow exposes every real state and every result tab with consistent metrics',async()=>{
  const env=setup(),{P,s,D,H,S,records,clock}=env;
  const result=await archiveResult(env);
  assert.equal(s.page,'solve','Manual computation waits for explicit result navigation');
  assert.match(P.views.solve(),/data-action="dispatch-open-result"[^>]*>下一步/);
  await D.openResults();
  assert.equal(s.page,'result');assert.equal(s.resultScope,'operating');assert.equal(D.state.status,'complete');
  assert.equal(D.state.progress.percent,100);assert.equal(D.state.progress.done,true);
  assert.equal(s.report.counts.block,0);assert.equal(s.report.spec_hash,s.compiled.spec_hash);
  assert.equal(result.spec_hash,s.compiled.spec_hash);assert.equal(result.model_version,s.active);
  assert.equal(result.solver_executed_now,false);assert.equal(result.executed_solver,archive.executed_solver);
  assert.equal(P.resultGenerators(result).length,235);assert.equal(S.snapshot().status,'complete');
  assert.deepEqual(records.fetch.filter(item=>resultPaths.has(item.url)).map(item=>item.url),['data/reference_result.json']);
  assert.equal(H.isArchive(s.compiled.spec),true);
  const tabs=['overview','map','geography','voltage','generators','periods'];
  let states=0,pages=0;
  for(const mode of archive.scenarios){
    P.selectResultScenario(mode.id);
    assert.equal(result.selected_scenario,mode.id);assert.equal(result.periods.length,16);
    for(let index=0;index<16;index++){
      P.selectResultPeriod(index);
      const source=mode.periods[index],m=D.resultUI.metrics(D.currentResult());
      assert.equal(P.period().t,index+1);assert.equal(P.period().scenario_id,mode.id);
      assert.equal(m.minimum,Math.min(...source.after.vm));assert.equal(m.maximum,Math.max(...source.after.vm));
      assert.equal(m.generation,sum(source.after.pg));assert.equal(m.generationBefore,null);
      assert.equal(m.loss,source.recorded.loss_MW);assert.equal(m.objective,archive.objective);
      assert.equal(m.minimumBus,P.case.buses[source.after.vm.indexOf(m.minimum)].id);
      assert.equal(m.voltageComplete,true);assert.ok(m.violations>0,'Original voltage violations remain visible');
      assert.equal(P.resultEntity('G235').bus,'B176');assert.equal(P.resultGenIndex()['G235'],234);
      for(const tab of tabs){
        s.tabs.result=tab;D.state.resultTab=tab;
        const html=P.views.result();
        assert.match(html,new RegExp('dr-result-body is-'+tab));
        assert.match(html,/data-period="15"/);assert.match(html,/T16/);
        assert.match(html,new RegExp('第 '+(index+1)+' 时段'));
        assert.doesNotMatch(html,/\bNaN\b|\bundefined\b|Infinity/);
        if(tab==='overview')assert.match(html,/最低运行点电压/);
        if(tab==='map')assert.match(html,/dr-network-view/);
        if(tab==='geography')assert.match(html,/大理区域底图已显示/);
        if(tab==='voltage')assert.match(html,/母线电压明细/);
        if(tab==='generators'){
          assert.match(html,/data-id="G235"/);assert.doesNotMatch(html,/data-id="G23[67]"/);
          assert.doesNotMatch(html,/调整前总出力|调整前 \/ MW/);
        }
        if(tab==='periods')assert.match(html,/16时段运行指标/);
        pages++;
      }
      states++;
    }
  }
  assert.equal(states,48);assert.equal(pages,288);assert.equal(clock.pending,0);
  assert.ok(D.currentResult(),'The final contingency at T16 remains tied to the active model');
});

for(const id of ids)test(id+' selected as 4 hours gets a new model and refuses all old answers without a solver',async()=>{
  const env=setup(),{P,s,D,H,records,clock}=env;
  D.setRange('4h');D.chooseExample(id);
  await D.analyze(D.state.input);await D.build();
  const compiled=s.compiled,frozen=P.benchmark.task(id).compiled;
  assert.equal(D.state.range,'4h');assert.equal(s.draft.R.periods,16);assert.equal(s.draft.base_spec.R.periods,1);
  assert.equal(H.isHorizon(s.draft),true);assert.equal(H.isArchive(s.draft),false);
  assert.notEqual(compiled.spec_hash,frozen.spec_hash);assert.equal(compiled.base_compiled.spec_hash,frozen.spec_hash);
  assert.equal(compiled.reference_provenance.answer_available,false);assert.equal(compiled.requires_new_computation,true);
  assert.equal(D.canBuild(),true);assert.equal(s.draft.required_inputs.load_profiles,'required');
  P.actions['dispatch-export-model']();
  const download=records.downloads.at(-1);
  assert.equal(download.value.spec.R.periods,16);assert.equal(download.value.compiled.base_compiled.spec_hash,frozen.spec_hash);
  assert.equal(download.value.solver_request.spec_hash,compiled.spec_hash);
  s.operatingResult={...archive,spec_hash:'another-plan',model_version:s.active};
  assert.equal(D.currentResult(),null);
  P.config.solver.baseUrl='';
  await assert.rejects(D.run(),/连接.*MATLAB.*COPT|计算服务/);
  assert.equal(s.report.counts.block,0);assert.equal(s.report.spec_hash,compiled.spec_hash);
  assert.equal(D.currentResult(),null);assert.equal(s.result,null);assert.equal(s.modelResult,null);
  assert.ok(D.state.progress.percent<100);assert.equal(D.state.progress.done,false);
  assert.equal(records.fetch.filter(item=>resultPaths.has(item.url)).length,0,'The new model cannot fetch a standard result or the 235-generator archive');
  assert.equal(clock.pending,0);
});

test('a hard constraint after a finished 4-hour plan invalidates it and cannot quietly reuse the archive',async()=>{
  const env=setup(),{s,D,records}=env;
  await archiveResult(env);
  const reads=records.fetch.filter(item=>resultPaths.has(item.url)).length;
  const addition='母线B3的电压下限设为0.95 p.u.';
  await assert.rejects(D.addConstraint(addition),/4小时|新.*模型/);
  assert.equal(D.currentResult(),null);assert.equal(s.compiled,null);assert.equal(s.result,null);
  assert.equal(D.state.pendingConstraint,addition);assert.equal(D.state.pendingRequest,true);
  await assert.rejects(D.run(),/补充|尚未应用/);
  assert.equal(records.fetch.filter(item=>resultPaths.has(item.url)).length,reads);
});

test('4-hour parsed and built workspaces restore to the same full model, and version selection synchronizes range',async()=>{
  const initial=setup();
  initial.D.chooseExample('PLAN-4H');await initial.D.analyze(initial.D.state.input);
  assert.equal(initial.s.compiled,null);
  const saved=initial.P.saveWork();assert.equal(saved.dispatch.range,'4h');
  const restored=setup();restored.storage.set(storageKey,initial.storage.get(storageKey));
  await restored.P.actions['restore-work']();
  const {P,s,D,H,clock}=restored;
  assert.equal(D.state.error,'');assert.equal(D.state.range,'4h');assert.equal(s.page,'model');
  assert.equal(H.isArchive(s.compiled.spec),true);assert.equal(s.draft.R.periods,16);assert.equal(D.currentResult(),null);
  assert.equal(s.compiled.spec_hash,(await H.compile(s.draft)).spec_hash);
  await D.run();assert.equal(D.currentResult().periods.length,16);
  const archiveVersion=s.active,archiveHash=s.compiled.spec_hash;
  P.saveWork();
  const builtRestore=setup();builtRestore.storage.set(storageKey,restored.storage.get(storageKey));
  await builtRestore.P.actions['restore-work']();
  assert.equal(builtRestore.D.state.error,'');assert.equal(builtRestore.D.state.range,'4h');
  assert.equal(builtRestore.s.active,archiveVersion);assert.equal(builtRestore.s.compiled.spec_hash,archiveHash);
  assert.equal(builtRestore.D.currentResult(),null,'Saved model packages do not claim a new calculation or smuggle results');
  D.setRange('single');await model(restored,'Q2');
  const singleVersion=s.active,singleHash=s.compiled.spec_hash;
  assert.notEqual(singleVersion,archiveVersion);
  P.chooseVersion(archiveVersion);
  assert.equal(s.active,archiveVersion);assert.equal(s.compiled.spec_hash,archiveHash);assert.equal(D.state.range,'4h');assert.equal(D.rangeInfo().periods,16);
  assert.equal(H.isArchive(s.draft),true);assert.equal(D.state.status,'ready');assert.equal(D.state.pendingRequest,false);
  if(D.currentResult())assert.equal(D.currentResult().spec_hash,archiveHash);
  P.chooseVersion(singleVersion);
  assert.equal(s.active,singleVersion);assert.equal(s.compiled.spec_hash,singleHash);assert.equal(D.state.range,'single');assert.equal(D.rangeInfo().periods,1);
  assert.equal(H.isHorizon(s.draft),false);assert.equal(D.currentResult(),null);
  await D.run();assert.equal(D.currentResult().question_id,'Q2');assert.equal(D.currentResult().periods.length,1);
  assert.equal(clock.pending,0);
});

test('a saved unapplied 4-hour constraint remains visible and blocks the old plan after restoring',async()=>{
  const initial=setup();await archiveResult(initial);
  const addition='机组G82的有功出力上限设为4 MW';
  await assert.rejects(initial.D.addConstraint(addition));initial.P.saveWork();
  const restored=setup();restored.storage.set(storageKey,initial.storage.get(storageKey));
  await restored.P.actions['restore-work']();
  assert.equal(restored.D.state.range,'4h');assert.equal(restored.D.state.pendingConstraint,addition);
  assert.equal(restored.D.state.input,addition);assert.equal(restored.D.state.pendingRequest,true);
  assert.equal(restored.s.compiled,null);assert.equal(restored.s.active,null);assert.equal(restored.D.currentResult(),null);
  await assert.rejects(restored.D.run(),/补充|尚未应用/);
  assert.equal(restored.records.fetch.filter(item=>resultPaths.has(item.url)).length,0);
});

for(const phase of ['analyze','build'])for(const late of ['success','failure'])test('stopped '+phase+' '+late+' cannot overwrite or unlock a newer task awaiting its API',async()=>{
  const env=setup(),{P,s,D,S,clock}=env;
  if(phase==='build')await D.analyze(P.benchmark.task('Q1').prompt);
  const oldStarted=deferred(),oldGate=deferred(),newStarted=deferred(),newGate=deferred(),api=P.api;
  const route=phase==='analyze'?'/api/analyze':'/api/compile';
  P.api=async(path,body,...args)=>{
    if(path===route){
      const id=phase==='analyze'?(body.prompt===P.benchmark.task('Q1').prompt?'Q1':body.prompt===P.benchmark.task('Q4').prompt?'Q4':'other'):body.spec.benchmark?.id;
      if(id==='Q1'){oldStarted.resolve();await oldGate.promise;if(late==='failure')throw Error('late old request failure');}
      if(id==='Q4'){newStarted.resolve();await newGate.promise;}
    }
    return api(path,body,...args);
  };
  const old=phase==='analyze'?D.analyze(P.benchmark.task('Q1').prompt):D.build();
  const oldOutcome=old.then(()=>({unexpectedSuccess:true}),error=>error);
  await oldStarted.promise;
  assert.equal(s.busy,true);assert.equal(S.snapshot().isActive,true);
  const oldTask=s.task.id;
  D.stop();assert.equal(s.busy,false);assert.equal(S.snapshot().status,'cancelled');
  clock.advance(1);P.actions['new-task']();
  assert.notEqual(s.task.id,oldTask);
  if(phase==='build')await D.analyze(P.benchmark.task('Q4').prompt);
  const fresh=phase==='analyze'?D.analyze(P.benchmark.task('Q4').prompt):D.build();
  await newStarted.promise;
  assert.equal(s.busy,true);assert.equal(S.snapshot().isActive,true);
  const held=stableCurrent(env);
  oldGate.resolve();
  const error=await oldOutcome;
  assert.equal(error.name,'AbortError','A late old API success or failure is normalized as cancellation');
  assert.equal(stableCurrent(env),held,'The old promise may not change new task data, errors, streaming state or busy flags');
  assert.equal(s.busy,true);assert.equal(D.state.error,'');
  newGate.resolve();await fresh;
  assert.equal(s.busy,false);assert.equal(s.draft.benchmark.id,'Q4');assert.equal(D.state.error,'');
  assert.equal(S.snapshot().status,'complete');
  if(phase==='build'){assert.equal(s.compiled.spec.benchmark.id,'Q4');assert.equal(D.state.status,'ready');}
  else assert.equal(D.state.status,'parsed');
  assert.equal(clock.pending,0);
});
