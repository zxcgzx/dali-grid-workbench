(function(P){
'use strict';
const h=P.h,b=P.btn,c=P.card,n=P.num,bd=P.badge,s=()=>P.state;
const headings=(title,description='',actions='')=>'<div class="section-head"><div><h2>'+title+'</h2>'+(description?'<p>'+description+'</p>':'')+'</div><div class="flex wrap">'+actions+'</div></div>';
const list=(rows)=>'<dl class="object-details">'+rows.map(([a,v])=>'<div><dt>'+a+'</dt><dd>'+v+'</dd></div>').join('')+'</dl>';
const noModel=()=>P.dynamic?.currentCandidate?.()?P.empty('请先应用模型草稿','',b('继续审核需求','dm-open','primary')):s().draft?P.empty('模型待生成','',P.confirmedConditions()?b('生成模型','compile-model','primary'):b('核对需求','nav','primary','data-target="request"')):P.empty('选择业务场景，开始建模','',b('开始建模','dm-open','primary'));
function computationControl(){
 const st=s(),gate=P.workflow?.canRun?.();
 if(!st.compiled)return b('继续建模','dm-open','primary');
 if(!P.confirmedConditions()||!P.conditions(st.compiled.spec).every(item=>item.confirmed===true))return b('核对需求','nav','primary','data-target="request"');
 if(!st.confirmed||st.compiled.formulas.some(f=>st.reviews[f.id]!=='accept'))return b('确认模型并计算','confirm-and-compute','primary');
 if(!st.report||st.report.spec_hash!==st.compiled.spec_hash)return b('校验并计算','resume-computation','primary');
 if(st.report.counts.block)return b('查看校验项','nav','primary','data-target="check"');
 if(gate?.ok)return b('计算方案','run-verified','primary');
 if(['compile_required','model_changed','version_required'].includes(gate?.code))return b('重新生成模型','compile-model','primary');
 return P.config.solver?.baseUrl?b('开始计算','solve','primary'):b('配置计算服务','data-tab','primary','data-tab-id="services"');
}
const sourceBadge=()=>s().result?'<div class="result-source">'+bd(P.originText(s().result),'info')+'<strong>'+h(s().result.title)+'</strong></div>':'';
function objectButton(id){return '<button class="text-btn" data-action="locate" data-id="'+h(id)+'">'+h(id)+'</button>';}
function periodBar(){
 const r=s().result;if(!r)return '';if(r.periods?.length===1)return '<div class="card mb result-period-card"><strong>单断面</strong></div>';
 const scenarios=Array.isArray(r.scenarios)?r.scenarios:[],selected=s().resultScenario||r.default_scenario||'BASE';
 const selector=scenarios.length?'<div class="result-scenario-field"><label for="result-scenario">运行方式</label><select id="result-scenario">'+scenarios.map(x=>'<option value="'+h(x.id)+'"'+(x.id===selected?' selected':'')+'>'+h(x.label||x.id)+'</option>').join('')+'</select></div>':'';
 const current=currentResultPeriod(r);
 return '<div class="card mb result-period-card"><div class="result-period-head"><div><b>运行时段</b><span class="result-current-period">当前 '+resultPeriodLabel(current)+' / '+r.periods.length+'</span><span>'+h(r.period_minutes||15)+' 分钟 / 时段</span></div>'+selector+'</div><div class="periods mt">'+r.periods.map((p,i)=>'<button class="period-btn '+(s().period===i?'active':'')+'" data-period="'+i+'" aria-pressed="'+(s().period===i)+'">T'+String(p.t).padStart(2,'0')+'</button>').join('')+'</div></div>';
}
function home(){
  return headings('运行方式智能调整平台 V1.0','电力调度智能体支持自然语言需求理解、动态建模、方案计算和结果分析。',b('开始建模','dm-open','primary'))+
    '<div class="grid four">'+P.metric('905','母线')+P.metric('237','机组')+P.metric('1,000','支路')+P.metric('单断面','计算范围')+'</div>'+
    c('当前任务',list([['任务',h(s().task.name)],['模型版本',h(s().active||'待生成')],['状态',s().confirmed?'模型已确认':'待确认']]),b('继续建模','dm-open','primary'),'mt');
}
function request(){const st=s(),d=st.draft,conditions=P.conditions(d),dim=[['对象',new Set(conditions.flatMap(x=>x.objects||[])).size],['参数',d?.delta_pi.length||0],['幅度',d?.delta_pi.filter(x=>x.value!==null).length||0],['时段',d?.R.periods||1],['约束',d?.s.constraints.length||0],['目标',d?.s.objectives.length||0]];let body='<div class="scenario-list">'+P.scenarios.map(x=>'<button class="scenario" data-action="scenario" data-id="'+x.id+'"><span class="level-tag">'+x.level+'</span><span><b>'+h(x.title)+'</b><small>'+P.levels[x.level][1]+'</small></span></button>').join('')+'</div>'+P.select('model-service','建模模型',Object.entries(P.serviceDefs).filter(([id])=>['primary','qwen','proopf','topic2Model'].includes(id)).map(([id,x])=>[id,x[0]]),st.apiProfile)+'<div class="field"><label for="request-prompt">调度需求</label><textarea class="prompt-box" id="request-prompt">'+h(st.prompt)+'</textarea></div><div class="flex wrap small muted"><span>905节点统一断面</span><span>·</span><span>单断面</span>'+bd('语音输入 · 待开发')+'</div><div class="form-actions">'+b('规则解析','analyze-rule')+b('调用模型API解析','analyze-api')+b('进入动态建模工作台','dm-open','primary')+'</div>';const right=conditions.length?'<div class="flex between"><b>'+conditions.length+' 条建模条件</b>'+b('全部确认','confirm-conditions','small')+'</div><div class="dimension-row">'+dim.map(([a,v])=>'<div><strong>'+v+'</strong><span>'+a+'</span></div>').join('')+'<div class="conditions">'+conditions.map((x,i)=>'<label class="condition-row"><input type="checkbox" data-condition="'+d.conditions.indexOf(x)+'" '+(x.confirmed?'checked':'')+'><div class="condition-text">'+highlight(x.text,x.objects)+'<div class="condition-meta">'+bd(x.id)+bd(x.category)+(x.objects||[]).map(id=>bd(id,P.entities[id]?'info':'block')).join('')+'</div></div></label>').join('')+'</div><div class="form-actions">'+b('进入层级与动态建模','nav','primary','data-target="model"')+'</div>':P.empty('等待解析','选择示例或输入需求后，解析对象、参数、时域、约束与目标。');return headings('指令输入与需求理解','明确对象、参数和条件；缺失信息逐项补充。')+'<div class="req-grid">'+c('自然语言调度指令',body)+c('条件确认',right,d?bd(d.level+' '+P.levels[d.level][1],'brand'):'')+'</div>'+clarifications()+inference();}
function highlight(text,ids){let out=h(text);for(const id of [...new Set(ids||[])].sort((a,b)=>b.length-a.length))out=out.replaceAll(id,'<mark>'+h(id)+'</mark>');return out;}
function clarifications(){const d=s().draft;if(!d)return '';const entries=(d.missing_information||[]).filter(m=>m.kind!=='amplitude'||d.delta_pi.some(p=>p.id===m.patch_id&&p.value===null));if(!entries.length)return '';return c('需要补充的信息',entries.map(m=>'<div class="clarification"><p>'+h(m.question||m)+'</p><div class="flex wrap">'+(m.options||[]).map((o,i)=>b(h(o.label),'clarify','','data-id="'+h(m.patch_id)+'" data-option="'+i+'"')).join('')+(m.kind==='amplitude'?'<input type="number" id="custom-'+h(m.patch_id)+'" step="any" placeholder="自定义修改后数值" style="width:180px">'+b('确认数值','clarify-custom','','data-id="'+h(m.patch_id)+'"'):'')+'</div></div>').join(''),'','mt');}
function inference(){const chain=s().draft?.inference_chain||[];return chain.length?c('场景推断链',chain.map(x=>'<div class="chain"><div><small>事件</small>'+h(x.event)+'</div><span>→</span><div><small>机理</small>'+h(x.mechanism)+'</div><span>→</span><div><small>参数方向</small>'+h(x.parameter)+' · '+(x.direction==='decrease'?'降低':'提高')+'</div></div>').join(''),'','mt'):'';}
function model(){const d=s().draft;const tabs=P.tabs('model',[['studio','动态建模工作台'],['model','参数配置'],['versions','模型版本'],['decomposition','聚合与分解'],['cmdp','CMDP与强化学习']]);if(s().tabs.model==='decomposition')return headings('聚合与分解')+tabs+decomposition();if(s().tabs.model==='cmdp')return headings('CMDP与强化学习')+tabs+c('方法入口','<div class="grid three">'+P.metric('S','状态','网络状态、负荷、机组状态')+P.metric('A','动作','线路开断、出力调整')+P.metric('R / C','奖励与约束','收益、风险与安全限值')+'</div><div class="grid two mt">'+c('OTS → CMDP 自动转换',bd('待开发')+'<p class="muted mt">输入优化模型，输出状态、动作、转移及约束描述。</p>')+c('安全约束强化学习',bd('待开发')+'<p class="muted mt">中期后接入训练与策略执行。</p>')+'</div>'+b('导出接口规格','export-cmdp'));
if(s().tabs.model==='versions')return headings('模型版本')+tabs+versions();
if(!d)return headings('层级判定与动态建模')+tabs+noModel();
if(d.benchmark)return headings('模型参数','',P.confirmedConditions()?b('生成模型','compile-model','primary'):b('核对需求','nav','primary','data-target="request"'))+tabs+P.benchmark.configurationHTML(d)+'<div class="op-nextbar"><span>'+h(d.level)+'</span>'+(P.confirmedConditions()?b('生成模型','compile-model','primary'):b('核对需求','nav','primary','data-target="request"'))+'</div>';
const level='<div class="level-options">'+Object.entries(P.levels).map(([k,[label,sub]])=>'<button class="level-option '+(d.level===k?'active':'')+'" data-action="select-level" data-level="'+k+'"><span class="level-tag">'+k+'</span><b>'+label+'</b><small>'+sub+'</small></button>').join('')+'</div>';
const setting=P.select('base-model','ω 基础模型',[['AC-OPF','交流最优潮流 AC-OPF'],['DC-OPF','直流最优潮流 DC-OPF']],d.omega.base_model)+'<div class="field"><label>优化类型组合</label><div class="type-options">'+Object.entries(P.types).map(([k,v])=>'<label><input type="checkbox" data-model-type="'+k+'" '+(d.s.types.includes(k)?'checked':'')+'>'+v+'</label>').join('')+'</div></div><div class="grid two">'+P.select('candidate-scope','开断候选集',[['mesh','网状支路 · 225条'],['mesh110','高压侧≥110kV网状支路 · 107条'],['all','全部支路 · 1000条']],d.R.candidate_scope)+P.select('security','安全场景',[['N0','基态 N−0'],['N-1','N−1场景扩展']],d.s.security)+'</div><div class="grid three">'+(d.R.periods===1?'<input id="period-count" type="hidden" value="1"><input id="time-step" type="hidden" value="'+h(d.R.step_minutes)+'"><div class="field"><label>计算范围</label><strong>单断面</strong></div>':P.field('period-count','时段数',d.R.periods,'number','min="1" max="96"')+P.select('time-step','时段长度（分钟）',[5,10,15,30,60].map(x=>[String(x),String(x)]),String(d.R.step_minutes)))+P.select('solver-selection','R 求解器',['COPT'],d.R.solver)+'</div>'+bd('单断面','info');
const objectives='<div class="stack">'+Object.entries(P.objectives).map(([kind,label])=>{const o=d.s.objectives.find(x=>x.kind===kind);return '<div class="flex between"><label class="check-label"><input type="checkbox" data-objective="'+kind+'" '+(o?'checked':'')+'>'+label+'</label><input type="number" step=".1" min="0" data-weight="'+kind+'" value="'+(o?.weight??1)+'" style="width:75px" '+(!o?'disabled':'')+'></div>'+(['economy','renewable'].includes(kind)?'<div class="small muted">'+(kind==='economy'?'成本系数待补充':'新能源标识与可用出力待补充')+'</div>':'');}).join('')+'</div><hr style="border:0;border-top:1px solid var(--line);margin:17px 0"><div class="grid two">'+P.select('zero-rate','零容量支路策略',[['pending','待确认'],['unlimited','未给出限值 · 不施加额定约束'],['blocked','容量为零 · 闭锁输送']],d.R.rate_zero_policy)+P.select('b-convention','支路充电电纳',[['pending','待确认'],['total','BR_B 为总电纳'],['per_end','BR_B 为每端电纳']],d.R.b_convention)+'</div>'+P.field('version-reason','版本改动原因','需求与建模配置确认');
const constraints='<div class="grid four">'+[['max_open','每时段最大开断数'],['switch_budget','全时域动作预算'],['ramp','机组爬坡（MW/时段）'],['min_hold','动作后保持时段']].map(([k,label])=>P.field('constraint-'+k,label,d.s.constraints.find(c=>c.kind===k)?.value??'','number','min="0" placeholder="不启用"')).join('')+'</div>';
return headings('层级判定与动态建模','M = { ω，Δπ，s，R }',bd(s().analysisOrigin||'规则判级','info'))+tabs+level+'<div class="config-grid">'+c('模型与时域',setting)+c('s 目标与口径',objectives)+'</div>'+c('Δπ 参数修改表',patchTable(),b('新增修改','add-patch','small'),'mt')+c('s 时序与操作约束',constraints,'','mt')+scalePreview()+clarifications()+inference()+'<div class="form-actions">'+b('保存配置','save-model')+b('生成规格与方程','compile-model','primary')+'</div>';}
function patchTable(){const d=s().draft;if(!d.delta_pi.length)return P.empty('暂无参数修改','保留基础参数，或增加明确的对象修改。');return P.table(['对象 / 参数','原始值','操作','修改值','时段','原文',''],d.delta_pi.map((p,i)=>{const old=P.entities[p.entity_id]?.raw?.[p.field];return ['<b>'+h(p.entity_id)+'</b><div class="small muted">'+h(p.field)+' / '+h(p.unit)+'</div>',n(old,6),'<select data-patch-op="'+i+'">'+[['set','设置'],['scale','乘以'],['offset','增量'],['direction','方向待确认']].map(([v,t])=>'<option value="'+v+'" '+(p.operation===v?'selected':'')+'>'+t+'</option>').join('')+'</select>','<input type="number" step="any" data-patch-value="'+i+'" value="'+(p.value===null?'':h(p.value))+'" placeholder="待确认">','T'+p.time_from+'—T'+p.time_to,'<span class="small">'+h(p.source)+'</span>',b('删除','remove-patch','small','data-index="'+i+'"')];}),'patch-table');}
function scalePreview(){const d=s().draft,T=d.R.periods,protectedSet=new Set(d.s.protected_branches||[]),cand=d.s.types.includes('OTS')?P.case.branches.filter(l=>!protectedSet.has(l.id)&&(d.R.candidate_scope==='all'||!l.bridge)&&(d.R.candidate_scope!=='mesh110'||l.kv>=110)).length:0,uc=d.s.types.includes('UC'),z=cand*T,u=uc?237*T:0;return c('模型规模','<div class="grid four">'+P.metric(n(z+3*u,0),'整数变量','状态与启动 / 停机事件分开统计')+P.metric(n(z,0),'线路状态变量',cand+' 条候选 × '+T+' 时段')+P.metric(n(u,0),'机组状态变量',uc?'237 台 × '+T+' 时段':'未启用机组启停')+P.metric(n(2*u,0),'启动与停机事件',uc?'每台机组分别计数':'未启用')+'</div>'+(s().build?'<p class="small muted mt">已构建：'+s().build.variables+' 个变量，'+s().build.integer+' 个整数变量，'+s().build.constraints+' 条约束。</p>':''),'','mt');}
function versions(){if(!s().versions.length)return P.empty('暂无模型版本','生成规格与方程后保存版本。');const v=s().versions;return '<div class="version-strip">'+v.map(x=>'<button class="version-node '+(x.id===s().active?'active':'')+'" data-action="activate-version" data-id="'+x.id+'"><b>'+x.id+' · '+x.spec.level+'</b><small>'+h(x.reason)+'</small><small>'+h(new Date(x.at).toLocaleString('zh-CN'))+'</small></button>').join('')+'</div>'+P.table(['版本','基础模型','优化类型','参数修改','整数变量','原因'],v.map(x=>[x.id,h(x.spec.omega.base_model),h(x.spec.s.types.join(' + ')),x.spec.delta_pi.length,n(x.compiled.scale.integer,0),h(x.reason)]))+c('版本差异',versionDiff(),'','mt');}
function versionDiff(){const v=P.current();if(!v)return P.empty('选择版本','选择需要查看的版本');const prev=s().versions.find(x=>x.id===v.parent)||s().versions[s().versions.indexOf(v)-1];if(!prev)return '<p class="muted">初始模型版本</p>';const keys=['omega','delta_pi','s','R'];return P.table(['规格组成',prev.id,v.id],keys.map(k=>[k,'<pre>'+h(JSON.stringify(prev.spec[k],null,2))+'</pre>','<pre style="background:'+(JSON.stringify(prev.spec[k])===JSON.stringify(v.spec[k])?'transparent':'var(--brand-pale)')+'">'+h(JSON.stringify(v.spec[k],null,2))+'</pre>']));}
function decomposition(){const groups=P.case.summary.voltage_levels.map(k=>[k+' kV',P.case.buses.filter(b=>b.kv===k).length]);return c('节点与时段分组','<div class="grid two"><div><h4>按电压等级分组</h4>'+P.barChart(groups)+'</div><div><h4>时段分组</h4><div class="group-grid">'+Array.from({length:4},(_,i)=>'<div class="group-box"><strong>T'+(i*4+1)+'—T'+(i*4+4)+'</strong><span>1小时分组</span></div>').join('')+'</div><div class="form-actions">'+b('导出分组表','export-groups')+'</div></div></div>')+'<div class="grid three mt">'+[['节点等值聚合','按网络连接与物理属性生成等值网络'],['时空聚合','联合时间维度与网络区域进行降维'],['子任务分解','结合知识与规则划分子问题']].map(([a,v])=>c(a,'<p class="muted">'+v+'</p>',bd('待开发'))).join('')+'</div>';}
function math(){
  const st=s(),compiled=st.compiled;
  if(!compiled)return headings('模型确认')+noModel();
  const d=compiled.spec,render=(expression,id,label)=>P.mathHTML?P.mathHTML(expression,{compiled,id,label}):h(expression);
  const count=compiled.formulas.filter(f=>st.reviews[f.id]==='accept').length;
  const reviewAction=b('确认模型并计算','confirm-and-compute','primary');
  const ribbon='<div class="ad-spec-ribbon"><div><span>模型</span><strong>'+h(d.omega.base_model)+'</strong></div><div><span>层级</span><strong>'+h(d.level)+'</strong></div><div><span>计算范围</span><strong>'+h(P.rangeDisplay(d.R.periods,d.R.step_minutes))+'</strong></div><div><span>求解器</span><strong>'+h(d.R.solver)+'</strong></div></div>';
  const patches='<details class="op-details"><summary>参数变化 · '+compiled.changes.length+' 项</summary>'+P.table(['对象','参数','调整前','调整后','单位'],compiled.changes.map(x=>[h(x.object),h(x.field),n(x.before,6),n(x.after,6),h(x.unit)]))+'</details>';
  const formula=f=>'<article class="model-element '+(st.focusFormula===f.id?'selected':'')+'" id="formula-'+h(f.id)+'"><div class="ad-equation-title"><b>'+h(f.name)+'</b>'+b(st.reviews[f.id]==='accept'?'已确认':'确认','review-equation',st.reviews[f.id]==='accept'?'soft small':'small','data-id="'+h(f.id)+'" data-value="accept"')+'</div><div class="formula">'+render(f.expression,f.id,f.name)+'</div>'+(f.detail?'<details class="op-inline-detail"><summary>查看说明</summary><p>'+h(f.detail)+'</p></details>':'')+'</article>';
  const business=compiled.formulas.filter(f=>/Q[1-4]|RENEW|GROUP|SECTION|MONITOR|REDUC|KEEP|CURTAILMENT/i.test(f.id));
  const remaining=compiled.formulas.filter(f=>!business.includes(f));
  const equations='<div class="ad-equation-objective" id="objective-expression"><div class="ad-equation-label">目标函数</div>'+render(compiled.objective,'objective','目标函数')+'</div><div class="ad-equation-list">'+business.map(formula).join('')+'</div><details class="op-details"><summary>完整模型方程 · '+remaining.length+' 项</summary><div class="ad-equation-list">'+remaining.map(formula).join('')+'</div></details>';
  const variables='<details class="op-details"><summary>决策变量 · '+compiled.variables.length+' 组</summary>'+P.table(['变量','含义','规模','单位'],compiled.variables.map(v=>[P.mathHTML?P.mathHTML(v.symbol,{inline:true}):h(v.symbol),h(v.name),n(v.size,0),h(v.unit||'—')]))+'</details>';
  const code='<details class="op-details"><summary>构建代码</summary><div class="form-actions">'+b('下载代码','export-code','small')+b('下载模型包','export-model-package','small')+'</div><pre class="code">'+h(compiled.code)+'</pre></details>';
  return headings('模型确认','',bd(st.active||'草案','brand')+reviewAction)+
    '<div class="op-review-layout">'+c('调度任务','<p class="op-demand">'+h(d.prompt)+'</p>'+ribbon+patches)+c('数学模型',equations)+c('模型文件',variables+code)+'</div>'+
    '<div class="op-nextbar"><span>'+count+' / '+compiled.formulas.length+' 项已确认</span><div>'+b('返回建模','dm-open')+b('仅校验模型','confirm-and-validate')+reviewAction+'</div></div>';
}
function check(){
  const st=s(),r=st.report;
  if(!st.compiled)return headings('模型校验')+noModel();
  const valid=!!r&&r.spec_hash===st.compiled.spec_hash,counts=valid?r.counts:{pass:0,warn:0,block:0,not_run:0};
  const ready=valid&&st.confirmed&&!counts.block;
  const main=!st.confirmed?b('确认模型','nav','primary','data-target="math"'):ready?b('继续方案计算','continue-solve','primary'):b('运行校验','validate','primary');
  const rows=(valid?r.rows:[]).map(x=>'<article class="op-check-row '+h(x.status)+'"><span class="op-check-mark">'+({pass:'✓',warn:'!',block:'×',not_run:'—',info:'·'}[x.status]||'·')+'</span><div><h3>'+h(x.title)+'</h3>'+(x.detail?'<details class="op-inline-detail"><summary>详情</summary><p>'+h(x.detail)+'</p>'+(x.objects?.length?'<div class="objects">'+x.objects.slice(0,8).map(objectButton).join('')+'</div>':'')+'</details>':'')+'</div>'+bd({pass:'通过',warn:'需关注',block:'未通过',not_run:'待计算',info:'已识别'}[x.status]||x.status,x.status)+'</article>').join('');
  return headings('模型校验','',main)+
    '<div class="op-check-overview"><div class="op-check-status '+(ready?'is-ready':'')+'"><strong>'+(!valid?'等待校验':counts.block?'需要修订':st.confirmed?'可继续计算':'请确认模型')+'</strong><span>'+h(st.active||'当前模型')+'</span></div><div>'+P.metric(counts.pass,'通过')+P.metric(counts.warn,'关注')+P.metric(counts.block,'阻断')+'</div></div>'+
    '<section class="card op-check-list">'+(rows||P.empty(st.confirmed?'校验当前模型':'请先确认模型','',main))+'</section>'+
    '<div class="op-nextbar"><div>'+b('返回模型','nav','','data-target="math"')+(valid?b('重新校验','validate'):'')+'</div>'+main+'</div>'+
    '<details class="op-details op-advanced"><summary>其他校验工具</summary><div class="form-actions">'+b('构建模型','build-check')+b('专业复核','data-tab','','data-tab-id="services"')+'</div>'+diagnosis()+externalChecks()+'</details>';
}
function diagnosis(){const rows=s().report?.rows.filter(r=>r.status==='block')||[];return c('冲突约束与可调整项',rows.length?P.table(['冲突类别','位置','调整方向'],rows.map(r=>[h(r.title),r.objects.map(objectButton).join(' ')||'模型规格',h(r.detail)])):P.empty('暂无已定位冲突','先运行规格检查，或导入求解器的不可行诊断。'))+c('求解器诊断','<div class="grid two">'+P.select('diagnosis-service','专业诊断接口',[['validator','独立专业校验'],['solver','求解器诊断']],'validator')+'<div><p class="muted small">冲突约束集合 / IIS / 可行性松弛</p>'+bd('接口预留')+'</div></div>'+b('请求不可行诊断','diagnose-remote'),'','mt');}
function externalChecks(){return c('方法层接口','<div class="grid two">'+P.select('review-service','选择复核方法',[['reviewer','模型复核API'],['validator','独立专业校验']],'reviewer')+'<div class="form-actions">'+b('请求复核','remote-review','primary')+b('设置API','data-tab','','data-tab-id="services"')+'</div></div>')+s().externalReports.map(r=>c(h(r.label),'<pre class="code">'+h(JSON.stringify(r.response,null,2))+'</pre>',bd(r.version))).join('');}

function solve(){
  const st=s(),compiled=st.compiled,d=compiled?.spec,task=d?P.benchmark.forSpec(d):null;
  if(!d)return headings('方案计算')+noModel();
  const modelResult=P.currentModelResult?.()||(!P.isOperatingResult?.(st.result)?st.result:null);
  const existing=modelResult?.spec_hash===compiled.spec_hash&&(P.modelResultCurrent?.()??P.resultCurrent(modelResult));
  const progress=st.workflowProgress,bas=task?.level==='L-Bas';
  const taskBody='<p class="op-demand">'+h(d.prompt)+'</p><div class="op-run-facts">'+list([['模型版本',h(st.active)],['计算模型',bas?'参数调整模型':'COPT MIQP'],['交流复核',bas?'固定拓扑交流状态计算':'MATPOWER'],['时间',d.R.periods+' × '+d.R.step_minutes+' 分钟']])+'</div>';
  const steps=['匹配模型',bas?'应用参数':'载入方案','核对潮流','检查约束','汇总结果'];
  const progressBody='<ol class="op-run-steps">'+steps.map((label,i)=>'<li class="'+(existing||progress?.index>i+1?'done':progress?.index===i+1?'active':'')+'"><span>'+(existing||progress?.index>i+1?'✓':i+1)+'</span><b>'+label+'</b></li>').join('')+'</ol>'+(progress?'<div class="op-progress-label">'+h(progress.label||'正在复核')+'</div>':'');
  const runControls=(existing?b('查看结果','result-scope','primary','data-scope="model"'):'')+computationControl()+b('查看模型','nav','','data-target="math"');
  return headings('方案计算','',bd(bas?'交流运行方案':task?.reference_result?'已验证方案':'COPT','info'))+
    '<div class="op-run-grid">'+c('当前任务',taskBody)+c('运行流程',progressBody+(st.workflowError?'<div class="op-run-error" role="alert"><strong>计算未完成</strong><span>'+h(st.workflowError)+'</span></div>':'')+'<div class="form-actions">'+runControls+'</div>')+'</div>'+
    (existing&&P.workflow?.summaryHTML?P.workflow.summaryHTML(modelResult):'')+
    '<details class="op-details op-advanced"><summary>计算设置与记录</summary><p>'+ (bas?'按当前参数复核交流状态和运行约束。':'已保存的单断面方案使用其原始计算记录，本次复核运行数据及调度约束。重新优化可连接计算服务。') +'</p><div class="form-actions">'+b('计算服务','data-tab','','data-tab-id="services"')+b('提交新的COPT计算','solve','',!st.confirmed||!st.report||st.report.counts.block||!P.config.solver?.baseUrl?'disabled':'')+b('导出模型','export-spec')+b('导入结果','import-result')+'</div></details>';
}
function isOperatingResult(r=s().result){return r?.schema_version==='operating-result.2';}
function isParameterResult(r=s().result){return P.isParameterResult?.(r)||r?.result_kind==='parameter_recalculation';}
function resultSum(values){return Array.isArray(values)&&values.length?values.reduce((a,v)=>a+v,0):null;}
function resultPeriodLabel(p){return 'T'+String(p?.t||1).padStart(2,'0');}
function resultScenarioLabel(r=s().result){const id=s().resultScenario||r?.default_scenario||'BASE';return r?.scenarios?.find(x=>x.id===id)?.label||id;}
function resultValue(value,digits=4){return Number.isFinite(value)?n(value,digits):'—';}
function resultPercent(value,digits=2){return Number.isFinite(value)?n(value*100,digits)+'%':'—';}
function currentResultPeriod(r){return r?.periods?.[Math.min(s().period||0,Math.max(0,(r?.periods?.length||1)-1))]||null;}
function resultLoss(p){return p?.state_validation?.loss_MW??p?.metrics?.loss_MW??p?.recorded?.loss_MW;}
function resultSeriesChart(series,{unit='',labels=[],ariaLabel='运行曲线',selected=-1}={}){
 const colors=['#94162a','#588ca4','#5b9882'],items=series.filter(x=>Array.isArray(x.values)),all=items.flatMap(x=>x.values).filter(Number.isFinite);
 if(!all.length)return '';
 const count=Math.max(...items.map(x=>x.values.length)),lo=Math.min(...all),hi=Math.max(...all),span=Math.max(hi-lo,Math.abs(hi)*.02,1e-8),min=lo-span*.1,max=hi+span*.1;
 const xx=i=>66+i*656/Math.max(1,count-1),yy=v=>230-(v-min)/(max-min)*180;
 let content='';
 for(let i=0;i<5;i++){const value=min+(max-min)*i/4,y=yy(value);content+='<line x1="66" x2="722" y1="'+y+'" y2="'+y+'" class="result-chart-grid"/><text x="57" y="'+(y+4)+'" text-anchor="end">'+h(n(value,Math.abs(value)<.01?5:2))+'</text>';}
 const step=Math.max(1,Math.ceil(count/9));
 for(let i=0;i<count;i++)if(i%step===0||i===count-1)content+='<text x="'+xx(i)+'" y="253" text-anchor="middle">'+h(labels[i]??('T'+(i+1)))+'</text>';
 if(selected>=0&&selected<count)content+='<line x1="'+xx(selected)+'" x2="'+xx(selected)+'" y1="38" y2="232" class="result-chart-current"/>';
 for(let index=0;index<items.length;index++){
  const item=items[index],color=colors[index%colors.length];let d='';
  item.values.forEach((value,i)=>{if(Number.isFinite(value))d+=(i>0&&Number.isFinite(item.values[i-1])?'L':'M')+xx(i)+','+yy(value);});
  content+='<path d="'+d+'" stroke="'+color+'" class="result-chart-line"/>';
  if(selected>=0&&Number.isFinite(item.values[selected]))content+='<circle cx="'+xx(selected)+'" cy="'+yy(item.values[selected])+'" r="4" fill="'+color+'"/>';
 }
 return '<div class="result-trend"><svg viewBox="0 0 760 280" role="img" aria-label="'+h(ariaLabel)+'"><text x="66" y="22">'+h(unit)+'</text>'+content+'</svg></div><div class="result-chart-legend">'+items.map((item,index)=>'<span><i style="background:'+colors[index%colors.length]+'"></i>'+h(item.label)+'</span>').join('')+'</div>';
}
function resultMetric(value,label,detail='',kind=''){return '<div class="result-kpi '+kind+'"><span>'+h(label)+'</span><strong>'+h(value)+'</strong>'+(detail?'<small>'+h(detail)+'</small>':'')+'</div>';}
function resultScopeBar(){
 const st=s(),model=P.currentModelResult?.()||(!isOperatingResult(st.result)?st.result:null),scope=isOperatingResult(st.result)?'operating':st.resultScope||'model';
 const current=model&&(P.modelResultCurrent?.()??P.resultCurrent(model)),label=isParameterResult(model)?'本次参数结果':'本次业务结果';
 return '<div class="result-scope-bar" role="group" aria-label="结果范围">'+b('16 时段运行方案','result-scope','result-scope-button'+(scope==='operating'?' active':''),'data-scope="operating" aria-pressed="'+(scope==='operating')+'"')+(model?b(label,'result-scope','result-scope-button'+(scope==='model'?' active':''),'data-scope="model" aria-pressed="'+(scope==='model')+'"'+(!current?' disabled':'')):'')+'</div>';
}
function resultPeriodSummary(r,{report=false,scenario=null}={}){
 const periods=scenario?.periods||r.periods||[],label=scenario?.label||resultScenarioLabel(r),scenarioId=scenario?.id||r.selected_scenario||r.default_scenario||'BASE';
 const headers=['时段','机组总出力 MW','网损 MW','最低电压 p.u.','最高电压 p.u.','最大线路负载率','退出线路'];
 const rows=periods.map((period,index)=>{
  const state=period.state_validation||{},label=resultPeriodLabel(period),current=!report&&s().period===index;
  const link=report?label:'<button class="text-btn result-summary-period'+(current?' active':'')+'" data-period="'+index+'" aria-label="查看 '+label+'" aria-pressed="'+current+'">'+label+'</button>';
  const cells=[link,resultValue(resultSum(period.after?.pg),6),resultValue(resultLoss(period),6),resultValue(state.Vmin??(period.after?.vm?.length?Math.min(...period.after.vm):null),6),resultValue(state.Vmax??(period.after?.vm?.length?Math.max(...period.after.vm):null),6),resultPercent(state.max_loading_ratio??period.metrics?.line_loading_max,4),h((period.open_branches||[]).join('、')||'无')];
  return '<tr data-result-period="'+period.t+'" data-scenario="'+h(scenarioId)+'"'+(current?' class="is-current"':'')+'>'+cells.map(value=>'<td>'+value+'</td>').join('')+'</tr>';
 });
 return '<section class="card result-period-summary mt" data-result-period-summary="'+h(scenarioId)+'"><div class="card-head"><h3>'+h(report?label+' · '+periods.length+' 时段结果':'16 时段总览')+'</h3>'+(!report?'<span class="result-period-summary-label">'+h(label)+'</span>':'')+'</div><div class="table-wrap"><table class="table"><thead><tr>'+headers.map(label=>'<th>'+label+'</th>').join('')+'</tr></thead><tbody>'+rows.join('')+'</tbody></table></div></section>';
}
function resultOperatingOverview(r=s().result,{report=false}={}){
 if(!r)return '';
 const summary=r.summary||{},validation=r.validation||{},metrics=r.metrics||{},p=currentResultPeriod(r),periods=r.periods||[],state=p?.state_validation||{};
 const labels=periods.map(resultPeriodLabel),objective=r.objective??summary.objective,totalPg=resultSum(p?.after?.pg),loss=resultLoss(p),min=state.Vmin??(p?.after?.vm?.length?Math.min(...p.after.vm):null),max=state.Vmax??(p?.after?.vm?.length?Math.max(...p.after.vm):null);
 const checks=summary.states_pass??validation.AC_states_pass,states=summary.states_total??validation.states,warning=validation.original_voltage_limits_pass===false;
 const status=bd(r.status==='optimal'||r.status==='Solve_Succeeded'||r.converged||r.status==='converged'?'已收敛':'计算完成','ok')+(warning?bd('电压越限','warn'):'')+(Number.isFinite(checks)&&Number.isFinite(states)?'<span class="result-status-text">'+checks+' / '+states+' 交流状态校验</span>':'');
 const header='<section class="result-summary-head"><div><h2>'+h(r.title||'多时段运行优化')+'</h2><p>负荷倍率 '+resultValue(r.load_factor,3)+' · '+periods.length+' 时段 · '+(r.scenarios?.length||1)+' 种运行方式</p></div><div class="result-status-row">'+status+'</div></section>';
 const kpis='<div class="result-kpis">'+resultMetric(resultValue(objective,6),'目标值','全时域','is-primary')+resultMetric(resultValue(totalPg,3),'机组总出力 / MW',resultScenarioLabel(r)+' · '+resultPeriodLabel(p))+resultMetric(resultValue(loss,3),'交流网损 / MW',resultPeriodLabel(p))+resultMetric(resultValue(summary.loss_energy_mwh??metrics.loss_energy_MWh,3),'基态网损电量 / MWh',periods.length+' × '+(r.period_minutes||15)+' 分钟')+'</div>';
 const stateCards='<div class="result-state-strip">'+list([['当前方式',h(resultScenarioLabel(r))],['运行时段',resultPeriodLabel(p)],['电压范围',resultValue(min,5)+' — '+resultValue(max,5)+' p.u.'],['最大线路负载率',resultPercent(state.max_loading_ratio??p?.metrics?.line_loading_max)],['退出线路',(p?.open_branches||[]).map(id=>report?h(id):objectButton(id)).join('、')||'无']])+'</div>';
 const charts='<div class="grid two result-chart-grid-layout">'+c('机组出力曲线',resultSeriesChart([{label:'总有功出力',values:periods.map(x=>resultSum(x.after?.pg))}],{unit:'MW',labels,ariaLabel:'各时段机组总出力',selected:s().period||0}))+c('网损曲线',resultSeriesChart([{label:'交流网损',values:periods.map(resultLoss)}],{unit:'MW',labels,ariaLabel:'各时段交流网损',selected:s().period||0}))+'</div>';
 const safety=c('全时域安全评估','<div class="result-safety-grid">'+resultMetric(resultPercent(summary.n1_relative_pass_rate??metrics.N1?.pass_rate_relative),'N−1 通过率','相对判据')+resultMetric(resultPercent(summary.n1_nonisland_pass_rate??metrics.N1?.pass_rate_relative_excl_island),'N−1 通过率','剔除辐射孤岛 · 相对判据')+resultMetric(resultPercent(summary.n1_strict_pass_rate??metrics.N1?.pass_rate_strict),'N−1 通过率','原始电压限值')+resultMetric(resultValue(summary.load_margin_min??metrics.I_SVS_lambda_cr_min,4),'最小负荷裕度 λ','连续潮流')+'</div>'+(!report?'<div class="result-section-actions">'+b('查看计算记录','result-tab','small','data-tab-id="process"')+b('查看母线电压','result-tab','small','data-tab-id="voltage"')+'</div>':''),'','mt');
 const periodRows=report?(r.scenarios?.length?r.scenarios.map(scenario=>resultPeriodSummary(r,{report:true,scenario})).join(''):resultPeriodSummary(r,{report:true})):resultPeriodSummary(r);
 return '<div class="result-operating-overview">'+header+kpis+stateCards+charts+periodRows+safety+'</div>';
}
function resultOperatingProcess(r=s().result,{report=false}={}){
 const summary=r.summary||{},v=r.validation||{},model=r.model||{},rows=r.iterations||[],labels=rows.map(x=>String(x.iter)),breakdown=Array.isArray(r.objective_breakdown)?r.objective_breakdown:[];
 const top='<div class="result-kpis">'+resultMetric(resultValue(summary.total_seconds??r.total_seconds,3),'计算用时 / 秒')+resultMetric(resultValue(summary.iterations??r.iteration_count??model.iterations,0),'迭代次数')+resultMetric(n(model.variables,0),'模型变量')+resultMetric(n(model.constraints,0),'约束数量')+'</div>';
 const objective=c('目标收敛',resultSeriesChart([{label:'目标值',values:rows.map(x=>x.obj)}],{labels,ariaLabel:'迭代目标收敛曲线',unit:'迭代目标值'}));
 const terms=c('目标分解',breakdown.length?P.table(['目标项','数值'],[...breakdown.map(x=>[h(x.name),resultValue(x.value,6)]),['合计',resultValue(r.objective,6)]]):list([['目标值',resultValue(r.objective,6)]]));
 const validation=c('原计算记录 · 约束检查',P.table(['检查项','数值','状态'],[
 ['有功平衡最大残差 / MW',resultValue(v.max_p_residual_MW,9),bd(v.max_p_residual_MW<=1e-4?'通过':'关注',v.max_p_residual_MW<=1e-4?'ok':'warn')],
 ['无功平衡最大残差 / Mvar',resultValue(v.max_q_residual_Mvar,9),bd(v.max_q_residual_Mvar<=1e-4?'通过':'关注',v.max_q_residual_Mvar<=1e-4?'ok':'warn')],
 ['热稳越限 / MVA',resultValue(v.max_thermal_violation_MVA,6),bd(v.max_thermal_violation_MVA<=1e-6?'通过':'关注',v.max_thermal_violation_MVA<=1e-6?'ok':'warn')],
 ['最大约束违约',Number.isFinite(v.max_constraint_violation)?v.max_constraint_violation.toExponential(3):'—',bd(v.diagnostic_feasible?'通过':'关注',v.diagnostic_feasible?'ok':'warn')],
 ['原始电压限值',v.original_voltage_limits_pass?'满足':'存在越限',bd(v.original_voltage_limits_pass?'通过':'关注',v.original_voltage_limits_pass?'ok':'warn')]
 ]),'','mt');
 const iterations=rows.length?'<details class="op-details result-iterations"'+(report?' open':'')+'><summary>迭代明细 · '+rows.length+' 条</summary>'+P.table(['迭代','目标值','原始残差','对偶残差','累计秒数'],rows.map(x=>[x.iter,resultValue(x.obj,6),Number.isFinite(x.inf_pr)?x.inf_pr.toExponential(3):'—',Number.isFinite(x.inf_du)?x.inf_du.toExponential(3):'—',resultValue(x.wall_s,3)]))+'</details>':'';
 const flowChecks=(r.scenarios||[]).flatMap(x=>x.periods||[]).map(x=>x.after?.flow_check).filter(Boolean),flowDifferences=flowChecks.map(x=>Math.abs(x.source_comparison_delta_mw)).filter(Number.isFinite),flowDifference=r.flow_validation?.max_loss_difference_mw??(flowDifferences.length?Math.max(...flowDifferences):null);
 const calculationBasis=r.flow_origin==='reconstructed_from_voltage'||flowChecks.length?'<details class="op-details result-calculation-basis"'+(report?' open':'')+'><summary>计算口径</summary><p>支路潮流按电压与网架参数计算。约束检查取自原计算记录。</p>'+P.table(['指标','数值'],[['网损复算最大差值 / MW',resultValue(flowDifference,6)]])+'</details>':'';
 return '<div class="result-process">'+top+'<div class="grid two mt">'+objective+terms+'</div>'+validation+calculationBasis+iterations+'</div>';
}
P.resultOverviewHTML=resultOperatingOverview;
P.resultProcessHTML=resultOperatingProcess;
function result(){
 const st=s(),r=st.result,tab=st.tabs.result,multi=isOperatingResult(r),parameter=isParameterResult(r);
 const tabItems=[['benchmark','运行概览'],['map','电气拓扑'],['generators','机组出力']];if(multi||parameter)tabItems.push(['voltage','母线电压']);tabItems.push(['matrix','线路状态'],['compare',multi&&!r.comparison_available?'时段对比':'前后对比'],['process','计算记录']);
 const tabs=P.tabs('result',tabItems);let body='';
 if(tab==='benchmark')body=multi?resultOperatingOverview(r):!P.resultCurrent()?P.empty(st.compiled?'运行方案待生成':'开始一个调度任务','',st.compiled?computationControl():b('开始建模','dm-open','primary')):P.benchmark.resultPageHTML();
 else if(tab==='map'||tab==='geography')body=resultMap(tab==='geography'?'geography':'topology');
 else if(tab==='matrix')body=switchMatrix();
 else if(tab==='generators')body=generatorChart();
 else if(tab==='voltage'&&(multi||parameter))body=voltageView();
 else if(tab==='compare')body=compare();
 else if(tab==='quality')body=qualityMetrics();
 else body=multi?resultOperatingProcess(r):(parameter?c('计算方式','<p class="op-parameter-method">固定拓扑交流状态计算，参数按当前需求修改。</p>'):'')+(P.workflow?.summaryHTML&&r?.origin==='verified'?P.workflow.summaryHTML(r):'')+processView();
 const pending=!r&&st.compiled&&tab!=='benchmark'?'<div class="op-nextbar"><span>运行方案待生成</span>'+computationControl()+'</div>':'';
 return headings('结果分析','',(r?b('导出运行报告','export-run','primary')+b('导出结果数据','export-result'):b('业务场景','nav','','data-target="history"')))+resultScopeBar()+(tab==='benchmark'||multi?'':sourceBadge())+tabs+pending+(tab==='process'?'':periodBar())+body;
}
function resultMap(mode){
 const st=s(),multi=isOperatingResult(),states=multi&&!st.result.comparison_available?[['after','当前方案']]:[['raw','原始断面'],['before','调整前'],['after','调整后']];
 const stateSelect='<select id="map-state" aria-label="电网状态">'+states.map(([key,label])=>'<option value="'+key+'" '+(st.mapState===key?'selected':'')+'>'+label+'</option>').join('')+'</select>';
 return '<div class="filter-row"><input id="map-search" placeholder="搜索 B175、L151、G1" value="'+h(st.selection||'')+'">'+b('定位','search-object','small')+stateSelect+Object.entries({nodes:'母线',lines:'支路',generators:'机组',violations:'越限',open:'开断'}).map(([k,v])=>'<label class="check-label small"><input type="checkbox" data-map-layer="'+k+'" '+(st.mapLayers[k]?'checked':'')+'>'+v+'</label>').join('')+'</div><div class="map-layout"><section>'+P.map(mode)+P.mapLegend()+'</section><aside class="map-side">'+c('对象信息',P.objectDetail())+(mode==='geography'?c('坐标接入',list([['当前坐标',st.coordinates.points.length+' / 905'],['底图坐标系','GCJ02'],['导入坐标系',h(st.coordinates.crs||'未提供')]])+b('导入地理坐标','data-tab','','data-tab-id="mapping"'),'','mt'):c('网络结构',list([['母线','905'],['支路','1,000'],['机组',String((P.resultGenerators?.()||P.case.generators).length)],['退出线路',String(P.period()?.open_branches?.length||0)]]),'','mt'))+'</aside></div>';
}
function branchLoading(p,i){
 const value=p?.after?.loading_ratio?.[i]??p?.line_loading_ratio?.[i];if(Number.isFinite(value))return value*100;
 const pct=p?.after?.loading_pct?.[i];if(Number.isFinite(pct))return pct;
 const a=p?.after,rate=p?.effective_rate_a_mva?.[i],line=P.case.branches[i],from=P.busIndex[line?.from],to=P.busIndex[line?.to];
 if(Number.isFinite(rate)&&rate>0&&[a?.pf?.[i],a?.qf?.[i],a?.pt?.[i],a?.qt?.[i],a?.vm?.[from],a?.vm?.[to]].every(Number.isFinite))return Math.max(Math.hypot(a.pf[i],a.qf[i])/a.vm[from],Math.hypot(a.pt[i],a.qt[i])/a.vm[to])/rate*100;
 return null;
}
function operatingLines(){
 const p=P.period(),r=s().result,after=p?.after||{},flow=Array.isArray(after.pf),loading=Array.isArray(after.loading_ratio)||Array.isArray(p?.line_loading_ratio)||Array.isArray(after.loading_pct)||Array.isArray(p?.effective_rate_a_mva),limits=Array.isArray(p?.effective_rate_a_mva),all=P.case.branches.slice().sort((a,z)=>(p.open_branches.includes(a.id)?0:1)-(p.open_branches.includes(z.id)?0:1));
 const head=['线路','起点','终点','状态'];if(flow)head.push('首端有功 MW','首端无功 Mvar','末端有功 MW');if(loading)head.push('负载率 %');if(limits)head.push('有效热稳限额 MVA');
 const rows=all.map(line=>{const i=P.branchIndex[line.id],open=p.open_branches.includes(line.id),cells=[objectButton(line.id),objectButton(line.from),objectButton(line.to),bd(open?'退出':'运行',open?'warn':'ok')];if(flow)cells.push(resultValue(after.pf[i],4),resultValue(after.qf?.[i],4),resultValue(after.pt?.[i],4));if(loading)cells.push(resultValue(branchLoading(p,i),3));if(limits)cells.push(p.effective_rate_a_mva[i]>0?resultValue(p.effective_rate_a_mva[i],4):'不限');return cells;});
 const strip='<div class="result-kpis result-kpis-three">'+resultMetric(String(all.length-p.open_branches.length),'运行线路')+resultMetric(String(p.open_branches.length),'退出线路')+resultMetric(resultPercent(p.state_validation?.max_loading_ratio??p.metrics?.line_loading_max??(loading?Math.max(...P.case.branches.map((line,i)=>branchLoading(p,i)).filter(Number.isFinite))/100:null)),'最大线路负载率',resultPeriodLabel(p))+'</div>';
 const matrixIds=Array.from(new Set(r.periods.flatMap(x=>x.open_branches||[])));
 const matrix=matrixIds.length?c('线路投退时序',P.table(['时段',...matrixIds.map(objectButton)],r.periods.map((x,i)=>['<button class="text-btn" data-period="'+i+'">'+resultPeriodLabel(x)+'</button>',...matrixIds.map(id=>bd(x.open_branches.includes(id)?'退出':'运行',x.open_branches.includes(id)?'warn':'ok'))])),'','mt'):'';
 return strip+c(flow?'线路潮流':'线路状态','<div class="result-scroll-table">'+P.table(head,rows)+'</div>',b('导出线路矩阵','export-matrix','small'),'mt')+matrix;
}
function switchMatrix(){const r=s().result;if(!r?.periods.length)return P.empty('暂无开断方案','先载入或计算结果。');if(isOperatingResult(r)||isParameterResult(r))return operatingLines();const all=Array.from(new Set([...r.periods.flatMap(p=>p.open_branches||[]),...(r.candidate_ids||[])]));if(!all.length)return P.empty('当前方案未启用线路切换','没有开断决策变量。');const pages=Math.ceil(all.length/30),page=Math.min(s().matrixPage||0,pages-1),ids=all.slice(page*30,page*30+30);return c('时段 × 线路',P.table(['时段',...ids.map(id=>objectButton(id))],r.periods.map((p,i)=>['<button class="text-btn" data-period="'+i+'">T'+p.t+'</button>',...ids.map(id=>'<span class="'+(p.open_branches.includes(id)?'off':'on')+'" style="display:block;padding:4px">'+(p.open_branches.includes(id)?'开':'合')+'</span>')]),'matrix')+'<div class="pagination">'+b('上一组','matrix-prev','small',page===0?'disabled':'')+'<span>'+(page+1)+' / '+pages+' · 共 '+all.length+' 条支路</span>'+b('下一组','matrix-next','small',page>=pages-1?'disabled':'')+'</div>',b('导出完整矩阵','export-matrix','small'))+'<p class="small muted mt">开断线路优先显示；支路按行号区分。</p>';}
function generatorChart(){
 const st=s(),r=st.result,p=P.period();if(!r?.periods.length)return P.empty('等待运行方案','',b('进入方案计算','nav','primary','data-target="solve"'));
 const generators=P.resultGenerators?.()||P.case.generators,genIndex=P.resultGenIndex?.()||P.genIndex,multi=isOperatingResult(r),hasBefore=!!p.before?.pg;
 const id=generators.some(x=>x.id===st.chartGen)?st.chartGen:'total',index=genIndex[id];
 const before=id==='total'?resultSum(p.before?.pg):p.before?.pg?.[index],after=id==='total'?resultSum(p.after?.pg):p.after?.pg?.[index],qg=id==='total'?resultSum(p.after?.qg):p.after?.qg?.[index];
 const all=generators.filter(g=>id==='total'||g.id===id),pages=Math.ceil(all.length/30),page=Math.min(st.generatorPage||0,pages-1),items=all.slice(page*30,page*30+30);
 const chart=multi?resultSeriesChart([{label:id==='total'?'总有功出力':id+' 有功出力',values:r.periods.map(x=>id==='total'?resultSum(x.after?.pg):x.after?.pg?.[index])}],{unit:'MW',labels:r.periods.map(resultPeriodLabel),selected:st.period||0,ariaLabel:'机组有功出力曲线'}):r.periods.length===1?P.barChart([['调整前',before],['调整后',after]]):P.lineChart(r.periods.map(x=>id==='total'?resultSum(x.before?.pg):x.before?.pg?.[index]),r.periods.map(x=>id==='total'?resultSum(x.after?.pg):x.after?.pg?.[index]),'MW');
 const metrics=multi&&!hasBefore?'<div class="result-kpis result-kpis-three mt">'+resultMetric(resultValue(after,6),'有功出力 / MW',resultPeriodLabel(p))+resultMetric(resultValue(qg,6),'无功出力 / Mvar',resultPeriodLabel(p))+resultMetric(String(id==='total'?generators.length:1),'机组数量')+'</div>':'<div class="grid three mt">'+P.metric(n(before,6),'调整前 / MW')+P.metric(n(after,6),'调整后 / MW')+P.metric(n(Number.isFinite(before)&&Number.isFinite(after)?after-before:null,6),'变化 / MW')+'</div>';
 const headers=multi&&!hasBefore?['机组','母线','有功 MW','无功 Mvar','状态']:['机组','母线','调整前 MW','调整后 MW','变化 MW'];
 const rows=items.map(g=>{const i=genIndex[g.id],a=p.before?.pg?.[i],z=p.after?.pg?.[i];return multi&&!hasBefore?[objectButton(g.id),objectButton(g.bus),n(z,6),n(p.after?.qg?.[i],6),bd(p.after?.gen_status?.[i]===0?'退出':'运行',p.after?.gen_status?.[i]===0?'warn':'ok')]:[objectButton(g.id),objectButton(g.bus),n(a,6),n(z,6),n(Number.isFinite(a)&&Number.isFinite(z)?z-a:null,6)];});
 return c('机组有功出力',P.select('chart-generator','机组',[['total','全部机组合计'],...generators.map(g=>[g.id,g.id+' · '+g.bus])],id)+metrics+'<div class="mt">'+chart+'</div>')+c('机组明细',P.table(headers,rows)+(pages>1?'<div class="pagination">'+b('上一页','generator-prev','small',page===0?'disabled':'')+'<span>'+(page+1)+' / '+pages+' · '+all.length+' 台机组</span>'+b('下一页','generator-next','small',page===pages-1?'disabled':'')+'</div>':''),'','mt');
}
function voltageView(){
 const r=s().result,p=P.period(),v=p.after?.vm||[],state=p.state_validation||{},buses=P.case.buses,parameter=isParameterResult(r),vmin=p.voltage_limits?.vmin||buses.map(x=>x.vmin),vmax=p.voltage_limits?.vmax||buses.map(x=>x.vmax),limitLabel=parameter?'当前电压限值':'原始电压限值';
 const high=!parameter&&Number.isFinite(state.voltage_upper_count)?state.voltage_upper_count:v.filter((x,i)=>x>vmax[i]+1e-6).length,low=!parameter&&Number.isFinite(state.voltage_lower_count)?state.voltage_lower_count:v.filter((x,i)=>x<vmin[i]-1e-6).length;
 const kpis='<div class="result-kpis">'+resultMetric(resultValue(state.Vmin??Math.min(...v),6),'最低电压 / p.u.')+resultMetric(resultValue(state.Vmax??Math.max(...v),6),'最高电压 / p.u.')+resultMetric(String(high),'电压高于上限',limitLabel)+resultMetric(String(low),'电压低于下限',limitLabel)+'</div>';
 const chart=c('母线电压分布',resultSeriesChart([{label:'电压幅值',values:v}],{unit:'p.u.',labels:buses.map(x=>x.id),ariaLabel:'905母线电压分布'}),'','mt');
 const rows=buses.map((bus,i)=>({bus,i,delta:Math.max(0,v[i]-vmax[i],vmin[i]-v[i])})).sort((a,z)=>z.delta-a.delta).map(({bus,i,delta})=>[objectButton(bus.id),n(bus.kv,0),resultValue(v[i],6),resultValue(p.after?.va?.[i],6),n(vmin[i],4)+' — '+n(vmax[i],4),bd(delta>1e-6?'越限':'正常',delta>1e-6?'warn':'ok')]);
 return kpis+chart+c('母线明细','<div class="result-scroll-table">'+P.table(['母线','电压等级 kV','电压 p.u.','相角 rad',parameter?'有效电压范围 p.u.':'原始电压范围 p.u.','状态'],rows)+'</div>',bd(buses.length+' 母线'),'mt');
}
function compare(){
 const r=s().result,p=P.period();if(!r?.periods.length)return P.empty('等待运行方案','',b('进入方案计算','nav','primary','data-target="solve"'));
 if(isOperatingResult(r)&&!r.comparison_available){
  const current=s().period||0,defaultIndex=current>0?current-1:r.periods.length-1,compareIndex=Number.isInteger(s().resultComparePeriod)&&s().resultComparePeriod>=0&&s().resultComparePeriod<r.periods.length?s().resultComparePeriod:defaultIndex,q=r.periods[compareIndex],labelA=resultPeriodLabel(q),labelB=resultPeriodLabel(p);
  const selector=P.select('result-compare-period','对照时段',r.periods.map((x,i)=>[String(i),resultPeriodLabel(x)]),String(compareIndex));
  const values=[['机组总出力 / MW',resultSum(q.after?.pg),resultSum(p.after?.pg)],['机组总无功 / Mvar',resultSum(q.after?.qg),resultSum(p.after?.qg)],['交流网损 / MW',resultLoss(q),resultLoss(p)],['最低电压 / p.u.',q.state_validation?.Vmin??Math.min(...q.after.vm),p.state_validation?.Vmin??Math.min(...p.after.vm)],['最高电压 / p.u.',q.state_validation?.Vmax??Math.max(...q.after.vm),p.state_validation?.Vmax??Math.max(...p.after.vm)],['退出线路数',q.open_branches.length,p.open_branches.length]];
  const rows=values.map(([label,a,z])=>[label,resultValue(a,6),resultValue(z,6),Number.isFinite(a)&&Number.isFinite(z)?resultValue(z-a,6):'—']);
  const genes=P.resultGenerators?.()||P.case.generators,index=P.resultGenIndex?.()||P.genIndex,changed=genes.map(g=>({g,i:index[g.id],change:p.after.pg[index[g.id]]-q.after.pg[index[g.id]]})).sort((a,z)=>Math.abs(z.change)-Math.abs(a.change));
  return c('时段对比','<div class="result-compare-head">'+selector+'<span>当前 '+labelB+' · '+h(resultScenarioLabel(r))+'</span></div>'+P.table(['指标',labelA,labelB,'变化'],rows))+c('机组出力变化','<div class="result-scroll-table">'+P.table(['机组','母线',labelA+' / MW',labelB+' / MW','变化 MW'],changed.map(({g,i,change})=>[objectButton(g.id),objectButton(g.bus),resultValue(q.after.pg[i],6),resultValue(p.after.pg[i],6),resultValue(change,6)]))+'</div>','','mt');
 }
 const before=p.before,after=p.after,average=values=>values?.length?values.reduce((a,z)=>a+Math.abs(z-1),0)/values.length:null;
 return '<div class="grid two">'+c('机组总出力 / MW',P.barChart([['调整前',resultSum(before?.pg)],['调整后',resultSum(after?.pg)]]))+c('交流网损 / MW',P.barChart([['调整前',p.recorded?.loss_no_opening_MW],['调整后',p.recorded?.loss_MW]]))+'</div>'+c('调整前后对比',P.table(['指标','调整前','调整后'],[['机组总出力 / MW',n(resultSum(before?.pg),6),n(resultSum(after?.pg),6)],['交流网损 / MW',n(p.recorded?.loss_no_opening_MW,6),n(p.recorded?.loss_MW,6)],['平均电压偏移 / p.u.',n(average(before?.vm),6),n(average(after?.vm),6)],['交流目标值',n(before?.objective,6),n(after?.objective,6)],['退出线路',(before?.branch_status?.flatMap((value,i)=>value===0?[objectButton('L'+(i+1))]:[]).join(' '))||'无',p.open_branches.map(objectButton).join(' ')||'无']]),'','mt');
}
function qualityMetrics(){const m=P.metrics(),r=s().result,p=P.period(),criterion=s().n1Criterion||'strict',label={strict:'严格判据',incremental:'增量判据',emergency:'紧急判据'};return '<div class="grid four">'+P.metric(n(m.voltageDeviation,5),'电压偏移 / p.u.','平均绝对偏移')+P.metric(m.high===undefined?'—':m.high+m.low,'电压越限母线','按原始文件限值')+P.metric(m.n1?n(m.n1[criterion]/m.n1.total*100)+'%':'—','N−1通过率',m.n1?label[criterion]+' · '+m.n1[criterion]+'/'+m.n1.total:'未校核')+P.metric(n(m.pg,2),'机组总出力 / MW',r?P.originText(r):'原始断面')+'</div><div class="grid two mt">'+c('N−1场景评估',P.select('n1-criterion','校核判据',Object.entries(label),criterion)+(m.n1?list([['故障范围',h(r.n1_scope||'结果指定故障集')],['故障场景',m.n1.total],['收敛场景',m.n1.converged],['通过场景',m.n1[criterion]],['未通过场景',m.n1.total-m.n1[criterion]]]):P.empty('未校核','等待独立安全校核结果。')))+c('其他质量指标',list([['电压范围',n(m.vmMin,4)+' — '+n(m.vmMax,4)+' p.u.'],['线路负载率',p?.after?.pf?'按返回的支路功率计算':r?'未返回支路功率':'按原始功率与额定值计算'],['静态电压稳定裕度',bd('待接入连续潮流')],['新能源消纳率',bd('数据不足')],['发电成本',bd('成本参数未提供')]]))+'</div>'+(m.n1?c('未通过场景',P.table(['故障元件','收敛','最大负载率 %','原因'],m.n1.details.filter(d=>!d[criterion]).slice(0,60).map(d=>[objectButton(d.element),d.converged?'是':'否',n(d.max_loading_pct,3),h(d.reason||'越限判据未通过')])),'','mt'):'');}
function processView(){return c('运行流程',P.flowOverview())+c('操作记录','<div class="timeline">'+s().audit.slice(0,60).map(a=>'<div><small>'+h(new Date(a.at).toLocaleString('zh-CN'))+'</small><b>'+h(a.action)+'</b><p class="small muted">'+h(a.detail)+'</p></div>').join('')+'</div>',b('导出记录','export-audit','small'),'mt');}
function data(){
 const views={snapshot:dataset,quality:dataQuality,services,mapping,features,theme};
 const state=s();
 if(!Object.hasOwn(views,state.tabs.data))state.tabs.data='snapshot';
 const tabs=P.tabs('data',[['snapshot','905断面'],['quality','数据质量'],['services','计算服务'],['mapping','坐标与测点'],['features','功能清单'],['theme','主题与宿主']]);
 return headings('数据与模型管理','905节点断面、计算接口与模型校核')+tabs+views[state.tabs.data]();
}
function dataset(){const st=s(),kind=st.tableKind,all=P.case[kind],query=st.tableQuery.toLowerCase(),rows=all.filter(x=>JSON.stringify(x.id+' '+(x.bus||'')+' '+(x.from||'')+' '+(x.to||'')).toLowerCase().includes(query)),pages=Math.max(1,Math.ceil(rows.length/40)),page=Math.min(st.tablePage,pages-1),items=rows.slice(page*40,page*40+40);let headers,values;if(kind==='buses'){headers=['母线','kV','PD MW','QD Mvar','VM p.u.','VA rad','限值'];values=items.map(x=>[objectButton(x.id),x.kv,n(x.pd,3),n(x.qd,3),n(x.vm,5),n(x.va,5),x.vmin+'—'+x.vmax]);}else if(kind==='generators'){headers=['机组','母线','PG MW','QG Mvar','P范围 MW','Q范围 Mvar','状态'];values=items.map(x=>[objectButton(x.id),objectButton(x.bus),n(x.pg,3),n(x.qg,3),x.pmin+'—'+x.pmax,n(x.qmin)+'—'+n(x.qmax),x.status===1?'在役':'停运']);}else{headers=['支路','首端','末端','高压侧kV','R / X p.u.','RATE_A 电流 A','电流负载率 %','属性'];values=items.map(x=>[objectButton(x.id),objectButton(x.from),objectButton(x.to),x.kv,x.r+' / '+x.x,x.rate,n(x.loading_pct,2),x.bridge?'桥':'网状']);}
return '<div class="grid four">'+P.metric(n(P.case.summary.pd_mw,3),'有功负荷 / MW','原始断面合计')+P.metric(n(P.case.summary.pg_mw,3),'机组有功 / MW','原始断面合计')+P.metric('B175','平衡节点','母线编号不连续')+P.metric('100','基准容量 / MVA','VA：rad')+'</div><div class="card mt"><div class="flex between wrap mb"><div><b>'+h(P.case.snapshot_name)+'</b><p class="small muted" style="margin:4px 0">数据时间 '+h(P.case.snapshot_time)+' · 单断面</p></div>'+b('导出统一数据JSON','export-case')+'</div><div class="filter-row"><select id="table-kind">'+[['buses','母线 905'],['generators','机组 237'],['branches','支路 1000']].map(([v,n])=>'<option value="'+v+'" '+(v===kind?'selected':'')+'>'+n+'</option>').join('')+'</select><input id="table-search" placeholder="筛选对象编号" value="'+h(st.tableQuery)+'">'+b('筛选','filter-data','small')+'</div>'+P.table(headers,values)+'<div class="pagination">'+b('上一页','table-prev','small',page===0?'disabled':'')+'<span>'+(page+1)+' / '+pages+' · '+rows.length+' 条</span>'+b('下一页','table-next','small',page>=pages-1?'disabled':'')+'</div></div>'+c('代表性断面选择','<div class="grid three">'+P.metric('1','可用原始断面')+P.metric('15 min','目标采样周期')+P.metric('待接入','连续断面序列')+'</div><p class="small muted mt">选取维度：负荷水平、机组出力、拓扑变化、电压越限和线路重载。</p>'+b('导入断面目录','import-snapshot-catalog'),'','mt');}
function dataQuality(){const issues=P.case.quality;return '<div class="grid four">'+P.metric('231','电压高于上限')+P.metric('2','电压低于下限')+P.metric('101','机组PG越界')+P.metric('5','零容量支路')+'</div><div class="grid two mt">'+issues.map(q=>c(h(q.label),'<div class="flex between"><strong class="large">'+(q.id==='renewable_missing'?'未提供':q.count)+'</strong>'+bd(q.severity==='warning'?'需关注':'数据特征',q.severity==='warning'?'warn':'info')+'</div><div class="flex wrap mt">'+q.objects.slice(0,15).map(objectButton).join(' ')+(q.objects.length>15?'<span class="small muted">等 '+q.count+' 项</span>':'')+'</div>',b('明细','quality-detail','small','data-id="'+q.id+'"'))).join('')+'</div>';}
function services(){return '<div class="services-grid">'+Object.entries(P.config).map(([id,x])=>'<section class="service-card"><div class="service-head"><b>'+h(x.label)+'</b>'+bd(x.baseUrl?'已配置':'接口预留',x.baseUrl?'info':'')+'</div>'+P.field('api-'+id+'-base','API基础地址',x.baseUrl,'url','placeholder="https://…"')+P.field('api-'+id+'-path','接口路径',x.path)+(x.kind==='chat'?P.field('api-'+id+'-model','模型标识',x.model):'')+P.field('api-'+id+'-key','API密钥（本次会话）','','password','autocomplete="off" placeholder="'+(P.keys[id]?'已填写，留空不变':'填写密钥')+'"')+(x.kind==='chat'?P.select('api-'+id+'-format','输出格式',[['json_object','JSON Object'],['prompt','提示词约束JSON']],x.format):'')+'<div class="flex between wrap mt"><span class="small muted">'+h(s().apiState[id]||'')+'</span><div class="flex">'+b('保存','save-api','small','data-service="'+id+'"')+b(x.kind==='chat'?'检查连接':'接口契约',x.kind==='chat'?'test-api':'api-contract','small','data-service="'+id+'"')+'</div></div></section>').join('')+'</div>';}
function mapping(){return '<div class="grid two">'+c('电网地理坐标','<p class="small muted">母线ID、经度、纬度、坐标系</p>'+list([['已导入',s().coordinates.points.length+' / 905'],['数据坐标系',h(s().coordinates.crs||'未提供')],['地图坐标系','GCJ02']])+'<div class="form-actions">'+b('下载坐标模板','coordinate-template')+b('导入坐标','import-coordinates','primary')+'</div>')+c('测点静态 / 动态数据','<p class="small muted">支持JSON或CSV预览，保留源字段。</p><div class="form-actions">'+b('导入测点表','import-telemetry')+b('读取课题2快照','fetch-telemetry')+'</div>'+(s().telemetry?'<div class="mt">'+bd(s().telemetry.rows?.length+' 条记录','info')+'<pre class="code">'+h(JSON.stringify(s().telemetry.rows.slice(0,5),null,2))+'</pre></div>':''))+'</div>'+c('测点 ↔ 节点映射','<div class="interface-flow"><div>源测点ID</div><span>→</span><div>母线 / 支路 / 机组ID</div><span>→</span><div>候选设备操作</div></div><div class="form-actions">'+b('下载映射模板','mapping-template')+b('导入映射表','import-mapping')+b('请求回写预览','writeback-preview')+'</div>'+(s().mapping?P.table(['测点','对象','状态'],s().mapping.slice(0,30).map(x=>[h(x.measurement_id),h(x.entity_id),P.entities[x.entity_id]?bd('有效对象','ok'):bd('对象不存在','block')])):'')+bd('实际测点转换与设备操作 · 接口预留'),'','mt');}
P.evaluationModeLabel=mode=>({
 '调度场景匹配（非独立模型能力评测）':'内置调度场景匹配',
 '规则判级测评':'平台规则判级',
 '模型API判级测评':'平台模型 API 判级'
}[mode]||mode);
function evaluation(){
 const report=s().evalReport, catalog=P.benchmark?.cases()||P.scenarios||[];
 const label=(row,index)=>{
   const scenario=catalog.find(item=>row.prompt ? item.prompt===row.prompt : item.id===row.id);
   if(scenario)return h(scenario.title);
   const id=String(row.id||'');
   return h(id && !/^(?:Q\d+|C\d+|(?:BAS|PRO)-[A-Z0-9-]+|\d+)$/i.test(id) ? id : '导入场景 '+(index+1));
 };
 const controls=P.select('eval-mode','校核方式',[['rules','规则判级'],['api','模型 API 判级']],'rules')
   +P.select('eval-service','平台调用的判级模型',Object.entries(P.serviceDefs).filter(([id])=>['primary','qwen','proopf','topic2Model'].includes(id)).map(([id,x])=>[id,x[0]]),s().apiProfile);
 const actions=b('载入内置场景','eval-scenarios')+b('导入 JSON / CSV','import-evaluation')
   +b('运行校核','run-evaluation','primary')+b('导出报告','export-evaluation','',!report?'disabled':'');
 const rows=s().evalCases.slice(0,20).map((x,i)=>[label(x,i),h(x.expected_level||'未标注'),h(x.prompt)]);
 const input=c('批量分级校核','<div class="grid two">'+controls+'</div><div class="form-actions">'+actions+'</div><p class="small muted mt">已载入 '
   +s().evalCases.length+' 项需求。按已标注的 L-Bas、L-Pro 级别核对平台的需求分级准确率。</p>'+P.table(['调度场景','标注级别','需求描述'],rows));
 if(!report)return input;
 const metrics=report.by_level.map(x=>P.metric(x.accuracy===null?'—':n(x.accuracy*100)+'%',x.level+' '+P.levels[x.level][1],x.correct+' / '+x.labelled+' 项已标注需求')).join('');
 const results=report.rows.map((r,i)=>[label(r,i),h(r.expected_level||'—'),h(r.predicted_level),
   r.correct===null?'未计入':r.correct?bd('一致','ok'):bd('不一致','warn'),r.hallucinations,r.unresolved_objects]);
 return input+c('分级校核结果','<div class="grid four">'+metrics+'</div><div class="mt">'
   +P.table(['调度场景','标注级别','识别级别','校核结果','缺少依据的识别项','未匹配对象'],results)+'</div>',bd(P.evaluationModeLabel(report.mode),'info'),'mt');
}
P.classificationResearch={view:evaluation};
const featureLabels=new Map([
 ['File16四道L-Pro题目及L-Bas显式参数示例','File16 四种基础 L-Pro 调度场景及 L-Bas 参数调整场景'],
 ['COPT目标、专属约束与参考答案','COPT 目标、场景约束与历史计算方案'],
 ['Q1—Q4 业务目标、约束与已验证方案','四种基础 L-Pro 场景的目标、约束与已验证方案'],
 ['业务题目与方案核验','调度需求与方案核验']
]);
P.dispatchFeatures=()=>P.features.filter(item=>item.audience!=='research' && item.module!=='M8 测评模式').map(item=>{
 const feature={...item};
 for(const key of ['name','detail'])if(featureLabels.has(feature[key]))feature[key]=featureLabels.get(feature[key]);
 return feature;
});
function features(){const items=P.dispatchFeatures().filter(x=>s().featureFilter==='all'||x.status===s().featureFilter);return '<div class="filter-row"><select id="feature-filter">'+[['all','全部功能'],['已实现','已实现'],['黑盒','黑盒'],['接口预留','接口预留'],['待开发','待开发']].map(([v,t])=>'<option value="'+v+'" '+(s().featureFilter===v?'selected':'')+'>'+t+'</option>').join('')+'</select>'+bd(items.length+' 项')+b('导出功能清单','export-features')+'</div>'+P.table(['模块','功能','状态','条件','入口'],items.map(x=>[h(x.module),h(x.name),bd(x.status,x.status==='已实现'?'ok':x.status==='黑盒'?'brand':''),h(x.detail||''),'<button class="text-btn" data-page="'+x.page+'">打开 →</button>']));}
function theme(){return '<div class="grid two">'+c('主题配置',P.field('theme-color','主色',getComputedStyle(document.documentElement).getPropertyValue('--brand').trim()||'#94070a','color')+P.select('theme-font','字体',['Microsoft YaHei','PingFang SC','Segoe UI'],'Microsoft YaHei')+'<div class="form-actions">'+b('应用主题','save-theme','primary')+b('恢复默认','reset-theme')+'</div>')+c('宿主平台对接',list([['嵌入方式','独立页面 / 同源容器'],['账号鉴权',bd('接口预留')],['主题参数','品牌色、字体、容器宽度'],['数据上下文','case_id、task_id、model_version']])+'<div class="form-actions">'+b('导出嵌入契约','export-host')+'</div>')+'</div>';}
P.views={home,request,model,math,check,solve,result,data};P.highlight=highlight;
})(window.PA);
