# File16 Agent 题库与实时评测

在首页“需求输入”的“试试这些需求”旁打开 **Agent 题库**。选择题号可以查看上传包中的原始题面、出题人给的澄清答复和当时的评测记录。点击“填入需求”后，可以编辑并发送题面，继续网站原有的建模流程。

上传的 `mini-swe-agent-网站/scripts/run_dali905.py` 是作答与评测程序。题面来自同包的 `Dali905_File16_Benchmark/tasks`。每次作答从独立的 starter 仓库开始，Agent 读取题面、询问口径、修改 MATLAB 模型并提交。评测器在干净副本中重放提交，有对应冻结参考时再比对。网页按题号启动原程序，读取本次运行的 `summary.json`。原始记录中有“通过”“未通过”和“回放成功、缺参考未判分”三类结论。

## 在本机使用

双击网站文件夹里的 **启动平台.bat**，进入 **需求输入 → Agent 题库**。Windows 网站服务会在打开题库时连接本机 WSL 的 Ubuntu。网站其他调度功能继续使用原服务。在 Linux 主机上可直接运行 `python3 app/server.py`。

题库会列出实时评测还缺哪些运行条件。条件齐全后，选择 Q1 并点击 **运行 Agent 评测**。原程序先在沙箱内验证 MATLAB、MATPOWER 和一个 2001 变量的 COPT 算例，随后才调用模型。每次运行的独立报告写在私有题库目录的 `runs/web-<编号>/` 下。Q1、Q2 有冻结参考可用于判分，其余题的回放结果会注明是否有参考。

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
