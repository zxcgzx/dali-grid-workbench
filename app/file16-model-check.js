/* Acceptance criteria transcribed from the File16 prompts and the author's clarifications.
   Expected coefficients come from the original snapshot, independently of the site's compiled catalogue. */
(function (P) {
  'use strict';
  const sourceHash = '85f724d78dfed663da29127f0da1b1cab71ace41e72c6e6cf6acea697d08509c';
  const generators = ['G81', 'G82'];
  const line235Rating = Math.sqrt(3) * 35 * 300.000001 / 1000;
  const parameters = {
    'BAS-LOAD': ['B3', 'PD', 4.601791, 4.601791 * 1.1, 'MW'],
    'BAS-VOLTAGE': ['B3', 'VMAX', 1.05, 1.04, 'p.u.'],
    'BAS-RATING': ['L235', 'RATE_A', 300.000001, 300.000001 * 0.8, 'A']
  };
  // Independently assigned assessment requirements for each combined wording.
  const load = 'BAS-LOAD', voltage = 'BAS-VOLTAGE', rating = 'BAS-RATING';
  const combinations = {
    C01: [load, voltage], C02: [load, rating], C03: [voltage, rating], C04: [load, voltage, rating],
    C05: ['Q1', load], C06: ['Q1', voltage], C07: ['Q2', load], C08: ['Q2', voltage],
    C09: ['Q3', load], C10: ['Q3', rating], C11: ['Q3', load, voltage],
    C12: ['Q4', voltage], C13: ['Q4', load, rating]
  };
  P.file16AssessmentParts = id => Object.hasOwn(combinations, id) ? [...combinations[id]] : null;
  const commonKinds = ['max_open', 'connected_network', 'full_supply'];
  const extraKinds = {
    Q1: ['renewable_bounds', 'generator_fixed', 'line_active_limit'],
    Q2: ['maintenance'], Q3: ['renewable_bounds', 'group_cap'], Q4: ['renewable_bounds', 'section_cap']
  };
  const array = value => Array.isArray(value) ? value : [];
  const sorted = values => [...values].sort();
  const show = value => {
    if (value === undefined || value === null) return '缺失';
    if (Array.isArray(value)) return value.map(item => Array.isArray(item) ? '[' + item.map(show).join('，') + ']' : show(item)).join(' / ') || '无';
    if (typeof value === 'boolean') return value ? '是' : '否';
    if (typeof value === 'number') return String(Number(value.toPrecision(12)));
    return String(value);
  };
  function equal(actual, expected) {
    if (Array.isArray(expected)) {
      return Array.isArray(actual) && actual.length === expected.length &&
        expected.every((value, index) => equal(actual[index], value));
    }
    if (typeof expected === 'number') {
      return Number.isFinite(actual) && Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected));
    }
    return actual === expected;
  }

  // Compare the mathematical tokens emitted by this compiler. Ignore TeX layout
  // and floating-point formatting while retaining signs, operands, ends and units.
  const mathTokens = {
    max:'max', min:'min', sum:'Σ', ell:'ℓ', in:'∈', notin:'∉', le:'≤', leq:'≤',
    ge:'≥', geq:'≥', times:'×', cdot:'×', left:'', right:'', quad:'', ',':'', ';':'', ' ':'', '_':'_'
  };
  function plainMath(text) {
    return text.replace(/\\mathrm\s*\{([^{}]*)\}/gu, ' $1 ')
      .replace(/\\widehat\s*\{P\}/gu, 'P̂')
      .replace(/\\([A-Za-z]+|[_,; ])/gu, (command, key) => Object.hasOwn(mathTokens, key) ? mathTokens[key] : command)
      .replace(/\s+/gu, '').replace(/_\{(\d+)\}/gu, '_$1').replace(/\^\{max\}/gu, '^max');
  }
  function tokens(text) {
    const parts = plainMath(text).match(/\d+(?:\.\d+)?(?:[Ee][+-]?\d+)?|./gu) || [];
    return parts.map(part => /^\d/u.test(part) ? Number(part) : part);
  }

  P.file16ModelCheck = function (taskId, draft, compiled) {
    const checks = [];
    function check(label, actual, expected) {
      checks.push({label, actual: show(actual), expected: show(expected), status: equal(actual, expected) ? 'pass' : 'fail'});
    }
    const spec = compiled?.spec;
    const combination = P.file16AssessmentParts(taskId);
    const parts = combination || [taskId];
    const businessId = parts.find(id => Object.hasOwn(extraKinds, id));
    const parameterIds = parts.filter(id => Object.hasOwn(parameters, id));
    if ((!parameterIds.length && !businessId) || !spec || !compiled.spec_hash) {
      return {status:'unavailable', checks:[{label:'编译产物', expected:'当前调度场景的编译模型',
        actual: !spec || !compiled.spec_hash ? '尚未取得完整编译产物' : '当前场景的校核规则待补充', status:'unavailable'}]};
    }
    const r = spec.R || {}, policy = spec.s || {}, options = array(r.candidate_ids);
    const constraints = array(policy.constraints);
    const constraint = kind => constraints.find(item => item?.kind === kind) || {};
    const renewable = ['Q1', 'Q3', 'Q4'].includes(businessId);
    const protectedLines = businessId === 'Q1' ? ['L235'] : businessId === 'Q4' ? ['L190', 'L191'] : [];

    if (combination) {
      check('组合场景及其基础场景', [spec.benchmark?.id, sorted(array(spec.benchmark?.source_ids))], [taskId, sorted(parts)]);
    }
    check('原始断面 SHA-256', spec.data_sha256, sourceHash);
    check('建模层级', spec.level, businessId ? 'L-Pro' : 'L-Bas');
    check('断面数 / 时长（分钟）', [r.periods, r.step_minutes], [1, 15]);
    check('基准及模型类型', [spec.omega?.baseline, spec.omega?.formulation], ['equivalent_v1', 'linearized_ac_miqp']);
    check('代理优化 / 交流校核', [r.solver, r.ac_validation], ['COPT', 'MATPOWER']);
    check('电压边界 / 额定电流单位', [r.voltage_bounds, r.rating_input_unit], ['soft', 'A']);
    const weights = {loss_proxy: 1, voltage_slack: 100, switching: 0.01};
    if (renewable) weights.renewable = 10;
    const objectiveTerms = array(policy.objectives);
    check('目标项', sorted(objectiveTerms.map(item => item?.kind)), sorted(Object.keys(weights)));
    check(renewable ? '网损 / 电压 / 开断 / 弃电权重' : '网损 / 电压 / 开断权重',
      Object.keys(weights).map(kind => objectiveTerms.find(item => item?.kind === kind)?.weight), Object.values(weights));
    check('主动开断上限 / 连通 / 全量供电',
      commonKinds.map(kind => constraint(kind).value), [1, 1, 1]);
    check('业务约束类型', sorted(constraints.map(item => item?.kind)), sorted([...commonKinds, ...(extraKinds[businessId] || [])]));
    check('必须投运的线路', sorted(array(policy.protected_branches)), protectedLines);
    const prohibited = businessId === 'Q2' ? ['L428'] : protectedLines;
    if (prohibited.length) {
      check('候选集中排除检修及受保护线路',
        Array.isArray(r.candidate_ids) && options.length > 0 && prohibited.every(id => !options.includes(id)), true);
    }
    check('附加约束数量', array(spec.additions).length, 0);
    const expectedPatches = parameterIds.map(id => parameters[id]);
    if (renewable) {
      check('新能源机组、可发与调令前实发（MW）',
        [r.renewable_rows, r.renewable_available_mw, r.predispatch_mw], [generators, [6, 6], [6, 6]]);
      const bounds = constraint('renewable_bounds');
      check('新能源可调边界（MW）', [bounds.entities, bounds.lower_mw, bounds.upper_mw], [generators, 0, [6, 6]]);
      check('弃电积分时间（小时）', r.period_hours, 0.25);
      for (const id of generators) {
        const fixed = businessId === 'Q1' && id === 'G81';
        expectedPatches.push([id, 'PMIN', 6, fixed ? 5 : 0, 'MW'], [id, 'PMAX', 6, fixed ? 5 : 6, 'MW']);
      }
    }
    if (businessId === 'Q1') {
      const fixed = constraint('generator_fixed'), alarm = constraint('line_active_limit');
      check('调减对象 / 原值 / 调减量 / 定值（MW）', [fixed.entities, fixed.baseline_mw, fixed.down_mw, fixed.value],
        [['G81'], 6, 1, 5]);
      check('监控线路与两端有功计量', [alarm.entities, alarm.measurement], [['L235'], 'max(abs(PF),abs(PT))']);
      check('额定有功（MW）/ 比例 / 上限（MW）', [alarm.rating_mw, alarm.fraction, alarm.value],
        [line235Rating, 0.8, line235Rating * 0.8]);
    }
    if (businessId === 'Q2') {
      const maintenance = constraint('maintenance');
      check('检修对象 / 状态 / 占开断名额 / 开断费',
        [maintenance.entities, maintenance.value, maintenance.counts_as_optional_open, maintenance.optional_open_cost],
        [['L428'], 0, false, 0]);
      check('线性化基点', r.linearization, 'maintenance_topology_acopf_first');
      check('检修场景新能源覆盖数量', array(r.renewable_rows).length, 0);
      expectedPatches.push(['L428', 'BR_STATUS', 1, 0, 'binary']);
    }
    if (businessId === 'Q3') {
      const cap = constraint('group_cap');
      check('限发组 / 单机装机（MW）/ 比例 / 合计上限（MW）',
        [cap.entities, cap.installed_mw, cap.fraction, cap.value], [generators, [10, 10], 0.55, (10 + 10) * 0.55]);
    }
    if (businessId === 'Q4') {
      const section = constraint('section_cap');
      check('断面成员 / 计量端 / 正方向起点 / 权重',
        [section.entities, section.measurement, section.direction_from_bus, section.weights], [['L190', 'L191'], 'PF', 'B204', [1, 1]]);
      check('单侧约束 / 断面上限（MW）', [section.single_sided, section.value], [true, 14]);
    }

    // Cross-check independently expected replacements at both sides of compilation.
    const patches = array(spec.delta_pi), changes = array(compiled.changes);
    check('规格与编译产物的参数替换条数', [patches.length, changes.length], [expectedPatches.length, expectedPatches.length]);
    for (const [object, field, before, after, unit] of expectedPatches) {
      const patch = patches.find(row => row?.entity_id === object && row.field === field);
      const change = changes.find(row => row?.object === object && row.field === field);
      check(object + ' ' + field + ' · 规格与编译值（' + unit + '）',
        [patch?.operation, patch?.baseline_value, patch?.value, patch?.unit, change?.before, change?.after, change?.unit],
        ['set', before, after, unit, before, after, unit]);
    }
    const mathRows = array(compiled.formulas);
    const formulationPresent = typeof compiled.objective === 'string' && Boolean(compiled.objective.trim()) && mathRows.length > 0 &&
      mathRows.every(row => typeof row?.expression === 'string' && row.expression.trim());
    check('目标函数与约束方程已导出', formulationPresent, true);
    const patchPeriodsOK = patches.every(row => row?.time_from === 1 && row.time_to === 1) &&
      changes.every(row => equal(row?.periods, [1, 1]));
    check('参数替换作用于调令断面', patchPeriodsOK, true);
    const formulaCounts = new Map(mathRows.map(row => [row?.id, row?.instances]));
    check('编译后有功 / 无功平衡方程数', [formulaCounts.get('BAL-P'), formulaCounts.get('BAL-Q')], [905, 905]);
    function expression(label, candidate, expected, reduced) {
      const actual = typeof candidate === 'string' ? candidate : '';
      const ok = [expected, reduced].filter(Boolean).some(form => equal(tokens(actual), tokens(form)));
      checks.push({label, actual: actual ? plainMath(actual) : '缺失', expected, status: ok ? 'pass' : 'fail'});
    }
    function equation(id, label, expected, reduced) {
      const rows = mathRows.filter(row => row?.id === id);
      expression(label, rows.length > 1 ? '存在重复方程' : rows[0]?.expression, expected, reduced);
    }

    const baseObjective = 'min J=P̂_{loss}+100Σ_i(s_i^++s_i^-)+0.01Σ_{ℓ∈C}(1-z_ℓ)';
    expression('编译目标函数', compiled.objective, baseObjective + (renewable ? '+10×0.25[(6-P_81)+(6-P_82)]' : ''));
    equation('MAX-OPEN', '主动开断数量方程', 'Σ_{ℓ∈C}(1-z_ℓ)≤1');
    if (renewable) {
      equation('RENEWABLE', '两台机组出力边界方程', '0≤P_81≤6 MW; 0≤P_82≤6 MW');
      equation('CURTAILMENT', '弃电量方程', 'E_{curt}=0.25[(6-P_81)+(6-P_82)] MWh');
    }
    if (businessId === 'Q1') {
      equation('Q1-DISPATCH', '调减后的定值方程', 'P_81=6-1=5 MW', 'P_81=5 MW');
      const cap = line235Rating * 0.8, flow = 'max(|PF_235|,|PT_235|)≤';
      equation('Q1-ALARM', '两端绝对有功上限方程', flow + '0.8×' + line235Rating + '=' + cap + ' MW', flow + cap + ' MW');
      equation('Q1-ONLINE', '受监控线路保持投运', 'BR_STATUS_235=1');
    }
    if (businessId === 'Q2') {
      equation('Q2-MAINTENANCE', '检修停运及候选排除方程', 'BR_STATUS_428=0; 428∉C');
    }
    if (businessId === 'Q3') {
      equation('Q3-GROUP', '合计装机比例上限方程', 'P_81+P_82≤0.55×(10+10)=11 MW', 'P_81+P_82≤11 MW');
    }
    if (businessId === 'Q4') {
      equation('Q4-SECTION', '首端有向功率和上限方程', 'PF_190+PF_191≤14 MW');
      equation('Q4-ONLINE', '两条断面线路保持投运', 'BR_STATUS_190=1; BR_STATUS_191=1');
    }
    for (const id of parameterIds) {
      const parameter = parameters[id];
      const symbol = {'PD':'P_{D,3}', 'VMAX':'V_3^max', 'RATE_A':'I_235^{rated}'}[parameter[1]];
      equation(combination ? 'BAS-PARAMETER-' + parameter[1] : 'BAS-PARAMETER',
        parameter[0] + ' ' + parameter[1] + ' 参数替换方程', symbol + '=' + parameter[3] + ' ' + parameter[4]);
    }
    return {status: checks.every(row => row.status === 'pass') ? 'pass' : 'fail', checks};
  };
})(window.PA);
