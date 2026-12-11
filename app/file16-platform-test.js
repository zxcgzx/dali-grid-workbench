/* Verify current workbench outputs for a selected dispatch scenario. */
(function (P) {
  'use strict';
  const reports = new Map();
  const requests = new WeakMap();
  const label = {pass:'通过', fail:'不通过', unavailable:'未验证'};
  let active = null, displayed = null;

  function incomplete(message, status = 'unavailable') {
    return {status, scope:message, checks:[]};
  }

  function section(key, title, verdict, titles) {
    const h = P.h;
    const sceneFields = ['组合场景及其基础场景','调度场景','数值报告场景'];
    const rows = verdict.checks.map(row => {
      const format = value => {
        if (!sceneFields.includes(row.label)) return h(value);
        return h(String(value).replace(/[A-Za-z0-9_-]+/g, token => titles.get(token) || token));
      };
      return '<tr><th scope="row">' + h(row.label) + '</th><td>' + format(row.actual) +
        '</td><td>' + format(row.expected) + '</td><td>' + h(label[row.status]) + '</td></tr>';
    }).join('');
    return '<section data-file16-checks="' + key + '" data-status="' + h(verdict.status) + '">' +
      '<h4>' + h(title) + ' · ' + h(label[verdict.status]) + '</h4>' +
      (verdict.scope ? '<p>' + h(verdict.scope) + '</p>' : '') +
      (rows ? '<details' + (verdict.checks.some(row => row.status === 'fail') ? ' open' : '') +
        '><summary>查看 ' + verdict.checks.length + ' 项对照</summary><div class="file16-check-table"><table>' +
        '<thead><tr><th>检查项</th><th>平台输出</th><th>验收标准</th><th>结论</th></tr></thead>' +
        '<tbody>' + rows + '</tbody></table></div></details>' : '') + '</section>';
  }

  function show(report) {
    if (!report) return;
    displayed = report;
    const titles = new Map(P.benchmark.cases().map(item => [item.id, item.title]));
    const title = titles.get(report.taskId) || '调度场景';
    const dialog = P.el('dialog');
    P.el('dialog-content').innerHTML = '<section id="file16-platform-report" class="file16-agent-panel">' +
      '<div class="card-head"><h3>' + P.h(title) + ' · 校核报告</h3>' +
      '<button type="button" class="btn small" data-action="close-dialog">关闭</button></div>' +
      '<p>' + P.h(new Date(report.startedAt).toLocaleString()) +
      (report.modelVersion ? ' · 模型 ' + P.h(report.modelVersion) : '') + '</p>' +
      section('model', '建模规格', report.model, titles) + section('solve', '本次求解结果', report.solve, titles) +
      (report.receipt ? section('receipt', '外部回执数值对照', report.receipt, titles) : '') +
      (requests.has(report) && (['Q1','Q2'].includes(report.taskId) || P.file16AssessmentParts(report.taskId)) ?
        '<details><summary>使用外部求解结果</summary><p>下载本次模型请求，交给求解服务后，在本页选择返回的 JSON 文件核对数值。</p>' +
        '<div class="file16-test-actions"><button type="button" class="btn small" data-action="file16-export-request">下载本次求解请求</button>' +
        '<label>选择求解回执 <input type="file" id="file16-solver-receipt" accept=".json,application/json"></label></div></details>' : '') +
      '<div class="file16-test-actions"><button type="button" class="btn" data-action="file16-export-report">下载校核报告</button>' +
      '<button type="button" class="btn" data-action="file16-agent-open">返回场景选择</button></div></section>';
    if (!dialog.open) dialog.showModal();
  }

  async function start(task) {
    if (active || P.state.busy || P.dispatch.isAutoRunning()) return;
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)),
      byte => byte.toString(16).padStart(2, '0')).join('');
    const report = {taskId:task.id, evaluationId:id, startedAt:new Date().toISOString(), prompt:task.prompt,
      model:incomplete('尚未取得本次编译模型。'), solve:incomplete('尚未取得本次计算结果。')};
    const state = P.state;
    let compiled, cancelled = false;
    active = report;
    try {
      P.el('dialog').close();
      P.dispatch.fillRequest(task.prompt, 'single');
      const result = await P.dispatch.autoDispatch(task.prompt, {
        id,
        onCompiled(draft, current, version) {
          compiled = current;
          report.modelVersion = version;
          report.specHash = current.spec_hash;
          requests.set(report, {...P.dispatch.solverRequest(), evaluation_id:id});
          report.model = P.file16ModelCheck(task.id, draft, current);
          if (task.sourceIds) report.model.scope = '本次编译将全部调度条件应用于同一断面，逐项核对模型参数、约束与方程。';
          else if (current.spec?.benchmark) report.model.scope = '平台按场景匹配内置调度模型，逐项核对编译输出与调度需求及其约定条件。';
        }
      });
      report.solve = await P.file16SolveCheck(task.id, result, compiled,
        {modelVersion:report.modelVersion, evaluationId:id});
      if (!result && ['Q1','Q2'].includes(task.id)) report.solve.scope = '本次未连接求解服务，可在下方导入本次求解回执，或在本地服务版连接求解器后重新校核。';
      report.computationId = result?.computation_id || null;
    } catch (error) {
      cancelled = error.name === 'AbortError';
      const message = cancelled ? '用户已停止本次校核。' : error.message || '校核执行中断。';
      if (!compiled) report.model = incomplete(message);
      report.solve = incomplete(message, error.name === 'EvaluationReceiptError' ? 'fail' : 'unavailable');
    } finally {
      active = null;
      reports.set(task.id, report);
    }
    if (!cancelled && (!compiled || state.compiled === compiled) && !state.busy) show(report);
    return report;
  }

  P.file16PlatformTest = {start, last:id => reports.get(id), show};
  function downloadName(prefix, report) {
    const title = P.benchmark.cases().find(item => item.id === report.taskId)?.title || '场景';
    return prefix + '-' + title + '-' + report.evaluationId + '.json';
  }
  P.actions['file16-export-report'] = () => {
    if (displayed) P.download(downloadName('调度校核', displayed), displayed);
  };
  P.actions['file16-export-request'] = () => {
    const request = requests.get(displayed);
    if (request) P.download(downloadName('求解请求', displayed), request);
  };
  document.addEventListener('change', async event => {
    if (event.target.id !== 'file16-solver-receipt') return;
    const report = displayed, file = event.target.files?.[0];
    if (!file || !requests.has(report)) return;
    event.target.value = '';
    const serial = (report.receiptSequence || 0) + 1;
    report.receiptSequence = serial;
    let outcome;
    try {
      if (file.size > 8000000) throw Error('回执超过 8 MB。');
      const receipt = JSON.parse(await file.text());
      outcome = await P.file16SolveCheck(report.taskId, receipt, {spec_hash:report.specHash},
        {modelVersion:report.modelVersion, evaluationId:report.evaluationId, receiptFile:true});
    } catch {
      outcome = incomplete('请提供小于或等于 8 MB 的有效 JSON 求解回执。');
    }
    if (serial !== report.receiptSequence) return;
    report.receipt = outcome;
    if (displayed === report && P.el('dialog').open && P.el('file16-platform-report')) show(report);
  });
})(window.PA);
