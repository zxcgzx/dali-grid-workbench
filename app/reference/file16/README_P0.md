# 课题4 Baseline V1 · P0 MATLAB 程序包运行说明

## 1. 这套程序做什么

以 `pasExp_20261004_153500_1.txt` 为唯一原始断面，依次完成：

STEP0 环境与COPT接口检查 → STEP1 只读解析、多重图拓扑审计、生成 `raw` / `equivalent_v1` 算例及修订记录 → STEP2 MATPOWER ACPF复现断面 → 对每个电压惩罚权重（默认 100、10、1000 $/p.u.）：STEP3 固定拓扑 AC-OPF → STEP4 COPT代理OTS（真实二进制开关变量，MIQP）→ STEP5 MATPOWER AC校核 → 主权重下逐条开断的独立参考 → 统一评价与汇总。

COPT 代理模型为“在 AC-OPF 解处的一阶线性化 AC 潮流 + 二次网损代理”，含 Big-M 开断析取、角差、额定值八边形、电压软约束与开断数约束。它只给出代理模型和候选集内的最优，不是 AC-OTS 全局最优证书，最终以 MATPOWER 统一 AC 评价为准。

## 2. 运行前准备

1. MATLAB 建议 R2020a 及以上（程序注释为UTF-8中文；更早版本注释可能乱码，不影响运行）。
2. MATPOWER ≥ 7.0（需要 `toggle_softlims`）。在 MATPOWER 根目录执行一次 `install_matpower(1,1,1)`。
3. COPT 的 MATLAB 接口：命令行输入 `which copt_solve` 能找到即可；找不到就把接口目录填到 `dali_p0_config.m` 的 `cfg.copt_matlab_path`。
4. 把本文件夹全部 `.m` 文件与 `pasExp_20261004_153500_1.txt` 放在同一目录（否则改 `cfg.txtfile`）。

## 3. 运行

```matlab
cd 本文件夹
run_dali_p0
```

默认全部跑完约几分钟（逐条开断参考含28次 AC-OPF，可在配置中设 `cfg.run_enum_reference = false` 跳过）。所有输出在 `out_P0\`；出错时完整报错写入 `P0_log_*.txt`，不必截图。

## 4. 需要上传的结果

优先上传整个 `out_P0` 文件夹（打包）。至少需要：

| 文件 | 内容 |
|---|---|
| `P0_log_*.txt` | 完整日志（含COPT冒烟测试、求解日志、所有自检） |
| `P0_summary_*.txt` | 一页式摘要 |
| `P0_compare.csv` | 各方案统一AC评价（S0断面复现 / S1固定拓扑OPF / S2a仅改拓扑 / S2 OTS拓扑OPF） |
| `P0_ots_copt.csv` | COPT状态、耗时、规模、所选开断、代理收益与AC校核结论 |
| `ots_enum_reference_v100.csv` | 逐条开断：代理ΔJ与AC ΔJ对照 |
| `topology_check.csv` | 1000/931/839/775/225/67/29/196/28 是否全部 PASS |

`revision_log.csv`、`branch_calibration.csv`、`candidate_whitelist.csv`、`gen_permission_trial.csv`、`case905_baseline_v1.m` 为可追溯材料，供汇报和数据方核对。

## 5. 主要临时假设（全部在 `dali_p0_config.m`，均未经数据方确认）

- 源VA按弧度；源BR_B按每端值，MATPOWER总电纳取2倍。
- 阻抗逐条择优：在“原值 / X变号 / R,X除以TAP / 两者组合”中选两端复功率误差最小者，改善>0.01 MVA才采用；逐条记入修订表。该校准用到了导出潮流，不是独立验证。
- 175、314 的负PD置0；176 两台对冲等值机组合并为净PG≈3.573 MW，PD保留（注意：176残差恰为2×3.573 MW，净出力符号待数据方确认）。
- 外网边界175/176/314电压固定在断面值；175主机组为唯一可变有功（外网平衡）。
- PQ母线无功缺额按BS等值补足（阈值0.01 Mvar，含少量感性），只是等值，不是可投切电容器。
- RATE_A按额定电流(A)解释并按首端电压折算MVA，OPF采用电流限值；断面本身已超额定的支路（预计源第942行，110/6 kV主变）仅在优化中放宽到断面值×1.1，评价中仍计为过载。
- 本地机组有功固定在断面值；无功按功率因数试验范围（滞后0.85/超前0.95，且包含断面QG）。
- 目标：1 $/MWh × 网损 + vpen × 电压越限总量(p.u.)；COPT与MATPOWER使用同一权重，比较只看统一AC评价的 J_AC。

## 6. 已知风险（第一次运行最可能需要调整的地方）

- COPT MATLAB 接口的字段写法：STEP0 冒烟测试会自动探测约束写法（lhs/rhs 或 sense）与二次项约定；若两种都失败，日志里会打印返回字段名，据此修改 `dali_copt_call.m`。
- MATPOWER 版本差异：`opf.start`、`opf.softlims.default` 等选项不存在时会提示并跳过；交流再调度使用 MATPOWER MIPS；失败时尝试 MIPS step_control。COPT 用于 MIQP 代理模型。
- 程序未在本地 MATLAB 实际运行过；建模公式已用 Python 原型核对（断面复现、线性化导数、网损代理在基点精确、可行点满足全部约束）。
