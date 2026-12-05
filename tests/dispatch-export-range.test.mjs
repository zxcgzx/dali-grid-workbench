/** Report rendering only: synthetic external states are confined to this test. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {harness,clone} from '../app/tests/dynamic-harness.mjs';

async function externalReport() {
  const env=harness({benchmark:true,dispatch:true}),{P,s}=env,H=P.dispatchHorizon;
  const spec=await H.extend(P.benchmark.task('Q3').spec,'4h');
  spec.conditions.forEach(item=>{item.confirmed=true;});
  const compiled=await H.compile(spec);
  P.dispatch.state.range='4h';s.draft=clone(spec);P.saveVersion(compiled,'report fixture');
  const periods=Array.from({length:16},(_,index)=>{
    const vm=Array(905).fill(1),pf=Array(1000).fill(0),pt=Array(1000).fill(0),status=Array(1000).fill(1);
    vm[index]=.9+index*.001;vm[index+100]=1.05+index*.002;pf[0]=5+index;pt[0]=-4;status[1]=0;
    return {t:index+1,after:{vm,va:Array(905).fill(0),pg:Array(237).fill(index+1),qg:Array(237).fill(0),pf,qf:Array(1000).fill(0),pt,qt:Array(1000).fill(0),branch_status:status,gen_status:Array(237).fill(1)}};
  });
  const result={
    schema_version:'calculation-result.1',id:'REPORT-FIXTURE-ONLY',title:'4小时报告测试',origin:'external',
    case_id:'DALI905',data_sha256:P.case.sha256,spec_hash:compiled.spec_hash,model_version:s.active,
    status:'optimal',objective:4321.98765,period_minutes:15,solver_executed_now:true,executed_solver:'COPT',computation_id:'report-fixture-only',
    horizon_calculation:{base_spec_hash:compiled.base_compiled.spec_hash,periods:16,step_minutes:15,constraint_application:'each_period',intertemporal_constraints_applied:true},
    validation:{AC_states_pass:16,intertemporal_constraints_pass:true,original_constraints_pass:true},
    input_series:{source_id:'synthetic-report-fixture',intertemporal_limits:[{kind:'ramp',unit:'MW',source:'test'}],initial_state:clone(periods[0].after),periods:periods.map(period=>({t:period.t,pd_mw:Array(905).fill(0),qd_mvar:Array(905).fill(0),renewable_available_mw:{G81:6,G82:6}}))},
    periods
  };
  result.horizon_verification=await H.verifyExternal(spec,result,{modelVersion:s.active});
  P.setResult(result);
  return env;
}

function exportHTML(env) {
  env.P.actions['export-run']();
  const report=env.records.downloads.at(-1);
  assert.equal(report.mime,'text/html');
  return report.value;
}

test('external 4-hour reports include all T01–T16 states and actual voltage, generation and loss values',async()=>{
  const env=await externalReport(),{P}=env,html=exportHTML(env);
  const rows=[...html.matchAll(/<tr data-result-period="(\d+)">([\s\S]*?)<\/tr>/g)];
  assert.deepEqual(rows.map(row=>Number(row[1])),Array.from({length:16},(_,index)=>index+1));
  for(let index=0;index<16;index++){
    const cells=[...rows[index][2].matchAll(/<td>([\s\S]*?)<\/td>/g)].map(match=>match[1]);
    assert.deepEqual(cells,[
      'T'+String(index+1).padStart(2,'0'),P.num(.9+index*.001,6),P.case.buses[index].id,
      P.num(1.05+index*.002,6),P.num(237*(index+1),6),P.num(index+1,6),'L2'
    ]);
  }
  assert.match(html,/4小时发电电量 \/ MWh/);
  assert.ok(html.includes('8,058'),'Generation energy must sum all sixteen distinct states');
  assert.match(html,/4小时网损电量 \/ MWh/);
  assert.match(html,/<strong>34<\/strong>/,'Loss energy must be 0.25 × (1 + … + 16) MWh');
  assert.ok(html.includes(P.num(4321.98765,6)));
  assert.match(html,/16时段结果与输入完整/);
  assert.doesNotMatch(html,/调整前|前后对比|改善率/,'No before state or improvement may be invented');
});

test('external 4-hour report export rejects stale bindings and incomplete period data',async()=>{
  const env=await externalReport(),{P,s,records}=env;
  const original=clone(s.result),count=records.downloads.length;
  for(const mutate of [r=>r.model_version='wrong-version',r=>r.spec_hash='wrong-hash',r=>r.period_minutes=60,r=>r.periods.pop(),r=>r.periods[15].t=1,r=>r.periods[7].after.vm.pop(),r=>r.periods[9].after.pt[0]=NaN]){
    s.result=clone(original);mutate(s.result);
    assert.throws(()=>P.actions['export-run'](),/不一致|不完整/);
    assert.equal(records.downloads.length,count);
  }
});

test('the existing three-scenario archive report retains its complete 48-state path',()=>{
  const env=harness({benchmark:true,dispatch:true}),{P}=env;
  const archive=JSON.parse(fs.readFileSync(new URL('../app/data/reference_result.json',import.meta.url)));
  P.validateOperatingResult(archive);P.setResult(archive);
  const html=exportHTML(env),rows=[...html.matchAll(/<tr data-result-period="(\d+)" data-scenario="([^"]+)"/g)];
  assert.equal(rows.length,48);
  for(const id of ['BASE','B0876','G0192'])assert.deepEqual(rows.filter(row=>row[2]===id).map(row=>Number(row[1])),Array.from({length:16},(_,index)=>index+1));
  assert.doesNotMatch(html,/result-horizon-report/);
});

test('the single-snapshot verified report still uses the original business result path',async()=>{
  const env=harness({benchmark:true,dispatch:true}),{P}=env,D=P.dispatch;
  await D.analyze(P.benchmark.task('Q3').prompt);await D.build();await D.run();
  const html=exportHTML(env);
  assert.match(html,/data-benchmark-reference="Q3"/);
  assert.doesNotMatch(html,/result-horizon-report|16时段运行总览/);
});
