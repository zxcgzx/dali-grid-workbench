/* Explicit time scopes. An existing 235-generator plan is never a new answer to a 237-generator task. */
(function (P, g) {
  'use strict';
  const SCHEMA = 'dispatch-horizon.1';
  const CASE_SHA = '85f724d78dfed663da29127f0da1b1cab71ace41e72c6e6cf6acea697d08509c';
  const ARCHIVE_ID = 'OP-20261110-020824-F1015';
  const ARCHIVE_SHA = '2bb36e4c5d87497756e29eab82aef33ba3fc02cbbfba56ade06d4e2bf3251477';
  const SOURCE_SHA = 'c9432ae320255871b37a970084546915057870184090c138ddc88779e682e994';
  const archivePrompt = '查看4小时运行计划，分析正常方式、876号线路退出和192号机组退出时的母线电压与机组出力。';
  const aliases = [archivePrompt, '查看4小时运行计划', '分析现有16时段运行计划'];
  const ranges = Object.freeze([
    Object.freeze({id:'single',label:'单断面',periods:1,step_minutes:null,hours:null}),
    Object.freeze({id:'4h',label:'4小时',periods:16,step_minutes:15,hours:4})
  ]);
  const copy = value => JSON.parse(JSON.stringify(value));
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const sum = values => values.reduce((total,value)=>total+value,0);
  const stable = value => value === null || typeof value !== 'object' ? JSON.stringify(value)
    : Array.isArray(value) ? '['+value.map(stable).join(',')+']'
    : '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+stable(value[key])).join(',')+'}';
  const fail = (message, code='invalid_horizon') => {const error=new Error(message);error.code=code;throw error;};
  const normalize = value => typeof value === 'string' ? value.normalize('NFKC').replace(/[\s，,。；;、]/g,'').trim() : '';
  const matchesArchivePrompt = value => !!normalize(value) && aliases.some(alias=>normalize(alias)===normalize(value));
  const isHorizon = spec => !!spec && typeof spec === 'object' && spec.dispatch_horizon?.schema_version===SCHEMA;
  const isArchive = spec => isHorizon(spec) && spec.dispatch_horizon.kind==='archive';
  const rangeInfo = id => {const item=ranges.find(range=>range.id===id);if(!item)fail('请选择单断面或4小时。');return copy(item);};
  const withoutPresentation = spec => {
    const result=copy(spec);delete result.prompt;
    if(Array.isArray(result.conditions))result.conditions.forEach(condition=>{delete condition.confirmed;});
    if(result.base_spec)result.base_spec=withoutPresentation(result.base_spec);
    return result;
  };
  function portableSHA256(buffer) {
    const input=new Uint8Array(buffer),size=Math.ceil((input.length+9)/64)*64,bytes=new Uint8Array(size);
    bytes.set(input);bytes[input.length]=0x80;
    const view=new DataView(bytes.buffer);view.setUint32(size-8,Math.floor(input.length/0x20000000));view.setUint32(size-4,(input.length*8)>>>0);
    const k=[0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
    const hash=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19],w=new Uint32Array(64),rotate=(x,n)=>(x>>>n)|(x<<(32-n));
    for(let offset=0;offset<size;offset+=64){
      for(let i=0;i<16;i++)w[i]=view.getUint32(offset+i*4);
      for(let i=16;i<64;i++){const x=w[i-15],y=w[i-2];w[i]=(w[i-16]+(rotate(x,7)^rotate(x,18)^(x>>>3))+w[i-7]+(rotate(y,17)^rotate(y,19)^(y>>>10)))>>>0;}
      let [a,b,c,d,e,f,g,h]=hash;
      for(let i=0;i<64;i++){const t1=(h+(rotate(e,6)^rotate(e,11)^rotate(e,25))+((e&f)^(~e&g))+k[i]+w[i])>>>0,t2=((rotate(a,2)^rotate(a,13)^rotate(a,22))+((a&b)^(a&c)^(b&c)))>>>0;h=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;}
      [a,b,c,d,e,f,g,h].forEach((value,i)=>{hash[i]=(hash[i]+value)>>>0;});
    }
    return hash.map(value=>value.toString(16).padStart(8,'0')).join('');
  }
  async function bytesHash(bytes) {
    return g.crypto?.subtle?.digest ? Array.from(new Uint8Array(await g.crypto.subtle.digest('SHA-256',bytes)),value=>value.toString(16).padStart(2,'0')).join('') : portableSHA256(bytes);
  }
  const digest = value => bytesHash(new TextEncoder().encode(stable(value)));
  function assertCase() {if(P.case?.sha256!==CASE_SHA)fail('运行计划与当前网架版本不一致。','case_mismatch');}
  function checkAbort(signal) {if(signal?.aborted){const error=new Error('已停止当前计算。');error.name='AbortError';throw error;}}

  function createArchiveSpec(prompt=archivePrompt) {
    assertCase();
    if(!matchesArchivePrompt(prompt))fail('这条需求已改变，请建立新模型后计算，不能沿用原运行计划。','archive_mismatch');
    return {
      schema_version:'2.0',case_id:'DALI905',data_sha256:CASE_SHA,level:'L-Pro',prompt:String(prompt).trim(),
      dispatch_horizon:{schema_version:SCHEMA,kind:'archive',range:'4h',archive_id:ARCHIVE_ID,archive_sha256:ARCHIVE_SHA},
      omega:{base_model:'AC-OPF',formulation:'existing_ac_operating_plan',baseline:'operating_plan_235'},
      delta_pi:[],
      s:{types:['OPF','DISPATCH','OTS'],objectives:[{kind:'generation_energy',weight:100,power_unit:'p.u.'},{kind:'voltage_penalty',weight:10000},{kind:'switching_event',weight:0.0001}],constraints:[{kind:'existing_schedule',entities:['L17'],periods:[1,16]},{kind:'specified_outage',entities:['L876','G192'],scenarios:['BASE','B0876','G0192']},{kind:'source_operating_limits',value:'diagnostic'}],security:'provided_scenarios'},
      R:{solver:'COPT',execution_mode:'review_existing_plan',periods:16,step_minutes:15,period_hours:0.25,series_mode:'provided_operating_schedule',base_mva:100,generator_count:235,scenario_ids:['BASE','B0876','G0192'],load_factor:1.015},
      conditions:[
        {id:'H-TIME',text:'分析4小时运行计划，共16个15分钟时段。',objects:[],category:'计算范围',confirmed:false},
        {id:'H-MODE',text:'比较正常方式、876号线路退出和192号机组退出三种运行方式。',objects:['L876','G192'],category:'运行方式',confirmed:false},
        {id:'H-RESULT',text:'查看各时段的母线电压、机组出力与线路状态。',objects:[],category:'结果分析',confirmed:false}
      ],missing_information:[],inference_chain:[
        {event:'4小时运行计划',mechanism:'16个15分钟时段，逐时段保留原始状态。',parameter:'T = 16',direction:'explicit',source:String(prompt).trim()},
        {event:'三种运行方式',mechanism:'正常、线路退出与机组退出各包含16个完整状态。',parameter:'16 × 3 = 48',direction:'explicit',source:String(prompt).trim()}
      ]
    };
  }
  function inspectArchive(spec) {
    if(!isArchive(spec)||!matchesArchivePrompt(spec.prompt))fail('当前需求不是对应的4小时运行计划。','archive_mismatch');
    const expected=createArchiveSpec(spec.prompt);
    if(stable(withoutPresentation(spec))!==stable(withoutPresentation(expected)))fail('运行计划的约束已改变，需要新的模型与计算结果。','archive_mismatch');
    return copy(spec);
  }
  async function baseModel(spec) {
    if(!spec||isHorizon(spec)||spec.R?.periods!==1||spec.case_id!=='DALI905'||spec.data_sha256!==P.case?.sha256)fail('请先生成有效的单断面基础模型。','invalid_base');
    if(P.dispatchConstraints?.isDerived(spec))return await P.dispatchConstraints.compile(spec);
    if(P.benchmark?.forSpec(spec))return await P.benchmark.compile(spec);
    fail('这条需求的4小时模型需要建模服务提供完整的时间序列与约束。','unsupported_horizon');
  }
  function extensionSpec(base,compiled) {
    const spec={
      schema_version:'2.0',case_id:base.case_id,data_sha256:base.data_sha256,level:base.level,
      prompt:base.prompt,
      dispatch_horizon:{schema_version:SCHEMA,kind:'extension',range:'4h',base_spec_hash:compiled.spec_hash},
      base_spec:copy(base),omega:{...copy(base.omega),time_expansion:'per_period_template'},delta_pi:[],
      s:copy(base.s),R:{...copy(base.R),periods:16,step_minutes:15,period_hours:0.25,series_mode:'time_series_required'},
      conditions:[...copy(base.conditions),{id:'H-TIME',text:'按4小时、16个15分钟时段展开原有调度条件。',objects:[],category:'计算范围',confirmed:false}],
      missing_information:copy(base.missing_information||[]),
      required_inputs:{periods:16,step_minutes:15,load_profiles:'required',renewable_profiles:'required',intertemporal_limits:'required',initial_state:'required'},
      inference_chain:[...(copy(base.inference_chain||[])),{event:'4小时计算范围',mechanism:'以原模型作为每个时段的模板；时间序列由计算服务提供，不复制单断面结果。',parameter:'T = 16',direction:'explicit',source:'计算范围选择'}]
    };
    return spec;
  }
  async function extend(baseSpec,range='4h') {
    if(range==='single'){
      if(isArchive(baseSpec))fail('该运行计划包含16个时段，请选择单断面需求重新建模。');
      return copy(isHorizon(baseSpec)?baseSpec.base_spec:baseSpec);
    }
    rangeInfo(range);
    if(isHorizon(baseSpec)){await inspect(baseSpec);return copy(baseSpec);}
    const compiled=await baseModel(baseSpec);
    return extensionSpec(baseSpec,compiled);
  }
  async function inspect(spec) {
    assertCase();
    if(!isHorizon(spec))fail('计算范围模型格式不正确。');
    if(isArchive(spec))return {spec:inspectArchive(spec),kind:'archive'};
    if(spec.dispatch_horizon.kind!=='extension'||spec.dispatch_horizon.range!=='4h')fail('计算范围模型格式不正确。');
    const compiled=await baseModel(spec.base_spec),expected=extensionSpec(spec.base_spec,compiled);
    if(stable(withoutPresentation(spec))!==stable(withoutPresentation(expected)))fail('时间范围或基础模型已改变，请重新生成模型。','horizon_mismatch');
    if(normalize(spec.prompt)!==normalize(spec.base_spec.prompt))fail('需求文字已改变，请重新分析后生成模型。','horizon_mismatch');
    return {spec:copy(spec),kind:'extension',base:compiled};
  }
  async function hashSpec(info) {
    // Archive aliases affect no mathematical field, including inference source text.
    const spec=withoutPresentation(info.spec);
    if(info.kind==='archive')spec.inference_chain.forEach(item=>{item.source=archivePrompt;});
    return await digest(spec);
  }
  const archiveObjective='\\min J=0.25\\sum_{t=1}^{16}\\left(100\\sum_{g=1}^{235}P^G_{g,t}+10^{4}\\eta_t\\right)+10^{-4}N_{\\mathrm{sw}}';
  function archiveCompiled(spec) {
    return {
      spec:copy(spec),objective:archiveObjective,
      variables:[
        {symbol:'V_{i,t}^{\\omega}',name:'母线电压幅值',domain:'连续',size:905*48,unit:'p.u.'},
        {symbol:'\\theta_{i,t}^{\\omega}',name:'母线电压相角',domain:'连续',size:905*48,unit:'rad'},
        {symbol:'P^G_{g,t}',name:'机组有功出力',domain:'连续',size:235*16,unit:'p.u.'},
        {symbol:'Q^G_{g,t}^{\\omega}',name:'机组无功出力',domain:'连续',size:235*48,unit:'p.u.'}
      ],
      formulas:[
        {id:'H-RANGE',name:'时段与运行方式',expression:'\\mathcal T=\\{1,\\ldots,16\\},\\quad\\Delta t=0.25\\,\\mathrm h,\\quad\\Omega=\\{\\mathrm{BASE},\\mathrm{B0876},\\mathrm{G0192}\\}',instances:48},
        {id:'H-POWER',name:'有功功率单位',expression:'P^G_{g,t}[\\mathrm{MW}]=100\\,P^G_{g,t}[\\mathrm{p.u.}]',instances:3760,detail:'原目标以100 MVA为功率基准；结果中的机组有功值使用MW。'},
        {id:'H-SCHEDULE',name:'已给定线路方式',expression:'z_{17,t}^{\\omega}=0\\quad(t\\in\\mathcal T,\\;\\omega\\in\\Omega)',instances:48},
        {id:'H-LINE-OUT',name:'876号线路退出方式',expression:'z_{876,t}^{\\mathrm{B0876}}=0,\\quad P_{876,t}^{f}=P_{876,t}^{r}=Q_{876,t}^{f}=Q_{876,t}^{r}=0',instances:16},
        {id:'H-GEN-OUT',name:'192号机组退出方式',expression:'u_{192,t}^{\\mathrm{G0192}}=0,\\quad P_{192,t}^{G,\\mathrm{G0192}}=Q_{192,t}^{G,\\mathrm{G0192}}=0',instances:16}
      ],
      scale:{integer:null,continuous:null,total_variables:196336,base_constraint_instances:282688,states:48,periods:16,generators:235,security_expanded:true,switch_candidates:null,scale_source:'原运行计划记录；所列变量为展示子集'},
      objective_notes:['目标包含发电电量、电压惩罚和开关动作；各项采用原计划权重。','电压惩罚变量沿用原计划定义，原始电压边界仍有越限。'],
      reference_provenance:{answer_available:true,solver_called:false,archive_id:ARCHIVE_ID,result_sha256:ARCHIVE_SHA,source_sha256:SOURCE_SHA},
      code:'import hashlib, json\nfrom pathlib import Path\n\npath = Path("data/reference_result.json")\nraw = path.read_bytes()\nassert hashlib.sha256(raw).hexdigest() == "'+ARCHIVE_SHA+'"\nresult = json.loads(raw)\nassert all(len(mode["periods"]) == 16 for mode in result["scenarios"])\nassert result["solver_executed_now"] is False\nprint("Loaded the existing 48-state operating plan. No solver has been called.")\n',
      code_language:'Python / 运行计划',changes:[],status:'draft',solver_called:false,requires_new_computation:false,formulation:'4小时交流运行计划',solver_pipeline:['读取16时段运行计划','核对48组设备状态','汇总电压与出力']
    };
  }
  async function compile(spec) {
    const info=await inspect(spec),hash=await hashSpec(info);
    if(info.kind==='archive')return {...archiveCompiled(info.spec),spec_hash:hash};
    const base=info.base,objectiveDefinition=base.objective.replace(/^\\min\s+J\s*=\s*/,'');
    const result={
      ...copy(base),spec:copy(info.spec),spec_hash:hash,
      objective:'\\min J_{\\mathcal T}=\\sum_{t=1}^{16}J_{\\mathrm{base}}(x_t;\\pi_t)',
      formulas:[
        {id:'H-RANGE',name:'4小时计算范围',expression:'\\mathcal T=\\{1,\\ldots,16\\},\\quad\\Delta t=0.25\\,\\mathrm h',instances:1},
        {id:'H-BASE-OBJECTIVE',name:'各时段目标定义',expression:'J_{\\mathrm{base}}(x_t;\\pi_t)=\\left.\\left['+objectiveDefinition+'\\right]\\right|_{x=x_t,\\,\\pi=\\pi_t}',instances:16,detail:'每个时段采用原目标定义及单位；已含15分钟积分的项不再重复乘0.25。'},
        ...base.formulas.map(formula=>({...copy(formula),id:'H-'+formula.id,name:formula.name+' · 各时段',expression:'\\left.\\left['+formula.expression+'\\right]\\right|_{x=x_t,\\,\\pi=\\pi_t}\\quad(t\\in\\mathcal T)',instances:finite(formula.instances)?formula.instances*16:null}))
      ],
      variables:base.variables.map(variable=>({...copy(variable),symbol:'('+variable.symbol+')_t',size:finite(variable.size)?variable.size*16:null})),
      scale:{integer:null,continuous:null,base_constraint_instances:null,periods:16,generators:P.case.generators.length,security_expanded:false,scale_source:'时间展开结构；最终规模由计算服务根据16时段输入构建'},
      changes:[...(copy(base.changes||[])),{id:'H-TIME',object:'计算范围',field:'periods',before:1,after:16,unit:'时段',periods:[1,16],source:'范围选择'}],
      base_compiled:copy(base),required_inputs:copy(info.spec.required_inputs),
      objective_notes:[...(copy(base.objective_notes||[])),'16个时段需要各自的负荷、可发功率及跨时段约束，单断面结果不能替代时间序列。'],
      reference_provenance:{answer_available:false,solver_called:false,base_spec_hash:base.spec_hash,label:'新的4小时模型需要新的计算结果'},
      solver_called:false,requires_new_computation:true,status:'draft',
      code:'import json\nfrom pathlib import Path\n\nspec = json.loads(Path("model-spec.json").read_text(encoding="utf-8"))\ncompiled = json.loads(Path("compiled-model.json").read_text(encoding="utf-8"))\nrequest = {"solver": "COPT", "spec": spec, "spec_hash": compiled["spec_hash"], "base_compiled": compiled["base_compiled"], "required_inputs": spec["required_inputs"]}\nPath("solver-request.json").write_text(json.dumps(request, ensure_ascii=False, indent=2), encoding="utf-8")\nprint("A MATLAB + COPT service must supply 16-period input profiles and intertemporal limits, and return a new result bound to this model. No solver has been called.")\n',code_language:'Python / MATLAB + COPT 请求'
    };
    return result;
  }
  async function validate(spec) {
    const info=await inspect(spec),confirmed=info.spec.conditions.length>0&&info.spec.conditions.every(condition=>condition.confirmed===true);
    const rows=[
      {id:'H-SCOPE',layer:'结构一致',status:'pass',title:'4小时计算范围',detail:'16个15分钟时段。',objects:[]},
      {id:'H-BINDING',layer:'结构一致',status:'pass',title:info.kind==='archive'?'运行计划绑定一致':'基础模型完整保留',detail:info.kind==='archive'?'独立的235机组运行计划，包含3种方式、48个状态。':'原变量、目标和业务条件按各时段展开。',objects:[]},
      {id:'H-CONFIRM',layer:'规格合法',status:confirmed?'pass':'block',title:'当前调度条件',detail:confirmed?'当前条件已整理。':'请重新生成当前模型。',objects:[]},
      {id:'H-EXECUTION',layer:'可执行',status:'not_run',title:info.kind==='archive'?'运行状态核对':'新的 MATLAB + COPT 计算',detail:info.kind==='archive'?'继续后核对16时段的完整状态、设备映射与目标分项。':'计算服务需提供16时段输入、跨时段约束和新的计算结果。',objects:[]}
    ];
    const counts=Object.fromEntries(['pass','warn','block','info','not_run'].map(status=>[status,rows.filter(row=>row.status===status).length]));
    return {spec_hash:await hashSpec(info),rows,counts,status:counts.block?'blocked':'ready',solver_called:false,reference_answer_available:info.kind==='archive'};
  }
  function near(actual,expected,tolerance,label) {if(!finite(actual)||!finite(expected)||Math.abs(actual-expected)>tolerance)fail(label+'核对未通过。','invalid_result');}
  function array(values,length,label) {if(!Array.isArray(values)||values.length!==length||values.some(value=>!finite(value)))fail(label+'数据不完整。','invalid_result');}
  async function runArchive({spec,modelVersion,onProgress,signal}={}) {
    const info=await inspect(spec);
    if(info.kind!=='archive')fail('该4小时需求需要新的计算结果，不能使用现有运行计划。','archive_mismatch');
    const compiled=await compile(info.spec);
    if(typeof modelVersion!=='string'||!modelVersion)fail('请先生成当前版本的模型。');
    if(!info.spec.conditions.every(condition=>condition.confirmed===true))fail('当前需求尚未生成完整模型。');
    const progress=(index,label,detail='')=>{checkAbort(signal);onProgress?.({index,total:5,label,detail});checkAbort(signal);};
    progress(1,'模型匹配','4小时 · 16时段 · 3种运行方式');
    const response=await fetch('data/reference_result.json',{credentials:'same-origin',signal});
    if(!response.ok)fail('运行计划暂时无法载入，请重试。','archive_unavailable');
    const raw=await response.arrayBuffer();checkAbort(signal);
    if(await bytesHash(raw)!==ARCHIVE_SHA)fail('运行计划完整性检查失败，请刷新页面。','archive_integrity');
    checkAbort(signal);
    const result=JSON.parse(new TextDecoder().decode(raw));
    if(typeof P.validateOperatingResult!=='function')fail('运行结果模块尚未加载。');
    P.validateOperatingResult(result);
    if(result.id!==ARCHIVE_ID||result.source?.archive_sha256!==SOURCE_SHA||result.origin!=='archive'||result.solver_executed_now!==false||result.comparison_available!==false)fail('运行计划来源不一致。','archive_integrity');
    progress(2,'运行数据已载入','905母线 · 235机组 · 1000支路');
    let states=0;
    const checks=[];
    for(const mode of result.scenarios){
      for(const period of mode.periods){
        checkAbort(signal);
        const after=period.after,label=mode.id+' / T'+period.t;
        if(period.scenario_id!==mode.id||period.comparison_available!==false)fail(label+'的运行方式不一致。','invalid_result');
        const open=after.branch_status.flatMap((status,index)=>status===0?['L'+(index+1)]:[]),expected=mode.id==='B0876'?['L17','L876']:['L17'];
        if(stable(open)!==stable(expected)||stable(period.open_branches)!==stable(expected))fail(label+'的线路状态不一致。','invalid_result');
        for(const id of open){const at=Number(id.slice(1))-1;for(const key of ['pf','qf','pt','qt'])near(after[key][at],0,1e-8,label+'退出线路潮流');}
        const off=after.gen_status.flatMap((status,index)=>status===0?[index+1]:[]);
        if(stable(off)!==stable(mode.id==='G0192'?[192]:[]))fail(label+'的机组状态不一致。','invalid_result');
        if(mode.id==='G0192'){near(after.pg[191],0,1e-8,label+'退出机组有功');near(after.qg[191],0,1e-8,label+'退出机组无功');}
        near(Math.min(...after.vm),period.state_validation?.Vmin,1e-8,label+'最低电压');
        near(Math.max(...after.vm),period.state_validation?.Vmax,1e-8,label+'最高电压');
        if(period.metrics)near(sum(after.pg),period.metrics.PG_total_MW,1e-6,label+'机组总出力');
        states++;
      }
    }
    checks.push({id:'horizon_states',status:'pass',label:'完整运行状态',detail:states+'个状态，16个时段、3种运行方式'});
    progress(3,'运行状态核对完成',states+'个状态的设备映射、电压与投退状态一致');
    const base=result.scenarios.find(mode=>mode.id==='BASE');
    near(0.25*sum(base.periods.map(period=>sum(period.after.pg))),result.objective_breakdown?.[0]?.value,1e-6,'发电电量项');
    near(sum(result.objective_breakdown.map(item=>item.value)),result.objective,1e-6,'综合目标值');
    near(result.objective,29136.356776666024,1e-6,'原计划目标');
    if(result.validation?.original_voltage_limits_pass!==false||result.flow_validation?.source_validation_is_separate!==true)fail('运行限额或潮流重建口径不一致。','invalid_result');
    checks.push({id:'horizon_objective',status:'pass',label:'目标分项',detail:'发电电量、电压惩罚和开关动作与原计划一致'});
    checks.push({id:'horizon_voltage',status:'warn',label:'原始电压边界',detail:'原计划存在电压越限；保留逐时段实际电压'});
    progress(4,'目标与运行边界已核对','保留实际电压越限与原始计算记录');
    Object.assign(result,{spec_hash:compiled.spec_hash,model_version:modelVersion,dispatch_scope:'4h',periods:base.periods,selected_scenario:'BASE',horizon_verification:{schema_version:'dispatch-horizon-verification.1',spec_hash:compiled.spec_hash,source_result_sha256:ARCHIVE_SHA,states_verified:states,checks,solver_called:false,scope:'source_integrity_and_state_consistency'}});
    progress(5,'运行方案就绪','16个时段均可查看');
    return result;
  }
  async function verifyExternal(spec,result,{modelVersion}={}) {
    const info=await inspect(spec),hash=await hashSpec(info);
    if(info.kind==='archive')fail('新增要求需要新的模型，不能改写原运行计划。','archive_mismatch');
    if(!result||result.spec_hash!==hash||result.schema_version==='operating-result.2'||result.solver_executed_now!==true||!Array.isArray(result.periods)||result.periods.length!==16||result.period_minutes!==15)fail('返回结果不是当前4小时模型的新计算结果。','result_mismatch');
    if(result.case_id!=='DALI905'||result.data_sha256!==CASE_SHA||(modelVersion&&result.model_version!==modelVersion))fail('计算结果的网架或模型版本不一致。','result_mismatch');
    if(!/COPT/i.test(String(result.executed_solver||result.solver||''))||!result.computation_id)fail('计算结果缺少本次 MATLAB + COPT 任务记录。','invalid_result');
    const contract=result.horizon_calculation;
    if(contract?.base_spec_hash!==info.base.spec_hash||contract.periods!==16||contract.step_minutes!==15||contract.constraint_application!=='each_period'||contract.intertemporal_constraints_applied!==true)fail('计算服务尚未提供完整的跨时段模型记录。','missing_time_series');
    const inputs=result.input_series;
    if(!inputs||typeof inputs.source_id!=='string'||!inputs.source_id.trim()||!Array.isArray(inputs.periods)||inputs.periods.length!==16)fail('计算服务尚未提供16时段的负荷与可发功率输入。','missing_time_series');
    if(!Array.isArray(inputs.intertemporal_limits)||!inputs.intertemporal_limits.length||!inputs.initial_state)fail('计算服务尚未提供跨时段约束与初始状态。','missing_time_series');
    if(result.validation?.AC_states_pass!==16||result.validation?.intertemporal_constraints_pass!==true||result.validation?.original_constraints_pass!==true)fail('计算服务尚未完成交流状态、原调度条件及跨时段约束核对。','unverified_result');
    const checks=[];
    for(let index=0;index<16;index++){
      const period=result.periods[index],input=inputs.periods[index],label='T'+(index+1);
      if(period.t!==index+1||input.t!==index+1)fail('时段编号或输入顺序不一致。','invalid_result');
      for(const [key,count] of [['vm',905],['va',905],['pg',237],['qg',237],['pf',1000],['qf',1000],['pt',1000],['qt',1000],['branch_status',1000],['gen_status',237]])array(period.after?.[key],count,label+' / '+key);
      if(period.after.vm.some(value=>value<=0)||['branch_status','gen_status'].some(key=>period.after[key].some(value=>value!==0&&value!==1)))fail(label+'运行状态不正确。','invalid_result');
      array(input.pd_mw,905,label+'负荷有功');array(input.qd_mvar,905,label+'负荷无功');
      const renewable=info.spec.base_spec.R.renewable_rows||[];
      if(renewable.some(id=>!finite(input.renewable_available_mw?.[id])||input.renewable_available_mw[id]<0))fail(label+'可发功率输入不完整。','missing_time_series');
      if(P.dispatchConstraints?.isDerived(info.spec.base_spec)){
        const check=await P.dispatchConstraints.verifyResult(info.spec.base_spec,{...result,spec_hash:info.base.spec_hash,periods:[period]});
        checks.push(...check.checks.map(item=>({...item,id:label+':'+item.id})));
      }
    }
    // These are binding, input and numeric completeness checks. The solver's AC and
    // intertemporal verification is retained separately; it is not fabricated here.
    checks.push({id:'horizon_complete',status:'pass',label:'16时段结果与输入完整',detail:'当前模型、设备维度、计算任务和时间序列一致'});
    return {passed:true,spec_hash:hash,checks,solver_called:false,validation_scope:'binding_inputs_dimensions_and_added_constraints',requires_solver_physics_validation:true};
  }
  P.dispatchHorizon=Object.freeze({ranges,rangeInfo,archivePrompt,matchesArchivePrompt,createArchiveSpec,extend,isHorizon,isArchive,compile,validate,runArchive,verifyExternal});
})(window.PA,window);
