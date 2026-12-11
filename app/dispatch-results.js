/* Current-range calculation and results, with the original electrical map. */
(function (P) {
  'use strict';
  const D = P.dispatch;
  if (!D) return;
  const s = () => P.state;
  const h = value => P.h(value);
  // Escape every text segment before adding emphasis; user text is never HTML.
  const numericText = value => {
    const text = String(value ?? ''), numbers = /\b[BGL]\d+\b|[+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?%?/gi;
    let output = '', from = 0;
    for (const match of text.matchAll(numbers)) {
      output += h(text.slice(from, match.index)) + '<strong class="dispatch-number">' + h(match[0]) + '</strong>';
      from = match.index + match[0].length;
    }
    return output + h(text.slice(from));
  };
  P.dispatchNumericText = numericText;
  const fmt = (value, digits = 3) => Number.isFinite(value) ? P.num(value, digits) : '—';
  const total = values => Array.isArray(values) && values.length && values.every(Number.isFinite) ? values.reduce((sum, value) => sum + value, 0) : null;
  const firstNumber = (...values) => values.find(Number.isFinite) ?? null;
  const busName = id => D.busLabel?.(id) || id || '—';
  const icon = name => '<svg class="dr-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ({
    check:'<path d="m5 12 4 4L19 6"/>', bolt:'<path d="m13 3-8 11h6l-1 7 9-12h-6l1-6Z"/>',
    chart:'<path d="M4 4v16h16M8 15l4-5 4 2 4-6"/>', wait:'<circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/>',
    alert:'<path d="m12 3 10 18H2L12 3Z"/><path d="M12 9v5M12 17v.1"/>', map:'<path d="m9 18-6 3V6l6-3 6 3 6-3v15l-6 3-6-3Z"/><path d="M9 3v15M15 6v15"/>'
  }[name] || '') + '</svg>';
  const button = (label, action, primary = false, extra = '') => '<button type="button" class="dw-button' + (primary ? ' is-primary' : '') + '" data-action="' + h(action) + '"' + (s().busy ? ' disabled' : '') + ' ' + extra + '>' + h(label) + '</button>';
  const pill = (text, tone = '') => '<span class="dr-pill' + (tone ? ' is-' + tone : '') + '">' + numericText(text) + '</span>';
  const objectButton = (id, label = id) => '<button type="button" class="dr-object dispatch-number" data-action="locate" data-id="' + h(id) + '">' + h(label) + '</button>';
  // Verified result objects are immutable during inspection. Cache their
  // derived values by period; replacing a period, case or model invalidates it.
  const derivedResults = new WeakMap();
  function derived(result) {
    if (!result || typeof result!=='object') return {};
    let records=derivedResults.get(result);
    if (!records) {records=new Map();derivedResults.set(result,records);}
    const index=s().period || 0,period=result.periods?.[index],existing=records.get(index);
    if (existing && existing.period===period && existing.case===P.case && existing.revision===s().revision && existing.parameter===result.parameter && existing.verification===result.verification && existing.objective===result.objective) return existing;
    const record={period,case:P.case,revision:s().revision,parameter:result.parameter,verification:result.verification,objective:result.objective};
    records.set(index,record);return record;
  }
  function current() {
    const result = D.currentResult?.();
    return result?.periods?.length === D.rangeInfo().periods && result.periods.every(period=>period.after) ? result : null;
  }
  // Presentation records belong to the accepted result object, never to its
  // numerical payload. Each group is built once in a stable slot and revealed
  // as the output progresses. Returning to a completed result cannot replay its output.
  let presentations = new WeakMap(), presentationEpoch = 0;
  const revealNames = {voltage:'最低运行点电压',metrics:'功率与目标指标',business:'调度条件核对',adjustments:'设备调整方案',analysis:'运行状态分析',boundaries:'运行边界分析'};
  const revealOrder = Object.keys(revealNames);
  function readingRecord(result) {
    const m=metrics(result), groups=revealOrder.filter(id=>overviewFragmentsCached(result)[id]);
    const measured=(label,value,unit,digits)=>Number.isFinite(value)?label+'为 '+fmt(value,digits)+' '+unit:'';
    const power=[measured('机组总出力',m.generation,'MW'),measured('交流网损',m.loss,'MW')].filter(Boolean);
    const voltage=measured('最低运行点电压',m.minimum,'p.u.',5);
    const descriptions={
      voltage:voltage?voltage+(m.minimumBus?'，位于'+busName(m.minimumBus):'')+'。':'本时段缺少最低运行点电压记录。',
      metrics:power.length?power.join('，')+'。':'本时段缺少出力和网损记录。',
      business:result.verification?.checks?.some(row=>row.id==='business')?'本次调度要求的核对记录已列入调度结果。':'已汇总当前运行方案。',
      adjustments:'右侧列出本次方案中的设备调整量。',
      analysis:(measured('最高运行点电压',m.maximum,'p.u.',5)||'本时段缺少最高运行点电压记录')+'。',
      boundaries:Number.isFinite(m.low)&&Number.isFinite(m.high)?'电压低于下限的母线有 '+m.low+' 个，高于上限的有 '+m.high+' 个。':'本时段缺少完整电压边界记录。'
    };
    const chars=Object.fromEntries(groups.map(id=>[id,Array.from(descriptions[id])]));
    return {period:m.period,groups,chars,counts:{},visible:new Set(),status:'ready',complete:false,label:'正在整理关键运行指标',view:null,run:0};
  }
  function presentationSnapshot(result = current()) {
    let record = result && presentations.get(result);
    if(record?.complete && record.period!==result.periods?.[s().period||0]) {
      record=readingRecord(result);
      record.complete=true;record.status='complete';record.label='结果分析已完成';
      for(const id of record.groups){record.visible.add(id);record.counts[id]=record.chars[id].length;}
      presentations.set(result,record);
    }
    if (!record) return Object.freeze({status:'idle',complete:false,visibleGroups:Object.freeze([]),totalGroups:0,label:'',lines:Object.freeze([])});
    if (!record.view) record.view=Object.freeze({status:record.status,complete:record.complete,visibleGroups:Object.freeze([...record.visible]),totalGroups:record.groups.length,label:record.label,lines:Object.freeze(record.groups.map(id=>Object.freeze({id,text:record.chars[id].slice(0,record.counts[id]||0).join('')})))});
    return record.view;
  }
  function preparePresentation(result = current()) {
    if (!result) throw Error('当前任务尚无可分析的运行结果。');
    let record=presentations.get(result);
    if (!record) {
      record=readingRecord(result);
      presentations.set(result,record);
    }
    return presentationSnapshot(result);
  }
  function hasPresented(result = current()) {return !!(result && presentations.get(result)?.complete);}
  function resetPresentation() {presentationEpoch++;presentations=new WeakMap();}
  function updatePresentation(result,record) {
    record.view=null;
    if (s().page!=='result' || current()!==result) return;
    if (!P.dispatchDOM?.update?.()) P.render();
  }
  async function present(token) {
    const result=current();preparePresentation(result);
    const record=presentations.get(result);
    if(record.complete)return presentationSnapshot(result);
    const epoch=presentationEpoch,run=++record.run,clock=P.dispatchPresentation;
    const active=()=>epoch===presentationEpoch && presentations.get(result)===record && record.run===run && current()===result;
    const assertActive=()=>{
      if (!active()) {const error=Error('本轮结果展示已停止。');error.name='AbortError';throw error;}
      if (clock && token) clock.assert(token);
    };
    record.status='running';
    try {
      const animate=clock && token && clock.motionEnabled();
      for (const id of record.groups) {
        const full=record.chars[id].length, prior=record.counts[id]||0;
        if(prior===full)continue;
        const advance=count=>{
          assertActive();
          if(count<=0)return;
          record.visible.add(id);
          record.counts[id]=prior+count;
          record.label='正在整理'+revealNames[id];
          updatePresentation(result,record);
        };
        if(animate) {
          // The first word and its matching, complete metric card appear together.
          const delay=!record.visible.size && result.solver_executed_now===false?900:0;
          await P.dispatchStream.playText(full-prior,advance,{signal:clock.signal(token),initialDelayMs:delay});
        } else advance(full-prior);
      }
      assertActive();record.complete=true;record.status='complete';record.label='结果分析已完成';updatePresentation(result,record);
      return presentationSnapshot(result);
    } catch(error) {
      if(active()){record.status='cancelled';record.label='展示已停止';updatePresentation(result,record);}
      throw error;
    }
  }
  function revealGroup(result,id,content) {
    if(!content)return '';
    const record=presentations.get(result),visible=!record || record.complete || record.visible.has(id);
    return '<div class="dr-result-group'+(visible?' is-visible':' is-pending')+'" data-dom-key="result-group-'+id+'" data-result-reveal="'+id+'" aria-busy="'+!visible+'"><div class="dr-reveal-content"'+(visible?'':' aria-hidden="true" inert')+'>'+content+'</div><div class="dr-reveal-placeholder"'+(visible?' hidden':'')+'><span>'+h(revealNames[id])+'</span><span>正在整理</span></div></div>';
  }
  function revealStatusHTML(result) {
    const record=presentations.get(result);
    if(!record)return '';
    return '<div class="dr-reveal-status'+(record.complete?' is-complete':!record.visible.size?' is-thinking':'')+'" id="dispatch-result-reveal-status" role="status" aria-live="polite"><span>'+icon(record.complete?'check':'chart')+'</span><strong>'+h(record.label)+'</strong></div>';
  }
  function metrics(result) {
    const cached=derived(result);if(cached.metrics)return cached.metrics;
    const period = result?.periods?.[s().period || 0], after = period?.after || {}, before = period?.before || {};
    const values = Array.isArray(after.vm) ? after.vm : [];
    const buses = P.case?.buses || [];
    const lower = period?.voltage_limits?.vmin || buses.map(bus => bus.vmin);
    const upper = period?.voltage_limits?.vmax || buses.map(bus => bus.vmax);
    const finite = values.map((value, index) => ({value, index})).filter(item => Number.isFinite(item.value));
    const minimum = finite.reduce((chosen, item) => !chosen || item.value < chosen.value ? item : chosen, null);
    const maximum = finite.reduce((chosen, item) => !chosen || item.value > chosen.value ? item : chosen, null);
    const high = finite.filter(item => Number.isFinite(upper[item.index]) && item.value > upper[item.index] + 1e-6).length;
    const low = finite.filter(item => Number.isFinite(lower[item.index]) && item.value < lower[item.index] - 1e-6).length;
    const boundsAvailable = values.length > 0 && values.every(Number.isFinite) && values.length === lower.length && values.length === upper.length && lower.every(Number.isFinite) && upper.every(Number.isFinite);
    const flowLoss = Array.isArray(after.pf) && after.pf.length === after.pt?.length ? total(after.pf.map((value, index) => value + after.pt[index])) : null;
    return cached.metrics={
      period, after, before, minimum: minimum?.value ?? null, maximum: maximum?.value ?? null,
      minimumIndex: minimum?.index ?? null, minimumBus: minimum ? buses[minimum.index]?.id || null : null,
      generation: total(after.pg), generationBefore: total(before.pg),
      loss: firstNumber(period?.recorded?.loss_MW, after.loss_mw, result?.verification?.metrics?.loss_mw, flowLoss),
      high: boundsAvailable ? high : null, low: boundsAvailable ? low : null,
      violations: boundsAvailable ? high + low : null, lower, upper,
      objective: firstNumber(result?.objective, after.objective),
      voltageComplete: values.length === buses.length && values.length > 0 && values.every(Number.isFinite)
    };
  }
  const tabs = [['overview','关键结果'],['map','电气拓扑'],['geography','大理地图'],['voltage','母线电压'],['generators','机组出力'],['periods','时段概览']];
  function activeTab() {
    const tab = s().tabs?.result;
    if (tab === 'benchmark') return 'overview';
    if (tabs.some(item => item[0] === tab)) return tab;
    return tabs.some(item => item[0] === D.state.resultTab) ? D.state.resultTab : 'overview';
  }
  function tabBar(result, solve) {
    if (solve || !result) return '';
    const active = activeTab();
    return '<div class="dr-tabs" role="group" aria-label="结果视图">' + tabs.filter(([id])=>id!=='periods'||result.periods.length>1).map(([id,label]) => '<button type="button" data-dispatch-result-tab="' + id + '" aria-pressed="' + (active === id) + '" class="' + (active === id ? 'is-active' : '') + '"' + (s().busy || D.isAutoRunning?.()?' disabled':'') + '>' + label + '</button>').join('') + '</div>';
  }
  function calculationState(result) {
    const p = D.state.progress || {};
    const stages = Array.isArray(p.stages) && p.stages.length ? p.stages : result?.verification?.checks?.length
      ? result.verification.checks.map(item => ({id:item.id,label:item.label,status:item.status === 'block' ? 'error' : 'done',detail:item.detail,tone:item.status === 'warn' ? 'warn' : ''}))
      : [{id:'model',label:'读取当前模型',status:'pending'}, {id:'plan',label:'处理运行方案',status:'pending'}, {id:'electrical',label:'核对交流状态',status:'pending'}, {id:'requirements',label:'核对调度条件',status:'pending'}, {id:'result',label:'输出关键结果',status:'pending'}];
    const failed = !!p.error || stages.some(item => item.status === 'error');
    const percent = Number.isFinite(p.percent) ? Math.min(100, Math.max(0, p.percent)) : result ? 100 : 0;
    const done = !!p.done || (!!result && percent === 100);
    return {stages,failed,percent,done,label:p.label || (done ? '方案已就绪' : s().busy ? s().busyText || '正在处理' : '等待开始')};
  }
  function analysisNarration(result) {
    const snapshot=presentationSnapshot(result);
    if(!snapshot.totalGroups)return '';
    return '<section class="dr-narration" aria-label="运行分析说明"><h4>运行分析</h4><div id="dispatch-analysis-narration">'+
      snapshot.lines.map(row=>'<p data-analysis-line="'+h(row.id)+'">'+numericText(row.text)+'</p>').join('')+'</div></section>';
  }
  function solveProgressHTML() {
    const state=calculationState(null);
    const completed=state.stages.filter(item=>item.status==='done').length;
    return '<div class="dr-live-progress"><h3>'+h(state.failed?'计算需要处理':state.label)+'</h3><p>已完成 '+completed+' / '+state.stages.length+' 项处理</p>'+
      (completed?'':'<span class="ds-thinking" aria-hidden="true"><i></i><i></i><i></i></span>')+
      '<div class="dr-live-steps">'+state.stages.map(stage=>'<span class="is-'+h(stage.status)+'">'+h(stage.label)+'</span>').join('')+'</div></div>';
  }
  function processHTML(result, solve) {
    const state = calculationState(result), prompt = s().draft?.prompt || s().prompt || '';
    const body = '<div class="dr-request"><span>调度需求</span><p>' + numericText(prompt || '请先输入调度需求并生成模型。') + '</p></div>' +
      (!solve&&result?analysisNarration(result):'')+
      '<div class="dr-progress-block' + (state.failed ? ' is-error' : state.done ? ' is-complete' : '') + '"><div class="dr-progress-label"><strong aria-live="polite">' + h(state.label) + '</strong><span>' + fmt(state.percent,0) + '<small>%</small></span></div><div class="dr-progress" role="progressbar" aria-label="方案处理进度" aria-valuenow="' + state.percent + '" aria-valuemin="0" aria-valuemax="100"><span style="width:' + state.percent + '%"></span></div></div>' +
      '<ol class="dr-process-list">' + state.stages.map((stage, index) => {
        const status = ['running','done','error'].includes(stage.status) ? stage.status : 'pending';
        return '<li class="dr-stage is-' + status + (stage.tone === 'warn' ? ' has-warning' : '') + '" data-dispatch-stage="' + h(stage.id || String(index)) + '"><span class="dr-stage-mark">' + (status === 'done' ? icon('check') : status === 'error' ? icon('alert') : '<span>' + (index + 1) + '</span>') + '</span><div><div class="dr-stage-title"><strong>' + h(stage.label) + '</strong><span>' + ({pending:'待处理',running:'进行中',done:'已完成',error:'需处理'}[status]) + '</span></div>' + (solve?'<p data-solve-narration="'+h(stage.id)+'">'+numericText(stage.narration||'')+'</p>':'') + (stage.detail && (status === 'error' || stage.tone === 'warn') ? '<p>' + numericText(stage.detail) + '</p>' : '') + '</div></li>';
      }).join('') + '</ol>' +
      ((D.state.error || state.failed) ? '<div class="dr-error" role="alert">' + icon('alert') + '<p>' + h(D.state.error || D.state.progress?.error || '请处理当前提示后重新运行。') + '</p></div>' : '') +
      (result?.solver_executed_now === false ? '<div class="dr-run-kind">' + (result.result_kind === 'combination_recalculation'
        ? '当前调度方案采用 ' + h(result.solver) + ' 预先计算的固定拓扑交流可行方案，本次已复核。'
        : result.source_origin === 'calculated_parameter_plan' ? '本次复核已保存的固定拓扑交流参数调整结果。'
        : result.source_origin === 'attachment_reference' ? '本次复核 File16 历史运行记录中的 COPT 代理求解及 MATPOWER 交流校核结果。'
        : '本次完成运行方案与当前模型的一致性复核。') + '</div>' : '');
    const action = solve ? '' : result ? button('调整模型','dispatch-back-model') : button('返回建模','dispatch-back-model');
    return '<section class="dw-panel dr-process-panel"><header class="dw-panel-head"><div class="dw-panel-title">' + icon('wait') + '<h3>计算过程</h3></div>' + pill(D.rangeLabel()) + '</header><div class="dw-panel-body dr-process-body">' + body + '</div><footer class="dw-panel-footer dr-panel-footer">' + (result && state.done ? '<span class="dr-ready">' + icon('check') + '方案已就绪</span>' : '<span>' + h(s().compiled ? '当前模型 ' + (s().active || '') : '尚未生成模型') + '</span>') + action + '</footer></section>';
  }
  function metricCard(label, value, unit, cls = '') {
    return '<article class="dr-metric ' + cls + '"><span>' + h(label) + '</span><strong>' + h(value) + (unit ? '<small>' + h(unit) + '</small>' : '') + '</strong></article>';
  }
  function adjustmentDigits(before,after,delta) {
    let digits=3;
    while(digits<6 && (fmt(Math.abs(delta),digits)==='0' || fmt(before,digits)===fmt(after,digits))) digits++;
    return digits;
  }
  function deviceAdjustments(result) {
    const cached=derived(result);if(cached.adjustments)return cached.adjustments;
    const period=result?.periods?.[s().period || 0], before=period?.before?.pg, after=period?.after?.pg;
    const parameters=(Array.isArray(result?.parameters) ? result.parameters : result?.parameter ? [result.parameter] : [])
      .filter(parameter => typeof parameter?.entity_id === 'string' && Number.isFinite(parameter.before) && Number.isFinite(parameter.after))
      .map(parameter => ({id:parameter.entity_id,label:({PD:'有功负荷',VMAX:'电压上限',RATE_A:'额定电流'})[parameter.field] || parameter.field,unit:parameter.unit || '',before:parameter.before,after:parameter.after,delta:parameter.after-parameter.before,digits:adjustmentDigits(parameter.before,parameter.after,parameter.after-parameter.before)}));
    if (!Array.isArray(before) || !Array.isArray(after)) return cached.adjustments=parameters;
    const generators=P.resultGenerators?.(result) || P.case?.generators || [];
    const involved=new Set((D.objects?.() || []).map(item=>item.id));
    const changed=generators.map((generator,index)=>({id:generator.id,label:'',unit:'MW',before:before[index],after:after[index],delta:after[index]-before[index]}))
      .filter(row=>Number.isFinite(row.before)&&Number.isFinite(row.after)&&Math.abs(row.delta)>1e-6)
      .filter(row=>involved.has(row.id) || (fmt(Math.abs(row.delta),3)!=='0' && fmt(row.before,3)!==fmt(row.after,3)))
      .map(row=>({...row,digits:involved.has(row.id)?adjustmentDigits(row.before,row.after,row.delta):3}))
      .sort((a,b)=>Number(involved.has(b.id))-Number(involved.has(a.id)) || Math.abs(b.delta)-Math.abs(a.delta));
    return cached.adjustments=[...parameters,...changed];
  }
  function adjustmentsHTML(result) {
    const rows=deviceAdjustments(result);
    if (!rows.length) return '';
    const visible=rows.slice(0,3);
    return '<ul class="dr-adjustment-list" aria-label="设备调整前后对比">' + visible.map(row=>'<li><span class="dr-adjustment-device">' + objectButton(row.id) + (row.label?'<span>'+h(row.label)+'</span>':'') + '</span><span>' + numericText(fmt(row.before,row.digits)+' '+row.unit+' → '+fmt(row.after,row.digits)+' '+row.unit) + '</span><span class="dr-adjustment-delta">' + numericText(row.delta===0?'保持不变':(row.delta<0?'调减 ':'调增 ')+fmt(Math.abs(row.delta),row.digits)+' '+row.unit) + '</span></li>').join('') + '</ul>' + (rows.length>visible.length?'<p class="dr-adjustment-more">另有 ' + numericText(rows.length-visible.length) + ' 台机组调整，可在机组出力中查看。</p>':'');
  }
  function overviewFragments(result) {
    const m = metrics(result), period = m.period;
    const minBus = m.minimumBus ? objectButton(m.minimumBus, busName(m.minimumBus)) : '—';
    const voltageBadge = m.violations === null ? pill('电压限值待核对') : m.violations > 0 ? pill('电压越限 ' + m.violations + ' 个','warn') : pill('电压限值满足','success');
    const open = period.open_branches || [], checks = result.verification?.checks || [];
    const detail = String(checks.find(item => item.id === 'business')?.detail || '').replace(/\bPD\b/g,'有功负荷').replace(/\bVMAX\b/g,'电压上限').replace(/\bRATE_A\b/g,'额定电流').replace(/-?\d+\.\d{7,}(?:[eE][+-]?\d+)?/g,value=>fmt(Number(value),6));
    const headline = '<article class="dr-voltage-hero" id="dispatch-lowest-voltage"><div><span>最低运行点电压</span>' + voltageBadge + '</div><strong>' + fmt(m.minimum,5) + '<small>p.u.</small></strong><div class="dr-minimum-bus"><span>所在母线</span>' + minBus + '</div></article>';
    const kpis = '<div class="dr-metrics">' + metricCard('机组总出力',fmt(m.generation),'MW') + metricCard('交流网损',fmt(m.loss),'MW') + metricCard(result.periods.length>1?'全时域目标值':'目标值',fmt(m.objective),'') + '</div>';
    const business = '<div class="dr-section-title"><h3>调度结果</h3>' + pill(s().draft?.level || D.rangeLabel()) + '</div>' + (detail ? '<p class="dr-business-result">' + numericText(detail) + '</p>' : '');
    const analysis = '<div class="dr-inline-facts"><div><span>最高运行点电压</span><strong>' + fmt(m.maximum,5) + ' p.u.</strong></div><div><span>退出线路</span><strong>' + (open.length ? open.map(id => objectButton(id)).join('、') : '无') + '</strong></div></div>';
    const boundaries = m.violations > 0 ? '<p class="dr-voltage-warning">' + icon('alert') + '<span>' + numericText(m.low + ' 个母线低于下限，' + m.high + ' 个母线高于上限。') + (checks.some(item => item.id === 'voltage' && item.status === 'warn') ? '当前模型采用电压软边界。' : '') + '</span></p>' : '';
    return {voltage:headline,metrics:kpis,business,adjustments:adjustmentsHTML(result),analysis,boundaries};
  }
  function overviewFragmentsCached(result) {
    const cache=derived(result);
    return cache.overview || (cache.overview=overviewFragments(result));
  }
  function overviewHTML(result) {
    const fragments=overviewFragmentsCached(result),group=id=>revealGroup(result,id,fragments[id]);
    return revealStatusHTML(result)+group('voltage')+group('metrics')+
      '<section class="dr-result-section">'+group('business')+group('adjustments')+'</section>'+
      '<section class="dr-result-analysis" aria-label="运行分析">'+group('analysis')+group('boundaries')+'</section>';
  }
  const geometryKeys=new WeakMap();let geometrySerial=0;
  function geometryKey(value) {
    if(!value || typeof value!=='object')return 'none';
    if(!geometryKeys.has(value))geometryKeys.set(value,++geometrySerial);
    return geometryKeys.get(value);
  }
  function mapHTML(result, mode) {
    const geography = mode === 'geography';
    if (!P.map || !P.layout || !P.geo) return '<div class="dw-empty"><h3>网架视图正在准备</h3></div>';
    const state = s(), period = result.periods[state.period || 0], options = P.isOperatingResult(result) ? [['after','运行状态']] : [['raw','原始断面'],['before','调整前'],['after','调整后']].filter(([key]) => key === 'raw' || !!period[key]);
    const selected = options.some(item => item[0] === state.mapState) ? state.mapState : 'after';
    const control = '<div class="dr-map-toolbar"><label class="dr-search"><span class="ad-sr-only">定位电网对象</span><input id="map-search" aria-label="定位电网对象" placeholder="输入母线、线路或机组编号" value="' + h(state.selection || '') + '"></label>' + button('定位','search-object') + '<select id="map-state" aria-label="电网状态">' + options.map(([key,label]) => '<option value="' + key + '"' + (key === selected ? ' selected' : '') + '>' + label + '</option>').join('') + '</select></div>';
    const coordinates = state.coordinates?.crs === 'GCJ02' ? state.coordinates.points?.length || 0 : 0;
    const map = '<div class="dr-network-view" data-dom-key="map-'+mode+'-'+geometryKey(geography?P.geo:P.layout)+'-'+geometryKey(state.coordinates)+'" data-result-map="' + mode + '">' + P.map(mode) + '</div>';
    const legend = '<div class="dr-map-legend"><span><i class="is-bus"></i>母线</span><span><i class="is-generator"></i>机组母线</span><span><i class="is-alert"></i>电压越限</span><span><i class="is-open"></i>退出线路</span></div>';
    const locationNote = geography && coordinates === 0 ? '<div class="dr-geo-note">' + icon('map') + '<span>大理区域底图已显示，母线地理坐标待补充。</span>' + button('导入坐标','data-tab',false,'data-tab-id="mapping"') + '</div>' : '';
    return control + map + (geography && coordinates === 0 ? '' : legend) + locationNote + selectionHTML(result);
  }
  function selectionHTML(result) {
    const id = s().selection, entity = id && (P.resultEntity?.(id) || P.entities?.[id]);
    if (!entity) return '<div class="dr-map-hint">点击母线或线路查看运行数据</div>';
    const period = result.periods[s().period || 0], state = s().mapState === 'before' ? period.before : period.after;
    let rows = [], title = id;
    if (id.startsWith('B')) { const index = P.busIndex[id]; title = busName(id); rows = [['电压',fmt(state?.vm?.[index],5)+' p.u.'],['电压等级',fmt(entity.kv,0)+' kV'],['编号',id]]; }
    else if (id.startsWith('G')) { const index = (P.resultGenIndex?.(result) || P.genIndex)[id]; rows = [['有功出力',fmt(state?.pg?.[index])+' MW'],['无功出力',fmt(state?.qg?.[index])+' Mvar'],['母线',busName(entity.bus)]]; }
    else { const index = P.branchIndex[id]; rows = [['首端有功',fmt(state?.pf?.[index])+' MW'],['状态',state?.branch_status?.[index] === 0 ? '退出' : '运行'],['连接母线',busName(entity.from)+' / '+busName(entity.to)]]; }
    return '<section class="dr-selection"><strong>' + h(title) + '</strong><dl>' + rows.map(([label,value]) => '<div><dt>' + h(label) + '</dt><dd>' + numericText(value) + '</dd></div>').join('') + '</dl></section>';
  }
  function voltageChart(result) {
    const m = metrics(result), values = m.after.vm;
    if (!m.voltageComplete) return '';
    const bounds = [Math.min(...m.lower.filter(Number.isFinite)),Math.max(...m.upper.filter(Number.isFinite))].filter(Number.isFinite);
    const min = Math.min(m.minimum,...bounds)-.015, max = Math.max(m.maximum,...bounds)+.015, span = Math.max(.02,max-min);
    const x = index => 46 + index * 480 / Math.max(1,values.length-1), y = value => 164 - (value-min)/span*132;
    const grid = Array.from({length:4},(_,index) => {const value=min+(max-min)*index/3;return '<line x1="46" x2="526" y1="'+y(value)+'" y2="'+y(value)+'"/><text x="38" y="'+(y(value)+4)+'" text-anchor="end">'+fmt(value,2)+'</text>';}).join('');
    const path = values.map((value,index) => (index ? 'L' : 'M')+x(index).toFixed(2)+','+y(value).toFixed(2)).join('');
    return '<div class="dr-voltage-chart"><svg viewBox="0 0 560 200" role="img" aria-label="当前断面母线电压分布"><g class="dr-chart-grid">'+grid+'</g><path class="dr-chart-line" d="'+path+'"/><circle class="dr-chart-min" cx="'+x(m.minimumIndex)+'" cy="'+y(m.minimum)+'" r="4"/><text x="46" y="188">'+h(P.case.buses[0].id)+'</text><text x="526" y="188" text-anchor="end">'+h(P.case.buses.at(-1).id)+'</text><text x="46" y="18">电压 / p.u.</text></svg></div>';
  }
  function tableHTML(headers, rows, label) {
    return '<div class="dr-data-table" tabindex="0" role="region" aria-label="' + h(label) + '"><table><thead><tr>' + headers.map(label => '<th>' + h(label) + '</th>').join('') + '</tr></thead><tbody>' + rows.map(row => '<tr>' + row.map(value => '<td>' + value + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';
  }
  function voltageHTML(result) {
    const m = metrics(result), query = String(s().resultBusQuery || '').trim().toLowerCase();
    const rows = (P.case?.buses || []).map((bus,index) => ({bus,index,value:m.after.vm?.[index],delta:Math.max(0,(m.lower[index]??0)-(m.after.vm?.[index]??0),(m.after.vm?.[index]??0)-(m.upper[index]??Infinity))})).filter(item => !query || (item.bus.id+' '+busName(item.bus.id)).toLowerCase().includes(query)).sort((a,b) => b.delta-a.delta || a.index-b.index);
    return '<div class="dr-metrics dr-two">' + metricCard('最低电压',fmt(m.minimum,5),'p.u.') + metricCard('越限母线',m.violations === null ? '—' : String(m.violations),'个',m.violations > 0 ? 'is-warn' : '') + '</div>' + voltageChart(result) + '<div class="dr-table-toolbar"><h3>母线电压</h3><input id="result-bus-query" aria-label="筛选母线名称或编号" placeholder="筛选母线名称或编号" value="' + h(s().resultBusQuery || '') + '"></div>' + tableHTML(['母线','电压 / p.u.','运行限值','状态'],rows.map(item => [objectButton(item.bus.id,busName(item.bus.id)),numericText(fmt(item.value,5)),numericText(fmt(m.lower[item.index],3)+' – '+fmt(m.upper[item.index],3)),pill(!Number.isFinite(item.value) ? '数据缺失' : item.delta > 1e-6 ? '越限' : '正常',item.delta > 1e-6 ? 'warn' : 'success')]),'母线电压明细') + (rows.length ? '' : '<p class="dr-no-rows">没有匹配的母线</p>');
  }
  function generatorsHTML(result) {
    const m = metrics(result), generators = P.resultGenerators?.(result) || P.case.generators;
    const selected = generators.some(generator => generator.id === s().chartGen) ? s().chartGen : 'total', rows = generators.map((generator,index) => ({generator,index})).filter(item => selected === 'total' || item.generator.id === selected);
    const options = [['total','全部机组'],...generators.map(generator => [generator.id,generator.id+' · '+busName(generator.bus)])];
    const beforeAvailable=Array.isArray(m.period?.before?.pg);
    const kpis=beforeAvailable ? metricCard('调整前总出力',fmt(m.generationBefore),'MW')+metricCard('调整后总出力',fmt(m.generation),'MW') : metricCard('当前时段总出力',fmt(m.generation),'MW')+metricCard('运行机组',String(m.after.gen_status?.filter(value=>value===1).length ?? generators.length),'台');
    const headers=beforeAvailable?['机组 / 母线','调整前 / MW','调整后 / MW','变化 / MW']:['机组 / 母线','有功 / MW','无功 / Mvar','状态'];
    const cells=rows.map(({generator,index})=>{
      const label=objectButton(generator.id)+'<span class="dr-cell-secondary">'+numericText(busName(generator.bus))+'</span>';
      return beforeAvailable?[label,numericText(fmt(m.before.pg?.[index])),numericText(fmt(m.after.pg?.[index])),numericText(fmt(m.after.pg[index]-m.before.pg[index]))]:[label,numericText(fmt(m.after.pg?.[index])),numericText(fmt(m.after.qg?.[index])),pill(m.after.gen_status?.[index]===0?'退出':'运行',m.after.gen_status?.[index]===0?'warn':'success')];
    });
    return '<div class="dr-metrics dr-two">'+kpis+'</div><div class="dr-table-toolbar"><h3>机组出力</h3><select id="chart-generator" aria-label="筛选机组">'+options.map(([value,label])=>'<option value="'+h(value)+'"'+(selected===value?' selected':'')+'>'+h(label)+'</option>').join('')+'</select></div>'+tableHTML(headers,cells,'机组出力明细');
  }
  function horizonControls(result) {
    if(!result || result.periods.length<2)return '';
    const selected=s().period||0,minutes=result.period_minutes||15;
    const modes=result.scenarios||[];
    const disabled=s().busy || D.isAutoRunning?.()?' disabled':'';
    const mode=modes.length?'<label>运行方式<select id="result-scenario" aria-label="运行方式"'+disabled+'>'+modes.map(item=>'<option value="'+h(item.id)+'"'+(item.id===result.selected_scenario?' selected':'')+'>'+h(item.label)+'</option>').join('')+'</select></label>':'<strong>4小时运行计划</strong>';
    return '<div class="dr-horizon-controls"><div class="dr-horizon-head">'+mode+'<span>第 '+(selected+1)+' 时段 · '+(selected*minutes)+'—'+((selected+1)*minutes)+' 分钟</span></div><div class="dr-periods" role="group" aria-label="16个运行时段">'+result.periods.map((period,index)=>'<button type="button" data-period="'+index+'" aria-pressed="'+(index===selected)+'" title="第'+(index+1)+'时段，起点后'+(index*minutes)+'至'+((index+1)*minutes)+'分钟"'+disabled+'>T'+String(index+1).padStart(2,'0')+'</button>').join('')+'</div></div>';
  }
  function periodsHTML(result) {
    const rows=result.periods.map((period,index)=>({index,minimum:Math.min(...period.after.vm),generation:total(period.after.pg),loss:firstNumber(period.recorded?.loss_MW,period.after.loss_mw)}));
    const values=rows.map(row=>row.minimum),low=Math.min(...values)-.002,high=Math.max(...values)+.002;
    const x=index=>38+index*476/Math.max(1,rows.length-1),y=value=>100-(value-low)/Math.max(.004,high-low)*74;
    const line=values.map((value,index)=>(index?'L':'M')+x(index).toFixed(2)+','+y(value).toFixed(2)).join('');
    const chart='<div class="dr-horizon-chart"><div><strong>最低电压变化</strong><span>p.u.</span></div><svg viewBox="0 0 550 135" role="img" aria-label="16时段最低母线电压变化"><path class="dr-chart-line" d="'+line+'"/>'+rows.map(row=>'<circle class="dr-chart-min" cx="'+x(row.index)+'" cy="'+y(row.minimum)+'" r="3"/><text x="'+x(row.index)+'" y="125" text-anchor="middle">'+(row.index+1)+'</text>').join('')+'</svg></div>';
    return chart+tableHTML(['时段','最低电压 / p.u.','总出力 / MW','网损 / MW'],rows.map(row=>['<button type="button" class="dr-object" data-period="'+row.index+'">T'+String(row.index+1).padStart(2,'0')+'</button>',numericText(fmt(row.minimum,5)),numericText(fmt(row.generation)),numericText(fmt(row.loss))]),'16时段运行指标');
  }

  function emptyResult(solve) {
    if (!s().busy && D.executionStatus?.() === 'service-required') {
      return '<div class="dw-empty dr-result-empty dr-service-required">' + icon('bolt') + '<h3>当前条件需要重新计算</h3><p>连接 MATLAB + COPT 计算服务后，即可提交当前模型并接收新结果。</p><div class="dr-service-actions">' + button('设置计算服务','dispatch-configure-solver',true) + button('导出计算请求','dispatch-export-solver-request') + '</div></div>';
    }
    if(solve && s().busy) return '<div class="dw-empty dr-result-empty" id="dispatch-solve-progress">'+solveProgressHTML()+'</div>';
    return '<div class="dw-empty dr-result-empty">' + icon('chart') + '<h3>' + (s().busy ? '正在形成运行方案' : solve ? '等待计算结果' : '当前任务尚无结果') + '</h3><p>' + (s().busy ? '关键指标将在方案就绪后显示。' : '完成当前方案计算后，查看电压、出力和网架状态。') + '</p>' + (!solve && !s().busy ? (s().compiled ? D.workspaceUI.nextButton('dispatch-open-solve','运行方案计算') : button('返回建模','dispatch-back-model',true)) : '') + '</div>';
  }
  function resultsHTML(result, solve) {
    const tab = solve ? 'overview' : activeTab();
    let body = result && !solve ? tab === 'overview' ? overviewHTML(result) : tab === 'map' || tab === 'geography' ? mapHTML(result,tab === 'map' ? 'topology' : 'geography') : tab === 'voltage' ? voltageHTML(result) : tab === 'periods' ? periodsHTML(result) : generatorsHTML(result) : emptyResult(solve);
    if (solve && result) {
      const ready=calculationState(result).done;
      body='<div class="dw-empty dr-result-empty dr-result-ready">' + icon(ready?'check':'chart') + '<h3>' + (ready?'运行方案已就绪':'运行结果已返回') + '</h3><p>' + (ready?(D.isAutoRunning?.()?'进入结果分析，查看关键指标与设备调整。':'点击「下一步」，查看关键指标与设备调整。'):'正在核对运行结果。') + '</p></div>';
    }
    let footer = '';
    if (solve) {
      const next = result && calculationState(result).done
        ? D.workspaceUI.nextButton('dispatch-open-result','查看方案结果')
        : D.workspaceUI.nextButton('dispatch-run','运行方案计算');
      footer = '<footer class="dw-panel-footer dr-panel-footer">' + next + '</footer>';
    }
    return '<section class="dw-panel dr-result-panel"><header class="dw-panel-head"><div class="dw-panel-title">' + icon('chart') + '<h3>' + (solve ? '关键结果' : '结果分析') + '</h3></div>' + (result ? '<div class="dr-export-actions">' + button('导出报告','export-run') + button('导出数据','export-result') + '</div>' : pill(D.rangeLabel())) + '</header>' + (solve?'':horizonControls(result)) + tabBar(result,solve) + '<div class="dw-panel-body dr-result-body is-' + h(tab) + '" id="dispatch-result-content">' + body + '</div>' + footer + '</section>';
  }
  function page(solve) {
    const result = current();
    return '<section class="dispatch-workspace dw-workspace dr-workspace" aria-label="' + (solve ? '方案计算' : '结果分析') + '"><div class="dw-split">' + processHTML(result,solve) + resultsHTML(result,solve) + '</div>' + (D.composerHTML?.() || '') + '</section>';
  }
  const previousGraphics = P.bindGraphics;
  const boundGraphics = new WeakSet();
  P.bindGraphics = function (...args) {
    const stage = document.querySelector('.dr-network-view [data-map-stage]');
    const svg = stage?.querySelector('#network-svg'), world = svg?.querySelector('#map-world');
    if(svg && boundGraphics.has(svg))return;
    const fallback=()=>{if(svg)boundGraphics.add(svg);return previousGraphics?.apply(this,args);};
    if (!stage || !svg || !world || typeof world.getBBox !== 'function') return fallback();
    // Fit the real SVG geometry, including county labels and any supplied points.
    // The original geographic projection and electrical positions are unchanged.
    let box;
    try { box = world.getBBox(); } catch { return fallback(); }
    if (![box.x,box.y,box.width,box.height].every(Number.isFinite) || box.width <= 0 || box.height <= 0) return fallback();
    boundGraphics.add(svg);
    const padding = 12, viewport = {x:box.x-padding,y:box.y-padding,width:box.width+padding*2,height:box.height+padding*2};
    svg.setAttribute('viewBox', [viewport.x,viewport.y,viewport.width,viewport.height].join(' '));
    const apply = () => {
      const transform = s().mapTransform;
      world.setAttribute('transform', 'translate(' + transform.x + ' ' + transform.y + ') scale(' + transform.scale + ')');
    };
    const point = event => {
      const position = svg.createSVGPoint(), matrix = svg.getScreenCTM();
      position.x = event.clientX; position.y = event.clientY;
      return matrix ? position.matrixTransform(matrix.inverse()) : null;
    };
    const zoom = (factor, center = {x:viewport.x+viewport.width/2,y:viewport.y+viewport.height/2}) => {
      const transform = s().mapTransform, scale = Math.max(.5,Math.min(8,transform.scale*factor)), ratio = scale/transform.scale;
      transform.x = center.x - (center.x-transform.x)*ratio;
      transform.y = center.y - (center.y-transform.y)*ratio;
      transform.scale = scale; apply();
    };
    stage.querySelectorAll('[data-map-action]').forEach(control => control.addEventListener('click', () => {
      const action = control.dataset.mapAction;
      if (action === 'in') zoom(1.25);
      else if (action === 'out') zoom(.8);
      else if (action === 'reset') {s().mapTransform={scale:1,x:0,y:0};apply();}
      else if (action === 'export') {
        const clone = svg.cloneNode(true), style = document.createElementNS('http://www.w3.org/2000/svg','style');
        style.textContent = '.region{fill:#eaf0f3;stroke:white;stroke-width:2}.county-name{font:16px sans-serif;fill:#647e90}.edge{stroke:#becbd6;fill:none;stroke-width:1}.edge.open{stroke:#a85164;stroke-dasharray:5 3;stroke-width:2}.edge.heavy{stroke:#d69b48}.node{fill:#7f9c99}.node.gen{fill:#6c8daf}.node.over{fill:#b85f70}.selected{stroke:#7d2c43;stroke-width:3}';
        clone.prepend(style); P.download('电网运行视图.svg',new XMLSerializer().serializeToString(clone),'image/svg+xml');
      }
    }));
    stage.addEventListener('wheel', event => {const center=point(event);if(!center)return;event.preventDefault();zoom(event.deltaY<0?1.12:.89,center);},{passive:false});
    let drag = null;
    svg.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      const position = point(event); if (!position) return;
      drag={x:position.x,y:position.y,clientX:event.clientX,clientY:event.clientY,ox:s().mapTransform.x,oy:s().mapTransform.y,moved:false};
      svg.setPointerCapture(event.pointerId);
    });
    svg.addEventListener('pointermove', event => {
      if (!drag) return;
      const position=point(event);if(!position)return;
      if(Math.hypot(event.clientX-drag.clientX,event.clientY-drag.clientY)>4)drag.moved=true;
      s().mapTransform.x=drag.ox+position.x-drag.x;s().mapTransform.y=drag.oy+position.y-drag.y;apply();
    });
    const release = event => {
      const moved=drag?.moved;drag=null;
      if(svg.hasPointerCapture(event.pointerId))svg.releasePointerCapture(event.pointerId);
      if(event.type==='pointercancel'||moved)return;
      const target=document.elementFromPoint(event.clientX,event.clientY)?.closest('[data-object],[data-county]');
      if(target?.dataset.object){s().selection=target.dataset.object;P.render();}
      else if(target?.dataset.county)P.toast(target.dataset.county);
    };
    svg.addEventListener('pointerup',release);svg.addEventListener('pointercancel',release);
  };
  D.legacyResultView = P.views.result;
  D.resultUI = {solveProgressHTML,narrationLineHTML:numericText,metrics,calculationState,overviewHTML,deviceAdjustments,voltageHTML,generatorsHTML,periodsHTML,horizonControls,activeTab,processHTML,resultsHTML,current,present,preparePresentation,hasPresented,resetPresentation,presentationSnapshot};
  P.views.solve = () => page(true);
  P.views.result = () => page(false);
})(window.PA);
