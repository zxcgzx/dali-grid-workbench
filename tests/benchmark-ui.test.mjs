/** File16 catalog flows through the shipped dynamic UI; no solver is run. */
import assert from 'node:assert/strict';
import test from 'node:test';
import {harness, clone, engine, persistedState, seedApplied, confirmAll, generateReady, streamResponse} from '../app/tests/dynamic-harness.mjs';

const selectTab = (P, value) => P.actions['dm-tab']({dataset: {value}});
const selectScenario = (P, id) => P.actions['dm-example']({dataset: {id}});
const panelFor = (P, tab) => { selectTab(P, tab); return P.dynamic.view(); };
const controlsFor = (html, action) => [...html.matchAll(/<button\b[^>]*>/g)].map(match => match[0]).filter(tag => tag.includes('data-action="' + action + '"'));
const foldedSection = (html, title) => [...html.matchAll(/<details\b[\s\S]*?<\/details>/g)].map(match => match[0]).find(section => section.includes('<summary>' + title + '</summary>'));
const mathNodes = html => [...html.matchAll(/<math\b[\s\S]*?<\/math>/g)].map(match => match[0]);

async function completedView(P) {
  await P.actions['confirm-and-validate']();
  P.actions['continue-solve']();
  await P.actions['run-verified']();
  return P.benchmark.resultPageHTML();
}

test('scenario controls expose two levels and dispatch business titles without treating question IDs as levels', () => {
  const {P, s} = harness({benchmark: true});
  const initial = P.dynamic.view();
  assert.deepEqual(Object.keys(P.levels), ['L-Bas', 'L-Pro']);
  assert.equal(controlsFor(initial, 'dm-level').length, 2);
  assert.equal(controlsFor(initial, 'dm-example').length, 4);
  for (const id of ['Q1', 'Q2', 'Q3', 'Q4']) {
    assert.equal(P.benchmark.task(id).level, 'L-Pro');
    assert.match(initial, new RegExp('data-action="dm-example" data-id="' + id + '"'));
  }
  assert.match(initial, /新能源大发/);
  assert.match(initial, /线路检修/);
  assert.doesNotMatch(initial, /L[1-4] 示例|L1—L4/);
  P.actions['dm-level']({dataset: {value: 'L-Bas'}});
  const basic = P.dynamic.view();
  assert.equal(controlsFor(basic, 'dm-example').length, 3);
  assert.doesNotMatch(basic, /data-action="dm-example" data-id="Q[1-4]"/);
  assert.equal(s.draft, null, 'filtering scenarios must not apply a model');
});

for (const id of ['Q1', 'Q3', 'Q4']) {
  test(id + ' compiles the actual catalog, renders business mappings and reference math, and applies only after confirmation', async () => {
    const env = harness({benchmark: true}), {P, s, records} = env;
    seedApplied(env);
    const before = persistedState(s), task = P.benchmark.task(id);
    await generateReady(env, task.prompt);
    const d = P.dynamic.state();
    assert.equal(d.candidate.level, 'L-Pro');
    assert.equal(d.candidate.benchmark.id, id);
    assert.equal(d.candidate.R.periods, 1);
    assert.equal(d.candidate.R.step_minutes, 15);
    assert.equal(d.candidate.R.solver, 'COPT');
    assert.equal(d.compiled.spec_hash, task.compiled.spec_hash);
    assert.equal(persistedState(s), before, 'a generated candidate stays isolated');
    assert.equal(records.fetch.length, 0, 'exact catalog generation is independent of upstream');
    const transcript = d.messages.map(message => message.text).join('\n');
    for (const mapping of task.spec.inference_chain) assert.ok(transcript.includes(mapping.mechanism));
    assert.doesNotMatch(transcript, /已关联 COPT 已验证方案/);
    assert.doesNotMatch(transcript, /本次求解完成/);
    const equations = panelFor(P, 'equations');
    assert.ok(mathNodes(equations).length >= task.compiled.formulas.length + 1);
    assert.doesNotMatch(equations, /ad-math-unavailable/);
    assert.ok(mathNodes(equations).every(node => !/\\(?:frac|sum|text|begin)/.test(node)));
    assert.doesNotMatch(panelFor(P, 'reference'), /data-benchmark-reference=|dm-tab-reference/);
    await P.dynamic.apply();
    assert.equal(s.versions.length, 1);
    assert.match(records.toasts.at(-1), /勾选/);
    confirmAll(env);
    await P.dynamic.apply();
    assert.equal(s.versions.length, 2);
    assert.equal(s.active, 'V2');
    assert.equal(s.versions[1].parent, 'V1');
    assert.equal(s.compiled.spec_hash, task.compiled.spec_hash, 'benchmark hash identifies mathematical content independently of confirmations');
    assert.equal(s.compiled.spec_hash, engine({operation: 'compile', spec: s.draft}).spec_hash);
    assert.ok(s.draft.conditions.every(item => item.confirmed));
    assert.equal(s.confirmed, false, 'equation review remains required');
    assert.deepEqual(Object.keys(s.reviews), []);
    assert.equal(P.benchmark.forSpec(s.draft).id, id);
    assert.equal(records.fetch.length, 0, 'application recompiles locally');
    const reference = await completedView(P);
    assert.match(reference, new RegExp('data-benchmark-reference="' + id + '"'));
    assert.ok(reference.includes(P.num(task.reference_result.proxy_objective, 6)));
    assert.ok(reference.includes(P.num(task.reference_result.ac_total_score, 6)));
    assert.ok(reference.includes(P.num(task.reference_result.spill_mwh, 6)));
    const calculationRecord = foldedSection(reference, '计算记录');
    assert.ok(calculationRecord, 'calculation provenance remains available in a disclosure');
    assert.match(calculationRecord, /方案由 COPT 与 MATPOWER 生成/);
    assert.match(calculationRecord, /未重新调用求解器/);
    assert.match(calculationRecord, /硬约束通过不等于全部电压达标/);
    assert.match(reference, /已验证方案/);
    assert.match(reference, /电压软越限/);
    assert.doesNotMatch(reference, /全部电压达标<\/span>/);
    assert.ok(mathNodes(foldedSection(reference, '目标分解') || '').length >= 1, 'reference score remains rendered as math in the objective disclosure');
    assert.doesNotMatch(reference, /ad-math-unavailable/);
  });
}

test('Q2 models maintenance separately from optional switching and carries no renewable penalty', async () => {
  const env = harness({benchmark: true}), {P} = env, task = P.benchmark.task('Q2');
  await generateReady(env, task.prompt);
  const d = P.dynamic.state();
  confirmAll(env); await P.dynamic.apply();
  const reference = await completedView(P);
  assert.equal(d.candidate.benchmark.id, 'Q2');
  assert.equal(task.reference_result.maintenance, 428);
  assert.equal(task.reference_result.optional_open, 153);
  assert.equal(task.reference_result.binary_count, 27);
  assert.equal(task.reference_result.spill_score, 0);
  assert.match(reference, /检修退出另计/);
  assert.match(reference, /没有新能源出力覆盖/);
  assert.match(reference, /本场景未计入此项/);
  assert.match(reference, /运行约束通过/);
  assert.match(reference, /电压软越限/);
  assert.match(foldedSection(reference, '计算记录'), /未重新调用求解器/);
  assert.match(foldedSection(reference, '计算记录'), /硬约束通过不等于全部电压达标/);
  assert.match(foldedSection(reference, '业务条件'), /检修退出另计/);
  assert.match(foldedSection(reference, '业务条件'), /没有新能源出力覆盖/);
});

test('L-Bas templates compile parameter changes and display their own AC results without structural-solver claims', async () => {
  for (const id of ['BAS-LOAD', 'BAS-VOLTAGE', 'BAS-RATING']) {
    const env = harness({benchmark: true}), {P, s} = env, task = P.benchmark.task(id);
    selectScenario(P, id);
    await generateReady(env, task.prompt);
    assert.equal(P.dynamic.state().candidate.level, 'L-Bas');
    assert.equal(P.dynamic.state().candidate.benchmark.id, id);
    assert.ok(P.dynamic.state().candidate.delta_pi.length > 0);
    assert.doesNotMatch(panelFor(P, 'reference'), /data-benchmark-reference=|dm-tab-reference/);
    confirmAll(env); await P.dynamic.apply();
    assert.equal(s.versions.length, 1);
    assert.equal(P.benchmark.forSpec(s.draft).id, id);
    assert.equal(env.records.fetch.length, 0);
    const reference = await completedView(P);
    assert.match(reference, new RegExp('data-benchmark-reference="' + id + '"'));
    assert.equal(task.reference_result.result_kind, 'parameter_recalculation');
    assert.ok(reference.includes(P.num(task.parameter.before, 6)));
    assert.ok(reference.includes(P.num(task.parameter.after, 6)));
    assert.ok(reference.includes(P.num(task.reference_result.ac_loss_mw, 6)));
    assert.ok(reference.includes(P.num(task.reference_result.ac_total_score, 6)));
    assert.ok(reference.includes(P.num(task.reference_result.parameter_metrics.total_generation_mw, 6)));
    assert.match(reference, /交流网损/);
    assert.match(reference, /交流综合评分/);
    assert.match(reference, /电压软越限/);
    assert.match(foldedSection(reference, '计算记录'), /保持原方式/);
    assert.match(foldedSection(reference, '计算记录'), /交流状态已计算/);
    assert.ok(mathNodes(foldedSection(reference, '目标分解') || '').length > 0);
    assert.doesNotMatch(reference, /data-benchmark-reference="Q[1-4]"|COPT|代理矩阵|矩阵约束行|\bNaN\b|\bundefined\b|ad-math-unavailable|IPOPT|本地打通|\bdemo\b/i);
    assert.doesNotMatch(reference, /候选线路数量|COPT 目标值|弃电惩罚|全部电压达标/);
    assert.ok(mathNodes(reference).every(node => !/\\(?:frac|sum|text|begin)/.test(node)));
  }
});

test('benchmark identity accepts known question aliases and confirmations but rejects any mathematical or provenance mutation', async () => {
  const {P} = harness({benchmark: true}), task = P.benchmark.task('Q3');
  const confirmed = clone(task.spec); confirmed.conditions.forEach(item => item.confirmed = true);
  assert.equal(P.benchmark.forSpec(confirmed).id, 'Q3');
  assert.equal((await P.benchmark.compile(confirmed)).spec_hash, task.compiled.spec_hash);
  for (const prompt of [task.original_prompt, ...(task.aliases || [])].filter(Boolean)) {
    const alias = clone(confirmed); alias.prompt = prompt;
    assert.equal(P.benchmark.match(prompt).id, 'Q3');
    assert.equal(P.benchmark.forSpec(alias).id, 'Q3');
  }
  const mutations = [
    spec => { spec.R.periods = 2; },
    spec => { spec.R.step_minutes = 30; },
    spec => { spec.R.solver = 'other'; },
    spec => { spec.s.objectives[0].weight += 1; },
    spec => { spec.conditions[0].text += '改变题意'; },
    spec => { spec.data_sha256 = 'wrong'; },
    spec => { spec.benchmark.id = 'Q4'; },
    spec => { spec.prompt += '将比例修改为60%。'; }
  ];
  for (const mutate of mutations) {
    const changed = clone(confirmed); mutate(changed);
    assert.equal(P.benchmark.forSpec(changed), null);
    assert.equal(P.benchmark.canHandle({spec: changed}), false);
    await assert.rejects(P.benchmark.compile(changed));
    await assert.rejects(P.api('/api/compile', {spec: changed}));
  }
  assert.equal(P.benchmark.canHandle({prompt: '按装机60%限发', baseSpec: confirmed}), false);
});

test('editing a benchmark input cannot leave an old reference answer attached to a failed new candidate', async () => {
  const env = harness({benchmark: true}), {P, s, control, records} = env;
  await generateReady(env, P.benchmark.task('Q3').prompt); confirmAll(env); await P.dynamic.apply();
  const before = persistedState(s), base = clone(s.draft);
  control.streamFactory = () => streamResponse([{type: 'error', data: {message: '模型参数已变化，需重新建模与求解。'}}]);
  await P.dynamic.generate({prompt: '将机组群总出力上限改为总装机的60%，其余配置保持不变。'});
  assert.equal(P.dynamic.state().status, 'error');
  assert.equal(P.dynamic.state().compiled, null);
  assert.equal(P.dynamic.state().candidate, null);
  const request = records.fetch.find(item => item.url === '/api/model/stream');
  assert.deepEqual(request.body.base_spec, base, 'the edit carries the applied model instead of a different scenario');
  assert.equal(persistedState(s), before);
  assert.doesNotMatch(panelFor(P, 'reference'), /data-benchmark-reference=/);
  assert.equal(s.versions.length, 1);
});

test('remote cooldown does not prevent independent catalog generation or application and never triggers remote retries', async () => {
  const env = harness({benchmark: true, manualTimers: true}), {P, records, clock} = env;
  await P.service.errorFromResponse(Response.json({error: 'remote limit'}, {status: 429, headers: {'Retry-After': '120'}}));
  assert.equal(P.service.snapshot().remainingSeconds, 120);
  assert.throws(() => P.service.assertAvailable());
  selectScenario(P, 'Q1');
  assert.ok(controlsFor(P.dynamic.view(), 'dm-generate').every(tag => !tag.includes('disabled')));
  await generateReady(env, P.benchmark.task('Q1').prompt);
  confirmAll(env);
  assert.ok(controlsFor(P.dynamic.view(), 'dm-apply').every(tag => !tag.includes('disabled')));
  await P.dynamic.apply();
  assert.equal(P.dynamic.state().status, 'applied');
  assert.equal(P.service.snapshot().remainingSeconds, 120, 'independent local work does not erase the real upstream limit');
  clock.advance(120000);
  assert.equal(records.fetch.length, 0);
});

test('cancelling a catalog build cannot leak its late events or unlock a newer build', async () => {
  const env = harness({benchmark: true}), {P, s, records} = env;
  seedApplied(env); const before = persistedState(s);
  const old = P.dynamic.generate({prompt: P.benchmark.task('Q1').prompt});
  assert.equal(s.busy, true);
  const run = P.dynamic.state().runId;
  P.dynamic.stop();
  assert.equal(P.dynamic.state().status, 'paused');
  assert.ok(P.dynamic.state().runId > run);
  const fresh = P.dynamic.generate({prompt: P.benchmark.task('Q4').prompt});
  await Promise.all([old, fresh]);
  assert.equal(P.dynamic.state().status, 'ready');
  assert.equal(P.dynamic.state().candidate.benchmark.id, 'Q4');
  assert.equal(s.busy, false);
  assert.equal(persistedState(s), before);
  assert.equal(records.fetch.length, 0);
  const reference = panelFor(P, 'reference');
  assert.doesNotMatch(reference, /data-benchmark-reference="Q4"/);
  assert.doesNotMatch(reference, /data-benchmark-reference="Q1"/);
});

test('selecting another question clears the old candidate and answer while preserving the applied model', async () => {
  const env = harness({benchmark: true}), {P, s} = env;
  await generateReady(env, P.benchmark.task('Q1').prompt); confirmAll(env); await P.dynamic.apply();
  const before = persistedState(s);
  assert.doesNotMatch(panelFor(P, 'reference'), /data-benchmark-reference="Q1"/);
  selectScenario(P, 'Q4');
  assert.equal(P.dynamic.state().status, 'idle');
  assert.equal(P.dynamic.state().candidate, null);
  assert.equal(P.dynamic.state().compiled, null);
  assert.equal(P.dynamic.state().input, P.benchmark.task('Q4').prompt);
  assert.deepEqual(Object.keys(P.dynamic.state().confirmations), []);
  assert.equal(persistedState(s), before);
  assert.doesNotMatch(panelFor(P, 'reference'), /data-benchmark-reference=/);
});

test('reference panels are rejected once the task or applied model revision is stale', async () => {
  const env = harness({benchmark: true}), {P, s} = env;
  await generateReady(env, P.benchmark.task('Q3').prompt);
  s.revision++;
  const reference = panelFor(P, 'reference');
  assert.doesNotMatch(reference, /dm-tab-reference/);
  assert.doesNotMatch(reference, /data-benchmark-reference=/);
  confirmAll(env); await P.dynamic.apply();
  assert.equal(s.versions.length, 0);
});

test('target definitions stay separate from operating constraints and their modeling details remain visible', async () => {
  const env = harness({benchmark: true}), {P} = env, task = P.benchmark.task('Q1');
  await generateReady(env, task.prompt);
  const definitions = task.compiled.formulas.filter(item => ['LOSS-PROXY', 'CURTAILMENT'].includes(item.id));
  const constraints = task.compiled.formulas.filter(item => !['LOSS-PROXY', 'CURTAILMENT'].includes(item.id));
  assert.equal(definitions.length, 2);
  const transcript = P.dynamic.state().messages.map(message => message.text).join('\n');
  assert.match(transcript, new RegExp(task.compiled.formulas.length + ' 类模型方程'));
  P.actions['dm-node-inspect']({dataset: {target: 'dm-constraints'}});
  const constraintPanel = P.dynamic.view().match(/<section class="dm-node-inspector"[\s\S]*?<\/section>/)?.[0];
  assert.ok(constraintPanel);
  assert.match(constraintPanel, new RegExp(constraints.length + ' 类运行约束'));
  for (const item of definitions) assert.ok(!constraintPanel.includes(P.h(item.name)));
  for (const item of constraints) {
    assert.ok(constraintPanel.includes(P.h(item.name)));
    if (item.detail) assert.ok(constraintPanel.includes(P.h(P.benchmark.displayNote(item.detail))), item.id + ' detail is visible in the inspector');
  }
  assert.match(constraintPanel, /矩阵行数以模型规模为准/);
  P.actions['dm-node-inspect']({dataset: {target: 'dm-objective'}});
  const objectivePanel = P.dynamic.view().match(/<section class="dm-node-inspector"[\s\S]*?<\/section>/)?.[0];
  for (const item of definitions) {
    assert.ok(objectivePanel.includes(P.h(item.name)));
    assert.ok(objectivePanel.includes(P.h(P.benchmark.displayNote(item.detail))));
  }
  const equations = panelFor(P, 'equations');
  assert.match(equations, /目标与辅助定义/);
  assert.match(equations, /目标定义/);
  assert.match(equations, /辅助定义/);
  assert.match(equations, /<span>模型方程<\/span>/);
  const operatingSection = equations.slice(equations.indexOf('id="dm-constraints"'));
  for (const item of definitions) assert.ok(!operatingSection.includes(P.h(item.name)));
  for (const item of task.compiled.formulas) if (item.detail) assert.ok(equations.includes(P.h(P.benchmark.displayNote(item.detail))), item.id + ' units and boundary notes are visible');
  assert.doesNotMatch(equations, /ad-math-unavailable/);
});


test('model confirmation is a clear next step and cannot bypass application or revive a stale model', async () => {
  const env = harness({benchmark: true}), {P, s, records} = env, task = P.benchmark.task('Q1');
  await generateReady(env, task.prompt);
  let html = panelFor(P, 'model');
  assert.match(html, /核对需求/);
  assert.match(html, /确认需求并应用/);
  assert.equal(controlsFor(html, 'dm-review').length, 0);
  assert.match(controlsFor(html, 'dm-apply')[0], /disabled/);
  P.actions['dm-review']();
  assert.equal(s.page, 'model');
  P.actions['dm-confirm-all']();
  html = P.dynamic.view();
  assert.doesNotMatch(controlsFor(html, 'dm-apply')[0], /disabled/);
  assert.equal(s.confirmed, false);
  await P.dynamic.apply();
  html = P.dynamic.view();
  assert.match(html, /继续确认模型/);
  assert.equal(s.confirmed, false);
  assert.equal(s.report, null);
  assert.equal(s.result, null);
  P.actions['dm-review']();
  assert.equal(s.page, 'math');
  assert.equal(s.confirmed, false, 'navigation does not approve any equations');
  assert.equal(s.report, null, 'navigation does not create validation');
  s.page = 'model'; s.revision++;
  P.actions['dm-review']();
  assert.equal(s.page, 'model', 'a stale applied draft cannot continue');
  assert.equal(records.fetch.length, 0);
});

test('compact model panels retain full conditions and calculation notes behind explicit details', async () => {
  const env = harness({benchmark: true}), {P} = env, task = P.benchmark.task('Q1');
  await generateReady(env, task.prompt);
  const html = panelFor(P, 'equations');
  assert.doesNotMatch(html, /demo|依据|单断面演示/i);
  for (const item of task.spec.conditions) assert.ok(html.includes(P.h(P.benchmark.displayNote(item.text))), 'full confirmation text retained');
  const noteTags = [...html.matchAll(/<details class="dm-supporting-detail"[^>]*>/g)].map(match => match[0]);
  assert.ok(noteTags.some(tag => tag.includes('data-detail="note-')));
  assert.ok(noteTags.some(tag => tag.includes('data-detail="condition-')));
  assert.ok(noteTags.every(tag => !/\sopen(?:[\s>])/.test(tag)), 'long details default to collapsed');
  P.dynamic.view();
  assert.doesNotMatch(P.dynamic.view(), /class="dm-message [^"]*is-new/, 'existing messages do not restart their entrance animation');
});
