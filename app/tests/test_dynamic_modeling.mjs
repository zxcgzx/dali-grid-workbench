/** Generic local-model regressions, independent of production scenario ordering. */
import assert from 'node:assert/strict';
import test from 'node:test';
import {harness, fixtures, clone, engine, sourceNames, persistedState, seedApplied, confirmAll, generateReady, deferred, delayedResponse, eventsFor, streamResponse, encoder} from './dynamic-harness.mjs';

test('shipped script order includes the four-step overlay while internal compiler views remain testable', () => {
  assert.deepEqual(sourceNames, ['state.js', 'service-client.js', 'request-transfer.js', 'math-renderer.js', 'benchmark.js', 'operating-workflow.js', 'result-runtime.js', 'graphics.js', 'views.js', 'ad-bootstrap.js', 'actions.js', 'dynamic-modeling.js', 'dispatch-constraints.js', 'dispatch-presentation.js', 'dispatch-stream.js', 'dispatch-horizon.js', 'dispatch-flow.js', 'dispatch-symbols.js', 'data/file16-agent-tasks.js', 'data/file16-history.js', 'file16-model-check.js', 'file16-solve-check.js', 'file16-platform-test.js', 'file16-agent-ui.js', 'dispatch-workspace.js', 'dispatch-results.js', 'system-data.js', 'dispatch-settings.js', 'indicator-agent.js', 'dispatch-diagnostics.js', 'dispatch-dom.js', 'ad-shell.js', 'review-comments.js']);
  const env = harness(), {P, s} = env;
  assert.equal(env.records.initCalls, 1);
  assert.equal(s.tabs.model, 'studio');
  assert.match(P.views.model(), /aria-label="模型工作区"/);
  assert.equal(typeof P.actions['compile-model'], 'function');
  assert.equal(typeof P.actions['dm-apply'], 'function');
  seedApplied(env);
  for (const [tab, expected] of [['model', 'id="base-model"'], ['versions', '模型版本'], ['decomposition', '聚合与分解'], ['cmdp', 'CMDP']]) {
    s.tabs.model = tab;
    assert.ok(P.views.model().includes(expected), tab + ' legacy view remains available');
  }
});

test('real local generation reveals model sections while leaving the applied state untouched', async () => {
  const env = harness(), {P, s} = env;
  seedApplied(env);
  const before = persistedState(s);
  await generateReady(env, fixtures.cases.structural.prompt);
  const d = P.dynamic.state();
  assert.equal(persistedState(s), before);
  assert.equal(d.compiled.spec_hash, fixtures.cases.structural.compiled.spec_hash);
  assert.equal(d.candidate.level, 'L-Pro');
  assert.ok(d.compiled.code.includes('build_model'));
  assert.ok([2, 3, 4, 5].every(value => env.records.render.some(item => item.visible === value)));
  assert.equal(s.busy, false);
  assert.ok(P.dynamic.currentCandidate());
  P.dynamic.discard();
  assert.equal(P.dynamic.state().candidate, null);
  assert.equal(P.dynamic.state().status, 'idle');
  assert.equal(persistedState(s), before);
});

test('apply requires reviewed conditions, recompiles their hash, inherits the parent, and is idempotent', async () => {
  const env = harness(), {P, s} = env;
  const old = seedApplied(env), oldVersion = clone(s.versions[0]);
  await generateReady(env, fixtures.cases.structural.prompt);
  const candidateHash = P.dynamic.state().compiled.spec_hash;
  await P.dynamic.apply();
  assert.equal(s.versions.length, 1);
  assert.match(env.records.toasts.at(-1), /勾选/);
  confirmAll(env);
  const first = P.dynamic.apply(), second = P.dynamic.apply();
  await Promise.all([first, second]);
  await P.dynamic.apply();
  assert.equal(env.records.compile.length, 1, 'one final compile despite duplicate clicks');
  assert.equal(s.versions.length, 2);
  assert.equal(s.active, 'V2');
  assert.equal(s.versions[1].parent, 'V1');
  assert.equal(JSON.stringify(s.versions[0]), JSON.stringify(oldVersion));
  assert.equal(JSON.stringify(s.draft), JSON.stringify(s.compiled.spec));
  assert.equal(s.compiled.spec_hash, engine({operation: 'compile', spec: s.draft}).spec_hash);
  assert.notEqual(s.compiled.spec_hash, candidateHash, 'confirmation changes are included in the final hash');
  assert.notEqual(s.compiled.spec_hash, old.spec_hash);
  assert.ok(P.confirmedConditions());
  assert.equal(s.confirmed, false);
  for (const key of ['report', 'build', 'risk', 'rewardReceipt', 'result']) assert.equal(s[key], null, key + ' invalidated');
  assert.equal(Object.keys(s.reviews).length, 0);
  assert.equal(s.externalReports.length, 0);
  assert.equal(P.dynamic.state().status, 'applied');
  assert.equal(P.dynamic.state().intent, 'edit');
});

test('applied models remain subject to existing formula review and solve gates', async () => {
  const env = harness(), {P, s} = env;
  await generateReady(env); confirmAll(env); await P.dynamic.apply();
  assert.throws(() => P.actions['confirm-version'](), /确认全部方程/);
  await assert.rejects(P.actions.solve(), /确认当前数学模型/);
  P.actions['approve-all']();
  P.actions['confirm-version']();
  assert.equal(s.confirmed, true);
  await assert.rejects(P.actions.solve(), /分层检查/);
  s.report = {spec_hash: 'old-version', counts: {block: 0}};
  await assert.rejects(P.actions.solve(), /分层检查/);
  s.report = {spec_hash: s.compiled.spec_hash, counts: {block: 1}};
  await assert.rejects(P.actions.solve(), /阻断项/);
});

test('superseded conditions are excluded from review while all effective conditions remain required', async () => {
  const env = harness(), {P, s} = env;
  const spec = clone(fixtures.cases.explicit.compiled.spec);
  spec.conditions[0].superseded_by = 'C-NEW';
  spec.conditions.push({id: 'C-NEW', text: '补充核对已明确的调度条件', objects: [], category: '补充', confirmed: false});
  await P.dynamic.generate({spec, prompt: spec.prompt});
  assert.equal(P.dynamic.state().status, 'ready');
  assert.equal(P.dynamic.effectiveConditions(P.dynamic.state().candidate).length, spec.conditions.length - 1);
  confirmAll(env); await P.dynamic.apply();
  assert.ok(P.confirmedConditions());
  assert.equal(s.draft.conditions[0].confirmed, false);
  assert.ok(s.draft.conditions.filter(item => !item.superseded_by).every(item => item.confirmed));
});

test('stale candidates cannot apply after a task or revision change', async () => {
  for (const change of ['revision', 'task']) {
    const env = harness(), {P, s} = env;
    seedApplied(env); await generateReady(env); confirmAll(env);
    if (change === 'revision') s.revision++;
    else s.task.id = 'OTHER-TASK';
    const before = persistedState(s);
    assert.equal(P.dynamic.currentCandidate(), false);
    await P.dynamic.apply();
    assert.equal(env.records.compile.length, 0);
    assert.equal(persistedState(s), before);
    assert.match(P.dynamic.view(), /草稿待更新/);
  }
});

test('revision changes during final application reject the late compile response', async () => {
  const env = harness(), {P, s} = env;
  seedApplied(env); await generateReady(env); confirmAll(env);
  env.control.compileGate = deferred();
  const pending = P.dynamic.apply();
  while (!env.records.compile.length) await Promise.resolve();
  s.revision++;
  const before = persistedState(s);
  env.control.compileGate.resolve(); await pending;
  assert.equal(persistedState(s), before);
  assert.equal(s.busy, false);
  assert.match(env.records.toasts.at(-1), /任务已更新/);
});

test('an applied preview becomes visibly stale after editing or selecting another model', async () => {
  const env = harness(), {P, s} = env;
  seedApplied(env); await generateReady(env, fixtures.cases.structural.prompt); confirmAll(env); await P.dynamic.apply();
  assert.match(P.dynamic.view(), /已应用 V2/);
  P.chooseVersion('V1');
  const html = P.dynamic.view();
  assert.match(html, /模型已更新/);
  assert.match(html, /其他页面更新/);
  assert.ok(!html.includes('data-action="dm-review"'), 'stale preview does not offer review of the old model');
  assert.equal(s.active, 'V1');
});

test('stop rejects late stream events and does not overwrite a subsequent successful generation', async () => {
  const env = harness(), {P, s} = env;
  seedApplied(env);
  const before = persistedState(s), late = delayedResponse(), opened = deferred();
  env.control.streamFactory = () => { opened.resolve(); return late.response; };
  const oldRun = P.dynamic.generate({prompt: fixtures.cases.explicit.prompt});
  await opened.promise;
  await late.reading;
  const generatingHTML = P.dynamic.view();
  assert.match(generatingHTML, /data-action="dm-stop" (?!disabled)/);
  const oldId = P.dynamic.state().runId;
  P.dynamic.stop();
  assert.ok(P.dynamic.state().runId > oldId);
  assert.equal(P.dynamic.state().status, 'paused');
  assert.equal(s.busy, false);
  assert.equal(persistedState(s), before);
  env.control.streamFactory = null;
  await generateReady(env, fixtures.cases.structural.prompt);
  const hash = P.dynamic.state().compiled.spec_hash;
  late.send(eventsFor(fixtures.cases.explicit.compiled));
  await oldRun;
  assert.equal(P.dynamic.state().compiled.spec_hash, hash);
  assert.equal(P.dynamic.state().status, 'ready');
  assert.equal(persistedState(s), before);
});

test('reset creates a new run identity and late old completions cannot unlock or overwrite it', async () => {
  const env = harness(), {P, s} = env;
  const oldResponse = delayedResponse(), newResponse = delayedResponse(), oldOpened = deferred(), newOpened = deferred();
  env.control.streamFactory = () => { oldOpened.resolve(); return oldResponse.response; };
  const oldRun = P.dynamic.generate({prompt: fixtures.cases.explicit.prompt});
  await oldOpened.promise;
  const previousState = P.dynamic.state();
  P.dynamic.reset();
  assert.notEqual(P.dynamic.state(), previousState);
  assert.equal(s.busy, false);
  env.control.streamFactory = () => { newOpened.resolve(); return newResponse.response; };
  const newRun = P.dynamic.generate({prompt: fixtures.cases.structural.prompt});
  await newOpened.promise;
  oldResponse.send(eventsFor(fixtures.cases.explicit.compiled)); await oldRun;
  assert.equal(s.busy, true, 'old finally must not unlock the new generation');
  assert.equal(P.dynamic.state().status, 'generating');
  newResponse.send(eventsFor(fixtures.cases.structural.compiled)); await newRun;
  assert.equal(P.dynamic.state().status, 'ready');
  assert.equal(P.dynamic.state().compiled.spec_hash, fixtures.cases.structural.compiled.spec_hash);
});

test('a revision change during generation produces an error without changing applied state', async () => {
  const env = harness(), {P, s} = env;
  seedApplied(env);
  const late = delayedResponse(), opened = deferred();
  env.control.streamFactory = () => { opened.resolve(); return late.response; };
  const pending = P.dynamic.generate({prompt: fixtures.cases.explicit.prompt});
  await opened.promise;
  s.revision++;
  const before = persistedState(s);
  late.send(eventsFor(fixtures.cases.explicit.compiled)); await pending;
  assert.equal(P.dynamic.state().status, 'error');
  assert.match(P.dynamic.state().error, /任务或模型已更新/);
  assert.equal(persistedState(s), before);
});

test('new-task and workspace restore clear ephemeral candidates while preserving the saved schema', async () => {
  const env = harness(), {P, s} = env;
  seedApplied(env); const work = clone(P.saveWork());
  await generateReady(env);
  P.restoreWork(work);
  assert.equal(P.dynamic.state().candidate, null);
  assert.equal(P.dynamic.state().status, 'idle');
  assert.equal(s.compiled, null);
  assert.equal(s.versions.length, 1);
  assert.equal(s.tabs.model, 'studio');
  await generateReady(env);
  const task = s.task.id;
  P.actions['new-task']();
  assert.notEqual(s.task.id, task);
  assert.equal(s.page, 'model');
  assert.equal(s.tabs.model, 'studio');
  assert.equal(P.dynamic.state().candidate, null);
  assert.equal(s.versions.length, 0);
});

test('missing provider configuration never sends an API request or falls back silently', async () => {
  const env = harness(), {P, s} = env;
  seedApplied(env); const before = persistedState(s);
  P.dynamic.state().mode = 'api';
  await P.dynamic.generate({prompt: fixtures.cases.explicit.prompt});
  assert.equal(env.records.fetch.length, 0);
  assert.equal(P.dynamic.state().status, 'error');
  assert.match(P.dynamic.state().error, /尚未配置/);
  assert.equal(persistedState(s), before);
});

test('malformed analysis and remote API structures fail safely without applying data', async () => {
  const env = harness(), {P, s} = env;
  seedApplied(env); const before = persistedState(s);
  env.control.streamFactory = () => streamResponse([{type: 'analysis', data: {case_id: 'WRONG'}}, {type: 'complete', data: {}}]);
  await P.dynamic.generate({prompt: fixtures.cases.explicit.prompt});
  assert.equal(P.dynamic.state().status, 'error');
  assert.match(P.dynamic.state().error, /结构不完整/);
  assert.equal(persistedState(s), before);
  P.dynamic.state().mode = 'api';
  P.config.primary = {...P.config.primary, baseUrl: 'https://example.invalid/v1', model: 'isolated-test'};
  env.control.proxyResponse = {choices: [{message: {content: JSON.stringify({schema_version: '2.0', case_id: 'WRONG'})}}]};
  await P.dynamic.generate({prompt: fixtures.cases.explicit.prompt});
  assert.equal(P.dynamic.state().status, 'error');
  assert.match(P.dynamic.state().error, /缺少建模类型/);
  assert.equal(persistedState(s), before);
});

test('unsupported modeling types are rejected at analysis, compilation and final application', async () => {
  for (const stage of ['analysis', 'compiled', 'apply']) {
    const env = harness(), {P, s} = env;
    seedApplied(env); const before = persistedState(s);
    if (stage === 'apply') {
      await generateReady(env); confirmAll(env);
      const api = P.api;
      P.api = async (path, ...args) => {
        if (path !== '/api/compile') return api(path, ...args);
        const compiled = clone(fixtures.cases.explicit.compiled);
        compiled.spec.level = 'L2';
        return compiled;
      };
      await P.dynamic.apply();
      assert.match(env.records.toasts.at(-1), /L-Bas \/ L-Pro/);
    } else {
      const events = eventsFor(fixtures.cases.explicit.compiled);
      const event = events.find(item => item.type === stage);
      const spec = stage === 'analysis' ? event.data : event.data.spec;
      spec.level = stage === 'analysis' ? 'L3' : 'constructor';
      env.control.streamFactory = () => streamResponse(events);
      await P.dynamic.generate({prompt: fixtures.cases.explicit.prompt});
      assert.equal(P.dynamic.state().status, 'error');
      assert.equal(P.dynamic.state().compiled, null);
    }
    assert.match(P.dynamic.state().error, /仅支持 L-Bas \/ L-Pro/);
    assert.doesNotMatch(P.dynamic.state().error, /L[1-4]|constructor/);
    assert.equal(persistedState(s), before, stage + ' must not replace the applied model');
  }
});

test('uncertain L-Bas and L-Pro inputs retain unresolved values instead of invented defaults', async () => {
  for (const name of ['uncertain', 'uncertainStructural']) {
    const env = harness(), {P} = env;
    await generateReady(env, fixtures.cases[name].prompt);
    const spec = P.dynamic.state().candidate;
    assert.ok(spec.delta_pi.some(item => item.operation === 'direction' && item.value === null));
    assert.ok(spec.missing_information.length > 0);
    assert.match(P.dynamic.view(), /需要补充的信息/);
  }
});

test('natural-language edits carry the actual base model and create a child version', async () => {
  const env = harness(), {P, s} = env;
  seedApplied(env, fixtures.cases.structural.compiled);
  P.dynamic.state().intent = 'edit';
  await generateReady(env, '将母线B3的有功负荷提高15%；每个时段最多开断2条支路。');
  const request = env.records.fetch.find(item => item.url === '/api/model/stream');
  assert.equal(request.body.base_spec.R.periods, fixtures.cases.structural.compiled.spec.R.periods);
  assert.ok(request.body.base_spec.s.types.includes('OTS'));
  assert.ok(P.dynamic.state().candidate.s.constraints.some(item => item.kind === 'max_open' && item.value === 2));
  assert.ok(P.dynamic.state().candidate.s.constraints.some(item => item.kind === 'switch_budget' && item.value === 4));
  confirmAll(env); await P.dynamic.apply();
  assert.equal(s.versions[1].parent, 'V1');
  assert.match(s.versions[1].reason, /自然语言修改/);
});

test('model, message, formula, attribute and code content is HTML-escaped', async () => {
  const env = harness(), {P} = env;
  await generateReady(env);
  const d = P.dynamic.state(), attack = '"><img src=x onerror="alert(1)"><script>bad()</script>';
  d.messages.push({role: 'assistant', text: attack});
  d.candidate.conditions[0].text = attack;
  d.compiled.formulas[0].name = attack;
  d.compiled.formulas[0].expression = attack;
  let html = P.dynamic.view();
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!html.includes('<script>bad'));
  assert.ok(html.includes('&lt;img src=x'));
  assert.ok(html.includes('&quot;'));
  d.tab = 'code'; d.compiled.code = '</code><img src=x onerror="alert(1)">';
  html = P.dynamic.view();
  assert.ok(!html.includes('<img src=x'));
  assert.ok(html.includes('&lt;/code&gt;'));
});

test('NDJSON decoding survives byte-split Chinese/emoji and an unterminated final line', async () => {
  const {P} = harness(), received = [], signal = new AbortController().signal;
  const values = [{type: 'analysis', data: {text: '调度需求：电网⚡正常，变量θᵢ'}}, {type: 'complete', data: {spec_hash: 'verified'}}];
  const bytes = encoder.encode(values.map(value => JSON.stringify(value)).join('\n'));
  const response = new Response(new ReadableStream({start(controller) { for (const byte of bytes) controller.enqueue(new Uint8Array([byte])); controller.close(); }}));
  await P.dynamic.readStream(response, event => received.push(event), signal);
  assert.deepEqual(clone(received), values);
  assert.equal(response.body.locked, false);
});

test('NDJSON rejects disconnects, malformed JSON, error events, wrong HTTP status and oversized responses', async () => {
  const {P} = harness(), signal = new AbortController().signal;
  await assert.rejects(P.dynamic.readStream(streamResponse([{type: 'started'}]), () => {}, signal), /提前结束/);
  await assert.rejects(P.dynamic.readStream(new Response('not-json\n'), () => {}, signal), /事件格式/);
  await assert.rejects(P.dynamic.readStream(streamResponse([{type: 'error', data: {message: '真实编译失败'}}]), () => {}, signal), /真实编译失败/);
  await assert.rejects(P.dynamic.readStream(Response.json({error: '会话失效'}, {status: 403}), () => {}, signal), /会话失效/);
  await assert.rejects(P.dynamic.readStream(new Response(new Uint8Array(8000001)), () => {}, signal), /响应过大/);
});

test('streamed legacy model-type errors use current types while preserving branch IDs', async () => {
  const env = harness(), {P, s} = env;
  seedApplied(env); const before = persistedState(s);
  env.control.streamFactory = () => streamResponse([{type: 'error', data: {message: '请选择L1—L4建模层级'}}]);
  await P.dynamic.generate({prompt: fixtures.cases.explicit.prompt});
  assert.equal(P.dynamic.state().status, 'error');
  assert.match(P.dynamic.state().error, /仅支持 L-Bas \/ L-Pro/);
  assert.doesNotMatch(P.dynamic.view(), /请选择L1|L1—L4/);
  assert.equal(P.dynamic.state().compiled, null);
  assert.equal(persistedState(s), before);
  const signal = new AbortController().signal;
  await assert.rejects(P.dynamic.readStream(streamResponse([{type: 'error', data: {message: '线路 L1—L4 负载率越限'}}]), () => {}, signal), /线路 L1—L4 负载率越限/);
});

test('an early disconnect or mismatched completion hash does not leave an applicable candidate', async () => {
  for (const mode of ['disconnect', 'hash']) {
    const env = harness(), {P, s} = env;
    seedApplied(env); const before = persistedState(s);
    const events = eventsFor(fixtures.cases.explicit.compiled);
    if (mode === 'disconnect') events.pop();
    else events.at(-1).data.spec_hash = 'another-version';
    env.control.streamFactory = () => streamResponse(events);
    await P.dynamic.generate({prompt: fixtures.cases.explicit.prompt});
    assert.equal(P.dynamic.state().status, 'error');
    assert.equal(P.dynamic.state().compiled, null);
    assert.equal(persistedState(s), before);
    await P.dynamic.apply();
    assert.equal(s.versions.length, 1);
  }
});

function candidateBusinessState(P) {
  const d = P.dynamic.state();
  const keys = ['candidate', 'compiled', 'status', 'stage', 'visible', 'confirmations', 'baseTask', 'baseRevision', 'baseSpec', 'appliedVersion', 'appliedRevision', 'lastPrompt', 'lastSpec', 'source', 'runId', 'error', 'elapsed', 'isApplying', 'messages'];
  return JSON.stringify(Object.fromEntries(keys.map(key => [key, d[key]])));
}

test('model replay progresses and completes without backend calls or any model/review mutation', async () => {
  const env = harness({manualTimers: true}), {P, s, clock, control, records} = env;
  seedApplied(env);
  await generateReady(env, fixtures.cases.structural.prompt);
  confirmAll(env);
  const appliedBefore = persistedState(s), candidateBefore = candidateBusinessState(P);
  const d = P.dynamic.state(), candidate = d.candidate, compiled = d.compiled;
  const requests = records.fetch.length, compiles = records.compile.length;
  control.reducedMotion = false;
  P.actions['dm-replay']();
  assert.notEqual(d.replayStep, null, 'replay must begin visibly');
  const seen = new Set([d.replayStep]);
  let ticks = 0;
  while (clock.pending) {
    assert.ok(++ticks <= 10, 'replay must finish rather than leave a repeating timer');
    clock.next(); seen.add(d.replayStep);
    assert.equal(persistedState(s), appliedBefore);
    assert.equal(candidateBusinessState(P), candidateBefore);
  }
  assert.ok(seen.size > 2, 'the replay should actually advance through model construction');
  assert.equal(d.replayStep, null);
  assert.equal(d.candidate, candidate);
  assert.equal(d.compiled, compiled);
  assert.equal(records.fetch.length, requests);
  assert.equal(records.compile.length, compiles);
  assert.equal(s.busy, false);
});

test('new generation and reset cancel replay so old visual timers cannot affect a later candidate', async () => {
  const env = harness({manualTimers: true}), {P, s, clock, control} = env;
  seedApplied(env);
  await generateReady(env, fixtures.cases.structural.prompt);
  control.reducedMotion = false;
  P.actions['dm-replay']();
  assert.ok(clock.pending > 0);
  const late = delayedResponse(), opened = deferred();
  control.streamFactory = () => { opened.resolve(); return late.response; };
  const nextRun = P.dynamic.generate({prompt: fixtures.cases.explicit.prompt});
  assert.equal(P.dynamic.state().replayStep, null, 'generation must cancel replay immediately');
  await opened.promise; await late.reading;
  clock.advance(5000);
  assert.equal(P.dynamic.state().replayStep, null);
  assert.equal(P.dynamic.state().status, 'generating');
  assert.equal(P.dynamic.state().candidate, null);
  control.reducedMotion = true;
  late.send(eventsFor(fixtures.cases.explicit.compiled)); await nextRun;
  assert.equal(P.dynamic.state().compiled.spec_hash, fixtures.cases.explicit.compiled.spec_hash);
  assert.equal(P.dynamic.state().status, 'ready');
  assert.equal(clock.pending, 0);
  control.reducedMotion = false;
  P.actions['dm-replay']();
  assert.ok(clock.pending > 0);
  const appliedBefore = persistedState(s);
  P.dynamic.reset();
  const fresh = P.dynamic.state();
  assert.equal(fresh.replayStep, null);
  assert.equal(clock.pending, 0);
  clock.advance(10000);
  assert.equal(P.dynamic.state(), fresh);
  assert.equal(fresh.status, 'idle');
  assert.equal(fresh.compiled, null);
  assert.equal(persistedState(s), appliedBefore);
});

test('turning motion off stops replay immediately and reduced-motion replay leaves no timers', async () => {
  const env = harness({manualTimers: true}), {P, s, clock, control, records} = env;
  seedApplied(env); await generateReady(env);
  control.reducedMotion = false;
  const appliedBefore = persistedState(s), candidateBefore = candidateBusinessState(P), requests = records.fetch.length;
  P.actions['dm-replay']();
  assert.ok(clock.pending > 0);
  clock.next();
  P.actions['dm-motion']();
  assert.equal(P.dynamic.state().motion, false);
  assert.equal(P.dynamic.state().replayStep, null);
  assert.equal(clock.pending, 0);
  clock.advance(10000);
  P.actions['dm-replay']();
  assert.equal(clock.pending, 0, 'motion-disabled replay must remain static');
  assert.equal(P.dynamic.state().replayStep, null);
  P.dynamic.state().motion = true;
  control.reducedMotion = true;
  P.actions['dm-replay']();
  assert.equal(clock.pending, 0, 'system reduced-motion preference must also prevent timers');
  assert.equal(P.dynamic.state().replayStep, null);
  assert.equal(persistedState(s), appliedBefore);
  assert.equal(candidateBusinessState(P), candidateBefore);
  assert.equal(records.fetch.length, requests);
});

test('node details use the current model and rendered math without changing model or review state', async () => {
  const env = harness(), {P, s, records} = env;
  seedApplied(env); await generateReady(env, fixtures.cases.structural.prompt); confirmAll(env);
  const d = P.dynamic.state(), appliedBefore = persistedState(s), candidateBefore = candidateBusinessState(P), requests = records.fetch.length;
  const expected = [
    ['dm-conditions', d.candidate.conditions[0].text, false],
    ['dm-parameters', d.compiled.changes[0].object, false],
    ['dm-variables', d.compiled.variables[0].name, true],
    ['dm-objective', P.objectives[d.candidate.s.objectives.find(item => item.weight > 0).kind], true],
    ['dm-constraints', d.compiled.formulas[0].name, true]
  ];
  for (const [target, value, needsMath] of expected) {
    P.actions['dm-node-inspect']({dataset: {target}});
    assert.equal(d.selectedNode, target);
    assert.equal(d.tab, 'model', 'inspection keeps the canvas view');
    const html = P.dynamic.view(), inspector = html.match(/<section class="dm-node-inspector"[\s\S]*?<\/section>/)?.[0];
    assert.ok(inspector, target + ' opens a real details region');
    assert.ok(inspector.includes(P.h(value)), target + ' shows the real model value');
    if (needsMath) assert.match(inspector, /<math\b/);
    assert.equal(persistedState(s), appliedBefore);
    assert.equal(candidateBusinessState(P), candidateBefore);
  }
  assert.equal(records.fetch.length, requests, 'inspection must be local');
  d.compiled.changes[0].source = '<img src=x onerror="bad()">';
  P.actions['dm-node-inspect']({dataset: {target: 'dm-parameters'}});
  assert.doesNotMatch(P.dynamic.view(), /<img src=x/);
  assert.match(P.dynamic.view(), /&lt;img src=x/);
});

test('node inspection closes with Escape, clears on new generation and rejects stale or invalid targets', async () => {
  const env = harness(), {P, s, listeners} = env;
  seedApplied(env); await generateReady(env);
  P.actions['dm-node-inspect']({dataset: {target: 'dm-objective'}});
  let prevented = false;
  for (const handler of listeners.get('keydown')) handler({key: 'Escape', target: {id: ''}, preventDefault() { prevented = true; }});
  assert.ok(prevented);
  assert.equal(P.dynamic.state().selectedNode, null);
  P.actions['dm-node-inspect']({dataset: {target: 'dm-constraints'}});
  await generateReady(env, fixtures.cases.structural.prompt);
  assert.equal(P.dynamic.state().selectedNode, null);
  P.actions['dm-node-inspect']({dataset: {target: 'dm-objective'}});
  P.actions['dm-close-inspector']();
  P.actions['dm-node-inspect']({dataset: {target: '__proto__'}});
  assert.equal(P.dynamic.state().selectedNode, null);
  s.revision++;
  const before = persistedState(s);
  P.actions['dm-node-inspect']({dataset: {target: 'dm-objective'}});
  assert.equal(P.dynamic.state().selectedNode, null, 'an old candidate cannot be inspected as current');
  assert.equal(persistedState(s), before);
  P.dynamic.reset();
  assert.equal(P.dynamic.state().selectedNode, null);
});

test('rate-limited generation retains the request and applied model while blocking early manual retries', async () => {
  const env = harness({manualTimers: true}), {P, s, control, records, clock} = env;
  seedApplied(env); const before = persistedState(s), prompt = fixtures.cases.structural.prompt;
  control.sessionFactory = () => Response.json({error: '请求受限'}, {status: 429, headers: {'Retry-After': '5'}});
  await P.dynamic.generate({prompt});
  const d = P.dynamic.state();
  assert.equal(d.status, 'error');
  assert.equal(d.errorInfo.status, 429);
  assert.equal(d.input, prompt);
  assert.equal(d.lastPrompt, prompt);
  assert.equal(persistedState(s), before);
  assert.match(P.dynamic.view(), /HTTP 429/);
  assert.match(P.dynamic.view(), /data-action="dm-generate"[^>]*disabled/);
  const requests = records.fetch.length, messages = d.messages.length;
  await P.dynamic.generate({prompt});
  assert.equal(records.fetch.length, requests);
  assert.equal(d.messages.length, messages, 'an early click must not create a duplicate run');
  clock.advance(5000);
  assert.equal(records.fetch.length, requests, 'cooldown expiry must never auto-generate');
  control.sessionFactory = null;
  await generateReady(env, prompt);
  assert.equal(P.dynamic.state().candidate.level, 'L-Pro');
  assert.equal(persistedState(s), before);
});

test('stopping while waiting for a session cancels cleanly without introducing a service cooldown', async () => {
  const env = harness(), {P, s, control} = env;
  seedApplied(env); const before = persistedState(s), opened = deferred();
  control.sessionFactory = options => {
    opened.resolve();
    return new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new DOMException('User stopped', 'AbortError')), {once: true});
    });
  };
  const pending = P.dynamic.generate({prompt: fixtures.cases.structural.prompt});
  await opened.promise;
  P.dynamic.stop();
  await pending;
  assert.equal(P.dynamic.state().status, 'paused');
  assert.equal(P.service.snapshot().remainingSeconds, 0);
  assert.equal(persistedState(s), before);
  assert.equal(s.busy, false);
});

const transferFile = payload => {
  const text = JSON.stringify(payload);
  return {name: 'AD-建模需求.json', size: Buffer.byteLength(text), text: async () => text};
};

test('importing an edit request preloads its actual base without applying or retaining an old applicable candidate', async () => {
  const env = harness(), {P, s, records} = env;
  seedApplied(env); await generateReady(env); confirmAll(env);
  const before = persistedState(s), prompt = '将母线B3的有功负荷提高15%；每个时段最多开断2条支路。';
  const base = clone(fixtures.cases.structural.compiled.spec);
  const payload = P.requestTransfer.exportRequest({prompt, intent: 'edit', baseSpec: base});
  const requests = records.fetch.length;
  await P.dynamic.importRequest(transferFile(payload));
  const d = P.dynamic.state();
  assert.equal(d.input, prompt);
  assert.equal(d.lastPrompt, prompt);
  assert.equal(d.lastSpec, null);
  assert.equal(d.intent, 'edit');
  assert.deepEqual(clone(d.transferBaseSpec), base);
  assert.equal(d.status, 'idle');
  assert.equal(d.candidate, null);
  assert.equal(d.compiled, null);
  assert.equal(records.fetch.length, requests, 'import alone must not run anything');
  await P.dynamic.apply();
  assert.equal(persistedState(s), before, 'import cannot apply the old candidate');
  await P.actions['dm-regenerate']();
  assert.equal(P.dynamic.state().status, 'ready');
  const sent = records.fetch.filter(item => item.url === '/api/model/stream').at(-1).body;
  assert.equal(sent.prompt, prompt, 'explicit retry must use the imported prompt');
  assert.deepEqual(sent.base_spec, base);
  assert.equal(persistedState(s), before);
});

test('invalid and late request imports cannot replace current input or task state', async () => {
  const env = harness(), {P, s, records} = env;
  seedApplied(env);
  const d = P.dynamic.state(); d.input = '当前手工输入需求';
  const before = persistedState(s), payload = P.requestTransfer.exportRequest({prompt: fixtures.cases.structural.prompt, intent: 'new'});
  const wrong = clone(payload); wrong.data_sha256 = 'wrong';
  await P.dynamic.importRequest(transferFile(wrong));
  assert.equal(d.input, '当前手工输入需求');
  const gate = deferred(), file = transferFile(payload);
  file.text = () => gate.promise;
  const pending = P.dynamic.importRequest(file);
  d.input = '读取文件期间继续编辑的新需求';
  gate.resolve(JSON.stringify(payload)); await pending;
  assert.equal(d.input, '读取文件期间继续编辑的新需求');
  assert.equal(records.fetch.length, 0);
  assert.equal(persistedState(s), before);
  assert.match(records.toasts.at(-1), /已更新/);
});

test('request export after service failure includes the latest edit and its base without network access', async () => {
  const env = harness(), {P, s, control, records} = env;
  seedApplied(env, fixtures.cases.structural.compiled);
  const d = P.dynamic.state(); d.intent = 'edit';
  control.sessionFactory = () => Response.json({error: '请求受限'}, {status: 429, headers: {'Retry-After': '30'}});
  await P.dynamic.generate({prompt: '将母线B3的有功负荷提高15%。'});
  const before = persistedState(s), requests = records.fetch.length;
  d.input = '将母线B3的有功负荷提高18%。';
  P.actions['dm-export-request']();
  assert.equal(records.downloads.length, 1);
  const imported = await P.requestTransfer.readFile(transferFile(records.downloads[0].value));
  assert.equal(imported.prompt, d.input);
  assert.equal(imported.intent, 'edit');
  assert.deepEqual(clone(imported.baseSpec), clone(s.draft));
  assert.equal(records.fetch.length, requests);
  assert.equal(persistedState(s), before);
});
test('editing the request after generation makes that candidate inapplicable until the request matches again', async () => {
  const env = harness(), {P, s, listeners, records} = env;
  seedApplied(env);
  await generateReady(env, fixtures.cases.explicit.prompt);
  confirmAll(env);
  const before = persistedState(s), original = P.dynamic.state().input;
  assert.equal(P.dynamic.currentCandidate(), true);
  for (const listener of listeners.get('input')) listener({target: {id: 'dm-prompt', value: original + '另将母线B3负荷提高20%。'}});
  assert.equal(P.dynamic.currentCandidate(), false);
  assert.match(P.dynamic.view(), /需求已修改，请重新生成模型/);
  await P.dynamic.apply();
  assert.equal(persistedState(s), before, 'typing new text must not apply the previous compiled request');
  assert.match(records.toasts.at(-1), /重新生成/);
  for (const listener of listeners.get('input')) listener({target: {id: 'dm-prompt', value: original}});
  assert.equal(P.dynamic.currentCandidate(), true, 'restoring the exact request restores the same reviewed candidate');
  await P.dynamic.apply();
  assert.equal(s.versions.length, 2);
  const applied = persistedState(s);
  for (const listener of listeners.get('input')) listener({target: {id: 'dm-prompt', value: '开始编写下一条需求'}});
  assert.equal(persistedState(s), applied, 'typing the next request must preserve the already applied version');
  assert.equal(P.dynamic.state().status, 'applied');
  assert.ok(P.dynamic.view().includes('data-action="dm-review"'));
  P.actions['dm-review']();
  assert.equal(s.page, 'math', 'the already applied model remains available for review');
});
