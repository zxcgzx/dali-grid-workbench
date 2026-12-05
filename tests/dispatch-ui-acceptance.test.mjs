/** Targeted acceptance for preserved display contracts and optional interfaces. */
import assert from 'node:assert/strict';
import test from 'node:test';
import {harness,clone} from '../app/tests/dynamic-harness.mjs';

const setup=()=>harness({benchmark:true,dispatch:true,manualTimers:true});
const business=({P,s})=>JSON.stringify({case:P.case,draft:s.draft,compiled:s.compiled,active:s.active,result:s.result,revision:s.revision});

test('single-snapshot wording stays concise on workflow and auxiliary taskbars without changing time data',async()=>{
  const {P,s,nodes}=setup();
  await P.dispatch.analyze(P.benchmark.task('BAS-LOAD').prompt);
  const original=JSON.stringify(s.draft),minutes=s.draft.R.step_minutes;
  for(const page of ['request','model','data','model-config','system-data','documents']){
    s.page=page;if(page==='model')s.tabs.model='studio';P.render();
    assert.match(nodes.get('taskbar').innerHTML,/单断面/);
    assert.doesNotMatch(nodes.get('taskbar').innerHTML,/1\s*时段\s*×|15\s*分钟|15\s*min/);
  }
  assert.equal(s.draft.R.step_minutes,minutes);assert.equal(JSON.stringify(s.draft),original);
  assert.doesNotMatch(P.benchmark.referenceHTML('BAS-LOAD'),/1\s*×\s*15\s*分钟/);
});

test('model configuration stays unchanged and completed pages have no active presentation controls',async()=>{
  const env=setup(),{P,s}=env;
  await P.dispatch.analyze(P.benchmark.task('Q1').prompt);await P.dispatch.build();
  const before=business(env),provider=P.modelSettings.current().id;
  assert.equal(typeof P.dispatchPresentation.begin,'function');
  assert.equal(P.presentationSettings,undefined);
  for(const page of ['request','model','solve','result','model-config']){
    s.page=page;if(page==='model')s.tabs.model='studio';
    const html=P.views[page]();
    assert.doesNotMatch(html,/展示节奏|暂停展示|继续展示|跳过等待|秒后进入|展示进度控制/);
  }
  assert.equal(business(env),before);assert.equal(P.modelSettings.current().id,provider);
  assert.doesNotMatch(P.views['model-config'](),/<input[^>]+(?:value|name)="[^\"]*(?:晓涵|indicator)/);
});

test('stream failure or stop leaves the input and retry controls usable',()=>{
  const {P,s}=setup();s.page='request';
  const token=P.dispatchStream.start({kind:'analyze'});
  let html=P.dispatch.composerHTML();
  assert.match(html,/data-action="dispatch-stop"/);
  P.dispatchStream.cancel();P.dispatch.state.status='cancelled';s.busy=false;
  html=P.dispatch.composerHTML();
  assert.match(html,/data-action="dispatch-submit"/);
  assert.doesNotMatch(html,/<textarea[^>]+disabled/);
  assert.throws(()=>P.dispatchStream.assert(token),{name:'AbortError'});
});

test('each active workflow page offers Stop without any presentation or waiting controls',async()=>{
  const {P,s}=setup(),clock=P.dispatchPresentation;
  for(const page of ['request','model','solve','result']){
    s.page=page;
    const token=clock.begin(page);
    const html=P.dispatch.composerHTML();
    assert.match(html,/data-action="dispatch-stop"/);
    assert.match(html,/<textarea[^>]+disabled/);
    assert.doesNotMatch(html,/dispatch-presentation-controls|dispatch-pause|dispatch-resume|dispatch-skip|暂停展示|继续展示|跳过等待/);
    await clock.finish(token);
    assert.doesNotMatch(P.dispatch.composerHTML(),/<textarea[^>]+disabled/);
  }
});

test('completed modeling preserves generated natural-language cards and exposes an explicit calculation action',async()=>{
  const {P,s}=setup();
  await P.dispatch.analyze(P.benchmark.task('Q1').prompt);await P.dispatch.build();
  assert.equal(s.page,'model');
  const html=P.views.model(),snapshot=P.dispatchStream.snapshot();
  assert.match(html,/aria-label="建模输出" aria-busy="false"/);
  assert.match(html,/data-action="dispatch-open-solve"[^>]*>下一步/);
  for(const row of snapshot.visibleConditions)assert.ok(html.includes('data-dispatch-condition="'+P.h(row.id)+'"'));
  assert.doesNotMatch(html,/ds-thinking|ds-cursor/);
  assert.deepEqual(P.views.model(),html,'Reading the completed model does not restart output');
});

test('manual dispatch exposes one shared next-step guide per ready stage and keeps each business action', async () => {
  const {P,s}=setup(), D=P.dispatch;
  const html=()=>P.views[s.page]();
  const active=()=>[...html().matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)]
    .map(match=>match[0]).filter(button=>/class="[^"]*\bdw-next-step\b/.test(button));
  assert.equal(active().length,0);
  D.chooseExample('BAS-LOAD');
  let guide;
  for(const [action,destination] of [
    ['dispatch-submit','request'], ['dispatch-build','model'],
    ['dispatch-open-solve','solve'], ['dispatch-open-result','result']
  ]) {
    const buttons=active();
    assert.equal(buttons.length,1,'Exactly one guide for '+action);
    const [button]=buttons;
    assert.ok(button.includes('data-action="'+action+'"'));
    assert.doesNotMatch(button,/<button[^>]*\sdisabled/);
    assert.equal(button.replace(/<[^>]+>/g,''),'下一步');
    const currentGuide=button.match(/<span class="dw-tap-guide"[\s\S]*?<\/span>/)?.[0];
    assert.match(currentGuide || '', /aria-hidden="true"[\s\S]*?<svg[\s\S]*?<path/);
    if(guide) assert.equal(currentGuide,guide); else guide=currentGuide;
    assert.match(html(),/data-action="dispatch-auto"[^>]*>一键调度/);
    const run=P.actions[action]();
    assert.equal(active().length,0,'No guide while '+action+' runs');
    await run;
    assert.equal(D.state.error,'');
    assert.equal(s.page,destination);
    assert.equal(D.isAutoRunning(),false);
  }
  assert.equal(active().length,0);
  assert.equal(D.currentResult().question_id,'BAS-LOAD');
  assert.equal(D.currentResult().spec_hash,s.compiled.spec_hash);
});

test('indicator agent is an optional read-only adapter and rejects missing or stale responses',async()=>{
  const env=setup(),{P,s}=env,A=P.indicatorTestAgent;
  assert.equal(A.contract().configured,false);
  await assert.rejects(A.evaluate(),/尚未接入/);
  await P.dispatch.analyze(P.benchmark.task('BAS-LOAD').prompt);await P.dispatch.build();
  const before=business(env),request=A.createRequest(['voltage','voltage']);
  assert.deepEqual(clone(request.metric_ids),['voltage']);assert.equal(request.level,'L-Bas');
  request.spec.level='changed';assert.equal(s.compiled.spec.level,'L-Bas');
  A.registerAdapter(async input=>({...input,metrics:[{id:'voltage',status:'unavailable'}]}));
  const response=await A.evaluate(['voltage']);assert.equal(response.metrics[0].status,'unavailable');
  assert.equal(business(env),before,'An optional indicator report must not overwrite numerical results');
  A.registerAdapter(async input=>({...input,spec_hash:'stale',metrics:[]}));
  await assert.rejects(A.evaluate(),/不匹配/);assert.equal(business(env),before);
  A.registerAdapter(null);assert.equal(A.contract().configured,false);
});
