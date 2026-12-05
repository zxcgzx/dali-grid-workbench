/** Request handoff exercises the shipped compiler; no numerical answer is fabricated. */
import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {harness,clone} from '../app/tests/dynamic-harness.mjs';

const setup=()=>{
  const env=harness({benchmark:true,dispatch:true,manualTimers:true});
  return {...env,D:env.P.dispatch};
};
async function model(env,id='Q3'){
  await env.D.analyze(env.P.benchmark.task(id).prompt);
  await env.D.build();
}
const json=value=>JSON.parse(JSON.stringify(value));

test('combination questions rebuild and export their simultaneous conditions without reusing a parent answer',async()=>{
  const env=setup(),{P,s,D,records}=env;
  P.dispatchStream.configure({enabled:false});
  const questions=P.benchmark.cases().filter(task=>/^C\d{2}$/.test(task.id));
  assert.equal(questions.length,13);
  const identities=new Set();
  for (const {id,prompt} of questions) {
    await D.analyze(prompt);
    await D.build();
    const request=json(D.solverRequest()),task=P.benchmark.task(id);
    assert.equal(s.draft.benchmark.id,id);
    assert.equal(request.spec_hash,task.compiled.spec_hash);
    assert.equal(D.executionStatus(),'recheck');
    assert.equal(task.reference_result,undefined);
    assert.equal(s.compiled.scale.base_constraint_instances,null);
    assert.equal(s.compiled.reference_provenance.answer_available,false);
    assert.ok(!identities.has(request.spec_hash));
    identities.add(request.spec_hash);
    assert.deepEqual(json(s.compiled.changes).map(row=>[row.object,row.field,row.after]),
      request.spec.delta_pi.map(row=>[row.entity_id,row.field,row.value]));
    for (const sourceId of request.spec.benchmark.source_ids) {
      const source=P.benchmark.task(sourceId);
      assert.notEqual(request.spec_hash,source.compiled.spec_hash);
      if(sourceId.startsWith('BAS-')) {
        const patch=source.spec.delta_pi[0];
        assert.ok(s.compiled.formulas.some(row=>row.id==='BAS-PARAMETER-'+patch.field));
        assert.ok(D.conditions().some(row=>row.objects.includes(patch.entity_id) && row.text.includes(P.num(patch.value,6))));
      }
    }
    const changed=json(request.spec);changed.delta_pi.at(-1).value+=1;
    await assert.rejects(P.api('/api/compile',{spec:changed}));
  }
  const last=json(D.solverRequest());
  P.actions['dispatch-export-model']();
  assert.deepEqual(json(records.downloads.at(-1).value.solver_request),last);
  P.actions['save-work']();
  await P.actions['restore-work']();
  assert.deepEqual(json(D.solverRequest()),last);
});

test('every combination one-click example reaches its own precomputed AC result and cannot count as a fresh solve',async()=>{
  const {P,D,s}=setup();
  P.dispatchStream.configure({enabled:false});
  for(const task of P.benchmark.cases().filter(task=>/^C\d{2}$/.test(task.id))){
    D.fillRequest(task.prompt,'single');
    const result=await D.autoDispatch(task.prompt);
    assert.equal(s.page,'result',task.id);
    assert.equal(result.question_id,task.id);
    assert.equal(result.spec_hash,P.benchmark.task(task.id).compiled.spec_hash);
    assert.equal(result.source_origin,'calculated_combination_plan');
    assert.equal(result.solver_executed_now,false);
    assert.equal(result.calculation.status,'feasible');
    assert.ok(Number.isFinite(result.objective));
    assert.equal(result.periods[0].after.pf.length,1000);
    assert.equal(result.periods[0].after.vm.length,905);
    const business=result.verification.checks.find(row=>row.id==='business').detail;
    if (task.id==='C11') assert.match(business,/合计实发 [\d.]+ MW（上限 11 MW）.*B3 有功负荷.*B3 电压/);
    if (task.id==='C13') assert.match(business,/送出断面有功 [\d.]+ MW（上限 14 MW）.*最大电流 [\d.]+ A/);
    if (task.id==='C07') assert.match(business,/L428 已按检修计划退出/);
    const verdict=await P.file16SolveCheck(task.id,result,s.compiled,{modelVersion:s.active});
    assert.equal(verdict.source,'recheck');
    assert.equal(verdict.status,'unavailable');
  }
  P.config.solver={baseUrl:'https://solver.example.invalid'};
  assert.equal(D.executionStatus(),'service-ready');
  let submitted;
  P.remote=async(service,payload)=>{submitted=payload;throw Error('test-solver-offline');};
  await assert.rejects(D.run(),/test-solver-offline/);
  assert.equal(submitted.spec_hash,P.benchmark.task('C13').compiled.spec_hash);
  assert.equal(D.currentResult(),null);
});

test('only a built current model can be exported for calculation',async()=>{
  const env=setup(),{P,s,D,records}=env;
  assert.equal(D.executionStatus(),'unprepared');
  assert.throws(()=>D.solverRequest(),/生成当前模型/);
  await model(env);
  assert.equal(D.executionStatus(),'recheck');
  assert.doesNotMatch(P.views.solve(),/dr-service-required|导出计算请求/);
  const request=D.solverRequest();
  assert.equal(request.task_id,s.task.id);assert.equal(request.model_version,s.active);
  assert.equal(request.case_id,'DALI905');assert.equal(request.data_sha256,P.case.sha256);
  assert.equal(request.spec_hash,s.compiled.spec_hash);assert.equal(request.solver,'COPT');
  assert.deepEqual(json(request.spec),json(s.compiled.spec));
  request.spec.level='invalid';
  assert.equal(s.compiled.spec.level,'L-Pro','Export is an isolated copy of the active model');
  D.state.pendingConstraint='尚未解析的条件';
  assert.throws(()=>D.solverRequest(),/生成当前模型/);
  await P.actions['dispatch-export-solver-request']();
  assert.equal(records.downloads.length,0);
  assert.equal(D.executionStatus(),'unprepared');
  D.state.pendingConstraint='';s.active='stale-model-version';
  assert.throws(()=>D.solverRequest(),/模型或计算范围已变化/);
});

test('a successful HTTP response with an obsolete model type explains service incompatibility and cannot be built',async()=>{
  const env=setup(),{P,s,D}=env;
  await model(env,'BAS-LOAD');await D.run();
  const old=clone(D.currentResult()),api=P.api;
  P.api=async(route,body,...rest)=>{
    if(route!=='/api/analyze')return api(route,body,...rest);
    const spec=clone(P.benchmark.task('BAS-LOAD').spec);spec.level='L1';return spec;
  };
  await assert.rejects(D.analyze('将母线B3的有功负荷上调12%，保持现有模型结构不变。'),/不兼容.*L-Bas.*L-Pro.*更新建模服务/);
  assert.doesNotMatch(D.state.error,/L1|L2|L3|L4/);
  assert.equal(s.draft,null);assert.equal(s.compiled,null);assert.equal(D.currentResult(),null);
  assert.equal(D.canBuild(),false);assert.equal(D.state.pendingRequest,true);
  s.result=old;assert.equal(D.currentResult(),null);
  assert.throws(()=>D.solverRequest(),/生成当前模型/);
});

test('changed hard constraints have an actionable service handoff without reviving the original result',async()=>{
  const env=setup(),{P,s,D,records}=env;
  await model(env);await D.run();
  const previous=clone(D.currentResult());
  await D.addConstraint('机组G82有功出力上限为4MW。');
  assert.notEqual(s.compiled.spec_hash,previous.spec_hash);
  assert.equal(D.currentResult(),null);assert.equal(D.executionStatus(),'service-required');
  await assert.rejects(D.run(),/MATLAB \+ COPT 计算服务/);
  const html=P.views.solve();
  assert.match(html,/当前条件需要重新计算/);
  assert.match(html,/data-action="dispatch-configure-solver"/);
  assert.match(html,/data-action="dispatch-export-solver-request"/);
  await P.actions['dispatch-export-solver-request']();
  const exported=records.downloads.at(-1);
  assert.equal(exported.name,'905-计算请求.json');
  assert.deepEqual(json(exported.value),json(D.solverRequest()));
  assert.equal(exported.value.derived_model.additions.find(item=>item.entity_id==='G82').upper,4);
  assert.equal(exported.value.spec_hash,s.compiled.spec_hash);
  assert.equal(exported.value.model_version,s.active);
  assert.equal(D.state.progress.done,false);assert.ok(D.state.progress.percent<100);
  assert.equal(D.currentResult(),null);
  P.actions['dispatch-configure-solver']();
  assert.equal(s.page,'data');assert.equal(s.tabs.data,'services');
});

test('single-snapshot exports and the actual remote handoff use the same complete request without credentials',async()=>{
  const env=setup(),{P,s,D,records}=env;
  await model(env);
  await D.addConstraint('机组G82有功出力上限为4MW。');
  P.config.solver={baseUrl:'https://solver.example.invalid',apiKey:'PRIVATE-TEST-KEY',model:'private-model-name'};
  const expected=json(D.solverRequest());
  P.actions['dispatch-export-model']();
  assert.deepEqual(json(records.downloads.at(-1).value.solver_request),expected);
  await P.actions['dispatch-export-solver-request']();
  assert.deepEqual(json(records.downloads.at(-1).value),expected);
  assert.doesNotMatch(JSON.stringify(expected),/PRIVATE-TEST-KEY|private-model-name|solver\.example\.invalid/);
  assert.equal(D.executionStatus(),'service-ready');
  let captured;
  P.remote=async(service,body)=>{captured={service,body:json(body)};throw Error('captured-request-only');};
  await assert.rejects(D.run(),/captured-request-only/);
  assert.equal(captured.service,'solver');assert.deepEqual(captured.body,expected);
  assert.equal(s.result,null);assert.equal(D.currentResult(),null);
});

test('a new four-hour request includes the full base model and required input series in both handoffs',async()=>{
  const env=setup(),{P,s,D,records}=env;
  D.setRange('4h');await model(env);
  await D.addConstraint('机组G82有功出力上限为4MW。');
  const expected=json(D.solverRequest());
  assert.equal(expected.spec.R.periods,16);
  assert.equal(expected.base_compiled.spec.R.periods,1);
  assert.equal(expected.base_compiled.spec.additions.find(item=>item.entity_id==='G82').upper,4);
  assert.equal(expected.required_inputs.periods,16);assert.equal(expected.required_inputs.step_minutes,15);
  assert.equal(expected.required_inputs.load_profiles,'required');
  assert.equal(expected.required_inputs.renewable_profiles,'required');
  assert.equal(expected.required_inputs.intertemporal_limits,'required');
  assert.equal(expected.required_inputs.initial_state,'required');
  P.actions['dispatch-export-model']();
  assert.deepEqual(json(records.downloads.at(-1).value.solver_request),expected);
  P.config.solver={baseUrl:'https://solver.example.invalid'};
  let captured;
  P.remote=async(service,body)=>{captured=json(body);throw Error('captured-four-hour-request');};
  await assert.rejects(D.run(),/captured-four-hour-request/);
  assert.deepEqual(captured,expected);
  assert.equal(D.currentResult(),null);assert.equal(s.result,null);
  D.setRange('single');
  assert.throws(()=>D.solverRequest(),/生成当前模型/);
});

test('editing the full load requirement exports the changed value rather than the stored ten-percent answer',async()=>{
  const env=setup(),{P,s,D}=env;
  await model(env,'BAS-LOAD');await D.run();
  const old=clone(D.currentResult());
  await D.analyze(P.benchmark.task('BAS-LOAD').prompt.replace('上调10%','上调12%'));
  await D.build();
  const request=D.solverRequest(),patch=request.spec.delta_pi.find(item=>item.entity_id==='B3'&&item.field==='PD');
  assert.equal(request.spec.level,'L-Bas');assert.equal(patch.operation,'scale');assert.equal(patch.value,1.12);
  assert.notEqual(request.spec_hash,old.spec_hash);assert.equal(P.benchmark.forSpec(request.spec),null);
  assert.equal(D.executionStatus(),'service-required');
  // The generic validation route is outside this harness's network fixtures.
  // Run the real validator rather than injecting a synthetic successful report.
  const api=P.api;
  P.api=async(route,body,...rest)=>{
    if(route!=='/api/validate')return api(route,body,...rest);
    const response=spawnSync(process.env.PYTHON||'python3',['-c','import json,sys,engine; print(json.dumps(engine.validation(json.load(sys.stdin)),ensure_ascii=False,allow_nan=False))'],{
      cwd:fileURLToPath(new URL('../app/',import.meta.url)),input:JSON.stringify(body.spec),encoding:'utf8',maxBuffer:8*1024*1024
    });
    assert.equal(response.status,0,response.stderr);return JSON.parse(response.stdout);
  };
  await assert.rejects(D.run(),/MATLAB \+ COPT/);
  assert.equal(s.report.counts.block,0);
  assert.equal(s.result,null);assert.equal(D.currentResult(),null);
});
