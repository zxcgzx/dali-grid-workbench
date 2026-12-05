import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {harness} from '../app/tests/dynamic-harness.mjs';

const source = fs.readFileSync(new URL('../app/file16-model-check.js', import.meta.url), 'utf8');
function setup() {
  const env = harness({benchmark:true, dispatch:true});
  vm.runInContext(source, env.scope);
  return env;
}

test('the platform compiler produces model specifications meeting all 20 assessment rubrics', async () => {
  const {P} = setup();
  const tasks = P.benchmark.cases();
  assert.equal(new Set(tasks.map(row => row.id)).size, 20);
  for (const {id, prompt} of tasks) {
    const draft = await P.api('/api/analyze', {prompt});
    const compiled = await P.api('/api/compile', {spec:draft});
    const result = P.file16ModelCheck(id, draft, compiled);
    assert.equal(result.status, 'pass', JSON.stringify(result.checks.filter(check => check.status !== 'pass')));
    assert.ok(result.checks.every(check => typeof check.actual === 'string' && typeof check.expected === 'string'));
    assert.equal(P.file16ModelCheck(id, draft, null).status, 'unavailable');
  }
});

test('each combined task grades its parameter fields, formulas and business rules independently', async () => {
  const {P} = setup();
  for (const {id,prompt} of P.benchmark.cases().filter(task => /^C\d{2}$/.test(task.id))) {
    const draft = await P.api('/api/analyze', {prompt});
    const compiled = await P.api('/api/compile', {spec:draft});
    function mustFail(mutate) {
      const changed = structuredClone(compiled);
      mutate(changed);
      assert.equal(P.file16ModelCheck(id, draft, changed).status, 'fail', id);
    }
    mustFail(model => model.spec.benchmark.source_ids.pop());
    for (const row of compiled.formulas.filter(item => item.id.startsWith('BAS-PARAMETER-'))) {
      const field = row.id.slice('BAS-PARAMETER-'.length);
      mustFail(model => {model.changes.find(item => item.field === field).after += 0.1;});
      mustFail(model => {model.formulas.find(item => item.id === row.id).expression += '+1';});
    }
    const business = compiled.formulas.find(item => /^Q[1-4]-/.test(item.id));
    if (business) mustFail(model => {model.formulas.find(item => item.id === business.id).expression += '+1';});
  }
});

test('mutated mathematical coefficients, objects, measurement direction and exported changes fail independently of question ID', async () => {
  const {P} = setup();
  const mutations = {
    Q1: model => model.spec.s.constraints.find(row => row.kind === 'line_active_limit').fraction = 0.9,
    Q2: model => model.spec.R.candidate_ids.push('L428'),
    Q3: model => model.spec.s.constraints.find(row => row.kind === 'group_cap').value = 5.5,
    Q4: model => model.spec.s.constraints.find(row => row.kind === 'section_cap').weights[1] = -1,
    'BAS-LOAD': model => model.changes[0].after = 4.601791,
    'BAS-VOLTAGE': model => model.spec.delta_pi[0].entity_id = 'B4',
    'BAS-RATING': model => model.spec.delta_pi[0].unit = 'MVA'
  };
  for (const [id, mutate] of Object.entries(mutations)) {
    const draft = await P.api('/api/analyze', {prompt:P.benchmark.task(id).prompt});
    const compiled = await P.api('/api/compile', {spec:draft});
    mutate(compiled);
    assert.equal(compiled.spec.benchmark.id, id);
    const verdict = P.file16ModelCheck(id, draft, compiled);
    assert.equal(verdict.status, 'fail', id);
    assert.ok(verdict.checks.some(check => check.status === 'fail' && check.actual !== check.expected));
  }
});

test('correct specifications cannot mask missing or corrupted compiled business equations', async () => {
  const {P} = setup();
  for (const [id, formulaId, before, after] of [
    ['Q1', 'Q1-ALARM', '0.8', '0.9'], ['Q2', 'Q2-MAINTENANCE', '\\notin', '\\in'],
    ['Q3', 'Q3-GROUP', '\\le', '\\ge'], ['Q4', 'Q4-SECTION', '+', '-'],
    ['BAS-LOAD', 'BAS-PARAMETER', '5.0619701', '5.061'],
    ['BAS-VOLTAGE', 'BAS-PARAMETER', '1.04', '1.4'], ['BAS-RATING', 'BAS-PARAMETER', '235', '253']
  ]) {
    const draft = await P.api('/api/analyze', {prompt:P.benchmark.task(id).prompt});
    const compiled = await P.api('/api/compile', {spec:draft});
    const row = compiled.formulas.find(item => item.id === formulaId);
    row.expression = '  ' + row.expression.replace(/([+=])/g, '  $1  ') + '   ';
    assert.equal(P.file16ModelCheck(id, draft, compiled).status, 'pass', id + ' layout');
    const original = row.expression;
    row.expression = original.replace(before, after);
    assert.notEqual(row.expression, original);
    assert.equal(P.file16ModelCheck(id, draft, compiled).status, 'fail', id + ' changed math');
    compiled.formulas.splice(compiled.formulas.indexOf(row), 1);
    assert.equal(P.file16ModelCheck(id, draft, compiled).status, 'fail', id + ' missing equation');
  }
});
