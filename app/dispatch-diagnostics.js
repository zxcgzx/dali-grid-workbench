/* Opt-in, local-only instrumentation. Normal visits allocate no UI or observers. */
(function (g) {
  'use strict';
  if (!g.location?.search || new URLSearchParams(g.location.search).get('diagnostics') !== '1') return;

  const LIMIT=24000,POSITION_INTERVAL=500,FRAME_BUDGET=1000/60;
  const seriesNames=['longTasks','layoutShifts','frameIntervals','mutations','positions','renders'];
  const phaseNames={request:'需求识别',model:'动态建模',solve:'方案计算',result:'结果分析'};
  const statusNames={idle:'待操作',analyzing:'识别中',parsed:'已识别',building:'建模中',ready:'模型就绪',running:'计算中',complete:'已完成',cancelled:'已停止',error:'需处理'};
  let running=false,sample=null,raf=null,mutation=null,observers=[],lastFrame=null,lastPositionAt=-Infinity,lastPositions={},lastUIAt=-Infinity,panel=null;
  const now=()=>g.performance.now();
  const clean=value=>String(value ?? '').slice(0,120);
  const round=value=>Math.round(value*100)/100;
  const emptyCounts=()=>({renderCalls:0,renderKinds:{},mutationBatches:0,viewReplacements:0,addedElements:0,removedElements:0,formulaAdded:0,formulaRemoved:0,formulaReplacements:0,svgAdded:0,svgRemoved:0,svgReplacements:0,mapSvgReplacements:0,inputReplacements:0,longTaskCount:0,longTaskMs:0,longTaskMaxMs:0,layoutShiftCount:0,layoutShiftScore:0,layoutShiftNoRecentInput:0,frameCount:0,frameTotalMs:0,frameMaxMs:0,framesOver50Ms:0,estimatedMissedFrames:0,visibilityBreaks:0,positionSamples:0,positionChanges:0,positionMaxDeltaPx:0,mutationObserverMs:0,positionMeasureMs:0});
  function phase() {
    const P=g.PA,page=P?.state?.page || 'unknown',state=P?.dispatch?.state;
    const stage=page,status=state?.status || 'idle';
    return {key:stage+':'+status,stage,status,page,label:(phaseNames[stage] || stage)+' / '+(statusNames[status] || status)};
  }
  function append(name,value) {
    if(sample.series[name].length<LIMIT)sample.series[name].push(value);
    else sample.truncated[name]++;
  }
  function currentPhase(at=now()) {
    const value=phase(),previous=sample.phaseTimeline.at(-1);
    if(!previous || previous.key!==value.key || previous.page!==value.page) {
      sample.phaseTimeline.push({...value,atMs:round(at-sample.startedPerformanceMs)});
      if(!sample.phases[value.key])sample.phases[value.key]={...value,counts:emptyCounts()};
    }
    return value.key;
  }
  function phaseAt(startTime) {
    const relative=startTime-sample.startedPerformanceMs;
    return [...sample.phaseTimeline].reverse().find(item=>item.atMs<=relative)?.key || sample.phaseTimeline[0]?.key;
  }
  function add(name,value=1,key=currentPhase()) {
    sample.counts[name]+=value;
    if(sample.phases[key])sample.phases[key].counts[name]+=value;
  }
  function maximum(name,value,key=currentPhase()) {
    sample.counts[name]=Math.max(sample.counts[name],value);
    if(sample.phases[key])sample.phases[key].counts[name]=Math.max(sample.phases[key].counts[name],value);
  }
  function nodeCounts(nodes) {
    const counts={elements:0,math:0,svg:0,mapSvg:0,input:0};
    for(const node of nodes) {
      if(node.nodeType!==1)continue;
      const elements=[node,...node.querySelectorAll('*')];
      for(const element of elements) {
        counts.elements++;
        const tag=element.localName?.toLowerCase() || element.tagName?.toLowerCase();
        if(tag==='math')counts.math++;
        if(tag==='svg'){counts.svg++;if(element.id==='network-svg')counts.mapSvg++;}
        if(element.id==='dispatch-message')counts.input++;
      }
    }
    return counts;
  }
  function onMutations(records) {
    if(!running || !records.length)return;
    const start=now(),key=currentPhase(start),view=g.document.getElementById('view');
    const counts={addedElements:0,removedElements:0,formulaAdded:0,formulaRemoved:0,svgAdded:0,svgRemoved:0,viewReplacements:0};
    let mapAdded=0,mapRemoved=0,inputAdded=0,inputRemoved=0;
    for(const record of records) {
      if(record.type!=='childList')continue;
      const added=nodeCounts(record.addedNodes),removed=nodeCounts(record.removedNodes);
      counts.addedElements+=added.elements;counts.removedElements+=removed.elements;
      counts.formulaAdded+=added.math;counts.formulaRemoved+=removed.math;
      counts.svgAdded+=added.svg;counts.svgRemoved+=removed.svg;
      mapAdded+=added.mapSvg;mapRemoved+=removed.mapSvg;inputAdded+=added.input;inputRemoved+=removed.input;
      if(record.target===view && record.addedNodes.length && record.removedNodes.length)counts.viewReplacements++;
    }
    counts.formulaReplacements=Math.min(counts.formulaAdded,counts.formulaRemoved);
    counts.svgReplacements=Math.min(counts.svgAdded,counts.svgRemoved);
    counts.mapSvgReplacements=Math.min(mapAdded,mapRemoved);counts.inputReplacements=Math.min(inputAdded,inputRemoved);
    add('mutationBatches',1,key);for(const [name,value] of Object.entries(counts))add(name,value,key);
    append('mutations',{atMs:round(start-sample.startedPerformanceMs),phase:key,...counts});
    add('mutationObserverMs',Math.max(0,now()-start),key);
  }
  function layoutSources(entry) {
    const sources=entry.sources || [],output=[];
    const label=(value,limit)=>typeof value==='string'?value.replace(/[\u0000-\u001f\u007f]/g,'').slice(0,limit):'';
    const rect=value=>value?Object.fromEntries(['x','y','width','height'].map(key=>[key,Number.isFinite(value[key])?round(value[key]):null])):null;
    for(let index=0;index<Math.min(5,sources.length);index++) {
      const source=sources[index],node=source.node,element=node?.nodeType===1?node:node?.parentElement;
      const classes=typeof element?.className==='string'?element.className:element?.className?.baseVal;
      output.push({
        nodeType:Number.isInteger(node?.nodeType)?node.nodeType:null,
        tag:label(element?.localName || element?.tagName,32).toLowerCase(),
        id:label(element?.id,80),
        className:label(classes,512).trim().split(/\s+/).slice(0,6).join(' ').slice(0,120),
        connected:typeof element?.isConnected==='boolean'?element.isConnected:null,
        inView:element?!!element.closest?.('#view'):null,
        inDiagnostics:element?!!element.closest?.('#dispatch-diagnostics'):null,
        // These rectangles are supplied by the browser entry. Do not query
        // layout or copy node text, form values, attributes or HTML here.
        previousRect:rect(source.previousRect),currentRect:rect(source.currentRect)
      });
    }
    return output;
  }
  function onPerformance(type,entries) {
    if(!running)return;
    for(const entry of entries) {
      if(entry.startTime<sample.startedPerformanceMs)continue;
      const key=phaseAt(entry.startTime) || currentPhase(),atMs=round(entry.startTime-sample.startedPerformanceMs);
      if(type==='longtask') {
        const duration=Number(entry.duration);if(!Number.isFinite(duration))continue;
        add('longTaskCount',1,key);add('longTaskMs',duration,key);maximum('longTaskMaxMs',duration,key);
        append('longTasks',{atMs,durationMs:round(duration),phase:key});
      } else {
        const value=Number(entry.value);if(!Number.isFinite(value))continue;
        add('layoutShiftCount',1,key);add('layoutShiftScore',value,key);
        if(!entry.hadRecentInput)add('layoutShiftNoRecentInput',value,key);
        append('layoutShifts',{atMs,value,hadRecentInput:!!entry.hadRecentInput,phase:key,sources:layoutSources(entry)});
      }
    }
  }
  function observePerformance(type) {
    if(typeof g.PerformanceObserver!=='function')return false;
    if(Array.isArray(g.PerformanceObserver.supportedEntryTypes) && !g.PerformanceObserver.supportedEntryTypes.includes(type))return false;
    try {
      const observer=new g.PerformanceObserver(list=>onPerformance(type,list.getEntries()));
      observer.observe({type,buffered:false});observers.push({type,observer});return true;
    } catch {return false;}
  }
  function measurePositions(at) {
    if(at-lastPositionAt<POSITION_INTERVAL)return;
    const started=now(),key=currentPhase(at);lastPositionAt=at;
    const panels=[...g.document.querySelectorAll('#view .dw-panel')].slice(0,2);
    const targets={input:g.document.getElementById('dispatch-message'),composer:g.document.querySelector('#view .dw-composer-wrap'),leftPanel:panels[0],rightPanel:panels[1]};
    const values={};
    for(const [name,node] of Object.entries(targets)) {
      if(!node)continue;
      const r=node.getBoundingClientRect(),value={x:round(r.x),y:round(r.y),width:round(r.width),height:round(r.height)};
      values[name]=value;const old=lastPositions[name];
      if(old) {
        const delta=Math.max(...Object.keys(value).map(field=>Math.abs(value[field]-old[field])));
        if(delta>.5){add('positionChanges',1,key);maximum('positionMaxDeltaPx',delta,key);}
      }
    }
    lastPositions=values;add('positionSamples',1,key);
    append('positions',{atMs:round(at-sample.startedPerformanceMs),phase:key,rects:values});
    add('positionMeasureMs',Math.max(0,now()-started),key);
  }
  function onFrame(at) {
    raf=null;if(!running)return;
    const key=currentPhase(at);
    if(g.document.visibilityState!=='hidden') {
      if(lastFrame!==null) {
        const interval=at-lastFrame;
        if(interval>0) {
          const missed=Math.max(0,Math.round(interval/FRAME_BUDGET)-1);
          add('frameCount',1,key);add('frameTotalMs',interval,key);maximum('frameMaxMs',interval,key);
          if(interval>50)add('framesOver50Ms',1,key);add('estimatedMissedFrames',missed,key);
          append('frameIntervals',{atMs:round(at-sample.startedPerformanceMs),intervalMs:round(interval),estimatedMissedFrames:missed,phase:key});
        }
      }
      lastFrame=at;measurePositions(at);
    } else lastFrame=null;
    if(at-lastUIAt>=POSITION_INTERVAL){lastUIAt=at;updatePanel();}
    raf=g.requestAnimationFrame(onFrame);
  }
  function onVisibility() {
    if(!running)return;
    lastFrame=null;add('visibilityBreaks');
  }
  function recordRender(kind='full',metadata={}) {
    if(!running)return;
    const at=now(),key=currentPhase(at),name=clean(kind).replace(/[^a-zA-Z0-9_-]/g,'').slice(0,32)||'unknown';
    add('renderCalls',1,key);sample.counts.renderKinds[name]=(sample.counts.renderKinds[name]||0)+1;
    const phaseCounts=sample.phases[key].counts;phaseCounts.renderKinds[name]=(phaseCounts.renderKinds[name]||0)+1;
    append('renders',{atMs:round(at-sample.startedPerformanceMs),phase:key,kind:name,...(metadata.phase?{renderPhase:clean(metadata.phase)}:{})});
  }
  function start(label) {
    if(running)return snapshot();
    const at=now();sample={schemaVersion:'dali.dispatch.performance.1',label:clean(label ?? g.document.getElementById('dispatch-diagnostics-label')?.value),startedAt:new Date().toISOString(),endedAt:null,startedPerformanceMs:at,endedPerformanceMs:null,viewport:{width:g.innerWidth,height:g.innerHeight,devicePixelRatio:g.devicePixelRatio || 1},path:g.location.pathname,counts:emptyCounts(),capabilities:{},phaseTimeline:[],phases:{},series:Object.fromEntries(seriesNames.map(name=>[name,[]])),truncated:Object.fromEntries(seriesNames.map(name=>[name,0]))};
    running=true;lastFrame=null;lastPositions={};lastPositionAt=-Infinity;lastUIAt=-Infinity;currentPhase(at);
    sample.capabilities.longTask=observePerformance('longtask');sample.capabilities.layoutShift=observePerformance('layout-shift');
    const view=g.document.getElementById('view');sample.capabilities.mutationObserver=!!view&&typeof g.MutationObserver==='function';
    if(sample.capabilities.mutationObserver){mutation=new g.MutationObserver(onMutations);mutation.observe(view,{childList:true,subtree:true});}
    sample.capabilities.animationFrame=typeof g.requestAnimationFrame==='function';
    g.document.addEventListener('visibilitychange',onVisibility);
    measurePositions(at);if(sample.capabilities.animationFrame)raf=g.requestAnimationFrame(onFrame);
    updatePanel();return snapshot();
  }
  function stop() {
    if(!running)return snapshot();
    if(mutation){onMutations(mutation.takeRecords());mutation.disconnect();mutation=null;}
    for(const {type,observer} of observers){onPerformance(type,observer.takeRecords());observer.disconnect();}observers=[];
    sample.endedPerformanceMs=now();sample.endedAt=new Date().toISOString();running=false;
    if(raf!==null)g.cancelAnimationFrame(raf);raf=null;lastFrame=null;
    g.document.removeEventListener('visibilitychange',onVisibility);updatePanel();return snapshot();
  }
  function reset() {stop();sample=null;lastPositions={};updatePanel();return null;}
  function percentile(values,fraction) {
    if(!values.length)return null;
    const ordered=values.slice().sort((a,b)=>a-b);return ordered[Math.max(0,Math.ceil(ordered.length*fraction)-1)];
  }
  function snapshot() {
    if(!sample)return {schemaVersion:'dali.dispatch.performance.1',running:false,sample:null};
    const end=running?now():sample.endedPerformanceMs,result=JSON.parse(JSON.stringify(sample));
    delete result.startedPerformanceMs;delete result.endedPerformanceMs;
    result.running=running;result.durationMs=round(end-sample.startedPerformanceMs);
    result.frameStatistics={assumedRefreshHz:60,meanIntervalMs:sample.counts.frameCount?round(sample.counts.frameTotalMs/sample.counts.frameCount):null,p95IntervalMs:percentile(sample.series.frameIntervals.map(item=>item.intervalMs),.95),retainedIntervalCount:sample.series.frameIntervals.length,truncatedIntervalCount:sample.truncated.frameIntervals,maxIntervalMs:round(sample.counts.frameMaxMs),estimatedMissedFrames:sample.counts.estimatedMissedFrames};
    for(const entry of Object.values(result.phases))entry.durationMs=0;
    result.phaseTimeline.forEach((entry,index)=>{result.phases[entry.key].durationMs+=round((result.phaseTimeline[index+1]?.atMs ?? result.durationMs)-entry.atMs);});
    result.definitions={viewReplacements:'A childList mutation on #view containing both added and removed direct children.',formulaReplacements:'Minimum of added/removed MathML roots within each mutation delivery; a replacement estimate, not identity matching.',svgReplacements:'Minimum of added/removed SVG roots within each mutation delivery; includes icon SVGs. mapSvgReplacements counts #network-svg separately.',estimatedMissedFrames:'Estimated missed 60 Hz frame opportunities from requestAnimationFrame intervals; not measured GPU frame drops.',layoutShiftNoRecentInput:'Sum of layout-shift values without recent input during sampling; not the Core Web Vitals CLS session-window metric.',positions:'Input, composer and two workflow panel rectangles, sampled no more often than every 500 ms. Changes over 0.5 CSS px count.',scope:'Instrumentation is local and opt-in. It reads no prompt, model data or personal comments, writes no PA state, and sends no network request.',overhead:'Mutation traversal and rectangle measurement time are reported. Instrumentation has measurement overhead; compare equal scenarios, viewport and visibility.'};
    result.definitions.layoutShiftSources='At most 5 browser-attributed sources with bounded element tag/id/classes, original nodeType and supplied rectangles. No text or form value is read. Container membership and connected state are sampled at observer delivery, not reconstructed for detached nodes. Missing nodes have null membership. Source rectangles do not trigger layout measurement.';
    return result;
  }
  function exportJSON() {
    if(!sample)return;
    const report=snapshot(),blob=new Blob([JSON.stringify(report,null,2)],{type:'application/json'}),url=g.URL.createObjectURL(blob);
    const link=g.document.createElement('a');link.href=url;link.download='Dali-V1.0-performance-'+(sample.label.replace(/[^\p{L}\p{N}_-]/gu,'-').slice(0,32)||'sample')+'.json';link.click();g.URL.revokeObjectURL(url);
    return report;
  }
  const statusText=()=>!sample?'未开始':(running?'采样中':'已停止')+' · '+round(((running?now():sample.endedPerformanceMs)-sample.startedPerformanceMs)/1000)+' 秒';
  function updatePanel() {
    if(!panel)return;
    const set=(id,value)=>{const node=panel.querySelector('#'+id);if(node)node.textContent=String(value);};
    const counts=sample?.counts || emptyCounts();set('dispatch-diagnostics-status',statusText());
    set('dispatch-diagnostics-phase',running?phase().label:sample?.phaseTimeline.at(-1)?.label || '—');
    const fields={renderCalls:'render-count',viewReplacements:'view-replacements',inputReplacements:'input-replacements',formulaReplacements:'formula-replacements',svgReplacements:'svg-replacements',mapSvgReplacements:'map-replacements',addedElements:'added-elements',positionChanges:'position-changes',longTaskCount:'longtask-count',estimatedMissedFrames:'missed-estimate'};
    for(const [field,id] of Object.entries(fields))set('dispatch-diagnostics-'+id,field==='longTaskCount'&&sample&&!sample.capabilities.longTask?'不支持':counts[field]);
    set('dispatch-diagnostics-longtask-ms',round(counts.longTaskMs));set('dispatch-diagnostics-frame-max',round(counts.frameMaxMs));
    set('dispatch-diagnostics-layout-shift',sample&&!sample.capabilities.layoutShift?'不支持':counts.layoutShiftNoRecentInput.toFixed(5));
    set('dispatch-diagnostics-compact','渲染 '+counts.renderCalls+' · 长任务 '+counts.longTaskCount);
    panel.querySelector('[data-diagnostics-action="start"]').disabled=running;
    panel.querySelector('[data-diagnostics-action="stop"]').disabled=!running;
    panel.querySelector('[data-diagnostics-action="export"]').disabled=!sample;
    panel.querySelector('#dispatch-diagnostics-label').disabled=running;
    panel.dataset.running=String(running);
  }
  function mount() {
    if(panel)return;
    panel=g.document.createElement('aside');panel.id='dispatch-diagnostics';panel.setAttribute('aria-label','性能诊断');
    const rows=[['渲染调用','render-count'],['主视图替换','view-replacements'],['输入框替换','input-replacements'],['公式替换估算','formula-replacements'],['SVG 替换估算','svg-replacements'],['地图 SVG 替换','map-replacements'],['新增内容元素','added-elements'],['位置变化','position-changes'],['长任务数量','longtask-count'],['长任务累计 / ms','longtask-ms'],['最大帧间隔 / ms','frame-max'],['延迟帧估算（60Hz）','missed-estimate'],['布局偏移累计','layout-shift']];
    panel.innerHTML='<header><strong>性能诊断</strong><span id="dispatch-diagnostics-status">未开始</span></header><div class="dd-actions"><button type="button" data-diagnostics-action="start">开始采样</button><button type="button" data-diagnostics-action="stop" disabled>停止采样</button></div><details><summary>详细统计 <span id="dispatch-diagnostics-compact"></span></summary><label class="dd-label">对照标签<input id="dispatch-diagnostics-label" maxlength="120" placeholder="例如：相同时序下的局部更新"></label><p class="dd-phase" id="dispatch-diagnostics-phase">—</p><dl>'+rows.map(([label,id])=>'<div><dt>'+label+'</dt><dd id="dispatch-diagnostics-'+id+'">0</dd></div>').join('')+'</dl><p class="dd-note">帧间隔仅用于估算，不代表实际 GPU 掉帧。采样只保存在当前页面。</p><div class="dd-actions"><button type="button" data-diagnostics-action="reset">重置记录</button><button type="button" data-diagnostics-action="export" disabled>导出诊断 JSON</button></div></details>';
    panel.addEventListener('click',event=>{const action=event.target.closest('[data-diagnostics-action]')?.dataset.diagnosticsAction;if(action==='start')start();else if(action==='stop')stop();else if(action==='reset')reset();else if(action==='export')exportJSON();});
    g.document.body.appendChild(panel);updatePanel();
  }
  g.DaliPerformanceDiagnostics=Object.freeze({start,stop,reset,snapshot,exportJSON,recordRender});
  if(g.document.readyState==='loading')g.document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
  g.addEventListener('pagehide',stop);
})(window);
