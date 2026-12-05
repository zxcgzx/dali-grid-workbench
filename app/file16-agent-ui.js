/* File16 task selection and coder-agent evaluation share the request page's dialog. */
(function (P) {
  'use strict';
  const tasks = window.FILE16_AGENT_TASKS;
  if (!Array.isArray(tasks) || !tasks.length) return;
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
        const task = tasks.find(item => item.id === taskId);
        if (!task || typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id)) continue;
        savedRuns.set(taskId, id);
        runs.set(taskId, {taskId, id, state:'running', message:'正在查询上次提交的评测。'});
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

  function renderTask() {
    const options = tasks.map(task => {
      const title = P.benchmark.task(task.id)?.title || '';
      return '<option value="' + h(task.id) + '"' + (selected === task ? ' selected' : '') + '>' + h(task.id + ' · ' + title) + '</option>';
    }).join('');
    const answers = selected.clarifications.map(row => '<dt>' + h(row.topic) + '</dt><dd>' + h(row.answer) + '</dd>').join('');
    const history = selected.runs.map(row => '<li><strong>' + h(row.label) + '</strong> · ' + h(row.state) + '</li>').join('');
    content.innerHTML = '<section class="file16-agent-panel"><div class="card-head"><h3>Agent 题库</h3>' +
      '<button type="button" class="btn small" data-action="close-dialog">关闭</button></div>' +
      '<label for="file16-agent-task">选择题目</label><select id="file16-agent-task">' + options + '</select>' +
      '<blockquote>' + h(selected.prompt) + '</blockquote>' +
      '<div class="file16-test-actions"><button type="button" class="btn primary" data-action="file16-agent-evaluate">测试平台建模与求解</button>' +
      '<button type="button" class="btn" data-action="file16-agent-fill">填入需求（单断面）</button>' +
      (P.file16PlatformTest.last(selected.id) ? '<button type="button" class="btn" data-action="file16-agent-last">查看上次测试报告</button>' : '') + '</div>' +
      '<p>使用所选题目运行平台，按题面与澄清核对建模规格。Q1、Q2 另有出题人提供的数值基准。</p>' +
      '<details><summary>出题人澄清（' + selected.clarifications.length + '）</summary>' +
      (answers ? '<dl>' + answers + '</dl>' : '<p>附件中没有此题的补充说明。</p>') + '</details>' +
      '<details><summary>历史评测记录（' + selected.runs.length + '）</summary>' +
      (history ? '<ul>' + history + '</ul>' : '<p>附件中没有此题的历史评测记录。</p>') + '</details>' +
      '<details><summary>晓涵 Agent 独立作答</summary><div class="file16-agent-current"><p id="file16-agent-status" role="status"></p>' +
      '<button type="button" id="file16-agent-run" class="btn" data-action="file16-agent-run">运行晓涵 Agent 作答</button></div></details></section>';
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
      const grade = run.passed === true ? '判分通过' : run.passed === false ? '判分未通过' : '未取得判分';
      message = [grade, run.message].filter(Boolean).join(' · ');
    }
    status.textContent = message;
    button.textContent = run?.state === 'running' && run.notice ? '刷新评测状态' : '运行晓涵 Agent 作答';
    button.disabled = !service.available || run?.state === 'starting' || (run?.state === 'running' && !run.notice);
  }

  function checkedRun(response, taskId, runId) {
    if (response?.taskId !== taskId || typeof response.id !== 'string' || !/^[\w-]{1,128}$/.test(response.id) ||
        (runId && response.id !== runId) || !['running','completed','failed'].includes(response.state)) {
      throw Error('评测服务返回的任务或运行状态不匹配。');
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
        runs.set(taskId, {state:'failed', message:'服务已找不到上次提交的评测，可以重新运行。'});
      } else {
        run.notice = '未能取得本次评测状态。' + error.message;
      }
    }
    updateStatus();
    schedulePoll();
  }

  async function startRun() {
    if (!open || !dialog.open || !service.available) return;
    const id = selected.id, previous = runs.get(id);
    if (previous?.state === 'running') return previous.notice ? refreshRun(id) : undefined;
    if (previous?.state === 'starting') return;
    runs.set(id, {state:'starting', message:'正在提交评测任务。'});
    updateStatus();
    try {
      const response = await P.api(endpoint + '/runs', {taskId:id}, 30000);
      runs.set(id, checkedRun(response, id));
      rememberRun(id, response.id);
    } catch (error) {
      runs.set(id, {state:'failed', message:'提交评测失败。' + error.message});
    }
    updateStatus();
    schedulePoll();
  }

  async function showBank() {
    if (P.state.busy || P.dispatch.isAutoRunning()) return;
    const version = ++generation;
    if (window.location?.protocol !== 'file:') restoreRuns();
    open = true;
    service = {available:false, message:'正在检查评测服务。'};
    renderTask();
    if (!dialog.open) dialog.showModal();
    updateStatus();
    if (window.location?.protocol === 'file:') {
      service.message = '离线页面可以查看和填入原题。运行评测请通过「启动平台」打开本地服务。';
    } else {
      try {
        const response = await P.api(endpoint + '/status', undefined, 10000);
        if (version !== generation) return;
        service = {available:response?.available === true, message:response?.message || (response?.available ? '可运行所选题目的评测。' : '当前服务尚未配置 Agent。')};
      } catch (error) {
        if (version !== generation) return;
        service = {available:false, message:'此站点的 Agent 评测服务暂不可用。' + error.message};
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
