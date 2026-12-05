/** Diagnostics lifecycle and metric semantics; no browser is launched. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const source=fs.readFileSync(new URL('../app/dispatch-diagnostics.js',import.meta.url),'utf8');
const clone=value=>JSON.parse(JSON.stringify(value));

function harness({search='?diagnostics=1',supported=['longtask','layout-shift'],observers=true,readyState='complete'}={}) {
  let time=0,nextFrame=0;
  const callbacks=new Map(),mutationObservers=[],performanceObservers=[],listeners=new Map(),windowListeners=new Map(),elements=new Map();
  const calls={created:[],appended:[],rects:0,cancelled:[],download:null,blob:null,revoked:[],network:0};
  function node(tag='div',id='',children=[]) {
    const element={nodeType:1,localName:tag,id,children,dataset:{},textContent:'',value:'',disabled:false,rect:{x:0,y:0,width:400,height:200},events:new Map(),attributes:{}};
    element.querySelectorAll=selector=>selector==='*'?element.children.flatMap(child=>[child,...child.querySelectorAll('*')]):[];
    element.querySelector=selector=>{
      if(selector.startsWith('#'))return elements.get(selector.slice(1))||null;
      const action=selector.match(/^\[data-diagnostics-action="(\w+)"\]$/)?.[1];
      return action?elements.get('action:'+action)||null:null;
    };
    element.setAttribute=(name,value)=>{element.attributes[name]=value;};
    element.addEventListener=(name,callback)=>element.events.set(name,callback);
    element.getBoundingClientRect=()=>{calls.rects++;return {...element.rect};};
    element.click=()=>{calls.download={href:element.href,filename:element.download};};
    Object.defineProperty(element,'innerHTML',{set(html){
      element.html=html;
      for(const match of html.matchAll(/\bid="([^"]+)"/g))elements.set(match[1],node('div',match[1]));
      for(const match of html.matchAll(/data-diagnostics-action="(\w+)"/g)){
        const action=node('button');action.dataset.diagnosticsAction=match[1];elements.set('action:'+match[1],action);
      }
    },get(){return element.html||'';}});
    return element;
  }
  const view=node('main','view'),input=node('textarea','dispatch-message'),composer=node(),panels=[node('section'),node('section')];
  elements.set('view',view);elements.set('dispatch-message',input);
  const addListener=(registry,name,callback)=>{if(!registry.has(name))registry.set(name,new Set());registry.get(name).add(callback);};
  const document={
    readyState,visibilityState:'visible',body:{appendChild(element){calls.appended.push(element);elements.set(element.id,element);}},
    createElement(tag){calls.created.push(tag);return node(tag);},
    getElementById(id){return elements.get(id)||null;},
    querySelector(selector){return selector==='#view .dw-composer-wrap'?composer:null;},
    querySelectorAll(selector){return selector==='#view .dw-panel'?panels:[];},
    addEventListener(name,callback){addListener(listeners,name,callback);},
    removeEventListener(name,callback){listeners.get(name)?.delete(callback);}
  };
  class MutationObserver {
    constructor(callback){this.callback=callback;this.records=[];this.connected=false;mutationObservers.push(this);}
    observe(target,options){this.target=target;this.options=options;this.connected=true;}
    takeRecords(){const value=this.records;this.records=[];return value;}
    disconnect(){this.connected=false;}
    deliver(records){if(this.connected)this.callback(records);}
  }
  class PerformanceObserver {
    static supportedEntryTypes=supported;
    constructor(callback){this.callback=callback;this.records=[];this.connected=false;performanceObservers.push(this);}
    observe(options){this.options=options;this.connected=true;}
    takeRecords(){const value=this.records;this.records=[];return value;}
    disconnect(){this.connected=false;}
    deliver(entries){if(this.connected)this.callback({getEntries:()=>entries});}
  }
  const PA={state:{page:'request',prompt:'private demand must not be captured',result:{data:42}},dispatch:{state:{status:'analyzing'}}};
  Object.defineProperty(PA,'dispatchPresentation',{get(){throw Error('Diagnostics must not depend on presentation timing');}});
  const window={document,location:{search,pathname:'/'},performance:{now:()=>time},PA,innerWidth:1440,innerHeight:900,devicePixelRatio:1.5,
    requestAnimationFrame(callback){const id=++nextFrame;callbacks.set(id,callback);return id;},
    cancelAnimationFrame(id){calls.cancelled.push(id);callbacks.delete(id);},
    addEventListener(name,callback){addListener(windowListeners,name,callback);},
    URL:{createObjectURL(blob){calls.blob=blob;return 'blob:diagnostics';},revokeObjectURL(url){calls.revoked.push(url);}},
    fetch(){calls.network++;throw Error('Diagnostics must not call the network');}
  };
  if(observers){window.MutationObserver=MutationObserver;window.PerformanceObserver=PerformanceObserver;}
  vm.runInNewContext(source,{window,URLSearchParams,Blob,Date,JSON},{filename:'dispatch-diagnostics.js'});
  const emit=(registry,name)=>{for(const callback of registry.get(name)||[])callback();};
  return {api:window.DaliPerformanceDiagnostics,window,document,PA,view,input,composer,panels,elements,calls,node,mutationObservers,performanceObservers,callbacks,listeners,
    setTime(value){time=value;},
    frame(value){time=value;const pending=[...callbacks];callbacks.clear();for(const [,callback] of pending)callback(value);},
    visibility(value){document.visibilityState=value;emit(listeners,'visibilitychange');},
    ready(){emit(listeners,'DOMContentLoaded');},
    pagehide(){emit(windowListeners,'pagehide');},
    click(action){const target=elements.get('action:'+action);elements.get('dispatch-diagnostics').events.get('click')({target:{closest:()=>target}});}
  };
}

test('ordinary visits do not touch DOM, PA, observers, RAF or event listeners',()=>{
  for(const search of ['','?diagnostics=0','?diagnostics=true','?performance=1']) {
    let touched=false;
    const fail=()=>{touched=true;throw Error('Normal visits must return before accessing runtime objects');};
    const window={location:{search}};
    for(const field of ['document','PA','PerformanceObserver','MutationObserver','requestAnimationFrame','addEventListener'])Object.defineProperty(window,field,{get:fail});
    vm.runInNewContext(source,{window,URLSearchParams});
    assert.equal(touched,false);assert.equal(window.DaliPerformanceDiagnostics,undefined);
  }
});

test('diagnostic mode mounts one collapsible panel but sampling starts only on user action',()=>{
  const env=harness();
  assert.deepEqual(env.calls.created,['aside']);assert.equal(env.calls.appended.length,1);
  assert.equal(env.calls.appended[0].id,'dispatch-diagnostics');assert.match(env.calls.appended[0].html,/<details>/);
  assert.equal(env.mutationObservers.length,0);assert.equal(env.performanceObservers.length,0);assert.equal(env.callbacks.size,0);
  assert.equal(env.elements.get('dispatch-diagnostics-status').textContent,'未开始');
  env.elements.get('dispatch-diagnostics-label').value='controlled comparison';env.click('start');
  assert.equal(env.api.snapshot().label,'controlled comparison');assert.equal(env.callbacks.size,1);
  assert.equal(env.elements.get('action:start').disabled,true);assert.equal(env.elements.get('action:stop').disabled,false);
  env.click('stop');assert.equal(env.callbacks.size,0);assert.equal(env.elements.get('action:export').disabled,false);
});

test('script can load before DOM and mounts once after DOM readiness',()=>{
  const env=harness({readyState:'loading'});assert.equal(env.calls.appended.length,0);
  env.ready();env.ready();assert.equal(env.calls.appended.length,1);assert.equal(env.callbacks.size,0);
});

test('content replacement counters cover whole view, MathML, SVG and input without forcing layout',()=>{
  const env=harness();env.api.start();
  const observer=env.mutationObservers[0];assert.equal(observer.target,env.view);
  assert.deepEqual(clone(observer.options),{childList:true,subtree:true});
  const content=()=>env.node('section','',[env.node('math','',[env.node('mi')]),env.node('svg','network-svg',[env.node('path')]),env.node('textarea','dispatch-message')]);
  const before=env.calls.rects;
  env.setTime(20);observer.deliver([{type:'childList',target:env.view,addedNodes:[content()],removedNodes:[content()]}]);
  assert.equal(env.calls.rects,before,'Mutation observation must not read bounding boxes');
  const report=env.api.snapshot(),c=report.counts;
  assert.equal(c.viewReplacements,1);assert.equal(c.addedElements,6);assert.equal(c.removedElements,6);
  assert.equal(c.formulaReplacements,1);assert.equal(c.svgReplacements,1);assert.equal(c.mapSvgReplacements,1);assert.equal(c.inputReplacements,1);
  assert.equal(report.series.mutations[0].phase,'request:analyzing');
  assert.notEqual(observer.target,env.elements.get('dispatch-diagnostics'),'Diagnostic UI is outside the observation root');
  env.api.stop();
});

test('geometry sampling is at most every 500 ms and reports real coordinate changes',()=>{
  const env=harness();env.api.start();assert.equal(env.calls.rects,4);
  env.frame(16);env.input.rect.y=8;env.frame(250);env.frame(499);assert.equal(env.calls.rects,4);
  env.frame(500);assert.equal(env.calls.rects,8);assert.equal(env.api.snapshot().counts.positionChanges,1);
  env.frame(999);assert.equal(env.calls.rects,8);
  env.composer.rect.width=390;env.frame(1000);
  const report=env.api.stop();assert.equal(env.calls.rects,12);assert.equal(report.counts.positionSamples,3);
  assert.equal(report.counts.positionChanges,2);assert.equal(report.counts.positionMaxDeltaPx,10);
  assert.deepEqual(report.series.positions.map(p=>p.atMs),[0,500,1000]);
});

test('render hooks, performance entries and frames retain phase attribution and metric definitions',()=>{
  const env=harness();env.api.start('equal timings');env.api.recordRender('full');
  env.frame(16);env.frame(32);env.frame(112);
  env.setTime(120);env.PA.state.page='model';env.PA.dispatch.state.status='building';env.api.recordRender('partial',{phase:'formulas'});
  const tasks=env.performanceObservers.find(item=>item.options.type==='longtask');
  const shifts=env.performanceObservers.find(item=>item.options.type==='layout-shift');
  tasks.deliver([{startTime:-20,duration:200},{startTime:30,duration:70},{startTime:130,duration:55}]);
  shifts.deliver([{startTime:140,value:.02,hadRecentInput:false},{startTime:150,value:.03,hadRecentInput:true}]);
  env.setTime(200);const report=env.api.stop();
  assert.equal(report.counts.renderCalls,2);assert.deepEqual(report.counts.renderKinds,{full:1,partial:1});
  assert.equal(report.phases['request:analyzing'].counts.renderCalls,1);assert.equal(report.phases['model:building'].counts.renderCalls,1);
  assert.equal(report.phases['request:analyzing'].durationMs,120);assert.equal(report.phases['model:building'].durationMs,80);
  assert.equal(report.counts.longTaskCount,2);assert.equal(report.counts.longTaskMs,125);assert.equal(report.counts.longTaskMaxMs,70);
  assert.equal(report.phases['request:analyzing'].counts.longTaskMs,70);assert.equal(report.phases['model:building'].counts.longTaskMs,55);
  assert.equal(report.counts.layoutShiftScore,.05);assert.equal(report.counts.layoutShiftNoRecentInput,.02);
  assert.equal(report.counts.frameCount,2);assert.equal(report.frameStatistics.meanIntervalMs,48);assert.equal(report.frameStatistics.p95IntervalMs,80);
  assert.equal(report.counts.framesOver50Ms,1);assert.equal(report.counts.estimatedMissedFrames,4);
  assert.match(report.definitions.estimatedMissedFrames,/not measured GPU frame drops/);
  assert.match(report.definitions.layoutShiftNoRecentInput,/not the Core Web Vitals CLS/);
  assert.equal(env.elements.get('dispatch-diagnostics-render-count').textContent,'2');
  assert.equal(env.elements.get('dispatch-diagnostics-view-replacements').textContent,'0');
  assert.match(env.elements.get('dispatch-diagnostics-phase').textContent,/动态建模/);
});

test('background visibility gaps are excluded from frame interval estimates',()=>{
  const env=harness();env.api.start();env.frame(16);env.frame(32);
  env.visibility('hidden');env.frame(5000);env.visibility('visible');env.frame(10000);env.frame(10016);
  const report=env.api.stop();assert.equal(report.counts.frameCount,2);assert.equal(report.counts.frameMaxMs,16);
  assert.equal(report.counts.estimatedMissedFrames,0);assert.equal(report.counts.visibilityBreaks,2);
});

test('layout shift attribution is bounded, separates content and diagnostics, and never reads text or layout',()=>{
  const env=harness();env.api.start();
  const observer=env.performanceObservers.find(item=>item.options.type==='layout-shift'),beforeRects=env.calls.rects;
  const forbidden=()=>{throw Error('Attribution must not read text, input or request layout');};
  function element({id='',tag='section',classes='',scope='view',connected=true}={}) {
    const node={nodeType:1,id,localName:tag,className:classes,isConnected:connected,closest:selector=>selector===(scope==='view'?'#view':'#dispatch-diagnostics')?{}:null,getBoundingClientRect:forbidden};
    for(const key of ['textContent','innerHTML','value'])Object.defineProperty(node,key,{get:forbidden});
    return node;
  }
  const content=element({id:'m'.repeat(100),tag:'SECTION'+'x'.repeat(50),classes:'ds-model ds-formula one two three four five six'});
  const diagnostic=element({id:'dispatch-diagnostics-status',tag:'span',classes:'diagnostic'});
  diagnostic.closest=selector=>selector==='#dispatch-diagnostics'?{}:null;
  const svg=element({tag:'svg',classes:{baseVal:'s'.repeat(200)},connected:false});
  const textNode={nodeType:3,parentElement:content};Object.defineProperty(textNode,'textContent',{get:forbidden});
  const previousRect={x:1.234,y:2,width:300,height:40,unexpected:'private data'},currentRect={x:4,y:5.678,width:Infinity,height:41};
  observer.deliver([{startTime:40,value:.01,hadRecentInput:false,sources:[content,diagnostic,svg,textNode,null,element({id:'must-not-be-recorded'})].map(node=>({node,previousRect,currentRect,secret:'never copy this'}))}]);
  const source=env.api.stop().series.layoutShifts[0].sources;
  assert.equal(source.length,5);assert.equal(env.calls.rects,beforeRects);
  assert.equal(source[0].id.length,80);assert.equal(source[0].tag.length,32);assert.equal(source[0].tag,source[0].tag.toLowerCase());
  assert.equal(source[0].className,'ds-model ds-formula one two three four');assert.equal(source[2].className.length,120);
  assert.equal(source[0].inView,true);assert.equal(source[0].inDiagnostics,false);
  assert.equal(source[1].inView,false);assert.equal(source[1].inDiagnostics,true);assert.equal(source[2].connected,false);
  assert.equal(source[3].nodeType,3);assert.equal(source[3].id,source[0].id);
  assert.equal(source[4].nodeType,null);assert.equal(source[4].inView,null);assert.equal(source[4].inDiagnostics,null);
  assert.deepEqual(source[0].previousRect,{x:1.23,y:2,width:300,height:40});
  assert.deepEqual(source[0].currentRect,{x:4,y:5.68,width:null,height:41});
  assert.doesNotMatch(JSON.stringify(source),/private data|never copy this|must-not-be-recorded/);
});

test('stopping flushes queued samples and disconnects all observers, RAF and visibility listener',()=>{
  const env=harness();env.api.start();
  const observer=env.mutationObservers[0],tasks=env.performanceObservers[0];
  observer.records.push({type:'childList',target:env.view,addedNodes:[env.node()],removedNodes:[env.node()]});
  tasks.records.push({startTime:20,duration:66});
  env.setTime(100);const report=env.api.stop();
  assert.equal(report.running,false);assert.equal(report.durationMs,100);assert.equal(report.counts.viewReplacements,1);assert.equal(report.counts.longTaskCount,1);
  assert.equal(env.callbacks.size,0);assert.equal(env.listeners.get('visibilitychange').size,0);
  assert.ok([...env.mutationObservers,...env.performanceObservers].every(item=>!item.connected));
  const before=JSON.stringify(report);env.api.recordRender('full');env.frame(5000);observer.deliver([]);env.visibility('hidden');
  assert.equal(JSON.stringify(env.api.snapshot()),before);
  assert.deepEqual(clone(env.api.stop()),clone(report),'Repeated stops are safe and preserve the finished sample');
});

test('reset and page exit clean up active samples; restarting does not mix histories',()=>{
  const env=harness();env.api.start('first');env.api.recordRender('full');env.click('reset');
  assert.deepEqual(clone(env.api.snapshot()),{schemaVersion:'dali.dispatch.performance.1',running:false,sample:null});
  assert.equal(env.callbacks.size,0);assert.equal(env.elements.get('action:export').disabled,true);
  env.setTime(500);env.api.start('second');assert.equal(env.api.snapshot().counts.renderCalls,0);
  env.api.recordRender('partial');env.setTime(600);env.pagehide();
  assert.equal(env.api.snapshot().durationMs,100);assert.deepEqual(env.api.snapshot().counts.renderKinds,{partial:1});assert.equal(env.callbacks.size,0);
});

test('unsupported measurement APIs are explicitly marked and never reported as supported zeroes',()=>{
  const env=harness({observers:false});env.api.start();env.frame(16);env.frame(32);
  const report=env.api.stop();assert.deepEqual(report.capabilities,{longTask:false,layoutShift:false,mutationObserver:false,animationFrame:true});
  assert.equal(env.elements.get('dispatch-diagnostics-longtask-count').textContent,'不支持');
  assert.equal(env.elements.get('dispatch-diagnostics-layout-shift').textContent,'不支持');
  assert.equal(report.counts.frameCount,1);
});

test('export contains local measurement series, never application data, and does not change PA state',async()=>{
  const env=harness(),original=JSON.stringify(env.PA);env.api.start('before / phase');env.api.recordRender('full');env.frame(16);env.frame(32);env.api.stop();
  const report=env.api.exportJSON(),downloaded=JSON.parse(await env.calls.blob.text());
  assert.deepEqual(downloaded,clone(report));assert.equal(downloaded.schemaVersion,'dali.dispatch.performance.1');
  assert.equal(downloaded.series.renders.length,1);assert.equal(downloaded.series.frameIntervals.length,1);
  assert.match(env.calls.download.filename,/^Dali-V1\.0-performance-before---phase\.json$/);
  assert.deepEqual(env.calls.revoked,['blob:diagnostics']);assert.equal(env.calls.network,0);
  assert.equal(JSON.stringify(env.PA),original);assert.doesNotMatch(JSON.stringify(downloaded),/private demand|"data":42/);
});
