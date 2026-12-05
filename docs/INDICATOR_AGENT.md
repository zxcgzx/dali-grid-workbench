# V1.0 指标测试预留接口

## 晓涵指标测试Agent预留接口

`app/indicator-agent.js` 只提供可选只读适配接口，不增加独立模型选项，不连接默认地址，也不自动发起调用。

```js
const contract = PA.indicatorTestAgent.contract();
const request = PA.indicatorTestAgent.createRequest(['voltage']);

// 待明确接口与授权后，由集成方提供调用函数。
PA.indicatorTestAgent.registerAdapter(async request => {
  // 调用实际指标服务，并原样返回其响应。
});
```

请求包含当前任务、模型版本、模型指纹、数据指纹、L-Bas/L-Pro、完整规格，以及已经验证的当前结果或null。响应必须携带相同的任务、版本与模型指纹，以及 `metrics` 数组。`evaluate(metricIds)` 返回独立报告，不写入原模型或数值结果；无适配器、响应不匹配或任务已变化时明确失败，不构造默认指标。

本版本未接入实际指标服务，保留现有脱敏设备编号，不产生实际设备名称或地理坐标。
