/* Presentation of actual parsed/compiled data. This module never solves a model. */
(function (P, g) {
  'use strict';
  const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
  const freeze = value => {
    if(value&&typeof value==='object'&&!Object.isFrozen(value)){for(const entry of Object.values(value))freeze(entry);Object.freeze(value);}
    return value;
  };
  const h = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const batchMs = 64;
  const options = {enabled:true, frameMs:batchMs};
  const now = () => g.performance?.now?.() ?? Date.now();
  const definitionIds = new Set(['LOSS-PROXY','CURTAILMENT']);
  let sequence = 0, active = null;
  const empty = () => ({status:'idle',runId:sequence,kind:'',phase:'',label:'',sourceText:'',visibleConditions:[],currentText:'',currentCondition:null,summary:null,previewCompiled:null,visibleFormulaCount:0,visibleFormulaIds:[],displayFormulaIds:[],activeFormulaIds:[],formulaLinks:[],formulaCount:0,visibleVariableCount:0,variableCount:0,suggestedSection:'objective',sectionHint:'objective',percent:null});
  let state = empty(), view = null;
  function interrupted() {
    const error = new Error('本轮建模输出已停止。');
    error.name = 'AbortError'; error.code = 'DISPATCH_STREAM_CANCELLED'; return error;
  }
  function assert(token) {
    if (!active || active.token !== token || state.status === 'cancelled') throw interrupted();
    return true;
  }
  function viewSnapshot() {
    if(!view)view=Object.freeze({...state,
      visibleConditions:Object.freeze([...state.visibleConditions]),
      visibleFormulaIds:Object.freeze([...state.visibleFormulaIds]),
      displayFormulaIds:Object.freeze([...state.displayFormulaIds]),
      activeFormulaIds:Object.freeze([...state.activeFormulaIds]),
      formulaLinks:Object.freeze([...state.formulaLinks]),
      currentCondition:state.currentCondition?Object.freeze({...state.currentCondition}):null,
      isActive:['running','revealing'].includes(state.status),hasCompiled:!!state.previewCompiled});
    return view;
  }
  // Consumers that need a mutable copy retain the original API. Rendering uses
  // viewSnapshot(), whose compiled model and completed conditions stay stable.
  function snapshot() {return clone(viewSnapshot());}
  function visibleChanged(run) {
    if(active!==run)return false;
    const key=JSON.stringify([state.status,state.phase,state.label,state.percent,!!state.previewCompiled,
      state.visibleConditions.length,state.currentCondition?.id,state.currentText,state.visibleFormulaIds,state.displayFormulaIds,
      state.activeFormulaIds,state.visibleVariableCount,state.suggestedSection]);
    if(key===run.visibleKey)return false;
    run.visibleKey=key;view=null;return true;
  }
  function notify(run) {
    if(!visibleChanged(run))return;
    if(typeof run.onUpdate==='function')run.onUpdate();
  }
  function retire(run) {
    if (!run) return;
    run.cancelPlayback?.();
  }
  function start({kind='build',label='理解调度需求',sourceText='',onUpdate,presentationToken=null}={}) {
    const previous = active; active = null; retire(previous);
    const token = Object.freeze({runId:++sequence});
    state = {...empty(),runId:token.runId,status:'running',kind:String(kind),phase:'understanding',label:String(label),sourceText:String(sourceText).slice(0,40000)};
    active = {token,onUpdate,presentationToken,startedAt:now(),cancelPlayback:null,revealing:false,ready:false,formulas:[],mathCache:new Map(),visibleKey:null};
    notify(active); return token;
  }
  function setPhase(token,{id,label}={}) {
    assert(token);
    if (active.ready || active.revealing) throw Error('当前内容已进入输出阶段。');
    state.phase=String(id||'understanding');state.label=String(label||'整理调度需求');state.percent=null;
    notify(active);
  }
  // A single browser frame services all narration. In hidden tabs use the
  // timer fallback, because a browser may suspend animation frames entirely.
  const jobs = new Set();
  let cancelFrame = null;
  function schedule() {
    if (cancelFrame || !jobs.size) return;
    const tick = () => {
      cancelFrame = null;
      const time = now();
      for (const job of jobs) job.advance(time);
      schedule();
    };
    if (g.requestAnimationFrame && g.cancelAnimationFrame && !g.document?.hidden) {
      const id = g.requestAnimationFrame(tick);
      cancelFrame = () => g.cancelAnimationFrame(id);
    } else {
      const wait = Math.max(1, Math.min(...Array.from(jobs, job => job.due - now())));
      const id = g.setTimeout(tick, wait);
      cancelFrame = () => g.clearTimeout(id);
    }
  }
  function reschedule() {
    cancelFrame?.();
    cancelFrame = null;
    schedule();
  }
  g.document?.addEventListener?.('visibilitychange', reschedule);
  function playText(length, onCount, {signal, initialDelayMs = 0, owner} = {}) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) { reject(interrupted()); return; }
      if (!length || !motionEnabled()) { onCount(length); resolve(); return; }
      // Real dispatch narratives average 32–45 glyphs/s. For unusually large
      // imports batch more characters so the UI does not take minutes to settle.
      const rate = Math.max(Math.min(45, 32 + length / 18), length / 17);
      const cadence = options.frameMs;
      let previousTime = null, position = 0, due = now() + initialDelayMs;
      const finish = error => {
        jobs.delete(job);
        if (owner) owner.cancelPlayback = null;
        signal?.removeEventListener('abort', cancel);
        if (!jobs.size) { cancelFrame?.(); cancelFrame = null; }
        if (error) reject(error); else resolve();
      };
      const cancel = () => finish(interrupted());
      const job = {
        get due() { return due; },
        advance(time) {
          if (time < due) return;
          try {
            // Do not dump a backlog of text after a busy or background frame.
            const elapsed = previousTime == null ? cadence : Math.min(time - previousTime, 2 * cadence);
            previousTime = time;
            position = length <= 8 ? length : Math.min(length, position + elapsed / cadence * batchMs * rate / 1000);
            due = time + cadence;
            const count = Math.floor(position);
            onCount(count);
            if (count === length) finish();
          } catch (error) { finish(error); }
        }
      };
      jobs.add(job);
      if (owner) owner.cancelPlayback = cancel;
      signal?.addEventListener('abort', cancel, {once:true});
      job.advance(now());
      schedule();
    });
  }
  function motionEnabled() {
    let reduced=false;
    try {reduced=!!g.matchMedia?.('(prefers-reduced-motion: reduce)').matches;} catch { /* Missing media API is allowed in the portable file. */ }
    return options.enabled&&!reduced;
  }
  function configure(value={}) {
    const next={...options};
    if (value.enabled !== undefined) {
      if (typeof value.enabled !== 'boolean') throw Error('enabled 应为布尔值。');
      next.enabled=value.enabled;
    }
    if (value.frameMs !== undefined) {
      if (!Number.isFinite(value.frameMs) || value.frameMs < 1 || value.frameMs > 1000) throw Error('frameMs 超出有效范围。');
      next.frameMs = value.frameMs;
    }
    Object.assign(options,next);
    return {...options};
  }
  function conditionRows(conditions) {
    if(!Array.isArray(conditions)||conditions.length>2000)throw Error('调度条件格式不正确。');
    return conditions.map((row,index)=>{
      if(!row||typeof row.text!=='string'||row.text.length>40000)throw Error('调度条件文本不完整。');
      return freeze({id:String(row.id||'condition-'+(index+1)),text:row.text,objects:Array.isArray(row.objects)?clone(row.objects):[]});
    });
  }
  function modelRows(compiled) {
    if(!compiled)return [];
    if(typeof compiled!=='object'||typeof compiled.objective!=='string'||!Array.isArray(compiled.formulas)||!Array.isArray(compiled.variables))throw Error('模型内容格式不正确。');
    const rows=[{id:'objective',name:'目标函数',expression:compiled.objective,group:'objective'},...compiled.formulas.map(row=>({...row,group:definitionIds.has(row.id)?'definition':'constraints'}))];
    if(rows.length>4000||rows.some(row=>typeof row.expression!=='string'||row.expression.length>16000))throw Error('模型公式内容不完整。');
    return clone(rows);
  }
  // These links only choose when an existing equation is displayed; they never
  // add, rewrite or infer a constraint in the authoritative compiled model.
  function relatedCondition(formula,rows) {
    if (formula.addition) {
      const number=Number(String(formula.id).replace(/^ADD-/,''));
      const exact=rows.findIndex(row=>row.id==='ADD-C'+number);
      if(exact>=0)return exact;
      const entity=formula.addition.entity_id;
      if(entity){const found=rows.findIndex(row=>row.text.includes(entity)&&/追加|硬约束/.test(row.text));if(found>=0)return found;}
    }
    const patterns={
      'Q1-DISPATCH':/机组.*(?:调减|调整后|有功出力调整)/,
      'Q1-ALARM':/线路.*(?:负载率|限额)/,'Q1-ONLINE':/线路.*(?:负载率|限额)/,
      'Q2-MAINTENANCE':/检修|停运|退出运行/,
      'Q3-GROUP':/机组群|总装机|合计|限发/,
      'Q4-SECTION':/断面.*(?:合计|上限|控制)/,'Q4-ONLINE':/断面/,
      'MAX-OPEN':/主动开断|最多.*条|连通/,'SW-DISJUNCTION':/主动开断|候选线路|接线/,
      'BAS-PARAMETER':/调整为|设置|上调|下调/,
      'CURTAILMENT':/减少.*弃电|弃电/,'RENEWABLE':/可发|新能源|机组群|机组.*出力/,
      'THERMAL':/额定电流|线路.*(?:负载率|限额)/,'V-SOFT':/电压/,
      'GEN-PERMISSION':/机组.*出力|机组群/,
      'BAL-P':/潮流|有功负荷|运行方式/,'BAL-Q':/潮流|无功|运行方式/,
      'AC-LINEAR':/潮流|运行方式/,'CANDIDATE-ANGLE':/主动开断|候选|接线/
    };
    const pattern=patterns[formula.id];
    return pattern?rows.findIndex(row=>pattern.test(row.text)):-1;
  }
  function revealPlan(rows,formulas,lengths) {
    const total=lengths.reduce((sum,value)=>sum+value,0)||1;
    const starts=[];let offset=0;
    for(const value of lengths){starts.push(offset);offset+=value;}
    return formulas.map((formula,index)=>{
      const conditionIndex=relatedCondition(formula,rows);
      const due=formula.id==='objective' ? 0 : formula.id==='LOSS-PROXY' ? .04 : conditionIndex>=0
        ? (starts[conditionIndex]+lengths[conditionIndex]*.4)/total
        : .12+.72*(index+1)/Math.max(1,formulas.length);
      return {id:formula.id,index,conditionIndex,conditionId:conditionIndex>=0?rows[conditionIndex].id:null,due};
    });
  }
  async function reveal(token,{conditions=[],compiled=null,summary=null,localPreview=false}={}) {
    assert(token);
    const run=active;
    if(run.revealing||run.ready)throw Error('本轮建模内容已经开始输出。');
    const rows=conditionRows(conditions),formulas=modelRows(compiled),variables=compiled?.variables||[];
    run.revealing=true;run.formulas=formulas;
    const glyphs=rows.map(row=>Array.from(row.text)),lengths=glyphs.map(chars=>Math.max(1,chars.length));
    const total=lengths.reduce((sum,length)=>sum+length,0),plan=revealPlan(rows,formulas,lengths);
    try {
      const preview=freeze(clone(compiled)), confirmedSummary=freeze(clone(summary));
      const links=freeze(plan.filter(item=>item.conditionId).map(({id,conditionId})=>({formulaId:id,conditionId})));
      const timelineLength=Math.max(1,total,formulas.length*3,variables.length);
      let completed=0,offset=0;
      const applyRatio=ratio=>{
        const target=Math.min(total,Math.round(total*ratio));
        while(completed<rows.length&&offset+lengths[completed]<=target){state.visibleConditions.push(rows[completed]);offset+=lengths[completed++];}
        state.currentCondition=completed<rows.length?{id:rows[completed].id,index:completed,objects:rows[completed].objects}:null;
        state.currentText=completed<rows.length?glyphs[completed].slice(0,Math.max(0,target-offset)).join(''):'';
        if(compiled){
          state.visibleFormulaIds=plan.filter(item=>ratio>=item.due).map(item=>item.id);
          // Keep canonical formula IDs unchanged for data consumers. The live
          // pane appends newly visible cards instead of inserting later base
          // equations ahead of cards the reader has already seen.
          const displayed=new Set(state.displayFormulaIds);
          state.displayFormulaIds.push(...state.visibleFormulaIds.filter(id=>!displayed.has(id)));
          state.visibleFormulaCount=state.visibleFormulaIds.length;
          state.visibleVariableCount=Math.min(variables.length,Math.max(0,Math.ceil(variables.length*(ratio-.7)/.3)));
          const conditionIndex=completed<rows.length?completed:Math.max(0,completed-1);
          const linked=plan.filter(item=>item.conditionIndex===conditionIndex&&state.visibleFormulaIds.includes(item.id));
          state.activeFormulaIds=linked.map(item=>item.id);
          const goal=rows[conditionIndex]&&/优化目标|减少.*弃电|弃电|网损/.test(rows[conditionIndex].text);
          state.suggestedSection=ratio<.12?'objective':ratio>.94&&variables.length?'variables':goal?'objective':'constraints';
          state.sectionHint=state.suggestedSection;
          state.label=state.currentCondition?'条件 '+(conditionIndex+1)+' · 同步生成对应方程':ratio<.94?'补全模型变量与运行约束':'整理变量与参数';
        }else state.label=state.currentCondition?'整理条件 '+(completed+1)+' / '+rows.length:'核心条件已整理';
        state.percent=Math.round(ratio*100);
      };
      await playText(timelineLength, count => {
        assert(token);
        if (run.presentationToken) P.dispatchPresentation?.assert(run.presentationToken);
        if (state.status !== 'revealing') {
          state.status='revealing';state.summary=confirmedSummary;state.previewCompiled=preview;
          state.formulaCount=formulas.length;state.variableCount=variables.length;state.formulaLinks=links;
          state.phase=compiled?'model':'conditions';
        }
        applyRatio(count / timelineLength);
        if (count === timelineLength) {
          state.label = compiled ? '模型内容已生成' : '需求内容已整理';
          run.ready = true;
        }
        notify(run);
      }, {owner:run, initialDelayMs:localPreview ? Math.max(0,900-(now()-run.startedAt)) : 0});
      return snapshot();
    } catch(error) {
      if(active===run){active=null;retire(run);state.status='cancelled';state.label='已停止生成';state.percent=null;view=null;}
      throw error;
    } finally {run.revealing=false;}
  }
  function complete(token) {
    assert(token);
    if(!active.ready||active.revealing||active.cancelPlayback)throw Error('请等待建模内容输出完成。');
    state.status='complete';state.phase='ready';state.label=state.previewCompiled?'模型已就绪':'需求已整理';state.percent=100;
    notify(active);return snapshot();
  }
  function cancel() {
    const run=active;
    if(!run||!['running','revealing'].includes(state.status))return snapshot();
    active=null;retire(run);state.status='cancelled';state.label='已停止生成';state.percent=null;view=null;
    if(typeof run.onUpdate==='function')run.onUpdate();
    return snapshot();
  }
  function reset() {const run=active;active=null;retire(run);state=empty();view=null;return snapshot();}
  function statusHTML() {
    if(state.status==='idle')return '';
    if(state.status==='complete')return '<div class="ds-ready" role="status"><span aria-hidden="true">✓</span>'+h(state.label)+'</div>';
    if(state.status==='cancelled')return '<div class="ds-ready is-stopped" role="status">已停止生成</div>';
    const percentage=Number.isFinite(state.percent)?'<span class="ds-progress-value" aria-label="建模内容生成进度">'+state.percent+'%</span>':'';
    const indicator = state.status==='running' ? '<span class="ds-thinking" aria-hidden="true"><i></i><i></i><i></i></span>' : '';
    return '<div class="ds-status">'+indicator+'<strong role="status" aria-live="polite">'+h(state.label)+'</strong>'+percentage+'<button type="button" class="ds-stop" data-action="dispatch-stop" aria-label="停止生成"><span aria-hidden="true"></span>停止</button></div>'+(Number.isFinite(state.percent)?'<div class="ds-progress" role="progressbar" aria-label="建模内容生成进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="'+state.percent+'"><span style="width:'+state.percent+'%"></span></div>':'');
  }
  function conditionHTML(row,index,current=false) {
    const numeric=P.dispatchNumericText||h;
    const chips=(row.objects||[]).map(object=>'<span>'+h(typeof object==='string'?object:object?.id||object?.name||'')+'</span>').join('');
    return '<li class="ds-condition'+(current?' is-current':'')+'" data-dispatch-condition="'+h(row.id)+'"><span class="ds-condition-index">'+(index+1)+'</span><div><h4>条件 '+(index+1)+'</h4><p><span data-stream-text>'+numeric(current?state.currentText:row.text)+'</span>'+(current?'<span class="ds-cursor" aria-hidden="true"></span>':'')+'</p>'+(!current&&chips?'<div class="ds-object-chips">'+chips+'</div>':'')+'</div></li>';
  }
  function conversationHTML({includeComplete=false}={}) {
    if(!['running','revealing'].includes(state.status)&&!(includeComplete&&state.status==='complete'))return '';
    const user=state.sourceText?'<article class="ds-source"><span>调度需求</span><p>'+(P.dispatchNumericText||h)(state.sourceText)+'</p></article>':'';
    const rows=state.visibleConditions.map((row,index)=>conditionHTML(row,index)).join('')+(state.currentCondition?conditionHTML(state.currentCondition,state.currentCondition.index,true):'');
    return '<section class="ds-conversation" aria-label="建模输出" aria-busy="'+(state.status!=='complete')+'">'+user+statusHTML()+(rows?'<ol class="ds-conditions">'+rows+'</ol>':'<div class="ds-text-skeleton" aria-hidden="true"><i></i><i></i><i></i></div>')+'</section>';
  }
  function math(expression,label) {
    const cache=active?.mathCache,key=JSON.stringify([expression,label]);
    if(cache?.has(key))return cache.get(key);
    const rendered=P.mathHTML?.(expression,{label})||'';
    const html=/<math[\s>]/.test(rendered)?rendered:'<span class="ds-math-pending">公式正在排版</span>';
    cache?.set(key,html);return html;
  }
  function skeleton(title,id=title) {return '<article class="ds-model-card is-skeleton" data-dispatch-pending="'+h(id)+'" aria-hidden="true"><span>'+h(title)+'</span><i></i><i></i></article>';}
  function modelHTML(section='objective') {
    if(!['running','revealing'].includes(state.status))return '';
    const run=active;if(!run)return '';
    if(!state.previewCompiled)return '<div class="ds-model-wait"><span class="ds-model-symbol" aria-hidden="true">∑</span><h4>优化模型正在形成</h4><p>条件明确后，生成对应变量与方程。</p></div><div class="ds-model-grid">'+skeleton('目标函数')+skeleton('运行约束')+'</div>';
    if(section==='variables'){
      const variables=state.previewCompiled.variables||[],visible=variables.slice(0,state.visibleVariableCount);
      return '<div class="ds-model-grid">'+visible.map(variable=>'<article class="ds-model-card ds-variable" data-dispatch-variable="'+h(variable.symbol||variable.name)+'">'+math(variable.symbol||variable.name,variable.name||'模型变量')+'<h4>'+h(variable.name||'模型变量')+'</h4><p>'+h([variable.domain,variable.unit].filter(Boolean).join(' · '))+'</p></article>').join('')+(visible.length<variables.length?skeleton('模型变量'):'')+'</div>';
    }
    const selected=run.formulas.map((formula,index)=>({...formula,index})).filter(formula=>section==='objective'?['objective','definition'].includes(formula.group):formula.group==='constraints');
    const shown=new Set(state.visibleFormulaIds);
    const byId=new Map(selected.map(formula=>[formula.id,formula]));
    const visible=state.displayFormulaIds.map(id=>byId.get(id)).filter(Boolean),pending=selected.filter(formula=>!shown.has(formula.id));
    return '<div class="ds-model-grid'+(section==='objective'?' is-objective':'')+'">'+visible.map(formula=>'<article class="ds-model-card'+(formula.id==='objective'?' is-objective':'')+'" data-dispatch-formula="'+h(formula.id)+'"><h4>'+h(formula.name||'约束方程')+'</h4>'+math(formula.expression,formula.name||'模型公式')+'</article>').join('')+pending.slice(0,2).map(formula=>skeleton(formula.name||'约束方程',formula.id)).join('')+'</div>';
  }
  P.dispatchStream=Object.freeze({start,setPhase,playText,reveal,complete,cancel,reset,assert,snapshot,viewSnapshot,configure,statusHTML,conversationHTML,modelHTML});
})(window.PA,window);
