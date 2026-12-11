import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';

const root=new URL('../app/',import.meta.url);
const sources=['math-renderer.js','dispatch-stream.js'].map(name=>[name,fs.readFileSync(new URL(name,root),'utf8')]);
const catalog=JSON.parse(fs.readFileSync(new URL('data/file16-benchmark.json',root),'utf8'));
const model=catalog.cases.find(item=>item.id==='Q1').compiled;
const rows=[
  {id:'condition-1',text:'机组 G81 从 6 MW 调减 1 MW，调整后为 5 MW。',objects:['G81']},
  {id:'condition-2',text:'线路 L235 负载率控制在 80% 以内。',objects:['L235']},
  {id:'condition-3',text:'在满足运行约束的前提下，尽量减少新能源弃电。',objects:['G81','G82']},
  {id:'condition-4',text:'可从 28 条候选线路中主动开断至多 1 条线路，保持全网连通，保障全部负荷供电。',objects:[]}
];
const clone=value=>JSON.parse(JSON.stringify(value));
const flush=async()=>{for(let n=0;n<12;n++)await Promise.resolve();};

function harness({reduced=false,presentation=false}={}){
  let now=0,id=0,maxPending=0;
  const timers=new Map(),updates=[];
  class ClockDate extends Date {static now(){return now;}}
  const scope={Date:ClockDate,PA:{state:{}},setTimeout(fn,delay){const key=++id;timers.set(key,{at:now+Math.max(0,delay),fn});maxPending=Math.max(maxPending,timers.size);return key;},clearTimeout(key){timers.delete(key);},matchMedia:()=>({matches:reduced})};
  scope.window=scope;vm.createContext(scope);
  if(presentation)vm.runInContext(fs.readFileSync(new URL('dispatch-presentation.js',root),'utf8'),scope,{filename:'dispatch-presentation.js'});
  for(const [name,source]of sources)vm.runInContext(source,scope,{filename:name});
  const S=scope.PA.dispatchStream;
  async function advance(milliseconds){
    const end=now+milliseconds;
    for(let safety=0;safety<10000;safety++){
      await flush();const next=[...timers].filter(([,item])=>item.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];
      if(!next){now=end;await flush();return;}
      now=next[1].at;timers.delete(next[0]);next[1].fn();
    }
    assert.fail('Streaming timers must stay bounded');
  }
  return {scope,S,updates,timers,advance,get now(){return now;},get maxPending(){return maxPending;},start(kind='build',onUpdate,presentationToken){
    return S.start({kind,presentationToken,sourceText:'当前调度需求',onUpdate(){updates.push({at:now,snapshot:clone(S.viewSnapshot())});onUpdate?.();}});
  }};
}

test('waiting for real data creates no presentation clock, then actual content arrives in short batches',async()=>{
  const H=harness(),token=H.start('analyze'),initial=H.updates.length;
  assert.equal(H.scope.PA.dispatchPresentation,undefined);
  await H.advance(10000);assert.equal(H.updates.length,initial);assert.equal(H.timers.size,0);
  assert.equal(H.S.snapshot().percent,null);assert.deepEqual(clone(H.S.snapshot().visibleConditions),[]);
  const work=H.S.reveal(token,{conditions:rows,summary:{level:'L-Pro'}});
  await H.advance(40);assert.ok(H.S.snapshot().currentText);assert.ok(H.S.snapshot().visibleConditions.length<rows.length);
  await H.advance(7000);await work;H.S.complete(token);
  assert.deepEqual(clone(H.S.snapshot().visibleConditions),rows);assert.equal(H.timers.size,0);
  const count=H.updates.length;await H.advance(10000);assert.equal(H.updates.length,count,'There is no reading hold or countdown after completion');
});

test('one cancellable ticker produces at most one visible update per content batch',async()=>{
  const H=harness(),token=H.start(),work=H.S.reveal(token,{conditions:rows,compiled:model});
  await H.advance(8000);await work;
  const frames=H.updates.filter(item=>item.at>0),times=frames.map(item=>item.at);
  assert.ok(frames.length>32&&frames.length<=64);
  assert.equal(new Set(times).size,times.length,'No clock render precedes another render of the same stream frame');
  assert.ok(times.every((value,index)=>index===0||Math.abs(value-times[index-1]-64)<.01));
  assert.equal(H.maxPending,1);H.S.complete(token);assert.equal(H.timers.size,0);
});

test('conditions and complete existing equations emerge together without changing solver data',async()=>{
  const H=harness(),before=JSON.stringify(model),token=H.start();
  const work=H.S.reveal(token,{conditions:rows,compiled:model});
  await H.advance(8000);await work;
  const linked=H.updates.find(item=>item.snapshot.visibleFormulaIds.includes('Q1-DISPATCH')&&item.snapshot.visibleConditions.length<rows.length);
  assert.ok(linked,'The generator equation appears while the later conditions are still being narrated');
  const snap=H.S.snapshot();
  for(const [formulaId,conditionId]of [['Q1-DISPATCH','condition-1'],['Q1-ALARM','condition-2'],['CURTAILMENT','condition-3'],['MAX-OPEN','condition-4']]){
    assert.ok(snap.formulaLinks.some(item=>item.formulaId===formulaId&&item.conditionId===conditionId));
  }
  assert.deepEqual(clone(snap.visibleFormulaIds),['objective',...model.formulas.map(row=>row.id)]);
  assert.equal(JSON.stringify(model),before);assert.deepEqual(clone(snap.previewCompiled),model);
  for(const section of ['objective','constraints','variables']){
    const html=H.S.modelHTML(section);assert.match(html,/<math\b/);
    assert.equal((html.match(/<math\b/g)||[]).length,(html.match(/<\/math>/g)||[]).length);
    assert.doesNotMatch(html,/\\(?:min|sum|le)\b/);
  }
  H.S.complete(token);
});

test('display order only appends while canonical formula order and final solver data stay unchanged',async()=>{
  const H=harness(),canonical=['objective',...model.formulas.map(row=>row.id)],before=JSON.stringify(model),token=H.start();
  const work=H.S.reveal(token,{conditions:rows,compiled:model});await H.advance(8000);await work;
  let prior=[];
  for(const {snapshot} of H.updates){
    assert.deepEqual(snapshot.displayFormulaIds.slice(0,prior.length),prior,'A visible card never moves behind a later base equation');
    assert.deepEqual(snapshot.visibleFormulaIds,canonical.filter(id=>snapshot.visibleFormulaIds.includes(id)),'Canonical IDs retain compiler order');
    prior=snapshot.displayFormulaIds;
  }
  assert.notDeepEqual(prior,canonical,'Q1 exercises condition-linked equations that arrive before earlier canonical base equations');
  assert.deepEqual([...prior].sort(),[...canonical].sort());
  const complete=H.S.complete(token);
  assert.deepEqual(clone(complete.displayFormulaIds),prior);assert.deepEqual(clone(complete.visibleFormulaIds),canonical);
  assert.ok(Object.isFrozen(H.S.viewSnapshot().displayFormulaIds));assert.equal(JSON.stringify(model),before);
});

test('read-only view snapshots retain compiled and completed-row identity while mutable snapshots stay isolated',async()=>{
  const H=harness(),token=H.start(),work=H.S.reveal(token,{conditions:rows,compiled:model});
  await H.advance(2200);
  const first=H.S.viewSnapshot();assert.ok(first.visibleConditions.length>0);
  assert.equal(H.S.viewSnapshot(),first);assert.ok(Object.isFrozen(first.previewCompiled));
  assert.ok(Object.isFrozen(first.previewCompiled.formulas));assert.ok(Object.isFrozen(first.visibleConditions[0]));
  await H.advance(280);const second=H.S.viewSnapshot();
  assert.equal(second.previewCompiled,first.previewCompiled);assert.equal(second.visibleConditions[0],first.visibleConditions[0]);
  const mutable=H.S.snapshot();mutable.previewCompiled.objective='changed';mutable.visibleConditions[0].text='changed';
  assert.equal(H.S.viewSnapshot().previewCompiled.objective,model.objective);
  assert.equal(H.S.viewSnapshot().visibleConditions[0].text,rows[0].text);
  await H.advance(8000);await work;H.S.complete(token);assert.equal(H.timers.size,0);
});

test('existing equations are typeset once per run and have stable keys for DOM preservation',async()=>{
  const H=harness();let rendered=0;const actual=H.scope.PA.mathHTML;
  H.scope.PA.mathHTML=(...args)=>{rendered++;return actual(...args);};
  const token=H.start(),work=H.S.reveal(token,{conditions:rows,compiled:model});
  await H.advance(8000);await work;
  const first=['objective','constraints','variables'].map(section=>H.S.modelHTML(section)),count=rendered;
  assert.ok(count>0);
  for(let n=0;n<20;n++)for(const section of ['objective','constraints','variables'])H.S.modelHTML(section);
  assert.equal(rendered,count,'Unchanged mathematical cards are not repeatedly parsed');
  assert.match(first[0],/data-dispatch-formula="objective"/);assert.match(first[1],/data-dispatch-formula="Q1-DISPATCH"/);
  assert.match(first[2],/data-dispatch-variable=/);H.S.complete(token);
});

test('duplicate states and repeated stops are no-ops, and a stopped run cannot update a fresh run',async()=>{
  const H=harness(),token=H.start();
  H.S.setPhase(token,{id:'conditions',label:'整理调度条件'});const count=H.updates.length;
  H.S.setPhase(token,{id:'conditions',label:'整理调度条件'});assert.equal(H.updates.length,count);
  const work=H.S.reveal(token,{conditions:rows,compiled:model});const stopped=assert.rejects(work,error=>error.code==='DISPATCH_STREAM_CANCELLED');
  await H.advance(100);H.S.cancel();H.S.cancel();await stopped;assert.equal(H.timers.size,0);
  const afterStop=H.updates.length;await H.advance(20000);assert.equal(H.updates.length,afterStop);
  H.S.configure({enabled:false});const next=H.start('analyze');
  await H.S.reveal(next,{conditions:[{id:'new',text:'使用新任务的条件。',objects:[]}]});H.S.complete(next);
  assert.deepEqual(clone(H.S.snapshot().visibleConditions),[{id:'new',text:'使用新任务的条件。',objects:[]}]);assert.equal(H.timers.size,0);
});

test('a rendering exception retires the stream and timer before a clean retry',async()=>{
  const H=harness(),error=Error('render failed');let fail=true;
  const token=H.start('build',()=>{if(fail&&H.S.viewSnapshot().currentText)throw error;});
  const work=H.S.reveal(token,{conditions:rows,compiled:model}),rejection=assert.rejects(work,value=>value===error);
  await H.advance(500);await rejection;assert.equal(H.timers.size,0);assert.equal(H.S.snapshot().status,'cancelled');
  fail=false;H.S.configure({enabled:false});const next=H.start();
  await H.S.reveal(next,{conditions:rows,compiled:model});H.S.complete(next);
  assert.equal(H.S.snapshot().status,'complete');assert.equal(H.timers.size,0);
});

test('only the waiting indicator pulses, the streaming cursor stays steady and new cards enter once',async()=>{
  const H=harness(),token=H.start('analyze'),before=H.S.statusHTML();
  const work=H.S.reveal(token,{conditions:rows});await H.advance(100);
  assert.match(before,/ds-thinking/);assert.doesNotMatch(H.S.statusHTML(),/ds-thinking/);assert.doesNotMatch(H.S.conversationHTML(),/--ds-elapsed|animation-delay/);
  const css=fs.readFileSync(new URL('dispatch-stream.css',root),'utf8');
  assert.doesNotMatch(css,/ds-sheen|ds-breathe/);
  assert.match(css,/\.ds-conversation[^{}]+\{animation:none\}/);
  await H.advance(7000);await work;H.S.complete(token);
  assert.doesNotMatch(H.S.statusHTML(),/ds-thinking|ds-cursor/);assert.equal(H.timers.size,0);
});

test('real service latency does not change the size or cadence of the content batches',async()=>{
  async function measure(delay,conditions){
    const H=harness({presentation:true}),clock=H.scope.PA.dispatchPresentation,stage=clock.begin('model');
    const token=H.start('build',null,stage);
    await H.advance(delay);assert.equal(H.timers.size,0);
    const work=H.S.reveal(token,{conditions,compiled:model});
    assert.ok(H.S.viewSnapshot().currentText.length>0,'The first real content is visible immediately');
    await H.advance(20000);await work;H.S.complete(token);clock.finish(stage);
    const frames=H.updates.filter(item=>item.snapshot.status==='revealing');
    assert.equal(H.timers.size,0);assert.equal(H.maxPending,1);
    return frames.map(frame=>frame.at-delay);
  }
  const short=await measure(0,rows);
  assert.deepEqual(await measure(21000,rows),short);
  const longer=await measure(0,rows.map(row=>({...row,text:row.text.repeat(6)})));
  assert.ok(short.length>4 && short.at(-1)>=2500 && short.at(-1)<=4100);
  assert.ok(longer.at(-1)>short.at(-1) && longer.at(-1)<20000);
});

test('cancel during streamed content cleans pending work and prevents stale output',async()=>{
  const H=harness({presentation:true}),clock=H.scope.PA.dispatchPresentation,stage=clock.begin('model');
  const token=H.start('build',null,stage),work=H.S.reveal(token,{conditions:rows,compiled:model});
  const rejected=assert.rejects(work,error=>error.name==='AbortError');
  await H.advance(40);clock.cancel();H.S.cancel();await rejected;
  assert.equal(H.timers.size,0);const count=H.updates.length;await H.advance(30000);assert.equal(H.updates.length,count);
  const next=clock.begin('request'),fresh=H.start('analyze',null,next);
  await H.S.reveal(fresh,{conditions:[{id:'fresh',text:'新的运行要求。',objects:[]}]});
  H.S.complete(fresh);clock.finish(next);
  assert.equal(H.S.snapshot().visibleConditions[0].id,'fresh');assert.equal(H.timers.size,0);
});

test('local thinking uses only the remainder of the initial interval and can be cancelled',async()=>{
  const H=harness(),token=H.start('analyze');
  await H.advance(420);
  const work=H.S.reveal(token,{conditions:rows,localPreview:true});
  await H.advance(470);
  assert.equal(H.S.viewSnapshot().status,'running');
  await H.advance(10);
  assert.ok(H.S.viewSnapshot().currentText);
  assert.doesNotMatch(H.S.statusHTML(),/ds-thinking/);
  const stopped=assert.rejects(work,error=>error.name==='AbortError');
  H.S.cancel();await stopped;assert.equal(H.timers.size,0);
  const next=H.start('analyze');
  await H.advance(2100);
  const complete=H.S.reveal(next,{conditions:rows,localPreview:true});
  assert.ok(H.S.viewSnapshot().currentText);
  await H.advance(8000);await complete;H.S.complete(next);
});

test('the shared queue keeps foreground updates in small reading-sized batches and stops all pending work',async()=>{
  const H=harness(),frames=[],other=[];
  const a=H.S.playText(140,count=>frames.push({count,at:H.now}));
  const b=H.S.playText(84,count=>other.push(count));
  assert.equal(H.maxPending,1);
  await H.advance(6000);await Promise.all([a,b]);
  const elapsed=frames.at(-1).at/1000;
  assert.ok(140/elapsed>=30 && 140/elapsed<=45);
  assert.ok(frames.every((frame,i)=>i===0 || (frame.count>frames[i-1].count && frame.count-frames[i-1].count<=4)));
  assert.equal(other.at(-1),84);assert.equal(H.timers.size,0);
});
