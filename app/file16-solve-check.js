/* Compare this platform's returned numerical output with Xiaohan's frozen File16 exports. */
(function (P) {
  'use strict';
  const REPORT_FIELDS = {
    proxy_objective: '代理模型目标值', ac_total_score: '交流总分', ac_loss_mw: '交流网损（MW）',
    ac_voltage_violation_pu: '电压越限量（p.u.）', ac_score: '交流评分', ac_switch_score: '开关动作分',
    spill_score: '弃电分', alarm_before_pct: '调整前告警线路负载率（%）', alarm_after_pct: '调整后告警线路负载率（%）',
    alarm_cap_mw: '告警线路功率上限（MW）', spill_mwh: '弃电量（MWh）', consumption_pct: '消纳率（%）',
    after_pg_mw: '调整后新能源出力（MW）'
  };
  const referenceScope = '数值对照采用晓涵原包 verified 中的 result.json 和两张交流设备表。原评测器另行重求解 MPS 并检查约束可行性。';
  let references;

  async function loadReferences() {
    if (references) return references;
    const response = await fetch('data/file16-solve-reference.json', {credentials: 'same-origin'});
    if (!response.ok) throw Error('读取冻结参考失败');
    const data = await response.json();
    if (data.source !== 'Dali905_File16_Benchmark/verified' || !data.cases?.Q1 || !data.cases?.Q2) {
      throw Error('冻结参考格式错误');
    }
    references = data.cases;
    return references;
  }

  function check(label, status, actual, expected) {
    const text = value => value !== null && typeof value === 'object' ? '字段类型无效' : String(value);
    return {label, status, actual: text(actual), expected: text(expected)};
  }
  function exact(label, actual, expected) {
    if (actual == null || actual === '') return check(label, 'unavailable', '未返回', expected);
    return check(label, actual === expected ? 'pass' : 'fail', actual, expected);
  }
  function format(value) { return Number(value.toPrecision(9)).toString(); }

  function numeric(label, actual, expected, tolerance) {
    const vector = Array.isArray(expected);
    const describe = vector && expected.length > 5 ? expected.length + ' 项' :
      (vector ? expected.map(format).join('、') : format(expected));
    const target = describe + '，允许绝对误差 ' + tolerance;
    if (actual == null) return check(label, 'unavailable', '未返回', target);
    const values = vector ? actual : [actual];
    const targets = vector ? expected : [expected];
    if (!Array.isArray(values) || values.length !== targets.length || !Array.from(values).every(Number.isFinite)) {
      return check(label, 'fail', '数值无效或数量不符', target);
    }
    let max = 0, worst = 0;
    for (let i = 0; i < values.length; i++) {
      const difference = Math.abs(values[i] - targets[i]);
      if (difference > max) { max = difference; worst = i; }
    }
    const show = vector && values.length > 5 ? values.length + ' 项，最大偏差 ' + format(max) + (max ? '（第 ' + (worst + 1) + ' 项）' : '') :
      values.map(format).join('、') + '，偏差 ' + format(max);
    return check(label, max <= tolerance ? 'pass' : 'fail', show, target);
  }

  function branchSet(value) {
    if (value == null) return null;
    const values = Array.isArray(value) ? value : [value];
    const ids = values.map(item => typeof item === 'string' && /^L[1-9]\d*$/.test(item) ? Number(item.slice(1)) : item);
    if (!ids.every(item => Number.isSafeInteger(item) && item > 0)) return '无效线路编号';
    return ids.sort((a,b) => a-b).map(id => 'L' + id).join('、') || '无';
  }

  function orderedIds(label, actual, expected) {
    const ordered = Array.isArray(actual) && actual.length === expected.length && expected.every((id, i) => actual[i] === id);
    return check(label, actual == null ? 'unavailable' : ordered ? 'pass' : 'fail',
      ordered ? '编号与断面行序一致' : '缺失或顺序不同', expected.length + ' 个原始设备编号');
  }
  function checkedReportIdentity(checks, report, ref) {
    if (report.id != null) checks.push(exact('数值报告题号', report.id, ref.id));
    if (report.source_sha256 != null) checks.push(exact('数值报告断面', report.source_sha256, ref.source_sha256));
    if (report.status != null) checks.push(exact('数值报告状态', typeof report.status === 'string' ? report.status.toLowerCase() : report.status, ref.status));
  }

  P.file16SolveCheck = async function (taskId, result, compiled, {modelVersion, evaluationId, receiptFile = false} = {}) {
    const checks = [];
    const archiveMarkers = ['verified','archive','attachment_reference','calculated_parameter_plan','consistency_recheck'];
    const archive = [result?.origin,result?.source_origin,result?.verification?.run_type].some(value => archiveMarkers.includes(value));
    const recheck = result?.solver_executed_now === false || archive;
    const source = receiptFile === true ? 'receipt' : recheck ? 'recheck' :
      result?.solver_executed_now === true && result.origin === 'external' ? 'live' : 'none';
    function finish(status, scope) {
      if (source === 'receipt') scope = '本报告对照用户导入的回执数值。确认服务实际执行还需核验服务端运行记录。' + scope;
      return {source, status, checks, scope};
    }
    if (source === 'receipt') {
      if (!result || typeof result !== 'object' || Array.isArray(result)) {
        checks.push(check('回执文件格式', 'fail', '内容无效', '905-result.1 结果对象'));
        return finish('fail', '需要原始求解结果 JSON。');
      }
      checks.push(exact('回执文件格式', result.schema_version, '905-result.1'));
      checks.push(exact('回执的新计算标记', result.solver_executed_now, true));
      if (archive || (result.origin != null && !['external','solver'].includes(result.origin))) {
        checks.push(check('回执来源', 'fail', archive ? '已有方案或复核记录' : result.origin, '外部求解器的本次输出'));
      }
    }
    if (source === 'recheck') {
      checks.push(check('本次求解', 'unavailable', '当前展示已有方案的复核结果', '由本次模型发起新求解'));
    }
    if (!['Q1','Q2'].includes(taskId)) {
      checks.push(check('独立参考答案', 'unavailable', '晓涵的原始评测包未提供此题的冻结参考', '同题的参考数值和设备表'));
      return finish('unavailable', '此题可检查平台建模，求解正确性等待独立参考。');
    }
    if (source === 'none') {
      checks.push(check('本次求解', 'unavailable', '未收到本次求解服务的计算结果', '当前模型的新求解结果'));
      return finish('unavailable', '尚无可核对的本次求解输出。');
    }

    checks.push(exact('模型指纹', result.spec_hash, compiled?.spec_hash));
    checks.push(exact('模型版本', result.model_version, modelVersion));
    if (source === 'live' || source === 'receipt') {
      checks.push(exact('本次测试编号', result.evaluation_id, evaluationId));
      const runId = typeof result.computation_id === 'string' && result.computation_id.trim();
      checks.push(check('求解任务编号', runId ? 'pass' : 'unavailable', runId || '未返回', '服务生成的本次任务编号'));
      const solver = typeof result.executed_solver === 'string' && result.executed_solver.trim();
      checks.push(check('实际求解器', solver ? 'pass' : 'unavailable', solver || '未返回', '实际执行的求解器名称'));
    }
    const periods = result.periods;
    const period = periods?.[0], after = period?.after;
    const report = result.file16_report ?? period?.business_metrics ?? {};
    checks.push(exact('题号', result.question_id ?? report.id, taskId));
    let reference;
    try { reference = (await loadReferences())[taskId]; }
    catch {
      checks.push(check('独立参考答案', 'unavailable', '未能读取冻结参考', '题目 ' + taskId + ' 的冻结参考'));
      return finish('unavailable', '重新打开评测即可重试参考数据读取。');
    }
    const expected = reference.report;
    checks.push(exact('算例', result.case_id, 'DALI905'));
    checks.push(exact('电网断面指纹', result.data_sha256, expected.source_sha256));
    checks.push(exact('单断面时段数', Array.isArray(periods) ? periods.length : null, 1));
    checks.push(exact('时段序号', period?.t, 1));
    if (checks.some(row => row.status !== 'pass' && row.label !== '本次求解')) {
      return finish(source !== 'recheck' && checks.some(row => row.status === 'fail') ? 'fail' : 'unavailable',
        '归属、来源或时间范围待核对，当前结果无法与选定题目的参考对齐。');
    }
    const statusValue = source === 'recheck' ? result.reference_status : result.status;
    checks.push(exact('求解状态', typeof statusValue === 'string' ? statusValue.toLowerCase() : statusValue, expected.status));
    checkedReportIdentity(checks, report, expected);
    const secondary = result.file16_report != null ? period?.business_metrics : null;
    if (secondary != null) checkedReportIdentity(checks, secondary, expected);
    for (const [field,label] of Object.entries(REPORT_FIELDS)) {
      if (Object.prototype.hasOwnProperty.call(expected, field)) {
        checks.push(numeric(label, report[field], expected[field], 0.001));
        if (secondary?.[field] != null) checks.push(numeric(label + '（时段报告）', secondary[field], expected[field], 0.001));
      }
    }
    for (const [label,field,periodField] of [
      ['检修线路','maintenance','maintenance_branches'], ['优化开断线路','optional_open','optional_open_branches']
    ]) {
      checks.push(exact(label, branchSet(period?.[periodField] ?? report[field]), branchSet(expected[field])));
      if (period?.[periodField] != null && report[field] != null) {
        checks.push(exact(label + '（数值报告）', branchSet(report[field]), branchSet(expected[field])));
      }
      if (secondary?.[field] != null) checks.push(exact(label + '（时段报告）', branchSet(secondary[field]), branchSet(expected[field])));
    }
    if (period?.open_branches != null) {
      const opened = reference.branch_status.flatMap((value, i) => value === 0 ? [i + 1] : []);
      checks.push(exact('开断线路清单', branchSet(period.open_branches), branchSet(opened)));
    }
    if (source === 'live' || source === 'receipt') {
      const ids = result.generator_ids;
      const unitChecks = [['active_power','MW'], ['reactive_power','Mvar'], ['voltage','p.u.'], ['angle','rad']];
      for (const [key,value] of unitChecks) checks.push(exact('单位 ' + key, result.units?.[key], value));
      checks.push(orderedIds('机组编号顺序', ids, reference.pg.map((_, i) => 'G' + (i+1))));
      if (source === 'receipt') {
        checks.push(orderedIds('母线编号顺序', result.bus_ids, P.case.buses.map(row => row.id)));
        const required = [['vm', 905], ['va', 905], ['qg', 237], ['qf', 1000], ['qt', 1000]];
        for (const [field,count] of required) {
          const values = after?.[field];
          const valid = Array.isArray(values) && values.length === count && Array.from(values).every(Number.isFinite);
          checks.push(check('回执状态数组 ' + field, values == null ? 'unavailable' : valid ? 'pass' : 'fail',
            valid ? count + ' 项有效数值' : '缺失或数值无效', count + ' 项有限数值'));
        }
      }
    }
    if (Array.isArray(P.case?.generators)) {
      const buses = P.case.generators.map(row => Number(String(row.bus).replace(/^B/, '')));
      checks.push(numeric('平台断面的机组接入母线', buses, reference.gen_bus, 0));
    }
    // The exported generator/branch rows are contiguous and both collections
    // in the 905-result contract retain the original source-row order.
    for (const [field,label,tolerance] of [
      ['gen_status','机组投退状态',0], ['pg','机组有功（MW）',0.01], ['branch_status','支路投退状态',0],
      ['pf','线路首端有功（MW）',0.02], ['pt','线路末端有功（MW）',0.02]
    ]) checks.push(numeric(label, after?.[field], reference[field], tolerance));
    // The workbench displays recorded loss before falling back to state or flow
    // values; check the visible total as well as the independent report.
    const flowLoss = Array.isArray(after?.pf) && after.pf.length === reference.pf.length && Array.isArray(after.pt) && after.pt.length === after.pf.length &&
      after.pf.every(Number.isFinite) && after.pt.every(Number.isFinite)
      ? after.pf.reduce((sum, pf, i) => sum + pf + after.pt[i], 0) : undefined;
    const visibleLoss = period?.recorded?.loss_MW ?? after?.loss_mw ?? result.verification?.metrics?.loss_mw ?? flowLoss;
    checks.push(numeric('页面交流网损（MW）', visibleLoss, expected.ac_loss_mw, 0.001));
    // File16 uses the AC total score as its displayed objective by default. A
    // solver reporting the proxy objective can explicitly select that metric.
    const metric = result.objective_metric ?? 'ac_total_score';
    if (metric === 'proxy_objective' || metric === 'ac_total_score') {
      checks.push(numeric('页面目标值（' + REPORT_FIELDS[metric] + '）', result.objective ?? after?.objective, expected[metric], 0.001));
    } else {
      checks.push(check('页面目标值口径', 'unavailable', metric, 'ac_total_score 或 proxy_objective'));
    }
    if (source === 'recheck') {
      return finish('unavailable', '以下偏差用于核对平台展示的已有方案。本题尚无本次新解。' + referenceScope);
    }
    const status = checks.some(row => row.status === 'fail') ? 'fail' :
      checks.some(row => row.status === 'unavailable') ? 'unavailable' : 'pass';
    return finish(status, referenceScope);
  };
})(window.PA);
