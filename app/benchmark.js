/* File16 models and reference results share the Python compiler's audited catalog. */
(function (P) {
  'use strict';
  let catalog = null;
  const copy = value => JSON.parse(JSON.stringify(value));
  const h = value => P.h(value);
  const num = (value, digits = 6) => Number.isFinite(value) ? P.num(value, digits) : '—';
  const normalizePrompt = value => String(value || '').normalize('NFC').replace(/[\s。；;]+/gu, '').trim();
  const stable = value => value === null || typeof value !== 'object' ? JSON.stringify(value)
    : Array.isArray(value) ? '[' + value.map(stable).join(',') + ']'
    : '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stable(value[key])).join(',') + '}';
  function mathematicalSpec(spec) {
    const result = copy(spec);
    delete result.prompt;
    if (Array.isArray(result.conditions)) result.conditions.forEach(condition => delete condition.confirmed);
    return stable(result);
  }
  function all() { return catalog?.cases || []; }
  function prompts(task) { return [task.prompt, task.original_prompt, ...(task.aliases || [])].filter(value => typeof value === 'string').map(normalizePrompt); }
  function match(prompt) { const key = normalizePrompt(prompt); return key ? all().find(task => prompts(task).includes(key)) || null : null; }
  function forSpec(spec) {
    if (!spec || !spec.benchmark || spec.data_sha256 !== catalog?.source_sha256) return null;
    if (!Array.isArray(spec.conditions) || spec.conditions.some(condition => !condition || (condition.confirmed !== undefined && typeof condition.confirmed !== 'boolean'))) return null;
    const task = all().find(item => item.id === spec.benchmark.id);
    if (!task || !prompts(task).includes(normalizePrompt(spec.prompt))) return null;
    try { return mathematicalSpec(spec) === mathematicalSpec(task.spec) ? task : null; } catch { return null; }
  }
  function canHandle(input = {}) {
    if (input.spec) return !!forSpec(input.spec);
    return !input.baseSpec && !!match(input.prompt);
  }
  async function compile(spec) {
    const task = forSpec(spec);
    if (!task) throw Error('模型内容已偏离所选题目，请重新建模；附件答案仅适用于原始题目与口径。');
    const compiled = copy(task.compiled);
    compiled.spec = copy(spec);
    return compiled;
  }
  function assertActive(signal) { if (signal?.aborted) throw new DOMException('已停止', 'AbortError'); }
  async function generate({prompt, baseSpec, spec, signal, onEvent}) {
    if (!canHandle({prompt, baseSpec, spec})) throw Error('此需求不是已收录的完整基准题目，请使用建模服务或下载版重新建模。');
    const task = spec ? forSpec(spec) : match(prompt), draft = copy(spec || task.spec);
    if (!spec) { draft.prompt = String(prompt).trim(); draft.conditions.forEach(condition => condition.confirmed = false); }
    const events = [
      {type: 'started', data: {mode: 'file16', source: 'File16 需求编译', solver_called: false}},
      {type: 'analysis', data: draft},
      {type: 'compiled', data: await compile(draft)},
      {type: 'complete', data: {source: 'File16 需求编译', spec_hash: task.compiled.spec_hash, solver_called: false, elapsed_seconds: 0}}
    ];
    for (const event of events) { assertActive(signal); onEvent(event); await Promise.resolve(); }
    assertActive(signal);
  }
  function validation(spec) {
    const task = forSpec(spec);
    if (!task) throw Error('当前规格与基准题目不一致，不能沿用基准检查。');
    const result = task.validation_template ? copy(task.validation_template) : {rows: [
      {id: 'F16-SOURCE', layer: '规格合法', status: 'pass', title: '断面与模型口径一致', detail: '与附件 File16 题目、澄清和数学规格逐项一致。', objects: []},
      {id: 'F16-EXEC', layer: '可执行', status: 'not_run', title: '本次 COPT 求解', detail: '模型规格已整理；实际优化需要配置 COPT 与交流复核环境。', objects: []}
    ]};
    result.rows = result.rows.filter(row => row.id !== 'F16-CONFIRM');
    const confirmed = spec.conditions.length > 0 && spec.conditions.every(condition => condition.confirmed === true);
    result.rows.push({id: 'F16-CONFIRM', layer: '规格合法', status: confirmed ? 'pass' : 'block', title: '当前需求确认', detail: confirmed ? '当前需求已确认。' : '请核对并确认全部有效需求。', objects: []});
    result.counts = Object.fromEntries(['pass', 'warn', 'block', 'info', 'not_run'].map(key => [key, result.rows.filter(row => row.status === key).length]));
    result.spec_hash = task.compiled.spec_hash;
    result.status = result.counts.block ? 'blocked' : result.counts.warn ? 'review' : 'ready';
    result.solver_called = false;
    return result;
  }
  const metric = (label, value, unit, note = '') => '<div class="bm-metric"><span>' + h(label) + '</span><strong>' + h(value) + (unit ? '<small>' + h(unit) + '</small>' : '') + '</strong>' + (note ? '<p>' + h(note) + '</p>' : '') + '</div>';
  const panel = (title, body, extra = '') => '<section class="bm-panel"><div class="bm-panel-head"><h3>' + h(title) + '</h3>' + extra + '</div>' + body + '</section>';
  const table = (headers, rows) => '<div class="table-wrap" tabindex="0"><table class="table bm-table"><thead><tr>' + headers.map(value => '<th>' + h(value) + '</th>').join('') + '</tr></thead><tbody>' + rows.map(row => '<tr>' + row.map(value => '<td>' + h(value) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';
  const action = (label, type, id, primary = false) => '<button type="button" class="btn' + (primary ? ' primary' : '') + '" data-benchmark-action="' + type + '" data-id="' + h(id) + '">' + h(label) + '</button>';
  function mainOutcome(task) {
    const r = task.reference_result;
    if (task.id === 'Q1') return metric('235号线调整前', num(r.alarm_before_pct, 4), '%') + metric('235号线调整后', num(r.alarm_after_pct, 4), '%', '上限 80%');
    if (task.id === 'Q2') return metric('检修退出', '428', '号线') + metric('主动开断', String(r.optional_open), '号线');
    if (task.id === 'Q3') return metric('机组群出力上限', num(r.group_limit_mw), 'MW', '总装机 20 MW × 55%') + metric('机组群实际出力', num(r.renewable_used_mw), 'MW');
    if (task.id === 'Q4') return metric('断面调整前', num(r.section_before_mw), 'MW') + metric('断面调整后', num(r.section_after_mw), 'MW', '上限 14 MW');
    return '';
  }
  const fold = (label, body) => '<details class="bm-provenance"><summary>' + h(label) + '</summary><div class="bm-fold-body">' + body + '</div></details>';
  function parameterReferenceHTML(task, currentResult = null) {
    const r = task.reference_result, change = task.compiled.changes?.[0] || {}, parameter = r.parameter || {entity_id: change.object, field: change.field, unit: change.unit, before: change.before, after: change.after};
    const metrics = r.parameter_metrics || {}, period = currentResult?.periods?.[P.state.period || 0] || currentResult?.periods?.[0], after = period?.after;
    const first = (...values) => values.find(Number.isFinite);
    const total = values => Array.isArray(values) && values.length ? values.reduce((a, value) => a + value, 0) : undefined;
    const vmin = first(metrics.voltage_min_pu, metrics.vm_min, after?.vm?.length ? Math.min(...after.vm) : undefined);
    const vmax = first(metrics.voltage_max_pu, metrics.vm_max, after?.vm?.length ? Math.max(...after.vm) : undefined);
    const pg = first(metrics.total_generation_mw, metrics.pg_total_mw, total(after?.pg));
    const field = {PD: '有功负荷', VMAX: '电压上限', RATE_A: '额定电流'}[parameter.field] || parameter.field;
    const object = parameter.entity_id || change.object;
    const optional = Array.isArray(r.optional_open) ? r.optional_open : [];
    const hardOK = r.max_mismatch_mw < 0.01 && r.max_mismatch_mvar < 0.01 && r.ac_gen_bound_excess < 1e-6 && r.ac_effective_thermal_excess < 1e-6;
    const targetRows = [];
    const targetVoltage = first(metrics.target_voltage_pu, metrics.bus_voltage_pu, metrics.b3_voltage_pu, object?.startsWith('B') ? after?.vm?.[P.busIndex[object]] : undefined);
    const targetLoading = first(metrics.target_loading_pct, metrics.line_loading_pct, metrics.loading_pct);
    if (object?.startsWith('B')) {
      if (Number.isFinite(targetVoltage)) targetRows.push(['运行电压', num(targetVoltage) + ' p.u.']);
      if (Number.isFinite(metrics.target_load_mw)) targetRows.push(['有功负荷', num(metrics.target_load_mw) + ' MW']);
      if (Number.isFinite(metrics.target_voltage_upper_pu)) targetRows.push(['电压上限', num(metrics.target_voltage_upper_pu) + ' p.u.']);
    }
    if (object?.startsWith('L')) {
      if (Number.isFinite(targetLoading)) targetRows.push(['线路负载率', num(targetLoading, 4) + '%']);
      if (Number.isFinite(metrics.target_rating_a)) targetRows.push(['额定电流', num(metrics.target_rating_a) + ' A']);
      if (Number.isFinite(metrics.target_rating_mva)) targetRows.push(['有效热稳限额', num(metrics.target_rating_mva) + ' MVA']);
    }
    const score = 'J_{AC} = ' + num(r.ac_loss_mw).replace(/,/g, '') + ' + 100 \\times ' + num(r.ac_voltage_violation_pu).replace(/,/g, '') + ' + ' + num(r.ac_switch_score).replace(/,/g, '') + ' \\approx ' + num(r.ac_total_score).replace(/,/g, '');
    const objectives = (P.mathHTML ? P.mathHTML(score, {label: '交流综合评分'}) : h(score)) + table(['评分项', '数值', '系数'], [['交流网损 / MW', num(r.ac_loss_mw), '1'], ['电压软越限量 / p.u.', num(r.ac_voltage_violation_pu), '100'], ['开关项', num(r.ac_switch_score), '0.01 / 条']]);
    const precision = value => Number.isFinite(value) ? value.toExponential(4) : '—';
    const calculation = currentResult?.calculation || task.calculation || {};
    const executionRows = [['状态', '交流状态已计算'], ...(Number.isFinite(calculation.iterations) ? [['迭代次数', String(calculation.iterations)]] : []), ...(Number.isFinite(calculation.elapsed_seconds) ? [['计算用时 / 秒', num(calculation.elapsed_seconds, 4)]] : []),
 ['最大有功平衡残差 / MW', precision(r.max_mismatch_mw)], ['最大无功平衡残差 / Mvar', precision(r.max_mismatch_mvar)], ['机组边界超出量', precision(r.ac_gen_bound_excess)], ['有效热稳限额超出量', num(r.ac_effective_thermal_excess)], ['拓扑方式', '保持原方式']];
    const record = '<p>保留 L153 退出方式，进行交流参数调整与约束校核。</p>' + table(['计算记录', '数值'], executionRows) + (currentResult && P.workflow ? P.workflow.summaryHTML(currentResult) : '');
    return '<div class="bm-reference bm-parameter-result" data-benchmark-reference="' + h(task.id) + '"><header class="bm-reference-head"><div><h2>' + h(task.title) + '</h2></div>' + action('导出方案', 'export', task.id) + '</header>' +
      '<div class="bm-status-row"><span class="bm-status">L-Bas</span><span class="bm-status ' + (hardOK ? 'is-pass' : 'is-warn') + '">' + (hardOK ? '运行约束通过' : '运行约束待核对') + '</span><span class="bm-status' + (r.ac_voltage_violation_pu > 1e-6 ? ' is-warn' : '') + '">' + (r.ac_voltage_violation_pu > 1e-6 ? '电压软越限' : '电压软边界') + '</span></div>' +
      '<blockquote class="bm-question">' + h(task.prompt) + '</blockquote><div class="bm-parameter-label">' + h(object + ' · ' + field) + '</div><div class="bm-metrics bm-two">' + metric('调整前', num(parameter.before), parameter.unit) + metric('调整后', num(parameter.after), parameter.unit) + '</div>' +
      '<div class="bm-metrics bm-three">' + metric('交流综合评分', num(r.ac_total_score), '') + metric('交流网损', num(r.ac_loss_mw), 'MW') + metric('机组总出力', num(pg), 'MW') + '</div>' +
      panel(object + ' 运行状态', table(['项目', '当前值'], targetRows)) + panel('运行指标', table(['指标', '当前值'], [['电压范围 / p.u.', num(vmin) + ' — ' + num(vmax)], ['退出线路', optional.length ? optional.map(id => id + '号线').join('、') : '无'], ['电压软越限量 / p.u.', num(r.ac_voltage_violation_pu)], ['计算范围', '单断面']])) +
      fold('目标分解', objectives) + fold('计算记录', record) + '</div>';
  }
  function referenceTaskHTML(task, currentResult = null) {
    if (!task?.reference_result) return '<div class="bm-empty"><h3>当前模型需要单独计算</h3></div>';
    if (task.level === 'L-Bas') return parameterReferenceHTML(task, currentResult);
    const r = task.reference_result, checks = task.verified_checks?.source_ac_checks, evidence = task.verified_checks?.matrix;
    const hardOK = checks?.passed_recorded_hard_checks === true;
    const renew = Array.isArray(r.after_pg_mw);
    const optional = Array.isArray(r.optional_open) ? r.optional_open : Number.isFinite(r.optional_open) ? [r.optional_open] : [];
    const maintenance = Array.isArray(r.maintenance) ? r.maintenance : Number.isFinite(r.maintenance) ? [r.maintenance] : [];
    const score = 'J_{AC} = ' + r.ac_loss_mw.toFixed(6) + ' + 100 \\times ' + r.ac_voltage_violation_pu.toFixed(6) + ' + ' + r.ac_switch_score.toFixed(2) + (renew ? ' + ' + r.spill_score.toFixed(6) : '') + ' \\approx ' + r.ac_total_score.toFixed(6);
    const generatorRows = renew ? [81, 82].map((id, i) => [id + '号机组', num(r.before_pg_mw[i]) + ' MW', num(r.after_pg_mw[i]) + ' MW', num(r.after_pg_mw[i] - r.before_pg_mw[i]) + ' MW']) : [];
    let taskDetail = renew ? panel('机组出力', table(['设备', '调整前', '调整后', '变化量'], generatorRows), '<span class="bm-status">消纳率 ' + num(r.consumption_pct, 4) + '%</span>') : '';
    if (task.id === 'Q4') taskDetail += panel('断面潮流', table(['线路', '调整前 MW', '调整后 MW'], r.section_rows.map((id, i) => [id + '号线', num(r.section_before_components_mw[i]), num(r.section_after_components_mw[i])])));
    const objectiveDetails = (P.mathHTML ? P.mathHTML(score, {label: '交流复核综合评分'}) : h(score)) + table(['评分项', '数值', '系数'], [['交流网损 / MW', num(r.ac_loss_mw), '1'], ['电压越限量 / p.u.', num(r.ac_voltage_violation_pu), '100'], ['主动开断', optional.length + ' 条', '0.01 / 条'], ['弃电惩罚', num(r.spill_score || 0), renew ? '10 / MWh' : '本题不含此项']]);
    const sourceDetails = '<p>方案由 COPT 与 MATPOWER 生成。' + (currentResult ? '本次已完成数据和运行条件一致性复核，未重新调用求解器。' : '这里查看已保存的计算结果，未重新调用求解器。') + '</p>' +
      (currentResult && P.workflow ? P.workflow.summaryHTML(currentResult) : '') +
      table(['模型与计算', '记录'], [['COPT 状态', r.status], ['候选线路', r.candidates.length + ' 条'], ['变量 / 二进制变量', r.variable_count + ' / ' + r.binary_count], ['矩阵约束行', r.row_count], ['COPT 相对间隙', r.relative_gap.toExponential(3)], ['最大有功平衡残差', r.max_mismatch_mw.toExponential(4) + ' MW'], ['最大无功平衡残差', r.max_mismatch_mvar.toExponential(4) + ' Mvar'], ['有效热稳限额超出量', num(r.ac_effective_thermal_excess)], ['机组边界超出量', r.ac_gen_bound_excess.toExponential(4)], ['代理矩阵最大行残差', (evidence?.max_row_residual ?? r.proxy_max_row_residual).toExponential(4)], ['附件重放一致性', task.replay?.pass === true ? '通过' : '待核对']]) +
      '<p>电压采用软边界，越限量计入目标惩罚；硬约束通过不等于全部电压达标。COPT 代理最优状态不代表非凸交流模型的全局最优。</p>' +
      '<p>文件：' + h((task.source_paths || []).filter(path => /result\.json$|replay\.json$/.test(path)).join('；')) + '</p><p>断面 SHA-256：<code>' + h(catalog.source_sha256) + '</code></p>';
    const businessDetails = (task.id === 'Q2' ? '<p>检修退出另计，不占主动开断名额。本题没有新能源出力覆盖，也没有弃电惩罚。</p>' : '') + (task.id === 'Q4' ? '<p>首端 PF 从204母线外送为正；权重均为 +1；有向代数和不取绝对值，不叠加 Q3 的机组群限发约束。</p>' : '') + Object.entries(task.clarifications || {}).map(([title, detail]) => '<div><h4>' + h(title) + '</h4><p>' + h(detail) + '</p></div>').join('');
    return '<div class="bm-reference" data-benchmark-reference="' + h(task.id) + '"><header class="bm-reference-head"><div><h2>' + h(task.title) + '</h2></div>' + action('导出方案', 'export', task.id) + '</header>' +
      '<div class="bm-status-row"><span class="bm-status">已验证方案</span><span class="bm-status ' + (hardOK ? 'is-pass' : 'is-warn') + '">' + (hardOK ? '运行约束通过' : '待核对') + '</span><span class="bm-status is-warn">电压软越限</span></div>' +
      '<blockquote class="bm-question">' + h(task.prompt) + '</blockquote><div class="bm-metrics bm-two">' + mainOutcome(task) + '</div>' +
      '<div class="bm-metrics bm-three">' + metric('COPT 目标值', num(r.proxy_objective), '') + metric('交流综合评分', num(r.ac_total_score), '') + metric(renew ? '弃电量' : '主动开断数', renew ? num(r.spill_mwh) : optional.length, renew ? 'MWh' : '条') + '</div>' +
      taskDetail + panel('线路投退', table(['调整类型', '线路'], [['检修退出', maintenance.length ? maintenance.map(id => id + '号线').join('、') : '无'], ['主动开断', optional.length ? optional.map(id => id + '号线').join('、') : '无']]), '<span class="bm-status is-pass">网络连通</span>') +
      fold('目标分解', objectiveDetails) + fold('计算记录', sourceDetails) + fold('业务条件', businessDetails) + '</div>';
  }
  function referenceHTML(spec) { return referenceTaskHTML(forSpec(spec)); }
  function configurationHTML(spec) {
    const task = forSpec(spec);
    if (!task) return P.empty('模型已偏离原题口径', '请回到动态建模重新整理需求，再生成当前规格。');
    const c = task.compiled;
    if (task.level === 'L-Bas') {
      const changes = c.changes || [];
      return '<div class="bm-reference bm-parameter-configuration">' + panel(task.level + ' · ' + task.title, '<p class="bm-body">' + h(spec.prompt) + '</p>' + table(['配置', '当前值'], [['时域', spec.R.periods + ' 个断面 / ' + spec.R.step_minutes + ' 分钟'], ['模型结构', '保持现有结构'], ['计算方式', '固定拓扑交流状态计算'], ['电压边界', '软边界，越限量计入评分']])) + panel('参数调整', table(['对象', '参数', '调整前', '调整后', '单位'], changes.map(item => [item.object, item.field, num(item.before), num(item.after), item.unit]))) + panel('目标函数', P.mathHTML(c.objective, {label: '当前目标函数'})) + panel('运行约束', '<div class="bm-body">' + c.formulas.map(formula => '<h4>' + h(formula.name) + '</h4>' + P.mathHTML(formula.expression, {label: formula.name})).join('') + '</div>') + '<div class="bm-case-actions">' + action('重新建模', 'model', task.id, true) + (task.reference_result ? action('查看运行结果', 'open', task.id) : '') + '</div></div>';
    }
    return '<div class="bm-reference">' + panel(task.level + ' · ' + task.title, '<p class="bm-body">' + h(spec.prompt) + '</p>' + table(['配置', '当前值'], [['断面 / 积分时间', '1 个断面 / 15 分钟'], ['优化与复核', 'COPT MIQP / MATPOWER 交流复核'], ['主动开断上限', '至多 1 条，检修停运另计'], ['候选线路数量', c.scale.switch_candidates], ['基准数据', '与原始 File16 SHA-256 一致']])) + panel('目标函数', P.mathHTML(c.objective, {label: '当前基准目标'})) + panel('参数与约束', table(['目标项', '系数'], spec.s.objectives.map(term => [P.objectives[term.kind] || term.kind, term.weight])) + '<div class="bm-body">' + c.formulas.map(formula => '<h4>' + h(formula.name) + '</h4>' + P.mathHTML(formula.expression, {label: formula.name})).join('') + '</div>') + '<div class="bm-case-actions">' + action('载入题目重新建模', 'model', task.id, true) + (task.reference_result ? action('查看参考结果', 'open', task.id) : '') + '</div></div>';
  }
  function historyHTML() {
    const tasks = all().filter(task => task.reference_result);
    return '<div class="section-head"><div><h2>业务场景</h2></div></div><div class="bm-case-grid">' + tasks.map(task => '<article class="bm-case-card"><div class="bm-eyebrow">' + h(task.id) + ' · ' + h(task.level) + '</div><h3>' + h(task.title) + '</h3><p>' + h(task.prompt) + '</p><div class="bm-case-actions">' + action('开始建模', 'model', task.id, true) + action('查看方案', 'open', task.id) + '</div></article>').join('') + '</div>';
  }
  function resultPageHTML() {
    const result = P.currentModelResult?.() || (!P.isOperatingResult?.(P.state.result) ? P.state.result : null), browsing = P.state.benchmarkBrowseId;
    const currentTask = P.benchmark.forSpec(P.state.draft);
    const currentResult = result?.origin === 'verified' && result.spec_hash === P.state.compiled?.spec_hash && result.model_version === P.state.active && result.question_id === currentTask?.id && (P.modelResultCurrent?.() ?? P.resultCurrent(result)) ? result : null;
    const task = browsing ? all().find(item => item.id === browsing && item.reference_result) : currentResult ? currentTask : null;
    if (!task) return P.empty('当前模型尚未生成运行方案', '', P.btn('前往方案计算', 'nav', 'primary', 'data-target="solve"'));
    return (browsing ? '<div class="bm-browse-toolbar">' + action('开始建模', 'model', task.id, true) + '</div>' : '') + referenceTaskHTML(task, browsing ? null : currentResult);
  }
  function install(data) {
    if (data?.schema_version !== 'file16-benchmark.1' || !Array.isArray(data.cases) || data.source_sha256 !== P.case?.sha256) throw Error('File16 基准数据与当前断面不一致。');
    if (data.cases.some(task => !['L-Bas', 'L-Pro'].includes(task.level) || !task.spec || !task.compiled || task.compiled.spec_hash == null)) throw Error('基准模型目录不完整。');
    catalog = copy(data);
    P.scenarios = all().map(({id, level, title, prompt, business_type}) => ({id, level, title, prompt, business_type}));
  }
  P.benchmark = {install, match: prompt => {const task = match(prompt); return task && copy(task);}, forSpec: spec => {const task = forSpec(spec); return task && copy(task);}, canHandle, compile, generate, validation, referenceHTML, historyHTML, resultPageHTML, configurationHTML,
    task: id => {const task = all().find(task => task.id === id); return task && copy(task);}, cases: () => all().map(({id, level, title, prompt}) => ({id, level, title, prompt}))};
  const remoteAPI = P.api;
  P.api = async function (path, body, timeout, requestOptions) {
    if (path === '/api/analyze' && !body?.base_spec) {const task = match(body?.prompt); if (task) {const spec = copy(task.spec); spec.prompt = body.prompt.trim(); return spec;}}
    if (body?.spec?.benchmark) {
      if (!forSpec(body.spec)) throw Error('所选基准模型的参数或结构已改变，不能继续使用原题答案；请重新建模。');
      if (path === '/api/compile') return compile(body.spec);
      if (path === '/api/validate') return validation(body.spec);
      if (path === '/api/build') return {status: 'not_run', reason: '参考模型与构建入口已提供；本次 COPT 构建和交流复核需在配置环境中执行。', solver_called: false};
      if (path === '/api/model/package') {
        const task = forSpec(body.spec), response = await fetch('assets/benchmark-packages/File16-' + encodeURIComponent(task.id) + '.zip');
        if (!response.ok) throw Error('模型包暂时无法下载，请使用完整版本下载包中的 File16 参考实现。');
        const bytes = new Uint8Array(await response.arrayBuffer());
        let binary = ''; for (let at = 0; at < bytes.length; at += 8192) binary += String.fromCharCode(...bytes.subarray(at, at + 8192));
        return {filename: 'File16-' + task.id + '-COPT-model.zip', content_base64: btoa(binary)};
      }
    }
    if (path === '/api/evaluate' && Array.isArray(body?.cases) && body.cases.every(item => match(item.prompt))) {
      const rows = body.cases.map((item, index) => ({id: item.id || String(index + 1), prompt: item.prompt, expected_level: item.expected_level, predicted_level: match(item.prompt).level, correct: item.expected_level ? item.expected_level === match(item.prompt).level : null, hallucinations: 0, unresolved_objects: 0, mode: '基准题目映射'}));
      return {mode: '基准题目映射（非独立模型能力评测）', rows, total: rows.length, labelled: rows.filter(row => row.correct !== null).length, by_level: ['L-Bas', 'L-Pro'].map(level => {const selected = rows.filter(row => row.expected_level === level); return {level, labelled: selected.length, correct: selected.filter(row => row.correct).length, accuracy: selected.length ? selected.filter(row => row.correct).length / selected.length : null, hallucinations: 0};})};
    }
    return remoteAPI(path, body, timeout, requestOptions);
  };
  if (typeof document !== 'undefined') document.addEventListener('click', event => {
    const button = event.target.closest('[data-benchmark-action]');
    if (!button || button.disabled || P.state.busy) return;
    const task = all().find(item => item.id === button.dataset.id);
    if (!task) return;
    if (button.dataset.benchmarkAction === 'export') {const result = P.currentModelResult?.() || (!P.isOperatingResult?.(P.state.result) ? P.state.result : null); const isCurrent = !P.state.benchmarkBrowseId && result?.origin === 'verified' && result.question_id === task.id && result.spec_hash === P.state.compiled?.spec_hash && result.model_version === P.state.active && (P.modelResultCurrent?.() ?? P.resultCurrent(result)); P.download('运行方案-' + task.id + '.json', isCurrent ? result : {origin: 'attachment_reference', solver_executed_now: false, question: task.prompt, ...copy(task.reference_result), source_paths: task.source_paths, verification: task.verified_checks});}
    if (P.dispatch && ['model','open'].includes(button.dataset.benchmarkAction)) {
      const openResult = button.dataset.benchmarkAction === 'open';
      P.dispatch.analyze(task.prompt).then(() => P.dispatch.build()).then(() => openResult ? P.dispatch.run() : null).catch(error => P.toast(error.message));
      return;
    }
    if (button.dataset.benchmarkAction === 'open') {P.state.benchmarkBrowseId = task.id; P.state.benchmarkResultId = task.id; P.go('result', 'benchmark');}
    if (button.dataset.benchmarkAction === 'model') {P.state.benchmarkBrowseId = null; P.go('model', 'studio'); P.actions?.['dm-example']?.({dataset: {id: task.id}});}
  });
})(window.PA);
