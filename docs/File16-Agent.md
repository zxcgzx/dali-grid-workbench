# 运行方式智能调整平台：外部能力验证与研发归档

被测对象是运行方式智能调整平台。首页 **需求对话** 标题栏右上角的 **建模与求解评测** 可查看历史归档，并对所选场景生成本次报告。评测沿用工作台的自然语言需求和一键调度流程，不切换模式或按调用方选择计算分支。晓涵 Agent 等外部调用方也可以通过浏览器中的同一业务函数提交需求。

## 获取本次调度的模型与结果

在工作台初始化完成后，从新建的独立任务提交一条完整调度需求。下面是在页面上下文执行的示例，调用的是“一键调度”按钮使用的函数，不是 GitHub Pages 上的 HTTP 服务。

```js
async function dispatch(prompt) {
  const {dispatch, state} = window.PA;
  if (typeof prompt !== 'string' || !prompt.trim()) throw Error('请输入调度需求');
  const result = await dispatch.autoDispatch(prompt);
  if (!result || result !== dispatch.currentResult() || !state.compiled) {
    throw Error('本次调度未产生有效结果');
  }
  return structuredClone({
    taskId: state.task.id, modelVersion: state.active,
    model: state.compiled, result,
    source: window.PA.resultSourceDescription(result)
  });
}
```

已有任务中的新输入按正常工作台规则处理为补充条件。不同需求应分别新建任务。缺少条件、停止、接口失败或模型更新时，不使用上一条结果。外部调用方自行保存输出、核对模型与数值并撰写报告。业务调用不传评测编号，不注入参考值，也不强制切换求解器。

对原始条件与模型一致的既有方案，工作台可返回历史计算记录与本次复核信息。四小时档案、预计算方案、导入文件不能作为本次实时求解的证据。新模型需要可用的求解服务；实算结论应核对求解记录、模型版本、指纹、求解任务号及服务日志。参见[计算服务接入清单](计算服务接入清单.md)。

## 研发归档

- 20 个调度场景由 7 个基础场景和 13 个组合场景组成。研发资料保留原始编号和映射，见 `app/data/file16-agent-tasks.js`。工作台仅提供可编辑的自然语言模板。
- `app/data/file16-history.js` 保存 `wangzhan_ceshi_20261210.tar.gz` 中 Qwen3.8-27B 的 20 个场景、30 次离线运行。最终归档为 16 个通过、2 个运行超时、2 个提交后数值校核未通过。模型、求解状态、目标值、设备决策、物理约束、报告指标及各次回放信息沿用原记录。这些不是当前网站的一次新求解。
- 报告、图表和回执校核代码位于 `app/file16-agent-ui.js`、`app/file16-agent.css`、`app/file16-platform-test.js`、`app/file16-model-check.js` 和 `app/file16-solve-check.js`。打开窗口不会自动执行评测，历史结果与本次报告分开显示。
- 模型校核覆盖 20 个场景。Q1、Q2 的冻结参考用于数值对照：代理目标、交流评分等字段绝对误差容限为 0.001，机组有功为 0.01 MW，支路两端有功为 0.02 MW，投退状态须一致。组合场景的条件核对不能证明全局最优性。原 MATLAB 评测器的 MPS 矩阵复验仍单独进行。
- 研发工具离线导入 Q1、Q2 或 C01–C13 求解回执时，仍用 `evaluation_id` 校验文件归属。回执采用 `905-result.1`，需核对 `spec_hash`、`model_version`、断面、场景、`computation_id`、`executed_solver`、`solver_executed_now`、单位、设备顺序及完整状态。评分字段取自 `file16_report` 或 `periods[0].business_metrics`。该文件协议不改变工作台求解请求。

## 独立运行环境

原始 `mini-swe-agent-网站/scripts/run_dali905.py` 从独立 starter 仓库运行 7 个原始场景，修改 MATLAB 模型并由原评测器重放。它的独立运行记录与本平台调度输出分开保存；启动该程序本身不等于评测了本平台。

服务版保留 `GET /api/file16-agent/status`、`POST /api/file16-agent/runs` 和 `GET /api/file16-agent/runs/{id}` 供原研发工具使用。Windows 版连接 WSL Ubuntu；Linux 可运行 `python3 app/server.py`。独立运行先验证 MATLAB、MATPOWER 和 2001 变量的 COPT 算例，报告保存于私有目录 `runs/web-<编号>/`。静态网页不提供这些本机接口。

## 运行端配置

网站默认从与网站文件夹同级的 `file16-runtime` 读取原 Agent、私有 `.env`、`Dali905_File16_Benchmark` 和 `matpower8.1`。模型默认使用 Qwen，也支持原包的 DeepSeek 配置。Ubuntu 的 Agent Python 优先使用 `~/.local/share/dali-file16/venv/bin/python`。Windows 可用 `DALI_FILE16_WSL_DISTRO` 指定其他已安装的发行版。

启用本地实时评测需要已激活的 Linux MATLAB，以及能求解上述规模的 Linux COPT 许可证。若采用晓涵原来的求解主机，也可将网站和相邻的私有目录部署到该主机，以 SSH 转发访问本地端口 8770。

安装路径不同时，可在 `file16-runtime/linux-paths.json` 填入实际路径。支持下表中的字段和同名 Linux 环境变量。环境变量优先，相对路径以该 JSON 所在目录为基准。改好配置后通过运行端状态接口复查。

| 字段 | 用途 |
| --- | --- |
| `DALI_FILE16_MATLAB_ROOT` | Linux MATLAB 安装目录，其中有 `bin/matlab` |
| `DALI_FILE16_ACTIVATION_HOME` | 原程序读取 `.MathWorks` 和 `.matlab/credentials` 的已激活 Linux 用户目录 |
| `COPT_HOME`、`COPT_LICENSE_DIR` | 包含 `lib/libcopt.so` 的目录，以及包含 `license.dat`、`license.key` 的授权目录 |
| `MATPOWER_HOME`、`COPT_MATLAB_LIB` | MATPOWER 工具箱和三个 Linux COPT MEX 的位置 |
| `DALI_FILE16_HARNESS`、`DALI_FILE16_PYTHON` | 原 Agent 工程与运行它的 Linux Python |
| `DALI_FILE16_PROVIDER` | `qwen` 或 `deepseek` |
