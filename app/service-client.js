/* Shared service failures and manual retry protection. Never retries a request automatically. */
(function (P) {
  'use strict';
  let last = null, timer = null, token = null;
  const listeners = new Set();
  const fallbackSeconds = 30;
  class ServiceError extends Error {
    constructor(message, kind, status = 0, retryAt = 0, retrySource = '') {
      super(message); this.name = 'ServiceError'; this.kind = kind; this.status = status;
      this.retryAt = retryAt; this.retryAfterSeconds = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
      this.retrySource = retrySource;
    }
  }
  // Only spelling variants of the two current types are compatible. Legacy
  // numeric levels can also carry different horizon/model semantics and must
  // never be guessed into a successful specification.
  function modelLevel(value) {
    if (typeof value !== 'string') throw new ServiceError('模型规格缺少建模类型，请重新生成。', 'contract');
    const key=value.normalize('NFKC').trim().replace(/[\u2010-\u2015\u2212]/g,'-').toLowerCase();
    const levels={'l-bas':'L-Bas','l-base':'L-Bas','l-pro':'L-Pro'};
    if (!Object.hasOwn(levels,key)) throw new ServiceError('建模服务返回的类型与当前版本不兼容。当前仅支持 L-Bas / L-Pro，请更新建模服务后重新生成。', 'contract');
    return levels[key];
  }
  function modelDraft(response) {
    const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
    if (!record(response)) throw new ServiceError('模型返回的规格结构不完整，请重新生成。', 'contract');
    // Both documented service shapes are accepted; no search through arbitrary
    // nested data or fallback to an unrelated record is performed.
    const source=Object.hasOwn(response,'spec')?response.spec:response;
    if (!record(source)) throw new ServiceError('模型返回的规格结构不完整，请重新生成。', 'contract');
    const level=modelLevel(source.level);
    return {...JSON.parse(JSON.stringify(source)),level};
  }
  P.modelContract={level:modelLevel,draft:modelDraft};
  function retryTime(value, now = Date.now()) {
    if (typeof value !== 'string') return null;
    const text = value.trim();
    if (/^\d{1,9}$/.test(text)) return now + Number(text) * 1000;
    if (!/^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(text)) return null;
    const date = Date.parse(text);
    return Number.isFinite(date) && new Date(date).toUTCString() === text ? Math.max(now, date) : null;
  }
  function snapshot() {
    return last ? {kind: last.kind, status: last.status, message: last.message, retryAt: last.retryAt,
      retrySource: last.retrySource, remainingSeconds: Math.max(0, Math.ceil((last.retryAt - Date.now()) / 1000))}
      : {kind: '', status: 0, message: '', retryAt: 0, retrySource: '', remainingSeconds: 0};
  }
  function notify() {
    const value = snapshot();
    for (const listener of listeners) { try { listener(value); } catch { /* A view must not break request handling. */ } }
  }
  function schedule() {
    if (timer != null) clearTimeout(timer);
    timer = null;
    if (!listeners.size || !snapshot().remainingSeconds) return;
    timer = setTimeout(() => { timer = null; notify(); schedule(); }, Math.min(1000, Math.max(1, last.retryAt - Date.now())));
  }
  function remember(error) {
    if (error.kind === 'rate-limit' || error.retryAt > 0) {
      if (last && last.retryAt > error.retryAt) { error.retryAt = last.retryAt; error.retrySource = last.retrySource; }
      error.retryAfterSeconds = Math.max(0, Math.ceil((error.retryAt - Date.now()) / 1000));
      last = error; notify(); schedule();
    }
    return error;
  }
  function assertAvailable() {
    if (snapshot().remainingSeconds) throw new ServiceError(last.message, last.kind, last.status, last.retryAt, last.retrySource);
  }
  function safeMessage(value) {
    if (typeof value !== 'string') return '';
    const text = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
    if (/\b(?:authorization|credentials?|api[-_ ]?key|password|secret|bearer)\b|\bsk[-_][A-Za-z0-9_-]{8,}/i.test(text)) return '';
    // Older services may still reject today's two-type schema. Report that
    // incompatibility without asking users to choose a retired model type.
    // A branch ID such as L1 or L4 on its own must remain unchanged.
    const retiredTypes = text.match(/\bL[1-4]\b/g) || [];
    const modelTypeContext = /(?:建模|模型)\s*(?:层级|级别|等级|类型)|\bmodel(?:ing)?[ _-]+(?:levels?|types?)\b/i.test(text);
    const levelListContext = new Set(retiredTypes).size > 1 && /层级|级别|等级|\blevels?\b/i.test(text);
    if (retiredTypes.length && (modelTypeContext || levelListContext)) {
      return '建模服务的类型设置与当前版本不兼容。当前仅支持 L-Bas / L-Pro，请更新服务后重新生成。';
    }
    return Array.from(text).slice(0, 300).join('');
  }
  async function errorFromResponse(response) {
    let body = null;
    const status = response.status || 0;
    const headerRetry = response.headers?.get('Retry-After');
    const parsedRetry = retryTime(headerRetry);
    let limited = null;
    if (status === 429) {
      limited = remember(new ServiceError('建模服务请求受限，需求已保留。请等待后手动重试，或导出需求到本地版继续。',
        'rate-limit', status, parsedRetry == null ? Date.now() + fallbackSeconds * 1000 : parsedRetry, parsedRetry == null ? 'client' : 'upstream'));
    } else if (parsedRetry != null && (status === 502 || status === 503 || status === 504 || status === 408)) {
      limited = remember(new ServiceError('建模服务暂时不可用，请按提示等待后手动重试。',
        status === 504 || status === 408 ? 'timeout' : 'unavailable', status, parsedRetry, 'upstream'));
    }
    const type = response.headers?.get('Content-Type') || '';
    if (!type || /application\/json/i.test(type)) {
      try { body = await response.json(); } catch (error) { if (error.name === 'AbortError') throw error; }
    }
    if (status === 429) {
      if (parsedRetry != null && limited.retryAt === parsedRetry && ['upstream', 'gateway', 'client'].includes(body?.service_error?.retry_source)) limited.retrySource = body.service_error.retry_source;
      limited.retryAfterSeconds = Math.max(0, Math.ceil((limited.retryAt - Date.now()) / 1000));
      notify(); schedule();
      return limited;
    }
    const kind = status === 504 || status === 408 ? 'timeout' : status === 502 || status === 503 ? 'unavailable' : 'http';
    const fallback = kind === 'timeout' ? '建模服务响应超时，需求已保留，请稍后手动重试。'
      : kind === 'unavailable' ? '建模服务暂时不可用，需求已保留。可稍后重试或导出到本地版继续。'
      : '服务请求未完成（HTTP ' + status + '）。';
    if (limited) { limited.message = safeMessage(body?.error) || fallback; notify(); return limited; }
    return new ServiceError(safeMessage(body?.error) || fallback, kind, status);
  }
  function networkError(error) {
    if (error?.name === 'AbortError' || error instanceof ServiceError) return error;
    return new ServiceError('无法连接建模服务，请检查网络后手动重试。需求已保留。', 'network');
  }
  P.service = {
    assertAvailable, errorFromResponse, networkError, snapshot, safeMessage,
    subscribe(listener) {
      if (typeof listener !== 'function') return () => {};
      listeners.add(listener); schedule();
      return () => { listeners.delete(listener); schedule(); };
    }
  };
  P.api = async (path, body, timeout = 180000, requestOptions = {}) => {
    if (body !== undefined || path === '/api/session') assertAvailable();
    const controller = new AbortController();
    const requestSignal=requestOptions?.signal;
    const cancel=()=>controller.abort('cancelled');
    if(requestSignal?.aborted)cancel();else requestSignal?.addEventListener?.('abort',cancel,{once:true});
    let timedOut=false;
    const timeoutId = setTimeout(() => {timedOut=true;controller.abort('timeout');}, timeout);
    const assertActive=()=>{if(controller.signal.aborted)throw new DOMException('请求已取消','AbortError');};
    try {
      assertActive();
      if (body !== undefined && !token) {
        const session = await fetch('/api/session', {credentials: 'same-origin', signal: controller.signal});
        assertActive();
        if (!session.ok) throw await errorFromResponse(session);
        const info = await session.json();
        assertActive();
        if (typeof info?.token !== 'string' || !info.token || info.token.length > 1024 || /[\r\n]/.test(info.token)) {
          throw new ServiceError('未取得有效的平台会话，请刷新页面后重试。', 'http', 503);
        }
        token = info.token;
      }
      const response = await fetch(path, {method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', signal: controller.signal,
        headers: body === undefined ? {} : {'Content-Type': 'application/json', 'X-Platform-Token': token},
        body: body === undefined ? undefined : JSON.stringify(body)});
      assertActive();
      if (response.status === 403) token = null;
      if (!response.ok) throw await errorFromResponse(response);
      let value;
      try { value = await response.json(); } catch (error) {
        if (error.name === 'AbortError') throw error;
        throw new ServiceError('服务未返回有效的 JSON，请检查服务状态。', 'http', response.status);
      }
      assertActive();
      if (value?.error) throw new ServiceError(safeMessage(value.error) || '服务返回错误，请检查输入与服务状态。', 'http', response.status);
      return path === '/api/analyze' ? modelDraft(value) : value;
    } catch (error) {
      if (timedOut) throw new ServiceError('请求超时，请检查服务后手动重试。', 'timeout', 504);
      if (controller.signal.aborted) throw new DOMException('请求已取消','AbortError');
      if (error instanceof ServiceError || error?.name === 'AbortError') throw error;
      throw networkError(error);
    } finally { clearTimeout(timeoutId);requestSignal?.removeEventListener?.('abort',cancel); }
  };
})(window.PA);
