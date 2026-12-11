/* File16 task selection and coder-agent evaluation are available from model settings. */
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

  function historyHTML(id) {
    const history = window.FILE16_HISTORY;
    const entry = history?.cases?.[id];
    if (!entry) return '';
    const rows = entry.attempts.map(attempt => {
      const time = attempt.startedAt ? '批次时间 ' + new Date(attempt.startedAt).toLocaleString('zh-CN', {timeZone:'Asia/Shanghai', hour12:false}) : '批次时间未记录';
      return '<li><span>' + h(attempt.batch) + ' · ' + h(time) + '</span> · ' + h(attempt.status) + ' · ' +
        (attempt.passed ? '校核通过' : '校核未通过') +
        (attempt.initialBatchReportedPass === false && attempt.passed ? '<p>初版批次汇总记为未通过，归档复核记为通过。</p>' : '') +
        (attempt.failedChecks.length ? '<p>未通过项：' + h(attempt.failedChecks.join('、')) + '</p>' : '') + '</li>';
    }).join('');
    return '<details class="file16-history"><summary>历史 Agent 校核记录（' + entry.attempts.length + ' 次）</summary>' +
      '<p>归档结论：' + (entry.passed ? '通过' : '未通过') + '。来源：' + h(history.archive) + ' · ' + h(history.model) + ' 离线回放。时间均为北京时间。</p>' +
      '<ol>' + rows + '</ol></details>';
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
    content.innerHTML = '<section class="file16-agent-panel"><div class="card-head"><h3>建模与求解校核</h3>' +
      '<button type="button" class="btn small" data-action="close-dialog">关闭</button></div>' +
      '<label for="file16-agent-task">选择调度场景</label><select id="file16-agent-task">' + options + '</select>' +
      '<blockquote>' + h(selected.prompt) + '</blockquote>' +
      '<div class="file16-test-actions"><button type="button" class="btn primary file16-start-assessment" data-action="file16-agent-evaluate">开始校核</button>' +
      '<button type="button" class="btn" data-action="file16-agent-fill">填入需求（单断面）</button>' +
      (P.file16PlatformTest.last(selected.id) ? '<button type="button" class="btn" data-action="file16-agent-last">查看本次会话的校核报告</button>' : '') + '</div>' +
      '<p>校核当前场景的模型规格，连接求解服务后可核查本次计算回执。</p>' + historyHTML(selected.id) +
      (selected.sourceIds ? '' : '<details><summary>晓涵 Agent 独立运行</summary><div class="file16-agent-current"><p id="file16-agent-status" role="status"></p>' +
      '<button type="button" id="file16-agent-run" class="btn" data-action="file16-agent-run">运行晓涵 Agent</button></div></details>') + '</section>';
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
    service = {available:false, message:'正在检查 Agent 服务。'};
    renderTask();
    if (!dialog.open) dialog.showModal();
    updateStatus();
    if (window.location?.protocol === 'file:') {
      service.message = '离线页面可校核模型规格。运行晓涵 Agent 请通过「启动平台」打开本地服务。';
    } else {
      try {
        const response = await P.api(endpoint + '/status', undefined, 10000);
        if (version !== generation) return;
        service = {available:response?.available === true, message:response?.message || (response?.available ? '可运行所选场景的校核。' : '当前服务尚未配置 Agent。')};
      } catch (error) {
        if (version !== generation) return;
        service = {available:false, message:'此站点的 Agent 服务暂不可用。' + error.message};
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
