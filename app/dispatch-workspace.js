/* Focused natural-language dispatch workspace. Presentation only. */
(function (P) {
  'use strict';
  const D = P.dispatch;
  if (!D) return;
  const s = P.state, h = P.h, S = P.dispatchStream;
  const oldModel = P.views.model;
  const streamSnapshot = () => S.viewSnapshot?.() || S.snapshot();
  const presentationSnapshot = () => P.dispatchPresentation?.viewSnapshot?.() || P.dispatchPresentation?.snapshot?.() || {active:false};
  const mathCache = new Map(), modelCache = new WeakMap();
  let homeMapCache = null;
  const visitedRequirements = new WeakSet();
  const text = value => String(value ?? '');
  const array = value => Array.isArray(value) ? value : [];
  const isBusy = () => !!s.busy || !!D.isAutoRunning?.() || presentationSnapshot().active || ['analyzing', 'building', 'computing', 'running'].includes(D.state.status);
  const numericText = value => P.dispatchNumericText ? P.dispatchNumericText(value) : h(value);
  const icon = name => '<svg class="dw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ({
    message: '<path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-4 3v-10A7.5 7.5 0 0 1 9.5 4h3A7.5 7.5 0 0 1 20 11.5Z"/><path d="M7 9h8M7 13h5"/>',
    model: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5M3 16l9 5 9-5"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    object: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    sliders: '<path d="M4 7h16M4 17h16M8 3v8M16 13v8"/>',
    spark: '<path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3Z"/>',
    edit: '<path d="m16 3 5 5L8 21H3v-5Z"/><path d="m13 6 5 5"/>',
    formula: '<path d="M18 4H6l7 8-7 8h12"/>',
    map: '<path d="m9 18-6 3V6l6-3 6 3 6-3v15l-6 3-6-3Z"/><path d="M9 3v15M15 6v15"/>'
  }[name] || '') + '</svg>';
  const button = (label, action, primary = false, disabled = false, className = '') => '<button type="button" class="dw-button' + (primary ? ' is-primary' : '') + (className ? ' '+h(className) : '') + '" data-action="' + h(action) + '"' + (disabled || isBusy() ? ' disabled' : '') + '>' + h(label) + '</button>';
  const math = (expression, label) => {
    const key = JSON.stringify([expression,label]);
    if (mathCache.has(key)) return mathCache.get(key);
    const html = P.mathHTML ? P.mathHTML(expression, {label}) : '<span class="dw-muted">公式排版尚未就绪</span>';
    if (mathCache.size >= 512) mathCache.delete(mathCache.keys().next().value);
    mathCache.set(key,html);
    return html;
  };
  const fieldNames = {PD:'有功负荷', QD:'无功负荷', VMIN:'电压下限', VMAX:'电压上限', PG:'有功出力', QG:'无功出力', PMIN:'出力下限', PMAX:'出力上限', QMIN:'无功下限', QMAX:'无功上限', RATE_A:'额定电流', BR_STATUS:'线路状态', GEN_STATUS:'机组状态', BR_R:'线路电阻', BR_X:'线路电抗'};

  function emptyHTML(title, description = '', kind = 'model') {
    return '<div class="dw-empty"><span class="dw-empty-icon">' + icon(kind) + '</span><h3>' + h(title) + '</h3>' + (description ? '<p>' + h(description) + '</p>' : '') + '</div>';
  }
  function panelHTML(title, body, options = {}) {
    return '<section class="dw-panel' + (options.className ? ' ' + h(options.className) : '') + '"' + (options.label ? ' aria-label="' + h(options.label) + '"' : '') + '><header class="dw-panel-head"><div class="dw-panel-title">' + (options.icon ? icon(options.icon) : '') + '<h3>' + h(title) + '</h3></div>' + (options.tools || '') + '</header><div class="dw-panel-body"' + (options.id ? ' id="' + h(options.id) + '"' : '') + '>' + body + '</div>' + (options.footer ? '<footer class="dw-panel-footer">' + options.footer + '</footer>' : '') + '</section>';
  }
  function sectionTabs(items, current, kind) {
    return '<div class="dw-section-tabs" role="group" aria-label="' + (kind === 'view' ? '建模视图' : '模型内容') + '">' + items.map(([id, label]) => '<button type="button" data-dispatch-' + kind + '="' + h(id) + '" aria-pressed="' + (current === id) + '"' + (isBusy() ? ' disabled' : '') + '>' + h(label) + '</button>').join('') + '</div>';
  }
  function summaryHTML(summary=D.summary?.() || {}) {
    const cells = [
      ['业务场景', summary.scenario || '待识别'],
      ['建模级别', summary.level || '自动判定'],
      ['涉及对象', Number.isFinite(summary.objectCount) && s.draft ? summary.objectCount + ' 个' : '—'],
      ['计算范围', D.rangeLabel()]
    ];
    return '<dl class="dw-summary" aria-label="需求摘要">' + cells.map(([label, value]) => '<div><dt>' + h(label) + '</dt><dd title="' + h(value) + '">' + h(value) + '</dd></div>').join('') + '</dl>';
  }
  function messagesHTML({compact = false, animate = true} = {}) {
    const messages = array(D.state.messages);
    const shown = compact ? messages.filter(message=>message.role==='user').slice(-1) : messages.slice();
    if (!shown.length && s.prompt && s.draft) shown.push({role: 'user', text: s.prompt});
    return shown.map((message, index) => {
      const user = message.role === 'user';
      return '<article class="dw-message ' + (user ? 'is-user' : 'is-assistant') + (animate ? '' : ' dw-history-message') + '"' + (animate ? ' style="--dw-order:' + Math.min(index, 6) + '"' : '') + '><div class="dw-message-label"><span class="dw-message-avatar">' + (user ? icon('message') : icon('spark')) + '</span><strong>' + (user ? '调度需求' : '调度智能体') + '</strong></div><p>' + numericText(message.text || '') + '</p></article>';
    }).join('');
  }
  function historyHTML() {
    const count=array(D.state.messages).length;
    if(count<2)return '';
    return '<details class="dw-chat-history"><summary><span>历史对话</span><span class="dw-history-count">'+count+' 条</span><span class="dw-core-chevron" aria-hidden="true"></span></summary><div class="dw-history-scroll" role="region" aria-label="当前任务历史对话" tabindex="0">'+messagesHTML({animate:false})+'</div></details>';
  }
  function conditionsHTML({title = true} = {}) {
    const rows = array(D.conditions?.());
    if (!rows.length) return '';
    return (title ? '<h4 class="dw-subheading">调度条件</h4>' : '') + '<ol class="dw-conditions">' + rows.map((condition, index) => '<li class="dw-condition" style="--dw-order:' + Math.min(index, 8) + '" data-dispatch-condition="' + h(condition.id || index) + '"><span class="dw-condition-number">' + (index + 1) + '</span><div><h4>条件 ' + (index + 1) + '</h4><p>' + numericText(condition.text || '') + '</p>' + (array(condition.objects).length ? '<div class="dw-object-chips">' + condition.objects.map(object => '<span>' + h(typeof object === 'string' ? object : object.id || object.name || '') + '</span>').join('') + '</div>' : '') + '</div></li>').join('') + '</ol>';
  }
  // The request page is a short review of the same conditions used by the
  // compiler. Extra conditions are grouped, never discarded or auto-accepted.
  function coreConditionPreview(row,index) {
    const value=String(row.text||''), ids=array(row.objects).map(object=>typeof object==='string'?object:object.id||object.name||'').filter(Boolean).join('、');
    let match;
    if ((match=value.match(/从\s*([\d.,+-]+)\s*MW\s*调减\s*([\d.,+-]+)\s*MW，调整后为\s*([\d.,+-]+)\s*MW/))) return {title:'机组调整',text:ids+'\n'+match[1]+' → '+match[3]+' MW\n调减 '+match[2]+' MW'};
    if ((match=value.match(/负载率控制在\s*([\d.,+-]+)%/))) return {title:'线路限额',text:ids+'\n负载率 ≤ '+match[1]+'%'};
    if ((match=value.match(/合计出力不超过\s*([\d.,+-]+)\s*MW/))) {
      const ratio=value.match(/的\s*([\d.,+-]+)%/);
      return {title:'机群限发',text:ids+'\n合计 ≤ '+match[1]+' MW'+(ratio?'\n装机的 '+ratio[1]+'%':'')};
    }
    if ((match=value.match(/(?:各自在|的出力在)\s*([\d.,+-]+)\s*至\s*([\d.,+-]+)\s*MW/))) return {title:'机组边界',text:ids+'\n'+match[1]+' 至 '+match[2]+' MW'};
    if ((match=value.match(/合计有功潮流不超过\s*([\d.,+-]+)\s*MW/))) {
      const direction=value.match(/，(.+?)\s*向外的/);
      return {title:'断面限额',text:ids+'\n合计 ≤ '+match[1]+' MW'+(direction?'\n'+direction[1]+' 向外':'')};
    }
    if (/检修退出运行/.test(value)) return {title:'检修停运',text:ids+'\n退出运行'+(/不计入主动开断/.test(value)?'\n不计主动开断':'')};
    if (/按检修后的接线重新计算潮流/.test(value)) return {title:'潮流调整',text:'按检修接线\n重算全网潮流'};
    if ((match=value.match(/主动开断至多\s*([\d.,+-]+)\s*条/))) return {title:'开断上限',text:'最多 '+match[1]+' 条'+(/保持全网连通/.test(value)?'\n保持全网连通':'')+(/保障全部负荷供电/.test(value)?'\n保障全部供电':'')};
    if (/尽量减少新能源弃电/.test(value)) return {title:'优化目标',text:'满足运行约束\n尽量减少弃电'};
    if (/保持线路.+投运/.test(value)) return {title:'线路状态',text:ids+'\n保持投运\n遵守线路限额'};
    if ((match=value.match(/的(.+?)调整为\s*([\d.,+-]+)\s*([^。]+)\.?。?$/))) {
      const title=match[1]==='有功负荷'?'负荷调整':match[1]==='电压上限'?'电压上限':match[1]==='电压下限'?'电压下限':match[1]==='额定电流'?'额定电流':match[1];
      return {title,text:ids+'\n'+match[2]+' '+match[3].replace(/。$/,'')};
    }
    if (/保持现有接线和模型结构/.test(value)) return {title:'模型结构',text:'保持现有接线\n仅更新指定参数'};
    if (/校核母线电压、机组出力与线路运行限额/.test(value)) return {title:'安全校核',text:'母线电压\n机组出力\n线路运行限额'};
    return {title:'条件 '+(index+1),text:value};
  }
  let requestGroupsCache;
  function requestGroups(snapshot) {
    if (snapshot?.runId && requestGroupsCache?.runId===snapshot.runId && requestGroupsCache.spec===s.draft) return requestGroupsCache.groups;
    const rows = array(D.conditions?.());
    const buckets = rows.length > 4 ? [...rows.slice(0, 3).map(row => [row]), rows.slice(3)] : rows.map(row => [row]);
    const groups = buckets.map((rows,index) => {
      const compact=rows.length===1 ? coreConditionPreview(rows[0],index) : {title:'其他约束',text:rows.length+' 项运行约束\n展开查看完整要求'};
      return {rows,compact,letters:Array.from(compact.text),size:rows.reduce((sum,row)=>sum+Math.max(1,Array.from(row.text).length),0)};
    });
    if (snapshot?.runId) requestGroupsCache={spec:s.draft,runId:snapshot.runId,groups};
    return groups;
  }
  function previewText(group, visible) {
    const count=visible.reduce((sum,row)=>sum+Array.from(row.text).length,0);
    return group.letters.slice(0,Math.ceil(group.letters.length*count/group.size)).join('');
  }
  function requestPreviewText(snapshot) {
    const index=snapshot.currentCondition?.index;
    if (!Number.isInteger(index)) return '';
    const group=requestGroups(snapshot)[Math.min(index,3)];
    if (!group) return '';
    const start=Math.min(index,3);
    return previewText(group,[...snapshot.visibleConditions.slice(start),{text:snapshot.currentText}]);
  }
  function coreConditionsHTML(snapshot = null) {
    const groups=requestGroups(snapshot);
    if (!groups.length) return '';
    const revealed = snapshot ? new Map(array(snapshot.visibleConditions).map(row => [row.id, row])) : null;
    const visibleRow = row => !snapshot ? row : revealed.get(row.id) || (snapshot.currentCondition?.id === row.id ? {...row, text:snapshot.currentText, current:true} : null);
    return '<section class="dw-core-review" data-dom-key="request-review" aria-label="核心调度条件"><h4 class="dw-subheading">核心条件</h4><ol class="dw-core-conditions" style="--dw-core-count:'+groups.length+'">' + groups.map((group,index) => {
      const visible = group.rows.map(visibleRow).filter(Boolean);
      const title = group.compact.title;
      const current = visible.some(row => row.current);
      const preview = snapshot && (visible.length<group.rows.length || current) ? previewText(group,visible) : group.compact.text;
      const head = '<span class="dw-core-heading"><span class="dw-condition-number">'+(index+1)+'</span><strong>'+h(title)+'</strong></span>';
      const previewHTML = '<span class="dw-core-preview">'+numericText(preview)+(current?'<span class="ds-cursor" aria-hidden="true"></span>':'')+'</span>';
      const full = visible.map(row => '<div class="dw-core-detail" data-dispatch-condition="'+h(row.id)+'"><p>'+numericText(row.text)+'</p>'+(array(row.objects).length?'<div class="dw-object-chips">'+row.objects.map(object=>'<span>'+h(typeof object==='string'?object:object.id||object.name||'')+'</span>').join('')+'</div>':'')+'</div>').join('');
      return '<li class="dw-core-condition'+(snapshot?' is-streaming':'')+(!visible.length?' is-pending':'')+'" data-core-condition="'+(index+1)+'"><details class="dw-core-disclosure"><summary aria-label="查看'+h(title)+'详情">'+head+previewHTML+'<span class="dw-core-more" aria-hidden="true">详情<span class="dw-core-chevron"></span></span></summary><div class="dw-core-details">'+full+'</div></details></li>';
    }).join('')+'</ol></section>';
  }
  function requestStreamHTML(snapshot) {
    const complete = snapshot.status==='complete';
    const source = snapshot.sourceText ? '<article class="ds-source"><span>调度需求</span><p>'+numericText(snapshot.sourceText)+'</p></article>' : '';
    const paragraph=(row,current)=>'<p data-dispatch-condition="'+h(row.id)+'"'+(current?' class="is-current"':'')+'><span data-stream-text>'+numericText(row.text)+'</span>'+(current?'<span class="ds-cursor" aria-hidden="true"></span>':'')+'</p>';
    const transcript=array(snapshot.visibleConditions).map(row=>paragraph(row,false)).join('')+(snapshot.currentCondition?paragraph({id:snapshot.currentCondition.id,text:snapshot.currentText},true):'');
    return '<section class="ds-conversation dw-request-stream" aria-label="需求识别输出" aria-busy="'+!complete+'">'+source+S.statusHTML()+coreConditionsHTML(snapshot)+'<div class="dw-condition-transcript" data-dom-key="recognition-text">'+transcript+'</div></section>';

  }
  // Only the action that advances the current manual task receives the tap cue.
  function nextAction(input = D.state.input) {
    if (isBusy()) return '';
    const typed = text(input).trim();
    if (!s.draft) return typed && typed.length <= 40000 ? 'dispatch-submit' : '';
    if (typed || D.state.pendingRequest || D.state.pendingConstraint) return '';
    if (s.page === 'request') {
      return D.canBuild() && !s.compiled && !visitedRequirements.has(s.draft) && !D.state.error ? 'dispatch-build' : '';
    }
    if (s.page === 'model') {
      if (!s.compiled) return D.canBuild() ? 'dispatch-build' : '';
      return !D.currentResult() ? 'dispatch-open-solve' : '';
    }
    if (s.page === 'result' && s.compiled && !D.currentResult()) return 'dispatch-open-solve';
    if (s.page === 'solve') {
      if (D.currentResult() && D.state.progress.done) return 'dispatch-open-result';
      return s.compiled || D.canBuild() ? 'dispatch-run' : '';
    }
    return '';
  }
  function nextButton(action, description, disabled = false, extraClass = '') {
    const guided = !disabled && action === nextAction();
    const classes = ['dw-button', 'is-primary', 'dw-advance', extraClass, guided ? 'dw-next-step' : ''].filter(Boolean).join(' ');
    return '<button type="button" class="' + classes + '" data-action="' + action + '" title="' + h(description) + '"' +
      (disabled || isBusy() ? ' disabled' : '') + '>下一步' + tapGuide + '</button>';
  }
  function objectsHTML(rows=array(D.objects?.()), revealing=false) {
    if (revealing && !rows.length) return '<div class="dw-object-table"></div>';
    if (!rows.length) return emptyHTML(s.draft ? '等待补充对象' : '对象与参数将显示在这里', s.draft ? '在下方补充设备编号或调整数值。' : '输入需求后，自动提取设备与调整参数。', 'object');
    return '<div class="dw-object-table"><table><thead><tr><th scope="col">对象</th><th scope="col">参数</th><th scope="col">数值</th></tr></thead><tbody>' + rows.map(item => {
      const name = item.name || item.id || '未识别对象';
      let value = item.value;
      if (value == null || value === '') value = '待补充';
      else if (typeof value === 'number' && Number.isFinite(value)) value = P.num ? P.num(value, 6) : value;
      else if (Array.isArray(value)) value = value.join('、');
      else if (typeof value === 'object') value = '已识别';
      return '<tr data-dom-key="parameter-'+h(item.id+'-'+item.field)+'"><td><strong>' + h(name) + '</strong>' + (item.id && item.id !== name ? '<span>' + h(item.id) + '</span>' : '') + '</td><td>' + h(fieldNames[item.field] || item.field || '运行约束') + '</td><td class="dw-object-value">' + numericText(value) + (item.unit && value !== '待补充' ? '<span>' + h(item.unit) + '</span>' : '') + '</td></tr>';
    }).join('') + '</tbody></table></div>';
  }
  function missingHTML() {
    const missing = array(s.draft?.missing_information);
    if (!missing.length) return '';
    const descriptions = missing.map(item => typeof item === 'string' ? item : item.question || item.message || item.text || item.description || ((item.entity_id || item.object || '') + ' ' + (fieldNames[item.field] || item.field || '具体调整要求'))).filter(Boolean);
    return '<section class="dw-missing"><h4>还需要补充</h4><ul>' + descriptions.map(value => '<li>' + h(value) + '</li>').join('') + '</ul></section>';
  }
  function rangeHTML() {
    return '<div class="dw-range" role="group" aria-label="计算范围">' + [['single','单断面'],['4h','4小时']].map(([id,label])=>'<button type="button" data-dispatch-range="'+id+'" aria-pressed="'+(D.state.range===id)+'"'+(isBusy()?' disabled':'')+'>'+label+'</button>').join('') + '</div>';
  }
  function examplesHTML() {
    const examples = D.examples(), disabled = isBusy() ? ' disabled' : '';
    const homeIds = D.state.range === '4h' ? ['PLAN-4H','BAS-LOAD','Q2','Q4'] : ['BAS-LOAD','Q1','Q2','Q4'];
    const shortcuts = homeIds.map(id => examples.find(item => item.id === id)).filter(Boolean);
    const buttons = shortcuts.map(item=>'<button type="button" data-dispatch-example="'+h(item.id)+'" title="'+h(item.prompt)+'" aria-label="'+h(item.label+'：'+item.prompt)+'"'+disabled+'>'+h(item.label)+'</button>').join('');
    return '<section class="dw-examples" aria-label="调度需求快捷输入"><div class="dw-examples-title">常用调度场景</div><div class="dw-example-list">' + buttons + '<button type="button" class="dw-more-scenarios" data-ad-route="scenarios"'+disabled+'>更多调度场景</button></div></section>';
  }
  const scenarioDescriptions = {
    'BAS-LOAD':'评估母线负荷增长后的运行状态。',
    'BAS-VOLTAGE':'调整母线电压边界，复核运行电压。',
    'BAS-RATING':'调整线路额定电流，复核热稳限额。',
    Q1:'新能源大发时，通过机组调减缓解线路重载。',
    Q2:'按检修后的接线复核潮流与运行方式。',
    Q3:'按合计装机容量设置机组群出力上限。',
    Q4:'按送出方向控制多条线路的合计有功。',
    C01:'核查负荷增长时的电压与潮流。',
    C02:'在负荷增长时复核线路降额后的运行方案。',
    C03:'按新的电压和电流边界校核同一断面。',
    C04:'联合调整负荷、电压上限和线路额定电流。',
    C05:'在负荷增长时协调新能源调减和重载控制。',
    C06:'变更母线电压边界后复核新能源调减方案。',
    C07:'评估线路检修期间负荷增长的影响。',
    C08:'在检修后的网架上复核母线电压边界。',
    C09:'按增长后的负荷协调机组群合计出力。',
    C10:'在线路降额条件下控制机组群合计出力。',
    C11:'在负荷和电压边界变化时安排机组群限发。',
    C12:'同时约束母线电压和送出断面潮流。',
    C13:'在负荷增长和线路降额条件下复核送出能力。'
  };
  function scenarioCard(item) {
    const disabled = isBusy() ? ' disabled' : '';
    return '<article class="dw-scenario-card"><h4>'+h(item.title)+'</h4><p>'+h(scenarioDescriptions[item.id])+'</p>'+
      '<details><summary>需求模板</summary><p>'+h(item.prompt)+'</p></details>'+
      '<button type="button" class="dw-button" data-dispatch-example="'+h(item.id)+'" aria-label="'+h('使用模板 · '+item.title)+'"'+disabled+'>使用模板</button></article>';
  }
  function scenariosView() {
    const cases = P.benchmark.cases();
    const sections = [['L-Bas','设备参数调整'],['L-Pro','调度运行方式']].map(([level,label]) =>
      '<section class="dw-scenario-group"><h3>'+label+' <small>'+level+'</small></h3><div class="dw-scenario-cards">'+
      cases.filter(item => item.level === level).map(scenarioCard).join('')+'</div></section>').join('');
    return '<section class="dw-scenario-library"><header class="section-head"><div><h2>常用调度场景</h2><p>点击“使用模板”将调度需求填入输入框。可修改设备、参数和运行条件，再启动调度。</p></div></header>'+sections+'</section>';
  }
  function composerActionsHTML() {
    const busy=isBusy();
    const stoppable=presentationSnapshot().active || streamSnapshot().isActive || ['generating','presenting'].includes(P.dynamic?.state?.().status) || !!D.isAutoRunning?.() || ['computing','running'].includes(D.state.status);
    const stopLabel=D.isAutoRunning?.() || presentationSnapshot().active?'停止调度':['computing','running'].includes(D.state.status)?'停止计算':'停止生成';
    const inWorkflow = ['request','model','solve','result'].includes(s.page);
    const send = inWorkflow && !s.draft && !stoppable && !busy
      ? nextButton('dispatch-submit', '识别调度需求', false, 'dw-send')
      : '<button type="button" class="dw-button dw-send" data-action="'+(stoppable?'dispatch-stop':'dispatch-submit')+'"'+(busy&&!stoppable?' disabled':'')+'>'+(stoppable?stopLabel:busy?'处理中':s.draft?'补充条件':'识别需求')+'</button>';
    return send + button(D.isAutoRunning?.()?'调度中':'一键调度','dispatch-auto',true,busy,'dw-auto');
  }
  function composerHTML() {
    const hasDraft = !!s.draft;
    const input = text(D.state.input);
    const busy = isBusy();
    const placeholder = hasDraft ? '补充或修改条件，也可输入“打开结果分析”切换页面。' : '例如：将母线B3的有功负荷上调10%，保持现有模型结构不变。';
    const tools = s.page === 'request' ? '<div class="dw-workbench-tools" aria-label="工作台配置"><button type="button" class="dw-button dw-tool-button" data-action="model-config-open"'+(busy?' disabled':'')+'>'+icon('sliders')+'<span>模型配置</span></button><button type="button" class="dw-button dw-tool-button" data-action="system-data-open"'+(busy?' disabled':'')+'>'+icon('object')+'<span>导入系统数据</span></button></div>' : '';
    return '<div class="dw-composer-wrap" data-dom-key="composer">' + tools + (D.state.error ? '<div class="dw-error" role="alert">' + h(D.state.error) + '</div>' : '') + '<form class="dw-composer" id="dispatch-composer" aria-label="自然语言调度输入"><div class="dw-composer-label"><label for="dispatch-message">' + (hasDraft ? '继续对话' : '调度需求') + '</label><div class="dw-composer-options">' + rangeHTML() + '<span>' + (busy ? '正在处理' : 'Enter 发送') + '</span></div></div><div class="dw-composer-input"><textarea id="dispatch-message" rows="2" maxlength="40000" placeholder="' + h(placeholder) + '" aria-label="' + (hasDraft ? '补充调度条件' : '输入自然语言调度需求') + '"' + (busy ? ' disabled' : '') + '>' + h(input) + '</textarea><div class="dw-composer-actions">'+composerActionsHTML()+'</div></div></form></div>';
  }
  // The same button and ornament stay mounted while a pending edit toggles the hint.
  const tapGuide = '<span class="dw-tap-guide" aria-hidden="true"><svg viewBox="0 0 24 28" fill="white" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M7 15V5a2 2 0 0 1 4 0v7-3a1.8 1.8 0 0 1 3.6 0v3-1.8a1.8 1.8 0 0 1 3.6 0v3-1a1.8 1.8 0 0 1 3.6 0v5.4c0 2.8-1.2 4.7-2.9 6.4H10c-1.5-1.8-2.3-3-3.5-4.7l-3.8-5.1a1.8 1.8 0 0 1 2.6-2.4L7 15Z"/></svg></span>';
  function homeMapHTML() {
    if (!homeMapCache || homeMapCache.source !== P.geo) homeMapCache = {source:P.geo,html:P.geoPreview({fit:true})};
    return homeMapCache.html;
  }
  function requestSummaryHTML(snapshot=null) {
    const streaming=!!snapshot?.isActive;
    const summary=snapshot?.summary || D.summary?.() || {};
    const all=array(D.objects?.());
    let rows=all;
    if (streaming && snapshot.percent!==100) {
      const described=new Set([...array(snapshot.visibleConditions),snapshot.currentCondition].filter(Boolean)
        .flatMap(row=>array(row.objects).map(object=>typeof object==='string'?object:object?.id)));
      rows=all.filter(item=>described.has(item.id));
    }
    return summaryHTML(summary)+'<div class="dw-subheading-row"><h4>对象与参数</h4>'+
      (s.draft && Number.isFinite(summary.objectCount)?'<span>'+summary.objectCount+' 个对象</span>':'')+'</div>'+
      objectsHTML(rows,streaming)+missingHTML();
  }
  function requestView() {
    const summary = D.summary?.() || {};
    const messages = messagesHTML({compact:!!s.draft});
    const snapshot=streamSnapshot(), streaming=snapshot.isActive;
    const intro = '<div class="dw-intro"><span class="dw-intro-icon">' + icon('spark') + '</span><h2>向电力调度智能体描述需求</h2><p>用自然语言说明设备和运行要求，智能体将建立模型、计算方案并分析结果。</p></div>';
    const retained = snapshot.status==='complete' && snapshot.kind==='analyze' && !!s.draft;
    const conversation = streaming || retained ? requestStreamHTML(snapshot) : '<section>'+(messages || intro)+(s.draft ? coreConditionsHTML() : '')+'</section>';
    const assessmentEntry='<button type="button" class="file16-assessment-entry" data-action="file16-agent-open" aria-haspopup="dialog"'+
      (isBusy()?' disabled':'')+'>'+icon('check')+'建模与求解评测</button>';
    const left = panelHTML('需求对话', (!streaming ? historyHTML() : '') + '<div id="dispatch-request-stream">'+conversation+'</div>' + (!streaming ? examplesHTML() : ''), {icon:'message', id:'dispatch-conversation', className:'dw-conversation-panel', tools:streaming||(s.busy&&D.state.status==='analyzing') ? '<span class="dw-pill is-working">正在识别</span>' : assessmentEntry});
    const homeView = ['map','summary'].includes(D.state.requestView) ? D.state.requestView : s.draft ? 'summary' : 'map';
    const homeTabs = '<div class="dw-home-tabs" role="group" aria-label="首页右侧视图">' + [['map','大理地图'],['summary','需求摘要']].map(([id,label])=>'<button type="button" data-dispatch-home-view="'+id+'" aria-pressed="'+(homeView===id)+'"'+(isBusy()?' disabled':'')+'>'+label+'</button>').join('') + '</div>';
    const map = homeView==='map' ? '<div class="dw-home-map" aria-label="大理州县区概览"><div class="dw-home-map-heading"><strong>大理白族自治州</strong><span>区域概览</span></div><div class="dw-home-map-canvas">'+homeMapHTML()+'</div></div>' : '';
    const details = homeView==='summary' ? '<div id="dispatch-summary-stream">'+requestSummaryHTML(streaming?snapshot:null)+'</div>' : '';
    const ready = !!D.canBuild?.() && !isBusy();
    const right = panelHTML(homeView==='map'?'大理地图':'需求摘要', homeView==='map'?map:details, {icon:homeView==='map'?'map':'object', id:'dispatch-home-content', tools:homeTabs, className:'dw-summary-panel'+(homeView==='map'?' is-map-view':''), footer:'<span class="dw-footer-status">' + (streaming && s.draft ? '正在整理条件' : s.draft ? summary.ready ? icon('check') + '需求已整理' : '补充必要信息后继续' : '填写需求后点击「下一步」') + '</span>' + nextButton('dispatch-build', '生成调度模型', !ready)});
    return '<section class="dispatch-workspace dw-workspace dw-request-workspace"><div class="dw-split">' + left + right + '</div>' + composerHTML() + '</section>';
  }

  const templates = [
    {label:'母线电压', detail:'电压上限与下限', value:'将母线 [编号] 的电压范围设置为 [下限] 至 [上限] p.u.。'},
    {label:'机组出力', detail:'有功出力调整', value:'将机组 [编号] 的有功出力调整为 [数值] MW。'},
    {label:'线路限额', detail:'线路容量与负载率', value:'将线路 [编号] 的负载率控制在 [数值]% 以内。'},
    {label:'开断数量', detail:'限制主动开断数量', value:'允许主动开断的线路最多 [数量] 条。'},
    {label:'机组群限发', detail:'机组群出力上限', value:'将机组群 [机组编号] 的总出力控制在 [数值] MW 以内。'},
    {label:'设备状态', detail:'检修与投退要求', value:'线路 [编号] 检修停运，保持其余设备运行。'}
  ];
  function constraintEditorHTML() {
    return '<section class="dw-constraint-editor"><div class="dw-edit-intro"><h4>补充约束</h4><p>选择约束类型，在下方补全内容后发送。</p></div><div class="dw-template-grid">' + templates.map(item => '<button type="button" data-dispatch-template="' + h(item.value) + '"' + (isBusy() ? ' disabled' : '') + '><span>' + icon('sliders') + '<strong>' + h(item.label) + '</strong></span><small>' + h(item.detail) + '</small></button>').join('') + '</div>' + (array(D.conditions?.()).length ? '<div class="dw-current-conditions"><h4 class="dw-subheading">当前条件</h4>' + conditionsHTML({title:false}) + '</div>' : '') + '</section>';
  }
  function displayModel(compiled) {
    if (!compiled || typeof compiled !== 'object') return {parameters:[]};
    if (!modelCache.has(compiled)) modelCache.set(compiled,P.dispatchSymbols?.project(compiled) || {...compiled,parameters:[]});
    return modelCache.get(compiled);
  }
  function symbolValue(value) {
    if (value == null) return '';
    if (Array.isArray(value)) return value.map(symbolValue).filter(Boolean).join('、');
    if (typeof value === 'number') return Number.isFinite(value) ? (P.num ? P.num(value,6) : String(value)) : '';
    return typeof value === 'object' ? '' : String(value);
  }
  function symbolsHTML(display, visibleVariables) {
    const variables = visibleVariables == null ? array(display.variables) : array(display.variables).slice(0,visibleVariables);
    const entries = [...variables,...(visibleVariables == null || visibleVariables >= array(display.variables).length ? array(display.parameters) : [])];
    if (!entries.length) return emptyHTML('变量与参数正在生成', '模型形成后在此统一查看。', 'formula');
    return '<div class="dw-symbol-list">' + entries.map(item => {
      const current=symbolValue(item.value),kind=item.kind || '决策变量';
      return '<article class="dw-symbol-card" data-dispatch-variable="'+h(item.symbol || item.name)+'" data-symbol-kind="'+h(kind)+'"><div class="dw-symbol-heading"><div class="dw-symbol-expression">'+math(item.symbol || item.name,item.name || kind)+'</div><h4>'+h(item.name || kind)+'</h4><span class="dw-pill">'+h(kind)+'</span></div>'+(item.description && item.description!==item.name?'<p class="dw-symbol-description">'+h(item.description)+'</p>':'')+'<dl class="dw-symbol-meta"><div><dt>类型</dt><dd>'+h(item.domain || kind)+'</dd></div><div><dt>单位</dt><dd>'+h(item.unit || '—')+'</dd></div>'+(current?'<div class="dw-symbol-current"><dt>当前映射</dt><dd>'+numericText(current)+'</dd></div>':'')+'</dl></article>';
    }).join('') + '</div>';
  }
  function formulaCardHTML(id, snapshot) {
    const display=displayModel(snapshot.previewCompiled);
    const row=id==='objective' ? {id,name:'目标函数',expression:display.objective} : display.formulas.find(item=>item.id===id);
    if (!row) return '';
    return '<article class="ds-model-card'+(id==='objective'?' is-objective':'')+(snapshot.activeFormulaIds?.includes(id)?' dw-linked-formula':'')+'" data-dispatch-formula="'+h(id)+'"><h4>'+h(row.name)+'</h4>'+math(row.expression,row.name)+'</article>';
  }
  function streamSymbolsHTML(snapshot) {
    if (!snapshot.previewCompiled || !snapshot.visibleVariableCount) return '';
    const display=displayModel(snapshot.previewCompiled);
    if (snapshot.visibleFormulaIds?.length<1+array(display.formulas).length) return '';
    return '<h4 class="dw-subheading">变量与参数</h4>'+symbolsHTML(display,snapshot.visibleVariableCount);
  }
  function streamedFormulasHTML(snapshot, section) {
    if (!snapshot.previewCompiled) return S.modelHTML(section);
    const display=displayModel(snapshot.previewCompiled);
    if (section==='variables') return symbolsHTML(display,snapshot.visibleVariableCount);
    const rows=[{id:'objective',name:'目标函数',expression:display.objective,group:'objective'},...array(display.formulas)];
    const selected=rows.map((row,index)=>({...row,index})).filter(row=>section==='all'||(section==='objective'?['objective','definition'].includes(row.group):row.group!=='objective'&&row.group!=='definition'));
    const visibleIds=Array.isArray(snapshot.visibleFormulaIds)?new Set(snapshot.visibleFormulaIds):null;
    const isVisible=row=>visibleIds?visibleIds.has(row.id):row.index<snapshot.visibleFormulaCount;
    let visible=selected.filter(isVisible);
    if(section==='all'&&Array.isArray(snapshot.displayFormulaIds)){
      const positions=new Map(snapshot.displayFormulaIds.map((id,index)=>[id,index]));
      visible=visible.slice().sort((a,b)=>(positions.get(a.id)??rows.length+a.index)-(positions.get(b.id)??rows.length+b.index));
    }
    // The fixed panel header already announces building. A second status row
    // below the equations moves every time a card arrives and disrupts reading.
    return '<div class="ds-model-grid'+(section==='objective'?' is-objective':section==='all'?' is-complete-model':'')+'">' + visible.map(row=>formulaCardHTML(row.id,snapshot)).join('')+'</div>'+(section==='all'?'<div id="dispatch-stream-symbols">'+streamSymbolsHTML(snapshot)+'</div>':'');
  }
  function formulasHTML() {
    const snapshot=streamSnapshot(), section=snapshot.isActive?'all':(D.state.modelSection||'all');
    if (snapshot.isActive) return streamedFormulasHTML(snapshot,section);
    const compiled=s.compiled;
    if (!compiled) return emptyHTML('优化模型正在这里形成', s.draft ? '生成模型后查看目标函数与约束。' : '先输入调度需求。', 'formula');
    const display=displayModel(compiled), formulas=array(display.formulas);
    if(section==='all'){
      const generated=snapshot.status==='complete'&&snapshot.kind==='build'&&compiled.spec_hash&&snapshot.previewCompiled?.spec_hash===compiled.spec_hash;
      return streamedFormulasHTML({previewCompiled:compiled,visibleFormulaIds:['objective',...formulas.map(row=>row.id)],displayFormulaIds:generated?snapshot.displayFormulaIds:null,activeFormulaIds:[],visibleVariableCount:array(display.variables).length},'all');
    }
    if (section==='variables') return symbolsHTML(display);
    const selected=formulas.filter(formula=>section==='objective'?formula.group==='definition':formula.group!=='definition');
    const objectiveHTML=section==='objective' && display.objective ? '<article class="dw-equation is-objective" data-dispatch-formula="objective"><div class="dw-equation-title"><h4>目标函数</h4><span class="dw-pill">'+h(s.draft?.level || '优化模型')+'</span></div>'+math(display.objective,'优化目标函数')+'</article>' : '';
    const cards=selected.map((formula,index)=>'<article class="dw-equation" data-dispatch-formula="'+h(formula.id || index)+'" style="--dw-order:'+Math.min(index,7)+'"><div class="dw-equation-title"><h4>'+h(formula.name || '约束方程')+'</h4></div>'+math(formula.expression || '',formula.name || '约束方程')+'</article>').join('');
    return objectiveHTML+(cards?'<div class="dw-equation-grid">'+cards+'</div>':'') || emptyHTML('暂无约束方程','可在左侧添加约束条件。','formula');
  }
  function modelView() {
    if (s.draft && typeof s.draft === 'object') visitedRequirements.add(s.draft);
    if (!['studio', 'model', undefined].includes(s.tabs.model)) return oldModel();
    const summary = D.summary?.() || {};
    const view = D.state.modelView || 'process';
    const currentStream=streamSnapshot();
    const generated=currentStream.status==='complete'&&currentStream.kind==='build'&&s.compiled?.spec_hash&&currentStream.previewCompiled?.spec_hash===s.compiled.spec_hash;
    const leftBody = currentStream.isActive || (generated&&view!=='constraints') ? S.conversationHTML({includeComplete:!!generated}) : view === 'constraints' ? constraintEditorHTML() : (messagesHTML({compact:true}) || emptyHTML('从调度需求开始', '在下方输入需求，生成对应模型。', 'message')) + (array(D.conditions?.()).length ? '<div class="dw-model-conditions">' + conditionsHTML() + '</div>' : '');
    const left = panelHTML('建模对话', sectionTabs([['process','建模过程'],['constraints','约束编辑']],view,'view') + (!currentStream.isActive ? historyHTML() : '') + '<div id="dispatch-model-stream">'+leftBody+'</div>', {icon:'message',id:'dispatch-model-conversation',className:'dw-model-chat', tools:'<span class="dw-pill' + (s.compiled ? ' is-ready' : '') + '">' + h(summary.level || '自动判级') + '</span>'});
    const formulaSection = currentStream.isActive?'all':(D.state.modelSection||'all');
    const rightBody = sectionTabs([['all','完整模型'],['objective','目标函数'],['constraints','约束条件'],['variables','变量与参数']],formulaSection,'section') + '<div id="dispatch-model-formulas">'+formulasHTML()+'</div>';
    const footer = '<span class="dw-footer-status">' + (s.compiled ? icon('check') + '模型已生成' : '等待生成模型') + '</span>' + (s.compiled ? nextButton('dispatch-open-solve', '运行方案计算') : nextButton('dispatch-build', '生成调度模型', !D.canBuild()));
    const right = panelHTML('优化模型', rightBody, {icon:'formula',id:'dispatch-model-math',className:'dw-math-panel',tools:currentStream.isActive||s.busy?'<span class="dw-pill is-working">构建中</span>':s.compiled?button('导出模型','dispatch-export-model'):'<span class="dw-pill">'+h(D.rangeLabel())+'</span>',footer});
    return '<section class="dispatch-workspace dw-workspace dw-model-workspace"><div class="dw-split">' + left + right + '</div>' + composerHTML() + '</section>';
  }

  Object.assign(D, {composerHTML,panelHTML,emptyHTML,summaryHTML,rangeHTML,examplesHTML});
  D.workspaceUI = {nextButton,requestStreamHTML,requestSummaryHTML,requestPreviewText,formulaCardHTML,streamSymbolsHTML,formulasHTML,streamSnapshot,composerActionsHTML};
  P.views.request = requestView;
  P.views.scenarios = scenariosView;
  P.nav.push(['scenarios','常用调度场景','']);
  P.titles.scenarios = '常用调度场景';
  P.views.model = modelView;
  function updateNextHint(input) {
    const action = nextAction(input);
    P.el('view')?.querySelectorAll?.('.dw-advance').forEach(control=>{
      control.classList.toggle('dw-next-step', !control.disabled && control.dataset.action === action);
    });
  }
  if (typeof document !== 'undefined') document.addEventListener('input',event=>{
    if (event.target.id === 'dispatch-message') updateNextHint(event.target.value);
  });
  if (typeof document !== 'undefined') document.addEventListener('click',event=>{
    if (event.target?.closest?.('[data-dispatch-template]')) updateNextHint(D.state.input);
  });
  if (typeof document !== 'undefined') document.addEventListener('click',event=>{
    const target = event.target?.closest?.('.dw-advance');
    if (!target || target.disabled) return;
    if (target.dataset.action === 'dispatch-build' && s.page === 'request' && s.draft) visitedRequirements.add(s.draft);
    target.classList.remove('dw-next-step');
  },true);
})(window.PA);
