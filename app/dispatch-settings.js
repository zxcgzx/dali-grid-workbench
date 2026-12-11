/* Focused model configuration and system data pages. */
(function (P) {
  'use strict';
  const h=P.h, s=P.state, DATA=P.systemData, MODEL_KEY='dali-model-provider-v1';
  const locked=()=>s.busy||P.dispatch?.isAutoRunning?.();
  let selected='builtin', editing=null, modelNotice='';
  try {if(localStorage.getItem(MODEL_KEY)==='external')selected='external';}catch{}
  const modelCurrent=()=>({id:selected,label:selected==='external'?(P.config.primary.model||'接口模型'):'内置调度模型'});
  const existingAPI=P.api;

  function connection(value,{model=false}={}) {
    const config={baseUrl:String(value.baseUrl||'').trim(),path:String(value.path||'').trim(),model:String(value.model||'').trim(),apiKey:String(value.apiKey||'').trim(),format:value.format==='prompt'?'prompt':'json_object'};
    let url;try {url=new URL(config.baseUrl);}catch {throw Error('请填写完整的 API 地址。');}
    if(!['https:','http:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw Error('API 地址不能包含账号、查询参数或片段。');
    if(!config.path.startsWith('/')||config.path.startsWith('//')||/[?#\\\s]/.test(config.path)||config.path.includes('..'))throw Error('接口路径应以 / 开头，且不能包含查询参数或上级目录。');
    if(model&&!config.model)throw Error('请填写要调用的模型名称。');
    if(/[\r\n]/.test(config.apiKey))throw Error('API 密钥格式不正确。');
    return config;
  }
  function saveModel(value) {
    if(locked())throw Error('请先完成或停止当前任务。');
    if(!['builtin','external'].includes(value.id))throw Error('该模型暂不可用。');
    if(value.id==='external')P.saveConfig('primary',connection(value,{model:true}));
    selected=value.id;s.apiProfile='primary';
    try {localStorage.setItem(MODEL_KEY,selected);modelNotice='模型配置已保存，后续需求将使用此模型。';}
    catch {modelNotice='模型配置已在当前会话生效。';}
    editing=null;P.log('选择建模模型',modelCurrent().label);return modelCurrent();
  }
  async function externalDraft(prompt,requestOptions) {
    connection(P.config.primary,{model:true});
    const default_R=P.clone(P.benchmark.task('BAS-LOAD').spec.R);
    const result=await P.llm('primary',{task:'解析调度需求，返回符合当前规格的模型。只允许 L-Bas 与 L-Pro；条件 confirmed=false，不生成计算结果。',prompt,
      case_context:{case_id:'DALI905',data_sha256:P.case.sha256,bus_ids:P.case.buses.map(item=>item.id),generator_ids:P.case.generators.map(item=>item.id),branch_ids:P.case.branches.map(item=>item.id),angle_unit:'rad'},default_R},P.schema,requestOptions);
    if(requestOptions?.signal?.aborted)throw new DOMException('请求已取消','AbortError');
    const value=P.modelContract?P.modelContract.draft(result):P.clone(result?.spec??result);
    if(!value||value.schema_version!=='2.0')throw Error('模型返回的规格版本不匹配，请使用当前模型规格。');
    if(value.case_id!=='DALI905'||value.data_sha256!==P.case.sha256)throw Error('模型返回的系统数据与当前任务不匹配，请重新生成。');
    if(!['L-Bas','L-Pro'].includes(value.level))throw Error('建模服务返回的类型与当前版本不兼容。当前仅支持 L-Bas / L-Pro。');
    if(!Array.isArray(value.conditions)||!Array.isArray(value.missing_information)||!Array.isArray(value.inference_chain)||
      value.conditions.some(item=>typeof item?.text!=='string'||!Array.isArray(item.objects)))throw Error('模型返回的条件或规格结构不完整，请重新生成。');
    if(value.conditions.some(item=>item.objects.some(id=>!Object.hasOwn(P.entities,id))))throw Error('模型返回了不属于当前系统的对象，请检查设备编号。');
    value.prompt=String(prompt);value.conditions.forEach(item=>{item.confirmed=false;});
    const compiled=await existingAPI('/api/compile',{spec:value},180000,requestOptions);
    if(!compiled?.spec||!compiled.spec_hash)throw Error('模型返回内容未通过规格检查。');
    return compiled.spec;
  }
  P.api=async(path,body,...args)=>path==='/api/analyze'&&selected==='external'&&!body?.base_spec?externalDraft(body?.prompt,args[1]):existingAPI(path,body,...args);
  P.modelSettings={current:modelCurrent,save:saveModel,validateConnection:connection};

  const button=(label,action,primary=false,disabled=false,extra='')=>'<button type="button" class="btn'+(primary?' primary':'')+'" data-action="'+action+'"'+(disabled||locked()?' disabled':'')+extra+'>'+h(label)+'</button>';
  const heading=(title,description)=>'<header class="sc-page-head"><div><h2>'+h(title)+'</h2><p>'+h(description)+'</p></div>'+button('返回调度工作台','settings-back')+'</header>';
  const field=(id,label,value='',type='text',extra='')=>P.field(id,label,value,type,extra);
  function draft() {return editing||(editing={id:selected,...P.config.primary,apiKey:''});}
  function captureModel() {
    const value=draft();
    for(const [key,id] of [['baseUrl','sc-model-base'],['path','sc-model-path'],['model','sc-model-name'],['apiKey','sc-model-key'],['format','sc-model-format']]) {
      const input=P.el(id);if(input)value[key]=input.value;
    }
    return value;
  }
  function modelView() {
    const value=draft();
    const providers=[['builtin','内置调度模型','自动识别业务场景，生成 L-Bas / L-Pro 模型。'],['external','接口模型','调用你配置的模型服务。'],['test','试验模型','暂不可用']];
    const options=providers.map(([id,label,detail])=>'<label class="sc-provider'+(value.id===id?' is-selected':'')+(id==='test'?' is-disabled':'')+'"><input type="radio" name="sc-provider" value="'+id+'"'+(value.id===id?' checked':'')+(id==='test'||locked()?' disabled':'')+'><span><strong>'+label+'</strong><small>'+detail+'</small></span>'+(id==='test'?'<span class="sc-status">未开放</span>':'')+'</label>').join('');
    const settings=value.id==='external'?'<div class="sc-form-grid">'+field('sc-model-base','API 地址',value.baseUrl,'url','placeholder="https://api.example.com/v1"')+field('sc-model-path','接口路径',value.path||'/chat/completions')+field('sc-model-name','模型名称',value.model,'text','placeholder="填写服务提供的模型标识"')+field('sc-model-key','API 密钥',value.apiKey,'password','autocomplete="off" placeholder="'+(P.keys.primary?'已填写，留空保留':'仅在当前会话使用')+'"')+P.select('sc-model-format','输出格式',[['json_object','JSON Object'],['prompt','JSON 提示约束']],value.format||'json_object')+'</div>':'<div class="sc-model-summary"><span class="sc-model-emblem" aria-hidden="true">M</span><h3>内置调度模型</h3><p>保留现有业务规则与数学模型，支持需求识别、条件整理和动态建模。</p><div class="sc-model-types"><span>L-Bas</span><span>L-Pro</span></div></div>';
    return '<section class="sc-page">'+heading('模型配置','选择用于后续需求识别的模型。')+'<div class="sc-grid"><section class="sc-card"><h3>选择模型</h3><div class="sc-provider-list">'+options+'</div><div class="sc-form-footer">'+button('建模与求解校核','file16-agent-open',false,false,' aria-haspopup="dialog"')+'</div></section><section class="sc-card"><div class="sc-card-title"><h3>'+(value.id==='external'?'连接配置':'当前能力')+'</h3><span class="sc-status">'+h(modelCurrent().label)+'</span></div>'+settings+'<div class="sc-form-footer">'+button('保存配置','model-config-save',true)+'</div>'+(modelNotice?'<p class="sc-notice" role="status">'+h(modelNotice)+'</p>':'')+'</section></div></section>';
  }
  function serviceView() {
    const config=P.config.solver;
    return '<section class="sc-page">'+heading('计算服务','配置 MATLAB + COPT 方案计算接口。')+'<section class="sc-card sc-service-card"><div class="sc-card-title"><h3>MATLAB + COPT</h3><span class="sc-status">'+(config.baseUrl?'已配置':'待配置')+'</span></div><div class="sc-form-grid">'+field('api-solver-base','服务地址',config.baseUrl,'url','placeholder="https://…"')+field('api-solver-path','计算接口路径',config.path||'/api/solve')+field('api-solver-key','API 密钥','','password','autocomplete="off" placeholder="'+(P.keys.solver?'已填写，留空保留':'仅在当前会话使用')+'"')+'</div><div class="sc-form-footer">'+button('保存配置','solver-config-save',true)+button('接口说明','solver-config-contract')+'</div><p class="sc-notice">'+h(s.apiState.solver||'计算请求与结果按当前任务、模型版本及计算范围匹配。')+'</p></section></section>';
  }
  function dataTable(snapshot) {
    const query=DATA.ui.query.trim().toLowerCase(),all=snapshot.records.filter(row=>(row.entity_id+' '+row.field+' '+DATA.fields[row.entity_id[0]][row.field][0]).toLowerCase().includes(query));
    const pages=Math.max(1,Math.ceil(all.length/15));DATA.ui.page=Math.max(0,Math.min(DATA.ui.page,pages-1));
    const rows=all.slice(DATA.ui.page*15,DATA.ui.page*15+15);
    return '<div class="sc-data-filter"><label for="sc-data-search">筛选记录</label><input id="sc-data-search" type="search" value="'+h(DATA.ui.query)+'" placeholder="设备编号或参数">'+button('筛选','system-data-filter')+'</div>'+P.table(['对象','参数','数值','单位'],rows.map(row=>[h(row.entity_id),h(DATA.fields[row.entity_id[0]][row.field][0]),'<strong>'+h(P.num(row.value,6))+'</strong>',h(row.unit)]))+'<div class="sc-pagination">'+button('上一页','system-data-prev',false,DATA.ui.page===0)+'<span>'+(DATA.ui.page+1)+' / '+pages+' · '+all.length+' 条</span>'+button('下一页','system-data-next',false,DATA.ui.page>=pages-1)+'</div>';
  }
  function dataView() {
    const active=DATA.current(),snapshot=DATA.ui.pending||active,counts=DATA.summary(snapshot),config=P.config.topic2Data;
    const rows=snapshot?'<div class="sc-file-title"><strong>'+h(snapshot.source_name)+'</strong><span>'+h(new Date(snapshot.observed_at).toLocaleString('zh-CN'))+'</span></div><div class="sc-data-metrics">'+[['母线',counts.buses],['机组',counts.generators],['线路',counts.branches],['记录',counts.records]].map(([label,count])=>'<div><strong>'+count+'</strong><span>'+label+'</span></div>').join('')+dataTable(snapshot):'<div class="sc-data-empty"><span aria-hidden="true">＋</span><h3>导入系统快照</h3><p>支持 JSON / CSV，以及当前系统的母线、机组和线路记录。</p>'+button('选择数据文件','system-data-select',true)+'</div>';
    const controls=DATA.ui.pending?button('确认导入','system-data-commit',true)+button('取消','system-data-discard'):button('选择数据文件','system-data-select',true)+(active?button('导出快照','system-data-export'):'')+button('下载模板','system-data-template');
    const remote='<section class="sc-card sc-realtime"><div class="sc-card-title"><h3>实时数据接入</h3><span class="sc-status">'+(config.baseUrl?'接口已配置':'接口预留')+'</span></div><p>配置快照接口后，可按需获取最新系统数据。</p>'+field('sc-data-base','数据服务地址',config.baseUrl,'url','placeholder="https://…"')+field('sc-data-path','快照接口路径',config.path||'/api/data/snapshot')+field('sc-data-key','API 密钥','','password','autocomplete="off" placeholder="'+(P.keys.topic2Data?'已填写，留空保留':'按服务要求填写')+'"')+'<div class="sc-form-footer">'+button('保存接口','system-data-save-connection')+button(DATA.ui.busy?'正在获取':'获取最新快照','system-data-fetch',true,!config.baseUrl||DATA.ui.busy)+button('接口说明','system-data-contract')+'</div><p class="sc-note">GET · JSON；接收后检查对象、数值、单位与时间。</p></section>';
    return '<section class="sc-page">'+heading('系统数据','导入快照用于数据查看、接口对接与导出。')+(DATA.ui.error?'<div class="sc-error" role="alert">'+h(DATA.ui.error)+'</div>':'')+'<div class="sc-data-grid"><section class="sc-card"><div class="sc-card-title"><h3>'+(DATA.ui.pending?'检查导入数据':'系统快照')+'</h3><span class="sc-status">'+(DATA.ui.pending?'待导入':active?'已导入':'未导入')+'</span></div>'+rows+'<div class="sc-form-footer">'+controls+'</div>'+(DATA.ui.storage&&!DATA.ui.pending?'<p class="sc-note" role="status">'+h(DATA.ui.storage)+'</p>':'')+'</section>'+remote+'</div></section>';
  }
  for(const [id,title] of [['model-config','模型配置'],['system-data','系统数据']]) {
    if(!P.nav.some(item=>item[0]===id))P.nav.push([id,title,'']);P.titles[id]=title;
  }
  P.views['model-config']=modelView;P.views['system-data']=dataView;
  const oldData=P.views.data;P.views.data=()=>s.tabs.data==='services'?serviceView():oldData();
  function showContract(title,value) {P.el('dialog-content').innerHTML='<div class="card-head"><h3>'+h(title)+'</h3>'+button('关闭','close-dialog')+'</div><pre class="code">'+h(JSON.stringify(value,null,2))+'</pre>';P.el('dialog').showModal();}
  const safe=(action)=>async(...args)=>{if(locked())return;try{return await action(...args);}catch(error){P.toast(error.message||'操作未完成');}};
  Object.assign(P.actions,{
    'model-config-open':safe(()=>{editing=null;modelNotice='';P.go('model-config');}),
    'system-data-open':safe(()=>P.go('system-data')),
    'settings-back':safe(()=>P.go('request')),
    'model-config-save':safe(()=>{saveModel(captureModel());P.render();P.toast('模型配置已保存');}),
    'solver-config-save':safe(()=>{const value=connection({baseUrl:P.el('api-solver-base').value,path:P.el('api-solver-path').value,apiKey:P.el('api-solver-key').value});P.saveConfig('solver',value);s.apiState.solver='配置已保存';P.render();P.toast('计算服务已保存');}),
    'solver-config-contract':safe(()=>showContract('计算服务接口',P.dispatch?.canBuild?.()&&s.compiled?P.dispatch.solverRequest():{method:'POST',path:P.config.solver.path,request:{task_id:'当前任务',model_version:'当前模型版本',spec:'完整模型规格',spec_hash:'模型指纹',solver:'COPT'},response:{spec_hash:'与请求一致',model_version:'与请求一致',status:'optimal / feasible',periods:'与计算范围一致的运行结果'}})),
    'system-data-select':safe(()=>{const input=P.el('file-input');input.accept='.json,.csv';input.value='';input.onchange=async()=>{const file=input.files?.[0];if(!file)return;try{if(file.size>8000000)throw Error('文件不能超过 8 MB。');await DATA.importText(await file.text(),file.name);DATA.ui.error='';}catch(error){DATA.ui.error=error.message;}finally{input.value='';input.onchange=null;P.render();}};input.click();}),
    'system-data-commit':safe(()=>{DATA.commit();P.render();P.toast('系统数据已导入');}),
    'system-data-discard':safe(()=>{DATA.discard();P.render();}),
    'system-data-template':safe(()=>P.download('系统数据模板.json',DATA.template())),
    'system-data-export':safe(()=>{const snapshot=DATA.current();if(!snapshot)throw Error('请先导入系统数据。');P.download('系统数据快照.json',snapshot);}),
    'system-data-filter':safe(()=>{DATA.ui.query=P.el('sc-data-search')?.value||'';DATA.ui.page=0;P.render();}),
    'system-data-prev':safe(()=>{DATA.ui.page--;P.render();}),
    'system-data-next':safe(()=>{DATA.ui.page++;P.render();}),
    'system-data-save-connection':safe(()=>{const value=connection({baseUrl:P.el('sc-data-base').value,path:P.el('sc-data-path').value,apiKey:P.el('sc-data-key').value});P.saveConfig('topic2Data',value);DATA.ui.error='';P.render();P.toast('实时数据接口已保存');}),
    'system-data-contract':safe(()=>{showContract('实时数据接口',DATA.contract());}),
    'system-data-fetch':safe(async()=>{if(DATA.ui.busy)return;DATA.ui.busy=true;DATA.ui.error='';P.render();try{await DATA.fetchRealtime();}catch(error){DATA.ui.error=error.message;}finally{DATA.ui.busy=false;P.render();}})
  });
  document.addEventListener('change',event=>{if(event.target.name==='sc-provider'&&!locked()){captureModel();if(['builtin','external'].includes(event.target.value)){editing.id=event.target.value;modelNotice='';P.render();}}});
  document.addEventListener('keydown',event=>{if(event.target.id==='sc-data-search'&&event.key==='Enter'){event.preventDefault();P.actions['system-data-filter']();}});
})(window.PA);
