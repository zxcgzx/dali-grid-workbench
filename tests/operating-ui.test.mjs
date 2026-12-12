import assert from 'node:assert/strict';
import test from 'node:test';
import {harness, generateReady, confirmAll} from '../app/tests/dynamic-harness.mjs';

for (const id of ['Q1', 'Q2']) {
  test(id + ' completes the real UI action chain and exports a readable report', async () => {
    const env = harness({benchmark:true}), {P,s,records,nodes} = env;
    const task = P.benchmark.task(id);
    await generateReady(env, task.prompt);
    assert.equal(s.result,null);
    assert.equal(P.workflow.canRun().ok,false);
    confirmAll(env);
    await P.dynamic.apply();
    assert.equal(s.confirmed,false);
    P.actions['dm-review']();
    assert.equal(s.page,'math');
    await P.actions['confirm-and-validate']();
    assert.equal(s.page,'check');
    assert.equal(s.confirmed,true);
    assert.equal(s.report.spec_hash,s.compiled.spec_hash);
    assert.equal(s.report.counts.block,0);
    P.actions['continue-solve']();
    assert.equal(s.page,'solve');
    assert.equal(P.workflow.canRun().ok,true);
    await P.actions['run-verified']();
    assert.equal(s.page,'result',records.toasts.at(-1));
    assert.equal(s.result.question_id,id);
    assert.equal(s.result.origin,'verified');
    assert.equal(s.result.solver_executed_now,false);
    assert.equal(s.result.periods[0].before.vm.length,905);
    assert.equal(s.result.periods[0].after.pg.length,237);
    assert.equal(s.result.periods[0].after.pf.length,1000);
    assert.equal(s.result.verification.status,'passed');
    if(id==='Q1'){s.selection='G81';assert.match(P.objectDetail(),/有效有功范围/);assert.match(P.objectDetail(),/5 — 5 MW/);}
    assert.equal(P.seven().length,6);
    assert.ok(P.seven().every(step=>step[3]));
    assert.equal(s.benchmarkBrowseId,null);
    assert.match(nodes.get('view').innerHTML,new RegExp('data-benchmark-reference="'+id+'"'));
    for (const tab of ['map','generators','matrix','compare','process']) {
      P.actions['result-tab']({dataset:{tabId:tab}});
      assert.equal(s.tabs.result,tab);
      assert.doesNotMatch(nodes.get('view').innerHTML,/暂无机组出力|暂无开断方案|暂无方案对比|NaN|undefined/);
    }
    P.actions['export-run']();
    const download=records.downloads.at(-1);
    assert.match(download.name,/\.html$/);
    assert.equal(download.mime,'text/html');
    assert.match(download.value,/<math\b/);
    assert.match(download.value,/本次执行方案数据与约束复核/);
    assert.doesNotMatch(download.value,/\bdemo\b|风险协商/i);
    P.actions['export-result']();
    assert.equal(records.downloads.at(-1).value.question_id,id);
    assert.deepEqual(records.fetch.map(request=>request.url),['data/file16-operating-results.json']);
    const old=s.result;
    P.invalidate('修改当前模型');
    assert.equal(s.result,null);
    assert.equal(P.resultCurrent(),false);
    assert.equal(P.workflow.canRun().ok,false);
    assert.ok(old.verification.checks.length>=7);
  });
}

test('retired reference routes cannot replace the current result or export',async()=>{
  const env=harness({benchmark:true}),{P,s,nodes}=env;
  await generateReady(env,P.benchmark.task('Q1').prompt);confirmAll(env);await P.dynamic.apply();
  await P.actions['confirm-and-validate']();P.actions['continue-solve']();await P.actions['run-verified']();
  s.benchmarkBrowseId='Q4';s.tabs.result='benchmark';P.render();
  const html=nodes.get('view').innerHTML;
  assert.match(html,/data-benchmark-reference="Q1"/);
  assert.doesNotMatch(html,/data-benchmark-reference="Q4"/);
  assert.equal(s.result.question_id,'Q1');
  await P.actions['return-current-result']();
  assert.equal(s.benchmarkBrowseId,null);
  assert.match(nodes.get('view').innerHTML,/data-benchmark-reference="Q1"/);
  s.result.model_version='wrong-version';
  assert.equal(P.resultCurrent(),false);
  assert.throws(()=>P.actions['export-run'](),/不一致/);
});

test('runtime navigation and main views contain no removed module or placeholder labels',()=>{
  const {P,s}=harness({benchmark:true});
  assert.equal(P.nav.some(item=>['risk','history'].includes(item[0])),false);
  assert.equal(P.config.risk,undefined);assert.equal(P.config.reward,undefined);
  for(const name of ['home','math','check','solve','result','documents']){
    s.page=name;
    assert.doesNotMatch(P.views[name](),/风险协商|风险评估与协商|data-target="risk"|\bdemo\b|单断面演示模式/i);
  }
});

test('retired classification tab falls back to dispatch data and its research actions stay unbound',async()=>{
  const {P,s,records}=harness({benchmark:true});
  P.go('data','evaluation');
  const markup=P.views.data();
  assert.equal(s.tabs.data,'snapshot');
  assert.match(markup,/905断面/);
  assert.doesNotMatch(markup,/批量分级校核|data-tab="evaluation"|data-action="run-evaluation"/);
  for(const action of ['eval-scenarios','import-evaluation','run-evaluation','export-evaluation']){
    assert.equal(P.actions[action],undefined);
    assert.equal(typeof P.classificationResearch.actions[action],'function');
  }
  P.go('data','features');
  assert.doesNotMatch(P.views.data(),/测评模式|批量指令导入|人工基准答案|参考答案|业务题目/);
  P.actions['export-features']();
  const published=records.downloads.at(-1).value;
  assert.ok(published.length>0);
  assert.doesNotMatch(JSON.stringify(published),/测评模式|批量指令导入|人工基准答案|参考答案|业务题目/);

  const task=P.benchmark.task('Q1');
  const report=await P.api('/api/evaluate',{cases:[{id:task.id,prompt:task.prompt,expected_level:task.level}]});
  assert.equal(report.rows[0].correct,true);
});
