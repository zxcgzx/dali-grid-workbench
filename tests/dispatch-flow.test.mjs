/** Meeting workflow regression: real application modules, compiler, and source result bytes. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {harness, clone, deferred} from '../app/tests/dynamic-harness.mjs';

const ids = ['Q1', 'Q2', 'Q3', 'Q4', 'BAS-LOAD', 'BAS-VOLTAGE', 'BAS-RATING'];
const resultPaths = new Set(['data/file16-operating-results.json', 'data/lbas-operating-results.json']);
const source = name => fs.readFileSync(new URL('../app/' + name, import.meta.url));
function setup() {
  const env = harness({benchmark: true, dispatch: true});
  const D = env.P.dispatch;
  assert.ok(D, 'The shipped entry must load the four-step dispatch workflow');
  const renders = [], render = env.P.render;
  env.P.render = () => {
    render();
    renders.push({page: env.s.page, progress: clone(D.state.progress), status: D.state.status});
  };
  return {...env, D, renders};
}
async function model(env, id = 'Q1') {
  await env.D.analyze(env.P.benchmark.task(id).prompt);
  assert.equal(env.s.draft.R.periods, 1);
  assert.equal(env.s.draft.level, id.startsWith('BAS-') ? 'L-Bas' : 'L-Pro');
  await env.D.build();
  assert.ok(env.s.compiled?.spec_hash);
  assert.ok(env.s.active);
}
async function solve(env, id = 'Q1') {
  await model(env, id);
  await env.D.run();
  assert.equal(env.s.page,'solve','Manual calculation waits for the explicit result action');
  await env.D.openResults();
  return env.D.currentResult();
}

function renderedTemplate(env, contains, replacements) {
  env.s.page = 'model'; env.s.tabs.model = 'studio'; env.D.state.modelView = 'constraints'; env.P.render();
  const html = env.nodes.get('view').innerHTML;
  const templates = [...html.matchAll(/data-dispatch-template="([^"]+)"/g)].map(match => match[1]);
  let value = templates.find(item => item.includes(contains));
  assert.ok(value, 'The shipped constraint editor must offer the ' + contains + ' template');
  for (const [key, replacement] of Object.entries(replacements)) value = value.replaceAll('[' + key + ']', replacement);
  assert.doesNotMatch(value, /\[[^\]]+\]/, 'All visible template placeholders must be filled');
  return value;
}

for (const id of ids) test(id + ' completes the four-step single-snapshot flow without individual confirmations or switching to the horizon archive', async () => {
  const env = setup(), {P, s, D, records, renders} = env;
  const result = await solve(env, id), task = P.benchmark.task(id);
  assert.ok(result, 'The completed model result must remain current');
  assert.equal(s.page, 'result');
  assert.equal(s.resultScope, 'model');
  assert.equal(result.question_id, id);
  assert.equal(result.periods.length, 1);
  assert.equal(result.model_version, s.active);
  assert.equal(result.spec_hash, s.compiled.spec_hash);
  assert.equal(result.objective, task.reference_result.ac_total_score);
  assert.equal(result.periods[0].after.vm.length, 905);
  assert.equal(result.periods[0].after.pg.length, 237);
  assert.ok(result.periods[0].after.vm.every(Number.isFinite));
  assert.equal(result.solver_executed_now, false, 'Supplied verified states must not be presented as a fresh solver execution');
  assert.equal(result.verification.run_type, 'consistency_recheck');
  assert.equal(s.report.counts.block, 0);
  assert.equal(s.report.spec_hash, s.compiled.spec_hash);
  assert.equal(D.state.progress.percent, 100);
  assert.ok(!renders.some(item => item.page === 'math' || item.page === 'check'), 'Confirmation and checking stay inside the four steps');
  assert.deepEqual(records.fetch.filter(item => resultPaths.has(item.url)).map(item => item.url), [id.startsWith('BAS-') ? 'data/lbas-operating-results.json' : 'data/file16-operating-results.json']);
  assert.ok(!records.fetch.some(item => item.url === '/api/archive/ACOTS'), 'Running a model never replaces it with the multi-period archive');
});

test('all 16 original periods remain preserved in each of the three archived operating modes', () => {
  const archive = JSON.parse(source('data/reference_result.json'));
  assert.equal(archive.scenarios.length, 3);
  for (const scenario of archive.scenarios) {
    assert.equal(scenario.periods.length, 16);
    assert.deepEqual(scenario.periods.map(period => period.t), Array.from({length: 16}, (_, index) => index + 1));
    assert.ok(scenario.periods.every(period => period.after.vm.length === 905 && period.after.pg.length === 235));
  }
});

test('multi-period requests fail explicitly without silently reducing the requested time horizon', async () => {
  for (const prompt of [
    '将母线B3的有功负荷提高12%，采用16个时段，每时段15分钟。',
    '将母线B3的有功负荷提高12%，进行多断面计算。',
  ]) {
    const env = setup();
    await assert.rejects(env.D.analyze(prompt), /单断面|多断面|多时段|时段/);
    assert.equal(env.D.currentResult(), null);
    assert.ok(!env.s.compiled);
  }
});

test('a new requirement invalidates the previously completed model result', async () => {
  const env = setup();
  const old = clone(await solve(env, 'BAS-LOAD'));
  await env.D.analyze(env.P.benchmark.task('BAS-RATING').prompt);
  assert.equal(env.D.currentResult(), null);
  assert.equal(env.s.compiled, null);
  assert.equal(env.s.modelResult, null);
  env.s.result = old;
  env.s.modelResult = old;
  assert.equal(env.D.currentResult(), null, 'A stale result cannot be restored by assigning it to the result store');
});

test('a conflicting addition cannot retain or relabel the old standard answer', async () => {
  const env = setup();
  const old = clone(await solve(env, 'Q1'));
  await env.D.addConstraint('新增约束：机组G81有功出力上限为4MW。').catch(() => {});
  assert.equal(env.D.currentResult(), null);
  assert.ok(!env.s.modelResult || env.s.modelResult.spec_hash !== old.spec_hash);
  await assert.rejects(env.D.run(), /补充|约束|修改|更新|重新|计算|建模/);
  assert.ok(JSON.stringify(env.D.state).includes('4MW'), 'The user addition must remain visible or recoverable after failure');
});

test('progress waits for completed work and reaches 100 only after source-state verification succeeds', async () => {
  const env = setup(), started = deferred(), release = deferred(), fetch = env.scope.fetch;
  await model(env, 'Q2');
  env.scope.fetch = async (url, options) => {
    if (resultPaths.has(String(url))) {started.resolve(); await release.promise;}
    return fetch(url, options);
  };
  const running = env.D.run();
  await started.promise;
  const held = env.D.state.progress.percent;
  assert.ok(Number.isFinite(held) && held >= 0 && held < 100);
  assert.equal(env.D.currentResult(), null);
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(env.D.state.progress.percent, held, 'No timer should claim additional work while the data request is pending');
  release.resolve();
  await running;
  assert.equal(env.D.state.progress.percent, 100);
  assert.ok(env.D.currentResult());
});

test('corrupt result bytes fail closed and never display a completed percentage or stale result', async () => {
  const env = setup(), fetch = env.scope.fetch;
  await model(env, 'Q3');
  env.scope.fetch = async (url, options) => resultPaths.has(String(url)) ? new Response('{"invalid":true}') : fetch(url, options);
  await assert.rejects(env.D.run(), /校验失败|不完整|不一致|计算/);
  assert.equal(env.D.currentResult(), null);
  assert.ok(env.D.state.progress.percent < 100);
  assert.ok(env.D.state.error || env.D.state.progress.error);
});

test('a model revision during pending work rejects late output', async () => {
  const env = setup(), started = deferred(), release = deferred(), fetch = env.scope.fetch;
  await model(env, 'Q4');
  env.scope.fetch = async (url, options) => {
    if (resultPaths.has(String(url))) {started.resolve(); await release.promise;}
    return fetch(url, options);
  };
  const running = env.D.run();
  await started.promise;
  env.s.revision++;
  release.resolve();
  await assert.rejects(running, /更新|版本|重新/);
  assert.equal(env.D.currentResult(), null);
  assert.ok(!env.s.modelResult);
});

test('bus-name mappings display real labels without replacing stable equipment identifiers', () => {
  const {D, P} = setup();
  const initialBuses = clone(P.case.buses);
  assert.equal(D.busLabel('B3'), 'B3');
  D.setBusNames([{id: 'B3', name: '海东站1号母线'}, {bus_id: 'B4', name: '海东站2号母线'}]);
  assert.equal(D.busLabel('B3'), '海东站1号母线（B3）');
  assert.equal(D.busLabel('B4'), '海东站2号母线（B4）');
  assert.equal(D.busLabel('B5'), 'B5');
  assert.match(D.resolveBusNames('将海东站1号母线的有功负荷提高12%。'), /B3/);
  assert.deepEqual(clone(P.case.buses), initialBuses);
  const copied = D.nameRecords();
  copied[0].name = '不能修改内部映射';
  assert.equal(D.busLabel('B3'), '海东站1号母线（B3）');
});

test('invalid bus-name imports are rejected atomically and never pollute objects', () => {
  const {D} = setup();
  D.setBusNames([{id: 'B3', name: '原名称'}]);
  const before = clone(D.nameRecords());
  const invalid = [
    [{id: 'B3', name: '甲'}, {id: 'B3', name: '乙'}],
    [{id: 'B999999', name: '未知母线'}],
    [{id: 'B3', name: ''}],
    [{id: 'B3', name: ' '.repeat(5)}],
    [{id: 'B3', name: '名'.repeat(81)}],
    JSON.parse('[{"id":"B3","name":"甲","__proto__":{"polluted":true}}]'),
    [{id: 'B3', name: '甲', constructor: {polluted: true}}],
  ];
  for (const value of invalid) {
    assert.throws(() => D.setBusNames(value));
    assert.deepEqual(clone(D.nameRecords()), before);
    assert.equal({}.polluted, undefined);
  }
});

test('duplicate station labels remain displayable but ambiguous input requires equipment IDs', () => {
  const {D} = setup();
  D.setBusNames([{id: 'B3', name: '海东站'}, {id: 'B4', name: '海东站'}]);
  assert.equal(D.busLabel('B3'), '海东站（B3）');
  assert.equal(D.busLabel('B4'), '海东站（B4）');
  assert.throws(() => D.resolveBusNames('将海东站的有功负荷提高12%。'), /重名|多个|编号|明确|歧义/);
  assert.match(D.resolveBusNames('将B3的有功负荷提高12%。'), /B3/);
});

test('supported natural-language additions preserve the original parameter and rebuild an extended model', async () => {
  const env = setup(), {P, s, D} = env;
  await D.analyze('将母线B3的有功负荷提高12%；保持模型结构不变。');
  await D.build();
  const oldHash = s.compiled.spec_hash;
  const patch = clone(s.draft.delta_pi.find(item => item.entity_id === 'B3' && item.field === 'PD'));
  await D.addConstraint('扩展为OTS；每时段最多开断1条支路。');
  assert.equal(s.draft.level, 'L-Pro');
  assert.equal(s.draft.R.periods, 1);
  assert.ok(s.draft.s.types.includes('OTS'));
  assert.equal(s.draft.s.constraints.find(item => item.kind === 'max_open').value, 1);
  const retained = s.draft.delta_pi.find(item => item.entity_id === 'B3' && item.field === 'PD');
  assert.equal(retained.operation, patch.operation);
  assert.equal(retained.value, patch.value);
  assert.notEqual(s.compiled.spec_hash, oldHash);
  assert.equal(D.state.pendingConstraint, '');
  assert.equal(D.state.pendingRequest, false);
  assert.equal(D.currentResult(), null);
  assert.equal(P.benchmark.forSpec(s.draft), null, 'A custom structural edit cannot inherit a standard case answer');
});


test('a valid custom model without a connected solver cannot borrow any standard or multi-period answer', async () => {
  const env = setup(), {P, s, D, records} = env;
  await D.analyze('将母线B3的有功负荷提高12%；保持模型结构不变。');
  // Use the explicitly recorded DALI905 data interpretation, not a fabricated
  // validation pass, so the tested failure is genuinely the missing solver.
  const interpretation = P.benchmark.task('BAS-LOAD').spec.R;
  s.draft.R.rate_zero_policy = interpretation.rate_zero_policy;
  s.draft.R.b_convention = interpretation.b_convention;
  await D.build();
  const api = P.api;
  P.api = async (route, body, ...rest) => {
    if (route !== '/api/validate') return api(route, body, ...rest);
    const result = spawnSync(process.env.PYTHON || 'python3', ['-c',
      'import json,sys,engine; print(json.dumps(engine.validation(json.load(sys.stdin)),ensure_ascii=False,allow_nan=False))'], {
      cwd: fileURLToPath(new URL('../app/', import.meta.url)),
      input: JSON.stringify(body.spec), encoding: 'utf8', maxBuffer: 8 * 1024 * 1024
    });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  P.config.solver.baseUrl = '';
  await assert.rejects(D.run(), /连接.*MATLAB.*COPT|计算服务/);
  assert.equal(s.report.counts.block, 0, 'Actual compiler validation must have completed');
  assert.equal(D.currentResult(), null);
  assert.equal(s.modelResult, null);
  assert.ok(D.state.progress.percent < 100);
  assert.ok(!records.fetch.some(item => resultPaths.has(item.url) || item.url === '/api/archive/ACOTS'));
});


test('standard Q2 derives successive voltage and generator limits without changing its base mathematics or reusing its answer', async () => {
  const env = setup(), {P, s, D, records} = env;
  const originalResult = clone(await solve(env, 'Q2'));
  const original = clone(s.compiled), resultReads = records.fetch.filter(item => resultPaths.has(item.url)).length;
  await D.addConstraint(renderedTemplate(env, '电压范围', {编号:'B3',下限:'0.95',上限:'1.05'}));
  const voltageHash = s.compiled.spec_hash;
  assert.equal(P.dispatchConstraints.isDerived(s.draft), true);
  assert.equal(s.draft.derived_from.base_id, 'Q2');
  assert.equal(s.draft.derived_from.base_spec_hash, original.spec_hash);
  assert.equal(s.draft.level, 'L-Pro');
  assert.equal(s.draft.R.periods, 1);
  assert.notEqual(voltageHash, original.spec_hash);
  assert.equal(s.compiled.objective, original.objective);
  assert.deepEqual(clone(s.compiled.variables), original.variables);
  assert.deepEqual(clone(s.compiled.formulas.slice(0, original.formulas.length)), original.formulas);
  assert.deepEqual(clone(s.draft.s), original.spec.s);
  assert.deepEqual(clone(s.draft.delta_pi), original.spec.delta_pi);
  assert.deepEqual(clone(s.draft.R), original.spec.R);
  assert.deepEqual(clone(s.draft.additions), [{kind:'bus_voltage',entity_id:'B3',lower:0.95,upper:1.05,unit:'p.u.'}]);
  assert.equal(s.compiled.formulas.length, original.formulas.length + 1);
  assert.equal(s.compiled.requires_new_computation, true);
  assert.equal(s.compiled.reference_provenance.answer_available, false);
  assert.equal(s.draft.benchmark, undefined);
  assert.equal(P.benchmark.forSpec(s.draft), null);
  assert.equal(D.currentResult(), null);
  assert.equal(s.modelResult, null);
  assert.equal(s.result, null);
  assert.notEqual(s.compiled.spec_hash, originalResult.spec_hash);
  P.config.solver.baseUrl = '';
  await assert.rejects(D.run(), /连接.*MATLAB.*COPT|计算服务/);
  assert.equal(s.report.counts.block, 0);
  assert.ok(D.state.progress.percent < 100);
  assert.equal(D.currentResult(), null);
  assert.equal(records.fetch.filter(item => resultPaths.has(item.url)).length, resultReads, 'The changed model must not reload the original case answer');

  await D.addConstraint('机组G82的有功出力范围设为2至4 MW。');
  assert.notEqual(s.compiled.spec_hash, voltageHash);
  assert.equal(s.draft.derived_from.base_spec_hash, original.spec_hash);
  assert.equal(s.compiled.objective, original.objective);
  assert.deepEqual(clone(s.compiled.formulas.slice(0, original.formulas.length)), original.formulas);
  assert.deepEqual(clone(s.draft.s), original.spec.s);
  assert.deepEqual(clone(s.draft.additions), [
    {kind:'bus_voltage',entity_id:'B3',lower:0.95,upper:1.05,unit:'p.u.'},
    {kind:'generator_active',entity_id:'G82',lower:2,upper:4,unit:'MW'}
  ]);
  assert.equal(s.compiled.formulas.length, original.formulas.length + 2);
  assert.equal(D.currentResult(), null);
  await assert.rejects(D.run(), /连接.*MATLAB.*COPT|计算服务/);
  assert.equal(records.fetch.filter(item => resultPaths.has(item.url)).length, resultReads);
});


test('the actual switching template creates a stricter bound while preserving mandatory maintenance', async () => {
  const env = setup(), {P, s, D} = env;
  await model(env, 'Q2');
  const original = clone(s.compiled);
  const text = renderedTemplate(env, '主动开断', {数量:'0'});
  await D.addConstraint(text);
  assert.equal(P.dispatchConstraints.isDerived(s.draft), true);
  assert.deepEqual(clone(s.draft.additions), [{kind:'max_open',upper:0,unit:'count'}]);
  assert.deepEqual(clone(s.draft.s.constraints), original.spec.s.constraints, 'The L428 maintenance condition must remain among the original constraints');
  assert.deepEqual(clone(s.compiled.formulas.slice(0, original.formulas.length)), original.formulas);
  assert.notEqual(s.compiled.spec_hash, original.spec_hash);
  assert.equal(s.compiled.reference_provenance.answer_available, false);
  assert.equal(D.currentResult(), null);
});

test('restoring parsed and derived work packages returns directly to a compiled model with all constraints intact', async () => {
  const initial = setup(), storageKey = 'platform-a-workspace-v6';
  await initial.D.analyze(initial.P.benchmark.task('Q2').prompt);
  assert.equal(initial.s.compiled, null, 'The saved request has been parsed but never built');
  initial.P.saveWork();

  const restored = setup();
  restored.storage.set(storageKey, initial.storage.get(storageKey));
  await restored.P.actions['restore-work']();
  assert.equal(restored.D.state.error, '');
  assert.equal(restored.s.page, 'model');
  assert.equal(restored.s.tabs.model, 'studio');
  assert.ok(restored.s.compiled?.spec_hash);
  assert.ok(restored.s.active);
  assert.ok(restored.s.draft.conditions.filter(item => !item.superseded_by).every(item => item.confirmed));
  assert.equal(restored.D.currentResult(), null);
  await restored.D.run();
  assert.equal(restored.D.currentResult().question_id, 'Q2');
  assert.equal(restored.D.currentResult().periods.length, 1);
  assert.equal(restored.D.currentResult().objective, restored.P.benchmark.task('Q2').reference_result.ac_total_score);
  assert.ok(!restored.renders.some(item => item.page === 'math' || item.page === 'check'));

  await restored.D.addConstraint('将母线 B3 的电压范围设置为 0.95 至 1.05 p.u.。');
  await restored.D.addConstraint('机组 G82 的有功出力范围设为 2 至 4 MW。');
  const derived = clone(restored.s.compiled);
  restored.P.saveWork();
  const derivedRestored = setup();
  derivedRestored.storage.set(storageKey, restored.storage.get(storageKey));
  await derivedRestored.P.actions['restore-work']();
  assert.equal(derivedRestored.D.state.error, '');
  assert.equal(derivedRestored.s.page, 'model');
  assert.equal(derivedRestored.s.tabs.model, 'studio');
  assert.equal(derivedRestored.s.compiled.spec_hash, derived.spec_hash);
  assert.equal(derivedRestored.s.compiled.objective, derived.objective);
  assert.deepEqual(clone(derivedRestored.s.compiled.formulas), derived.formulas);
  assert.deepEqual(clone(derivedRestored.s.draft.additions), derived.spec.additions);
  assert.equal(derivedRestored.s.draft.additions.length, 2);
  assert.equal(derivedRestored.s.compiled.requires_new_computation, true);
  assert.equal(derivedRestored.D.currentResult(), null);
  derivedRestored.P.config.solver.baseUrl = '';
  await assert.rejects(derivedRestored.D.run(), /连接.*MATLAB.*COPT|计算服务/);
  assert.equal(derivedRestored.D.currentResult(), null);
  assert.ok(!derivedRestored.renders.some(item => item.page === 'math' || item.page === 'check'));
});

test('restoring an unapplied additional constraint preserves the input and blocks the old answer', async () => {
  const initial = setup(), storageKey = 'platform-a-workspace-v6';
  await solve(initial, 'Q2');
  const text = '将线路 L151 的负载率控制在80%以内。';
  await assert.rejects(initial.D.addConstraint(text));
  assert.equal(initial.s.compiled, null);
  assert.equal(initial.D.currentResult(), null);
  const saved = initial.P.saveWork();
  assert.equal(saved.dispatch.pendingConstraint, text);
  assert.equal(saved.dispatch.pendingRequest, true);

  const restored = setup(), api = restored.P.api;
  let compileCalls = 0;
  restored.P.api = async (path, ...args) => {
    if (path === '/api/compile') compileCalls++;
    return api(path, ...args);
  };
  restored.storage.set(storageKey, initial.storage.get(storageKey));
  await restored.P.actions['restore-work']();
  assert.equal(compileCalls, 0, 'An unapplied requirement must not recompile the previous model');
  assert.equal(restored.D.state.input, text);
  assert.equal(restored.D.state.pendingConstraint, text);
  assert.equal(restored.D.state.pendingRequest, true);
  assert.ok(restored.D.state.messages.some(item => item.role === 'user' && item.text === text));
  assert.equal(restored.s.compiled, null);
  assert.equal(restored.s.active, null);
  assert.equal(restored.D.currentResult(), null);
  assert.equal(restored.D.canBuild(), false);
  await assert.rejects(restored.D.run(), /补充.*尚未应用|不能继续使用原模型结果/);
  assert.equal(restored.D.currentResult(), null);
  assert.ok(!restored.records.fetch.some(item => resultPaths.has(item.url)));
});
