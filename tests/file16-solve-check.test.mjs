import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const app = new URL('../app/', import.meta.url);
const file = path => readFileSync(new URL(path, app));
const data = JSON.parse(file('data/file16-solve-reference.json'));
const case905 = JSON.parse(file('data/case905.json'));
const cases = JSON.parse(file('data/file16-operating-results.json')).cases;
const P = {case: case905};
vm.runInNewContext(file('file16-solve-check.js').toString(), {
  window: {PA: P}, fetch: async url => {
    assert.equal(url, 'data/file16-solve-reference.json');
    return {ok: true, json: async () => structuredClone(data)};
  }
});
const compiled = {spec_hash:'current-hash'};
const context = {modelVersion:'V3', evaluationId:'evaluation-uuid'};
const evaluate = (task, result) => P.file16SolveCheck(task, result, compiled, context);

function fixture(id) {
  const state = cases.find(row => row.id === id);
  const report = JSON.parse(file('reference/file16/benchmark/verified/' + id + '/result.json'));
  return {
    case_id:'DALI905', question_id:id, data_sha256:case905.sha256,
    status:'optimal', origin:'external', solver_executed_now:true, executed_solver:'COPT 8.0',
    computation_id:'fixture-computation', evaluation_id:context.evaluationId,
    model_version:context.modelVersion, spec_hash:compiled.spec_hash, objective:report.ac_total_score,
    units:{active_power:'MW',reactive_power:'Mvar',voltage:'p.u.',angle:'rad'},
    generator_ids:case905.generators.map(row => row.id),
    periods:[{t:1, after:structuredClone(state.after), business_metrics:report}]
  };
}

test('standalone numeric reference columns match the original hashed result and device tables', () => {
  for (const [id, reference] of Object.entries(data.cases)) {
    const folder = 'reference/file16/benchmark/verified/' + id + '/';
    for (const [name, hash] of Object.entries(reference.sha256)) {
      assert.equal(createHash('sha256').update(file(folder + name)).digest('hex'), hash);
    }
    const expected = JSON.parse(file(folder + 'result.json'));
    for (const [key, value] of Object.entries(reference.report)) assert.deepEqual(value, expected[key]);
    for (const [csv, columns] of [
      ['ac_generators.csv', {pg:'pg_mw', gen_bus:'bus', gen_status:'online'}],
      ['ac_branches.csv', {pf:'pf_mw', pt:'pt_mw', branch_status:'online'}]
    ]) {
      const [header,...lines] = file(folder + csv).toString().trim().split(/\r?\n/);
      const names = header.split(',');
      for (const [key,col] of Object.entries(columns)) {
        assert.deepEqual(reference[key], lines.map(line => Number(line.split(',')[names.indexOf(col)])));
      }
    }
  }
});

test('Q1 and Q2 complete mock service outputs pass the scoped numerical comparison', async () => {
  for (const id of ['Q1', 'Q2']) {
    const report = await evaluate(id, fixture(id));
    assert.equal(report.status,'pass', JSON.stringify(report.checks.filter(x=>x.status!=='pass')));
    assert.equal(report.source,'live');
    assert.match(report.scope,/MPS/);
  }
});

test('the displayed archive is compared quantitatively and never passes a live solve', async () => {
  const result = fixture('Q1');
  result.origin='verified'; result.solver_executed_now=false; result.reference_status='optimal';
  result.periods[0].after.pf[233] += 0.1;
  const report = await evaluate('Q1',result);
  assert.equal(report.source, 'recheck');
  assert.equal(report.status,'unavailable');
  assert.ok(report.checks.find(c => c.label.includes('线路首端') && c.status==='fail'));
  assert.ok(report.checks.some(c => c.status==='pass'));
});

test('differences beyond the original scalar, dispatch and flow tolerances are detected', async () => {
  const result = fixture('Q2'), period = result.periods[0];
  period.after.pg[12] += 0.011;
  period.after.pt[5] += 0.021;
  period.business_metrics.proxy_objective += 0.0011;
  result.objective += 0.1;
  const report = await evaluate('Q2',result);
  assert.equal(report.status,'fail');
  for (const text of ['机组有功','线路末端','代理模型目标值','页面目标值'])
    assert.ok(report.checks.some(c => c.label.startsWith(text) && c.status==='fail'));
  const zero = fixture('Q1');
  zero.periods[0].business_metrics.spill_score = null;
  assert.equal((await evaluate('Q1',zero)).status,'unavailable');
});

test('wrong task, mismatched run ID or hash, missing evidence and missing references cannot pass', async () => {
  for (const [key,value] of [['spec_hash','old'],['evaluation_id','old'],['question_id','Q2'],['periods',[]]]) {
    const result=fixture('Q1'); result[key]=value;
    assert.equal((await evaluate('Q1',result)).status,'fail');
  }
  for (const key of ['evaluation_id','model_version','computation_id','executed_solver','solver_executed_now']) {
    const result=fixture('Q1'); delete result[key];
    assert.equal((await evaluate('Q1',result)).status,'unavailable',key);
  }
  assert.equal((await evaluate('Q1',null)).status,'unavailable');
  assert.equal((await evaluate('Q3',fixture('Q1'))).status,'unavailable');
  const partial=fixture('Q2');
  delete partial.periods[0].after.pf;
  assert.equal((await evaluate('Q2',partial)).status,'unavailable');
  partial.periods[0].after.pt=[null];
  assert.equal((await evaluate('Q2',partial)).status,'fail');
});
const receiptCheck = (body, id='Q1') => P.file16SolveCheck(id, body, compiled, {...context, receiptFile:true});
function receiptFixture(id='Q1') {
  const body = fixture(id);
  delete body.origin;
  body.schema_version = '905-result.1';
  body.bus_ids = case905.buses.map(row => row.id);
  return body;
}

test('an external JSON receipt passes only as a comparison of user-supplied values', async () => {
  const body = receiptFixture('Q2');
  const report = await receiptCheck(body, 'Q2');
  assert.equal(report.status, 'pass',JSON.stringify(report.checks.filter(c=>c.status!=='pass')));
  assert.equal(report.source, 'receipt');
  assert.match(report.scope, /用户导入.*实际执行.*服务端运行记录/);
});

test('receipt replay, weak types, conflicting case identities and stale reports cannot pass', async () => {
  const variants = [
    r => r.schema_version='operating-result.1',
    r => r.origin='verified',
    r => r.solver_executed_now='true',
    r => r.source_origin='calculated_parameter_plan',
    r => r.verification={run_type:'consistency_recheck'},
    r => r.evaluation_id='previous-run',
    r => r.computation_id=7,
    r => r.executed_solver=' ',
    r => r.model_version='V1',
    r => r.spec_hash='old-hash',
    r => r.data_sha256='old-snapshot',
    r => r.question_id='Q2',
    r => r.bus_ids.reverse(),
    r => r.units.active_power='kW',
    r => r.periods[0].after.qg[1]='0',
    r => r.periods[0].after.pt={length:1000},
    r => { r.file16_report=structuredClone(r.periods[0].business_metrics); r.periods[0].business_metrics.id='Q2'; },
    r => { r.file16_report=structuredClone(r.periods[0].business_metrics); r.periods[0].business_metrics.ac_total_score+=10; },
    r => r.periods[0].open_branches=['L235'],
    r => r.question_id={toString:4,valueOf:null}
  ];
  for (const mutate of variants) {
    const body=receiptFixture(); mutate(body);
    const report=await receiptCheck(body);
    assert.equal(report.source,'receipt');
    assert.notEqual(report.status,'pass',String(mutate));
  }
  assert.equal((await receiptCheck(null)).status,'fail');
});
