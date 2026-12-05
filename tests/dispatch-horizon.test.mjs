import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';

const root=new URL('../',import.meta.url);
const bytes=name=>fs.readFileSync(new URL(name,root));
const read=name=>bytes(name).toString('utf8');
const clone=value=>JSON.parse(JSON.stringify(value));
const data=JSON.parse(read('app/data/case905.json'));
const catalog=JSON.parse(read('app/data/file16-benchmark.json'));
const archiveBytes=bytes('app/data/reference_result.json');
const archive=JSON.parse(archiveBytes);
const singleData=JSON.parse(read('app/data/file16-operating-results.json'));

function harness({webCrypto=true,fetchBytes=archiveBytes}={}) {
  const P={case:clone(data),state:{active:'V2'},h:String,num:String,api:async()=>{throw Error('Network disabled in this test');}};
  P.branchIndex=Object.fromEntries(P.case.branches.map((row,index)=>[row.id,index]));
  const g={PA:P,...webCrypto?{crypto:crypto.webcrypto}:{}};
  let fetchCount=0;
  const sandbox={window:g,TextEncoder,TextDecoder,Uint8Array,Uint32Array,DataView,Map,Set,console,
    fetch:async(path,options)=>{
      assert.equal(path,'data/reference_result.json');assert.equal(options.credentials,'same-origin');fetchCount++;
      return {ok:true,arrayBuffer:async()=>Uint8Array.from(fetchBytes).buffer};
    }
  };
  vm.createContext(sandbox);
  for(const name of ['benchmark','dispatch-constraints','result-runtime','dispatch-horizon']){
    vm.runInContext(read('app/'+name+'.js'),sandbox);
    if(name==='benchmark')P.benchmark.install(clone(catalog));
  }
  return {P,H:P.dispatchHorizon,base:id=>P.benchmark.task(id).spec,fetchCount:()=>fetchCount};
}
const confirmed=spec=>{spec.conditions.forEach(item=>{item.confirmed=true;});return spec;};

test('time scope is explicit and archive matching never accepts changed business requirements',()=>{
  const {H}=harness();
  assert.deepEqual(clone(H.rangeInfo('single')),{id:'single',label:'单断面',periods:1,step_minutes:null,hours:null});
  assert.deepEqual(clone(H.rangeInfo('4h')),{id:'4h',label:'4小时',periods:16,step_minutes:15,hours:4});
  assert.throws(()=>H.rangeInfo('8h'),/请选择/);
  const range=H.rangeInfo('4h');range.periods=1;assert.equal(H.rangeInfo('4h').periods,16);
  for(const prompt of [H.archivePrompt,' 查看 4 小时运行计划。','分析现有16时段运行计划'])assert.equal(H.matchesArchivePrompt(prompt),true);
  for(const prompt of [H.archivePrompt+'母线B3电压不低于0.95 p.u.','查看4小时运行计划并将机组G82调至4MW','未来4小时线路235不超过80%','查看8小时运行计划','']){
    assert.equal(H.matchesArchivePrompt(prompt),false);assert.throws(()=>H.createArchiveSpec(prompt),/需求已改变/);
  }
});

test('the 235-generator archive has its own objective, binding and source units',async()=>{
  const {P,H}=harness(),spec=H.createArchiveSpec(),compiled=await H.compile(spec);
  assert.equal(P.benchmark.forSpec(spec),null);assert.equal(spec.R.periods,16);assert.equal(spec.R.generator_count,235);
  assert.equal(spec.dispatch_horizon.kind,'archive');assert.equal(spec.R.execution_mode,'review_existing_plan');
  assert.match(compiled.objective,/0\.25\\sum_\{t=1\}\^\{16\}/);assert.match(compiled.objective,/100\\sum_\{g=1\}\^\{235\}/);
  assert.match(compiled.objective,/10\^\{4\}/);assert.match(compiled.objective,/10\^\{-4\}/);
  assert.equal(compiled.scale.states,48);assert.equal(compiled.scale.total_variables,196336);assert.equal(compiled.scale.base_constraint_instances,282688);
  assert.equal(compiled.reference_provenance.answer_available,true);assert.equal(compiled.solver_called,false);
  assert.match(compiled.code,/No solver has been called/);assert.doesNotMatch(compiled.code,/run_study|run_file16/);
  assert.equal(compiled.variables.find(item=>item.name==='机组有功出力').unit,'p.u.');
});

test('archive aliases and confirmations have the same semantic hash, including without WebCrypto',async()=>{
  const {H}=harness(),fallback=harness({webCrypto:false}).H;
  const first=await H.compile(H.createArchiveSpec()),second=await H.compile(confirmed(H.createArchiveSpec('查看4小时运行计划')));
  assert.equal(first.spec_hash,second.spec_hash);assert.equal(first.spec_hash,(await fallback.compile(clone(first.spec))).spec_hash);
  assert.match(first.spec_hash,/^[a-f0-9]{64}$/);
});

test('all archive fields are immutable except confirmation and known prompt aliases',async()=>{
  const {H}=harness();
  for(const mutate of [s=>s.R.periods=1,s=>s.R.solver='other',s=>s.s.objectives[0].weight=1,s=>s.conditions[0].text='replace',s=>s.additions=[{kind:'bus_voltage'}],s=>s.dispatch_horizon.archive_sha256='0'.repeat(64),s=>s.delta_pi.push({entity_id:'G81',field:'PMAX',value:4}),s=>s.prompt+='且电压不低于0.95']){
    const spec=H.createArchiveSpec();mutate(spec);await assert.rejects(H.compile(spec));
  }
  await assert.rejects(H.extend(H.createArchiveSpec(),'single'),/包含16个时段/);
});

test('all 48 actual states survive loading with exact source provenance and no invented comparisons',async()=>{
  const {H,fetchCount}=harness(),spec=confirmed(H.createArchiveSpec()),events=[];
  const result=await H.runArchive({spec,modelVersion:'V2',onProgress:event=>events.push(clone(event))});
  assert.equal(fetchCount(),1);assert.deepEqual(events.map(event=>event.index),[1,2,3,4,5]);assert(events.every(event=>event.total===5));
  assert.equal(result.spec_hash,(await H.compile(spec)).spec_hash);assert.equal(result.model_version,'V2');
  assert.equal(result.origin,'archive');assert.equal(result.solver_executed_now,false);assert.equal(result.executed_solver,archive.executed_solver);
  assert.equal(result.devices.generators.length,235);assert.equal(result.devices.generators[234].bus,'B176');
  assert.equal(result.periods.length,16);assert.equal(result.periods[15].t,16);assert.equal(result.selected_scenario,'BASE');
  assert.deepEqual(clone(result.source),archive.source);assert.equal(JSON.stringify(result.scenarios),JSON.stringify(archive.scenarios));
  assert(result.scenarios.every(mode=>mode.periods.every(period=>period.before===null&&period.comparison_available===false)));
  assert.notDeepEqual(clone(result.periods[0].after.pg),clone(result.periods[15].after.pg));
  assert.equal(result.periods[0].after.pg.length,235);assert.equal(result.horizon_verification.states_verified,48);
  assert.equal(result.validation.original_voltage_limits_pass,false);assert.equal(result.flow_validation.source_validation_is_separate,true);
  assert(result.horizon_verification.checks.some(check=>check.status==='warn'));
});

test('archive byte corruption, stale request and cancellation cannot produce a result',async()=>{
  const corrupted=Buffer.from(archiveBytes);corrupted[corrupted.length-1]=32;
  const bad=harness({fetchBytes:corrupted}),spec=confirmed(bad.H.createArchiveSpec());
  await assert.rejects(bad.H.runArchive({spec,modelVersion:'V2'}),/完整性检查失败/);
  const {H,fetchCount}=harness(),controller=new AbortController();controller.abort();
  await assert.rejects(H.runArchive({spec:confirmed(H.createArchiveSpec()),modelVersion:'V2',signal:controller.signal}),error=>error.name==='AbortError');
  assert.equal(fetchCount(),0);
  const mid=new AbortController();
  await assert.rejects(H.runArchive({spec:confirmed(H.createArchiveSpec()),modelVersion:'V2',signal:mid.signal,onProgress:event=>{if(event.index===2)mid.abort();}}),error=>error.name==='AbortError');
  await assert.rejects(H.runArchive({spec:H.createArchiveSpec(),modelVersion:'V2'}),/尚未生成完整模型/);
});

test('fallback integrity verification also loads the exact complete archive',async()=>{
  const {H}=harness({webCrypto:false});
  const result=await H.runArchive({spec:confirmed(H.createArchiveSpec()),modelVersion:'V3'});
  assert.equal(result.horizon_verification.states_verified,48);assert.equal(result.objective,archive.objective);
});

test('every one of the seven benchmark tasks expands as a new model with no invented time series',async()=>{
  const {P,H,base}=harness();
  for(const id of ['Q1','Q2','Q3','Q4','BAS-LOAD','BAS-VOLTAGE','BAS-RATING']){
    const original=base(id),before=clone(original),spec=await H.extend(original,'4h'),compiled=await H.compile(spec),frozen=P.benchmark.task(id).compiled;
    assert.deepEqual(clone(original),before);assert.deepEqual(clone(spec.base_spec),before);
    assert.equal(P.benchmark.forSpec(spec),null);assert.equal(spec.R.periods,16);assert.equal(spec.base_spec.R.periods,1);
    assert.notEqual(compiled.spec_hash,frozen.spec_hash);assert.equal(compiled.base_compiled.spec_hash,frozen.spec_hash);
    assert.deepEqual(clone(compiled.base_compiled.formulas),clone(frozen.formulas));assert.equal(compiled.base_compiled.objective,frozen.objective);
    assert.equal(compiled.scale.generators,237);assert.equal(compiled.reference_provenance.answer_available,false);assert.equal(compiled.requires_new_computation,true);
    assert.equal(spec.required_inputs.load_profiles,'required');assert.equal(spec.required_inputs.intertemporal_limits,'required');
    assert.equal(spec.input_series,undefined);assert.equal(compiled.periods,undefined);assert.match(compiled.objective,/sum_\{t=1\}\^\{16\}/);
    assert.deepEqual(clone(await H.extend(spec,'single')),before);
    await assert.rejects(H.runArchive({spec:confirmed(spec),modelVersion:'V2'}),/需要新的计算结果/);
  }
});

test('time expansion retains newly added constraints and cannot be tampered with or downgraded to old answers',async()=>{
  const {P,H,base}=harness(),derived=await P.dispatchConstraints.derive(base('Q3'),'机组G82有功出力上限设为4 MW'),spec=await H.extend(derived,'4h');
  const compiled=await H.compile(spec),baseline=await H.compile(await H.extend(base('Q3'),'4h'));
  assert.notEqual(compiled.spec_hash,baseline.spec_hash);assert.equal(compiled.base_compiled.spec_hash,(await P.dispatchConstraints.compile(derived)).spec_hash);
  assert(compiled.formulas.some(formula=>formula.expression.includes('100p_{82}')));
  for(const mutate of [s=>s.R.periods=1,s=>s.R.step_minutes=30,s=>s.base_spec.s.objectives[0].weight=999,s=>s.dispatch_horizon.base_spec_hash='0'.repeat(64),s=>s.prompt+='更多约束',s=>s.input_series={},s=>s.unknown=true]){
    const bad=clone(spec);mutate(bad);await assert.rejects(H.compile(bad));
  }
  const confirmedSpec=confirmed(clone(spec));assert.equal((await H.compile(confirmedSpec)).spec_hash,compiled.spec_hash);
  await assert.rejects(H.extend({...base('Q1'),benchmark:undefined},'4h'),/建模服务/);
});

test('validation binds exact models and separates an available plan from required new computation',async()=>{
  const {H,base}=harness(),archiveSpec=H.createArchiveSpec();
  assert.equal((await H.validate(archiveSpec)).counts.block,1);
  const archiveReport=await H.validate(confirmed(archiveSpec));assert.equal(archiveReport.counts.block,0);assert.equal(archiveReport.reference_answer_available,true);
  const spec=confirmed(await H.extend(base('Q1'),'4h')),report=await H.validate(spec);
  assert.equal(report.spec_hash,(await H.compile(spec)).spec_hash);assert.equal(report.counts.block,0);
  assert.equal(report.reference_answer_available,false);assert.equal(report.solver_called,false);assert(report.rows.some(row=>row.status==='not_run'));
});

async function externalFixture(H,base) {
  const spec=confirmed(await H.extend(base,'4h')),compiled=await H.compile(spec),record=singleData.cases.find(row=>row.id==='Q3');
  const result={
    schema_version:'calculation-result.1',case_id:'DALI905',data_sha256:data.sha256,spec_hash:compiled.spec_hash,model_version:'V2',
    period_minutes:15,solver_executed_now:true,executed_solver:'COPT',computation_id:'test-fixture-only',
    horizon_calculation:{base_spec_hash:compiled.base_compiled.spec_hash,periods:16,step_minutes:15,constraint_application:'each_period',intertemporal_constraints_applied:true},
    input_series:{source_id:'test-fixture-constant-profiles',intertemporal_limits:[{kind:'ramp',unit:'MW',source:'test'}],initial_state:clone(record.before),periods:Array.from({length:16},(_,i)=>({t:i+1,pd_mw:clone(record.network.pd),qd_mvar:clone(record.network.qd),renewable_available_mw:{G81:6,G82:6}}))},
    validation:{AC_states_pass:16,intertemporal_constraints_pass:true,original_constraints_pass:true},
    periods:Array.from({length:16},(_,i)=>({t:i+1,after:clone(record.after)}))
  };
  return {spec,result};
}

test('external results require the new model, solver task, all 16 inputs and full-size device arrays',async()=>{
  const {P,H,base}=harness(),{spec,result}=await externalFixture(H,base('Q3'));
  const verified=await H.verifyExternal(spec,result,{modelVersion:'V2'});
  assert.equal(verified.passed,true);assert.equal(verified.requires_solver_physics_validation,true);
  assert.equal(verified.validation_scope,'binding_inputs_dimensions_and_added_constraints');
  for(const mutate of [
    r=>r.spec_hash=P.benchmark.task('Q3').compiled.spec_hash,
    r=>r.periods=r.periods.slice(0,1),r=>r.period_minutes=60,r=>r.periods[15].t=1,
    r=>r.periods[4].after.pg=r.periods[4].after.pg.slice(0,235),r=>r.periods[0].after.vm[0]=NaN,
    r=>r.solver_executed_now=false,r=>delete r.solver_executed_now,r=>delete r.computation_id,r=>r.executed_solver='unverified',
    r=>r.model_version='V1',r=>delete r.input_series,r=>r.input_series.periods=r.input_series.periods.slice(0,1),
    r=>r.input_series.periods[15].renewable_available_mw={},r=>r.horizon_calculation.base_spec_hash='0'.repeat(64),
    r=>r.horizon_calculation.intertemporal_constraints_applied=false,r=>delete r.input_series.initial_state,
    r=>r.validation.AC_states_pass=1,r=>r.validation.original_constraints_pass=false
  ]){const bad=clone(result);mutate(bad);await assert.rejects(H.verifyExternal(spec,bad,{modelVersion:'V2'}));}
  await assert.rejects(H.verifyExternal(spec,clone(archive)),/不是当前4小时模型/);
  await assert.rejects(H.verifyExternal(confirmed(H.createArchiveSpec()),result),/不能改写/);
});

test('an additional hard bound is checked in every returned period, including the final one',async()=>{
  const {P,H,base}=harness(),derived=await P.dispatchConstraints.derive(base('Q3'),'机组G82有功出力上限设为6 MW'),{spec,result}=await externalFixture(H,derived);
  assert.equal((await H.verifyExternal(spec,result)).checks.length,17);
  result.periods[15].after.pg[81]=6.1;
  await assert.rejects(H.verifyExternal(spec,result),/未满足/);
});

test('adding time-scope support leaves the source bytes and provenance intact',()=>{
  assert.equal(crypto.createHash('sha256').update(bytes('app/data/reference_result.json')).digest('hex'),'2bb36e4c5d87497756e29eab82aef33ba3fc02cbbfba56ade06d4e2bf3251477');
  assert.equal(crypto.createHash('sha256').update(bytes('app/data/file16-operating-results.json')).digest('hex'),'4d6f86d8da67897cba2a8a74a4ccf3f417332682a0bc22ac241eacb4e8f8d6c2');
  assert.equal(crypto.createHash('sha256').update(bytes('app/data/lbas-operating-results.json')).digest('hex'),'2f110718d2270ec631696f9c81bca25ba502a9cace3cdd638592cc93e16fc441');
});
