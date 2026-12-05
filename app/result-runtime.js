/* Device-aware access to the multi-period operating result. */
(function(P){
'use strict';
let cachedResult=null;
const finite=(values,count,label)=>{
  if(!Array.isArray(values)||values.length!==count||values.some(value=>!Number.isFinite(value)))throw Error(label+'数据不完整');
};
P.isOperatingResult=r=>r?.schema_version==='operating-result.2';
P.isParameterResult=r=>r?.result_kind==='parameter_recalculation';
P.resultVoltageLimits=(mode=P.state.mapState)=>{
  const period=P.period?.();
  if(mode==='after'&&period?.voltage_limits)return period.voltage_limits;
  if(mode==='before'&&period?.before_voltage_limits)return period.before_voltage_limits;
  return {vmin:P.case.buses.map(bus=>bus.vmin),vmax:P.case.buses.map(bus=>bus.vmax)};
};
P.resultRateLimits=(mode=P.state.mapState)=>{
  const period=P.period?.();
  return mode==='after'?period?.effective_rate_a_mva:mode==='before'?period?.before_effective_rate_a_mva:null;
};
P.resultGenerators=(result=P.state.result)=>result?.devices?.generators||P.case?.generators||[];
P.resultGenIndex=(result=P.state.result)=>Object.fromEntries(P.resultGenerators(result).map((item,index)=>[item.id,index]));
P.resultEntity=id=>{
  if(P.isOperatingResult(P.state.result)&&P.state.page==='result'&&P.state.mapState!=='raw'&&id?.startsWith('G'))return P.resultGenerators().find(item=>item.id===id);
  return P.entities?.[id];
};
P.validateOperatingResult=result=>{
  if(!P.isOperatingResult(result)||result.case_id!=='DALI905'||result.data_sha256!==P.case.sha256)throw Error('运行结果与当前网架不一致');
  if(!Number.isFinite(result.objective)||result.period_minutes!==15)throw Error('运行结果指标不完整');
  const generators=result.devices?.generators,buses=new Set(P.case.buses.map(bus=>bus.id));
  if(!Array.isArray(generators)||generators.length!==235||new Set(generators.map(item=>item.id)).size!==235||generators.some((item,index)=>item.id!=='G'+(index+1)||!buses.has(item.bus)))throw Error('结果设备编号不完整');
  if(generators[232].bus!=='B314'||generators[233].bus!=='B175'||generators[234].bus!=='B176')throw Error('等值机组与母线不一致');
  const expected=P.case.buses.map(bus=>Number(bus.raw.BUS_I));
  if(!Array.isArray(result.bus_ids)||JSON.stringify(result.bus_ids.map(Number))!==JSON.stringify(expected))throw Error('结果母线顺序不一致');
  if(!Array.isArray(result.scenarios)||result.scenarios.length!==3||result.scenarios.map(item=>item.id).join(',')!=='BASE,B0876,G0192')throw Error('运行方式数据不完整');
  for(const scenario of result.scenarios){
    if(!Array.isArray(scenario.periods)||scenario.periods.length!==16)throw Error('运行时段数据不完整');
    scenario.periods.forEach((period,index)=>{
      if(period.t!==index+1||!period.after||period.before!=null)throw Error('运行时段内容不正确');
      for(const [key,count] of [['vm',905],['va',905],['pg',235],['qg',235],['pf',1000],['qf',1000],['pt',1000],['qt',1000],['branch_status',1000],['gen_status',235]])finite(period.after[key],count,scenario.id+' / T'+period.t+' / '+key);
      if(period.after.vm.some(value=>value<=0)||['branch_status','gen_status'].some(key=>period.after[key].some(value=>value!==0&&value!==1)))throw Error('运行状态数据不正确');
      if(!Array.isArray(period.open_branches)||period.open_branches.some(id=>!Object.prototype.hasOwnProperty.call(P.branchIndex,id)))throw Error('线路开断编号不正确');
    });
  }
  if(!Number.isFinite(result.validation?.objective_recomputed)||Math.abs(result.objective-result.validation.objective_recomputed)>1e-6)throw Error('目标值核对未通过');
  return result;
};
P.loadOperatingResult=async()=>{
  if(!cachedResult)cachedResult=P.validateOperatingResult(await P.api('/api/archive/ACOTS'));
  const base=cachedResult.scenarios.find(item=>item.id==='BASE');
  return {...cachedResult,periods:base.periods,selected_scenario:base.id};
};
P.activateResultScope=async scope=>{
  const state=P.state;
  if(scope!=='operating'&&scope!=='model')throw Error('请选择有效结果范围');
  if(scope==='operating'&&!state.operatingResult)state.operatingResult=await P.loadOperatingResult();
  if(scope==='model'&&!P.modelResultCurrent())throw Error('当前模型结果已失效，请重新计算');
  const result=P.showStoredResult(scope);
  state.page='result';
  P.log('切换结果范围',scope==='operating'?'16 时段运行方案':result.title);
  return result;
};
P.selectResultPeriod=index=>{
  const state=P.state;
  if(!Number.isInteger(index)||index<0||index>=(state.result?.periods?.length||0))throw Error('请选择有效运行时段');
  state.period=index;state.generatorPage=0;state.matrixPage=0;state.resultLinePage=0;state.resultBusPage=0;
  return state.result.periods[index];
};
P.selectResultScenario=id=>{
  const state=P.state,result=state.result,scenario=result?.scenarios?.find(item=>item.id===id);
  if(!scenario)throw Error('请选择有效运行方式');
  result.periods=scenario.periods;result.selected_scenario=id;state.resultScenario=id;
  state.period=Math.max(0,Math.min(state.period,scenario.periods.length-1));
  state.mapState='after';state.generatorPage=0;state.matrixPage=0;state.resultLinePage=0;state.resultBusPage=0;
  if(state.selection?.startsWith('G')&&!P.resultGenerators().some(item=>item.id===state.selection))state.selection=null;
  P.log('切换运行方式',scenario.label);return scenario;
};
})(window.PA);
