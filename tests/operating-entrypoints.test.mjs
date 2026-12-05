/** User entry points must reach the current operating result without skipping review. */
import assert from 'node:assert/strict';
import test from 'node:test';
import {harness, confirmAll, generateReady} from '../app/tests/dynamic-harness.mjs';

const buttons = html => [...html.matchAll(/<button\b[^>]*>/g)].map(match => match[0]);
const view = env => env.nodes.get('view').innerHTML;
const enabled = tag => !/\sdisabled(?:\s|=|>)/.test(tag);
const actionButtons = (html, action) => buttons(html).filter(tag => tag.includes('data-action="' + action + '"'));

function enabledAction(env, action) {
  assert.ok(actionButtons(view(env), action).some(enabled), 'Visible enabled action: ' + action);
}

function cleanLabels(env) {
  const html = ['view', 'steps', 'nav'].map(id => env.nodes.get(id).innerHTML).join('\n');
  assert.doesNotMatch(html, /本地打通|\bdemo\b/i);
}

function clickStep(env, page) {
  assert.ok(buttons(env.nodes.get('steps').innerHTML).some(tag => tag.includes('data-ad-step="' + page + '"') && enabled(tag)));
  const step = {dataset: {adStep: page}};
  const event = {target: {closest: selector => selector === '[data-ad-step]' ? step : null}, preventDefault() {}};
  for (const listener of env.listeners.get('click')) listener(event);
  assert.equal(env.s.page, page);
  cleanLabels(env);
}

async function applied(id = 'Q1') {
  const env = harness({benchmark: true});
  await generateReady(env, env.P.benchmark.task(id).prompt);
  confirmAll(env);
  await env.P.dynamic.apply();
  assert.equal(env.s.compiled.spec.benchmark.id, id);
  assert.equal(env.s.confirmed, false);
  assert.equal(env.s.result, null);
  return env;
}

async function completed(env, id) {
  const {P, s, records} = env;
  assert.equal(s.page, 'result', records.toasts.at(-1));
  if (id.startsWith('BAS-')) {
    assert.equal(s.resultScope, 'operating');
    assert.equal(s.result.periods.length, 16);
    assert.equal(s.result.scenarios.length, 3);
    assert.equal(s.modelResult.question_id, id);
    assert.equal(P.modelResultCurrent(), true);
    assert.ok(P.seven().every(step => step[3]));
    enabledAction(env, 'result-scope');
    await P.actions['result-scope']({dataset: {scope: 'model'}});
  }
  assert.equal(s.result?.question_id, id);
  assert.equal(s.result.origin, 'verified');
  assert.equal(s.result.solver_executed_now, false);
  assert.equal(s.result.model_version, s.active);
  assert.equal(s.result.spec_hash, s.compiled.spec_hash);
  assert.equal(s.report.spec_hash, s.compiled.spec_hash);
  assert.equal(s.report.counts.block, 0);
  assert.equal(P.resultCurrent(), true);
  assert.ok(s.compiled.formulas.every(formula => s.reviews[formula.id] === 'accept'));
  assert.ok(P.seven().every(step => step[3]));
  assert.equal(s.result.periods[0].before.vm.length, 905);
  assert.equal(s.result.periods[0].after.pg.length, 237);
  assert.equal(s.result.periods[0].after.pf.length, 1000);
  assert.match(view(env), new RegExp('data-benchmark-reference="' + id + '"'));
  const expectedURL = id.startsWith('BAS-') ? 'data/lbas-operating-results.json' : 'data/file16-operating-results.json';
  assert.ok(records.fetch.length > 0, 'Calculation must load a real result dataset');
  assert.ok(records.fetch.every(request => request.url === expectedURL || id.startsWith('BAS-') && request.url === '/api/archive/ACOTS'), 'The current task loads its own parameter result and, for L-Bas, the complete operating horizon');
  if (id.startsWith('BAS-')) assert.equal(s.result.result_kind, 'parameter_recalculation');
  cleanLabels(env);
}

test('all seven tasks can enter calculation directly after applying and explicitly confirm through to their own result', async () => {
  for (const id of ['Q1', 'Q2', 'Q3', 'Q4', 'BAS-LOAD', 'BAS-VOLTAGE', 'BAS-RATING']) {
    const env = await applied(id);
    clickStep(env, 'solve');
    assert.equal(env.s.report, null);
    enabledAction(env, 'confirm-and-compute');
    await env.P.actions['confirm-and-compute']();
    await completed(env, id);
  }
});

test('each L-Bas task can enter results before calculation and complete through its visible confirmation action', async () => {
  for (const id of ['BAS-LOAD', 'BAS-VOLTAGE', 'BAS-RATING']) {
    const env = await applied(id);
    clickStep(env, 'result');
    assert.equal(env.s.result, null);
    assert.equal(env.s.confirmed, false);
    enabledAction(env, 'confirm-and-compute');
    assert.doesNotMatch(view(env), /配置计算服务|当前模型尚无运行方案/);
    await env.P.actions['confirm-and-compute']();
    await completed(env, id);
  }
});

test('entering model validation before review offers model confirmation rather than a repeated validation loop', async () => {
  const env = await applied(), {P, s} = env;
  clickStep(env, 'check');
  const primary = buttons(view(env)).filter(tag => /class="[^"]*\bprimary\b/.test(tag));
  assert.ok(primary.some(tag => tag.includes('data-action="nav"') && tag.includes('data-target="math"') && enabled(tag)));
  assert.ok(primary.every(tag => !tag.includes('data-action="validate"')));
  P.actions.nav({dataset: {target: 'math'}});
  assert.equal(s.page, 'math');
  assert.equal(s.confirmed, false);
  enabledAction(env, 'confirm-and-compute');
  cleanLabels(env);
});

test('resume routes incomplete approvals to the right page without accepting them or loading a result', async () => {
  const env = await applied(), {P, s, records} = env;
  P.actions['review-equation']({dataset: {id: s.compiled.formulas[0].id, value: 'accept'}});
  const reviews = JSON.stringify(s.reviews);
  clickStep(env, 'solve');
  await P.actions['resume-computation']();
  assert.equal(s.page, 'math');
  assert.equal(s.confirmed, false);
  assert.equal(JSON.stringify(s.reviews), reviews);
  assert.equal(s.result, null);
  assert.equal(records.fetch.length, 0);

  s.draft.conditions[0].confirmed = false;
  clickStep(env, 'solve');
  await P.actions['resume-computation']();
  assert.equal(s.page, 'request');
  assert.equal(s.draft.conditions[0].confirmed, false);
  assert.equal(JSON.stringify(s.reviews), reviews);
  assert.equal(s.result, null);
  assert.equal(records.fetch.length, 0);
  enabledAction(env, 'confirm-conditions');
  cleanLabels(env);
});

test('a fully reviewed model with no validation report can resume validation and calculation in one action', async () => {
  const env = await applied('Q2'), {P, s} = env;
  P.actions['approve-all']();
  P.actions['confirm-version']();
  assert.equal(s.confirmed, true);
  assert.equal(s.report, null);
  clickStep(env, 'solve');
  enabledAction(env, 'resume-computation');
  await P.actions['resume-computation']();
  await completed(env, 'Q2');
});

test('restoring saved work retains its compiled version and computes after a fresh explicit confirmation', async () => {
  const env = await applied('Q3'), {P, s} = env;
  await P.actions['confirm-and-compute']();
  await completed(env, 'Q3');
  const active = s.active, hash = s.compiled.spec_hash;
  P.actions['save-work']();
  P.actions['new-task']();
  assert.equal(s.compiled, null);
  await P.actions['restore-work']();
  assert.equal(s.page, 'math');
  assert.equal(s.active, active);
  assert.equal(s.compiled.spec_hash, hash);
  assert.equal(P.current().compiled.spec_hash, hash);
  assert.equal(P.current().hash, hash);
  assert.equal(s.confirmed, false);
  assert.ok(s.compiled.formulas.every(formula => s.reviews[formula.id] !== 'accept'));
  assert.equal(s.report, null);
  assert.equal(s.result, null);
  enabledAction(env, 'confirm-and-compute');
  await P.actions['confirm-and-compute']();
  await completed(env, 'Q3');
});

test('a parsed and confirmed business configuration has a working compile entry before confirmation and calculation', async () => {
  const env = harness({benchmark: true}), {P, s} = env;
  s.prompt = P.benchmark.task('Q4').prompt;
  P.go('request');
  await P.actions['analyze-rule']();
  P.actions['confirm-conditions']();
  assert.equal(s.compiled, null);
  P.go('model', 'model');
  enabledAction(env, 'compile-model');
  cleanLabels(env);
  await P.actions['compile-model']();
  assert.equal(s.page, 'math');
  assert.equal(s.compiled.spec.benchmark.id, 'Q4');
  enabledAction(env, 'confirm-and-compute');
  await P.actions['confirm-and-compute']();
  await completed(env, 'Q4');
});

test('new calculation entry points cannot apply an outdated candidate or compute from altered equations', async () => {
  const env = harness({benchmark: true}), {P, s, listeners, records} = env;
  await generateReady(env, P.benchmark.task('Q1').prompt);
  confirmAll(env);
  const input = P.dynamic.state().input + '另将母线B3负荷提高20%。';
  for (const listener of listeners.get('input')) listener({target: {id: 'dm-prompt', value: input}});
  assert.equal(P.dynamic.currentCandidate(), false);
  await P.dynamic.apply();
  await P.actions['resume-computation']();
  assert.equal(s.page, 'model');
  assert.equal(s.compiled, null);
  assert.equal(s.versions.length, 0);
  assert.equal(s.result, null);
  assert.equal(records.fetch.length, 0);
  cleanLabels(env);

  const changed = await applied();
  changed.s.compiled.formulas[0].expression += ' + 1';
  await assert.rejects(changed.P.actions['confirm-and-compute'](), /模型方程已改变|重新建模/);
  assert.equal(changed.s.result, null);
  assert.equal(changed.P.workflow.canRun().ok, false);
  assert.equal(changed.records.fetch.length, 0);
  cleanLabels(changed);
});
