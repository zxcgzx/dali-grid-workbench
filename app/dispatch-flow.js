/* Four-step dispatch flow. The numerical engines remain authoritative. */
(function (P) {
  'use strict';
  const s = P.state, copy = value => P.clone(value);
  const corePages = new Set(['request', 'model', 'solve', 'result']);
  const namesKey = 'dali-bus-names-v1';
  let busNames = new Map(), namesLoaded = false, operationSerial = 0, automationSerial = 0, operationRequest = null;
  const freshProgress = () => ({percent: 0, label: '等待计算', done: false, stages: [
    {id: 'model', label: '整理当前模型', status: 'pending'},
    {id: 'validate', label: '检查运行条件', status: 'pending'},
    {id: 'data', label: '准备运行方案', status: 'pending'},
    {id: 'electrical', label: '复核交流状态', status: 'pending'},
    {id: 'business', label: '核对调度要求', status: 'pending'},
    {id: 'result', label: '输出运行结果', status: 'pending'}
  ]});
  const state = {messages: [], input: '', error: '', status: 'idle', range: 'single', requestView: 'auto', modelView: 'process', modelSection: 'all', resultTab: 'overview', progress: freshProgress(), pendingConstraint: '', pendingRequest: false, automation: {active: false, step: ''}};
  const D = P.dispatch = {state};
  const extensions = P.dispatchConstraints, H = P.dispatchHorizon, S = P.dispatchStream, PP = P.dispatchPresentation;
  const rangeInfo = () => H.rangeInfo(state.range);
  const rangeLabel = () => rangeInfo().label;
  const originalAPI = P.api;
  P.api = async (path, body, ...args) => {
    if (H.isHorizon(body?.spec)) {
      if (path === '/api/compile') return H.compile(body.spec);
      if (path === '/api/validate') return H.validate(body.spec);
      if (path === '/api/build') return {status:'external',reason:'请将完整模型提交 MATLAB + COPT 计算服务构建。'};
      if (path === '/api/model/package') throw Error('请使用优化模型右上方的“导出模型”，导出完整时域模型。');
    }
    if (extensions?.isDerived(body?.spec)) {
      if (path === '/api/compile') return extensions.compile(body.spec);
      if (path === '/api/validate') return extensions.validate(body.spec);
      if (path === '/api/build') return {status:'external',reason:'请将完整模型提交 MATLAB + COPT 计算服务构建。'};
      if (path === '/api/model/package') throw Error('请使用优化模型右上方的“导出模型”，导出完整模型与追加约束。');
    }
    return originalAPI(path, body, ...args);
  };
  const render = () => { if (P.case) P.render(); };
  const streamRender=(change)=>{
    if (P.dispatchDOM?.update?.(change)) return;
    const positions=['dispatch-conversation','dispatch-model-conversation','dispatch-model-math','dispatch-result-content'].map(id=>{const el=P.el(id);return el?{id,top:el.scrollTop,follow:el.clientHeight>0&&el.scrollHeight-el.scrollTop-el.clientHeight<48}:null;}).filter(Boolean);
    render();for(const position of positions){const el=P.el(position.id);if(el)el.scrollTop=position.follow?el.scrollHeight:position.top;}
  };
  function assertMode(owner) {
    if(isAutoRunning()&&owner!==automationSerial)throw Error('一键调度正在进行，请先停止或等待完成。');
  }
  const message = (role, text) => {state.messages.push({role, text: String(text), at: new Date().toISOString()}); state.messages = state.messages.slice(-60);};
  const activeConditions = spec => (spec?.conditions || []).filter(item => !item.superseded_by);
  const ensureText = text => {text = String(text || '').trim(); if (!text || text.length > 40000) throw Error('请输入调度需求，最多40000字。'); return text;};
  function inputScope(text) {
    const positive = text.replace(/(?:不做|不需要|无需|取消|不考虑|不要)\s*(?:多断面|多时段)/g, '');
    const counts = [...positive.matchAll(/([0-9]+)\s*个?\s*(?:时段|断面)/g)];
    if (state.range === 'single') {
      if (/多断面|多时段|连续断面|(?:未来|连续|计算)?\s*(?:\d+|四)\s*(?:个?小时)/.test(positive) || counts.some(match => Number(match[1]) > 1)) throw Error('当前选择为单断面；如需多时段，请先选择4小时。');
      return text;
    }
    const hours = [...positive.matchAll(/(\d+)\s*个?小时/g)];
    if (counts.some(match => Number(match[1]) !== 16 && Number(match[1]) !== 1) || hours.some(match => Number(match[1]) !== 4) || /(?:每(?:个)?时段|间隔)\s*(?!15\b)\d+\s*分钟/.test(positive)) throw Error('当前4小时范围包含16个时段，每时段15分钟，请调整时间要求。');
    return text.replace(/(?:未来|连续|计算|采用|查看)?\s*(?:4|四)\s*个?小时(?:运行计划|运行方案|计算)?/g,'').replace(/(?:采用|共|总共)?\s*16\s*个?时段/g,'').replace(/(?:每(?:个)?时段|间隔)\s*15\s*分钟/g,'').replace(/(?:进行|采用)?(?:多断面|多时段|连续断面)(?:计算)?/g,'').replace(/^[，,；;。\s]+|[，,；;\s]+$/g,'').trim();
  }
  function checkSpec(spec) {
    if (spec && typeof spec.level === 'string' && !['L-Bas','L-Pro'].includes(spec.level)) throw Error('建模服务返回的类型与当前版本不兼容。当前仅支持 L-Bas / L-Pro，请更新建模服务后重新生成。');
    if (!spec || spec.case_id !== 'DALI905' || spec.data_sha256 !== P.case.sha256 || !['L-Bas','L-Pro'].includes(spec.level) || !Array.isArray(spec.conditions)) throw Error('需求解析结果不完整，请重新提交。');
    if (H.isHorizon(spec)) {if (spec.R?.periods !== 16) throw Error('4小时模型必须包含完整的16个时段。');}
    else if (spec.R?.periods !== 1) throw Error('模型时间范围不一致，不能截取或重复时段。');
    return spec;
  }
  function inheritCasePolicies(spec) {
    if (spec.benchmark || H.isHorizon(spec)) return spec;
    const baseline = P.benchmark.task('Q2')?.spec;
    if (baseline?.data_sha256 === spec.data_sha256) {
      for (const key of ['rate_zero_policy','b_convention']) {
        if (spec.R[key] === 'pending') spec.R[key] = baseline.R[key];
      }
    }
    return spec;
  }
  function guard(revision, task, version) {
    if (s.revision !== revision || s.task.id !== task || (version !== undefined && s.active !== version)) throw Error('任务或模型已更新，请重新计算。');
  }
  function interrupted() {
    const error = Error('本次调度已停止。');error.name = 'AbortError';return error;
  }
  const isAutoRunning = () => state.automation.active;
  const requestOptions=()=>operationRequest?{signal:operationRequest.controller.signal}:{};
  const request=(path,body)=>P.api(path,body,180000,requestOptions());
  function cancelOperationRequest(){const current=operationRequest;operationRequest=null;current?.controller.abort('dispatch-stop');}
  function progress(index, label, detail = '') {
    const p = state.progress;p.percent = Math.round(index / p.stages.length * 100);p.label = label;p.done = index === p.stages.length;
    p.stages.forEach((stage, i) => {stage.status = i < index ? 'done' : i === index ? 'running' : 'pending';});
    if (index > 0) p.stages[index - 1].detail = detail;s.busyText = label;streamRender();
  }
  function invalidate(reason) {
    PP.reset();
    P.invalidate(reason); s.result = null; s.resultScope = null; s.modelResult = null; s.active = null;
    s.workflowProgress = null; s.workflowError = ''; state.progress = freshProgress(); state.error = '';
  }
  async function operation(label, fn) {
    if (s.busy) throw Error('请等待当前操作完成。');
    const serial = ++operationSerial;
    const transport={serial,controller:new AbortController()};operationRequest=transport;
    s.busy = true; s.busyText = label; state.error = ''; render();
    try {const result=await fn();if(serial!==operationSerial){const error=Error('本次生成已停止。');error.name='AbortError';throw error;}return result;}
    catch (error) {
      if(serial!==operationSerial){const cancelled=Error('本次生成已停止。');cancelled.name='AbortError';throw cancelled;}
      // An interrupted service can reject with AbortError without the user having
      // pressed Stop. Retire this operation's stream in that case as well; only
      // the active serial may touch them, so late failures cannot stop a retry.
      if (S.snapshot().isActive) S.cancel();
      PP.cancel();
      transport.controller.abort('operation-ended');
      state.automation = {active:false,step:error.name==='AbortError'?'cancelled':'error'};
      if (error.name === 'AbortError') {
        state.error = '';state.status = state.pendingRequest ? 'cancelled' : currentResult() ? 'complete' : s.compiled ? 'ready' : s.draft ? 'parsed' : 'cancelled';
      } else {state.error = error.message || '操作未完成，请重试。';state.status = 'error';}
      throw error;
    } finally {if(operationRequest===transport)operationRequest=null;if (serial === operationSerial) {s.busy = false; s.busyText = ''; render();}}
  }
  function stop() {
    const streaming = S.snapshot(), computing = state.status === 'running';
    const presenting = !!PP?.snapshot().active;
    const editing=['generating','presenting'].includes(P.dynamic?.state?.().status);
    if (!streaming.isActive && !computing && !editing && !presenting && !isAutoRunning() && !s.busy) return;
    cancelOperationRequest();
    PP.cancel();
    // A stop between service operations retains already completed model work.
    if(!streaming.isActive&&!computing&&!editing){
      ++automationSerial;++operationSerial;state.automation={active:false,step:'cancelled'};
      s.busy=false;s.busyText='';state.error='';state.status=currentResult()?'complete':s.compiled?'ready':s.draft?'parsed':'cancelled';render();return;
    }
    const kind = streaming.kind;
    ++automationSerial;state.automation = {active:false,step:'cancelled'};
    ++operationSerial; ++s.revision;if (streaming.isActive) S.cancel();P.dynamic?.stop?.();
    s.busy = false; s.busyText = ''; state.error = '';
    if (computing) {
      s.result = null;s.modelResult = null;s.resultScope = null;s.workflowError = '';state.status = 'cancelled';
      state.progress.done = false;state.progress.label = '计算已停止';delete state.progress.error;
      state.progress.stages.forEach(stage => {if (stage.status === 'running') stage.status = 'pending';});s.page = 'solve';
    } else if (streaming.isActive && kind === 'analyze') {s.draft = null; state.pendingRequest = true; state.status = 'cancelled';}
    else if (streaming.isActive && kind === 'build') {state.status = s.draft ? 'parsed' : 'cancelled';s.compiled=null;s.active=null;s.result=null;s.modelResult=null;s.resultScope=null;state.progress=freshProgress();s.page='model';s.tabs.model='studio';}
    else state.status = state.pendingConstraint ? 'cancelled' : s.compiled ? 'ready' : s.draft ? 'parsed' : 'cancelled';
    render();
  }
  function missing() {
    return (s.draft?.missing_information || []).filter(item => item.kind !== 'amplitude' || s.draft.delta_pi?.some(patch => patch.id === item.patch_id && patch.value == null));
  }
  function currentResult() {
    if (state.pendingRequest || state.pendingConstraint || !s.compiled || s.compiled.spec.R.periods !== rangeInfo().periods) return null;
    const result = s.result;
    if(H.isArchive(s.compiled.spec)!==P.isOperatingResult(result))return null;
    if (!result || result.periods?.length !== rangeInfo().periods || result.spec_hash !== s.compiled.spec_hash || result.model_version !== s.active) return null;
    return P.resultCurrent(result) ? result : null;
  }
  function setRequestView(value) {
    if (!['map','summary'].includes(value)) throw Error('请选择大理地图或需求摘要。');
    if (s.busy) return;
    state.requestView = value; render();
  }
  function usesSavedPlan(spec, assessment = false) {
    if (H.isHorizon(spec)) return false;
    const task = P.benchmark.forSpec(spec);
    if ((assessment || task?.spec?.benchmark?.kind === 'combination') && String(P.config.solver?.baseUrl || '').trim()) return false;
    return P.workflow.hasSavedPlan(task);
  }
  function executionStatus() {
    const c = s.compiled;
    if (!c || state.pendingRequest || state.pendingConstraint) return 'unprepared';
    if (H.isArchive(c.spec) || usesSavedPlan(c.spec)) return 'recheck';
    return String(P.config.solver?.baseUrl || '').trim() ? 'service-ready' : 'service-required';
  }
  function solverRequest() {
    const c = s.compiled;
    if (!c || !s.active || state.pendingRequest || state.pendingConstraint) throw Error('请先生成当前模型。');
    checkSpec(c.spec);
    if (c.spec.R.periods !== rangeInfo().periods || !s.versions.some(version=>version.id===s.active&&version.hash===c.spec_hash)) throw Error('当前模型或计算范围已变化，请重新生成模型。');
    return {task_id:s.task.id,model_version:s.active,case_id:'DALI905',data_sha256:P.case.sha256,
      spec:copy(c.spec),spec_hash:c.spec_hash,solver:'COPT',
      ...(c.derived_model?{derived_model:copy(c.derived_model)}:{}),
      ...(c.base_compiled?{base_compiled:copy(c.base_compiled)}:{}),
      ...(c.required_inputs?{required_inputs:copy(c.required_inputs)}:{}),
      ...(c.horizon_model?{horizon_model:copy(c.horizon_model)}:{})};
  }
  function setRange(value) {
    if (!['single','4h'].includes(value)) throw Error('请选择单断面或4小时。');
    if (s.busy || isAutoRunning()) throw Error('请先等待当前操作完成，或停止生成。');
    if (value === state.range) return;
    const input = state.input || (H.matchesArchivePrompt(s.prompt) ? '' : s.prompt);
    invalidate('切换计算范围'); S.reset(); state.range = value; state.requestView = 'auto';
    s.draft = null; s.prompt = ''; state.input = input; state.messages = [];
    state.pendingRequest = false; state.pendingConstraint = ''; state.status = 'idle'; s.page = 'request'; render();
  }
  const exampleNames = {'BAS-LOAD':'负荷调整','BAS-VOLTAGE':'电压边界','BAS-RATING':'线路限额',Q1:'新能源大发',Q2:'线路检修',Q3:'机组群限发',Q4:'送出断面'};
  function examples() {
    const cases = P.benchmark.cases();
    const list = Object.entries(exampleNames).map(([id,label]) => ({id,label,prompt:cases.find(item=>item.id===id)?.prompt})).filter(item => item.prompt);
    for (const item of cases) {
      if (item.kind === 'combination') list.push({id:item.id, label:item.title, prompt:item.prompt, range:'single'});
    }
    if (state.range === '4h') list.unshift({id:'PLAN-4H',label:'4小时运行计划',prompt:H.archivePrompt});
    return list;
  }
  function fillRequest(prompt, range) {
    if (s.busy || isAutoRunning()) return;
    if (range) setRange(range);
    invalidate('选择调度需求'); S.reset(); s.draft=null; s.prompt=''; s.page='request';
    state.messages=[]; state.input=prompt; state.pendingRequest=false; state.pendingConstraint=''; state.status='idle'; state.requestView='auto'; render();
    const input=P.el('dispatch-message');if(input){input.value=prompt;input.focus();}
  }
  function chooseExample(id) {
    if (s.busy || isAutoRunning()) return;
    const item = id === 'PLAN-4H' ? {id,prompt:H.archivePrompt,range:'4h'} : examples().find(value=>value.id===id);
    if (!item) throw Error('未找到该调度场景。');
    fillRequest(item.prompt, item.range);
  }
  const navigationTargets = new Map([
    ...['首页','调度台','调度工作台','工作台','需求输入','需求对话','需求'].map(name=>[name,{page:'request'}]),
    ['常用调度场景',{page:'scenarios'}],
    ['需求摘要',{page:'request',requestView:'summary'}],
    ...['大理地图','首页地图','地图'].map(name=>[name,{page:'request',requestView:'map'}]),
    ...['动态建模','建模','模型'].map(name=>[name,{page:'model',tab:'studio'}]),
    ['目标函数',{page:'model',tab:'studio',modelSection:'objective'}],
    ['约束条件',{page:'model',tab:'studio',modelSection:'constraints'}],
    ['模型变量',{page:'model',tab:'studio',modelSection:'variables'}],
    ['变量与参数',{page:'model',tab:'studio',modelSection:'variables'}],
    ...['方案计算','计算'].map(name=>[name,{page:'solve'}]),
    ...['结果分析','运行结果','结果'].map(name=>[name,{page:'result',tab:'benchmark',resultTab:'overview'}]),
    ...['电气拓扑','电气拓扑图','拓扑图','拓扑'].map(name=>[name,{page:'result',tab:'map',resultTab:'map',mapMode:'topology'}]),
    ['结果地图',{page:'result',tab:'geography',resultTab:'geography',mapMode:'geography'}],
    ['母线电压',{page:'result',tab:'voltage',resultTab:'voltage'}],
    ['机组出力',{page:'result',tab:'generators',resultTab:'generators'}],
    ...['节点与测点','节点','测点'].map(name=>[name,{page:'data',tab:'mapping'}]),
    ['计算服务',{page:'data',tab:'services'}],['模型配置',{page:'model-config'}],
    ...['系统数据','导入系统数据','实时数据'].map(name=>[name,{page:'system-data'}]),
    ['模型记录',{page:'model',tab:'versions'}],['使用说明',{page:'documents'}]
  ]);
  function navigateCommand(input) {
    let text = String(input ?? '').trim().replace(/[。！!？?；;，,]+$/g,'').trim();
    if (!text || text.length > 100) return false;
    text = text.replace(/^(?:(?:请你?|麻烦你?|帮我|我想|我要)\s*)+/,'')
      .replace(/^(?:跳转(?:到|至)?|切换(?:到|至)?|进入|打开|查看|返回|回到|前往|转到|转至|去|显示|展示)\s*/,'').trim();
    let target = navigationTargets.get(text);
    if (!target) target = navigationTargets.get(text.replace(/(?:的)?(?:页面|界面|板块|页)$/,''));
    if (!target) return false;
    if (s.busy || isAutoRunning()) throw Error('当前调度正在进行，请先停止或等待完成。');
    if (!P.nav.some(item=>item[0]===target.page)) throw Error('该页面暂不可用。');
    if (target.requestView) state.requestView = target.requestView;
    if (target.modelSection) state.modelSection = target.modelSection;
    if (target.resultTab) state.resultTab = target.resultTab;
    if (target.mapMode) s.mapMode = target.mapMode;
    state.input = '';const composer=P.el('dispatch-message');if(composer)composer.value='';P.go(target.page,target.tab);return true;
  }
  async function submit(input) {
    if (s.busy || isAutoRunning()) throw Error('请等待当前操作完成，或先停止调度。');
    if (navigateCommand(input)) return {navigation:true};
    return s.draft ? addConstraint(input) : analyze(input);
  }
  async function autoDispatch(input, assessment = null) {
    if (s.busy || isAutoRunning()) throw Error('一键调度正在进行，请等待或先停止。');
    if (navigateCommand(input)) return {navigation:true};
    const typed = String(input ?? '').trim(), text = ensureText(typed || s.prompt || state.input);
    const append = !!s.draft && !!typed && typed !== String(s.prompt || '').trim();
    const token = ++automationSerial, task = s.task.id;
    state.automation = {active:true,step:'request'};state.error = '';render();
    const assertActive = () => {
      if (token !== automationSerial || !state.automation.active || s.task.id !== task) throw interrupted();
    };
    try {
      if (append) await addConstraint(text,token);else await analyze(text,token);
      assertActive();
      if (missing().length || state.pendingRequest || state.pendingConstraint) {
        s.page = 'request';throw Error(missing().map(item=>typeof item==='string'?item:item.question).join('；') || '请先补充必要的调度条件。');
      }
      state.automation.step = 'model';
      if (!append || !s.compiled) {
        await build(token);
        assertActive();
      }
      assessment?.onCompiled(s.draft, s.compiled, s.active);
      if (assessment && !String(P.config.solver?.baseUrl || '').trim()) return null;
      state.automation.step = 'solve';
      const result = await run(token, assessment);
      assertActive();
      state.automation.step = 'result';
      await openResults(token);
      assertActive();
      return result;
    } catch (error) {
      if (token === automationSerial && error.name !== 'AbortError') {state.error = error.message || '调度尚未完成。';state.status = 'error';}
      throw error;
    } finally {
      if (token === automationSerial) {state.automation.active = false;render();}
    }
  }
  async function analyze(input,owner=null) {
    assertMode(owner);
    const text = ensureText(input);
    if (s.busy) throw Error('请等待当前操作完成。');
    state.input = text; state.pendingRequest = true; state.pendingConstraint = ''; state.requestView = 'auto';
    invalidate('更新调度需求'); s.draft = null; s.prompt = text; s.page = 'request';
    state.status = 'analyzing'; state.messages = []; message('user', text);
    return operation('正在理解调度需求', async () => {
      const presentation=PP.begin('request');
      const token=S.start({kind:'analyze',label:'思考中 · 识别需求',sourceText:text,onUpdate:streamRender,presentationToken:presentation});
      const revision = s.revision, task = s.task.id;
      let draft, localPreview = false;
      if (state.range === '4h' && H.matchesArchivePrompt(text)) {draft=H.createArchiveSpec(text);localPreview=true;}
      else {
        const prompt = resolveBusNames(inputScope(text));
        localPreview=P.modelSettings?.current?.().id!=='external' && P.benchmark.canHandle({prompt});
        const response=await request('/api/analyze', {prompt});S.assert(token);guard(revision,task);
        draft = inheritCasePolicies(checkSpec(P.modelContract?P.modelContract.draft(response):response));
        S.assert(token);guard(revision,task);
        if (state.range === '4h') draft=await H.extend(draft,'4h');
      }
      S.assert(token);guard(revision, task);checkSpec(draft);
      s.draft = copy(draft); s.prompt = draft.prompt || text; s.analysisOrigin = '自然语言识别';
      // Publish the checked summary once, so it can be read alongside the streamed conditions.
      render();
      S.setPhase(token,{id:'conditions',label:'整理调度条件'});
      await S.reveal(token,{conditions:D.conditions(),summary:D.summary(),localPreview});
      PP.finish(presentation);
      S.assert(token);guard(revision, task);
      state.pendingRequest = false; state.input = ''; state.status = 'parsed';
      const summary = D.summary();s.task.name = summary.scenario;
      message('assistant', '已识别为' + summary.scenario + '，采用 ' + draft.level + '。' + (missing().length ? '请补充：' + missing().map(item => typeof item==='string'?item:item.question).join('；') : isAutoRunning() ? '需求已整理。' : '点击“下一步”生成模型。'));
      S.complete(token);P.log('识别调度需求', summary.scenario + ' · ' + draft.level + ' · ' + rangeLabel());
      return s.draft;
    });
  }
  async function buildModel() {
    if (state.pendingRequest || state.pendingConstraint) throw Error('请先完成当前需求或补充条件的解析。');
    checkSpec(s.draft);
    if (s.draft.R.periods !== rangeInfo().periods) throw Error('计算范围已变化，请重新识别需求。');
    if (missing().length) throw Error(missing().map(item => typeof item==='string'?item:item.question).join('；'));
    const spec = copy(s.draft);activeConditions(spec).forEach(item => {item.confirmed = true;});
    if (!activeConditions(spec).length) throw Error('尚未识别有效的调度条件。');
    state.status='building';state.modelView='process';state.modelSection='all';
    if(isAutoRunning())state.automation.step='model';
    const presentation=PP.begin('model');
    const token=S.start({kind:'build',label:'思考中 · 构建优化模型',sourceText:s.prompt,onUpdate:streamRender,presentationToken:presentation});
    const revision = s.revision, task = s.task.id;
    const compiled = await request('/api/compile', {spec});
    S.assert(token);guard(revision, task);checkSpec(compiled.spec);
    if (!compiled.spec_hash || !Array.isArray(compiled.formulas)) throw Error('数学模型尚未完整生成。');
    await S.reveal(token,{conditions:D.conditions(),compiled,summary:D.summary(),localPreview:!!(spec.benchmark || H.isHorizon(spec) || extensions?.isDerived(spec))});
    PP.finish(presentation);
    S.assert(token);guard(revision, task);
    s.draft = copy(compiled.spec);
    const version = P.saveVersion(compiled, rangeLabel()+'模型生成');
    state.status = 'ready'; state.modelView = 'process';S.complete(token);
    P.log('生成数学模型', version.id+' · '+rangeLabel());return compiled;
  }
  async function build(owner=null) {
    assertMode(owner);
    if(s.busy)throw Error('请等待当前操作完成。');s.page='model';s.tabs.model='studio';
    return operation('正在生成数学模型', async () => {
      const compiled = await buildModel();
      message('assistant', '模型已生成，包含' + compiled.variables.length + '组变量、' + compiled.formulas.length + '类方程。' + (isAutoRunning() ? '' : '点击“下一步”运行计算，或继续补充约束。'));
      return compiled;
    });
  }
  async function addConstraint(input,owner=null) {
    assertMode(owner);
    const text = ensureText(input);
    if (!s.draft) return analyze(text,owner);
    if (s.busy) throw Error('请等待当前操作完成。');
    inputScope(text);const base = copy(s.draft);
    invalidate('补充运行约束'); state.pendingConstraint = text; state.pendingRequest = true;
    state.input = text; state.status = 'analyzing'; s.page = 'model'; s.tabs.model = 'studio';
    message('user', text); render();const revision = s.revision, task = s.task.id;
    try {
      const prompt = resolveBusNames(text);
      if(H.isArchive(base))throw Error('4小时运行计划的约束已固定。请先选择业务例子并编辑完整需求，再生成新的4小时模型。');
      const constraintBase=H.isHorizon(base)?base.base_spec:base;
      if (extensions && (P.benchmark.forSpec(constraintBase) || extensions.isDerived(constraintBase)) && extensions.supports(prompt)) {
        const automaticToken=state.automation.active?automationSerial:null;
        await operation('正在加入新的约束', async () => {
          const presentation=PP.begin('request');
          const token=S.start({kind:'constraint',label:'思考中 · 整理补充约束',sourceText:text,onUpdate:streamRender,presentationToken:presentation});
          let candidate = await extensions.derive(constraintBase, prompt);S.assert(token);guard(revision, task);
          if(H.isHorizon(base))candidate=await H.extend(candidate,'4h');S.assert(token);guard(revision,task);
          checkSpec(candidate);
          await S.reveal(token,{conditions:activeConditions(candidate).filter(item=>item.category==='追加约束'),summary:{level:candidate.level},localPreview:true});S.assert(token);guard(revision,task);
          PP.finish(presentation);S.assert(token);guard(revision,task);
          s.draft=copy(candidate);s.prompt=s.draft.prompt;
          state.pendingConstraint = ''; state.pendingRequest = false; state.input = ''; state.status = 'parsed';S.complete(token);
          message('assistant', '已保留原模型并加入新的硬约束，计算结果将按当前模型重新生成。');
        });
        if(automaticToken!==null){
          if(automaticToken!==automationSerial||!state.automation.active)throw interrupted();
          guard(revision,task);
        }
        return await build(owner);
      }
      const dynamic = P.dynamic.state();dynamic.intent = 'edit'; dynamic.transferBaseSpec = constraintBase;
      dynamic.mode = P.config[s.apiProfile]?.baseUrl && P.config[s.apiProfile]?.model ? 'api' : 'rules';
      await P.dynamic.generate({prompt});guard(revision, task);
      const candidate = P.dynamic.state();
      if (candidate.status !== 'ready' || !candidate.candidate) throw Error(candidate.error || '这条补充尚未解析，请修改后重新提交。');
      checkSpec(candidate.candidate);const updated=H.isHorizon(base)?await H.extend(candidate.candidate,'4h'):candidate.candidate;guard(revision,task);s.draft = inheritCasePolicies(copy(updated)); s.prompt = s.draft.prompt;
      state.pendingConstraint = ''; state.pendingRequest = false; state.input = ''; state.status = 'parsed';
      message('assistant', '补充条件已加入，请查看更新后的模型。');return await build(owner);
    } catch (error) {
      if(s.revision===revision&&error.name!=='AbortError'){state.error = error.message || '补充条件尚未应用。'; state.status = 'error'; render();}throw error;
    }
  }
  function calculationDisplay(token, local) {
    // The numerical work never awaits playback. Only confirmed milestones can be queued.
    const animate = local && PP.motionEnabled();
    let pending = Promise.resolve();
    function enqueue(fn) {
      if (!animate) {PP.assert(token);return fn();}
      pending=pending.then(()=>{PP.assert(token);return fn();});
      pending.catch(()=>{}); // A stopped reader can be waiting for an in-flight service.
      return pending;
    }
    return {
      milestone(index,label,detail='') {
        return enqueue(()=>{
          const stage=state.progress.stages[index-1];
          const descriptions = [
            '已读取'+detail+'模型。',
            '已完成模型约束和数据一致性检查。',
            label==='计算服务已返回'?'已收到计算服务回执。':'已载入当前模型对应的运行数据。',
            label+'。',
            label+'。'
          ];
          const chars=Array.from(descriptions[index-1]);
          if (!animate) {stage.narration=chars.join('');progress(index,label,detail);return;}
          return S.playText(chars.length,count=>{
            PP.assert(token);
            const first=!stage.narration;
            stage.narration=chars.slice(0,count).join('');
            if(first) progress(index,label,detail);
            else streamRender({solveStage:stage.id});
          },{signal:PP.signal(token),initialDelayMs:index===1?900:0});
        });
      },
      waiting(label) {
        return enqueue(()=>{state.progress.label=label;s.busyText=label;streamRender();});
      },
      finish:enqueue
    };
  }
  async function run(owner=null, assessment=null) {
    assertMode(owner);
    if (state.pendingRequest || state.pendingConstraint) throw Error('当前补充尚未应用，不能继续使用原模型结果。');
    if (s.busy) throw Error('请等待当前操作完成。');
    state.progress = freshProgress(); state.progress.label='正在读取当前模型'; s.page = 'solve'; s.modelResult = null; s.result = null; s.resultScope = null;
    return operation('正在整理当前模型', async () => {
      const initialRevision = s.revision, taskId = s.task.id;
      try {
        state.status = 'running'; state.progress.stages[0].status = 'running'; render();
        if (!s.compiled) await buildModel();guard(initialRevision, taskId);state.status='running';
        const presentation = PP.begin('solve');
        const c = s.compiled; checkSpec(c.spec);
        const display = calculationDisplay(presentation, H.isArchive(c.spec) || usesSavedPlan(c.spec, assessment));
        if (c.spec.R.periods !== rangeInfo().periods || !activeConditions(c.spec).every(item => item.confirmed)) throw Error('当前需求或时间范围已改变，请重新生成模型。');
        c.formulas.forEach(formula => {s.reviews[formula.id] = 'accept';}); s.confirmed = true;
        const revision = s.revision, version = s.active, hash = c.spec_hash;
        display.milestone(1, '模型已准备', s.draft.level + ' · '+rangeLabel());
        const report = await request('/api/validate', {spec: c.spec});guard(revision, taskId, version);
        if (report.spec_hash !== hash || !Array.isArray(report.rows)) throw Error('模型检查与当前版本不一致。');s.report = report;
        if (report.counts?.block || report.rows.some(row => row.status === 'block')) throw Error(report.rows.filter(row => row.status === 'block').map(row => row.title + '：' + row.detail).join('；') || '运行条件存在冲突，请补充或修改条件。');
        display.milestone(2, '运行条件检查完成');let result;
        const onProgress=event=>{
          guard(revision, taskId, version);s.workflowProgress = copy(event);
          if (event.index === 1) display.waiting('准备运行方案');
          else if (event.index === 2) display.milestone(3, '运行数据已载入', event.detail);
          else if (event.index === 3) display.waiting('正在复核交流状态');
          else if (event.index === 4) display.milestone(4, '交流状态复核完成', event.detail);
          else if (event.index === 5) display.milestone(5, '调度要求核对完成', event.detail);
        };
        if (H.isArchive(c.spec)) {
          state.progress.stages[3].label='核对16时段状态';state.progress.stages[4].label='核对目标与运行边界';
          result=await H.runArchive({spec:c.spec,modelVersion:version,onProgress:event=>{guard(revision,taskId,version);if(event.index===1)display.waiting('读取4小时运行计划');else if(event.index===2)display.milestone(3,'运行数据已载入',event.detail);else if(event.index===3)display.milestone(4,'16时段状态核对完成',event.detail);else if(event.index===4)display.milestone(5,'目标与运行边界核对完成',event.detail);}});
        }
        else if (usesSavedPlan(c.spec, assessment)) {
          result=await P.workflow.runVerified({onProgress});
        }
        else {
          if (executionStatus() === 'service-required') throw Error('当前模型需要新的计算结果，请先连接 MATLAB + COPT 计算服务。');
          state.progress.stages[3].label = '检查返回数据';state.progress.stages[4].label = extensions?.isDerived(c.spec) ? '核对追加约束' : '核对结果归属';
          display.waiting('等待 MATLAB + COPT 返回');
          const payload = solverRequest();
          if (assessment) payload.evaluation_id = assessment.id;
          const upstream = await P.remote('solver', payload,'POST',requestOptions());
          guard(revision, taskId, version);
          if (assessment && (upstream?.evaluation_id !== assessment.id || upstream?.model_version !== version ||
              upstream?.spec_hash !== hash || upstream?.solver_executed_now !== true ||
              ['verified','archive','imported'].includes(upstream?.origin) ||
              upstream?.verification?.run_type === 'consistency_recheck' ||
              ['attachment_reference','calculated_parameter_plan','calculated_combination_plan'].includes(upstream?.source_origin) ||
              typeof upstream?.computation_id !== 'string' || !upstream.computation_id.trim())) {
            const error = Error('求解服务回执缺少本次实算记录，或测试编号、模型版本、模型哈希不匹配。');
            error.name = 'EvaluationReceiptError';
            throw error;
          }
          if (upstream.spec_hash !== hash) throw Error('计算结果与当前模型不一致。');
          if (!['optimal','feasible','verified'].includes(upstream.status) || upstream.periods?.length !== rangeInfo().periods) throw Error('计算服务未返回完整的'+rangeLabel()+'方案。');
          display.milestone(3, '计算服务已返回');
          if(H.isHorizon(c.spec)){const verification=await H.verifyExternal(c.spec,upstream,{modelVersion:version});result=copy(upstream);result.horizon_verification=verification;}
          else result = await request('/api/results/import', {result: upstream});guard(revision, taskId, version);display.milestone(4, '返回数据检查完成');
          if (extensions?.isDerived(c.spec)) {
            const checked = await extensions.verifyResult(c.spec, result);guard(revision, taskId, version);result.additional_constraint_checks = checked.checks;
          }
          result.origin = 'external'; result.model_version = version; result.spec_hash = hash;display.milestone(5, '计算结果检查完成');
        }
        guard(revision, taskId, version);
        if (s.compiled?.spec_hash !== hash || result?.periods?.length !== rangeInfo().periods || result.spec_hash !== hash || result.model_version !== version) throw Error('结果不属于当前模型或计算范围。');
        await display.finish(() => {
          guard(revision, taskId, version);
          P.setResult(result);s.period=0;s.benchmarkBrowseId=null;s.mapState='after';s.chartGen='total';
          if (s.compiled?.spec_hash !== hash) throw Error('任务或模型已更新，请重新计算。');
          s.page = 'solve';s.tabs.result = 'benchmark';
          state.resultTab = 'overview';state.status = 'complete';state.error = '';progress(6, '运行结果已就绪');
        });
        PP.finish(presentation);
        message('assistant', rangeLabel()+'方案已就绪。'+(isAutoRunning()?'':'点击“下一步”查看关键指标、母线电压和电气拓扑。'));P.log('完成运行方案', result.id);return result;
      } catch (error) {
        if(s.revision===initialRevision){state.progress.error = error.message; state.progress.done = false;const current = state.progress.stages.find(stage => stage.status === 'running'); if (current) current.status = 'error';s.workflowError = error.message;}throw error;
      }
    });
  }
  async function openResults(owner=null) {
    assertMode(owner);
    if(s.busy)throw Error('请等待当前操作完成。');
    const result=currentResult();if(!result||!state.progress.done)throw Error('请先完成当前方案计算。');
    if(D.resultUI?.hasPresented?.(result)){
      s.page='result';s.tabs.result='benchmark';state.resultTab='overview';state.status='complete';render();return result;
    }
    D.resultUI?.preparePresentation?.(result);
    s.page='result';s.tabs.result='benchmark';state.resultTab='overview';state.status='complete';
    return operation('正在整理结果分析',async()=>{
      const revision=s.revision,task=s.task.id,version=s.active,presentation=PP.begin('result');
      await D.resultUI?.present?.(presentation);
      PP.finish(presentation);guard(revision,task,version);
      state.status='complete';return result;
    });
  }
  const fieldLabels = {PD:'有功负荷',QD:'无功负荷',VMIN:'电压下限',VMAX:'电压上限',PG:'有功出力',PMIN:'出力下限',PMAX:'出力上限',QMIN:'无功下限',QMAX:'无功上限',RATE_A:'额定电流',BR_STATUS:'线路状态',GEN_STATUS:'机组状态'};
  function objects() {
    if(H.isArchive(s.draft))return [
      {id:'L17',name:'L17',field:'全时域线路状态',value:'退出运行',unit:''},
      {id:'L876',name:'L876',field:'线路退出方式',value:'独立分析',unit:''},
      {id:'G192',name:'G192',field:'机组退出方式',value:'独立分析',unit:''}
    ];
    const seen = new Set(), values = [];
    for (const patch of s.draft?.delta_pi || []) {
      const key = patch.entity_id + ':' + patch.field; if (seen.has(key)) continue; seen.add(key);
      const raw = patch.baseline_value ?? P.entities?.[patch.entity_id]?.raw?.[patch.field];
      const value = patch.operation === 'scale' ? raw * patch.value : patch.operation === 'offset' ? raw + patch.value : patch.value;
      values.push({id: patch.entity_id, name: patch.entity_id.startsWith('B') ? busLabel(patch.entity_id) : patch.entity_id, field: fieldLabels[patch.field] || patch.field, value, unit: patch.unit});
    }
    for (const constraint of s.draft?.s?.constraints || []) for (const id of constraint.entities || []) {
      if (values.some(item => item.id === id)) continue;
      values.push({id, name: id.startsWith('B') ? busLabel(id) : id, field: '运行约束', value: constraint.value ?? null, unit: ''});
    }
    for (const item of s.draft?.additions || []) {
      if (!item.entity_id) continue;
      values.push({id:item.entity_id,name:item.entity_id.startsWith('B')?busLabel(item.entity_id):item.entity_id,field:item.kind==='bus_voltage'?'运行电压边界':'有功出力边界',value:item.lower!=null&&item.upper!=null?item.lower+' — '+item.upper:item.lower!=null?'≥ '+item.lower:'≤ '+item.upper,unit:item.unit});
    }
    return values;
  }
  function conditions() {
    if (!s.draft) return [];
    const derived = extensions?.isDerived(s.draft);
    const task = P.benchmark.forSpec(s.draft) || (derived ? P.benchmark.task(s.draft.derived_from.base_id) : null);
    if (!task) return activeConditions(s.draft).map(item => ({id:item.id,text:item.text,objects:item.objects || []}));
    const base = task.spec, constraints = base.s?.constraints || [], output = [];
    const add = (text, objects = []) => {if (!output.some(item => item.text === text)) output.push({id:'condition-' + (output.length + 1),text,objects});};
    const number = value => P.num(value, 6);
    const label = id => id.startsWith('B') ? '母线 ' + busLabel(id) : (id.startsWith('G') ? '机组 ' : '线路 ') + id;
    const ids = value => (value || []).join('、');
    const combination = base.benchmark?.kind === 'combination';
    if (task.level === 'L-Bas' || combination) {
      for (const patch of (base.delta_pi || []).filter(item => task.level === 'L-Bas' || ['PD','VMAX','RATE_A'].includes(item.field))) {
        const before = patch.baseline_value ?? P.entities?.[patch.entity_id]?.raw?.[patch.field];
        const value = patch.operation === 'scale' ? before * patch.value : patch.operation === 'offset' ? before + patch.value : patch.value;
        add(label(patch.entity_id) + '的' + (fieldLabels[patch.field] || patch.field) + '调整为 ' + number(value) + ' ' + patch.unit + '。', [patch.entity_id]);
      }
    }
    if (task.level === 'L-Bas') {
      add(combination ? '按原模型的开断规则保持全网连通。' : '保持现有接线和模型结构，仅更新指定参数。');
      add('校核母线电压、机组出力与线路运行限额。');
    } else {
      for (const item of constraints) {
        if (item.kind === 'maintenance') {
          add('线路 ' + ids(item.entities) + ' 检修退出运行' + (item.counts_as_optional_open === false ? '，不计入主动开断数量。' : '。'), item.entities);
          add('按检修后的接线重新计算潮流，调整全网运行方式。', item.entities);
        } else if (item.kind === 'generator_fixed') {
          const change = Number.isFinite(item.baseline_mw) && Number.isFinite(item.down_mw) ? '从 ' + number(item.baseline_mw) + ' MW 调减 ' + number(item.down_mw) + ' MW，调整后为 ' : '有功出力调整为 ';
          add('机组 ' + ids(item.entities) + ' ' + change + number(item.value) + ' MW。', item.entities);
        } else if (item.kind === 'line_active_limit') {
          const limit = Number.isFinite(item.fraction) ? '负载率控制在 ' + number(item.fraction * 100) + '% 以内。' : '两端有功潮流幅值不超过 ' + number(item.value) + ' MW。';
          add('线路 ' + ids(item.entities) + ' ' + limit, item.entities);
        } else if (item.kind === 'group_cap') {
          const installed = Array.isArray(item.installed_mw) && item.installed_mw.every(Number.isFinite) ? item.installed_mw.reduce((total, value) => total + value, 0) : null;
          const ratio = installed != null && Number.isFinite(item.fraction) ? '（总装机 ' + number(installed) + ' MW 的 ' + number(item.fraction * 100) + '%）' : '';
          add('机组 ' + ids(item.entities) + ' 合计出力不超过 ' + number(item.value) + ' MW' + ratio + '。', item.entities);
          const bounds = constraints.find(value => value.kind === 'renewable_bounds');
          if (bounds) {
            const ranges = (bounds.entities || []).map((id, i) => ({id,lower:Array.isArray(bounds.lower_mw) ? bounds.lower_mw[i] : bounds.lower_mw,upper:Array.isArray(bounds.upper_mw) ? bounds.upper_mw[i] : bounds.upper_mw}));
            if (ranges.length && ranges.every(value => Number.isFinite(value.lower) && Number.isFinite(value.upper))) {
              if (ranges.every(value => value.lower === ranges[0].lower && value.upper === ranges[0].upper)) add('机组 ' + ids(bounds.entities) + ' 各自在 ' + number(ranges[0].lower) + ' 至 ' + number(ranges[0].upper) + ' MW 范围内调整出力。', bounds.entities);
              else for (const range of ranges) add('机组 ' + range.id + ' 的出力在 ' + number(range.lower) + ' 至 ' + number(range.upper) + ' MW 范围内调整。', [range.id]);
            }
          }
        } else if (item.kind === 'section_cap') {
          const direction = item.direction_from_bus ? busLabel(item.direction_from_bus) + ' 向外的' : '';
          add('线路 ' + ids(item.entities) + ' 构成送出断面，' + direction + '合计有功潮流不超过 ' + number(item.value) + ' MW。', item.entities);
          const protectedIds = (item.entities || []).filter(id => (base.s.protected_branches || []).includes(id));
          if (protectedIds.length) add('保持线路 ' + ids(protectedIds) + ' 投运，并遵守各线路运行限额。', protectedIds);
        }
      }
      if ((base.s?.objectives || []).some(item => item.kind === 'renewable' && item.weight > 0)) add('在满足运行约束的前提下，尽量减少新能源弃电。', base.R?.renewable_rows || []);
      const open = constraints.find(item => item.kind === 'max_open');
      if (base.level === 'L-Pro' && base.s?.types?.includes('OTS') && open) {
        const candidateCount = base.R?.candidate_ids?.length;
        const candidate = candidateCount ? '从 ' + candidateCount + ' 条候选线路中' : '';
        const guarantees = [constraints.some(item => item.kind === 'connected_network' && item.value === 1) ? '保持全网连通' : '',constraints.some(item => item.kind === 'full_supply' && item.value === 1) ? '保障全部负荷供电' : ''].filter(Boolean);
        add('可' + candidate + '主动开断至多 ' + number(open.value) + ' 条线路' + (guarantees.length ? '，' + guarantees.join('，') : '') + '。');
      }
    }
    if (derived) for (const item of activeConditions(s.draft).filter(item=>item.category==='追加约束')) add(item.text.replace(/^追加硬约束：/,''),item.objects);
    if (!output.length) add(s.draft.prompt);
    return output;
  }
  function summary() {
    const spec = s.draft;
    if (!spec) return {scenario:'待识别',level:'待识别',objectCount:0,conditionCount:0,ready:false,rangeLabel:rangeLabel()};
    if(H.isHorizon(spec)&&H.matchesArchivePrompt(spec.prompt))return {scenario:'4小时运行计划',level:spec.level,objectCount:objects().length,conditionCount:conditions().length,ready:!state.pendingRequest&&!state.pendingConstraint,rangeLabel:rangeLabel()};
    const task = P.benchmark.forSpec(spec) || (extensions?.isDerived(spec) ? P.benchmark.task(spec.derived_from.base_id) : null), base = task?.spec || spec, text = base.prompt || '';
    const kinds = new Set((base.s?.constraints || []).map(item => item.kind));
    const fields = new Set((base.delta_pi || []).map(item => item.field));
    const scenario = kinds.has('maintenance') ? '线路检修调整' : kinds.has('group_cap') ? '机组群出力控制' : kinds.has('section_cap') ? '送出断面潮流控制' : kinds.has('line_active_limit') ? '新能源大发与线路重载调整' : fields.has('PD') || fields.has('QD') ? '负荷参数调整' : fields.has('VMIN') || fields.has('VMAX') ? '母线电压调整' : fields.has('RATE_A') ? '线路限额调整' : task?.title || (/检修|停运/.test(text) ? '线路检修调整' : /机组群|装机|限发/.test(text) ? '机组群出力控制' : /新能源|弃电|弃风|弃光/.test(text) ? '新能源出力调整' : /电压/.test(text) ? '母线电压调整' : /负荷/.test(text) ? '负荷参数调整' : /额定|容量|热稳/.test(text) ? '线路限额调整' : '运行方式调整');
    return {scenario,rangeLabel:rangeLabel(),level:spec?.level || '自动识别',objectCount:new Set(objects().map(item => item.id)).size,conditionCount:conditions().length,ready:!!spec&&!missing().length&&!state.pendingRequest&&!state.pendingConstraint};
  }
  function formulas() {
    const c = s.compiled; if (!c) return [];
    return [{id:'objective',name:'目标函数',expression:c.objective,group:'objective'},...c.formulas.map(item=>({...item,group:'constraints'}))];
  }
  function checkedNames(records) {
    if (!Array.isArray(records) || records.length > (P.case?.buses.length || 905)) throw Error('母线名称表应为有效的记录数组。');
    const next = new Map(), allowed = new Set(P.case.buses.map(bus=>bus.id));
    for (const record of records) {
      if (!record || typeof record !== 'object' || Array.isArray(record) || Object.keys(record).some(key=>['__proto__','constructor','prototype'].includes(key))) throw Error('母线名称记录格式不正确。');
      const id = String(record.id ?? record.bus_id ?? '').trim().toUpperCase(), name = typeof record.name === 'string' ? record.name.trim() : '';
      if (!allowed.has(id)) throw Error('母线名称表包含未知编号：' + id);
      if (next.has(id)) throw Error('母线编号重复：' + id);
      if (!name || name.length > 80 || /[\u0000-\u001f]/.test(name)) throw Error('母线名称应为1—80个有效字符。');
      if (/^[BLG]\s*\d+$/i.test(name)) throw Error('名称不能使用设备编号，请填写实际母线名称。');
      next.set(id, name);
    }
    return next;
  }
  function loadNames() {
    if (namesLoaded || !P.case) return; namesLoaded = true;
    try {const records = JSON.parse(localStorage.getItem(namesKey) || '[]'); busNames = checkedNames(records);} catch {busNames = new Map();}
  }
  function setBusNames(records) {
    const next = checkedNames(records);
    localStorage.setItem(namesKey, JSON.stringify([...next].map(([id,name])=>({id,name}))));
    busNames = next; namesLoaded = true; return nameRecords();
  }
  function nameRecords() {loadNames(); return [...busNames].map(([id,name])=>({id,name}));}
  function busLabel(id) {loadNames();return busNames.has(id) ? busNames.get(id) + '（' + id + '）' : id;}
  function resolveBusNames(text) {
    loadNames(); const byName = new Map();
    for (const [id,name] of busNames) byName.set(name,[...(byName.get(name)||[]),id]);
    let output = String(text);
    for (const [name,ids] of [...byName].sort((a,b)=>b[0].length-a[0].length)) {
      if (!output.includes(name)) continue;
      if (ids.length > 1) throw Error('“' + name + '”对应多个母线，请使用 ' + ids.join('、') + ' 中的具体编号。');
      output = output.split(name).join(ids[0]);
    }
    return output;
  }
  Object.assign(D,{analyze,build,addConstraint,run,openResults,stop,submit,autoDispatch,isAutoRunning,navigateCommand,setRange,setRequestView,executionStatus,solverRequest,rangeInfo,rangeLabel,examples,chooseExample,fillRequest,summary,conditions,objects,formulas,currentResult,busLabel,setBusNames,nameRecords,resolveBusNames,missing,
    canBuild:()=>!!s.draft&&!missing().length&&!state.pendingRequest&&!state.pendingConstraint});
  D.reset = () => {
    if (isAutoRunning() || S.snapshot().isActive || PP?.snapshot().active || state.status==='running') {++operationSerial;cancelOperationRequest();s.busy=false;s.busyText='';}
    ++automationSerial;
    PP.reset();
    S.reset();Object.assign(state,{messages:[],input:'',error:'',status:'idle',range:'single',requestView:'auto',modelView:'process',modelSection:'all',resultTab:'overview',progress:freshProgress(),pendingConstraint:'',pendingRequest:false,automation:{active:false,step:''}});
  };
  const originalSaveWork=P.saveWork;
  P.saveWork=()=>{
    const value=originalSaveWork();
    value.dispatch={schema_version:'dispatch-workspace.1',range:state.range,requestView:state.requestView,input:state.input,pendingRequest:state.pendingRequest,pendingConstraint:state.pendingConstraint,error:state.error,messages:copy(state.messages),modelView:state.modelView,modelSection:state.modelSection};
    localStorage.setItem('platform-a-workspace-v6',JSON.stringify(value));return value;
  };
  P.seven = () => [['request','需求输入',s.draft?.level || '自然语言输入',!!s.draft&&!state.pendingRequest],['model','动态建模',s.active || '生成模型',!!s.compiled],['solve','方案计算',currentResult()?'已完成':rangeLabel(),!!currentResult()],['result','结果分析',currentResult()?'方案已就绪':'等待结果',!!currentResult()]];
  const oldChooseVersion=P.chooseVersion;
  P.chooseVersion=id=>{
    if(s.busy||isAutoRunning())return;const version=s.versions.find(item=>item.id===id);if(!version)return;
    PP.reset();
    oldChooseVersion(id);S.reset();state.range=H.isHorizon(s.draft)?'4h':'single';
    state.input='';state.messages=[];message('user',s.prompt);state.pendingRequest=false;state.pendingConstraint='';
    state.error='';state.status='ready';state.progress=freshProgress();state.modelView='process';state.requestView='auto';
  };
  const oldGo = P.go;
  P.go = (page,tab) => {
    if (isAutoRunning()) {P.toast('一键调度正在进行，请先停止或等待完成。');return;}
    if (s.busy && page !== s.page) {P.toast('当前步骤正在进行，请先完成或停止调度。');return;}
    if (page==='math'||page==='check'){page='model';tab='studio';}
    const result=currentResult();
    if(page==='result'&&(!tab||tab==='benchmark')&&s.page!=='result'&&result&&state.progress.done){
      void openResults().catch(error=>{if(error.name!=='AbortError')P.toast(error.message);});return;
    }
    return oldGo(page,tab);
  };
  const oldRender = P.render;
  P.render = () => {
    if (typeof document !== 'undefined') document.body.dataset.dispatchLayout = String(corePages.has(s.page)&&!(s.page==='model'&&['versions','decomposition'].includes(s.tabs.model)));
    oldRender();
    const view = P.el('view');
    if (P.case && D.composerHTML && view && !String(view.innerHTML).includes('id="dispatch-message"')) {
      view.innerHTML += '<div class="dispatch-aux-composer">' + D.composerHTML() + '</div>';
      P.bindGraphics?.(); P.bindViews?.();
    }
  };
  const oldDataView = P.views.data;
  P.views.data = () => (s.tabs.data === 'mapping' ? '<div class="section-head"><h2>节点与测点</h2>' + P.btn('母线名称对应表','dispatch-bus-names') + '</div>' : '') + oldDataView();
  function safeAction(fn) {return async el=>{try {return await fn(el);}catch(error){if(error.name==='AbortError'||error.message==='任务或模型已更新，请重新计算。')return;state.error=error.message;P.toast(error.message);render();}};}
  Object.assign(P.actions,{
    'dispatch-submit':safeAction(()=>submit(P.el('dispatch-message')?.value ?? state.input)),
    'dispatch-auto':safeAction(()=>autoDispatch(P.el('dispatch-message')?.value ?? state.input)),
    'dispatch-stop':stop,'dispatch-build':safeAction(()=>build()),'dispatch-open-solve':safeAction(()=>run()),'dispatch-run':safeAction(()=>run()),
    'dispatch-open-result':safeAction(()=>openResults()),
    'dispatch-back-model':()=>P.go('model','studio'),'dispatch-open-request':()=>P.go('request'),
    'dispatch-export-model':()=>{const request=solverRequest(),c=s.compiled;P.download('905-完整模型.json',{schema_version:'dispatch-model-package.1',spec:copy(c.spec),compiled:copy(c),solver_request:request});},
    'dispatch-export-solver-request':safeAction(()=>P.download('905-计算请求.json',solverRequest())),
    'dispatch-configure-solver':()=>P.go('data','services'),
    'dispatch-bus-template':()=>P.download('母线名称对应表.csv','\uFEFFbus_id,name\r\n'+P.case.buses.map(bus=>bus.id+','+(busNames.get(bus.id)||'')).join('\r\n'),'text/csv'),
    'dispatch-bus-names':()=>{P.el('dialog-content').innerHTML='<div class="card-head"><h3>母线名称对应表</h3>'+P.btn('关闭','close-dialog','small')+'</div><p>导入编号与真实名称的对应表后，结果和自然语言输入将使用同一名称。未提供名称的母线继续显示编号。</p><p>已设置 '+nameRecords().length+' / '+P.case.buses.length+' 条</p><div class="form-actions">'+P.btn('下载对应表','dispatch-bus-template')+P.btn('导入名称','dispatch-import-names','primary')+'</div>';P.el('dialog').showModal();},
    'dispatch-import-names':()=>{
      const input=P.el('file-input');input.accept='.json,.csv';input.value='';
      input.onchange=async()=>{try{const file=input.files[0];if(!file)return;if(file.size>500000)throw Error('名称表应小于500KB。');const raw=(await file.text()).replace(/^\uFEFF/,'');let records;
        if(file.name.toLowerCase().endsWith('.json')){records=JSON.parse(raw);if(!Array.isArray(records))records=records.rows;}
        else {const lines=raw.trim().split(/\r?\n/);const headers=lines.shift().split(',').map(x=>x.trim());const idAt=headers.indexOf('bus_id')>=0?headers.indexOf('bus_id'):headers.indexOf('id'),nameAt=headers.indexOf('name');if(idAt<0||nameAt<0)throw Error('CSV需包含bus_id和name两列。');records=lines.filter(Boolean).map(line=>{const cells=line.split(',');return{id:cells[idAt]?.trim(),name:cells[nameAt]?.trim()};}).filter(item=>item.name);}
        setBusNames(records);P.el('dialog').close();render();P.toast('已导入 '+records.length+' 条母线名称。');
      }catch(error){P.toast(error.message);}finally{input.value='';input.onchange=null;}};input.click();
    }
  });
  const oldNewTask=P.actions['new-task'];
  P.actions['new-task']=()=>{const oldTask=s.task.id;oldNewTask();if(s.task.id!==oldTask){D.reset();s.prompt='';s.page='request';render();}};
  P.actions['restore-work']=safeAction(()=>operation('正在恢复工作包',async()=>{
    const raw=localStorage.getItem('platform-a-workspace-v6');if(!raw)throw Error('没有已保存工作包。');
    const value=JSON.parse(raw), spec=value.draft?checkSpec(copy(value.draft)):null;
    const saved=value.dispatch?.schema_version==='dispatch-workspace.1'?value.dispatch:null;
    const pending=!!(saved?.pendingRequest||saved?.pendingConstraint);
    if(spec)activeConditions(spec).forEach(item=>{item.confirmed=true;});
    const compiled=spec&&!pending?await request('/api/compile',{spec}):null;
    P.restoreWork(value);D.reset();state.range=H.isHorizon(spec)?'4h':saved?.range==='4h'?'4h':'single';
    if(saved){
      state.input=String(saved.input||'').slice(0,40000);
      state.messages=Array.isArray(saved.messages)?saved.messages.slice(-60).filter(item=>item&&['user','assistant'].includes(item.role)&&typeof item.text==='string').map(item=>({role:item.role,text:item.text.slice(0,40000),at:String(item.at||'')})):[];
      state.modelView=['process','constraints'].includes(saved.modelView)?saved.modelView:'process';
      state.modelSection=['all','objective','constraints','variables'].includes(saved.modelSection)?saved.modelSection:'all';
      state.requestView=['map','summary'].includes(saved.requestView)?saved.requestView:'auto';
    }
    if(pending){
      state.pendingRequest=true;state.pendingConstraint=String(saved.pendingConstraint||'').slice(0,40000);
      state.input=state.input||state.pendingConstraint;state.error='上次输入尚未应用，请修改后重新提交。';state.status='error';s.active=null;
      s.page=s.draft?'model':'request';s.tabs.model='studio';
    }else if(compiled){
      s.draft=copy(compiled.spec);
      const version=s.versions.find(item=>item.id===s.active&&item.hash===compiled.spec_hash);
      if(version){s.compiled=compiled;version.spec=copy(compiled.spec);version.compiled=copy(compiled);}
      else P.saveVersion(compiled,'恢复'+rangeLabel()+'模型');
      state.status='ready';if(!state.messages.length)message('user',s.prompt);s.page='model';s.tabs.model='studio';
    }else s.page='request';
    P.toast('工作包已恢复。');
  }));
  const oldExportPackage=P.actions['export-model-package'];
  P.actions['export-model-package']=el=>(extensions?.isDerived(s.compiled?.spec)||H.isHorizon(s.compiled?.spec))?P.actions['dispatch-export-model']():oldExportPackage(el);
  if(typeof document!=='undefined') {
    document.addEventListener('submit',event=>{if(event.target.id==='dispatch-composer'){event.preventDefault();P.actions['dispatch-submit']();}});
    document.addEventListener('input',event=>{if(event.target.id==='dispatch-message')state.input=event.target.value;});
    document.addEventListener('keydown',event=>{if(event.target.id==='dispatch-message'&&event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();P.actions['dispatch-submit']();}});
    document.addEventListener('click',event=>{
      if(s.busy || isAutoRunning())return;
      const range=event.target.closest('[data-dispatch-range]');if(range){setRange(range.dataset.dispatchRange);return;}
      const homeView=event.target.closest('[data-dispatch-home-view]');if(homeView){setRequestView(homeView.dataset.dispatchHomeView);return;}
      const example=event.target.closest('[data-dispatch-example]');if(example){chooseExample(example.dataset.dispatchExample);return;}
      const view=event.target.closest('[data-dispatch-view]');if(view){state.modelView=view.dataset.dispatchView;render();return;}
      const section=event.target.closest('[data-dispatch-section]');if(section){state.modelSection=section.dataset.dispatchSection;render();return;}
      const template=event.target.closest('[data-dispatch-template]');if(template){state.input=template.dataset.dispatchTemplate;const input=P.el('dispatch-message');if(input){input.value=state.input;input.focus();}return;}
      const tab=event.target.closest('[data-dispatch-result-tab]');if(tab){state.resultTab=tab.dataset.dispatchResultTab;s.tabs.result=state.resultTab==='overview'?'benchmark':state.resultTab;s.mapMode=state.resultTab==='geography'?'geography':'topology';render();}
    });
  }
})(window.PA);
