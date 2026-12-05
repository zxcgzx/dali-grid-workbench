/** V1.0 same-origin gateway. The existing Python engine remains authoritative. */
import {handleReviewRequest} from './review-api.js';
import {handleReleaseRequest} from './release-download.js';
import {createModelEngine} from './model-engine.js';
const UPSTREAM_ORIGIN = 'https://dali-grid-platform.onrender.com';
const BUNDLED_ASSETS = /*__AD_ASSETS__*/ {};
const BUNDLED_BINARY_PARTS = /*__AD_BINARY_PARTS__*/ {};
const GET_ROUTES = new Set(['/api/session', '/api/case', '/api/scenarios', '/api/archive', '/api/archive/ACOTS', '/api/schema', '/api/features']);
const POST_ROUTES = new Set(['/api/analyze', '/api/compile', '/api/model/stream', '/api/model/package', '/api/validate', '/api/build', '/api/solve', '/api/evaluate', '/api/results/import', '/api/code/check', '/api/coordinates', '/api/proxy']);
const LOCAL_API_ASSETS = {
  '/api/case': '/data/case905.json',
  '/api/scenarios': '/data/scenarios.json',
  '/api/archive': '/data/catalog.json',
  '/api/archive/ACOTS': '/data/reference_result.json',
  '/api/schema': '/data/model-spec.schema.json',
  '/api/features': '/data/features.json',
};
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'";

class GatewayError extends Error {
  constructor(message, status = 502, serviceError = null, retryAfter = null) {
    super(message); this.status = status; this.serviceError = serviceError; this.retryAfter = retryAfter;
  }
}

function safeDiagnosticText(value, limit = 200) {
  if (typeof value !== 'string') return null;
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  // Omit potentially credential-bearing messages in full instead of guessing secret boundaries.
  if (/\b(?:token|credentials?|authorization|api[-_ ]?key|password|secret|bearer)\b|\bsk[-_][A-Za-z0-9_-]{8,}|\b[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/i.test(clean)) return '[sensitive diagnostic text omitted]';
  return Array.from(clean).slice(0, limit).join('');
}

function validRetryAfter(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (/^\d{1,9}$/.test(text)) return text;
  if (!/^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(text)) return null;
  const time = Date.parse(text);
  return Number.isFinite(time) && new Date(time).toUTCString() === text ? text : null;
}

async function serviceFailureDetails(response, stage, signal) {
  const retryAfter = validRetryAfter(response.headers.get('Retry-After'));
  const details = {
    stage, upstream_status: response.status,
    content_type: safeDiagnosticText(response.headers.get('Content-Type'), 160),
    server: safeDiagnosticText(response.headers.get('Server'), 80),
    retry_after: retryAfter,
  };
  const reader = response.body?.getReader();
  if (!reader) return {details, retryAfter};
  const chunks = []; let size = 0;
  const onAbort = () => reader.cancel(signal.reason).catch(() => {});
  signal.addEventListener('abort', onAbort, {once: true});
  try {
    while (size < 4096) {
      if (signal.aborted) throw signal.reason;
      const part = await reader.read();
      if (signal.aborted) throw signal.reason;
      if (part.done) break;
      const bounded = part.value.subarray(0, 4096 - size);
      chunks.push(bounded); size += bounded.byteLength;
    }
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    // Metadata remains useful if the error body is interrupted for another reason.
  } finally {
    signal.removeEventListener('abort', onAbort);
    reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  const text = new TextDecoder().decode(bytes);
  if (/^application\/json(?:\s*;|\s*$)/i.test(details.content_type || '')) {
    try {
      const parsed = JSON.parse(text);
      // Never copy the upstream object or credential/header fields into the public response.
      const message = safeDiagnosticText(parsed?.error);
      if (message) details.error = message;
    } catch { /* Truncated/non-JSON diagnostics are intentionally omitted. */ }
  } else if (/^text\/html(?:\s*;|\s*$)/i.test(details.content_type || '')) {
    const match = text.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i);
    const title = match && safeDiagnosticText(match[1].replace(/<[^>]*>/g, ' '));
    if (title) details.title = title;
  }
  return {details, retryAfter};
}

function json(value, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(value), {status, headers: {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', ...extraHeaders,
  }});
}

function requestContext(request, timeoutMs) {
  const controller = new AbortController();
  let timedOut = false;
  const abortFromClient = () => controller.abort(new DOMException('请求已取消', 'AbortError'));
  if (request.signal.aborted) abortFromClient();
  else request.signal.addEventListener('abort', abortFromClient, {once: true});
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException('建模服务响应超时', 'TimeoutError'));
  }, timeoutMs);
  return {
    controller, signal: controller.signal,
    get timedOut() { return timedOut; },
    cleanup() { clearTimeout(timer); request.signal.removeEventListener('abort', abortFromClient); },
  };
}

async function readJsonBody(request, limit, signal) {
  const contentType = request.headers.get('Content-Type') || '';
  if (!/^application\/json(?:\s*;|\s*$)/i.test(contentType)) throw new GatewayError('请求必须使用 JSON 格式', 415);
  const length = request.headers.get('Content-Length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > limit)) throw new GatewayError('请求内容超过大小限制', 413);
  if (!request.body) throw new GatewayError('请求内容不能为空', 400);
  const reader = request.body.getReader();
  const chunks = []; let size = 0;
  const onAbort = () => reader.cancel(signal.reason).catch(() => {});
  signal.addEventListener('abort', onAbort, {once: true});
  try {
    if (signal.aborted) throw signal.reason;
    while (true) {
      const part = await reader.read();
      if (signal.aborted) throw signal.reason;
      if (part.done) break;
      size += part.value.byteLength;
      if (size > limit) { await reader.cancel(); throw new GatewayError('请求内容超过大小限制', 413); }
      chunks.push(part.value);
    }
  } finally { signal.removeEventListener('abort', onAbort); reader.releaseLock(); }
  if (!size) throw new GatewayError('请求内容不能为空', 400);
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let parsed;
  try { parsed = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes)); }
  catch { throw new GatewayError('请求不是有效的 JSON', 400); }
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new GatewayError('请求必须为 JSON 对象', 400);
  return bytes;
}

/** Preserve upstream chunk boundaries and cancellation without buffering NDJSON. */
function streamingResponse(upstream, context) {
  const contentType = upstream.headers.get('Content-Type') || '';
  if (!/^application\/(?:json|x-ndjson)(?:\s*;|\s*$)/i.test(contentType)) {
    upstream.body?.cancel().catch(() => {});
    throw new GatewayError('建模服务正在启动或暂时不可用，请稍后重试', 503);
  }
  const headers = new Headers({
    'Content-Type': contentType, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
  });
  const retryAfter = validRetryAfter(upstream.headers.get('Retry-After'));
  if (!upstream.ok && retryAfter !== null) headers.set('Retry-After', retryAfter);
  if (/x-ndjson/i.test(contentType)) headers.set('X-Accel-Buffering', 'no');
  if (!upstream.body || upstream.status === 204 || upstream.status === 304) {
    context.cleanup();
    return new Response(null, {status: upstream.status, headers});
  }
  const reader = upstream.body.getReader(); let done = false, outputController;
  const finish = () => {
    if (done) return;
    done = true;
    context.signal.removeEventListener('abort', abort);
    context.cleanup();
  };
  const abort = () => {
    if (done) return;
    finish();
    reader.cancel(context.signal.reason).catch(() => {});
    outputController.error(context.signal.reason || new DOMException('请求已取消', 'AbortError'));
  };
  const body = new ReadableStream({
    start(controller) {
      outputController = controller;
      context.signal.addEventListener('abort', abort, {once: true});
      if (context.signal.aborted) abort();
    },
    async pull(controller) {
      try {
        const part = await reader.read();
        if (done) return;
        if (part.done) { finish(); controller.close(); }
        else controller.enqueue(part.value);
      } catch (error) { if (!done) { finish(); controller.error(error); } }
    },
    async cancel(reason) {
      finish();
      context.controller.abort(reason || new DOMException('请求已取消', 'AbortError'));
      await reader.cancel(reason);
    },
  });
  return new Response(body, {status: upstream.status, headers});
}

/** Dependency injection is only for local tests; the deployed origin is fixed. */
export function createWorker({assets = BUNDLED_ASSETS, binaryParts = BUNDLED_BINARY_PARTS, fetchImpl = (...args) => fetch(...args), timeoutMs = 180000, tokenTtlMs = 30000, now = Date.now} = {}) {
  let sessionCache = null, cooldown = null;
  let dispatchCatalog;
  let parameterEngine;
  let platformToken;
  const decodedAssets = new Map(), decodedParts = new Map();
  const decodeBase64 = body => Uint8Array.from(atob(body), character => character.charCodeAt(0));
  const assetBody = path => {
    if (!decodedAssets.has(path)) {
      const asset = assets[path];
      if (asset.encoding === 'utf8') decodedAssets.set(path, new TextEncoder().encode(asset.body));
      else if (asset.encoding === 'segments') {
        if (!Number.isSafeInteger(asset.byteLength) || asset.byteLength < 0 || !Array.isArray(asset.parts)) throw new Error('Invalid bundled binary asset');
        const bytes = new Uint8Array(asset.byteLength); let offset = 0;
        for (const id of asset.parts) {
          if (!Object.hasOwn(binaryParts, id)) throw new Error('Missing bundled binary part');
          if (!decodedParts.has(id)) decodedParts.set(id, decodeBase64(binaryParts[id]));
          const part = decodedParts.get(id);
          if (offset + part.length > bytes.length) throw new Error('Bundled binary asset length mismatch');
          bytes.set(part, offset); offset += part.length;
        }
        if (offset !== bytes.length) throw new Error('Bundled binary asset length mismatch');
        decodedAssets.set(path, bytes);
      } else decodedAssets.set(path, decodeBase64(asset.body));
    }
    return decodedAssets.get(path);
  };

  // The shipped question catalog belongs to the same data/contract version as
  // this Worker. Do not send an exact built-in question to an older service.
  const normalizePrompt=value=>String(value||'').normalize('NFC').replace(/[\s。；;]+/gu,'').trim();
  const copy=value=>JSON.parse(JSON.stringify(value));
  const stable=value=>value===null||typeof value!=='object'?JSON.stringify(value):Array.isArray(value)?'['+value.map(stable).join(',')+']':'{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+stable(value[key])).join(',')+'}';
  function catalogData() {
    if (!assets['/data/file16-benchmark.json'] || !assets['/data/case905.json']) return null;
    if (!dispatchCatalog) {
      try {
        const catalog=JSON.parse(new TextDecoder().decode(assetBody('/data/file16-benchmark.json')));
        const caseData=JSON.parse(new TextDecoder().decode(assetBody('/data/case905.json')));
        if(catalog.schema_version!=='file16-benchmark.1'||catalog.source_sha256!==caseData.sha256||!Array.isArray(catalog.cases))throw Error('catalog mismatch');
        dispatchCatalog={catalog,caseData,sha256:caseData.sha256};
      } catch {throw new GatewayError('当前模型目录与系统数据版本不一致，请刷新后重试。',503);}
    }
    return dispatchCatalog;
  }
  function builtinDraft(body) {
    if (body.base_spec || typeof body.prompt !== 'string') return null;
    const data=catalogData();if(!data)return null;
    const prompt=body.prompt.trim();if(!prompt||prompt.length>40000)throw new GatewayError('请输入有效调度需求，最多40000字。',400);
    const key=normalizePrompt(prompt),task=data.catalog.cases.find(item=>[item.prompt,item.original_prompt,...(item.aliases||[])].some(value=>normalizePrompt(value)===key));
    if(!task)return null;
    const spec=task.spec;
    if(!spec||!['L-Bas','L-Pro'].includes(task.level)||spec.level!==task.level||spec.case_id!=='DALI905'||spec.data_sha256!==data.sha256||spec.schema_version!=='2.0'||spec.R?.periods!==1||!Array.isArray(spec.conditions))throw new GatewayError('当前题目的模型规格不完整，请刷新后重试。',503);
    return {...copy(spec),prompt};
  }
  function builtinTask(spec) {
    if(!spec?.benchmark)return null;
    const data=catalogData();if(!data)return null;
    const task=data.catalog.cases.find(item=>item.id===spec.benchmark.id);
    const mathematical=value=>{const x=copy(value);delete x.prompt;x.conditions.forEach(item=>delete item.confirmed);return stable(x);};
    if(!task||spec.data_sha256!==data.sha256||!Array.isArray(spec.conditions)||spec.conditions.some(item=>!item||(item.confirmed!==undefined&&typeof item.confirmed!=='boolean'))||
      ![task.prompt,task.original_prompt,...(task.aliases||[])].some(value=>normalizePrompt(value)===normalizePrompt(spec.prompt))||mathematical(spec)!==mathematical(task.spec))throw new GatewayError('当前模型已偏离原题，请按修改后的需求重新生成，不能使用原题方案。',422);
    return task;
  }
  function builtinCompiled(spec) {const task=builtinTask(spec);return task?{...copy(task.compiled),spec:copy(spec)}:null;}
  function builtinValidation(spec) {
    const task=builtinTask(spec);if(!task)return null;
    const report=copy(task.validation_template);report.rows=report.rows.filter(row=>row.id!=='F16-CONFIRM');
    const confirmed=spec.conditions.length>0&&spec.conditions.every(item=>item.confirmed===true);
    report.rows.push({id:'F16-CONFIRM',layer:'规格合法',status:confirmed?'pass':'block',title:'当前需求确认',detail:confirmed?'当前需求已确认。':'请核对并确认全部有效需求。',objects:[]});
    report.counts=Object.fromEntries(['pass','warn','block','info','not_run'].map(key=>[key,report.rows.filter(row=>row.status===key).length]));
    report.spec_hash=task.compiled.spec_hash;report.status=report.counts.block?'blocked':report.counts.warn?'review':'ready';report.solver_called=false;return report;
  }
  function builtinModelResponse(path,body) {
    const headers={'X-Dali-Model-Contract':'2.0; L-Bas, L-Pro'};
    if(path==='/api/analyze'){const draft=builtinDraft(body);return draft?json(draft,200,headers):null;}
    if(path==='/api/compile'){const compiled=builtinCompiled(body.spec);return compiled?json(compiled,200,headers):null;}
    if(path==='/api/validate'){const report=builtinValidation(body.spec);return report?json(report,200,headers):null;}
    if(path==='/api/model/stream'){
      const spec=body.spec||builtinDraft(body),compiled=spec&&builtinCompiled(spec);if(!compiled)return null;
      const events=[{type:'started',data:{source:'current-catalog',solver_called:false}},{type:'analysis',data:copy(spec)},{type:'compiled',data:compiled},{type:'complete',data:{spec_hash:compiled.spec_hash,solver_called:false}}];
      return new Response(events.map(event=>JSON.stringify(event)).join('\n')+'\n',{headers:{...headers,'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
    }
    return null;
  }
  async function parameterModelResponse(path,body) {
    if(body.base_spec)return null;
    const data=catalogData();if(!data)return null;
    const headers={'X-Dali-Model-Contract':'2.0; L-Bas, L-Pro'};
    try{
      parameterEngine??=createModelEngine({caseData:data.caseData});
      if(path==='/api/analyze'){const draft=await parameterEngine.analyze(body.prompt);return draft?json(draft,200,headers):null;}
      if(path==='/api/compile'){const compiled=await parameterEngine.compile(body.spec);return compiled?json(compiled,200,headers):null;}
      if(path==='/api/validate'){const report=await parameterEngine.validate(body.spec);return report?json(report,200,headers):null;}
      if(path==='/api/model/stream'){
        const spec=body.spec||await parameterEngine.analyze(body.prompt);if(!spec)return null;
        const compiled=await parameterEngine.compile(spec);if(!compiled)return null;
        const events=[{type:'started',data:{source:'current-parameter-model',solver_called:false}},{type:'analysis',data:compiled.spec},{type:'compiled',data:compiled},{type:'complete',data:{spec_hash:compiled.spec_hash,solver_called:false}}];
        return new Response(events.map(event=>JSON.stringify(event)).join('\n')+'\n',{headers:{...headers,'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
      }
      return null;
    }catch(error){throw new GatewayError(safeDiagnosticText(error?.message)||'当前参数规格不完整，请检查后重新生成。',422);}
  }

  function respectCooldown() {
    if (!cooldown) return;
    const seconds = Math.ceil((cooldown.until - now()) / 1000);
    if (seconds <= 0) { cooldown = null; return; }
    const retryAfter = String(seconds);
    throw new GatewayError(cooldown.message, 429, {...cooldown.details, retry_after: retryAfter, cooldown: true}, retryAfter);
  }

  async function upstreamFailure(response, context, stage) {
    const suppliedRetry = validRetryAfter(response.headers.get('Retry-After'));
    const status = [429, 502, 503, 504].includes(response.status) ? response.status : 503;
    const message = ({
      429: '建模服务请求受限，请按提示等待后再试',
      502: '建模服务连接异常，请稍后再试',
      503: '建模服务正在启动或暂时不可用，请稍后再试',
      504: '建模服务响应超时，请稍后再试',
    })[status];
    let retryAfter = suppliedRetry, recordedCooldown = null;
    if (status === 429) {
      // This pause protects the same upstream service; it never schedules a retry.
      // A missing upstream hint means a gateway-imposed pause, not a recovery ETA.
      retryAfter ??= '30';
      const until = /^\d+$/.test(retryAfter) ? now() + Number(retryAfter) * 1000 : Date.parse(retryAfter);
      if (until > Math.max(now(), cooldown?.until || 0)) {
        // Record the received limit before reading diagnostics: canceling a slow
        // error body must not erase the service's already-known retry boundary.
        recordedCooldown = cooldown = {until, message, details: {stage, upstream_status: 429, retry_after: retryAfter, retry_source: suppliedRetry === null ? 'gateway' : 'upstream'}};
      }
    }
    const {details} = await serviceFailureDetails(response, stage, context.signal);
    if (status === 429) {
      details.retry_after = retryAfter;
      details.retry_source = suppliedRetry === null ? 'gateway' : 'upstream';
      if (recordedCooldown && cooldown === recordedCooldown) cooldown.details = details;
    }
    return new GatewayError(message, status, details, retryAfter);
  }

  async function session(context, force = false) {
    respectCooldown();
    if (!force && sessionCache && now() - sessionCache.at < tokenTtlMs) return sessionCache.value;
    const response = await fetchImpl(UPSTREAM_ORIGIN + '/api/session', {
      method: 'GET', headers: {'Accept': 'application/json'}, redirect: 'manual', signal: context.signal,
    });
    if (!response.ok || !/^application\/json(?:\s*;|\s*$)/i.test(response.headers.get('Content-Type') || '')) {
      throw await upstreamFailure(response, context, 'session');
    }
    let value;
    try { value = await response.json(); } catch { throw new GatewayError('建模服务正在启动，请稍后重试', 503); }
    if (typeof value?.token !== 'string' || !value.token || value.token.length > 1024 || /[\r\n]/.test(value.token)) throw new GatewayError('建模服务会话无效，请稍后重试', 503);
    sessionCache = {at: now(), value};
    return value;
  }

  async function api(request, url) {
    const path = url.pathname;
    const isPost = request.method === 'POST';
    if (isPost ? !POST_ROUTES.has(path) : request.method !== 'GET' || !GET_ROUTES.has(path)) {
      return json({error: '接口不存在或请求方法不支持'}, 404);
    }
    if (isPost && (request.headers.get('Origin') !== url.origin || request.headers.get('Sec-Fetch-Site') === 'cross-site')) {
      return json({error: '请求来源无效，请从 V1.0 工作台操作'}, 403);
    }
    // These versioned, exact datasets make the workspace usable before Render wakes.
    const localPath = !isPost && LOCAL_API_ASSETS[path];
    if (localPath && assets[localPath]) return new Response(assetBody(localPath), {headers: {
      'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    }});
    const context = requestContext(request, timeoutMs);
    try {
      if (context.signal.aborted) throw context.signal.reason;
      if (path === '/api/session') {
        // Current bundled modeling is independent of the legacy service. The
        // browser gets a platform session here; upstream credentials are still
        // obtained only by session() when a request really needs that service.
        // POST Origin/method checks above remain the authorization boundary.
        if(catalogData()){
          platformToken??='v1.'+crypto.randomUUID();context.cleanup();
          return json({token:platformToken,version:'1.0',platform:'运行方式智能调整平台 V1.0'});
        }
        const info = await session(context);
        context.cleanup();
        return json({...info, platform: '运行方式智能调整平台 V1.0'});
      }
      const bytes = isPost ? await readJsonBody(request, path === '/api/model/stream' ? 2000000 : 8000000, context.signal) : undefined;
      if(['/api/analyze','/api/compile','/api/validate','/api/model/stream'].includes(path)){
        const body=JSON.parse(new TextDecoder().decode(bytes));
        const local=builtinModelResponse(path,body)||await parameterModelResponse(path,body);
        if(context.signal.aborted){await local?.body?.cancel();throw context.signal.reason;}
        if(local){context.cleanup();return local;}
      }
      const send = async forceRefresh => {
        respectCooldown();
        const headers = new Headers({'Accept': path === '/api/model/stream' ? 'application/x-ndjson, application/json' : 'application/json'});
        if (isPost) {
          headers.set('Content-Type', 'application/json');
          headers.set('X-Platform-Token', (await session(context, forceRefresh)).token);
        }
        // No incoming credentials, cookies, origin headers or arbitrary URL are forwarded.
        return fetchImpl(UPSTREAM_ORIGIN + path, {method: request.method, headers, body: bytes, redirect: 'manual', signal: context.signal});
      };
      let upstream = await send(false);
      if (isPost && upstream.status === 403) {
        await upstream.body?.cancel();
        upstream = await send(true);
      }
      if ([429, 502, 503, 504].includes(upstream.status) || !/^application\/(?:json|x-ndjson)(?:\s*;|\s*$)/i.test(upstream.headers.get('Content-Type') || '')) {
        throw await upstreamFailure(upstream, context, 'request');
      }
      return streamingResponse(upstream, context);
    } catch (error) {
      context.cleanup();
      if (context.timedOut) return json({error: '建模服务响应超时，请稍后重试'}, 504);
      if (request.signal.aborted) return json({error: '请求已取消'}, 499);
      if (error instanceof GatewayError) return json({error: error.message, ...(error.serviceError ? {service_error: error.serviceError} : {})}, error.status, error.retryAfter ? {'Retry-After': error.retryAfter} : {});
      return json({error: '无法连接建模服务，请稍后重试'}, 502);
    }
  }

  return {
    async fetch(request, env = {}, ctx) {
      const url = new URL(request.url);
      // Release files stream from object storage independently of modeling and reviews.
      if (url.pathname === '/api/releases/v1.0' || url.pathname.startsWith('/downloads/')) {
        const release = await handleReleaseRequest(request, env);
        if (release) return release;
      }
      // Review records have their own identity, permissions and durable store.
      // They must never pass through the mathematical computation gateway.
      if (url.pathname === '/api/review' || url.pathname.startsWith('/api/review/')) return handleReviewRequest(request, env);
      if (url.pathname === '/api/file16-agent/status' && request.method === 'GET') {
        return json({available: false, message: '在线展示版可选题和查看历史评测。实时评测请在已配置 Agent 的 Linux 主机上启动平台服务版。'});
      }
      if (url.pathname.startsWith('/api/')) return api(request, url);
      if (url.pathname === '/healthz' && request.method === 'GET') return json({status: 'ok', platform: 'V1.0', scope: 'site'});
      if (request.method !== 'GET' && request.method !== 'HEAD') return json({error: '请求方法不支持'}, 405, {Allow: 'GET, HEAD'});
      const path = url.pathname === '/' ? '/index.html' : url.pathname;
      const asset = assets[path];
      if (!asset) return json({error: '页面或资源不存在'}, 404);
      const headers = new Headers({
        'Content-Type': asset.type, 'Cache-Control': 'private, max-age=0, must-revalidate',
        'ETag': '"' + asset.hash + '"', 'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
      });
      if (asset.type.startsWith('text/html')) headers.set('Content-Security-Policy', CSP);
      if (request.headers.get('If-None-Match') === headers.get('ETag')) return new Response(null, {status: 304, headers});
      return new Response(request.method === 'HEAD' ? null : assetBody(path), {headers});
    },
  };
}

export default createWorker();
