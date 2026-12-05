# 动态建模流接口

## v1.5：L-Bas / L-Pro 与 File16 业务基准

现行类型仅为 `L-Bas`（显式参数替换、保留模型结构）与 `L-Pro`（结构扩展与显式参数）。
默认是 **1 个断面、15 分钟**。File16 是断面文件标识，不能解释成 16 个时段。
用户附件中的 Q1—Q4 是业务题号，四题都按 L-Pro 执行，各自独立求解。

`GET /api/benchmark` 返回 `data/file16-benchmark.json`。该目录由
`python app/tools/build_benchmark.py` 从 `data/file16-evidence.json` 生成，统一提供题面、
澄清、规格、渲染用数学式、校验模板与附件参考答案。前端和 Python 使用同一份目录，
不各自拼写目标或约束。数学式存为标准 TeX 输入，页面直接渲染，不默认展示源码。

### 精确匹配与结果来源

只有完整题面或已提供的现场改写精确匹配时才绑定基准任务；只输入题号、修改数字、
设备或时间不能继续拿原题答案。匹配时仍产生待确认草稿，全部条件的 `confirmed=false`。
Q1—Q4 的数值答案来自附件 `verified/Q*/result.json`，状态应写作“附件参考结果”。
当前流与目录编译都不调用 COPT，不能将参考解标为本次实时求解。三个 L-Bas 参数例子
不含对应的参考答案或已求解 MPS。

规格增加 `benchmark`，包括 `id`、`schema_version`、`source_sha256`、`kind` 和 `frozen`。
标准题的数学字段及澄清需与目录一致；修改任一系数或添加约束后，冻结规格校验失败，
必须按自定义模型重新建模。审核确认状态和已授权题面改写不改变数学 `spec_hash`。

### COPT 模型与交流复核

共同目标是二次网损代理、电压松弛惩罚（100）和主动开断费用（0.01）。Q1、Q3、Q4
再增加每 MWh 权重 10 的弃电项，弃电按 0.25 小时积分；Q2 没有弃电项。
网损采用参考实现含支路充电补偿的二次代理，不把开关乘入二次项形成新的高阶模型。

- Q1：81 号机组由调令前 6 MW 精确下调到 5 MW；235 号线保持投运，首末端有功绝对值
  都不得超过 `0.8 × 18.186533540094988 = 14.549226832075991 MW`。
- Q2：428 号线固定检修停运；先求检修拓扑交流基点，再构建 COPT 代理。检修不占主动
  开断名额、不收主动开断费；允许候选为 27 条，无新能源出力覆盖。
- Q3：两台总装机 20 MW 的 55% 对应合计 11 MW；每台在 0—6 MW 内分配，不强制各 5.5 MW。
- Q4：首端 `PF190 + PF191 ≤ 14 MW`，方向从母线 204 向外，权重均为 +1；两线保持在线，
  各线热稳限额继续有效。此题不包含 Q3 的 55% 机组群约束。

源 `RATE_A` 为 **A**，按首端额定 kV 换算 `√3 × kV × A / 1000` 为额定功率。
交流电流热稳限制还包含对应端电压幅值，不能直接把源电流数字当作固定 MVA 上限。
设备编号遵循源 Gen/Branch 表从 1 开始的行号，不能替换为接入母线编号。

COPT 求解线性化交流 MIQP，随后在所选拓扑做交流再调度与校核。参考解仍有非零电压
软越限，不能报告“所有电压达标”，也不能将代理最优称为非凸 AC-OTS 全局最优。
通用 AC-OPF/Pyomo 方程本身含非线性三角项；虽默认协同求解器为 COPT，提交前仍需要
约定的代理构建与交流复核服务，不会通过改标签把非线性模型变成 COPT 已求解模型。

### 可复现模型包

`POST /api/model/package` 对 File16 题返回包含 `build.py`、`run_file16.m`、专用构建器、
MATLAB 参考程序、对应题目的原始 MPS、结果 JSON、回放记录和 CSV 的 ZIP。
`benchmark_model.create_package(spec, case=None)` 返回同一 ZIP 的 `bytes`，供离线包与
在线静态下载共用。运行 `python build.py` 只检查规格并准备入口，不运行求解器。
Q1—Q4 需在装有 MATPOWER 与 COPT MATLAB 接口及许可证的 MATLAB 中显式执行
`run_file16`，新结果输出到 `output`。L-Bas 示例没有对应已求解矩阵，需按导出参数重建。

Python 流与目录测试仅用标准库：`python app/tests/test_dynamic_modeling.py`。
通用 Pyomo 结构构建测试 `app/tests/test_engine.py` 另需安装 `app/requirements.txt`；
未安装 Pyomo 的环境不能据此声称已验证通用求解模型的实际构建。

`POST /api/model/stream` 用于把现有规则解析与模型编译按真实阶段送到工作区。
它不调用求解器，不执行生成的 Python，不修改服务端任务，也不自动确认需求或模型。

## 请求

先读取 `GET /api/session`，将返回 token 放入 `X-Platform-Token` 请求头。
与现有写接口相同，请求必须来自平台允许的本机同源地址。

```http
POST /api/model/stream
Content-Type: application/json
X-Platform-Token: <session token>
```

三种请求方式：

```json
{"prompt":"将母线B3的有功负荷提高10%；保持模型结构不变。"}
```

```json
{"spec":{"case_id":"DALI905","...":"现有完整2.0模型规格"}}
```

```json
{"base_spec":{"case_id":"DALI905","...":"当前完整模型规格"},"prompt":"将母线B3的有功负荷提高15%"}
```

第二、三个例子只是字段说明，实际必须传入完整规格。非空 `spec` 优先于 `base_spec` 和 `prompt`。
`prompt` 为 1—40000 字；请求体最多 2000000 字节。

## 响应

成功开启流后为 HTTP 200、`Content-Type: application/x-ndjson; charset=utf-8`。
每条事件是独立 JSON，以换行结束并立即 flush。客户端需要使用流式 UTF-8 解码器，
跨网络分块保存未完整的行，不能假定一次网络读取就是一条事件。

统一事件字段：

| 字段 | 含义 |
| --- | --- |
| `type` | `started`、`analysis`、`compiled`、`complete` 或 `error` |
| `seq` | 从 1 连续递增的事件序号 |
| `source` | 从需求进行规则解析时为 `local-rules`；编译已提供规格时为 `provided-spec` |
| `elapsed_ms` | 本次服务器流开始后的实际经过毫秒数，不是进度百分比 |
| `data` | 事件载荷 |

正常事件顺序及载荷：

1. `started`：`{mode: "analyze" | "compile" | "revise", case_id: "DALI905", solver_called: false}`。
2. `analysis`：完整模型规格，结构与 `/api/analyze` 一致。缺失数值保留 `null` 与追问。
3. `compiled`：完整编译结果，结构与 `/api/compile` 一致，包含 `spec`、`spec_hash`、
   `changes`、`variables`、`objective`、`formulas`、`scale`、`code`、`code_language`、`status`。
4. `complete`：`{spec_hash, status: "draft", requires_review: true, solver_called: false}`。

没有人工延时、模拟 token 或模拟进度。由于本地解析较快，多条事件可能在同一网络块内收到。
前端可给真实收到的模型区块添加过渡动画，但不应把本地规则输出标成远程大模型输出。
已配置外部模型产生的规格，可以用 `spec` 方式进入相同编译与展示流程。

## 保留当前模型的局部修改

`base_spec` 与 `prompt` 配对使用时，`mode` 为 `revise`、`source` 为 `local-rules`。
服务器先校验基础规格，再做保守、确定性的修改。其他参数、配置、目标权重和来源均保留。

支持的明确指令示例：

- `B3负荷提高15%`：替换 B3 的 PD 修改，其他对象保留；比例相对于原始断面。
- `每时段最多开断2条`：更新开断上限，需已有 OTS 或同时明确要求扩展为 OTS。
- `增加电压偏移目标`：保留现有目标与权重，新增权重为 1 的电压偏移项。
- `删除动作预算`、`移除动作预算`：只移除 `switch_budget`，不删除其他约束。
- `采用4个时段；每时段30分钟`：修改明确提出的时域设置。全时域补丁随新时域更新；
  会截断已有分时补丁的缩短操作被拒绝，需改用结构化配置。
- `扩展为OTS`、`启用机组启停`、`基础模型切换为DC-OPF`：仅修改明确提出的模型结构项。

每条新修改加入 `conditions`，`confirmed=false`，文字标为“修改（以本次为准）”。原始需求留在
`prompt`，修改原文追加到 `clarifications`，保证参数来源和数值回译可追溯。
被完全覆盖的旧条件加 `superseded_by` 指向新条件。前端应保留其历史，但在当前需求确认中
过滤 `superseded_by` 条件。若旧条款还包含其他参数、约束或模型定义，则保留审核，不能整体隐藏。

修改指令按分号、句号、换行或逗号分句。一个请求中存在未识别、未知对象、缺少明确数值、
同项冲突或不支持的指令时，整个修改失败，不会产生部分成功草稿。服务器返回
`error` 且 `stage="analysis"`；前端保留原工作区，提示补充信息或改用完整需求 / 模型 API。
这是一组有限规则，不声称支持任意自然语言模型编辑。

## 异常与取消

鉴权、来源、JSON 格式、体积和空需求错误在流开启前返回普通 JSON 4xx。
流开启后的处理错误以 `error` 结束：

```json
{"type":"error","seq":3,"source":"local-rules","elapsed_ms":1,"data":{"message":"未找到对象 B999999","stage":"compile"}}
```

`stage` 为 `analysis` 或 `compile`；`error` 之后不发送 `complete`。
前端应保留已经收到的 `analysis`、来源与追问供用户修正，并禁用“应用”及代码导出。
如果连接在 `complete` 或 `error` 之前结束，应按中断处理，不能当成生成成功。

前端使用 `AbortController.abort()` 取消请求。服务端在阶段边界检查连接，并在连接关闭或
写入失败时停止后续阶段和事件；已进入的同步解析或编译会完成当前调用，不支持中途强制终止。

## 应用草稿

流事件仅产生草稿。用户审阅并确认需求后，仍可通过既有 `POST /api/compile` 对当前编辑后的
规格重新编译，再进入平台现有版本管理、数学模型确认、校验和外部求解流程。
`complete` 不代表模型通过专业校验，更不代表存在求解结果。
