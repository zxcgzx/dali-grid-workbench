# 页面性能诊断

诊断只用于页面性能验收，通过 `?diagnostics=1` 显式开启。普通网址不创建诊断 DOM、Observer、RAF、定时器或事件监听器；`?performance=1` 不开启此模块。诊断不控制调度、不修改 PA 状态，也不增加展示等待。

## 操作

1. 在页面网址中加入 `diagnostics=1`，使用现有查询参数时追加 `&diagnostics=1`。
2. 左下角显示「性能诊断」小面板。展开「详细统计」后可填写对照标签。
3. 点击「开始采样」，再执行要测量的正常页面操作。
4. 完成同一段流程后点击「停止采样」。停止会清空待处理观察记录、断开 Observer、取消 RAF，并移除可见性监听器。
5. 点击「导出诊断 JSON」保存该段采样。点击「重置记录」可清除当前记录；重新开始也会创建一份全新记录。

面板可折叠。采样状态、当前阶段和主要计数在 DOM 中直接显示，浏览器验收无需执行控制台脚本。记录只保存在当前标签页内存中；刷新不会保留，模块没有网络上传。

## 集成接口

由页面入口加载 `dispatch-diagnostics.css` 和 `dispatch-diagnostics.js`。渲染入口可调用：

```js
window.DaliPerformanceDiagnostics?.recordRender('full', {phase: 'request'});
window.DaliPerformanceDiagnostics?.recordRender('partial', {phase: 'model'});
```

`kind` 是渲染路径分类，可使用 `full`、`partial`、`stream`、`result` 等 ASCII 标识；`metadata.phase` 只接受简短的分类标签，不传需求文本、模型、结果、批注或凭据。普通访问不存在此 API，未开始采样时 hook 直接返回。

提供的调试方法为 `start(label?)`、`stop()`、`reset()`、`snapshot()`、`exportJSON()`、`recordRender(kind, metadata?)`。这些方法也由可见按钮驱动。`snapshot()` 和导出会复制采样记录并计算百分位；不要把它们加入应用高频渲染路径。

阶段直接读取 `PA.state.page` 和 `PA.dispatch.state.status`，例如 `request:analyzing`、`model:building`、`solve:running`、`result:complete`。不依赖展示时钟、固定时长或阅读倒计时。没有应用状态时也可测量，阶段会标为 `unknown:idle`。

## 指标含义与边界

| 字段 | 含义 | 解读限制 |
| --- | --- | --- |
| `renderCalls` / `renderKinds` | 集成 hook 记录的渲染调用次数及分类 | 没有 hook 的调用不会被统计；一次调用不必然产生一次 DOM 替换 |
| `viewReplacements` | 直接作用于 `#view`、同一 childList 记录同时含删除与新增的次数 | 用于识别整块视图替换；不是浏览器实际绘制次数 |
| `addedElements` / `removedElements` | 内容区域新增、删除的元素节点数，包含子孙元素 | 统计变更工作量，不是去重后的节点总量；文本节点不计入 |
| `formulaAdded` / `formulaRemoved` | 新增、删除的 MathML `<math>` 根数量 | 只统计当前应用的 MathML 根 |
| `formulaReplacements` | 每次 MutationObserver 投递中 MathML 新增与删除数的较小值 | 属于替换估算，不匹配公式身份 |
| `svgReplacements` | 同一投递中 SVG 根新增、删除数的较小值 | 包含图标 SVG，不能直接当成地图重绘数 |
| `mapSvgReplacements` | 上述匹配仅限 `#network-svg` | 仅对应现有 SVG 图形，不采集或生成设备坐标 |
| `inputReplacements` | 同一投递中 `#dispatch-message` 新增、删除数的较小值 | 不读取输入内容 |
| `positionChanges` | 输入框、底部输入区、左右两个工作面板的位置/大小变化 | 任一矩形分量变化超过 0.5 CSS px 记一次；页面切换、缩放也会造成变化 |
| `longTaskCount` / `longTaskMs` / `longTaskMaxMs` | 浏览器 Long Tasks API 提供的数量、累计与最大时长 | 只有浏览器支持该 API 时可用；不支持会显示「不支持」 |
| `layoutShiftScore` | 采样期间所有 layout-shift value 之和 | 不是完整页面生命周期指标 |
| `layoutShiftNoRecentInput` | 排除近期输入标志后的 layout-shift value 之和 | **不是 Core Web Vitals CLS 会话窗口算法值** |
| `frameStatistics` | RAF 间隔均值、P95、最大值，及 60 Hz 机会估算 | RAF 间隔不是 GPU 真实帧丢失统计；只能作同条件对照 |
| `estimatedMissedFrames` | 按 `max(0, round(interval / (1000/60)) - 1)` 累计估算 | 高刷新率、节流、浏览器调度都会影响数值，不宣称真实掉帧数量 |
| `visibilityBreaks` | 页面可见性变化次数 | 隐藏/恢复会重置 RAF 间隔基准，后台长间隙不会作为掉帧估算 |
| `mutationObserverMs` / `positionMeasureMs` | 节点统计与矩形测量自身耗时 | 只覆盖这些操作，不代表诊断的全部开销 |

MutationObserver 只观察 `#view` 内的 childList 变化。诊断面板位于该区域外，因此不会把自己的计数文本更新计入内容变化。Observer 回调不读取布局。`getBoundingClientRect()` 统一在 RAF 中限频，每 500 ms 至多采样一组；面板统计同样按低频刷新。

Layout Shift 的 PerformanceObserver 观察整份文档，其累计值仍可能包含诊断面板自身的位移。为区分来源，新的 `series.layoutShifts[].sources` 保留每条事件最多 5 个浏览器归因节点：元素 `tag` 最多 32 字符、`id` 最多 80 字符、`className` 最多 6 个类名且总长不超过 120 字符；同时记录原始 `nodeType`、`connected`、`inView`、`inDiagnostics`，以及浏览器已经提供的 `previousRect` / `currentRect`（x、y、width、height，保留两位小数）。缺少来源节点时归属为 `null`，无效坐标为 `null`。

文字节点仅记录所属元素的这些标识，并以 `nodeType=3` 注明，不读取文字、HTML、表单值、模型内容或任意属性，也不会为来源节点额外调用 `getBoundingClientRect()`。祖先归属是在 Observer 投递时判断；节点若已经卸载，不能据此还原它移动时的容器。归因记录用于排查内容、流程换页和诊断面板的位移，不改变原始累计分数；浏览器提供的最多 5 个来源也不保证覆盖事件的全部贡献。

## 导出格式

JSON 的 `schemaVersion` 为 `dali.dispatch.performance.1`，包含：

- 采样标签、开始/结束时间、视口尺寸、像素比和 URL 路径（不记录查询参数）。
- `capabilities`：当前浏览器支持的测量 API。
- `counts`、`frameStatistics`：整段汇总。
- `phaseTimeline`、`phases`：阶段进入时间、累计时长与阶段计数。
- `series`：带相对时间和阶段标签的长任务、布局偏移、帧间隔、节点变更、位置矩形、渲染 hook 原始记录。
- `definitions`：指标定义及测量边界，随文件保留。
- `truncated`：每种原始序列超过 24,000 条后未保存的条数。汇总计数仍继续累积；P95 只根据保留的帧间隔计算，`retainedIntervalCount` / `truncatedIntervalCount` 显式说明范围。

只记录页面状态分类与性能数值，不读取自然语言需求、模型参数、计算结果内容、批注或用户身份。对照标签是操作者主动输入的文本，不应填入敏感信息。

## 对照验收

应固定浏览器、窗口大小、缩放、设备像素比、任务、操作顺序与前后台状态。开始采样后完成同一段操作，再停止；尽量排除网络请求启动、标签切换等与目标渲染路径无关的差异。诊断自身有开销，所以两组必须使用相同的诊断模块。

如果验收暂时采用同一版本内「整块视图替换」与「局部更新」两条路径，报告应明确称为**同内容、同操作条件下的渲染路径对照**。这不等于已测量历史版本所有功能的真实浏览器性能。临时对照路径开关由验收代码负责，在交付前删除；本模块不包含旧路径选择功能。

先比较 `viewReplacements`、`inputReplacements`、公式/SVG 替换估算和新增元素总量，再结合长任务、RAF 间隔及位置变化解释体验。单次采样的长任务和 RAF 有系统噪声，不能只凭一次数值差异宣称固定性能提升比例。

## 自动化测试

```sh
node --test tests/dispatch-diagnostics.test.mjs
```

测试覆盖普通访问无副作用、显式启用与按钮操作、DOM 就绪、节点计数不强制布局、500 ms 几何采样、阶段归属、布局偏移来源上限与字段边界、后台间隔排除、停止/重置/离页清理、不支持 API 的提示、导出数据范围及 PA 状态不变。这些是虚拟时钟与浏览器 API 边界测试，不能替代真实浏览器的性能采样和视觉验收。
