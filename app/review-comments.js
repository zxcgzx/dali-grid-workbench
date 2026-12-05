/* Shared page review. Records and permissions are authoritative on the server. */
(function (g) {
  'use strict';
  const LIMIT = 4000;
  const ONLINE_URL = 'https://dali-ad-modeling-workbench-20261130.muteddate64.chatgpt.site/?review=1';
  const ACCESS_KEY = 'dali-review-access';
  const validAccessToken = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  const text = (value, limit = 240) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
  const clamp = value => Math.max(0, Math.min(1, Number.isFinite(value) ? value : .5));
  const contextFields = ['page','tab','dispatchRequestView','dispatchModelView','dispatchModelSection','resultScope','resultId','questionId','specHash','period','scenario','benchmarkBrowseId','tableKind','tablePage','tableQuery','chartGen','mapState','selection','generatorPage','matrixPage','resultLinePage','resultBusPage','resultLineQuery','resultBusQuery'];
  const requestViewValues = ['map','summary'];
  const modelContextEnums = {dispatchModelView:['process','constraints'],dispatchModelSection:['objective','constraints','variables']};
  const numericFields = new Set(['period','tablePage','generatorPage','matrixPage','resultLinePage','resultBusPage']);
  function cleanContext(input = {}) {
    const result = {};
    for (const key of contextFields) {
      const value = input[key];
      if (value === undefined || value === null || value === '') continue;
      if (key === 'dispatchRequestView') { if (input.page === 'request' && requestViewValues.includes(value)) result[key] = value; }
      else if (Object.hasOwn(modelContextEnums,key)) { if (input.page === 'model' && modelContextEnums[key].includes(value)) result[key] = value; }
      else if (numericFields.has(key)) { if (Number.isSafeInteger(value) && value >= 0 && value <= 10000) result[key] = value; }
      else if (typeof value === 'string') result[key] = text(value, /Query$/.test(key) ? 2000 : key === 'specHash' ? 128 : key === 'selection' ? 100 : 240);
    }
    return result;
  }
  function effectiveRequestView(value, hasDraft) { return requestViewValues.includes(value) ? value : hasDraft ? 'summary' : 'map'; }
  function requestViewState(context = {}) { return {requestView:cleanContext(context).dispatchRequestView || 'summary'}; }
  function modelViewState(context = {}) { const value = cleanContext(context); return {modelView:value.dispatchModelView || 'process',modelSection:value.dispatchModelSection || 'objective'}; }
  function contextKey(context = {}) {
    const value = cleanContext(context);
    // Earlier request comments were created when this panel only had a summary.
    if (value.page === 'request') value.dispatchRequestView = requestViewState(value).requestView;
    // Older model comments belong to the initial process / objective view.
    if (value.page === 'model') { const view = modelViewState(value); value.dispatchModelView = view.modelView; value.dispatchModelSection = view.modelSection; }
    return contextFields.filter(key => value[key] !== undefined).map(key => key + ':' + JSON.stringify(value[key])).join('|');
  }
  function sameContext(a, b) { return contextKey(a) === contextKey(b); }
  function newClientId() {
    if (g.crypto?.randomUUID) return g.crypto.randomUUID();
    const bytes = new Uint8Array(16);
    if (g.crypto?.getRandomValues) g.crypto.getRandomValues(bytes);
    else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, value => value.toString(16).padStart(2,'0')).join('');
    return hex.slice(0,8) + '-' + hex.slice(8,12) + '-' + hex.slice(12,16) + '-' + hex.slice(16,20) + '-' + hex.slice(20);
  }
  function fingerprint(element) {
    if (!element) return '';
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName)) return text(element.getAttribute('aria-label') || element.getAttribute('placeholder') || element.getAttribute('name') || '');
    return text(element.textContent || element.getAttribute('aria-label') || element.getAttribute('alt') || '');
  }
  function cssEscape(value) { return g.CSS?.escape ? g.CSS.escape(value) : String(value).replace(/[^a-zA-Z0-9_-]/g, character => '\\' + character.codePointAt(0).toString(16) + ' '); }
  function selectorFor(element, doc) {
    const parts = [];
    let target = element;
    for (let depth = 0; target && target.nodeType === 1 && depth < 16; depth++, target = target.parentElement) {
      if (target.id) {
        const candidate = '#' + cssEscape(target.id);
        try { if (doc.querySelectorAll(candidate).length === 1) { parts.unshift(candidate); break; } } catch { /* Continue with structural path. */ }
      }
      const tag = (target.localName || target.tagName.toLowerCase());
      const siblings = target.parentElement ? Array.from(target.parentElement.children).filter(sibling => sibling.localName === target.localName) : [target];
      parts.unshift(tag + (siblings.length > 1 ? ':nth-of-type(' + (siblings.indexOf(target) + 1) + ')' : ''));
      if (tag === 'body') break;
    }
    return parts.join(' > ').slice(0, 2048);
  }
  function buildAnchor(element, point, doc) {
    const box = element.getBoundingClientRect();
    const label = text(element.getAttribute('aria-label') || element.getAttribute('alt') || element.labels?.[0]?.textContent || fingerprint(element) || element.closest('section,article')?.querySelector('h2,h3,h4')?.textContent || '页面元素', 100);
    return {selector: selectorFor(element, doc), tag: String(element.localName || element.tagName).toLowerCase(), text: fingerprint(element), label, x: clamp(box.width ? (point.x - box.left) / box.width : .5), y: clamp(box.height ? (point.y - box.top) / box.height : .5)};
  }
  function resolveAnchor(anchor, doc, expectedContext, visibleContext) {
    // Identical element text in another page subview must never receive this pin.
    if (arguments.length > 2 && (!expectedContext || !visibleContext || !sameContext(expectedContext,visibleContext))) return null;
    if (!anchor || typeof anchor.selector !== 'string' || !/^[a-z][a-z0-9-]*$/i.test(anchor.tag || '')) return null;
    const matches = element => !!element && !element.closest('[data-review-ui]') && element.localName?.toLowerCase() === anchor.tag.toLowerCase() && fingerprint(element) === anchor.text;
    try { const candidates = doc.querySelectorAll(anchor.selector); if (candidates.length === 1 && matches(candidates[0])) return candidates[0]; } catch { return null; }
    // A changed layout may retain a uniquely identifiable text element. An empty
    // fingerprint is never used to guess a replacement element.
    if (!anchor.text) return null;
    try {const candidates = Array.from(doc.querySelectorAll(anchor.tag)).filter(matches); return candidates.length === 1 ? candidates[0] : null;} catch {return null;}
  }
  g.DaliReviewCore = Object.freeze({text,clamp,cleanContext,contextKey,sameContext,effectiveRequestView,requestViewState,modelViewState,fingerprint,selectorFor,buildAnchor,resolveAnchor,newClientId,escapeHTML:esc,validAccessToken});
  if (!g.document || !g.addEventListener) return;
  const doc = g.document;
  const P = () => g.PA;
  const icon = (name, cls = '') => '<svg class="rv-icon ' + cls + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ({comment:'<path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-4 3v-10A7.5 7.5 0 0 1 9.5 4h3A7.5 7.5 0 0 1 20 11.5Z"/><path d="M7 9h8M7 13h5"/>',close:'<path d="m6 6 12 12M18 6 6 18"/>',pin:'<path d="M12 21s7-6.3 7-12a7 7 0 0 0-14 0c0 5.7 7 12 7 12Z"/><circle cx="12" cy="9" r="2.5"/>',cursor:'<path d="m5 3 14 10-7 1-3 7Z"/>',check:'<path d="m5 12 4 4L19 6"/>',refresh:'<path d="M20 7v5h-5M4 17v-5h5"/><path d="M6 6a8 8 0 0 1 13 3M5 15a8 8 0 0 0 13 3"/>',users:'<circle cx="9" cy="8" r="3"/><path d="M3 21v-2a6 6 0 0 1 12 0v2M17 5a3 3 0 0 1 0 6M21 21v-2a6 6 0 0 0-4-5"/>',lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/>',edit:'<path d="m16 3 5 5L8 21H3v-5Z"/><path d="m13 6 5 5"/>',trash:'<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7"/>'}[name] || '') + '</svg>';
  const state = {open:false,tool:'browse',session:null,comments:[],filter:'pending',scope:'all',selected:null,draft:null,busy:false,loading:false,error:'',syncedAt:null,members:[],managing:false,epoch:0,requests:new Set(),refreshing:0,positionFrame:0,observer:null,highlight:null,returnFocus:null,dialog:null,accessToken:'',accessInvalid:false,revealedLink:null,editingLink:null};
  let root, panel, list, status, composer, memberBody, pinLayer, targetOutline, toggle, sessionBox, controls;
  let poll;
  const pageNames = {home:'平台概览',request:'需求输入',model:'动态建模',math:'模型确认',check:'模型校验',solve:'方案计算',result:'运行结果',data:'节点与测点',history:'业务题目与答案',documents:'使用说明','model-config':'模型配置','system-data':'系统数据'};
  const tabNames = {benchmark:'运行概览',map:'电气拓扑',generators:'机组出力',voltage:'母线电压',matrix:'线路状态',lines:'线路状态',compare:'时段对比',process:'计算记录',studio:'动态建模',versions:'模型记录',model:'模型参数',mapping:'节点与测点',services:'计算服务',snapshot:'断面数据',columns:'模型方程'};
  function currentContext() {
    const p = P(), s = p?.state || {}, c = {page:s.page || doc.body.dataset.adPage || 'home',tab:s.tabs?.[s.page] || ''};
    if (c.page === 'result') {
      c.benchmarkBrowseId = s.benchmarkBrowseId;
      if (!c.benchmarkBrowseId) {
        c.resultScope = s.resultScope || (p?.isOperatingResult?.(s.result) ? 'operating' : s.result ? 'model' : '');
        c.resultId = s.result?.id || s.result?.run_id || '';
        c.questionId = s.result?.question_id || '';
        c.specHash = s.result?.spec_hash || '';
        c.period = s.period || 0; c.scenario = s.resultScenario || s.result?.selected_scenario || s.result?.default_scenario || '';
        for (const key of ['chartGen','mapState','selection','generatorPage','matrixPage','resultLinePage','resultBusPage','resultLineQuery','resultBusQuery']) c[key] = s[key];
      }
    } else if (['request','model','math','check','solve'].includes(c.page)) {
      c.specHash = s.compiled?.spec_hash || '';
      c.questionId = p?.benchmark?.forSpec?.(s.draft)?.id || '';
      if (c.page === 'request') c.dispatchRequestView = effectiveRequestView(p?.dispatch?.state?.requestView,!!s.draft);
      if (c.page === 'model' && p?.dispatch?.state) {
        c.dispatchModelView = p.dispatch.state.modelView;
        c.dispatchModelSection = p.dispatch.state.modelSection;
      }
    } else if (c.page === 'data') {
      for (const key of ['tableKind','tablePage','tableQuery']) c[key] = s[key];
    }
    return cleanContext(c);
  }
  function contextLabel(context) {
    const labels = [pageNames[context.page] || '页面'];
    if (context.tab && tabNames[context.tab] && tabNames[context.tab] !== labels[0]) labels.push(tabNames[context.tab]);
    if (context.page === 'request') labels.push(requestViewState(context).requestView === 'map' ? '大理地图' : '需求摘要');
    if (context.page === 'model') {
      if (context.dispatchModelView) labels.push({process:'建模过程',constraints:'约束编辑'}[context.dispatchModelView]);
      if (context.dispatchModelSection) labels.push({objective:'目标函数',constraints:'约束条件',variables:'模型变量'}[context.dispatchModelSection]);
    }
    if (context.questionId) labels.push(context.questionId);
    if (context.scenario) labels.push(({BASE:'正常方式',B0876:'876号线退出',G0192:'192号机组退出'})[context.scenario] || context.scenario);
    if (context.page === 'result' && Number.isInteger(context.period)) labels.push('T' + String(context.period + 1).padStart(2,'0'));
    return labels.join(' · ').slice(0,100);
  }
  function setStatus(message, bad = false) { state.error = bad ? message : ''; status.textContent = message; status.classList.toggle('is-error',bad); status.setAttribute('role',bad ? 'alert' : 'status'); }
  function timeLabel(value) { const date = new Date(value); return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}); }
  function synchronized() { state.syncedAt = Date.now(); setStatus('已同步 · ' + new Date(state.syncedAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})); }
  function selectedComment() { return state.comments.find(comment => comment.id === state.selected); }
  function allowed(key) { return state.session?.permissions?.[key] === true; }
  function isReviewNode(target) { return !!target?.closest?.('[data-review-ui],#review-mode-toggle'); }
  async function api(path, options = {}) {
    const controller = new AbortController(); state.requests.add(controller);
    const timer = setTimeout(() => controller.abort(),20000);
    try {
      const headers = options.body === undefined ? {'Accept':'application/json'} : {'Accept':'application/json','Content-Type':'application/json','X-Review-Request':'1'};
      if(state.accessToken)headers.Authorization = 'Bearer ' + state.accessToken;
      const response = await fetch('/api/review/' + path,{method:options.method || 'GET',credentials:'same-origin',cache:'no-store',signal:controller.signal,headers,body:options.body === undefined ? undefined : JSON.stringify(options.body)});
      let value; try { value = await response.json(); } catch { const error = new Error('批注服务暂时无法访问，请稍后重试。'); error.status = response.status; throw error; }
      if (!response.ok) { const error = new Error(typeof value.error === 'string' ? value.error : '操作未完成，请重试。'); error.status = response.status; error.data = value; throw error; }
      return value;
    } catch (error) { if (error.name === 'AbortError') throw new Error('连接超时，内容尚未保存，请重试。'); throw error; }
    finally { clearTimeout(timer); state.requests.delete(controller); }
  }
  function clearProtectedContent() {
    state.comments = []; state.members = []; state.selected = null; state.draft = null; state.managing = false; state.tool = 'browse';
    state.revealedLink = null; state.editingLink = null;
    pinLayer.replaceChildren(); composer.replaceChildren(); memberBody.replaceChildren(); list.replaceChildren();
    doc.body.classList.remove('review-placing'); hideOutline(); composer.hidden = true; memberBody.hidden = true;
  }
  function forgetAccess() {
    state.accessToken = ''; state.accessInvalid = true;
    try {g.sessionStorage?.removeItem(ACCESS_KEY);} catch { /* Denied browser storage must not retain an invalid access path. */ }
    clearProtectedContent();
  }
  async function checkSession(epoch) {
    let session;
    try { session = await api('session'); }
    catch (error) {if (error.status === 404 || error.status === 501) session = {available:false,permissions:{read:false,create:false,manage:false}};else throw error;}
    if (!state.open || epoch !== state.epoch) return false;
    const previous = state.session;
    if (previous && (previous.user?.id !== session.user?.id || previous.role !== session.role || previous.permissions?.manage && !session.permissions?.manage || previous.permissions?.create && !session.permissions?.create)) clearProtectedContent();
    state.session = session;
    if(state.accessToken && session.available !== false && !session.authenticated)forgetAccess();
    if (!session.permissions?.read) clearProtectedContent();
    renderSession(); renderControls();
    return !!session.permissions?.read;
  }
  async function refresh({manual = false} = {}) {
    if (!state.open || state.refreshing === state.epoch || location.protocol === 'file:') return;
    const epoch = state.epoch; state.refreshing = epoch;
    if (manual) setStatus('正在同步…');
    try {
      if (!await checkSession(epoch)) { if (state.open && epoch === state.epoch) { setStatus(''); renderList(); } return; }
      const comments = []; let cursor = '', pages = 0;
      do {
        const value = await api('comments' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''));
        if (!state.open || epoch !== state.epoch) return;
        if (!Array.isArray(value.comments)) throw new Error('批注数据格式异常，请重试。');
        comments.push(...value.comments); cursor = value.nextCursor || '';
        if (++pages > 100) throw new Error('批注数量较多，请稍后重试。');
      } while (cursor);
      state.comments = comments; synchronized(); renderControls(); renderList(); schedulePosition();
    } catch (error) {
      if (!state.open || epoch !== state.epoch) return;
      if (error.status === 401 || error.status === 403) { forgetAccess(); state.session = {available:true,authenticated:false,permissions:{read:false,create:false,manage:false}}; renderSession(); renderControls(); renderList(); }
      setStatus(error.message,true);
    } finally { if (state.refreshing === epoch) state.refreshing = 0; }
  }
  function renderSession() {
    const session = state.session;
    if (location.protocol === 'file:' || session?.available === false) { sessionBox.innerHTML = '<div class="rv-access"><span class="rv-access-icon">' + icon('comment') + '</span><h3>在线审阅</h3><p>请在在线网站中使用批注，内容将与审阅成员同步。</p><a class="rv-button is-primary" href="' + ONLINE_URL + '" target="_top">打开在线网站</a></div>'; return; }
    if (!session) { sessionBox.innerHTML = '<div class="rv-access"><p>正在确认批注权限…</p><button class="rv-button" data-rv="retry">重新连接</button></div>'; return; }
    if (!session.authenticated || !session.permissions?.read) {
      sessionBox.innerHTML = '<div class="rv-access"><span class="rv-access-icon">' + icon('lock') + '</span><h3>' + (state.accessInvalid ? '审阅链接已失效' : '通过审阅链接参与') + '</h3><p>' + (state.accessInvalid ? '请向管理员获取新的审阅链接。' : '请使用管理员提供的审阅链接。') + '</p></div>'; return;
    }
    const role = {admin:'管理员',reviewer:'审阅成员',viewer:'只读成员'}[session.role] || '成员';
    sessionBox.innerHTML = '<div class="rv-identity"><span class="rv-avatar">' + esc(Array.from(session.user?.name || '审')[0]) + '</span><div><strong>' + esc(session.user?.name || '审阅成员') + '</strong><span>' + role + '</span></div>' + (allowed('manage') ? '<button class="rv-icon-button" data-rv="links" aria-label="管理审阅链接" title="管理审阅链接" aria-pressed="' + state.managing + '">' + icon('users') + '</button>' : '') + '</div>';
  }
  function renderControls() {
    controls.hidden = !allowed('read');
    if (controls.hidden) return;
    const pending = state.comments.filter(comment => comment.status === 'pending').length, resolved = state.comments.length - pending;
    controls.innerHTML = '<div class="rv-tools" role="group" aria-label="批注工具"><button data-rv="browse" aria-pressed="' + (state.tool === 'browse') + '">' + icon('cursor') + '浏览</button><button data-rv="add" aria-pressed="' + (state.tool === 'add') + '"' + (!allowed('create') ? ' disabled' : '') + '>' + icon('comment') + '添加批注</button></div><div class="rv-filters" role="group" aria-label="批注状态">' + [['pending','待修改',pending],['resolved','已解决',resolved],['all','全部',state.comments.length]].map(([key,label,count]) => '<button data-rv="filter" data-filter="' + key + '" aria-pressed="' + (state.filter === key) + '">' + label + '<span>' + count + '</span></button>').join('') + '</div><div class="rv-scope"><label for="review-page-scope">显示范围</label><select id="review-page-scope"><option value="all"' + (state.scope === 'all' ? ' selected' : '') + '>全部页面</option><option value="current"' + (state.scope === 'current' ? ' selected' : '') + '>当前页面</option></select><button class="rv-icon-button" data-rv="refresh" aria-label="同步批注" title="同步批注">' + icon('refresh') + '</button></div>';
    doc.body.classList.toggle('review-placing',state.open && state.tool === 'add');
  }
  function filteredComments() { const context = currentContext(); return state.comments.filter(comment => (state.filter === 'all' || comment.status === state.filter) && (state.scope !== 'current' || (comment.context?.page === context.page && comment.context?.tab === context.tab))); }
  function renderList() {
    list.hidden = !allowed('read') || state.managing;
    if (list.hidden) return;
    const items = filteredComments();
    if (!items.length) { list.innerHTML = '<div class="rv-empty">' + icon(state.filter === 'resolved' ? 'check' : 'comment') + '<strong>' + (state.filter === 'resolved' ? '暂无已解决批注' : state.filter === 'all' ? '还没有批注' : '暂无待修改批注') + '</strong><p>' + (allowed('create') ? '选择「添加批注」，点击页面上的内容提出意见。' : '新的审阅意见会在这里同步显示。') + '</p></div>'; return; }
    const focused = doc.activeElement?.closest?.('[data-comment-id]'), focusId = focused?.dataset.commentId, focusAction = doc.activeElement?.dataset.rv;
    const html = items.map(comment => {
      const permission = comment.permissions || {}, active = state.selected === comment.id, statusLabel = comment.status === 'resolved' ? '已解决' : '待修改';
      return '<article class="rv-comment' + (active ? ' is-selected' : '') + '" data-comment-id="' + Number(comment.id) + '"><div class="rv-comment-head"><button class="rv-number" data-rv="locate" aria-label="定位批注 ' + Number(comment.number || comment.id) + '">' + Number(comment.number || comment.id) + '</button><div class="rv-author"><strong>' + esc(comment.authorName || '审阅成员') + '</strong><time datetime="' + esc(comment.createdAt) + '">' + esc(timeLabel(comment.createdAt)) + '</time></div><span class="rv-state ' + (comment.status === 'resolved' ? 'is-resolved' : '') + '">' + statusLabel + '</span></div><div class="rv-comment-context">' + esc(comment.pageLabel || contextLabel(comment.context || {})) + '</div><button class="rv-anchor" data-rv="locate" title="定位页面元素">' + icon('pin') + '<span>' + esc(comment.anchor?.label || '页面元素') + '</span></button><p class="rv-comment-text">' + esc(comment.text) + '</p><div class="rv-comment-actions"><button data-rv="locate">定位</button>' + (permission.edit ? '<button data-rv="edit">编辑</button>' : '') + (permission.resolve ? '<button data-rv="resolve">' + (comment.status === 'resolved' ? '重新打开' : '标记已解决') + '</button>' : '') + (permission.delete ? '<button class="rv-delete" data-rv="delete" aria-label="删除批注 ' + Number(comment.number || comment.id) + '">' + icon('trash') + '</button>' : '') + '</div></article>';
    }).join('');
    if (list.innerHTML !== html) { list.innerHTML = html; if (focusId && focusAction) list.querySelector('[data-comment-id="' + Number(focusId) + '"] [data-rv="' + cssEscape(focusAction) + '"]')?.focus({preventScroll:true}); }
  }
  function hasDraft() { return !!state.draft && !!state.draft.text.trim() && (state.draft.kind === 'new' || state.draft.text !== state.draft.original); }
  function confirmAction(title, description, label, action) {
    if (state.dialog) return;
    const box = doc.createElement('div'); box.className = 'rv-confirm-backdrop'; box.dataset.reviewUi = 'true'; box.innerHTML = '<section class="rv-confirm" role="alertdialog" aria-modal="true" aria-labelledby="review-confirm-title"><h3 id="review-confirm-title">' + esc(title) + '</h3><p>' + esc(description) + '</p><div><button class="rv-button" data-rv-confirm="cancel">取消</button><button class="rv-button is-primary" data-rv-confirm="accept">' + esc(label) + '</button></div></section>';
    const previous = doc.activeElement;
    state.dialog = {box,cancel:() => {box.remove(); state.dialog = null; previous?.focus?.({preventScroll:true});}};
    box.addEventListener('click', event => { const button = event.target.closest('[data-rv-confirm]'); if (!button) return; const accept = button.dataset.rvConfirm === 'accept'; state.dialog.cancel(); if (accept) action(); });
    root.append(box); box.querySelector('[data-rv-confirm="cancel"]').focus();
  }
  function afterDiscard(action) { if (hasDraft()) confirmAction('放弃未保存的批注？','当前文字尚未保存。放弃后将无法恢复。','放弃',() => {state.draft = null; renderComposer(); action();}); else {state.draft = null; renderComposer(); action();} }
  function renderComposer() {
    if (!state.draft) { composer.hidden = true; composer.replaceChildren(); return; }
    composer.hidden = false;
    const draft = state.draft;
    composer.innerHTML = '<form class="rv-composer-form"><div class="rv-composer-head"><strong>' + (draft.kind === 'edit' ? '编辑批注 #' + Number(draft.id) : '新批注') + '</strong><button class="rv-icon-button" type="button" data-rv="cancel-draft" aria-label="取消编辑">' + icon('close') + '</button></div><div class="rv-draft-anchor">' + icon('pin') + '<span>' + esc(draft.anchor?.label || '页面元素') + '</span></div><label class="rv-sr-only" for="review-comment-text">批注内容</label><textarea id="review-comment-text" maxlength="' + LIMIT + '" rows="4" placeholder="写下修改意见…" required>' + esc(draft.text) + '</textarea><div class="rv-conflict" hidden></div><div class="rv-composer-foot"><span class="rv-counter">' + draft.text.length + ' / ' + LIMIT + '</span><button class="rv-button is-primary" type="submit"' + (state.busy ? ' disabled' : '') + '>' + (state.busy ? '正在保存…' : draft.kind === 'edit' ? '保存修改' : '发布批注') + '</button></div></form>';
    composer.querySelector('form').addEventListener('submit', event => {event.preventDefault(); saveDraft();});
    const input = composer.querySelector('textarea');
    input.addEventListener('input',() => { if (state.draft === draft) {draft.text = input.value; composer.querySelector('.rv-counter').textContent = input.value.length + ' / ' + LIMIT;} });
    input.addEventListener('keydown',event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {event.preventDefault(); saveDraft();} });
  }
  function focusComposer() { composer.querySelector('textarea')?.focus({preventScroll:true}); composer.scrollIntoView({block:'nearest'}); }
  function setBusy(busy) {
    state.busy = busy; panel.setAttribute('aria-busy',String(busy));
    const save = composer.querySelector('[type="submit"]'); if (save) {save.disabled = busy; save.textContent = busy ? '正在保存…' : state.draft?.kind === 'edit' ? '保存修改' : '发布批注';}
    const input = composer.querySelector('textarea'); if (input) input.readOnly = busy;
    memberBody.querySelectorAll('input,select,button').forEach(element => {element.disabled = busy;});
  }
  function mutationContext() {return {epoch:state.epoch,userId:state.session?.user?.id};}
  function mutationIsCurrent(context) {return state.open && context.epoch === state.epoch && context.userId === state.session?.user?.id;}
  async function handleMutationError(error, context = mutationContext()) {
    if (!mutationIsCurrent(context)) return;
    if (error.status === 401 || error.status === 403) { forgetAccess(); state.session = {available:true,authenticated:false,permissions:{read:false,create:false,manage:false}}; renderSession(); renderControls(); renderList(); }
    setStatus(error.message,true);
  }
  async function saveDraft() {
    if (state.busy || !state.draft) return;
    const draft = state.draft, value = draft.text.trim(), context = mutationContext();
    if (!value) { setStatus('请填写批注内容。',true); focusComposer(); return; }
    if (value.length > LIMIT) {setStatus('批注最多 ' + LIMIT + ' 字。',true); return;}
    setBusy(true);
    try {
      const response = await api(draft.kind === 'edit' ? 'comments/' + draft.id : 'comments',{method:draft.kind === 'edit' ? 'PATCH' : 'POST',body:draft.kind === 'edit' ? {text:value,version:draft.version} : {clientId:draft.clientId,text:value,pageKey:draft.pageKey,pageLabel:draft.pageLabel,anchor:draft.anchor,context:draft.context}});
      if (!mutationIsCurrent(context)) return;
      if (!response.comment) throw new Error('保存响应异常，请重试。');
      state.comments = state.comments.filter(comment => comment.id !== response.comment.id).concat(response.comment).sort((a,b) => a.id - b.id);
      state.selected = response.comment.id; state.draft = null; state.tool = 'browse'; state.filter = response.comment.status; renderComposer(); renderControls(); renderList(); schedulePosition(); synchronized();
      list.querySelector('[data-comment-id="' + Number(response.comment.id) + '"]')?.scrollIntoView({block:'nearest'});
    } catch (error) {
      if (!mutationIsCurrent(context)) return;
      if (error.status === 409 && state.draft === draft) {
        const current = error.data?.comment;
        if (draft.kind === 'new' && current) {draft.kind = 'edit'; draft.id = current.id; draft.version = current.version; draft.original = current.text; renderComposer(); setBusy(true);}
        draft.conflict = current || null;
        const block = composer.querySelector('.rv-conflict');
        if (block) {block.hidden = false; block.innerHTML = '<strong>' + (current ? '这条批注已被更新' : '这条批注已被删除') + '</strong>' + (current ? '<p>最新内容：' + esc(current.text) + '</p><div><button type="button" data-rv="conflict-latest">使用最新内容</button><button type="button" data-rv="conflict-mine">保留当前文字</button></div>' : '<p>当前输入已保留，请复制后重新添加批注。</p>');}
        setStatus('保存发生冲突，请先核对最新内容。',true);
      } else if (error.status === 404 && draft.kind === 'edit') setStatus('这条批注已被删除。当前文字仍保留，请复制后重新添加。',true);
      else await handleMutationError(error,context);
    } finally {if(context.epoch === state.epoch)setBusy(false);}
  }
  async function changeComment(comment, method, body) {
    if (state.busy) return; const context = mutationContext(); setBusy(true);
    try {
      const value = await api('comments/' + comment.id,{method,body:{version:comment.version,...body}});
      if (!mutationIsCurrent(context)) return;
      if (method === 'DELETE') state.comments = state.comments.filter(item => item.id !== comment.id);
      else if (value.comment) state.comments = state.comments.map(item => item.id === comment.id ? value.comment : item);
      else throw new Error('更新响应异常，请重新同步。');
      synchronized(); renderControls(); renderList(); schedulePosition();
    } catch (error) {if (!mutationIsCurrent(context)) return; if (error.status === 409) {await refresh(); if(mutationIsCurrent(context))setStatus('批注已被其他成员更新，请核对后重试。',true);} else await handleMutationError(error,context);}
    finally {if(context.epoch === state.epoch)setBusy(false);}
  }
  function placeAt(element, x, y) {
    afterDiscard(() => {
      const context = currentContext(), anchor = buildAnchor(element,{x,y},doc);
      state.draft = {kind:'new',clientId:newClientId(),text:'',pageKey:context.page + ':' + (context.tab || ''),pageLabel:contextLabel(context),anchor,context};
      state.selected = null; state.managing = false; state.tool = 'browse'; renderControls(); renderLinks(); renderList(); renderComposer(); hideOutline(); focusComposer(); schedulePosition();
    });
  }
  async function locate(comment) {
    if (state.busy) return;
    const navigationContext = mutationContext();
    const execute = async () => {
      const p = P(), s = p?.state, context = cleanContext(comment.context);
      state.selected = comment.id; state.tool = 'browse'; state.managing = false; renderControls(); renderList(); renderLinks();
      if (!p || !s || !context.page) {setStatus('当前页面无法定位这条批注。',true); return;}
      if (s.busy) {setStatus('请等待当前操作完成后再定位。',true); return;}
      try {
        if (context.page === 'result') {
          if (context.benchmarkBrowseId) { if (!p.benchmark?.task?.(context.benchmarkBrowseId)) throw new Error('这条批注对应的业务页面已变化。'); s.benchmarkBrowseId = context.benchmarkBrowseId; }
          else if (context.resultScope) {
            if (context.resultScope === 'model') {
              const result = p.currentModelResult?.();
              if (!p.modelResultCurrent?.() || context.questionId && result?.question_id !== context.questionId || context.specHash && result?.spec_hash !== context.specHash) throw new Error('这条批注对应的模型结果当前未载入，请先打开对应结果。');
            }
            await p.activateResultScope(context.resultScope);
            if(!mutationIsCurrent(navigationContext))return;
            if (context.resultId && (s.result?.id || s.result?.run_id || '') !== context.resultId) throw new Error('这条批注对应的运行数据已变化。');
            if (context.scenario && s.result?.scenarios?.some(item => item.id === context.scenario)) p.selectResultScenario(context.scenario);
            if (Number.isInteger(context.period)) p.selectResultPeriod(context.period);
            const defaults = {chartGen:'total',mapState:'after',selection:null,generatorPage:0,matrixPage:0,resultLinePage:0,resultBusPage:0,resultLineQuery:'',resultBusQuery:''};
            for (const [key,value] of Object.entries(defaults)) s[key] = Object.hasOwn(context,key) ? context[key] : value;
          }
        } else if (['request','model','math','check','solve'].includes(context.page)) {
          if (context.specHash && s.compiled?.spec_hash !== context.specHash || context.questionId && p.benchmark?.forSpec?.(s.draft)?.id !== context.questionId) throw new Error('这条批注对应的模型当前未载入，请先打开对应模型。');
          if (context.page === 'request' && p.dispatch?.state) Object.assign(p.dispatch.state,requestViewState(context));
          if (context.page === 'model' && p.dispatch?.state) Object.assign(p.dispatch.state,modelViewState(context));
        } else if (context.page === 'data') {
          for (const [key,value] of Object.entries({tableKind:'buses',tablePage:0,tableQuery:''})) s[key] = Object.hasOwn(context,key) ? context[key] : value;
        }
        p.go(context.page,context.tab || undefined);
        // Navigation only restores view state; it never compiles or submits work.
        const target = resolveAnchor(comment.anchor,doc,context,currentContext());
        if (!target) {setStatus('页面内容已变化，未找到原批注位置。',true); schedulePosition(); return;}
        for (let node = target.parentElement; node; node = node.parentElement) if (node.tagName === 'DETAILS') node.open = true;
        const bottomPanel = panel.getBoundingClientRect().width >= g.innerWidth - 2;
        target.scrollIntoView({block:bottomPanel ? 'start' : 'center',inline:'nearest',behavior:'instant'});
        if(bottomPanel)g.scrollBy({top:-85,behavior:'instant'});
        showOutline(target,true); setStatus('已定位批注 #' + (comment.number || comment.id)); renderList(); schedulePosition();
      } catch (error) {setStatus(error.message || '暂时无法定位这条批注。',true);}
    };
    afterDiscard(() => {execute().catch(error => setStatus(error.message,true));});
  }
  function visiblePoint(element, anchor) {
    const box = element.getBoundingClientRect();
    if (!box.width || !box.height || getComputedStyle(element).visibility === 'hidden') return null;
    const point = {x:box.left + box.width * clamp(anchor.x),y:box.top + box.height * clamp(anchor.y)};
    let top = 0, bottom = g.innerHeight, left = 0, right = g.innerWidth;
    for (let node = element.parentElement; node && node !== doc.body; node = node.parentElement) {
      const style = getComputedStyle(node), rect = node.getBoundingClientRect();
      if (/auto|scroll|hidden|clip/.test(style.overflowY)) {top = Math.max(top,rect.top); bottom = Math.min(bottom,rect.bottom);}
      if (/auto|scroll|hidden|clip/.test(style.overflowX)) {left = Math.max(left,rect.left); right = Math.min(right,rect.right);}
    }
    if (point.x < left || point.x > right || point.y < top || point.y > bottom) return null;
    const panelBox = panel.getBoundingClientRect();
    if (!panel.hidden && point.x >= panelBox.left && point.y >= panelBox.top && point.y <= panelBox.bottom) return null;
    return point;
  }
  function positionPins() {
    state.positionFrame = 0; pinLayer.replaceChildren();
    if (!state.open || !allowed('read')) {hideOutline(); return;}
    const context = currentContext();
    for (const comment of filteredComments()) {
      if (!sameContext(comment.context,context)) continue;
      const element = resolveAnchor(comment.anchor,doc,comment.context,context), point = element && visiblePoint(element,comment.anchor);
      if (!point) continue;
      const button = doc.createElement('button'); button.type = 'button'; button.className = 'rv-pin' + (comment.status === 'resolved' ? ' is-resolved' : '') + (state.selected === comment.id ? ' is-selected' : ''); button.textContent = String(comment.number || comment.id); button.setAttribute('aria-label','查看批注 ' + (comment.number || comment.id)); button.title = text(comment.text,160); button.style.left = point.x + 'px'; button.style.top = point.y + 'px'; button.dataset.reviewUi = 'true';
      button.addEventListener('click',() => {state.selected = comment.id; state.managing = false; renderLinks(); renderList(); list.querySelector('[data-comment-id="' + Number(comment.id) + '"]')?.scrollIntoView({block:'nearest'}); schedulePosition();});
      pinLayer.append(button);
    }
    if (state.draft?.kind === 'new' && sameContext(state.draft.context,context)) {
      const element = resolveAnchor(state.draft.anchor,doc,state.draft.context,context), point = element && visiblePoint(element,state.draft.anchor);
      if (point) {const pin = doc.createElement('span'); pin.className = 'rv-pin is-draft'; pin.textContent = '+'; pin.style.left = point.x + 'px'; pin.style.top = point.y + 'px'; pin.setAttribute('aria-hidden','true'); pinLayer.append(pin);}
    }
    if (state.highlight?.isConnected) showOutline(state.highlight,targetOutline.classList.contains('is-located')); else hideOutline();
  }
  function schedulePosition() { if (!state.positionFrame) state.positionFrame = requestAnimationFrame(positionPins); }
  function showOutline(element, located = false) {
    if (!element || !state.open) return;
    state.highlight = element; const box = element.getBoundingClientRect();
    targetOutline.hidden = false; targetOutline.classList.toggle('is-located',located);
    Object.assign(targetOutline.style,{left:box.left + 'px',top:box.top + 'px',width:box.width + 'px',height:box.height + 'px'});
  }
  function hideOutline() {state.highlight = null; targetOutline.hidden = true;}
  function targetFor(event) {
    let target = event.target instanceof Element ? event.target : event.target?.parentElement;
    if (!target || isReviewNode(target) || target.closest('dialog[open]') || ['HTML','BODY','SCRIPT','STYLE','META','LINK'].includes(target.tagName)) return null;
    if (target.namespaceURI === 'http://www.w3.org/2000/svg') target = target.closest('svg') || target;
    return target;
  }
  async function loadLinks() {
    if (!allowed('manage')) return;
    const context = mutationContext();
    try {const response = await api('links'); if (!mutationIsCurrent(context) || !allowed('manage')) return; state.members = response.links || []; renderLinks();}
    catch (error) {await handleMutationError(error,context);}
  }
  function revealLink(response) {
    if(!allowed('manage') || !response.link || !validAccessToken(response.accessToken))throw new Error('审阅链接未完整生成，请重试。');
    const url = new URL('/',g.location.href);
    if(!/^https?:$/.test(url.protocol))throw new Error('请在在线网站生成审阅链接。');
    url.hash = 'review-access=' + response.accessToken;
    state.revealedLink = {id:response.link.id,name:response.link.name,url:url.href};
  }
  function renderLinks() {
    memberBody.hidden = !state.managing || !allowed('manage');
    if (memberBody.hidden) return;
    const fresh = state.revealedLink;
    const share = fresh ? '<section class="rv-share"><strong>审阅链接已生成</strong><p>请复制并保存链接，再分享给老师。</p><label class="rv-sr-only" for="review-share-url">' + esc(fresh.name) + '的审阅链接</label><textarea id="review-share-url" rows="3" readonly spellcheck="false">' + esc(fresh.url) + '</textarea><button class="rv-button is-primary" data-rv="copy-link">复制审阅链接</button></section>' : '';
    memberBody.innerHTML = '<div class="rv-members-heading"><h3>审阅链接</h3><button class="rv-link" data-rv="back-comments">返回批注</button></div><p class="rv-members-help">为老师生成专属链接，打开后即可审阅。</p>' + share + '<form id="review-link-form"><label for="review-link-name">称呼<span class="rv-optional">选填</span></label><input id="review-link-name" type="text" autocomplete="off" placeholder="例如：指导老师" maxlength="80"><div class="rv-member-invite"><label class="rv-sr-only" for="review-link-role">审阅权限</label><select id="review-link-role"><option value="reviewer">可批注</option><option value="viewer">仅查看</option></select><button class="rv-button is-primary" type="submit">生成链接</button></div></form><div class="rv-members-list">' + state.members.map(link => {
      const editing = state.editingLink === link.id;
      return '<article class="rv-access-link" data-link-id="' + Number(link.id) + '"><div class="rv-access-link-head"><strong>' + esc(link.name || '审阅成员') + '</strong><span>' + (link.role === 'viewer' ? '仅查看' : '可批注') + '</span></div>' + (editing ? '<div class="rv-link-rename"><label class="rv-sr-only" for="review-rename-' + Number(link.id) + '">新的称呼</label><input id="review-rename-' + Number(link.id) + '" maxlength="80" value="' + esc(link.name) + '"><button class="rv-link" data-rv="save-link-name">保存</button><button class="rv-link" data-rv="cancel-link-name">取消</button></div>' : '') + '<div class="rv-access-link-actions"><label class="rv-sr-only" for="review-role-' + Number(link.id) + '">' + esc(link.name) + '的权限</label><select id="review-role-' + Number(link.id) + '" data-link-role><option value="reviewer"' + (link.role === 'reviewer' ? ' selected' : '') + '>可批注</option><option value="viewer"' + (link.role === 'viewer' ? ' selected' : '') + '>仅查看</option></select><button data-rv="rename-link">改称呼</button><button data-rv="rotate-link">重新生成</button><button class="rv-delete" data-rv="revoke-link">停用</button></div></article>';
    }).join('') + (!state.members.length ? '<p class="rv-no-links">还没有审阅链接。</p>' : '') + '</div>';
    memberBody.querySelector('form').addEventListener('submit',async event => {
      event.preventDefault(); if(state.busy)return;
      const name = memberBody.querySelector('#review-link-name').value.trim(), role = memberBody.querySelector('#review-link-role').value, context = mutationContext();
      setBusy(true);
      try {const response = await api('links',{method:'POST',body:{name:name || '审阅成员',role}});if(!mutationIsCurrent(context))return;revealLink(response);await loadLinks();if(mutationIsCurrent(context))setStatus('审阅链接已生成。');}
      catch(error){await handleMutationError(error,context);}
      finally {if(context.epoch === state.epoch)setBusy(false);}
    });
  }
  async function changeLink(link, method, fields = {}, rotate = false) {
    if (!link || state.busy) return;const context = mutationContext();setBusy(true);
    try {
      const response = await api('links/' + link.id + (rotate ? '/rotate' : ''),{method,body:{version:link.version,...fields}});
      if(!mutationIsCurrent(context))return;
      if(rotate)revealLink(response);
      if(method === 'DELETE' && state.revealedLink?.id === link.id)state.revealedLink = null;
      state.editingLink = null;
      await loadLinks();
      if(mutationIsCurrent(context))setStatus(rotate ? '新审阅链接已生成，旧链接已失效。' : method === 'DELETE' ? '审阅链接已停用。' : '审阅链接已更新。');
    }
    catch(error){if(!mutationIsCurrent(context))return;if(error.status === 409){await loadLinks();if(mutationIsCurrent(context))setStatus('审阅链接已发生变化，请核对后重试。',true);}else await handleMutationError(error,context);}
    finally{if(context.epoch === state.epoch)setBusy(false);}
  }
  async function copyReviewLink() {
    if(!allowed('manage') || !state.revealedLink)return;
    const context = mutationContext(), value = state.revealedLink.url;
    try {
      if(!g.navigator?.clipboard?.writeText)throw new Error('clipboard unavailable');
      await g.navigator.clipboard.writeText(value);
      if(mutationIsCurrent(context))setStatus('审阅链接已复制。');
    } catch {
      if(!mutationIsCurrent(context))return;
      const input = memberBody.querySelector('#review-share-url');input?.focus();input?.select();
      setStatus('请复制已选中的审阅链接。');
    }
  }
  function setTool(tool) {state.tool = tool;hideOutline();renderControls();setStatus(tool === 'add' ? '点击页面内容添加批注 · Esc 退出' : state.syncedAt ? '已同步 · 可正常浏览页面' : '可正常浏览页面');}
  function close() {
    if (state.busy) {setStatus('正在保存，请稍候。');return;}
    afterDiscard(() => {
      state.open = false; state.epoch++; clearInterval(poll); state.requests.forEach(controller => controller.abort()); state.requests.clear(); state.dialog?.cancel();
      doc.body.classList.remove('review-open','review-placing'); panel.hidden = true; root.hidden = true; toggle.setAttribute('aria-checked','false'); toggle.classList.remove('is-active'); pinLayer.replaceChildren(); hideOutline();
      clearProtectedContent(); state.session = null; state.syncedAt = null;
      state.returnFocus?.isConnected ? state.returnFocus.focus({preventScroll:true}) : toggle.focus({preventScroll:true});
    });
  }
  async function open() {
    if(state.open)return;
    state.open = true;state.epoch++;const epoch = state.epoch;clearProtectedContent();state.session = null;state.syncedAt = null;state.returnFocus = doc.activeElement;state.tool = 'browse';root.hidden = false;panel.hidden = false;toggle.setAttribute('aria-checked','true');toggle.classList.add('is-active');doc.body.classList.add('review-open');
    renderSession();renderControls();renderList();setStatus(location.protocol === 'file:' ? '' : '正在连接批注服务…');panel.querySelector('[data-rv="close"]').focus({preventScroll:true});
    await refresh();
    if (!state.open || epoch !== state.epoch) return;
    if (allowed('create')) setTool('add');
    poll = setInterval(() => {if (!doc.hidden && !state.busy) refresh();},10000);schedulePosition();
  }
  function onAction(event) {
    const target = event.target.closest('[data-rv]'); if (!target || target.disabled) return;
    if(state.busy){setStatus('正在保存，请稍候。');return;}
    const action = target.dataset.rv, comment = state.comments.find(item => item.id === Number(target.closest('[data-comment-id]')?.dataset.commentId));
    if (action === 'close') close();
    else if (action === 'browse') setTool('browse');
    else if (action === 'add' && allowed('create')) setTool('add');
    else if (action === 'retry' || action === 'refresh') refresh({manual:true});
    else if (action === 'filter') {state.filter = target.dataset.filter;renderControls();renderList();schedulePosition();}
    else if (action === 'locate' && comment) locate(comment);
    else if (action === 'edit' && comment?.permissions?.edit) afterDiscard(() => {state.draft = {kind:'edit',id:comment.id,version:comment.version,text:comment.text,original:comment.text,anchor:comment.anchor,context:comment.context};state.selected = comment.id;state.tool = 'browse';renderControls();renderComposer();renderList();focusComposer();schedulePosition();});
    else if (action === 'cancel-draft') afterDiscard(() => {schedulePosition();});
    else if (action === 'resolve' && comment?.permissions?.resolve) changeComment(comment,'PATCH',{status:comment.status === 'resolved' ? 'pending' : 'resolved'});
    else if (action === 'delete' && comment?.permissions?.delete) confirmAction('删除批注 #' + (comment.number || comment.id) + '？','这条批注将从所有成员的视图中删除。','删除批注',() => changeComment(comment,'DELETE'));
    else if (action === 'conflict-latest' && state.draft?.conflict) {const latest = state.draft.conflict;state.draft.text = latest.text;state.draft.original = latest.text;state.draft.version = latest.version;delete state.draft.conflict;renderComposer();focusComposer();setStatus('已载入最新内容。');}
    else if (action === 'conflict-mine' && state.draft?.conflict) {state.draft.version = state.draft.conflict.version;delete state.draft.conflict;renderComposer();focusComposer();setStatus('已保留当前文字，核对后再次保存。');}
    else if (action === 'links' && allowed('manage')) afterDiscard(() => {state.managing = !state.managing;state.tool = 'browse';renderSession();renderControls();renderLinks();renderList();if(state.managing)loadLinks();});
    else if (action === 'back-comments') {state.managing = false;renderLinks();renderList();renderSession();}
    else if (action === 'copy-link') copyReviewLink();
    else if (['revoke-link','rotate-link','rename-link','save-link-name','cancel-link-name'].includes(action) && allowed('manage')) {
      const link = state.members.find(item => item.id === Number(target.closest('[data-link-id]')?.dataset.linkId));
      if(!link)return;
      if(action === 'revoke-link')confirmAction('停用审阅链接？',link.name + '的链接将无法继续查看或修改批注。','停用链接',() => changeLink(link,'DELETE'));
      else if(action === 'rotate-link')confirmAction('重新生成审阅链接？','旧链接将立即失效，请将新链接分享给审阅者。','重新生成',() => changeLink(link,'POST',{},true));
      else if(action === 'rename-link'){state.editingLink = link.id;renderLinks();memberBody.querySelector('#review-rename-' + link.id)?.focus();}
      else if(action === 'cancel-link-name'){state.editingLink = null;renderLinks();}
      else {const name = memberBody.querySelector('#review-rename-' + link.id)?.value.trim();if(name)changeLink(link,'PATCH',{name});else setStatus('请填写称呼。',true);}
    }
  }
  function readAccessFragment() {
    const url = new URL(g.location.href);
    const match = url.hash.match(/^#review-access=(.*)$/);
    if(!match)return false;
    url.hash = '';
    // The secret stays in the fragment only until this first synchronous read.
    // It never becomes a query parameter, navigation request, or referrer.
    g.history.replaceState(g.history.state,'',url.pathname + url.search);
    if(validAccessToken(match[1])) {
      state.accessToken = match[1];state.accessInvalid = false;
      try {g.sessionStorage?.setItem(ACCESS_KEY,state.accessToken);} catch { /* The current tab can still use the in-memory credential. */ }
    } else forgetAccess();
    return true;
  }
  function replaceAccessFromFragment() {
    if(!g.location.hash.startsWith('#review-access='))return;
    state.epoch++;state.open = false;state.busy = false;
    clearInterval(poll);state.requests.forEach(controller => controller.abort());state.requests.clear();state.dialog?.cancel();clearProtectedContent();state.session = null;
    doc.body.classList.remove('review-open','review-placing');root.hidden = true;panel.hidden = true;toggle.setAttribute('aria-checked','false');toggle.classList.remove('is-active');
    try {readAccessFragment();open();} catch {forgetAccess();open();}
  }
  function boot() {
    if(!doc.querySelector || !doc.createElement || !doc.body?.append)return;
    if (doc.getElementById('review-mode-toggle')) return;
    const toolbar = doc.querySelector('.topbar-right'); if (!toolbar) return;
    toggle = doc.createElement('button'); toggle.type = 'button';toggle.id = 'review-mode-toggle';toggle.className = 'rv-toggle';toggle.setAttribute('role','switch');toggle.setAttribute('aria-checked','false');toggle.setAttribute('aria-controls','review-panel');toggle.innerHTML = icon('comment') + '<span>批注模式</span><i class="rv-toggle-track" aria-hidden="true"></i>';toolbar.prepend(toggle);
    root = doc.createElement('div');root.id = 'review-root';root.dataset.reviewUi = 'true';root.hidden = true;
    root.innerHTML = '<div id="review-pins" data-review-ui="true"></div><div id="review-target-outline" hidden></div><aside id="review-panel" class="rv-panel" aria-labelledby="review-heading" hidden><header class="rv-panel-head"><div>' + icon('comment') + '<h2 id="review-heading">页面批注</h2></div><button class="rv-icon-button" data-rv="close" aria-label="关闭批注模式">' + icon('close') + '</button></header><div class="rv-session"></div><div class="rv-controls"></div><div class="rv-sync" role="status" aria-live="polite"></div><div class="rv-members" hidden></div><div class="rv-list" aria-label="批注列表"></div><div class="rv-composer" hidden></div></aside>';
    doc.body.append(root);panel = root.querySelector('#review-panel');list = root.querySelector('.rv-list');status = root.querySelector('.rv-sync');composer = root.querySelector('.rv-composer');memberBody = root.querySelector('.rv-members');pinLayer = root.querySelector('#review-pins');targetOutline = root.querySelector('#review-target-outline');sessionBox = root.querySelector('.rv-session');controls = root.querySelector('.rv-controls');
    toggle.addEventListener('click',() => state.open ? close() : open());root.addEventListener('click',onAction);
    root.addEventListener('change',event => {if(event.target.id === 'review-page-scope'){state.scope = event.target.value;renderList();schedulePosition();}else if(event.target.matches('[data-link-role]')){const link = state.members.find(item => item.id === Number(event.target.closest('[data-link-id]')?.dataset.linkId));changeLink(link,'PATCH',{role:event.target.value});}});
    doc.addEventListener('pointerdown',event => {if(state.open && state.tool === 'add' && allowed('create') && !state.busy && targetFor(event)) {event.preventDefault();event.stopImmediatePropagation();}},true);
    doc.addEventListener('click',event => {if(!state.open || state.tool !== 'add' || !allowed('create') || state.busy)return;const element = targetFor(event);if(!element)return;event.preventDefault();event.stopImmediatePropagation();const box = element.getBoundingClientRect();placeAt(element,event.detail ? event.clientX : box.left + box.width / 2,event.detail ? event.clientY : box.top + box.height / 2);},true);
    doc.addEventListener('pointermove',event => {if(!state.open || state.tool !== 'add')return;const target = targetFor(event);target ? showOutline(target) : hideOutline();},{passive:true});
    doc.addEventListener('keydown',event => {
      if (!state.open) return;
      if (state.dialog && event.key === 'Tab') {const buttons = state.dialog.box.querySelectorAll('button'), first = buttons[0],last = buttons[buttons.length-1];if(event.shiftKey && doc.activeElement === first){event.preventDefault();last.focus();}else if(!event.shiftKey && doc.activeElement === last){event.preventDefault();first.focus();}}
      if (event.key === 'Escape') {event.preventDefault();event.stopImmediatePropagation();state.dialog ? state.dialog.cancel() : close();}
    },true);
    g.addEventListener('beforeunload',event => {if(hasDraft()){event.preventDefault();event.returnValue = '';}});
    g.addEventListener('resize',schedulePosition,{passive:true});doc.addEventListener('scroll',schedulePosition,{capture:true,passive:true});
    g.addEventListener('focus',() => {if(state.open && !state.busy)refresh();});doc.addEventListener('visibilitychange',() => {if(!doc.hidden && state.open && !state.busy)refresh();});
    g.addEventListener('hashchange',replaceAccessFromFragment);
    state.observer = new MutationObserver(() => {if(state.open){schedulePosition();if(state.scope === 'current')renderList();}});
    const shell = doc.querySelector('.app-shell');if(shell)state.observer.observe(shell,{childList:true,subtree:true});
    // Only the access credential uses tab-scoped storage. Records and permissions
    // are always read from the server; ordinary visits perform no review request.
    g.DaliReview = Object.freeze({open,close,refresh});
    try {
      const fromLink = readAccessFragment();
      if(!fromLink) {const saved = g.sessionStorage?.getItem(ACCESS_KEY);if(validAccessToken(saved))state.accessToken = saved;else if(saved)g.sessionStorage?.removeItem(ACCESS_KEY);}
      const url = new URL(g.location.href);
      const requested = url.searchParams.get('review') === '1';
      if(requested) {
        url.searchParams.delete('review');
        if(g.history?.replaceState)g.history.replaceState(g.history.state,'',url.pathname + url.search + url.hash);
      }
      if(fromLink || state.accessToken || requested)open();
    } catch { /* Minimal document harnesses and file previews need no routing. */ }
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded',boot,{once:true}); else boot();
})(typeof window !== 'undefined' ? window : globalThis);
