import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {webcrypto} from 'node:crypto';
import test from 'node:test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'app/data/file16-benchmark.json')));
const network = JSON.parse(fs.readFileSync(path.join(root, 'app/data/case905.json')));
const bytes = fs.readFileSync(path.join(root, 'app/data/file16-operating-results.json'));
const parameterURL = 'data/lbas-operating-results.json';
const parameterBytes = () => fs.readFileSync(path.join(root, 'app', parameterURL));
const parameterIds = ['BAS-LOAD', 'BAS-VOLTAGE', 'BAS-RATING'];
const source = name => fs.readFileSync(path.join(root, 'app', name), 'utf8');
const clone = value => JSON.parse(JSON.stringify(value));

function harness(taskId = 'Q1', fetchResponse, cryptoAPI = webcrypto) {
  const calls = [];
  const P = {case: clone(network), state: {}, api: async () => { throw Error('Unexpected API request'); },
    h: x => String(x ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;'),
    num: (value, digits) => Number.isFinite(value) ? String(Number(value.toFixed(digits))) : '—',
    btn: (label, action) => '<button data-action="' + action + '">' + label + '</button>',
    empty: (title, description, action = '') => '<h3>' + title + '</h3>' + description + action};
  const scope = vm.createContext({window: {PA: P}, crypto: cryptoAPI, TextDecoder, DOMException,
    fetch: async (url, options) => {
      calls.push({url, options});
      if (fetchResponse) return fetchResponse(url, options);
      assert.ok(['data/file16-operating-results.json', parameterURL].includes(url), 'Unexpected result data request: ' + url);
      return new Response(url === parameterURL ? parameterBytes() : bytes);
    }});
  vm.runInContext(source('benchmark.js'), scope);
  P.benchmark.install(catalog);
  vm.runInContext(source('operating-workflow.js'), scope);
  P.resultCurrent = (result = P.state.result) => !!result && result.question_id === taskId && result.model_version === P.state.active && result.spec_hash === P.state.compiled?.spec_hash && P.workflow.canRun().ok;
  const task = P.benchmark.task(taskId), draft = clone(task.spec);
  draft.conditions.forEach(item => item.confirmed = true);
  const compiled = clone(task.compiled); compiled.spec = clone(draft);
  Object.assign(P.state, {draft, compiled, active: 'V1', revision: 1, confirmed: true,
    versions: [{id: 'V1', hash: compiled.spec_hash}],
    reviews: Object.fromEntries(compiled.formulas.map(formula => [formula.id, 'accept'])), report: P.benchmark.validation(draft)});
  return {P, calls};
}

for (const taskId of ['Q1', 'Q2', 'Q3', 'Q4']) test(taskId + ' verifies complete original pre/post arrays and returns a version-bound operating result', async () => {
  const {P, calls} = harness(taskId), steps = [];
  assert.equal(P.workflow.canRun().ok, true);
  const result = await P.workflow.runVerified({onProgress: step => steps.push(step)});
  assert.equal(result.origin, 'verified');
  assert.equal(result.solver_executed_now, false);
  assert.equal(result.spec_hash, P.state.compiled.spec_hash);
  assert.equal(result.model_version, 'V1');
  assert.equal(result.question_id, taskId);
  assert.equal(result.verification.run_type, 'consistency_recheck');
  assert.equal(result.verification.metrics.islands, 1);
  assert.ok(result.verification.metrics.max_mismatch_mw < 0.01);
  assert.ok(result.verification.metrics.max_mismatch_mvar < 0.01);
  assert.ok(result.verification.metrics.voltage_violation_pu > 0);
  assert.equal(result.verification.checks.filter(row => row.status === 'warn').length, 1);
  assert.deepEqual(Array.from(steps, step => step.index), [1, 2, 3, 4, 5]);
  const period = result.periods[0];
  assert.equal(period.t, 1);
  assert.equal(period.before.objective, null);
  for (const phase of ['before', 'after']) for (const [field, length] of [['vm',905], ['va',905], ['pg',237], ['qg',237], ['pf',1000], ['qf',1000], ['pt',1000], ['qt',1000]]) assert.equal(period[phase][field].length, length);
  assert.deepEqual(Array.from(period.open_branches), taskId === 'Q2' ? ['L153', 'L428'] : ['L153']);
  assert.equal(period.after.objective, P.benchmark.task(taskId).reference_result.ac_total_score);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'data/file16-operating-results.json');
  assert.equal(P.state.result, undefined, 'verification returns a candidate; caller applies it after its own revision guard');
  P.state.result = result;
  assert.match(P.workflow.summaryHTML(), /交流功率平衡/);
  assert.match(P.workflow.summaryHTML(), /电压软边界/);
});

test('verification refuses unreviewed, changed, or stale model state before loading results', async () => {
  const mutations = [
    state => state.draft.conditions[0].confirmed = false,
    state => state.confirmed = false,
    state => state.reviews[state.compiled.formulas[0].id] = 'reject',
    state => state.report.spec_hash = 'older-model',
    state => state.report.rows.push({status:'block'}),
    state => state.draft.R.periods = 2,
    state => state.compiled.formulas[0].expression += 'changed',
    state => state.active = 'unknown-version',
  ];
  for (const mutate of mutations) {
    const {P, calls} = harness(); mutate(P.state);
    assert.equal(P.workflow.canRun().ok, false);
    await assert.rejects(P.workflow.runVerified());
    assert.equal(calls.length, 0);
  }
});

for (const taskId of parameterIds) test(taskId + ' verifies its own parameter-adjusted AC solution without substituting a structural or multi-period answer', async () => {
  const {P, calls} = harness(taskId), steps = [], task = P.benchmark.task(taskId);
  assert.equal(P.workflow.canRun().ok, true);
  const result = await P.workflow.runVerified({onProgress: step => steps.push(step.index)});
  assert.equal(result.origin, 'verified');
  assert.equal(result.result_kind, 'parameter_recalculation');
  assert.equal(result.source_origin, 'calculated_parameter_plan');
  assert.equal(result.solver_executed_now, false);
  assert.equal(result.question_id, taskId);
  assert.equal(result.spec_hash, task.compiled.spec_hash);
  assert.equal(result.model_version, 'V1');
  assert.equal(result.periods.length, 1);
  assert.equal(result.scenarios, undefined);
  assert.deepEqual(clone(result.parameter), clone(task.parameter));
  assert.deepEqual(clone(result.periods[0].parameter), clone(task.parameter));
  assert.equal(result.calculation.kind, 'parameter_recalculation');
  assert.equal(result.calculation.global_optimality_claimed, false);
  assert.equal(result.calculation.copt_executed, false);
  assert.equal(result.verification.run_type, 'consistency_recheck');
  assert.equal(result.verification.status, 'passed');
  assert.ok(result.verification.checks.some(row => row.id === 'parameter' && row.status === 'pass'));
  assert.ok(result.verification.checks.some(row => row.id === 'business' && row.status === 'pass'));
  assert.ok(result.verification.checks.every(row => row.status !== 'block'));
  const metrics = result.verification.metrics;
  assert.equal(metrics.islands, 1);
  assert.ok(metrics.max_mismatch_mw < 0.001);
  assert.ok(metrics.max_mismatch_mvar < 0.001);
  assert.ok(metrics.generator_bound_excess < 1e-6);
  assert.ok(metrics.thermal_excess < 1e-6);
  assert.equal(metrics.spill_mwh, null);
  const period = result.periods[0];
  for (const phase of ['before', 'after']) for (const [field, length] of [['vm',905], ['va',905], ['pg',237], ['qg',237], ['pf',1000], ['qf',1000], ['pt',1000], ['qt',1000], ['branch_status',1000], ['gen_status',237]]) {
    assert.equal(period[phase][field].length, length, phase + '.' + field);
    assert.ok(period[phase][field].every(Number.isFinite), phase + '.' + field);
  }
  assert.deepEqual(clone(period.before.branch_status), clone(period.after.branch_status));
  assert.deepEqual(clone(period.before.gen_status), clone(period.after.gen_status));
  assert.equal(period.after.objective, task.reference_result.ac_total_score);
  assert.equal(result.objective, period.after.objective);
  assert.ok(Math.abs(metrics.loss_mw + 100 * metrics.voltage_violation_pu + task.reference_result.ac_switch_score - result.objective) < 1e-6);
  assert.deepEqual(steps, [1, 2, 3, 4, 5]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, parameterURL);
  assert.equal(P.state.result, undefined);
});

test('parameter computation rejects changed level, parameters, versions and foreign result datasets', async () => {
  const mutations = [
    state => state.draft.level = 'L-Pro',
    state => state.compiled.spec.level = 'L-Pro',
    state => state.draft.delta_pi[0].value += 0.01,
    state => state.compiled.spec_hash = 'older-model',
    state => state.versions[0].hash = 'older-model',
    state => state.report.spec_hash = 'older-model',
    state => state.active = 'V2',
  ];
  for (const mutate of mutations) {
    const {P, calls} = harness('BAS-LOAD'); mutate(P.state);
    assert.equal(P.workflow.canRun().ok, false);
    await assert.rejects(P.workflow.runVerified());
    assert.equal(calls.length, 0);
  }
  const changed = JSON.parse(parameterBytes()); changed.cases[0].after.pg[0] += 1;
  const archive = fs.readFileSync(path.join(root, 'app/data/reference_result.json'));
  for (const body of [bytes, archive, JSON.stringify(changed)]) {
    const {P, calls} = harness('BAS-LOAD', async () => new Response(body));
    await assert.rejects(P.workflow.runVerified(), /数据校验失败/);
    assert.equal(calls[0].url, parameterURL);
    assert.equal(P.state.result, undefined);
  }
});

test('parameter verification cancels stale work and keeps cached source arrays isolated', async () => {
  for (const taskId of parameterIds) {
    const stale = harness(taskId);
    await assert.rejects(stale.P.workflow.runVerified({onProgress: step => {
      if (step.index === 3) stale.P.state.revision++;
    }}), /模型已更新/);
    assert.equal(stale.P.state.result, undefined);
    const {P, calls} = harness(taskId);
    const first = await P.workflow.runVerified(), expected = first.periods[0].after.pg[0];
    first.periods[0].after.pg[0] += 100;
    first.parameter.after += 100;
    const second = await P.workflow.runVerified();
    assert.equal(second.periods[0].after.pg[0], expected);
    assert.equal(second.parameter.after, P.benchmark.task(taskId).parameter.after);
    assert.equal(calls.length, 1);
  }
});

test('tampered or unavailable result data fails closed', async () => {
  const parsed = JSON.parse(bytes); parsed.cases[0].after.pg[80] += 1;
  for (const response of [new Response(JSON.stringify(parsed)), new Response('unavailable', {status:503})]) {
    const {P} = harness('Q1', async () => response);
    await assert.rejects(P.workflow.runVerified(), /校验失败|无法载入/);
    assert.equal(P.state.result, undefined);
  }
});

test('abort and revisions during progress reject late results without changing applied state', async () => {
  for (const action of ['abort', 'revision', 'version']) {
    const {P} = harness(), controller = new AbortController();
    await assert.rejects(P.workflow.runVerified({signal: controller.signal, onProgress(step) {
      if (step.index !== 2) return;
      if (action === 'abort') controller.abort();
      if (action === 'revision') P.state.revision++;
      if (action === 'version') P.state.active = 'V2';
    }}), /已停止|模型已更新/);
    assert.equal(P.state.result, undefined);
  }
});

test('cached source data never shares mutable result arrays between runs', async () => {
  const {P, calls} = harness();
  const first = await P.workflow.runVerified(); first.periods[0].after.pg[80] = 900;
  const second = await P.workflow.runVerified();
  assert.equal(second.periods[0].after.pg[80], 5);
  assert.equal(calls.length, 1);
  P.state.result = second; P.state.active = 'V2';
  assert.equal(P.workflow.summaryHTML(), '');
});

test('result overview requires an explicit current result or explicit historical selection', async () => {
  const {P} = harness('Q4');
  assert.doesNotMatch(P.benchmark.resultPageHTML(), /data-benchmark-reference=/);
  P.state.result = await P.workflow.runVerified();
  assert.match(P.benchmark.resultPageHTML(), /data-benchmark-reference="Q4"/);
  assert.match(P.benchmark.resultPageHTML(), /本次已完成数据和运行条件一致性复核，未重新调用求解器/);
  assert.match(P.benchmark.resultPageHTML(), /<details[^>]*><summary>计算记录<\/summary>/);
  P.state.active = 'V2';
  assert.doesNotMatch(P.benchmark.resultPageHTML(), /data-benchmark-reference=/);
  P.state.benchmarkBrowseId = 'Q2';
  assert.match(P.benchmark.resultPageHTML(), /data-benchmark-reference="Q2"/);
  assert.match(P.benchmark.resultPageHTML(), /这里查看已保存的计算结果/);
  assert.doesNotMatch(P.benchmark.resultPageHTML(), /本次已完成/);
});

test('HTTP LAN environments without Web Crypto retain full SHA-256 verification', async () => {
  for (const cryptoAPI of [{}, null]) {
    const {P} = harness('Q1', undefined, cryptoAPI);
    const result = await P.workflow.runVerified();
    assert.equal(result.question_id, 'Q1');
    assert.equal(result.verification.status, 'passed');
    const changed = Buffer.from(bytes); changed[changed.length - 2] ^= 1;
    const invalid = harness('Q1', async () => new Response(changed), cryptoAPI);
    await assert.rejects(invalid.P.workflow.runVerified(), /数据校验失败/);
  }
});

test('equivalent serialized formula object key order is accepted while changed math is rejected', async () => {
  const {P} = harness();
  const sorted = value => Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])])) : value;
  P.state.compiled.formulas = sorted(P.state.compiled.formulas);
  assert.equal(P.workflow.canRun().ok, true);
  assert.equal((await P.workflow.runVerified()).verification.status, 'passed');
  P.state.compiled.formulas[0].expression += ' + 1';
  assert.equal(P.workflow.canRun().code, 'model_changed');
  await assert.rejects(P.workflow.runVerified(), /模型方程已改变/);
});

test('blocked steps expose specific recovery navigation without auto-approving prerequisites', () => {
  for (const [change, code, page] of [
    [state => {state.draft = null;}, 'model_required', 'model'],
    [state => {state.compiled = null;}, 'compile_required', 'model'],
    [state => {state.active = null;}, 'version_required', 'model'],
    [state => {state.draft.conditions[0].confirmed = false;}, 'conditions_required', 'request'],
    [state => {state.confirmed = false;}, 'review_required', 'math'],
    [state => {state.report = null;}, 'validation_required', 'check'],
    [state => {state.report.rows.push({status:'block'});}, 'validation_blocked', 'check'],
  ]) {
    const {P} = harness(); change(P.state);
    const before = JSON.stringify(P.state), gate = P.workflow.canRun();
    assert.equal(gate.ok, false); assert.equal(gate.code, code); assert.equal(gate.nextPage, page);
    assert.equal(JSON.stringify(P.state), before);
  }
});
