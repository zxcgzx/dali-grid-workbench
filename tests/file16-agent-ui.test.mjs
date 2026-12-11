import test from 'node:test';
import assert from 'node:assert/strict';
import {deferred, harness} from '../app/tests/dynamic-harness.mjs';

function setup() {
  const env = harness({benchmark:true, dispatch:true, manualTimers:true});
  const {P, nodes, scope, listeners} = env;
  const el = name => nodes.get('file16-agent-' + name);
  for (const name of ['task','run','status']) {
    const element = scope.document.createElement('file16-agent-' + name);
    nodes.set(element.id, element);
  }
  function select(id) {
    const target = el('task');
    target.value = id;
    target.closest = () => null;
    for (const change of listeners.get('change')) change({target});
  }
  const action = name => P.actions['file16-agent-' + name]();
  return {...env, el, select, action};
}

test('all twenty prompts enter editable single-period drafts and compile the correct model offline', async () => {
  const {P, s, action, select, scope, el, nodes, records} = setup();
  scope.location = {protocol:'file:'};
  const tasks = scope.FILE16_AGENT_TASKS;
  assert.equal(tasks.length, 20);
  assert.equal(tasks.filter(task => !task.sourceIds).length, 7);
  assert.equal(new Set(tasks.map(task => task.id)).size, 20);
  assert.match(P.views.request(), /data-action="file16-agent-open"[^>]*>[\s\S]*?建模与求解评测/);
  assert.match(P.views['model-config'](), /data-action="file16-agent-open"/);
  assert.doesNotMatch(P.views.model(), /data-action="file16-agent-open"/);
  const before = records.fetch.length;
  P.dispatch.setRange('4h');
  for (const task of tasks) {
    await action('open');
    assert.match(el('status').textContent, /离线页面/);
    assert.equal(el('run').disabled, true);
    select(task.id);
    const html = nodes.get('dialog-content').innerHTML;
    assert.ok(html.includes(P.h(task.prompt)));
    assert.ok(html.includes('开始本次评测'));
    const visible = html.replace(/<[^>]*>/g, ' ');
    assert.ok(visible.includes(P.benchmark.task(task.id).title));
    assert.doesNotMatch(visible, /\b(?:Q[1-4]|C\d{2}|BAS-(?:LOAD|VOLTAGE|RATING))\b/);
    assert.doesNotMatch(html, /历史评测记录|出题人澄清|业务题目与答案/);
    if (task.sourceIds) {
      assert.match(html, /组合业务场景（13）/);
      assert.doesNotMatch(html, /data-action="file16-agent-run"/);
    }
    action('fill');
    assert.equal(s.draft, null);
    assert.equal(s.active, null);
    assert.equal(P.dispatch.currentResult(), null);
    assert.equal(P.dispatch.state.range, 'single');
    assert.equal(P.dispatch.state.input, task.prompt);
    await P.actions['dispatch-submit']();
    assert.equal(s.draft.benchmark.id, task.id);
    await P.dispatch.build();
    assert.equal(s.compiled.spec_hash, P.benchmark.task(task.id).compiled.spec_hash);
  }
  assert.equal(records.fetch.length, before);
  const q2 = tasks.find(task => task.id === 'Q2');
  assert.equal(P.benchmark.match(q2.prompt.replace('428', '429')), null);
});

test('the technical check without a solver reports this model without loading or presenting a saved answer', async () => {
  const {P, action, nodes, scope} = setup();
  scope.location = {protocol:'file:'};
  assert.match(P.views['model-config'](), /data-action="file16-agent-open"[^>]*>建模与求解评测<\/button>/);
  let replays = 0;
  P.workflow.runVerified = async () => { replays++; throw Error('不应载入历史方案'); };
  await action('open');
  const report = await action('evaluate');
  assert.equal(replays, 0);
  assert.equal(report.model.status, 'pass');
  assert.equal(report.solve.status, 'unavailable');
  assert.match(report.solve.scope, /未连接求解服务/);
  assert.match(nodes.get('dialog-content').innerHTML, /新能源大发与线路重载消除 · 校核报告/);
  assert.equal(P.dispatch.currentResult(), null);
});

test('archive details identify their source and retain batch timing, disagreements and timeouts', async () => {
  const {P, action, nodes, scope, select} = setup();
  scope.location = {protocol:'file:'};
  await action('open');
  const content = nodes.get('dialog-content');
  assert.match(content.innerHTML, /历史 Agent 校核记录（3 次）/);
  assert.ok(content.innerHTML.includes(P.h(scope.FILE16_HISTORY.archive)));
  assert.ok(content.innerHTML.includes(P.h(scope.FILE16_HISTORY.model)));
  assert.match(content.innerHTML, /初次运行 · 批次时间/);
  assert.match(content.innerHTML, /运行超时 · 超时结束/);
  assert.match(content.innerHTML, /已提交 · 校核通过/);
  select('C03');
  assert.match(content.innerHTML, /初版批次汇总记为未通过，归档复核记为通过/);
  assert.equal((content.innerHTML.match(/class="file16-archive-row"/g) || []).length,20);
  assert.match(content.innerHTML, /共 30 次运行/);
  assert.match(content.innerHTML, /通过<\/dt><dd>16/);
  assert.match(content.innerHTML, /运行超时<\/dt><dd>2/);
  assert.match(content.innerHTML, /数值未通过<\/dt><dd>2/);
  P.actions['file16-agent-history']({dataset:{id:'C10'}});
  assert.match(content.innerHTML, /最终归档结论 · <strong>数值未通过/);
  assert.match(content.innerHTML, /未通过项：目标值、设备决策、报告指标/);
  assert.match(content.innerHTML, /设备决策<\/dt><dd>未通过/);
  select('C13');
  assert.match(content.innerHTML, /最终归档结论 · <strong>运行超时/);
  assert.match(content.innerHTML, /回放结果比对 · 通过/);
  assert.match(content.innerHTML, /运行超时 · 超时结束/);
  select('C06');
  assert.match(content.innerHTML, /<td>未取得<\/td>/);
  assert.equal(P.dispatch.currentResult(), null);
  assert.equal(P.file16PlatformTest.last('C13'), undefined);
});

test('polling follows the allocated run, prevents duplicate starts and keeps late grades on their original task', async () => {
  const {P, action, select, clock, el} = setup();
  const started = deferred(), polled = deferred(), requests = [];
  P.api = async (path, body) => {
    requests.push({path,body});
    if (path.endsWith('/status')) return {available:true, message:'已配置'};
    if (path.endsWith('/runs')) return started.promise;
    assert.match(path, /\/runs\/run-1$/);
    return polled.promise;
  };
  await action('open');
  const first = action('run');
  await action('run');
  assert.equal(requests.length, 2);
  assert.equal(requests[1].body.taskId, 'Q1');
  started.resolve({id:'run-1', taskId:'Q1', state:'running', message:'运行中'});
  await first;
  assert.equal(el('run').disabled, true);
  clock.advance(2000);
  assert.equal(requests.length, 3);
  select('Q2');
  polled.resolve({id:'run-1', taskId:'Q1', state:'completed', passed:false, message:'Q1 判分细节'});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(el('status').textContent, '已配置');
  select('Q1');
  assert.match(el('status').textContent, /校核未通过.*新能源大发与线路重载消除 校核细节/);
  assert.equal(el('run').disabled, false);
});

test('a polling error can be refreshed without launching another run', async () => {
  const {P, action, clock, el} = setup();
  let polls = 0, starts = 0;
  P.api = async path => {
    if (path.endsWith('/status')) return {available:true, message:'已配置'};
    if (path.endsWith('/runs')) {starts++; return {id:'r',taskId:'Q1',state:'running'};}
    if (!polls++) return {id:'wrong',taskId:'Q1',state:'completed',passed:true};
    return {id:'r',taskId:'Q1',state:'completed',passed:null, message:'评测结束'};
  };
  await action('open');
  await action('run');
  clock.advance(2000);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(el('status').textContent, /不匹配/);
  assert.equal(el('run').textContent, '刷新运行状态');
  await action('run');
  assert.equal(starts, 1);
  assert.match(el('status').textContent, /缺少校核结论/);
});

test('a refreshed tab checks its saved run, drops an expired ID and can start again', async () => {
  const values = new Map(), sessionStorage = {
    getItem:key => values.get(key) ?? null,
    setItem:(key, value) => values.set(key, value),
    removeItem:key => values.delete(key)
  };
  const first = setup();
  first.scope.sessionStorage = sessionStorage;
  first.P.api = async path => path.endsWith('/status') ? {available:true} :
    {id:'run-old', taskId:'Q3', state:'running', message:'模型正在作答。'};
  await first.action('open');
  first.select('Q3');
  await first.action('run');
  assert.deepEqual(JSON.parse([...values.values()][0]), [['Q3','run-old']]);

  const reset = setup(), calls = [];
  reset.scope.sessionStorage = sessionStorage;
  reset.P.api = async (path, body) => {
    calls.push({path, body});
    if (path.endsWith('/status')) return {available:true};
    if (path.endsWith('/runs/run-old')) throw Object.assign(Error('未找到本次 Agent 运行。'), {status:404});
    return {id:'run-new', taskId:body.taskId, state:'running'};
  };
  await reset.action('open');
  assert.match(reset.nodes.get('dialog-content').innerHTML, /value="Q3" selected/);
  assert.equal(reset.el('run').disabled, true);
  reset.clock.advance(2000);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.map(call => call.path), ['/api/file16-agent/status','/api/file16-agent/runs/run-old']);
  assert.equal(values.size, 0);
  assert.match(reset.el('status').textContent, /重新运行/);
  assert.equal(reset.el('run').disabled, false);
  await reset.action('run');
  assert.equal(calls[2].body.taskId, 'Q3');
  assert.deepEqual(JSON.parse([...values.values()][0]), [['Q3','run-new']]);
});
