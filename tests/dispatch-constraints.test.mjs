import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';

const root=new URL('../',import.meta.url);
const read=name=>fs.readFileSync(new URL(name,root),'utf8');
const data=JSON.parse(read('app/data/case905.json'));
const catalog=JSON.parse(read('app/data/file16-benchmark.json'));
const clone=value=>JSON.parse(JSON.stringify(value));
function harness({webCrypto=true,dispatch=false}={}){
  const P={case:clone(data),state:{},h:String,num:String,api:async()=>{throw Error('Network is not permitted in this test');}};
  const g={PA:P,...webCrypto?{crypto:crypto.webcrypto}:{}};
  const sandbox={window:g,TextEncoder,Uint8Array,Uint32Array,DataView,Map,Set,console};
  vm.createContext(sandbox);vm.runInContext(read('app/benchmark.js'),sandbox);P.benchmark.install(clone(catalog));
  vm.runInContext(read('app/dispatch-constraints.js'),sandbox);
  if(dispatch){
    Object.assign(P,{clone,views:{data:()=>''},actions:{},render:()=>{},go:()=>{},num:(value,digits=6)=>Number.isFinite(value)?value.toLocaleString('zh-CN',{maximumFractionDigits:digits}):'—'});
    vm.runInContext(read('app/dispatch-stream.js'),sandbox);
    vm.runInContext(read('app/dispatch-horizon.js'),sandbox);
    vm.runInContext(read('app/dispatch-flow.js'),sandbox);
  }
  return {P,C:P.dispatchConstraints,base:id=>P.benchmark.task(id).spec};
}
const plain=value=>JSON.parse(JSON.stringify(value));
function solved(spec,hash){
  return {spec_hash:hash,model_version:'V2',periods:[{after:{vm:data.buses.map(()=>1),pg:data.generators.map(()=>0),branch_status:data.branches.map(()=>1)}}]};
}

test('derived model preserves every base objective, variable, formula and electrical definition',async()=>{
  const {P,C,base}=harness(),original=base('Q1'),unchanged=clone(original);
  const spec=await C.derive(original,'机组G82的有功出力上限设为4 MW。');
  const compiled=await C.compile(spec),frozen=P.benchmark.task('Q1').compiled;
  assert.deepEqual(plain(original),unchanged);assert.equal(spec.benchmark,undefined);assert.equal(P.benchmark.forSpec(spec),null);
  assert.equal(compiled.objective,frozen.objective);assert.deepEqual(plain(compiled.variables),plain(frozen.variables));
  assert.deepEqual(plain(compiled.formulas.slice(0,frozen.formulas.length)),plain(frozen.formulas));
  for(const key of ['omega','delta_pi','s','R'])assert.deepEqual(plain(spec[key]),plain(original[key]));
  assert.deepEqual(plain(spec.conditions.slice(0,original.conditions.length)),plain(original.conditions));
  assert.equal(compiled.reference_provenance.answer_available,false);assert.equal(compiled.requires_new_computation,true);
  assert.notEqual(compiled.spec_hash,frozen.spec_hash);assert.match(compiled.formulas.at(-1).expression,/100p_\{82\}/);
  assert.match(compiled.code,/No solver has been called/);assert.doesNotMatch(compiled.code,/run_study|run_file16/);
});

test('semantic hash is independent of clause order, and fallback SHA256 matches WebCrypto',async()=>{
  const {C,base}=harness(),other=harness({webCrypto:false});
  const first=await C.derive(base('Q3'),'母线B3的电压下限设为0.95 p.u.；机组G82的有功出力上限设为4 MW；主动开断上限设为0条');
  const second=await C.derive(base('Q3'),'主动开断上限设为0条；机组G82的有功出力上限设为4 MW；母线B3的电压下限设为0.95 p.u.');
  const a=await C.compile(first),b=await C.compile(second),fallback=await other.C.compile(plain(first));
  assert.equal(a.spec_hash,b.spec_hash);assert.equal(a.spec_hash,fallback.spec_hash);
  const changed=await C.derive(first,'机组G82的有功出力上限设为3 MW');
  assert.notEqual((await C.compile(changed)).spec_hash,a.spec_hash);
  const confirmed=clone(first);confirmed.conditions.forEach(item=>{item.confirmed=true;});
  assert.equal((await C.compile(confirmed)).spec_hash,a.spec_hash);
});

test('voltage range and generator lower/upper/fixed values use the correct variable units',async()=>{
  const {C,base}=harness();
  const spec=await C.derive(base('Q3'),'母线B3的运行电压范围设置为0.95至1.05 p.u.；机组G82的有功出力调整为4 MW');
  const compiled=await C.compile(spec),added=compiled.formulas.slice(-2);
  assert(added.some(item=>item.expression.includes('V_{3}^{0}+\\Delta V_{3}')));
  assert(added.some(item=>item.expression.includes('100p_{82}=4')));
  assert(added.some(item=>item.expression.includes('p.u.')));
  const next=await C.derive(spec,'母线 B3 电压下限设为0.97 p.u.');
  const voltage=next.additions.find(item=>item.kind==='bus_voltage');assert.equal(voltage.lower,.97);assert.equal(voltage.upper,1.05);
});

test('fixed source requirements and existing renewable bounds cannot be replaced silently',async()=>{
  const {C,base}=harness();
  await assert.rejects(C.derive(base('Q1'),'机组G81的有功出力调整为4 MW'),/原模型冲突/);
  await assert.rejects(C.derive(base('Q3'),'机组G82的有功出力下限设为7 MW'),/原模型冲突/);
  await assert.rejects(C.derive(base('Q3'),'主动开断上限设为2条'),/不能放宽/);
  const valid=await C.derive(base('Q1'),'机组G81的有功出力上限设为5 MW');assert.equal(valid.additions[0].upper,5);
});

test('unknown objects, invalid units, nonfinite bounds and noninteger counts are refused',async()=>{
  const {C,base}=harness();
  for(const [input,expected] of [
    ['母线B99999电压上限设为1.05 p.u.',/未找到/],
    ['母线B3电压上限设为110 kV',/单位/],
    ['机组G82有功出力上限设为4000 kW',/单位/],
    ['机组G82有功出力上限设为4',/单位 MW/],
    ['母线B3电压范围设为1.1至1.0 p.u.',/下限高于/],
    ['母线B3电压上限设为0 p.u.',/大于 0/],
    ['机组G82有功出力上限设为1e309 MW',/有限/],
    ['主动开断上限设为1.5条',/非负整数/],
    ['主动开断上限设为-1条',/非负整数/]
  ]) await assert.rejects(C.derive(base('Q3'),input),expected,input);
});

test('unsupported clauses are atomic; repeated and wider overlays do not create false edits',async()=>{
  const {C,base}=harness(),original=base('Q3'),before=JSON.stringify(original);
  await assert.rejects(C.derive(original,'母线B3电压上限设为1.05 p.u.；线路L235负载率不超过80%'),/不支持|暂不能/);
  assert.equal(JSON.stringify(original),before);assert.equal(C.supports('线路L235负载率不超过80%'),false);
  const first=await C.derive(original,'机组G82有功出力上限设为4 MW');
  await assert.rejects(C.derive(first,'机组G82有功出力上限设为5 MW'),/没有产生新修改/);
  await assert.rejects(C.derive(first,'机组G82有功出力下限设为5 MW'),/下限高于/);
});

test('tampering with base coefficients, marker, condition text or added units is rejected',async()=>{
  const {C,base}=harness(),spec=await C.derive(base('Q3'),'机组G82有功出力上限设为4 MW');
  for(const mutate of [s=>s.s.objectives[0].weight=2,s=>s.R.periods=16,s=>s.derived_from.base_spec_hash='0'.repeat(64),s=>s.conditions[0].text='replace original',s=>s.additions[0].unit='p.u.',s=>s.benchmark={id:'Q3'},s=>s.extra=true]){
    const modified=clone(spec);mutate(modified);await assert.rejects(C.compile(modified));
  }
  const badBase=base('Q3');badBase.s.objectives[0].weight=2;await assert.rejects(C.derive(badBase,'机组G82有功出力上限设为4 MW'),/基础模型/);
});

test('validation binds the new hash, confirms all conditions and requires fresh computation',async()=>{
  const {C,base}=harness(),spec=await C.derive(base('Q3'),'主动开断上限设为0条');
  assert.equal((await C.validate(spec)).counts.block,1);spec.conditions.forEach(item=>{item.confirmed=true;});
  const report=await C.validate(spec),compiled=await C.compile(spec);
  assert.equal(report.counts.block,0);assert.equal(report.spec_hash,compiled.spec_hash);
  assert.equal(report.reference_answer_available,false);assert.equal(report.solver_called,false);
  assert(report.rows.some(row=>row.status==='not_run'));
});

test('numeric result verification checks all additions and excludes old results or claimed-only checks',async()=>{
  const {P,C,base}=harness(),spec=await C.derive(base('Q3'),'母线B3电压范围设为0.95至1.05 p.u.；机组G82有功出力上限设为4 MW；主动开断上限设为0条');
  const compiled=await C.compile(spec),result=solved(spec,compiled.spec_hash);
  result.periods[0].after.pg[data.generators.findIndex(row=>row.id==='G82')]=4;
  assert.equal((await C.verifyResult(spec,result)).checks.length,3);
  for(const mutate of [
    r=>r.spec_hash=P.benchmark.task('Q3').compiled.spec_hash,
    r=>r.periods.push(clone(r.periods[0])),
    r=>r.solver_executed_now=false,
    r=>r.periods[0].after.vm[data.buses.findIndex(row=>row.id==='B3')]=1.06,
    r=>r.periods[0].after.pg[data.generators.findIndex(row=>row.id==='G82')]=4.1,
    r=>r.periods[0].after.branch_status[data.branches.findIndex(row=>row.id==='L17')]=0,
    r=>r.periods[0].after.vm=['1'],
    r=>{delete r.periods[0].after;r.checks=[{status:'pass'}];}
  ]){const bad=clone(result);mutate(bad);await assert.rejects(C.verifyResult(spec,bad));}
});

test('new run checks original fixed-generator bounds where they overlap an addition',async()=>{
  const {C,base}=harness(),spec=await C.derive(base('Q1'),'机组G81有功出力上限设为5 MW');
  const compiled=await C.compile(spec),result=solved(spec,compiled.spec_hash),at=data.generators.findIndex(row=>row.id==='G81');
  result.periods[0].after.pg[at]=4.8;await assert.rejects(C.verifyResult(spec,result),/未满足/);
  result.periods[0].after.pg[at]=5;assert.equal((await C.verifyResult(spec,result)).passed,true);
});

test('dispatch summary stays unrecognized until a parsed spec exists',()=>{
  const {P}=harness({dispatch:true});P.state.prompt='线路L428检修退出运行';
  assert.deepEqual(plain(P.dispatch.summary()),{scenario:'待识别',level:'待识别',objectCount:0,conditionCount:0,ready:false,rangeLabel:'单断面'});
  assert.deepEqual(plain(P.dispatch.conditions()),[]);
});

test('all seven business summaries use source parameters without exposing solver explanations',()=>{
  const {P,base}=harness({dispatch:true});
  const expected={
    Q1:[/G81.*6 MW.*1 MW.*5 MW/,/L235.*80%/,/尽量减少新能源弃电/],
    Q2:[/L428.*检修退出运行/,/按检修后的接线重新计算潮流/,/27 条候选线路.*至多 1 条/,/保持全网连通/],
    Q3:[/G81、G82.*11 MW.*20 MW.*55%/,/各自在 0 至 6 MW/,/尽量减少新能源弃电/],
    Q4:[/L190、L191.*B204.*14 MW/,/保持线路 L190、L191 投运/,/尽量减少新能源弃电/],
    'BAS-LOAD':[/B3.*有功负荷.*5\.06197 MW/],
    'BAS-VOLTAGE':[/B3.*电压上限.*1\.04 p\.u\./],
    'BAS-RATING':[/L235.*额定电流.*240\.000001 A/]
  };
  for(const [id,patterns] of Object.entries(expected)){
    P.state.draft=base(id);const before=JSON.stringify(P.state.draft),rows=P.dispatch.conditions(),text=rows.map(item=>item.text).join('\n');
    for(const pattern of patterns)assert.match(text,pattern,id);
    assert.doesNotMatch(text,/线性化|COPT|本题|参考解|0\.25小时|权重/,id);
    assert.equal(new Set(rows.map(item=>item.text)).size,rows.length,id+' has no duplicate conditions');
    if(id.startsWith('BAS-')){assert.doesNotMatch(text,/主动开断|候选线路/);assert.match(text,/保持现有接线和模型结构/);}
    else assert.equal(rows.filter(item=>/主动开断至多/.test(item.text)).length,1,id+' shows its switching limit once');
    if(id==='Q4')assert.doesNotMatch(text,/55%|11 MW/);
    assert.equal(P.dispatch.summary().level,P.state.draft.level);
    assert.equal(JSON.stringify(P.state.draft),before,'Presentation must not alter '+id+' mathematical spec');
  }
});

test('derived business summaries retain base conditions and append only their actual additions',async()=>{
  const {P,C,base}=harness({dispatch:true});
  for(const id of ['BAS-LOAD','Q2']){
    P.state.draft=base(id);const baseline=plain(P.dispatch.conditions()),scenario=P.dispatch.summary().scenario;
    P.state.draft=await C.derive(P.state.draft,'母线B3电压范围设为0.95至1.05 p.u.');
    const before=JSON.stringify(P.state.draft),compiled=await C.compile(P.state.draft),rows=plain(P.dispatch.conditions());
    assert.deepEqual(rows.slice(0,baseline.length),baseline);assert.equal(rows.length,baseline.length+1);
    assert.match(rows.at(-1).text,/B3.*0\.95.*1\.05.*p\.u\./);
    assert.equal(P.dispatch.summary().scenario,scenario);assert.equal(P.dispatch.summary().level,'L-Pro');
    if(id==='BAS-LOAD')assert.doesNotMatch(rows.map(item=>item.text).join('\n'),/主动开断|候选线路/);
    assert.equal(JSON.stringify(P.state.draft),before);assert.equal((await C.compile(P.state.draft)).spec_hash,compiled.spec_hash);
  }
});
