function cfg = dali_p0_config()
%DALI_P0_CONFIG  课题4 Baseline V1 (P0) 的全部设置与临时假设。
%   只改这一个文件即可。每一项假设都会写入日志 / revision_log.csv，
%   均为“未经数据方确认”的试验配置，不代表真实设备语义或调度权限。

here = fileparts(mfilename('fullpath'));

%% ---------------- 路径 ----------------
cfg.txtfile          = fullfile(here, 'pasExp_20261004_153500_1.txt'); % 原始TXT（只读，不会被修改）
cfg.outdir           = fullfile(here, 'out_P0');                        % 所有输出
cfg.matpower_path    = '';  % MATPOWER 不在 path 时填根目录，如 'D:\matpower8.0'
cfg.copt_matlab_path = '';  % copt_solve 不在 path 时填 COPT 的 MATLAB 接口目录
cfg.expected_sha256  = '85f724d78dfed663da29127f0da1b1cab71ace41e72c6e6cf6acea697d08509c';

%% ---------------- 拓扑审计期望值（修订版报告口径） ----------------
cfg.expect = struct('branch_on', 1000, 'simple_edges', 931, 'simple_bridges', 839, ...
    'multigraph_bridges', 775, 'nonbridge', 225, 'parallel_groups', 67, ...
    'nonbridge_tap0', 29, 'nonbridge_tapnz', 196, 'cand_after_excl', 28);

%% ---------------- 数据转换（临时假设） ----------------
cfg.conv.va_unit   = 'rad';   % 源VA按弧度（反算支持）；'deg' 为字面解释
cfg.conv.b_factor  = 2.0;     % MATPOWER总BR_B = 2 * 源BR_B（源为每端值的假设）
cfg.conv.imp_policy = 'perbranch_bestfit';
%   'perbranch_bestfit' : 逐条在 {原R/X, X变号(损耗符号判据), R/X除以TAP, 二者组合}
%                         中选两端复功率误差最小者，且改善 > imp_min_improve_MVA 才采用
%   'none'              : 全部保留原R/X
%   'rule_all'          : 对照用，相当于审计脚本 H5 的统一规则（不推荐作为正式口径）
cfg.conv.imp_min_improve_MVA = 0.01;

cfg.boundary.buses           = [175 176 314];
cfg.boundary.zero_PD_buses   = [175 314];   % 疑似重复计入的负PD置0（原值记入日志）
cfg.boundary.merge_gen_buses = 176;         % 176 对冲等值机组合并（净PG约3.573 MW），PD保留
cfg.boundary.fix_voltage     = true;        % 外网边界母线电压固定在断面值（AC与COPT一致）
cfg.boundary.forbidden_pairs = [175 176];   % 禁止作为OTS开断变量的端点对（每行一对）

cfg.qeq.mode           = 'BS';   % PQ母线无功缺额等值：'BS'(随V^2) | 'QD'(恒定注入) | 'none'
cfg.qeq.threshold_Mvar = 0.01;   % |缺额| 大于此值才补；这是等值，不是可投切电容器
cfg.qeq.allow_negative = true;   % 是否允许负BS（感性）等值

%% ---------------- 支路额定值解释 ----------------
cfg.rate.unit = 'A';
%   'A'   : RATE_A 数值规律与额定电流(A)吻合（35/10kV主变 132A=8MVA@35kV 等），
%           按首端 BASE_KV 折算 S = sqrt(3)*kV*I/1000，OPF采用电流限值
%   'MVA' : 字面按 MVA 解释（与旧报告11.43%口径一致）
cfg.rate.enforce_in_opf = true;
cfg.rate.relax_preexisting = true;   % 断面已超额定的支路：优化中限值放宽到断面值*margin（仍按原额定评价越限）
cfg.rate.relax_margin = 1.10;        %   否则有功固定的机组出线会使 OPF 直接不可行（如源第942行 110/6kV 主变）

%% ---------------- 机组权限（试验配置，非真实权限） ----------------
cfg.gen.p_policy = 'fixed_snapshot';   % 本地机组有功固定在断面值；仅175主机组（外网平衡）可变
cfg.gen.q_policy = 'pf_trial';         % 'pf_trial' | 'raw'(±1000占位) | 'fixed_snapshot'
cfg.gen.pf_lag   = 0.85;               % pf_trial: Qmax = tan(acos(0.85))*max(PG,0)，且不小于断面QG
cfg.gen.pf_lead  = 0.95;               % pf_trial: Qmin = -tan(acos(0.95))*max(PG,0)，且不大于断面QG
cfg.gen.slack_P_range = [-5000 5000];  % 175主机组（外网等值）有功范围 MW

%% ---------------- 目标函数（MATPOWER 与 COPT 权重一致） ----------------
cfg.obj.c_loss    = 1.0;              % 评分单位/MW，网损代理权重（不是真实发电成本）
cfg.obj.vpen_list = [100 10 1000];    % 电压越限惩罚评分单位/p.u.；第1个为主方案，其余为权重灵敏度
cfg.vlim.opf_source = 'file';         % 'file'(文件0.90/1.05) | 'taskbook_proxy'(110/35kV用0.97~1.07)

%% ---------------- AC-OPF ----------------
cfg.opf.solver           = 'MIPS';
cfg.opf.max_it           = 500;
cfg.opf.verbose          = 1;

%% ---------------- COPT 代理OTS ----------------
cfg.ots.kmax             = 1;     % 最多开断条数（P0：0~1）
cfg.ots.candidate_rows   = [];    % 空 = 使用28条初筛候选；台账确认后可填白名单（源Branch行号）
cfg.ots.theta_trust      = 0.3;   % |Δθ| 信赖域 rad
cfg.ots.dv_trust         = 0.05;  % |ΔV| 信赖域 p.u.
cfg.ots.angdiff_open_max = 0.35;  % 候选支路两端角差上限 rad（≈20°，用于Big-M）
cfg.ots.switch_cost      = 0.01;  % 每开断一条的微小成本（评分单位），避免目标相同时的无意义开断
cfg.ots.max_nogood       = 20;    % kmax>1 时连通性 no-good 割的最大次数
cfg.copt.time_limit = 60;
cfg.copt.rel_gap    = 1e-6;
cfg.copt.int_tol    = 1e-9;
cfg.copt.threads    = 0;          % 0 = COPT 默认

%% ---------------- 评价口径 ----------------
cfg.taskbook.v_kv   = [110 35];      % 任务书：220kV变电站110kV和35kV母线 -3%~+7%（无变电站映射，按电压等级代理）
cfg.taskbook.v_band = [0.97 1.07];

%% ---------------- 其它 ----------------
cfg.run_raw_pf         = false;   % 对字面raw算例跑潮流（仅对照，默认关）
cfg.run_enum_reference = true;    % 逐条开断 AC-OPF 独立参考（不是COPT优化，约需数分钟）
end
