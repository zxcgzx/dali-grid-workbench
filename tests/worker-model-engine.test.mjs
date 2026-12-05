/** Same-wire-input parity with the shipped Python model engine. No solver runs. */
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createModelEngine} from '../worker/model-engine.js';

const root=fileURLToPath(new URL('../',import.meta.url));
const read=name=>JSON.parse(fs.readFileSync(new URL('../app/data/'+name,import.meta.url),'utf8'));
const caseData=read('case905.json'),catalog=read('file16-benchmark.json'),engine=createModelEngine({caseData});
const clone=value=>JSON.parse(JSON.stringify(value));
function python(operation,input) {
  const program='import sys,json\nsys.path.insert(0,"app")\nimport engine\nr=json.load(sys.stdin)\nfn={"analyze":engine.analyze,"compile":engine.compile_spec,"validate":engine.validation}\nprint(json.dumps(fn[r["operation"]](r["input"]),ensure_ascii=False,allow_nan=False))\n';
  const result=spawnSync(process.env.PYTHON||'python3',['-c',program],{cwd:root,input:JSON.stringify({operation,input}),encoding:'utf8',maxBuffer:8*1024*1024});
  assert.equal(result.status,0,result.stderr);return JSON.parse(result.stdout);
}
const prompts=[
  '将母线B3的有功负荷上调12%，保持现有模型结构不变。',
  '将机组G1的出力上限设置为31MW；保持模型结构不变。',
  '将线路L151的额定电流降低10%；保持模型结构不变。',
  '将母线B3的电压上限设置为1.03，保持现有模型结构不变。',
  '将母线B3的有功负荷提高2.5%；将机组G1的无功上限设置为15Mvar；保持模型结构不变。'
];

test('compiled profile is generated from the current production Python source',()=>{
  const source=fs.readFileSync(new URL('../worker/model-engine.js',import.meta.url),'utf8');
  const profile=JSON.parse(source.match(/const PARAMETER_PROFILE = (\{[\s\S]+?\n\});/)[1]);
  const hash=createHash('sha256').update(fs.readFileSync(new URL('../app/engine.py',import.meta.url))).digest('hex');
  assert.equal(profile.source_sha256,hash);assert.equal(profile.case_sha256,caseData.sha256);
  const compiled=python('compile',profile.default_spec);
  for(const key of ['variables','formulas','scale','code','code_language','status'])assert.deepEqual(profile.compiled[key],compiled[key],key+' must remain the production template');
});

for(const prompt of prompts)test('current single-snapshot contract matches Python: '+prompt,async()=>{
  const spec=engine.analyze(prompt),expected=python('analyze',prompt);assert.ok(spec);
  assert.deepEqual(spec,expected);assert.equal(spec.level,'L-Bas');assert.equal(spec.schema_version,'2.0');
  assert.equal(spec.R.periods,1);assert.ok(spec.delta_pi.every(patch=>patch.time_from===1&&patch.time_to===1));
  assert.equal(spec.benchmark,undefined);
  const before=JSON.stringify(spec),compiled=await engine.compile(spec),validation=await engine.validate(spec);
  assert.deepEqual(compiled,python('compile',spec),'Every formula, variable, value, code export and model hash must match');
  assert.deepEqual(validation,python('validate',spec),'All validation rows and counts must match');
  assert.equal(JSON.stringify(spec),before);assert.equal(compiled.status,'draft');
  assert.equal(compiled.result,undefined);assert.equal(compiled.periods,undefined);assert.ok(validation.counts.not_run>=2);
});

test('12% creates its own parameter value, changes and hash without borrowing the 10% answer',async()=>{
  const ten=engine.analyze(prompts[0].replace('12%','10%')),twelve=engine.analyze(prompts[0]);
  const one=await engine.compile(ten),two=await engine.compile(twelve),original=catalog.cases.find(item=>item.id==='BAS-LOAD');
  assert.equal(twelve.delta_pi[0].value,1.12);assert.equal(two.changes[0].after,caseData.buses.find(bus=>bus.id==='B3').raw.PD*1.12);
  assert.notEqual(one.spec_hash,two.spec_hash);assert.notEqual(two.spec_hash,original.compiled.spec_hash);
  assert.notEqual(two.changes[0].after,original.compiled.changes[0].after);
  assert.match(two.code,/spec = json.loads\(Path\("model-spec.json"\)/);
  assert.doesNotMatch(two.code,/reference_result|file16|optimal|verified/);assert.deepEqual(two.spec,twelve);
});

test('confirmed conditions and case conventions preserve Python hash and validation semantics',async()=>{
  const spec=engine.analyze(prompts[0]);spec.conditions.forEach(item=>{item.confirmed=true;});
  spec.R.rate_zero_policy='unlimited';spec.R.b_convention='per_end';spec.R.tolerance=.0000123;
  spec.s.objectives[0].weight=1.5;
  assert.deepEqual(await engine.compile(spec),python('compile',spec));
  assert.deepEqual(await engine.validate(spec),python('validate',spec));
});

test('structural, ambiguous, unsupported and partially recognized requirements are not downgraded',async()=>{
  for(const prompt of [
    '将母线B3的有功负荷上调12%，并增加电压偏移目标。',
    '将母线B3的有功负荷上调12%；同时允许线路开断。',
    '将母线B3的有功负荷上调12%；采用16个时段。',
    '不要将母线B3的有功负荷上调12%。',
    '将母线B3的有功负荷上调12%；另一个设备也调整。',
    '线路L151因高温需要降低容量，具体幅度待确认。'
  ])assert.equal(engine.analyze(prompt),null,prompt);
  const source=engine.analyze(prompts[0]);
  for(const change of [spec=>{spec.level='L-Pro';},spec=>{spec.R.periods=16;},spec=>{spec.omega.base_model='DC-OPF';},spec=>{spec.s.types.push('OTS');},spec=>{spec.s.objectives.push({kind:'economy',weight:1});},spec=>{spec.s.constraints.push({kind:'max_open',value:1});}]){
    const spec=clone(source);change(spec);assert.equal(await engine.compile(spec),null);assert.equal(await engine.validate(spec),null);
  }
  for(const task of catalog.cases){assert.equal(await engine.compile(task.spec),null);assert.equal(await engine.validate(task.spec),null);}
});

test('invalid data, fields, units, numerical values, patch ranges and overlaps are rejected',async()=>{
  assert.throws(()=>createModelEngine({caseData:{...caseData,sha256:'other'}}),/数据版本/);
  assert.throws(()=>engine.analyze(''),/有效调度/);
  assert.throws(()=>engine.analyze('将母线B999999的有功负荷提高12%。'),/未找到对象/);
  assert.throws(()=>engine.analyze('将线路L151的额定电流设置为300MW。'),/单位应为 A/);
  assert.throws(()=>engine.analyze('将母线B3的有功负荷降低150%。'),/比例不能为负/);
  const source=engine.analyze(prompts[0]);
  const changes=[
    spec=>{spec.data_sha256='wrong';},spec=>{spec.delta_pi[0].entity_id='B99999';},
    spec=>{spec.delta_pi[0].field='PMAX';},spec=>{spec.delta_pi[0].unit='A';},
    spec=>{spec.delta_pi[0].value=Infinity;},spec=>{spec.delta_pi[0].time_to=16;},
    spec=>{spec.delta_pi.push(clone(spec.delta_pi[0]));}
  ];
  for(const change of changes){const spec=clone(source);change(spec);await assert.rejects(engine.compile(spec),error=>error.status===422);}
});

test('source mismatch and actual bound conflicts remain blocked with Python-equivalent diagnostics',async()=>{
  const spec=engine.analyze('将母线B3的电压上限设置为0.5；保持模型结构不变。');
  const report=await engine.validate(spec);assert.ok(report.rows.some(row=>row.title==='上下限冲突'&&row.status==='block'));
  assert.deepEqual(report,python('validate',spec));
  const tampered=engine.analyze(prompts[0]);tampered.delta_pi[0].value=1.13;
  const changed=await engine.validate(tampered);assert.ok(changed.rows.some(row=>row.title.includes('数值回译')&&row.status==='block'));
  assert.deepEqual(changed,python('validate',tampered));
});

test('explicit rating percentages and status patches retain current Python compile and validation semantics',async()=>{
  const rating=engine.analyze('将235号线路额定电流调整为原值的75%，保持现有模型结构不变。');
  assert.equal(rating.delta_pi[0].entity_id,'L235');assert.equal(rating.delta_pi[0].value,.75);
  assert.deepEqual(await engine.compile(rating),python('compile',rating));
  assert.deepEqual(await engine.validate(rating),python('validate',rating));
  const status=engine.analyze('将线路L151的BR_STATUS设置为0；保持模型结构不变。');
  assert.deepEqual(await engine.compile(status),python('compile',status));
  assert.deepEqual(await engine.validate(status),python('validate',status));
  const reactive=engine.analyze('将机组G1的无功出力设置为1Mvar；保持模型结构不变。');
  assert.deepEqual(await engine.validate(reactive),python('validate',reactive));
});
