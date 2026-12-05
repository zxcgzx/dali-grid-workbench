/* V1.0 navigation and task shell. */
(function(P){
'use strict';
const s=P.state,h=P.h;
const shapes={
model:'<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5M3 16l9 5 9-5"/>',
map:'<path d="m9 18-6 3V6l6-3 6 3 6-3v15l-6 3-6-3Z"/><path d="M9 3v15M15 6v15"/>',
nodes:'<rect x="9" y="3" width="6" height="6" rx="1"/><rect x="2" y="15" width="6" height="6" rx="1"/><rect x="16" y="15" width="6" height="6" rx="1"/><path d="M12 9v3M5 15v-3h14v3"/>',
history:'<path d="M3 11a9 9 0 1 1 2.6 7M3 4v7h7"/><path d="M12 7v5l3 2"/>',
check:'<path d="m12 3 8 4v5c0 5-8 9-8 9s-8-4-8-9V7l8-4Z"/><path d="m8 12 3 3 5-6"/>',
list:'<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
plug:'<path d="M8 3v5M16 3v5M6 8h12v3a6 6 0 0 1-12 0V8ZM12 17v4"/>',
docs:'<path d="M14 3H5v18h14V8l-5-5Z"/><path d="M14 3v5h5M8 12h8M8 16h6"/>',
branch:'<circle cx="6" cy="5" r="2"/><circle cx="18" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><path d="M6 7v10M18 7v2a6 6 0 0 1-6 6H6"/>',
grid:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
sliders:'<path d="M4 7h16M4 17h16M8 3v8M16 13v8"/>',
search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
focus:'<path d="M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5"/>',
unfocus:'<path d="M3 8h5V3M21 8h-5V3M3 16h5v5M21 16h-5v5"/>',
chevron:'<path d="m8 10 4 4 4-4"/>',
collapse:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16m8-11-3 3 3 3"/>',
expand:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16m5-11 3 3-3 3"/>',
menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',close:'<path d="m6 6 12 12M6 18 18 6"/>',
plus:'<path d="M12 5v14M5 12h14"/>',download:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
more:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',done:'<path d="m5 12 4 4L19 6"/>',
spark:'<path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3Z"/>'};
const icon=name=>'<svg class="ad-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(shapes[name]||shapes.grid)+'</svg>';
P.adIcon=icon;
const primary=[
{id:'modeling',label:'调度工作台',icon:'model',page:'request',hint:'需求与模型'},
{id:'map',label:'结果分析',icon:'map',page:'result',tab:'benchmark',hint:'运行指标 · 电气拓扑 · 大理地图'},
{id:'nodes',label:'节点与测点',icon:'nodes',page:'data',tab:'mapping',hint:'坐标 · 测点 · 映射'},
{id:'history',label:'业务题目与答案',icon:'history',page:'history',hint:'业务方案'}];
const secondary=[
{id:'versions',label:'模型记录',icon:'branch',page:'model',tab:'versions'},
{id:'services',label:'计算服务',icon:'plug',page:'data',tab:'services'},
{id:'documents',label:'使用说明',icon:'docs',page:'documents'}];
const extra=[
{id:'model-config',label:'模型配置',icon:'sliders',page:'model-config'},
{id:'system-data',label:'系统数据',icon:'nodes',page:'system-data'},
{id:'overview',label:'平台概览',icon:'grid',page:'home'},
{id:'request',label:'需求输入',icon:'spark',page:'request'},
{id:'parameters',label:'模型参数',icon:'sliders',page:'model',tab:'model'},
{id:'solve',label:'方案计算',icon:'plug',page:'solve'},
{id:'snapshot',label:'断面数据',icon:'nodes',page:'data',tab:'snapshot'},
{id:'quality',label:'数据质量',icon:'check',page:'data',tab:'quality'},
{id:'theme',label:'主题设置',icon:'sliders',page:'data',tab:'theme'},
{id:'evaluation',label:'批量测评',icon:'check',page:'data',tab:'evaluation'},
{id:'features',label:'功能清单',icon:'list',page:'data',tab:'features'},
{id:'decomposition',label:'聚合与分解',icon:'sliders',page:'model',tab:'decomposition'}];
const routes=[...primary,...secondary,...extra],modelingPages=new Set(['request','model','math','check','solve','model-config','system-data']);
let auxiliaryOpen=false,collapsed=false,focused=false,mobileOpen=false,lastNavRoute=null;
try{collapsed=localStorage.getItem('ad-sidebar-collapsed')==='true';}catch{}
P.nav.push(['history','业务题目与答案',''],['documents','使用说明','']);
Object.assign(P.titles,{result:'运行结果',model:'智能建模',history:'业务题目与答案',documents:'使用说明'});
s.page='request';s.tabs.model='studio';
function selectedRoute(){
if(s.page==='model'&&['versions','decomposition'].includes(s.tabs.model))return s.tabs.model;
if(modelingPages.has(s.page))return'modeling';
if(s.page==='result')return'map';
if(s.page==='data')return secondary.some(r=>r.id===s.tabs.data)?s.tabs.data:'nodes';
return s.page;
}
function navButton(r){const active=r.id===selectedRoute();return'<button type="button" class="nav-item'+(active?' active':'')+'" data-ad-route="'+r.id+'" title="'+h(r.label)+'"'+(active?' aria-current="page"':'')+'>'+icon(r.icon)+'<span>'+h(r.label)+'</span>'+'</button>';}
function renderNav(){const selected=selectedRoute();if(selected!==lastNavRoute&&secondary.some(r=>r.id===selected))auxiliaryOpen=true;lastNavRoute=selected;const open=auxiliaryOpen;P.el('nav').innerHTML='<div class="ad-primary-nav">'+primary.map(navButton).join('')+'</div><button class="ad-aux-toggle" type="button" data-ad-toggle-aux aria-expanded="'+open+'" aria-controls="ad-aux-nav"><span>更多功能</span>'+icon('chevron')+'</button><div id="ad-aux-nav" class="ad-aux-nav"'+(!open?' hidden':'')+'>'+secondary.map(navButton).join('')+'</div>';}
function renderTask(){
 const d=s.draft,summary=P.dispatch?.summary?.(),rangeLabel=summary?.rangeLabel||(d?.R?.periods===16?'4小时 · 16时段':'单断面');
 P.el('taskbar').innerHTML='<div class="ad-task-summary"><strong>'+h(d?summary?.scenario||s.task.name:'新的调度任务')+'</strong><span class="ad-task-version">'+h(d?.level||'自动识别场景')+'</span><span class="ad-task-data">'+h(rangeLabel)+'</span></div><div class="taskbar-actions">'+P.btn(icon('plus')+'新建任务','new-task','small')+P.btn(icon('download')+'导出任务','export-work','small')+'<details class="ad-task-more"><summary class="icon-button" aria-label="更多任务操作" title="更多任务操作">'+icon('more')+'</summary><div>'+P.btn('保存到本机','save-work','small')+P.btn('恢复工作包','restore-work','small')+'</div></details></div>';
}
function renderSteps(){P.el('steps').innerHTML=P.seven().map(([page,label,detail,done],i)=>'<button type="button" class="step '+(page===s.page?'active ':'')+(done?'done':'')+'" data-ad-step="'+page+'" title="'+h(detail)+'"'+(s.busy||P.dispatch?.isAutoRunning?.()?' disabled':'')+(page===s.page?' aria-current="step"':'')+'><span>'+(done&&page!==s.page?icon('done'):i+1)+'</span><b>'+h(label)+'</b></button>').join('');}
function setShellState(){
document.body.classList.toggle('ad-sidebar-collapsed',collapsed);document.body.classList.toggle('ad-focus',focused);document.body.classList.toggle('ad-mobile-open',mobileOpen);P.el('ad-sidebar-scrim').hidden=!mobileOpen;
const c=P.el('ad-collapse');c.innerHTML=icon(collapsed?'expand':'collapse');c.title=collapsed?'展开侧栏':'收起侧栏';c.setAttribute('aria-label',c.title);
const f=P.el('ad-focus-toggle');f.innerHTML=icon(focused?'unfocus':'focus');f.title=focused?'退出专注模式':'进入专注模式';f.setAttribute('aria-label',f.title);f.setAttribute('aria-pressed',String(focused));P.el('ad-mobile-menu').setAttribute('aria-expanded',String(mobileOpen));
}
function route(id){const r=routes.find(x=>x.id===id);if(!r||s.busy||P.dispatch?.isAutoRunning?.())return;mobileOpen=false;setShellState();P.go(r.page,r.tab);const d=P.el('ad-command-dialog');if(d.open)d.close();P.el('main')?.focus?.({preventScroll:true});}
P.views.history=()=>P.benchmark.historyHTML();
P.views.documents=function(){return '<div class="section-head"><h2>V1.0 使用说明</h2>'+P.btn('下载说明','ad-download-guide')+'</div><div class="grid two">'+P.card('完成一个调度任务','<ol class="ad-doc-list"><li>选择单断面或4小时，输入需求；也可点击业务例子后修改。</li><li>生成动态模型，查看逐段输出的条件和数学公式；需要时停止生成或继续补充。</li><li>进入方案计算，查看进度与运行条件检查。</li><li>结果自动显示，可查看最低电压、出力、拓扑与大理地图。</li></ol><button class="btn primary" data-ad-route="modeling">开始调度任务</button>')+P.card('在线审阅','<p>通过专用审阅链接打开网站即可批注，无需邮箱登录。管理员在批注面板生成老师的审阅链接；请使用“复制审阅链接”按钮分享。</p><p>老师提交后，在“全部页面”中查看“待修改”或“全部”，点击“定位”回到对应位置。</p>')+'</div><div class="grid two mt">'+P.card('母线名称','<p>当前保留母线编号。拿到实际名称后，可在“节点与测点”导入对应表，统一用于自然语言输入和结果展示。</p>'+P.btn('母线名称对应表','dispatch-bus-names'))+P.card('计算范围与结果','<p>单断面与4小时（16时段）可按任务选择。既有单断面业务和4小时运行计划分别匹配对应数据；修改条件或范围后，需要相应的新模型与计算结果。</p><p>新的优化计算通过MATLAB + COPT计算服务完成。</p><button class="btn" data-ad-route="services">计算服务</button>')+'</div>';};
P.actions['ad-download-guide']=()=>P.download('V1.0-工作台使用说明.md',"# 运行方式智能调整平台 V1.0\n\n## 四步流程\n需求输入 → 动态建模 → 方案计算 → 结果分析。\n\n先选择单断面或4小时（16个15分钟时段）。填写需求或选取一个业务例子。手动调度时，依次点击当前带手指提示的“下一步”，完成需求识别、建模、计算并打开结果分析。\n\n## 动态建模\n系统显示理解需求、整理条件和生成模型等工作状态，业务条件逐段输出，完整公式成块排版。可以停止未完成的生成；停止后的模型不能直接用于计算。建模展示进度和计算服务进度分别处理。\n\n## 计算范围\n单断面使用对应业务模型。4小时运行计划保留正常方式、876号线路退出、192号机组退出三种方式各16个时段，可逐时段查看结果。它与七个单断面原题有独立的设备映射、目标定义和结果来源。\n\n将单断面题目改为4小时，或改变任何约束，会生成新的模型请求，不能复用原题答案；需要完整时序数据和新的MATLAB + COPT计算结果。\n\n## 审阅\n管理员生成独立审阅链接，用页面内复制按钮分享。老师无需邮箱登录。在批注面板选择全部页面查看意见，定位后处理并标记已解决。\n\n## 母线名称\n通过节点与测点中的母线名称对应表导入id/name或bus_id/name记录。未提供名称的母线继续显示编号；重名时输入具体编号。名称映射保存在当前浏览器。\n",'text/markdown');

const baseRender=P.render;
P.render=function(){baseRender();if(!P.case)return;renderNav();renderTask();renderSteps();const current=routes.find(r=>r.page===s.page&&(!r.tab||r.tab===s.tabs[s.page]))||routes.find(r=>r.id===selectedRoute());P.el('breadcrumb-page').textContent=current?.label||'平台概览';const operatingResult=s.page==='result'&&P.isOperatingResult?.(s.result)&&!s.benchmarkBrowseId;const showFlow=['request','model','solve','result'].includes(s.page)&&!(s.page==='model'&&['versions','decomposition'].includes(s.tabs.model));P.el('steps').hidden=!showFlow;P.el('taskbar').hidden=!(showFlow||operatingResult);document.body.dataset.adPage=s.page;document.body.dataset.adTab=s.tabs[s.page]||'';document.body.classList.toggle('ad-studio',s.page==='model'&&s.tabs.model==='studio');P.el('footer-context').textContent=s.active||'';P.el('view').querySelectorAll('.table-wrap').forEach(el=>{el.tabIndex=0;el.setAttribute('role','region');el.setAttribute('aria-label',(el.closest('.card')?.querySelector('h3')?.textContent||'数据表')+'，可滚动查看');});if(s.page==='home'){const t=P.el('view').querySelector('.section-head h2');if(t)t.textContent='运行方式智能调整平台 V1.0';}};
const commandDialog=P.el('ad-command-dialog');
function renderCommands(query=''){const found=routes.filter(r=>(r.label+' '+(r.hint||'')).includes(query.trim()));P.el('ad-command-results').innerHTML=found.length?found.map(r=>'<button type="button" data-ad-route="'+r.id+'">'+icon(r.icon)+'<span>'+h(r.label)+'</span>'+'</button>').join(''):'<p class="ad-command-empty">没有匹配的功能，请换一个关键词。</p>';}
function openCommands(){renderCommands();P.el('ad-command-input').value='';if(!commandDialog.open)commandDialog.showModal();P.el('ad-command-input').focus();}
document.addEventListener('click',event=>{const target=event.target.closest('[data-ad-route]');if(target){event.preventDefault();route(target.dataset.adRoute);return;}const step=event.target.closest('[data-ad-step]');if(step&&!s.busy){P.go(step.dataset.adStep,step.dataset.adStep==='model'?'studio':step.dataset.adStep==='result'&&s.compiled?'benchmark':undefined);P.el('main')?.focus?.({preventScroll:true});return;}if(event.target.closest('[data-ad-toggle-aux]')){auxiliaryOpen=!auxiliaryOpen;renderNav();P.el('nav').querySelector('[data-ad-toggle-aux]')?.focus?.({preventScroll:true});}});
P.el('ad-collapse').addEventListener('click',()=>{collapsed=!collapsed;try{localStorage.setItem('ad-sidebar-collapsed',String(collapsed));}catch{}setShellState();});
P.el('ad-focus-toggle').addEventListener('click',()=>{focused=!focused;mobileOpen=false;setShellState();});
P.el('ad-mobile-menu').addEventListener('click',()=>{mobileOpen=!mobileOpen;setShellState();});
P.el('ad-sidebar-scrim').addEventListener('click',()=>{mobileOpen=false;setShellState();});
P.el('ad-command-open').addEventListener('click',openCommands);P.el('ad-command-close').addEventListener('click',()=>commandDialog.close());P.el('ad-command-input').addEventListener('input',event=>renderCommands(event.target.value));
document.addEventListener('keydown',event=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){event.preventDefault();openCommands();}if(event.key==='Escape'&&mobileOpen){mobileOpen=false;setShellState();}});
P.el('ad-command-open').innerHTML=icon('search');P.el('ad-command-close').innerHTML=icon('close');P.el('ad-mobile-menu').innerHTML=icon('menu');P.el('settings-shortcut').innerHTML=icon('sliders');setShellState();
P.init=P.adOriginalInit||P.init;delete P.adOriginalInit;P.init();
})(window.PA);
