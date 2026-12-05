/** Request review remains compact without changing requirements or stream data. */
import assert from 'node:assert/strict';
import test from 'node:test';
import {harness,clone} from '../app/tests/dynamic-harness.mjs';

const setup=()=>{
  const env=harness({benchmark:true,dispatch:true,manualTimers:true});
  env.s.page='request';
  return {...env,D:env.P.dispatch};
};
const plain=html=>html.replace(/<[^>]*>/g,'').replace(/&amp;/g,'&');
const coreCount=html=>(html.match(/data-core-condition="\d+"/g)||[]).length;
const cue=html=>/class="[^"]*\bdw-next-step\b/.test(html);
const flush=async()=>{for(let n=0;n<12;n++)await Promise.resolve();};

test('all seven requirement summaries show three or four groups with every actual condition accessible',async()=>{
  for(const id of ['BAS-LOAD','BAS-VOLTAGE','BAS-RATING','Q1','Q2','Q3','Q4']){
    const {P,s,D}=setup();
    await D.analyze(P.benchmark.task(id).prompt);
    const rows=clone(D.conditions()),before=JSON.stringify(s.draft),html=P.views.request();
    assert.ok(coreCount(html)>=3&&coreCount(html)<=4,id);
    assert.doesNotMatch(html,/<ol class="(?:dw|ds)-conditions"/);
    for(const row of rows){
      assert.ok(html.includes('data-dispatch-condition="'+P.h(row.id)+'"'),id+': '+row.id);
      assert.ok(plain(html).includes(row.text),id+': full wording remains available');
    }
    assert.equal(JSON.stringify(s.draft),before,'Displaying the review must not alter confirmations or business data');
    assert.doesNotMatch(html,/15\s*分钟|(?:step_minutes|interval_minutes)["=]/,'Single snapshot has no interval description or control');
  }
});

test('additional requirements are retained in the fourth group and remain individually visible in modeling',async()=>{
  const {P,s,D}=setup();
  await D.analyze(P.benchmark.task('Q3').prompt);
  await D.addConstraint('母线B3电压下限设为0.95 p.u.；机组G82有功出力上限设为4 MW；主动开断上限设为0条');
  const rows=clone(D.conditions()),before=JSON.stringify({draft:s.draft,compiled:s.compiled});
  assert.ok(rows.length>4);
  s.page='request';const request=P.views.request();
  assert.equal(coreCount(request),4);assert.match(request,/其他约束/);
  for(const row of rows)assert.ok(plain(request).includes(row.text));
  s.page='model';s.tabs.model='studio';const model=P.views.model();
  assert.match(model,/<ol class="(?:dw|ds)-conditions"/);assert.equal(coreCount(model),0);
  for(const row of rows)assert.ok(plain(model).includes(row.text));
  assert.equal(JSON.stringify({draft:s.draft,compiled:s.compiled}),before);
});

test('compact business previews retain the adjustment before, change and after values',async()=>{
  const {P,D}=setup();await D.analyze(P.benchmark.task('Q1').prompt);
  const previews=[...P.views.request().matchAll(/class="dw-core-preview">([\s\S]*?)<\/span>/g)].map(match=>plain(match[1]));
  assert.match(previews[0],/G81\n6 → 5 MW\n调减 1 MW/);
  assert.match(previews[1],/L235\n负载率 ≤ 80%/);
  assert.match(previews[3],/最多 1 条\n保持全网连通\n保障全部供电/);
  assert.ok(previews.every(value=>value.split('\n').length<=3));
});

test('recognition streams into the same bounded groups without flashing back to the vertical list',async()=>{
  const {P,s,D,control,clock,nodes}=setup();
  control.reducedMotion=false;P.dispatchStream.configure({durationMs:120,frameMs:12});
  const frames=[],render=P.render;
  P.render=()=>{render();if(s.page==='request')frames.push({html:nodes.get('view').innerHTML,snapshot:P.dispatchStream.snapshot()});};
  let done=false;const recognition=D.analyze(P.benchmark.task('Q1').prompt).then(value=>{done=true;return value;});
  for(let n=0;n<300&&!done;n++){await flush();if(clock.pending)clock.next();}
  await recognition;
  const streamed=frames.filter(frame=>frame.snapshot.status==='revealing'&&coreCount(frame.html));
  assert.ok(streamed.length>2);
  assert.ok(streamed.some(frame=>frame.snapshot.currentText.length>0));
  for(const {html} of streamed){assert.equal(coreCount(html),4);assert.doesNotMatch(html,/<ol class="(?:dw|ds)-conditions"/);}
  const first=streamed[0];
  assert.equal(first.snapshot.visibleConditions.length,0);
  assert.match(first.html,/is-pending/,'Future conditions remain placeholders until their turn');
  assert.equal(coreCount(P.views.request()),4);assert.match(P.views.request(),/dw-core-disclosure/);
  assert.deepEqual(clone(P.dispatchStream.snapshot().visibleConditions),clone(D.conditions()));
  assert.equal(clock.pending,0);
});

test('every live compact summary only appends prefixes of its final wording, including grouped requirements',async()=>{
  const {P,s,D}=setup();
  await D.analyze(P.benchmark.task('Q3').prompt);
  await D.addConstraint('母线B3电压下限设为0.95 p.u.；机组G82有功出力上限设为4 MW；主动开断上限设为0条');
  s.page='request';
  const rows=D.conditions();
  assert.ok(rows.length>4);
  const previews=html=>[...html.matchAll(/class="dw-core-preview">([\s\S]*?)<span class="dw-core-more"/g)].map(match=>plain(match[1]));
  const expected=previews(P.views.request());
  assert.match(expected[3],/项运行约束/);
  const completed=[];
  let previous=expected.map(()=>'');
  for(const row of rows){
    const chars=Array.from(row.text);
    for(let i=0;i<=chars.length;i+=2){
      const values=previews(D.workspaceUI.requestStreamHTML({sourceText:'',visibleConditions:completed,currentCondition:row,currentText:chars.slice(0,i).join('')}));
      assert.equal(values.length,expected.length);
      values.forEach((value,index)=>{
        assert.ok(value.startsWith(previous[index]), 'An existing preview may only grow');
        assert.ok(expected[index].startsWith(value), 'Each preview streams its final compact wording');
      });
      previous=values;
    }
    completed.push(row);
  }
  assert.deepEqual(previews(D.workspaceUI.requestStreamHTML({visibleConditions:completed})),expected);
});

test('the next-step pulse stops immediately while editing, after visiting modeling, and on incomplete requests',async()=>{
  const env=setup(),{P,s,D,nodes,listeners}=env;
  await D.analyze(P.benchmark.task('BAS-LOAD').prompt);
  assert.equal(cue(P.views.request()),true);
  assert.match(P.views.request(),/class="dw-tap-guide" aria-hidden="true"><svg/);
  let active=true;
  const view=nodes.get('view'),before=view.innerHTML;
  const advance={dataset:{action:'dispatch-build'},disabled:false,
    classList:{toggle(name,value){assert.equal(name,'dw-next-step');active=value;}}};
  view.querySelectorAll=selector=>selector==='.dw-advance'?[advance]:[];
  for(const value of ['新增条件：','']){
    const event={target:{id:'dispatch-message',value}};
    for(const listener of listeners.get('input')||[])listener(event);
    assert.equal(active,value==='');assert.equal(D.state.input,value);
    assert.equal(view.innerHTML,before,'Typing must not replace the textarea or disturb its caret');
  }
  D.navigateCommand('打开动态建模');assert.equal(s.page,'model');
  D.navigateCommand('打开需求输入');assert.equal(s.page,'request');
  assert.equal(cue(P.views.request()),false,'Returning to an already visited requirement does not restart the prompt');
  await D.analyze(P.benchmark.task('BAS-VOLTAGE').prompt);assert.equal(cue(P.views.request()),true,'A genuinely new ready requirement can prompt again');
  await D.analyze('高温使线路L151的热稳定裕度下降，需要收紧线路容量，具体调整幅度尚待确认，保持模型结构不变。');
  assert.ok(D.missing().length);assert.equal(cue(P.views.request()),false);assert.match(P.views.request(),/还需要补充/);
});

test('the four-hour scope retains its explicit sixteen-period context',async()=>{
  const {P,s,D}=setup();D.setRange('4h');await D.analyze('查看4小时运行计划');
  const html=P.views.request();
  assert.equal(s.draft.R.periods,16);assert.equal(s.draft.R.step_minutes,15);
  assert.match(plain(html),/16个15分钟时段/);assert.ok(coreCount(html)<=4);
});

test('both conversation pages offer complete, escaped history only when the current task has multiple messages',async()=>{
  const {P,s,D}=setup();
  assert.doesNotMatch(P.views.request(),/dw-chat-history/);
  D.state.messages=[{role:'user',text:'一条需求'}];
  assert.doesNotMatch(P.views.request(),/dw-chat-history/);
  await D.analyze(P.benchmark.task('Q1').prompt);await D.build();
  D.state.messages.push({role:'user',text:'<img src=x onerror=alert(1)> G81 调减 1 MW'});
  const messages=clone(D.state.messages),before=JSON.stringify({draft:s.draft,compiled:s.compiled,messages:D.state.messages});
  for(const page of ['request','model']){
    s.page=page;if(page==='model')s.tabs.model='studio';
    const html=P.views[page](),history=html.match(/<details class="dw-chat-history">([\s\S]*?)<\/details>/)?.[1];
    assert.ok(history,page+' has a collapsed native disclosure');
    assert.doesNotMatch(html,/<details class="dw-chat-history"[^>]*\bopen\b/);
    assert.match(history,/role="region" aria-label="当前任务历史对话" tabindex="0"/);
    assert.equal((history.match(/dw-history-message/g)||[]).length,messages.length);
    assert.doesNotMatch(history,/--dw-order:|<img|onerror="/);
    assert.match(history,/&lt;img/);
    for(const message of messages)assert.ok(plain(history).includes(message.text.replace(/</g,'&lt;').replace(/>/g,'&gt;')));
    assert.equal((html.match(/id="dispatch-message"/g)||[]).length,1);
  }
  assert.equal(JSON.stringify({draft:s.draft,compiled:s.compiled,messages:D.state.messages}),before);
  D.reset();s.page='request';assert.doesNotMatch(P.views.request(),/dw-chat-history/,'New task cannot inherit old history');
});
