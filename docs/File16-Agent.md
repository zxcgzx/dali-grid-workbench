# File16 Agent 建模与求解校核

调度人员可以从首页或侧栏的 **常用调度场景** 选取需求模板。技术人员可以从 **模型配置 → 建模与求解校核** 按场景名称选择任务，点 **开始校核** 生成当前工作台的校核报告。界面使用场景名称，程序、回执和导出数据继续使用原有编号。

工作台题库共 20 道。7 道原题来自晓涵提供的 `Dali905_File16_Benchmark/tasks`。另有 13 道组合题（C01–C13），每题在同一断面叠加两项或三项原题要求。C07 将 L428 计划检修与 B3 负荷上调 10% 组合，C11 将 B3 负荷和电压调整与机组群限发组合。

晓涵提供的 `mini-swe-agent-网站/scripts/run_dali905.py` 可独立作答 7 道原题。每次作答从独立的 starter 仓库开始，Agent 读取题面、询问口径、修改 MATLAB 模型并提交。评测器在干净副本中重放提交，有对应冻结参考时再比对。网页按原题题号启动程序，读取本次运行的 `summary.json`。

## 测试网站的建模与求解

在校核窗口选择场景，点击 **开始校核**。平台把需求原文送入当前工作台的单断面识别、编译和方案计算流程，完成后自动打开校核报告。展开检查项可以查看期望值、平台输出和差异。报告可下载，同一会话中可从该场景再次查看。

展开 **历史 Agent 校核记录** 可查看此次交付的离线记录。来源为 `wangzhan_ceshi_20261210.tar.gz` 内 Qwen3.8-27B 的 20 场景归档。初次运行、超时复跑和复测共 30 次。最终有 16 个场景通过、2 个运行超时、2 个提交后数值校核未通过。记录按场景列出批次与结论，当前工作台校核另行生成报告。

20 道题都检查编译后的模型规格，包括设备、参数、目标项和业务约束。组合题逐项检查同一模型里的每项要求。Q1、Q2 另有出题人的冻结参考，用于核对本次求解器返回的数值。代理目标和交流评分等报告字段的绝对误差容限为 0.001，机组有功为 0.01 MW，支路两端有功为 0.02 MW，设备投退状态须一致。报告列出比较范围。原 MATLAB 评测器的 MPS 矩阵复验单独进行。

未连接求解服务时，平台完成模型编译和检查，报告将本次求解标为“未验证”。已在本地配置 **优化求解服务** 时，平台会将当前模型与测试编号提交给该服务。组合题收到本次回执后，按题目检查可从回执核实的条件，例如检修线路是否退出、机组出力之和是否超限。当前工作台尚未接入与 13 个组合模型口径一致的独立数值基准，求解最优性仍待验证。归档的离线 Agent 记录采用其配套基准。

在 **常用调度场景** 选择相应组合场景，点击 **使用模板** 和 **一键调度**，可以查看该场景预先计算的交流方案、设备状态和运行指标。校核报告中的“本次求解”需要本次提交模型后生成的求解回执。

Q1、Q2 和 C01–C13 也支持离线核对外部求解回执。在报告中展开 **使用外部求解结果**，点击 **下载本次求解请求**。求解服务实际计算后，将回执 JSON 选回同一测试报告。回执须使用 `905-result.1`，携带与请求一致的 `evaluation_id`、`spec_hash`、`model_version`、断面标识和题号，包含 `computation_id`、`executed_solver`、`solver_executed_now: true`、单位、设备顺序和单断面的完整状态数组。题目评分字段使用原包 `result.json` 的命名，放入 `file16_report` 或 `periods[0].business_metrics`。页面目标默认按交流总分核对，使用代理目标时将 `objective_metric` 指定为 `proxy_objective`。文件核对结论独立显示，执行来源需查求解服务日志。[求解接口及设备数组](计算服务接入清单.md)

## 在本机运行晓涵 Agent 独立作答

双击网站文件夹里的 **启动平台.bat**，进入 **模型配置 → 建模与求解校核**，选择原始场景并展开 **晓涵 Agent 独立运行**。Windows 网站服务会连接本机 WSL 的 Ubuntu。在 Linux 主机上可直接运行 `python3 app/server.py`。

窗口会列出实时运行还缺哪些条件。条件齐全后，点击 **运行晓涵 Agent**。原程序先在沙箱内验证 MATLAB、MATPOWER 和一个 2001 变量的 COPT 算例，随后才调用模型。每次运行的独立报告写在私有目录的 `runs/web-<编号>/` 下。Q1、Q2 有冻结参考可用于判分，其余场景的回放结果会注明是否有参考。

## 运行端配置

网站默认从与网站文件夹同级的 `file16-runtime` 读取原 Agent、私有 `.env`、`Dali905_File16_Benchmark` 和 `matpower8.1`。模型默认使用 Qwen，也支持原包的 DeepSeek 配置。Ubuntu 的 Agent Python 优先使用 `~/.local/share/dali-file16/venv/bin/python`。Windows 可用 `DALI_FILE16_WSL_DISTRO` 指定其他已安装的发行版。

启用本地实时评测需要已激活的 Linux MATLAB，以及能求解上述规模的 Linux COPT 许可证。若采用晓涵原来的求解主机，也可将网站和相邻的私有目录部署到该主机，以 SSH 转发访问本地端口 8770。

安装路径不同时，可在 `file16-runtime/linux-paths.json` 填入实际路径。支持下表中的字段和同名 Linux 环境变量。环境变量优先，相对路径以该 JSON 所在目录为基准。改好配置后重新打开题库即可复查。

| 字段 | 用途 |
| --- | --- |
| `DALI_FILE16_MATLAB_ROOT` | Linux MATLAB 安装目录，其中有 `bin/matlab` |
| `DALI_FILE16_ACTIVATION_HOME` | 原程序读取 `.MathWorks` 和 `.matlab/credentials` 的已激活 Linux 用户目录 |
| `COPT_HOME`、`COPT_LICENSE_DIR` | 包含 `lib/libcopt.so` 的目录，以及包含 `license.dat`、`license.key` 的授权目录 |
| `MATPOWER_HOME`、`COPT_MATLAB_LIB` | MATPOWER 工具箱和三个 Linux COPT MEX 的位置 |
| `DALI_FILE16_HARNESS`、`DALI_FILE16_PYTHON` | 原 Agent 工程与运行它的 Linux Python |
| `DALI_FILE16_PROVIDER` | `qwen` 或 `deepseek` |
