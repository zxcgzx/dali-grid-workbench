import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const code = fs.readFileSync(new URL('app/dispatch-stream.js', root), 'utf8');
const renderer = fs.readFileSync(new URL('app/math-renderer.js', root), 'utf8');
const clone = value => JSON.parse(JSON.stringify(value));
const conditions = [
  {id:'c1',text:'线路 X 负载率超过 80%，请调整机组出力。',objects:['线路 X']},
  {id:'c2',text:'在保证运行安全的前提下，尽量减少弃电。⚡',objects:[{id:'机组 G'}]}
];
const compiled = {
  objective:String.raw`\min J=\sum_{i=1}^{3}p_i`,
  formulas:[
    {id:'BAL-P',name:'有功平衡',expression:'p_1+p_2=3'},
    {id:'LIMIT',name:'出力边界',expression:String.raw`0\le p_i\le 5`},
    {id:'CURTAILMENT',name:'弃电量',expression:'c_i=a_i-p_i'}
  ],
  variables:[{symbol:'p_i',name:'有功出力',domain:'连续',unit:'MW'}],
  spec_hash:'real-compiled-hash',
  spec:{level:'L-Bas'}
};

function harness({reduced=false}={}) {
  let nextId=0,totalDelay=0,timerCount=0;
  const pending=new Map(),business={draft:{text:'原始需求'},compiled:null},updates=[];
  class ClockDate extends Date {static now(){return 10000+Math.round(totalDelay);}}
  const scope={
    PA:{state:business},
    Date:ClockDate,
    setTimeout(fn,delay){const id=++nextId;pending.set(id,{fn,delay});timerCount++;return id;},
    clearTimeout(id){pending.delete(id);},
    matchMedia(){return {matches:reduced};}
  };
  scope.window=scope;
  vm.createContext(scope);
  vm.runInContext(renderer,scope);
  vm.runInContext(code,scope);
  const S=scope.PA.dispatchStream;
  S.configure({frameMs:10});
  async function flush() {for(let n=0;n<6;n++)await Promise.resolve();}
  async function tick() {
    await flush();
    const entry=pending.entries().next().value;
    if(!entry)return false;
    const [id,{fn,delay}]=entry;pending.delete(id);totalDelay+=delay;fn();await flush();return true;
  }
  async function drain() {
    for(let n=0;n<10000;n++){if(!await tick())return;}
    assert.fail('Unexpected unbounded streaming timer loop');
  }
  return {S,scope,pending,business,updates,flush,tick,drain,
    get totalDelay(){return totalDelay;},get timerCount(){return timerCount;},
    setReduced(value){reduced=value;},
    start(value={}){return S.start({sourceText:'调度需求',onUpdate(){updates.push(clone(S.snapshot()));},...value});}
  };
}

test('waiting describes the actual stage without inventing numerical progress',()=>{
  const H=harness(),token=H.start({sourceText:'<img src=x onerror=alert(1)>',label:'理解需求'});
  const s=H.S.snapshot();
  assert.equal(s.status,'running');assert.equal(s.percent,null);
  assert.deepEqual(clone(s.visibleConditions),[]);assert.equal(s.previewCompiled,null);
  assert.equal(H.pending.size,0);
  const status=H.S.statusHTML(),chat=H.S.conversationHTML();
  assert.match(status,/data-action="dispatch-stop"/);assert.doesNotMatch(status,/disabled|progressbar|\d+%/);
  assert.doesNotMatch(chat,/<img|onerror="/);assert.match(chat,/&lt;img/);
  assert.match(H.S.modelHTML(),/优化模型正在形成/);
  H.S.setPhase(token,{id:'parsing',label:'识别场景'});
  assert.equal(H.S.snapshot().label,'识别场景');assert.equal(H.S.snapshot().percent,null);
  assert.throws(()=>H.S.complete(token),/等待/);
});

test('real conditions stream progressively and whole MathML blocks preserve the compiled model',async()=>{
  const H=harness(),before=JSON.stringify({conditions,compiled}),business=clone(H.business);
  const token=H.start();
  const promise=H.S.reveal(token,{conditions,compiled,summary:{level:'L-Bas'}});
  assert.throws(()=>H.S.complete(token),/等待/);
  const renders=[];
  while(await H.tick()){
    renders.push({snapshot:clone(H.S.snapshot()),objective:H.S.modelHTML('objective'),constraints:H.S.modelHTML('constraints'),variables:H.S.modelHTML('variables')});
  }
  const result=await promise;
  assert.equal(JSON.stringify({conditions,compiled}),before);
  assert.deepEqual(H.business,business);
  assert.deepEqual(clone(result.visibleConditions),conditions);
  assert.deepEqual(clone(result.previewCompiled),compiled);
  assert.equal(result.percent,100);assert.equal(result.visibleFormulaCount,compiled.formulas.length+1);
  assert.equal(result.visibleVariableCount,compiled.variables.length);
  assert.ok(H.updates.some(s=>s.currentText.length>0&&s.currentText.length<conditions[0].text.length));
  assert.ok(H.updates.some(s=>s.visibleConditions.length===1));
  assert.ok(H.updates.some(s=>s.phase==='model'&&s.visibleFormulaCount>0&&s.visibleFormulaCount<4));
  const progress=H.updates.map(s=>s.percent).filter(Number.isFinite);
  assert.ok(progress.every((value,index)=>index===0||value>=progress[index-1]));
  for(const render of renders){
    for(const html of [render.objective,render.constraints,render.variables]){
      assert.equal((html.match(/<math\b/g)||[]).length,(html.match(/<\/math>/g)||[]).length);
      assert.doesNotMatch(html,/\\(?:min|sum|le)\b/);
    }
    if(render.snapshot.visibleFormulaCount===0)assert.doesNotMatch(render.objective,/<math\b/);
    if(render.snapshot.visibleVariableCount===0)assert.doesNotMatch(render.variables,/ds-variable"/);
  }
  assert.match(renders.at(-1).objective,/<mo largeop="true">∑<\/mo>/);
  assert.match(renders.at(-1).constraints,/<mn>5<\/mn>/);
  assert.match(renders.at(-1).objective,/弃电量/);
  assert.doesNotMatch(renders.at(-1).constraints,/弃电量/);
  assert.ok(H.totalDelay>=140 && H.totalDelay<=260);
  H.S.complete(token);
  assert.equal(H.S.snapshot().status,'complete');
  assert.equal(H.S.conversationHTML(),'');assert.equal(H.S.modelHTML(),'');
  assert.match(H.S.statusHTML(),/模型已就绪/);
});

test('cancel rejects a pending reveal, clears timers, and prevents late updates',async()=>{
  const H=harness(),token=H.start();
  const promise=H.S.reveal(token,{conditions,compiled});
  const rejection=assert.rejects(promise,error=>error.name==='AbortError'&&error.code==='DISPATCH_STREAM_CANCELLED');
  await H.tick();assert.ok(H.pending.size>0);
  H.S.cancel();const stopped=clone(H.S.snapshot()),updates=H.updates.length;
  await rejection;await H.drain();
  assert.equal(H.pending.size,0);assert.equal(H.updates.length,updates);
  assert.deepEqual(clone(H.S.snapshot()),stopped);
  assert.equal(stopped.status,'cancelled');assert.equal(stopped.percent,null);
  assert.throws(()=>H.S.assert(token),error=>error.name==='AbortError');
  assert.equal(H.S.conversationHTML(),'');assert.equal(H.S.modelHTML(),'');
});

test('a new run retires old data and old asynchronous callbacks',async()=>{
  const H=harness(),first=H.start({sourceText:'旧需求'});
  const old=H.S.reveal(first,{conditions,compiled});
  const rejection=assert.rejects(old,error=>error.code==='DISPATCH_STREAM_CANCELLED');
  await H.tick();
  const next=H.start({sourceText:'新的需求'});
  await rejection;
  assert.throws(()=>H.S.assert(first),error=>error.name==='AbortError');
  assert.equal(H.S.assert(next),true);
  H.S.configure({enabled:false});
  await H.S.reveal(next,{conditions:[{id:'new',text:'仅使用新的条件。'}]});
  H.S.complete(next);await H.drain();
  const s=H.S.snapshot();
  assert.equal(s.sourceText,'新的需求');assert.equal(s.previewCompiled,null);
  assert.deepEqual(clone(s.visibleConditions),[{id:'new',text:'仅使用新的条件。',objects:[]}]);
  assert.equal(s.label,'需求已整理');assert.equal(H.pending.size,0);
});

test('reset invalidates the run and its pending work',async()=>{
  const H=harness(),token=H.start();
  const promise=H.S.reveal(token,{conditions});
  const rejection=assert.rejects(promise,error=>error.code==='DISPATCH_STREAM_CANCELLED');
  H.S.reset();await rejection;await H.drain();
  assert.equal(H.S.snapshot().status,'idle');assert.equal(H.pending.size,0);
  assert.throws(()=>H.S.assert(token),error=>error.name==='AbortError');
  assert.equal(H.S.statusHTML(),'');
});

for(const mode of ['disabled','reduced-motion'])test(`${mode} fills actual content without any scheduled timer`,async()=>{
  const H=harness({reduced:mode==='reduced-motion'});
  if(mode==='disabled')H.S.configure({enabled:false});
  const token=H.start(),promise=H.S.reveal(token,{conditions,compiled});
  let settled=false;promise.then(()=>{settled=true;});
  await H.flush();
  assert.equal(settled,true);assert.equal(H.timerCount,0);assert.equal(H.pending.size,0);
  assert.deepEqual(clone(H.S.snapshot().visibleConditions),conditions);
  assert.equal(H.S.snapshot().visibleFormulaCount,4);
  assert.equal(H.S.snapshot().visibleVariableCount,1);
  H.S.complete(token);
});

test('large condition sets use a bounded animation budget and preserve Unicode',async()=>{
  const H=harness(),rows=Array.from({length:500},(_,index)=>({id:String(index),text:'保护线路安全 ⚡ 并减少弃电 🌞 '+index,objects:[]}));
  const token=H.start(),promise=H.S.reveal(token,{conditions:rows,compiled});
  await H.drain();await promise;
  assert.equal(H.S.snapshot().visibleConditions.length,500);
  assert.deepEqual(clone(H.S.snapshot().visibleConditions),rows);
  assert.ok(H.timerCount<=270);assert.ok(H.totalDelay<=2700);
  for(const s of H.updates){
    // Code points are revealed atomically; no dangling UTF-16 high surrogate.
    assert.doesNotMatch(s.currentText,/[\uD800-\uDBFF]$/);
  }
});

test('unsupported formula notation stays hidden and all supplied labels are escaped',async()=>{
  const H=harness();H.S.configure({enabled:false});
  const token=H.start({sourceText:'<script>unsafe()</script>'});
  const model=clone(compiled);model.objective=String.raw`\unsupported{J}`;
  model.formulas[0].name='<img src=x>';model.variables[0].name='<script>x</script>';
  await H.S.reveal(token,{conditions:[{id:'" onmouseover="x',text:'<img src=x>',objects:['<script>x</script>']}],compiled:model});
  const chat=H.S.conversationHTML(),objective=H.S.modelHTML('objective'),constraintsHTML=H.S.modelHTML('constraints'),variablesHTML=H.S.modelHTML('variables');
  assert.match(objective,/公式正在排版/);assert.doesNotMatch(objective,/\\unsupported|查看原始表达式/);
  for(const html of [chat,objective,constraintsHTML,variablesHTML])assert.doesNotMatch(html,/<script|<img| onmouseover="/);
  assert.match(chat,/&lt;img/);assert.match(constraintsHTML,/&lt;img/);assert.match(variablesHTML,/&lt;script/);
});

test('snapshots are isolated and invalid data does not start a reveal',async()=>{
  const H=harness();H.S.configure({enabled:false});
  const token=H.start();
  await assert.rejects(H.S.reveal(token,{conditions:[{text:null}]}),/文本/);
  assert.equal(H.S.snapshot().status,'running');
  await H.S.reveal(token,{conditions,compiled});
  const s=H.S.snapshot();s.visibleConditions[0].text='changed';s.previewCompiled.objective='changed';
  assert.equal(H.S.snapshot().visibleConditions[0].text,conditions[0].text);
  assert.equal(H.S.snapshot().previewCompiled.objective,compiled.objective);
  const options=clone(H.S.configure());
  assert.throws(()=>H.S.configure({enabled:true,frameMs:-1}),/范围/);
  assert.deepEqual(clone(H.S.configure()),options);
});

test('incremental renders keep indicator styles stable without restarting animation delays',async()=>{
  const H=harness(),token=H.start();
  assert.match(H.S.statusHTML(),/ds-thinking/);
  const promise=H.S.reveal(token,{conditions,compiled});
  await H.tick();
  const elapsed=Math.round(H.totalDelay);
  assert.ok(elapsed>0);
  for(const html of [H.S.statusHTML(),H.S.conversationHTML(),H.S.modelHTML(),H.S.modelHTML('variables')]){
    assert.doesNotMatch(html,/--ds-play-state|--ds-elapsed|animation-delay/);
  }
  await H.drain();await promise;
  const next=H.start();
  assert.match(H.S.conversationHTML(),/ds-thinking/);
  H.S.cancel();assert.throws(()=>H.S.assert(next));
});
