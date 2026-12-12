(function(P){
'use strict';
const s=P.state,$=P.el,h=P.h,b=P.btn;
function val(id,fallback=''){return $(id)?.value??fallback;}
function revisionGuard(rev){if(s.revision!==rev)throw Error('输入已更新，请重新提交');}
function requireDraft(){if(!s.draft)throw Error('请先解析调度需求');return s.draft;}
function parseCSV(text){const rows=[];let row=[],cell='',quoted=false;const raw=text.replace(/^\uFEFF/,'');for(let i=0;i<raw.length;i++){const c=raw[i];if(c==='"'){if(quoted&&raw[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}else if(c===','&&!quoted){row.push(cell);cell='';}else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&raw[i+1]==='\n')i++;row.push(cell);if(row.some(x=>x!==''))rows.push(row);cell='';row=[];}else cell+=c;}if(quoted)throw Error('CSV引号不闭合');row.push(cell);if(row.some(x=>x!==''))rows.push(row);if(!rows.length)return [];const headers=rows.shift().map(x=>x.trim());if(new Set(headers).size!==headers.length)throw Error('CSV包含重复字段');return rows.map(r=>Object.fromEntries(headers.map((k,i)=>[k,r[i]??''])));}
function readFile(accept,handler){const input=$('file-input');input.accept=accept;input.value='';input.onchange=async()=>{const f=input.files[0];if(!f)return;try{if(f.size>8e6)throw Error('文件不应超过8MB');const text=await f.text();await handler(text,f.name);}catch(e){P.toast(e.message);}finally{input.value='';input.onchange=null;}};input.click();}
function parseFile(text,name){return name.toLowerCase().endsWith('.csv')?parseCSV(text):JSON.parse(text);}
function dialog(title,content){$('dialog-content').innerHTML='<div class="card-head"><h3>'+h(title)+'</h3><button class="btn small" data-action="close-dialog">关闭</button></div>'+content;$('dialog').showModal();}
function context(){return {task_id:s.task.id,model_version:s.active,spec_hash:s.compiled?.spec_hash||null,case_id:'DALI905',data_sha256:P.case.sha256,spec:s.draft,result:s.result?{id:s.result.id,origin:s.result.origin,model_scope:s.result.model_scope,period_count:s.result.periods.length}:null};}
function updateConfig(){const draft=requireDraft();if(!$('base-model'))return;const x=P.clone(draft),oldT=x.R.periods;const types=[...document.querySelectorAll('[data-model-type]:checked')].map(e=>e.dataset.modelType);if(!types.length)throw Error('至少选择一种优化类型');x.omega.base_model=val('base-model');x.s.types=types;x.s.security=val('security');x.R.candidate_scope=val('candidate-scope');x.R.periods=Number(val('period-count'));x.R.step_minutes=Number(val('time-step'));x.R.solver=val('solver-selection');x.R.rate_zero_policy=val('zero-rate');x.R.b_convention=val('b-convention');x.s.objectives=[...document.querySelectorAll('[data-objective]:checked')].map(el=>({kind:el.dataset.objective,weight:Number(document.querySelector('[data-weight="'+el.dataset.objective+'"]').value)}));x.s.constraints=['max_open','switch_budget','ramp','min_hold'].filter(k=>val('constraint-'+k)!=='').map(k=>({kind:k,value:Number(val('constraint-'+k)),source:'用户配置'}));x.delta_pi.forEach((p,i)=>{if(document.querySelector('[data-patch-value="'+i+'"]')){const txt=document.querySelector('[data-patch-value="'+i+'"]').value;p.value=txt===''?null:Number(txt);p.operation=document.querySelector('[data-patch-op="'+i+'"]').value;}if(p.time_to===oldT)p.time_to=x.R.periods;});s.versionReason=val('version-reason','配置调整');if(JSON.stringify(x)!==JSON.stringify(draft)){P.invalidate('更新建模配置');s.draft=x;}return x;}
async function normalizeResponse(response,prompt){const x=response?.spec||response;if(!x||typeof x!=='object'||x.schema_version!=='2.0'||x.case_id!=='DALI905'||x.data_sha256!==P.case.sha256||!Array.isArray(x.conditions)||!Array.isArray(x.missing_information)||!Array.isArray(x.inference_chain))throw Error('模型输出不符合905规格格式');if(x.conditions.some(c=>typeof c?.text!=='string'||!Array.isArray(c.objects)))throw Error('条件字段格式不正确');x.prompt=prompt;for(const c of x.conditions)c.confirmed=false;const r=await P.api('/api/compile',{spec:x});return r.spec;}
async function analyze(mode){const prompt=val('request-prompt',s.prompt).trim(),profile=val('model-service',s.apiProfile);if(!prompt)throw Error('请输入调度需求');P.invalidate('更新调度需求');s.prompt=prompt;s.apiProfile=profile;const rev=s.revision;await P.run(mode==='api'?'正在调用模型API解析':'正在解析指令',async()=>{let draft;if(mode==='api'){const baseline=await P.api('/api/analyze',{prompt});const payload={task:'解析中文需求，输出905模型规格及L-Bas / L-Pro层级。所有条件confirmed=false。',prompt,case_context:{case_id:'DALI905',data_sha256:P.case.sha256,bus_ids:P.case.buses.map(x=>x.id),generator_ids:P.case.generators.map(x=>x.id),branch_ids:P.case.branches.map(x=>x.id),base_mva:100,angle_unit:'rad'},default_R:baseline.R};draft=await normalizeResponse(await P.llm(profile,payload,P.schema),prompt);}else draft=await P.api('/api/analyze',{prompt});revisionGuard(rev);s.draft=draft;s.analysisOrigin=mode==='api'?'模型API解析':'规则判级';s.active=null;P.log('需求解析完成',draft.level+' · '+draft.conditions.length+' 条条件');});}
async function compileModel(){if($('base-model'))updateConfig();const d=requireDraft();if(!P.confirmedConditions())throw Error('请先逐条确认需求条件');const rev=s.revision,spec=P.clone(d),reason=s.versionReason||'确认建模规格';await P.run('正在构建模型规格',async()=>{const compiled=await P.api('/api/compile',{spec});revisionGuard(rev);P.saveVersion(compiled,reason);s.page='math';P.toast('模型规格与方程已生成');});}
function requiredReview(){if(!s.compiled)throw Error('请先生成模型');return s.compiled;}
async function doValidation(){const c=requiredReview(),rev=s.revision;let complete=false;await P.run('正在运行模型检查',async()=>{const r=await P.api('/api/validate',{spec:c.spec});revisionGuard(rev);s.report=r;P.log('运行分层检查','阻断 '+r.counts.block+' / 关注 '+r.counts.warn);complete=true;});return complete;}
async function changeResultScope(scope){await P.run('正在载入运行结果',async()=>{await P.activateResultScope(scope);P.toast(scope==='operating'?'16 个运行时段已就绪':'当前模型结果已恢复');});}
async function loadArchive(){return changeResultScope('operating');}
async function solve(){const choice=val('solve-choice','COPT'),c=requiredReview();if(!s.confirmed)throw Error('请先确认当前数学模型');if(!s.report||s.report.spec_hash!==c.spec_hash)throw Error('请先运行当前版本的分层检查');if(s.report.counts.block)throw Error('存在阻断项，请先处理');const rev=s.revision,request={...context(),spec:c.spec,spec_hash:c.spec_hash,solver:choice};await P.run('正在提交COPT计算',async()=>{const upstream=await P.remote('solver',request);if(upstream.spec_hash!==c.spec_hash)throw Error('求解响应与当前模型不一致');const result=await P.api('/api/results/import',{result:upstream});result.origin='external';revisionGuard(rev);P.setResult(result);s.page=result.periods?.length?'result':'solve';s.tabs.result='compare';P.toast(result.status==='optimal'?'COPT计算完成':'计算已返回：'+result.status);});}
async function confirmAndValidate(){
 const c=requiredReview();
 if(!P.confirmedConditions())throw Error('请先确认全部调度条件');
 c.formulas.forEach(f=>s.reviews[f.id]='accept');s.confirmed=true;
 P.log('确认数学模型',s.active);s.page='check';s.tabs.check='rules';
 await doValidation();
}
async function resumeComputation(){
 if(s.busy)return;
 const c=s.compiled;
 if(!c){P.go('model','studio');return;}
 if(!P.confirmedConditions()||!P.conditions(c.spec).every(item=>item.confirmed===true)){P.go('request');return;}
 if(!s.confirmed||c.formulas.some(f=>s.reviews[f.id]!=='accept')){P.go('math');return;}
 const rev=s.revision,version=s.active;
 if(!s.report||s.report.spec_hash!==c.spec_hash){if(!await doValidation())return;}
 revisionGuard(rev);if(s.compiled!==c||s.active!==version)throw Error('模型已更新，请确认当前版本');
 if(s.report.counts.block){P.go('check');return;}
 s.page='solve';s.workflowProgress=null;P.render();
 if(P.benchmark.forSpec(c.spec)?.reference_result)await runVerified();
 else if(P.config.solver?.baseUrl)await solve();
}
async function confirmAndCompute(){
 if(s.busy)return;
 const c=requiredReview();
 if(!P.confirmedConditions()||!P.conditions(c.spec).every(item=>item.confirmed===true)){P.go('request');return;}
 c.formulas.forEach(f=>s.reviews[f.id]='accept');s.confirmed=true;
 P.log('确认数学模型',s.active);
 await resumeComputation();
}
async function restoreWorkspace(value){
 const compiled=value.draft?await P.api('/api/compile',{spec:value.draft}):null;
 P.restoreWork(value);
 if(compiled){
  const version=s.versions.find(v=>v.id===s.active&&v.hash===compiled.spec_hash);
  s.draft=P.clone(compiled.spec);
  if(version){s.compiled=compiled;version.spec=P.clone(compiled.spec);version.compiled=P.clone(compiled);}
  else P.saveVersion(compiled,'恢复模型');
  s.page='math';
 }else{s.active=null;s.page='model';s.tabs.model='studio';}
 P.render();P.toast(compiled?'模型已恢复，请确认后继续':'工作包已恢复');
}
function continueSolve(){
 const c=requiredReview();
 if(!s.confirmed)throw Error('请先确认数学模型');
 if(!s.report||s.report.spec_hash!==c.spec_hash)throw Error('请先校验当前模型');
 if(s.report.counts.block)throw Error('请先处理未通过的校验项');
 P.go('solve');
}
async function runVerified(){
 const readiness=P.workflow.canRun();if(!readiness.ok)throw Error(readiness.reason);
 const rev=s.revision,hash=s.compiled.spec_hash,version=s.active;
 s.workflowError='';s.workflowProgress=null;
 await P.run('正在复核运行方案',async()=>{
  try{
  const result=await P.workflow.runVerified({onProgress:progress=>{
   if(s.revision!==rev||s.active!==version)return;
   s.workflowProgress=P.clone(progress);s.busyText=progress.label;P.render();
  }});
  revisionGuard(rev);if(s.compiled?.spec_hash!==hash||s.active!==version)throw Error('当前模型已更新，请重新计算');
  P.setResult(result);s.benchmarkBrowseId=null;s.benchmarkResultId=result.question_id;s.page='result';s.tabs.result='benchmark';s.chartGen=result.question_id==='Q2'||P.isParameterResult?.(result)?'total':'G81';s.generatorPage=0;
  if(P.isParameterResult?.(result)){
   await P.activateResultScope('operating');
   revisionGuard(rev);if(s.compiled?.spec_hash!==hash||s.active!==version)throw Error('当前模型已更新，请重新计算');
  }
  P.toast('运行方案复核完成');
  }catch(error){if(s.revision===rev&&s.active===version)s.workflowError=error.message||'计算未完成';throw error;}
 });
}
function externalHorizonReport(r){
 const finiteArray=(values,count)=>Array.isArray(values)&&values.length===count&&values.every(Number.isFinite);
 const periods=r.periods.map((period,index)=>{
  const after=period.after;
  if(period.t!==index+1||!finiteArray(after?.vm,P.case.buses.length)||!finiteArray(after?.pg,P.case.generators.length)||!finiteArray(after?.pf,P.case.branches.length)||!finiteArray(after?.pt,P.case.branches.length))throw Error('4小时结果数据不完整，请重新获取当前模型结果');
  const min=Math.min(...after.vm),max=Math.max(...after.vm),bus=P.case.buses[after.vm.indexOf(min)].id;
  return {label:'T'+String(period.t).padStart(2,'0'),t:period.t,min,max,bus,generation:after.pg.reduce((sum,value)=>sum+value,0),loss:after.pf.reduce((sum,value,i)=>sum+value+after.pt[i],0),open:Array.isArray(period.open_branches)?period.open_branches:after.branch_status?.flatMap((value,i)=>value===0?[P.case.branches[i].id]:[])||[]};
 });
 const lowest=periods.reduce((best,period)=>period.min<best.min?period:best,periods[0]);
 const busName=id=>P.dispatch?.busLabel?.(id)||id;
 const energy=key=>periods.reduce((sum,period)=>sum+period[key]*r.period_minutes/60,0);
 const metric=(value,label,detail)=>'<div class="result-kpi"><span>'+P.h(label)+'</span><strong>'+P.h(value)+'</strong><small>'+P.h(detail)+'</small></div>';
 const metrics='<div class="result-kpis">'+metric(P.num(lowest.min,6),'最低运行点电压 / p.u.',lowest.label+' · '+busName(lowest.bus))+metric(P.num(energy('generation'),6),'4小时发电电量 / MWh','16个时段')+metric(P.num(energy('loss'),6),'4小时网损电量 / MWh','16个时段')+metric(P.num(r.objective,6),'目标值','全时域')+'</div>';
 const information=P.table(['项目','数值'],[['计算范围','4小时 · 16 × 15分钟'],['状态',P.h(r.status)],['求解器',P.h(r.executed_solver||r.solver)],['计算任务',P.h(r.computation_id||'—')]]);
 const headers=['时段','最低电压 p.u.','所在母线','最高电压 p.u.','机组总出力 MW','交流网损 MW','退出线路'];
 const rows=periods.map(period=>'<tr data-result-period="'+period.t+'"><td>'+period.label+'</td><td>'+P.num(period.min,6)+'</td><td>'+P.h(busName(period.bus))+'</td><td>'+P.num(period.max,6)+'</td><td>'+P.num(period.generation,6)+'</td><td>'+P.num(period.loss,6)+'</td><td>'+P.h(period.open.join('、')||'无')+'</td></tr>').join('');
 return '<section class="result-horizon-report"><h2>4小时运行结果</h2>'+metrics+information+'<h2>16时段运行总览</h2><table><thead><tr>'+headers.map(label=>'<th>'+label+'</th>').join('')+'</tr></thead><tbody>'+rows+'</tbody></table><p class="meta">各时段电压与出力取自对应运行状态；交流网损按支路两端有功之和统计。</p></section>';
}
function externalHorizonChecks(r){
 const checks=r.horizon_verification?.checks;
 return Array.isArray(checks)&&checks.length?P.table(['检查项','状态','内容'],checks.map(item=>[P.h(item.label||item.id),P.h({pass:'通过',warn:'关注',block:'未通过',not_run:'未执行'}[item.status]||item.status||'—'),P.h(item.detail||'')])):'';
}
function exportRun(){
 const r=s.result;if(!r)throw Error('请先完成方案计算');
 if(r.origin==='verified'&&!P.resultCurrent())throw Error('结果与当前模型不一致，请重新计算');
 const task=r.origin==='verified'?P.benchmark.forSpec(s.compiled?.spec):null,multi=P.isOperatingResult?.(r);
 const matchingModel=!multi&&s.compiled&&r.spec_hash===s.compiled.spec_hash&&r.model_version===s.active;
 const externalHorizon=!multi&&r.origin==='external'&&(r.periods?.length===16||s.compiled?.spec.R?.periods===16||r.dispatch_scope==='4h');
 if(externalHorizon&&(!matchingModel||s.compiled.spec.R?.periods!==16||r.periods?.length!==16||r.period_minutes!==15))throw Error('4小时结果与当前模型不一致，请重新计算');
 const title=P.h(externalHorizon?r.title||'4小时运行结果':r.title),stamp=P.h(new Date().toLocaleString('zh-CN'));
 const overview=multi?P.resultOverviewHTML(r,{report:true}):externalHorizon?externalHorizonReport(r):task?P.benchmark.referenceHTML(s.compiled.spec):'<h2>运行结果</h2>'+P.table(['项目','数值'],[['状态',P.h(r.status)],['目标值',P.num(r.objective,6)],['求解器',P.h(r.solver)]]);
 const checks=multi?P.resultProcessHTML(r,{report:true}):externalHorizon?externalHorizonChecks(r):P.workflow?.summaryHTML?.(r)||'';
 const equations=matchingModel?'<details><summary>数学模型</summary>'+P.mathHTML(s.compiled.objective,{label:'目标函数'})+s.compiled.formulas.map(f=>'<h3>'+P.h(f.name)+'</h3>'+P.mathHTML(f.expression,{label:f.name})).join('')+'</details>':'';
 const records=multi?'':'<details><summary>操作记录</summary>'+P.table(['时间','操作'],s.audit.slice().reverse().map(x=>[P.h(new Date(x.at).toLocaleString('zh-CN')),P.h(x.action)]))+'</details>';
 const css='*{box-sizing:border-box}body{max-width:1100px;margin:36px auto;padding:0 24px;color:#243746;font:16px/1.7 system-ui,"Microsoft YaHei",sans-serif;background:white}header{border-bottom:2px solid #94162a;padding-bottom:20px;margin-bottom:24px}h1{font-size:28px}h2{font-size:22px;margin-top:24px}h3{font-size:17px}table{border-collapse:collapse;width:100%;margin:12px 0}td,th{border-bottom:1px solid #e1e8ed;padding:10px;text-align:left}th{background:#f4f7f9}button,.bm-case-actions,.bm-result-nav{display:none}details{border:1px solid #dfe7ed;border-radius:8px;margin:16px 0;padding:14px}summary{font-weight:600;cursor:pointer}.bm-metrics,.bm-result-metrics{display:flex;flex-wrap:wrap;gap:12px}.bm-metric{flex:1;min-width:180px;padding:16px;border:1px solid #dde7ec;border-radius:10px}.bm-metric strong{display:block;font-size:25px}.bm-status{display:inline-block;margin:4px 8px 4px 0;padding:3px 10px;background:#edf5f5;border-radius:5px}.is-warn{background:#fff4df;color:#826333}.wf-check-row{display:flex;gap:14px;align-items:start;padding:9px 0}.wf-check-row strong{min-width:130px}math{max-width:100%;overflow-x:auto}.ad-math-rendered{overflow-x:auto;padding:16px 4px}.meta{color:#61717d}.bm-source-note,.bm-note{color:#61717d;font-size:14px}@media print{body{margin:0;max-width:none}details>*{display:block!important}summary{margin-bottom:10px}button{display:none}table,article{break-inside:avoid}}';
 const reportCSS='.grid,.result-kpis,.result-safety-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.card,.result-kpi{border:1px solid #dfe7ed;border-radius:10px;padding:18px;margin:12px 0}.result-kpi strong{display:block;font-size:26px}.result-kpi span,.result-kpi small{display:block;color:#61717d}.result-trend svg{width:100%;height:auto}.result-chart-grid{stroke:#e5ebef;stroke-width:1}.result-chart-current{stroke:#cbb6bd;stroke-dasharray:4 4}.result-chart-line{fill:none;stroke-width:2.5;stroke-linecap:round;stroke-linejoin:round}.result-trend text{font:12px sans-serif;fill:#61717d}.result-chart-legend{display:flex;gap:14px}.result-chart-legend i{display:inline-block;width:10px;height:10px;margin-right:6px;border-radius:50%}.result-state-strip dl{display:flex;flex-wrap:wrap;gap:12px 28px}.result-status-row{display:flex;gap:12px}.badge{display:inline-block;padding:3px 8px;border-radius:5px;background:#edf5f5}.badge.warn{background:#fff4df;color:#826333}.result-summary-head p{color:#61717d}.mt{margin-top:20px}@media print{svg,.card,.result-kpi{break-inside:avoid}button,select{display:none}}';
 const checkSection=checks?'<h2>'+(r.origin==='verified'?'本次复核记录':'计算记录')+'</h2>'+checks:'';
 const content='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+title+' · 运行报告</title><style>'+css+reportCSS+'</style></head><body><header><h1>'+title+'</h1><p class="meta">运行方式智能调整平台 V1.0 · '+P.h(multi?r.id:s.active||'结果')+' · '+stamp+'</p><p>'+P.h(P.resultSourceDescription(r))+'</p></header>'+overview+checkSection+equations+records+'</body></html>';
 P.download('运行报告-'+(r.question_id||r.id)+'-'+(multi?s.resultScenario||'BASE':s.active||'结果')+'.html',content,'text/html');
}

function saveAPI(id){if(!P.config[id])throw Error('服务不存在');P.saveConfig(id,{baseUrl:val('api-'+id+'-base'),path:val('api-'+id+'-path'),model:val('api-'+id+'-model'),apiKey:val('api-'+id+'-key'),format:val('api-'+id+'-format','json_object')});s.apiState[id]='配置已保存';P.toast('接口配置已保存');P.render();}
async function testAPI(id){saveAPI(id);const cfg=P.config[id];if(!cfg.model)throw Error('请填写模型标识');await P.run('正在测试'+cfg.label,async()=>{const r=await P.remote(id,{model:cfg.model,stream:false,max_tokens:32,messages:[{role:'user',content:'连接测试，仅返回 {"status":"ok"}'}]});if(!r?.choices?.[0]?.message?.content&&!r.output)throw Error('接口未返回模型消息');s.apiState[id]='连接成功';P.log('API连接测试',cfg.label+' 成功');P.toast('连接成功');});}
async function remoteReview(diagnose=false){const c=requiredReview(),id=val(diagnose?'diagnosis-service':'review-service',diagnose?'validator':'reviewer'),rev=s.revision;await P.run('正在请求专业复核',async()=>{const schema={type:'object',required:['spec_hash','findings'],properties:{spec_hash:{type:'string'},findings:{type:'array',items:{type:'object',required:['message','severity'],properties:{message:{type:'string'},severity:{enum:['info','warning','error']},suggestion:{type:'string'}}}}}};let r=P.config[id].kind==='chat'?await P.llm(id,{task:diagnose?'不可行诊断':'模型复核',...context(),code:c.code},schema):await P.remote(id,{task:diagnose?'diagnose_infeasibility':'review_model',...context()});revisionGuard(rev);if(r.spec_hash!==c.spec_hash||!Array.isArray(r.findings)||r.findings.some(x=>typeof x.message!=='string'||!['info','warning','error'].includes(x.severity)))throw Error('复核响应不符合当前模型格式');s.externalReports.push({label:P.config[id].label,version:s.active,spec_hash:c.spec_hash,response:r,at:new Date().toISOString()});P.log('接收模型复核',P.config[id].label);s.tabs.check='external';});}
function addPatch(){const d=requireDraft();dialog('新增参数修改','<div class="grid two">'+P.field('new-object','对象编号','B3')+P.select('new-field','参数',['PD','QD','VMIN','VMAX','PG','QG','PMIN','PMAX','QMIN','QMAX','GEN_STATUS','RATE_A','BR_R','BR_X','BR_STATUS'],'PD')+P.select('new-op','操作',[['set','设置'],['scale','乘以'],['offset','增量']],'set')+P.field('new-value','数值','','number','step="any"')+P.field('new-from','开始时段',1,'number')+P.field('new-to','结束时段',d.R.periods,'number')+'</div>'+P.field('new-source','修改说明 / 原文')+'<div class="form-actions">'+b('加入修改表','commit-patch','primary')+'</div>');}
async function commitPatch(){const d=requireDraft(),oid=val('new-object').trim().toUpperCase(),field=val('new-field'),text=val('new-source').trim();if(!P.entities[oid])throw Error('未找到对象 '+oid);if(!(field in P.entities[oid].raw))throw Error('对象不支持字段 '+field);if(val('new-value')===''||!text)throw Error('请填写数值和修改说明');const unit=field.startsWith('V')?'p.u.':field.startsWith('BR_')?(field==='BR_STATUS'?'binary':'p.u.'):field==='GEN_STATUS'?'binary':field.startsWith('Q')?'Mvar':field==='RATE_A'?'A':'MW';const next=P.clone(d),patch={id:'P'+Date.now().toString(36),entity_id:oid,field,operation:val('new-op'),value:Number(val('new-value')),direction:null,unit,time_from:Number(val('new-from')),time_to:Number(val('new-to')),source:text,requirement_id:'MANUAL'};next.delta_pi.push(patch);next.clarifications=(next.clarifications||'')+'\n'+text;await P.api('/api/compile',{spec:next});P.invalidate('手动添加参数修改');s.draft=next;$('dialog').close();P.render();}
function clarification(id,option,custom){const d=requireDraft(),m=d.missing_information.find(x=>x.patch_id===id),p=d.delta_pi.find(x=>x.id===id);if(!m||!p)throw Error('追问项已更新');let value,operation,label;if(custom){const text=val('custom-'+id);if(text==='')throw Error('请填写数值');value=Number(text);operation='set';label='设置为'+value;}else{const o=m.options[option];if(!o)throw Error('选项无效');({value,operation,label}=o);}if(!Number.isFinite(value))throw Error('请输入有限数值');const old=P.entities[p.entity_id].raw[p.field],after=operation==='scale'?old*value:value;if(p.direction==='decrease'&&after>old||p.direction==='increase'&&after<old)throw Error('数值与推断方向不一致');const source='人工确认：'+p.entity_id+' '+p.field+' '+label;P.invalidate('确认追问参数');p.operation=operation;p.value=value;p.source=source;d.clarifications=(d.clarifications||'')+'\n'+source;s.page='request';P.render();}
function downloadB64(name,base64,mime='application/zip'){const raw=atob(base64),bytes=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);const url=URL.createObjectURL(new Blob([bytes],{type:mime})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);}
async function batchEvaluate(){const mode=val('eval-mode','rules'),service=val('eval-service','primary'),cases=P.clone(s.evalCases);if(!cases.length)throw Error('请先载入或导入调度场景');await P.run('正在校核需求分级',async()=>{if(mode==='rules'){s.evalReport=await P.api('/api/evaluate',{cases});}else{if(cases.length>30)throw Error('模型 API 单次最多校核 30 项需求');const rows=[];for(let i=0;i<cases.length;i++){const q=cases[i];s.busyText='模型 API 校核 '+(i+1)+' / '+cases.length;P.render();try{const r=await P.llm(service,{task:'根据中文指令判定L-Bas / L-Pro并返回识别的对象，不生成结果',prompt:q.prompt,definitions:P.levels}, {type:'object',required:['level','objects'],properties:{level:{enum:['L-Bas','L-Pro']},objects:{type:'array',items:{type:'string'}}}});if(!P.levels[r.level]||!Array.isArray(r.objects))throw Error('判级结果格式不正确');const unknown=r.objects.filter(id=>!P.entities[id]);rows.push({id:q.id,prompt:q.prompt,expected_level:q.expected_level,predicted_level:r.level,correct:P.levels[q.expected_level]?q.expected_level===r.level:null,hallucinations:unknown.length,unresolved_objects:unknown.length,mode:'模型API'});}catch(e){rows.push({id:q.id,prompt:q.prompt,expected_level:q.expected_level,predicted_level:'调用失败',correct:P.levels[q.expected_level]?false:null,hallucinations:0,unresolved_objects:0,error:e.message});}}const by_level=Object.keys(P.levels).map(level=>{const a=rows.filter(x=>x.expected_level===level);return {level,labelled:a.length,correct:a.filter(x=>x.correct).length,accuracy:a.length?a.filter(x=>x.correct).length/a.length:null,hallucinations:a.reduce((n,x)=>n+x.hallucinations,0)};});s.evalReport={mode:'模型API判级测评',rows,by_level,total:rows.length,labelled:rows.filter(x=>x.correct!==null).length};}P.log('完成分级校核',s.evalReport.total+' 项 / '+P.evaluationModeLabel(s.evalReport.mode));});}
// Retain the research actions outside the dispatch UI event registry.
P.classificationResearch.actions={
'eval-scenarios':()=>{s.evalCases=P.scenarios.map(x=>({id:x.id,prompt:x.prompt,expected_level:x.level}));s.evalReport=null;P.render();},
'import-evaluation':()=>readFile('.json,.csv',async(text,name)=>{const x=parseFile(text,name),rows=Array.isArray(x)?x:x.cases;if(!Array.isArray(rows)||!rows.length||rows.length>300||rows.some(q=>typeof q.prompt!=='string'||q.prompt.length>40000))throw Error('请导入 1—300 项需求，每项须包含 prompt 文本（最多 40000 字符）。');s.evalCases=rows.map((r,i)=>({id:String(r.id||i+1),prompt:r.prompt,expected_level:r.expected_level||null}));s.evalReport=null;P.render();}),
'run-evaluation':batchEvaluate,
'export-evaluation':()=>{if(!s.evalReport)throw Error('请先运行分级校核');P.download('905分级校核报告.json',s.evalReport);},
};
const acts={
'nav':el=>P.go(el.dataset.target),
'new-task':()=>{if(!confirm('新建任务会清空当前未导出的工作内容。是否继续？'))return;P.invalidate('新建任务');s.task={id:'TASK-'+Date.now().toString(36),name:'905节点方式调整'};s.prompt=(P.scenarios.find(x=>x.id==='Q1')||P.scenarios[0]).prompt;s.draft=null;s.versions=[];s.active=null;s.result=null;s.page='request';P.render();},
'save-name':()=>{const name=val('task-name').trim();if(!name)throw Error('任务名称不能为空');s.task.name=name;P.log('更新任务名称',name);P.render();},
'save-work':()=>{P.saveWork();P.toast('工作包已保存在当前浏览器');},
'restore-work':async()=>{const raw=localStorage.getItem('platform-a-workspace-v6');if(!raw)throw Error('没有已保存工作包');await restoreWorkspace(JSON.parse(raw));},
'export-work':()=>P.download('905工作包.json',P.saveWork()),
'scenario':el=>{const c=P.scenarios.find(x=>x.id===el.dataset.id);P.invalidate('选择905场景',c.id);s.prompt=c.prompt;s.draft=null;s.active=null;s.analysisOrigin='';P.render();},
'analyze-rule':()=>analyze('rule'),'analyze-api':()=>analyze('api'),
'confirm-conditions':()=>{P.conditions(requireDraft()).forEach(x=>x.confirmed=true);P.log('确认全部条件');P.render();},
'select-level':el=>{const d=requireDraft();P.invalidate('手动选择层级');d.level=el.dataset.level;s.analysisOrigin='手动选择';P.render();},
'clarify':el=>clarification(el.dataset.id,Number(el.dataset.option),false),
'clarify-custom':el=>clarification(el.dataset.id,0,true),
'save-model':async()=>{updateConfig();await P.api('/api/compile',{spec:s.draft});P.toast('模型配置已保存');P.render();},
'compile-model':compileModel,
'add-patch':addPatch,'commit-patch':commitPatch,
'remove-patch':el=>{const d=requireDraft();P.invalidate('删除参数修改');d.delta_pi.splice(Number(el.dataset.index),1);P.render();},
'activate-version':el=>{P.chooseVersion(el.dataset.id);P.render();},
'review-equation':el=>{s.reviews[el.dataset.id]=el.dataset.value;s.confirmed=false;P.render();},
'approve-all':()=>{requiredReview().formulas.forEach(f=>s.reviews[f.id]='accept');s.confirmed=false;P.render();},
'confirm-version':()=>{const c=requiredReview();if(c.formulas.some(f=>s.reviews[f.id]!=='accept'))throw Error('请先确认全部方程');if(!P.confirmedConditions())throw Error('需求条件尚未确认');s.confirmed=true;P.log('确认数学模型',s.active);P.toast('当前版本已确认');P.render();},
'focus-patch':el=>{const i=Number(el.dataset.index),p=requiredReview().spec.delta_pi[i];s.focusPatch=i;s.focusFormula=p.entity_id.startsWith('G')?'GEN-P':p.entity_id.startsWith('L')?'BRANCH':'BAL-P';P.render();$('formula-'+s.focusFormula)?.scrollIntoView({block:'center',behavior:'smooth'});},
'export-spec':()=>P.download('905-model-spec.json',requiredReview().spec),
'export-code':()=>P.download('build_model.py',requiredReview().code,'text/x-python'),
'export-model-package':()=>P.run('正在导出模型包',async()=>{const r=await P.api('/api/model/package',{spec:requiredReview().spec});downloadB64(r.filename,r.content_base64);}),
'validate':doValidation,
'confirm-and-validate':confirmAndValidate,'confirm-and-compute':confirmAndCompute,'resume-computation':resumeComputation,'continue-solve':continueSolve,'run-verified':runVerified,'export-run':exportRun,
'build-check':()=>{const c=requiredReview(),rev=s.revision;return P.run('正在构建模型结构',async()=>{const result=await P.api('/api/build',{spec:c.spec});revisionGuard(rev);s.build=result;if(result.status==='built'&&s.report){const row=s.report.rows.find(x=>x.title==='求解器构建检查');if(row){row.status='pass';row.title='模型构建检查通过';row.detail=result.variables+' 个变量 / '+result.constraints+' 条约束';s.report.counts.not_run--;s.report.counts.pass++;}}P.log('模型构建检查',result.status==='built'?result.variables+' 变量 / '+result.constraints+' 约束':result.reason);P.toast(result.status==='built'?'模型结构已构建':'该模型由外部求解服务构建');});},
'filter-rules':el=>{s.checkFilter=el.dataset.filter;P.render();},
'diagnose-remote':()=>remoteReview(true),'remote-review':()=>remoteReview(false),
'solve':solve,'load-archive':loadArchive,'result-scope':el=>changeResultScope(el.dataset.scope),
'import-result':()=>readFile('.json',async text=>{const input=JSON.parse(text);await P.run('正在导入结果',async()=>{const r=await P.api('/api/results/import',{result:input});P.setResult(r);s.page='result';});}),
'generator-prev':()=>{s.generatorPage=Math.max(0,(s.generatorPage||0)-1);P.render();},
'generator-next':()=>{s.generatorPage=(s.generatorPage||0)+1;P.render();},
'matrix-prev':()=>{s.matrixPage=Math.max(0,(s.matrixPage||0)-1);P.render();},
'matrix-next':()=>{s.matrixPage=(s.matrixPage||0)+1;P.render();},
'export-matrix':()=>{const r=s.result;if(!r)throw Error('没有结果');const ids=Array.from(new Set([...(r.candidate_ids||[]),...r.periods.flatMap(p=>p.open_branches||[])]));const rows=[['period',...ids],...r.periods.map(p=>['T'+p.t,...ids.map(id=>p.open_branches.includes(id)?0:1)])];P.download('905开断矩阵.csv','\uFEFF'+rows.map(r=>r.join(',')).join('\r\n'),'text/csv');},
'export-result':()=>{if(!s.result)throw Error('没有结果');if(s.result.origin==='verified'&&!P.resultCurrent())throw Error('结果与当前模型不一致，请重新计算');P.download('905结果-'+s.result.id+'.json',s.result);},
'locate':el=>{s.selection=el.dataset.id;s.tabs.result='map';s.page='result';s.mapTransform={scale:1,x:0,y:0};P.render();},
'search-object':()=>{const id=val('map-search').trim().toUpperCase();if(!(P.resultEntity?.(id)||(!P.isOperatingResult?.(s.result)&&P.entities[id])))throw Error('未找到对象 '+id);s.selection=id;s.mapTransform={scale:1,x:0,y:0};P.render();},
'object-model':el=>{const id=el.dataset.id;s.prompt+=(s.prompt?'\n':'')+'请调整'+id+'的运行参数，具体参数和数值待确认。';P.invalidate('从网架添加建模对象');s.draft=null;s.page='request';P.render();},
'return-current-result':async()=>{s.benchmarkBrowseId=null;if(P.modelResultCurrent())await P.activateResultScope('model');P.go('result','benchmark');},
'result-tab':el=>{s.benchmarkBrowseId=null;P.go('result',el.dataset.tabId);},
'data-tab':el=>P.go('data',el.dataset.tabId),
'export-audit':()=>P.download('905任务过程.json',s.audit),
'filter-data':()=>{s.tableQuery=val('table-search');s.tablePage=0;P.render();},
'table-prev':()=>{s.tablePage=Math.max(0,s.tablePage-1);P.render();},
'table-next':()=>{s.tablePage++;P.render();},
'quality-detail':el=>{const q=P.case.quality.find(x=>x.id===el.dataset.id);dialog(q.label,P.table(['对象','原始记录'],q.objects.map(id=>['<button class="text-btn" data-action="dialog-locate" data-id="'+id+'">'+id+'</button>','<pre>'+h(JSON.stringify(P.entities[id].raw,null,2))+'</pre>'])));},
'dialog-locate':el=>{$('dialog').close();acts.locate(el);},
'close-dialog':()=>$('dialog').close(),
'export-case':()=>P.download('case905.json',P.case),
'save-api':el=>saveAPI(el.dataset.service),'test-api':el=>testAPI(el.dataset.service),
'api-contract':el=>{const id=el.dataset.service;dialog(P.config[id].label+'接口契约','<p>JSON / POST</p><pre class="code">'+h(JSON.stringify({request:{...context(),payload:{}},response:{task_id:s.task.id,spec_hash:s.compiled?.spec_hash||'当前模型指纹',status:'ok',data:{}}},null,2))+'</pre>'+b('导出接口契约','download-contract','','data-service="'+id+'"'));},
'download-contract':el=>P.download(el.dataset.service+'-contract.json',{service:el.dataset.service,request:context(),schema_version:'2.0'}),
'coordinate-template':()=>P.download('905地理坐标模板.json',{crs:'GCJ02',points:[{id:'B175',lon:null,lat:null}]}),
'import-coordinates':()=>readFile('.json,.csv',async(text,name)=>{let x=parseFile(text,name);if(Array.isArray(x)){const crs=x[0]?.crs;if(!crs||x.some(p=>p.crs!==crs||!String(p.lon??'').trim()||!String(p.lat??'').trim()))throw Error('CSV需有一致坐标系和完整经纬度');x={crs,points:x.map(p=>({id:p.id,lon:Number(p.lon),lat:Number(p.lat)}))};}const r=await P.api('/api/coordinates',x);s.coordinates=r;P.log('导入地理坐标',r.count+' / 905 · '+r.crs);P.render();P.toast('坐标已导入'+(r.crs!=='GCJ02'?'；当前底图为GCJ02，未混用坐标系':''));}),
'import-telemetry':()=>readFile('.json,.csv',async(text,name)=>{const x=parseFile(text,name),rows=Array.isArray(x)?x:x.rows;if(!Array.isArray(rows)||rows.length>50000)throw Error('测点表应包含记录数组，最多50000行');s.telemetry={name,rows};P.log('导入测点表',rows.length+' 行');P.render();}),
'fetch-telemetry':()=>P.run('正在读取课题2快照',async()=>{const r=await P.remote('topic2Data',{case_id:'DALI905',snapshot:P.case.snapshot_time});if(!Array.isArray(r.rows))throw Error('快照需要rows记录数组');s.telemetry={name:'课题2快照',rows:r.rows};P.log('收到课题2快照',r.rows.length+' 行');}),
'mapping-template':()=>P.download('测点映射模板.csv','measurement_id,entity_id,field,unit\nV_B175,B175,VM,p.u.\n','text/csv'),
'import-mapping':()=>readFile('.json,.csv',async(text,name)=>{const x=parseFile(text,name),rows=Array.isArray(x)?x:x.rows;if(!Array.isArray(rows)||rows.some(r=>typeof r.measurement_id!=='string'||typeof r.entity_id!=='string'))throw Error('映射表须包含measurement_id和entity_id');s.mapping=rows;P.log('导入映射表',rows.length+' 行');P.render();}),
'writeback-preview':()=>P.run('正在请求测点回写预览',async()=>{if(!s.mapping||!s.result)throw Error('先导入映射表并载入方案');if(s.mapping.some(m=>!P.entities[m.entity_id]))throw Error('映射中存在未知对象');const r=await P.remote('writeback',{mode:'preview',execute:false,...context(),mapping:s.mapping,plan:s.result});dialog('测点回写预览','<pre class="code">'+h(JSON.stringify(r,null,2))+'</pre>');}),
'export-features':()=>P.download('功能清单.json',P.dispatchFeatures()),
'export-groups':()=>P.download('905分组预览.json',{type:'grouping_preview',voltage_groups:P.case.summary.voltage_levels.map(k=>({kv:k,members:P.case.buses.filter(b=>b.kv===k).map(b=>b.id)})),time_groups:Array.from({length:4},(_,i)=>({id:i+1,periods:Array.from({length:4},(_,j)=>i*4+j+1)}))}),
'export-cmdp':()=>P.download('CMDP接口规格.json',{status:'待开发',case_id:'DALI905',state:['network_state','demand','generator_state'],action:['line_switching','generator_dispatch'],reward:'risk_and_objective_mapping',transition:null,constraints:'from_confirmed_spec'}),
'export-host':()=>P.download('宿主平台嵌入契约.json',{platform:'运行方式智能调整平台 V1.0',version:'1.14.0',display_version:'V1.0',embedding:'same-origin',theme:{brand:'#94070a',font:'Microsoft YaHei'},context_fields:['case_id','task_id','model_version'],authentication:'待对接'}),
'save-theme':()=>{const brand=val('theme-color'),font=val('theme-font');if(!/^#[0-9a-f]{6}$/i.test(brand))throw Error('颜色无效');document.documentElement.style.setProperty('--brand',brand);document.documentElement.style.setProperty('--font',font+',sans-serif');localStorage.setItem('platform-a-theme',JSON.stringify({brand,font}));P.toast('主题已应用');},
'reset-theme':()=>{localStorage.removeItem('platform-a-theme');document.documentElement.style.removeProperty('--brand');document.documentElement.style.removeProperty('--font');P.render();},
'import-snapshot-catalog':()=>readFile('.json,.csv',async(text,name)=>{const x=parseFile(text,name),rows=Array.isArray(x)?x:x.snapshots;if(!Array.isArray(rows)||rows.some(r=>typeof r.timestamp!=='string'))throw Error('断面目录需包含timestamp');dialog('断面目录预览',P.table(['时间','文件'],rows.slice(0,80).map(r=>[h(r.timestamp),h(r.file||r.name||'')] ))+P.badge('待接入连续断面读取器'));})
};
P.actions=acts;
document.addEventListener('click',e=>{const page=e.target.closest('[data-page]');if(page){if(s.busy)return;P.go(page.dataset.page);return;}const tab=e.target.closest('[data-tab]');if(tab){if(s.busy)return;s.tabs[tab.dataset.tabPage]=tab.dataset.tab;P.render();return;}const period=e.target.closest('[data-period]');if(period){try{P.selectResultPeriod(Number(period.dataset.period));P.render();}catch(error){P.toast(error.message);}return;}const el=e.target.closest('[data-action]');if(!el||el.disabled)return;const fn=acts[el.dataset.action];if(!fn)return;Promise.resolve().then(()=>fn(el)).catch(e=>P.toast(e.message||'操作失败'));});
document.addEventListener('change',e=>{const el=e.target;if(el.dataset.condition!==undefined){const d=requireDraft();d.conditions[Number(el.dataset.condition)].confirmed=el.checked;s.confirmed=false;P.render();}else if(el.id==='model-service')s.apiProfile=el.value;else if(el.dataset.objective){const weight=document.querySelector('[data-weight="'+el.dataset.objective+'"]');if(weight)weight.disabled=!el.checked;}else if(el.id==='map-state'){s.mapState=s.result?el.value:'raw';if(!s.result&&el.value!=='raw')P.toast('尚无求解结果，当前展示原始断面');P.render();}else if(el.dataset.mapLayer){s.mapLayers[el.dataset.mapLayer]=el.checked;P.render();}else if(el.id==='result-scenario'){try{P.selectResultScenario(el.value);P.render();}catch(error){P.toast(error.message);}}else if(el.id==='result-compare-period'){s.resultComparePeriod=Number(el.value);P.render();}else if(el.id==='result-line-query'){s.resultLineQuery=el.value;s.resultLinePage=0;P.render();}else if(el.id==='result-bus-query'){s.resultBusQuery=el.value;s.resultBusPage=0;P.render();}else if(el.id==='chart-generator'){s.chartGen=el.value;s.generatorPage=0;P.render();}else if(el.id==='n1-criterion'){s.n1Criterion=el.value;P.render();}else if(el.id==='table-kind'){s.tableKind=el.value;s.tablePage=0;P.render();}else if(el.id==='feature-filter'){s.featureFilter=el.value;P.render();}});
document.addEventListener('input',e=>{const el=e.target;if(el.id==='request-prompt'){s.prompt=el.value;if(s.draft||s.compiled||['computed','external','verified'].includes(s.result?.origin)){P.invalidate('编辑自然语言需求');s.draft=null;s.active=null;}else s.revision++;}else if(s.page==='model'&&s.tabs.model==='model'&&(el.matches('[data-patch-value],[data-weight]')||['period-count','version-reason'].includes(el.id)||el.id.startsWith('constraint-'))){try{updateConfig();}catch{P.invalidate('模型配置正在修改');}}});
document.addEventListener('change',e=>{const el=e.target;if(s.page==='model'&&s.tabs.model==='model'&&(el.matches('[data-model-type],[data-objective],[data-patch-op]')||['base-model','candidate-scope','security','time-step','solver-selection','zero-rate','b-convention'].includes(el.id))){try{updateConfig();}catch(err){P.toast(err.message);}}});
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.id==='map-search'){e.preventDefault();try{acts['search-object']();}catch(err){P.toast(err.message);}}if(e.key==='Enter'&&e.target.id==='table-search'){e.preventDefault();acts['filter-data']();}});
$('settings-shortcut').addEventListener('click',()=>P.go('data','services'));
P.bindViews=()=>{};
P.init();
})(window.PA);
