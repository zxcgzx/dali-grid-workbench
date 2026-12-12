/* File16 archived runs and current workbench evaluation share the original task mapping. */
(function (P) {
  'use strict';
  const tasks = window.FILE16_AGENT_TASKS;
  if (!Array.isArray(tasks) || !tasks.length) return;
  const originals = tasks.filter(task => !task.sourceIds), combinations = tasks.filter(task => task.sourceIds);
  const h = P.h, dialog = P.el('dialog'), content = P.el('dialog-content');
  const endpoint = '/api/file16-agent', runs = new Map();
  const savedRuns = new Map(), storageKey = 'dali-file16-agent-runs-v1';
  let selected = tasks[0], open = false, timer, generation = 0;
  let restored = false;
  let service = {available:false, message:''};

  function restoreRuns() {
    if (restored) return;
    restored = true;
    try {
      const entries = JSON.parse(sessionStorage.getItem(storageKey) || '[]');
      for (const [taskId, id] of entries) {
        const task = originals.find(item => item.id === taskId);
        if (!task || typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id)) continue;
        savedRuns.set(taskId, id);
        runs.set(taskId, {taskId, id, state:'running', message:'正在查询上次提交的校核任务。'});
        selected = task;
      }
    } catch { /* The bank also works when session storage is unavailable. */ }
  }

  function rememberRun(taskId, id) {
    savedRuns.delete(taskId);
    if (id) savedRuns.set(taskId, id);
    try {
      if (savedRuns.size) sessionStorage.setItem(storageKey, JSON.stringify([...savedRuns]));
      else sessionStorage.removeItem(storageKey);
    } catch { /* The in-memory run remains available for this page. */ }
  }

  function conclusion(entry) {
    if (entry.passed) return {text:'通过', tone:'pass'};
    if (entry.attempts.at(-1)?.status === '运行超时') return {text:'运行超时', tone:'timeout'};
    return {text:'数值未通过', tone:'fail'};
  }

  function archiveOverview(titles) {
    const history = window.FILE16_HISTORY;
    if (!history?.cases) return '';
    const counts = {pass:0, timeout:0, fail:0};
    let attempts = 0;
    const rows = [];
    for (const task of tasks) {
      const entry = history.cases[task.id];
      if (!entry) continue;
      const {text,tone} = conclusion(entry);
      counts[tone]++;
      attempts += entry.attempts.length;
      rows.push('<button type="button" class="file16-archive-row" data-action="file16-agent-history" data-id="' + h(task.id) +
        '" aria-pressed="' + (task===selected) + '" aria-controls="file16-selected-assessment"><span>' + h(titles.get(task.id) || task.title) +
        '</span><span class="file16-verdict is-' + tone + '">' + h(text) + '</span></button>');
    }
    const stats = [[rows.length,'调度场景'],[counts.pass,'通过'],[counts.timeout,'运行超时'],[counts.fail,'数值未通过']];
    return '<section id="file16-archive-overview" class="file16-archive-overview"><h4>外部对照 · 晓涵 Agent 离线运行归档</h4>' +
      '<p class="file16-source">' + h(history.model) + ' · 共 ' + attempts + ' 次运行 · 来源 <span>' + h(history.archive) + '</span></p>' +
      '<dl class="file16-archive-counts">' + stats.map(([value,label])=>'<div><dt>'+label+'</dt><dd>'+value+'</dd></div>').join('') + '</dl>' +
      '<h4>按场景查看归档结果</h4><div class="file16-archive-list" role="group" aria-label="场景归档结论">' + rows.join('') + '</div></section>';
  }

  function comparisonHTML(entry) {
    if (!entry.metrics) return '';
    const print = (value, fallback) => Number.isFinite(value) ? h(value) : fallback;
    const rows = [['代理目标值',entry.metrics.proxyObjective],['交流综合评分',entry.metrics.acTotalScore]];
    const grade = (value, yes, no) => value == null ? '未记录' : value ? yes : no;
    const checks = [['model_match','模型匹配'],['status_match','求解状态'],['objective_match','目标值'],['decisions_match','设备决策'],
      ['physics_and_spec_match','物理约束与模型规格'],['reported_match','报告指标']];
    const breakdown = entry.checks ? '<details class="file16-check-breakdown"><summary>建模与求解分项</summary><dl>' +
      checks.map(([key,label])=>'<div><dt>'+label+'</dt><dd>'+grade(entry.checks[key],'通过','未通过')+'</dd></div>').join('') + '</dl></details>' : '';
    return '<table class="file16-archive-metrics"><caption>最终归档数值对照</caption><thead><tr><th scope="col">指标</th><th scope="col">参考值</th><th scope="col">回放值</th></tr></thead><tbody>' +
      rows.map(([label,pair]) => '<tr><th scope="row">' + label + '</th><td>' + print(pair?.reference,'未记录') + '</td><td>' + print(pair?.submitted,'未取得') + '</td></tr>').join('') +
      '</tbody></table><p>回放结果比对 · ' + grade(entry.comparisonPassed,'通过','未通过') +
      '　模型矩阵精确匹配（归档判定）· ' + grade(entry.exactModel,'匹配','不匹配') + '</p>' + breakdown;
  }

  function historyHTML(id) {
    const history = window.FILE16_HISTORY;
    const entry = history?.cases?.[id];
    if (!entry) return '';
    const rows = entry.attempts.map(attempt => {
      const time = attempt.startedAt ? '批次时间 ' + new Date(attempt.startedAt).toLocaleString('zh-CN', {timeZone:'Asia/Shanghai', hour12:false}) : '批次时间未记录';
      return '<li><span>' + h(attempt.batch) + ' · ' + h(time) + '</span> · ' + h(attempt.status) + ' · ' +
        (attempt.passed ? '校核通过' : attempt.status === '运行超时' ? '超时结束' : '校核未通过') +
        (attempt.initialBatchReportedPass === false && attempt.passed ? '<p>初版批次汇总记为未通过，归档复核记为通过。</p>' : '') +
        (attempt.failedChecks.length ? '<p>未通过项：' + h(attempt.failedChecks.join('、')) + '</p>' : '') + '</li>';
    }).join('');
    return '<details class="file16-history" open><summary>本场景的离线运行记录（' + entry.attempts.length + ' 次）</summary>' +
      '<p>最终归档结论 · <strong>' + h(conclusion(entry).text) + '</strong></p>' + comparisonHTML(entry) +
      '<p>各批次运行记录（北京时间）</p><ol>' + rows + '</ol></details>';
  }

  function renderTask() {
    const titles = new Map(P.benchmark.cases().map(item => [item.id, item.title]));
    function group(label, items) {
      const options = items.map(task => {
        const title = titles.get(task.id) || task.title || '调度场景';
        return '<option value="' + h(task.id) + '"' + (selected === task ? ' selected' : '') + '>' + h(title) + '</option>';
      }).join('');
      return '<optgroup label="' + h(label + '（' + items.length + '）') + '">' + options + '</optgroup>';
    }
    const options = group('基础业务场景', originals) + group('组合业务场景', combinations);
    const scroll = content.querySelector?.('.file16-archive-list')?.scrollTop || 0;
    content.innerHTML = '<section class="file16-agent-panel file16-assessment"><div class="card-head"><h3>建模与求解评测</h3>' +
      '<button type="button" class="btn small" data-action="close-dialog">关闭</button></div>' +
      '<p>被测对象为<strong>运行方式智能调整平台 V1.0</strong>。评测人员提交的需求进入平台的日常调度流程。晓涵评测 Agent 是可选的外部评测方，其独立运行记录可用于对照。</p><div class="file16-assessment-columns">' + archiveOverview(titles) + '<section class="file16-selected-assessment" id="file16-selected-assessment" tabindex="-1">' +
      '<label for="file16-agent-task">本次能力评测场景</label><select id="file16-agent-task">' + options + '</select>' +
      '<blockquote>' + h(selected.prompt) + '</blockquote>' +
      '<div class="file16-test-actions"><button type="button" class="btn primary file16-start-assessment" data-action="file16-agent-evaluate">开始本次评测</button>' +
      '<button type="button" class="btn" data-action="file16-agent-fill">填入需求（单断面）</button>' +
      (P.file16PlatformTest.last(selected.id) ? '<button type="button" class="btn" data-action="file16-agent-last">查看本次会话的平台能力评测报告</button>' : '') + '</div>' +
      '<p>开始评测后，平台识别本场景的调度需求，核对模型中的设备、参数与约束。取得本次求解回执后，可按场景核对设备决策和运行指标。</p>' + historyHTML(selected.id) +
      (selected.sourceIds ? '' : '<details><summary>外部对照 · 晓涵 Agent 独立运行</summary><div class="file16-agent-current"><p id="file16-agent-status" role="status"></p>' +
      '<button type="button" id="file16-agent-run" class="btn" data-action="file16-agent-run">运行晓涵 Agent</button></div></details>') + '</section></div></section>';
    const list = content.querySelector?.('.file16-archive-list');
    if (list) list.scrollTop = scroll;
    updateStatus();
  }

  function updateStatus() {
    if (!open || !dialog.open) return;
    const status = P.el('file16-agent-status'), button = P.el('file16-agent-run');
    if (!status || !button) return;
    const run = runs.get(selected.id);
    let message = run?.notice || run?.message || service.message;
    if (!service.available && run?.state === 'running') message = service.message;
    if (run?.state === 'completed') {
      const grade = run.passed === true ? '校核通过' : run.passed === false ? '校核未通过' : '缺少校核结论';
      message = [grade, run.message].filter(Boolean).join(' · ');
    }
    // Older Agent services return these labels in otherwise useful runtime diagnostics.
    status.textContent = String(message || '')
      .replaceAll('题库中的有效题号', '有效调度场景').replaceAll('题库', '场景数据')
      .replaceAll('已有一题', '已有一个场景').replaceAll('此题', '该场景')
      .replaceAll('作答', '执行调度任务').replaceAll('判分', '校核')
      .replace(/\b(?:Q\d+|C\d{2}|BAS-[A-Z0-9-]+)\b/g, id => P.benchmark.cases().find(item => item.id === id)?.title || id);
    button.textContent = run?.state === 'running' && run.notice ? '刷新运行状态' : '运行晓涵 Agent';
    button.disabled = !service.available || run?.state === 'starting' || (run?.state === 'running' && !run.notice);
  }

  function checkedRun(response, taskId, runId) {
    if (response?.taskId !== taskId || typeof response.id !== 'string' || !/^[\w-]{1,128}$/.test(response.id) ||
        (runId && response.id !== runId) || !['running','completed','failed'].includes(response.state)) {
      throw Error('校核服务返回的任务或运行状态不匹配。');
    }
    return response;
  }

  function schedulePoll() {
    clearTimeout(timer);
    if (!open || !dialog.open || !service.available) return;
    const run = runs.get(selected.id);
    if (run?.state === 'running' && !run.notice && !run.polling) {
      timer = setTimeout(() => refreshRun(selected.id), 2000);
    }
  }

  async function refreshRun(taskId) {
    const run = runs.get(taskId);
    if (run?.state !== 'running' || run.polling) return;
    run.polling = true;
    run.notice = '';
    updateStatus();
    try {
      const result = await P.api(endpoint + '/runs/' + encodeURIComponent(run.id), undefined, 15000);
      runs.set(taskId, checkedRun(result, taskId, run.id));
    } catch (error) {
      run.polling = false;
      if (error.status === 404) {
        rememberRun(taskId, null);
        runs.set(taskId, {state:'failed', message:'服务已找不到上次提交的运行记录，可以重新运行。'});
      } else {
        run.notice = '未能取得本次运行状态。' + error.message;
      }
    }
    updateStatus();
    schedulePoll();
  }

  async function startRun() {
    if (!open || !dialog.open || !service.available || selected.sourceIds) return;
    const id = selected.id, previous = runs.get(id);
    if (previous?.state === 'running') return previous.notice ? refreshRun(id) : undefined;
    if (previous?.state === 'starting') return;
    runs.set(id, {state:'starting', message:'正在提交独立运行任务。'});
    updateStatus();
    try {
      const response = await P.api(endpoint + '/runs', {taskId:id}, 30000);
      runs.set(id, checkedRun(response, id));
      rememberRun(id, response.id);
    } catch (error) {
      runs.set(id, {state:'failed', message:'提交任务失败。' + error.message});
    }
    updateStatus();
    schedulePoll();
  }

  async function showBank() {
    if (P.state.busy || P.dispatch.isAutoRunning()) return;
    const version = ++generation;
    if (window.location?.protocol !== 'file:') restoreRuns();
    open = true;
    service = {available:false, message:'正在检查晓涵 Agent 独立运行服务。'};
    renderTask();
    if (!dialog.open) dialog.showModal();
    updateStatus();
    if (window.location?.protocol === 'file:') {
      service.message = '离线页面可校核模型规格。运行晓涵 Agent 请通过「启动平台」打开本地服务。';
    } else {
      try {
        const response = await P.api(endpoint + '/status', undefined, 10000);
        if (version !== generation) return;
        service = {available:response?.available === true, message:response?.message || (response?.available ? '可提交所选场景供晓涵 Agent 独立运行。' : '当前服务尚未配置晓涵 Agent。')};
      } catch (error) {
        if (version !== generation) return;
        service = {available:false, message:'晓涵 Agent 独立运行服务暂不可用。' + error.message};
      }
    }
    updateStatus();
    schedulePoll();
  }

  dialog.addEventListener('close', () => {
    if (!dialog.open) { open = false; generation++; clearTimeout(timer); }
  });
  document.addEventListener('change', event => {
    if (!open || !dialog.open || event.target.id !== 'file16-agent-task') return;
    const next = tasks.find(task => task.id === event.target.value);
    if (!next) return;
    selected = next;
    renderTask();
    P.el('file16-agent-task')?.focus();
    schedulePoll();
  });
  Object.assign(P.actions, {
    'file16-agent-open':showBank,
    'file16-agent-history'(button) {
      if (!open || !dialog.open) return;
      const next = tasks.find(task => task.id === button.dataset.id);
      if (!next) return;
      selected = next;
      renderTask();
      P.el('file16-selected-assessment')?.focus();
      schedulePoll();
    },
    'file16-agent-run':startRun,
    'file16-agent-evaluate'() {
      if (open && dialog.open) return P.file16PlatformTest.start(selected);
    },
    'file16-agent-last'() {
      if (open && dialog.open) P.file16PlatformTest.show(P.file16PlatformTest.last(selected.id));
    },
    'file16-agent-fill'() {
      if (!open || !dialog.open || P.state.busy || P.dispatch.isAutoRunning()) return;
      dialog.close();
      P.dispatch.fillRequest(selected.prompt, 'single');
    }
  });
})(window.PA);
