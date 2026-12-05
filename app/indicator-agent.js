/* Optional read-only indicator evaluation adapter. No model provider or solver is installed here. */
(function (P) {
  'use strict';
  let adapter=null;
  const copy=value=>P.clone(value);
  const contract=()=>({schema_version:'dispatch-indicator-agent.1',name:'晓涵指标测试Agent',mode:'read_only',configured:typeof adapter==='function',request:{task_id:'当前任务',model_version:'当前模型版本',spec_hash:'当前模型指纹',case_id:'DALI905',data_sha256:'原始数据指纹',level:'L-Bas / L-Pro',metric_ids:'待评估指标标识数组',spec:'完整模型规格',result:'已验证的当前结果或 null'},response:{task_id:'与请求一致',model_version:'与请求一致',spec_hash:'与请求一致',metrics:'指标数组'}});
  function createRequest(metricIds=[]) {
    const s=P.state,c=s.compiled;
    if(!c?.spec_hash||!s.active||!['L-Bas','L-Pro'].includes(c.spec?.level))throw Error('请先生成当前模型。');
    if(!Array.isArray(metricIds)||metricIds.length>100||metricIds.some(id=>typeof id!=='string'||!id.trim()||id.length>120))throw Error('指标标识格式不正确。');
    return {schema_version:'dispatch-indicator-request.1',task_id:s.task.id,model_version:s.active,spec_hash:c.spec_hash,case_id:c.spec.case_id,data_sha256:c.spec.data_sha256,level:c.spec.level,metric_ids:[...new Set(metricIds.map(id=>id.trim()))],spec:copy(c.spec),result:copy(P.dispatch?.currentResult?.()||null)};
  }
  async function evaluate(metricIds=[]) {
    if(typeof adapter!=='function')throw Error('指标测试接口尚未接入。');
    const request=createRequest(metricIds),response=await adapter(copy(request));
    if(P.state.task.id!==request.task_id||P.state.active!==request.model_version||P.state.compiled?.spec_hash!==request.spec_hash)throw Error('任务或模型已变化，请重新请求指标评估。');
    if(!response||response.task_id!==request.task_id||response.model_version!==request.model_version||response.spec_hash!==request.spec_hash||!Array.isArray(response.metrics))throw Error('指标响应与当前模型不匹配。');
    // Return a separate report; never write into the model, numerical result or workflow.
    return copy(response);
  }
  P.indicatorTestAgent=Object.freeze({contract,createRequest,evaluate,registerAdapter(value){if(value!==null&&typeof value!=='function')throw Error('调用适配器应为函数。');adapter=value;}});
})(window.PA);
