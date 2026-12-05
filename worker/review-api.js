/** Shared page review API. Private access uses revocable high-entropy links. */
const REVIEW_BODY_LIMIT = 32768;
const REVIEW_PAGE_SIZE = 200;
const REVIEW_STATUSES = new Set(['pending', 'resolved']);
const REVIEW_ROLES = new Set(['reviewer', 'viewer']);
const REVIEW_CONTEXT_STRINGS = new Set(['page', 'tab', 'resultScope', 'resultId', 'questionId', 'specHash', 'scenario', 'benchmarkBrowseId', 'tableKind', 'tableQuery', 'chartGen', 'mapState', 'selection', 'resultLineQuery', 'resultBusQuery']);
const REVIEW_CONTEXT_NUMBERS = new Set(['period', 'tablePage', 'generatorPage', 'matrixPage', 'resultLinePage', 'resultBusPage']);
const REVIEW_CONTEXT_REQUEST_VIEWS = ['map', 'summary'];
const REVIEW_CONTEXT_MODEL_ENUMS = {dispatchModelView: ['process', 'constraints'], dispatchModelSection: ['objective', 'constraints', 'variables']};

class ReviewError extends Error {
  constructor(message, status = 400, code = 'invalid_request', details = {}) {
    super(message); this.status = status; this.code = code; this.details = details;
  }
}

function reviewJson(value, status = 200, extra = {}) {
  return new Response(JSON.stringify(value), {status, headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'private, no-store',
    'Vary': 'Authorization',
    'X-Content-Type-Options': 'nosniff',
    ...extra,
  }});
}

function reviewString(value, maximum, field, {empty = false, trim = false} = {}) {
  if (typeof value !== 'string' || value.length > maximum || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) {
    throw new ReviewError(field + '格式不正确');
  }
  const result = trim ? value.trim() : value;
  if (!empty && !result.trim()) throw new ReviewError(field + '不能为空');
  return result;
}

function reviewAdminHash(env) {
  const hash = String(env.REVIEW_ADMIN_TOKEN_SHA256 || '').trim().toLowerCase();
  return /^[a-f0-9]{64}$/.test(hash) ? hash : null;
}

async function reviewTokenHash(token) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

function reviewEqualHash(left, right) {
  if (left.length !== right.length) return false;
  let different = 0;
  for (let index = 0; index < left.length; index++) different |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return different === 0;
}

function reviewNewToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function reviewAccess(request, env, adminHash) {
  // URLs, cookies, site identity headers and body fields never grant review access.
  const supplied = request.headers.get('Authorization') || '';
  const match = supplied.match(/^Bearer ([A-Za-z0-9_-]{43,128})$/i);
  if (!match) return {user: null, role: null};
  const tokenHash = await reviewTokenHash(match[1]);
  if (reviewEqualHash(tokenHash, adminHash)) return {user: {id: 'review-owner', name: '管理员'}, role: 'admin'};
  const link = await env.REVIEW_DB.prepare('SELECT id, name, role FROM review_access_links WHERE token_hash = ? AND revoked_at IS NULL LIMIT 1').bind(tokenHash).first();
  if (!link || !REVIEW_ROLES.has(link.role)) return {user: null, role: null};
  return {user: {id: 'review-link:' + link.id, name: link.name}, role: link.role};
}

function reviewRequireAccess(access, kind = 'read') {
  if (!access.user) throw new ReviewError('请使用有效的审阅链接打开批注', 401, 'review_access_required');
  if (!access.role) throw new ReviewError('当前链接没有批注访问权限', 403, 'access_denied');
  if (kind === 'admin' && access.role !== 'admin') throw new ReviewError('仅管理员可以管理审阅链接', 403, 'access_denied');
  if (kind === 'write' && access.role === 'viewer') throw new ReviewError('当前链接仅可查看批注', 403, 'read_only');
}

function reviewPermissions(row, access) {
  const editor = access.role === 'admin' || (access.role === 'reviewer' && row.author_id === access.user?.id);
  return {edit: editor, delete: editor, resolve: access.role === 'admin' || access.role === 'reviewer'};
}

function reviewComment(row, access) {
  if (!row || row.deleted_at !== null) return null;
  return {
    id: row.id, number: row.id, text: row.text, status: row.status,
    pageKey: row.page_key, pageLabel: row.page_label,
    anchor: JSON.parse(row.anchor_json), context: JSON.parse(row.context_json),
    authorId: row.author_id, authorName: row.author_name,
    createdAt: row.created_at, updatedAt: row.updated_at, version: row.version,
    permissions: reviewPermissions(row, access),
  };
}

function reviewLink(row) {
  return {id: row.id, name: row.name, role: row.role, version: row.version, createdAt: row.created_at, updatedAt: row.updated_at};
}

function reviewObject(value, label) {
  if (!value || Array.isArray(value) || typeof value !== 'object') throw new ReviewError(label + '格式不正确');
  return value;
}

function reviewAnchor(value) {
  reviewObject(value, '批注位置');
  const fields = new Set(['selector', 'tag', 'text', 'label', 'x', 'y']);
  if (Object.keys(value).some(key => !fields.has(key))) throw new ReviewError('批注位置包含不支持的字段');
  const selector = reviewString(value.selector, 2048, '元素标识');
  const tag = reviewString(value.tag, 40, '元素类型').toLowerCase();
  if (!/^[a-z][a-z0-9:-]*$/.test(tag)) throw new ReviewError('元素类型格式不正确');
  for (const key of ['x', 'y']) if (typeof value[key] !== 'number' || !Number.isFinite(value[key]) || value[key] < 0 || value[key] > 1) throw new ReviewError('批注坐标超出范围');
  return {selector, tag, text: reviewString(value.text ?? '', 240, '元素文字', {empty: true}), label: reviewString(value.label ?? '', 100, '元素名称', {empty: true}), x: value.x, y: value.y};
}

function reviewContext(value) {
  reviewObject(value, '页面上下文');
  const context = {};
  for (const key of Object.keys(value).sort()) {
    if (key === 'dispatchRequestView') {
      if (value.page !== 'request') throw new ReviewError('需求视图字段仅用于需求输入页面');
      if (!REVIEW_CONTEXT_REQUEST_VIEWS.includes(value[key])) throw new ReviewError('需求视图无效');
      context[key] = value[key];
    } else if (Object.hasOwn(REVIEW_CONTEXT_MODEL_ENUMS, key)) {
      if (value.page !== 'model') throw new ReviewError('建模视图字段仅用于动态建模页面');
      if (!REVIEW_CONTEXT_MODEL_ENUMS[key].includes(value[key])) throw new ReviewError('建模视图无效');
      context[key] = value[key];
    } else if (REVIEW_CONTEXT_STRINGS.has(key)) {
      if (value[key] === null) { context[key] = null; continue; }
      const maximum = /Query$/.test(key) ? 2000 : key === 'specHash' ? 128 : key === 'selection' ? 100 : 240;
      context[key] = reviewString(value[key], maximum, '页面上下文', {empty: true});
      if (key === 'resultScope' && !['', 'model', 'operating'].includes(context[key])) throw new ReviewError('结果范围无效');
    } else if (REVIEW_CONTEXT_NUMBERS.has(key)) {
      if (value[key] === null) { context[key] = null; continue; }
      if (!Number.isSafeInteger(value[key]) || value[key] < 0 || value[key] > (key === 'period' ? 10000 : 1000000)) throw new ReviewError('页面索引超出范围');
      context[key] = value[key];
    } else throw new ReviewError('页面上下文包含不支持的字段');
  }
  if (new TextEncoder().encode(JSON.stringify(context)).length > 12000) throw new ReviewError('页面上下文过长');
  return context;
}

function reviewVersion(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw new ReviewError('请携带当前批注版本');
  return value;
}

function reviewId(raw) {
  if (!/^[1-9]\d{0,14}$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw new ReviewError('记录编号无效', 404, 'not_found');
  return Number(raw);
}

async function reviewBody(request, url) {
  if (request.headers.get('Origin') !== url.origin || request.headers.get('Sec-Fetch-Site') === 'cross-site' || request.headers.get('X-Review-Request') !== '1') {
    throw new ReviewError('请求来源无效，请从当前网站操作', 403, 'invalid_origin');
  }
  if (!/^application\/json(?:\s*;|\s*$)/i.test(request.headers.get('Content-Type') || '')) throw new ReviewError('请求必须使用 JSON 格式', 415, 'invalid_content_type');
  const declared = request.headers.get('Content-Length');
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > REVIEW_BODY_LIMIT)) throw new ReviewError('批注请求内容过长', 413, 'body_too_large');
  if (!request.body) throw new ReviewError('请求内容不能为空');
  const reader = request.body.getReader(), chunks = []; let size = 0;
  try {
    while (true) {
      if (request.signal.aborted) throw new ReviewError('请求已取消', 499, 'request_aborted');
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > REVIEW_BODY_LIMIT) { await reader.cancel(); throw new ReviewError('批注请求内容过长', 413, 'body_too_large'); }
      chunks.push(part.value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let value;
  try { value = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes)); }
  catch { throw new ReviewError('请求不是有效的 JSON'); }
  return reviewObject(value, '请求');
}

async function reviewHash(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

function reviewRows(result) { return result?.results || []; }

function reviewAudit(db, action, actor, operation, now) {
  return db.prepare("INSERT INTO review_audit (entity_type, entity_id, action, actor_id, record_version, operation_id, created_at) SELECT 'comment', id, ?, ?, version, ?, ? FROM review_comments WHERE last_operation_id = ?")
    .bind(action, actor, operation, now, operation);
}

async function reviewCreateComment(db, access, body, now) {
  if (Object.hasOwn(body, 'status') && body.status !== 'pending') throw new ReviewError('新批注必须为待修改状态');
  const clientId = reviewString(body.clientId, 36, '请求标识').toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(clientId)) throw new ReviewError('请求标识必须为 UUID');
  const payload = {
    text: reviewString(body.text, 4000, '批注内容', {trim: true}),
    pageKey: reviewString(body.pageKey, 240, '页面标识', {trim: true}),
    pageLabel: reviewString(body.pageLabel, 100, '页面名称', {trim: true}),
    anchor: reviewAnchor(body.anchor), context: reviewContext(body.context),
  };
  const hash = await reviewHash(payload), operation = crypto.randomUUID();
  const result = await db.batch([
    db.prepare('INSERT INTO review_comments (client_id, creation_hash, text, status, page_key, page_label, anchor_json, context_json, author_id, author_name, created_at, updated_at, version, last_operation_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?) ON CONFLICT(author_id, client_id) DO NOTHING')
      .bind(clientId, hash, payload.text, 'pending', payload.pageKey, payload.pageLabel, JSON.stringify(payload.anchor), JSON.stringify(payload.context), access.user.id, access.user.name, now, now, operation),
    reviewAudit(db, 'create', access.user.id, operation, now),
    db.prepare('SELECT * FROM review_comments WHERE author_id = ? AND client_id = ?').bind(access.user.id, clientId),
  ]);
  const row = reviewRows(result[2])[0];
  if (!row) throw new ReviewError('批注保存失败，请重试', 503, 'save_failed');
  if (row.creation_hash !== hash) throw new ReviewError('这条批注已保存，内容与本次输入不同，请核对后更新', 409, 'idempotency_conflict', {comment: reviewComment(row, access)});
  if (row.deleted_at !== null) throw new ReviewError('这条批注已删除，请重新添加', 409, 'comment_deleted', {comment: null});
  return reviewJson({comment: reviewComment(row, access)}, row.last_operation_id === operation ? 201 : 200);
}

async function reviewChangeComment(db, access, id, body, method, now) {
  const version = reviewVersion(body.version);
  const existing = await db.prepare('SELECT * FROM review_comments WHERE id = ?').bind(id).first();
  if (!existing || existing.deleted_at !== null) throw new ReviewError('批注已删除或不存在', 404, 'not_found');
  const permissions = reviewPermissions(existing, access);
  if (method === 'DELETE' && !permissions.delete) throw new ReviewError('只能删除自己添加的批注', 403, 'access_denied');
  let text = existing.text, status = existing.status;
  if (method === 'PATCH') {
    if (!Object.hasOwn(body, 'text') && !Object.hasOwn(body, 'status')) throw new ReviewError('没有可更新的内容');
    if (Object.hasOwn(body, 'text')) {
      if (!permissions.edit) throw new ReviewError('只能编辑自己添加的批注', 403, 'access_denied');
      text = reviewString(body.text, 4000, '批注内容', {trim: true});
    }
    if (Object.hasOwn(body, 'status')) {
      if (!permissions.resolve) throw new ReviewError('当前链接不能更改批注状态', 403, 'read_only');
      if (!REVIEW_STATUSES.has(body.status)) throw new ReviewError('批注状态无效');
      status = body.status;
    }
  }
  if (existing.version !== version) throw new ReviewError('批注已被其他人更新，请查看最新内容', 409, 'version_conflict', {comment: reviewComment(existing, access)});
  const operation = crypto.randomUUID();
  const update = method === 'DELETE'
    ? db.prepare('UPDATE review_comments SET deleted_at = ?, deleted_by = ?, updated_at = ?, version = version + 1, last_operation_id = ? WHERE id = ? AND version = ? AND deleted_at IS NULL').bind(now, access.user.id, now, operation, id, version)
    : db.prepare('UPDATE review_comments SET text = ?, status = ?, updated_at = ?, version = version + 1, last_operation_id = ? WHERE id = ? AND version = ? AND deleted_at IS NULL').bind(text, status, now, operation, id, version);
  const result = await db.batch([
    update,
    reviewAudit(db, method === 'DELETE' ? 'delete' : Object.hasOwn(body, 'text') ? 'edit' : 'status', access.user.id, operation, now),
    db.prepare('SELECT * FROM review_comments WHERE id = ?').bind(id),
  ]);
  const row = reviewRows(result[2])[0];
  if (!row || row.last_operation_id !== operation) throw new ReviewError('批注已被其他人更新，请查看最新内容', 409, 'version_conflict', {comment: reviewComment(row, access)});
  return method === 'DELETE' ? reviewJson({ok: true}) : reviewJson({comment: reviewComment(row, access)});
}

function reviewLinkName(value) {
  if (value === undefined || value === '') return '审阅成员';
  return reviewString(value, 80, '审阅称呼', {trim: true});
}

function reviewLinkAudit(db, action, actor, operation, now) {
  return db.prepare('INSERT INTO review_link_audit (link_id, action, actor_id, record_version, operation_id, created_at) SELECT id, ?, ?, version, ?, ? FROM review_access_links WHERE last_operation_id = ?')
    .bind(action, actor, operation, now, operation);
}

async function reviewCreateLink(db, access, body, now) {
  const name = reviewLinkName(body.name);
  if (!REVIEW_ROLES.has(body.role)) throw new ReviewError('链接权限必须为 reviewer 或 viewer');
  const operation = crypto.randomUUID(), accessToken = reviewNewToken(), tokenHash = await reviewTokenHash(accessToken);
  const result = await db.batch([
    db.prepare('INSERT INTO review_access_links (token_hash, name, role, created_at, updated_at, version, last_operation_id) SELECT ?, ?, ?, ?, ?, 1, ? WHERE (SELECT COUNT(*) FROM review_access_links WHERE revoked_at IS NULL) < 200')
      .bind(tokenHash, name, body.role, now, now, operation),
    reviewLinkAudit(db, 'create', access.user.id, operation, now),
    db.prepare('SELECT * FROM review_access_links WHERE last_operation_id = ?').bind(operation),
  ]);
  const link = reviewRows(result[2])[0];
  if (!link) throw new ReviewError('有效审阅链接数量已达到上限', 409, 'link_limit');
  return reviewJson({link: reviewLink(link), accessToken}, 201);
}

async function reviewChangeLink(db, access, id, body, method, now, rotate = false) {
  const version = reviewVersion(body.version);
  const existing = await db.prepare('SELECT * FROM review_access_links WHERE id = ? AND revoked_at IS NULL').bind(id).first();
  if (!existing) throw new ReviewError('审阅链接已撤销或不存在', 404, 'not_found');
  if (existing.version !== version) throw new ReviewError('链接权限已更新，请刷新后重试', 409, 'version_conflict', {link: reviewLink(existing)});
  let name = existing.name, role = existing.role;
  if (method === 'PATCH') {
    if (!Object.hasOwn(body, 'name') && !Object.hasOwn(body, 'role')) throw new ReviewError('没有可更新的内容');
    if (Object.hasOwn(body, 'name')) name = reviewLinkName(body.name);
    if (Object.hasOwn(body, 'role')) {
      if (!REVIEW_ROLES.has(body.role)) throw new ReviewError('链接权限必须为 reviewer 或 viewer');
      role = body.role;
    }
  }
  const operation = crypto.randomUUID();
  const accessToken = rotate ? reviewNewToken() : null;
  let update;
  if (rotate) {
    const tokenHash = await reviewTokenHash(accessToken);
    update = db.prepare('UPDATE review_access_links SET token_hash = ?, updated_at = ?, version = version + 1, last_operation_id = ? WHERE id = ? AND version = ? AND revoked_at IS NULL').bind(tokenHash, now, operation, id, version);
  } else if (method === 'DELETE') {
    update = db.prepare('UPDATE review_access_links SET revoked_at = ?, updated_at = ?, version = version + 1, last_operation_id = ? WHERE id = ? AND version = ? AND revoked_at IS NULL').bind(now, now, operation, id, version);
  } else {
    update = db.prepare('UPDATE review_access_links SET name = ?, role = ?, updated_at = ?, version = version + 1, last_operation_id = ? WHERE id = ? AND version = ? AND revoked_at IS NULL').bind(name, role, now, operation, id, version);
  }
  const result = await db.batch([
    update,
    reviewLinkAudit(db, rotate ? 'rotate' : method === 'DELETE' ? 'revoke' : 'update', access.user.id, operation, now),
    db.prepare('SELECT * FROM review_access_links WHERE id = ?').bind(id),
  ]);
  const link = reviewRows(result[2])[0];
  if (!link || link.last_operation_id !== operation) throw new ReviewError('链接权限已更新，请刷新后重试', 409, 'version_conflict', {link: link && link.revoked_at === null ? reviewLink(link) : null});
  if (method === 'DELETE') return reviewJson({ok: true});
  return reviewJson({link: reviewLink(link), ...(rotate ? {accessToken} : {})});
}

/** No identity or authorization can be supplied through body/query parameters. */
export async function handleReviewRequest(request, env = {}) {
  try {
    const url = new URL(request.url), path = url.pathname, method = request.method;
    const commentMatch = path.match(/^\/api\/review\/comments\/([^/]+)$/);
    const linkMatch = path.match(/^\/api\/review\/links\/([^/]+)$/);
    const rotateMatch = path.match(/^\/api\/review\/links\/([^/]+)\/rotate$/);
    const route = path === '/api/review/session' ? 'session' : path === '/api/review/comments' ? 'comments' : path === '/api/review/links' ? 'links' : commentMatch ? 'comment' : linkMatch ? 'link' : rotateMatch ? 'link-rotate' : null;
    if (!route) return reviewJson({error: '批注接口不存在', code: 'not_found'}, 404);
    const allowed = route === 'session' ? ['GET'] : route === 'link-rotate' ? ['POST'] : ['comments', 'links'].includes(route) ? ['GET', 'POST'] : ['PATCH', 'DELETE'];
    if (!allowed.includes(method)) return reviewJson({error: '请求方法不支持', code: 'method_not_allowed'}, 405, {Allow: allowed.join(', ')});
    const body = method === 'GET' ? null : await reviewBody(request, url);
    const adminHash = reviewAdminHash(env);
    if (!env.REVIEW_DB?.prepare || !env.REVIEW_DB?.batch || !adminHash) {
      if (route === 'session') return reviewJson({authenticated: false, user: null, role: null, permissions: {read: false, create: false, manage: false}, available: false});
      throw new ReviewError('批注服务暂时不可用，请稍后重试', 503, 'service_unavailable');
    }
    const now = new Date().toISOString();
    const access = await reviewAccess(request, env, adminHash);
    if (route === 'session') return reviewJson({
      authenticated: !!access.user, user: access.user, role: access.role,
      permissions: {read: !!access.role, create: access.role === 'admin' || access.role === 'reviewer', manage: access.role === 'admin'},
      available: true,
    });
    reviewRequireAccess(access, route.startsWith('link') ? 'admin' : method === 'GET' ? 'read' : 'write');
    const db = env.REVIEW_DB;
    if (route === 'comments' && method === 'GET') {
      const cursorValue = url.searchParams.get('cursor') || '0';
      if (!/^\d{1,15}$/.test(cursorValue) || !Number.isSafeInteger(Number(cursorValue))) throw new ReviewError('分页位置无效');
      const rows = reviewRows(await db.prepare('SELECT * FROM review_comments WHERE deleted_at IS NULL AND id > ? ORDER BY id ASC LIMIT ?').bind(Number(cursorValue), REVIEW_PAGE_SIZE + 1).all());
      const page = rows.slice(0, REVIEW_PAGE_SIZE);
      return reviewJson({comments: page.map(row => reviewComment(row, access)), nextCursor: rows.length > REVIEW_PAGE_SIZE ? String(page.at(-1).id) : null, serverTime: now});
    }
    if (route === 'comments') return await reviewCreateComment(db, access, body, now);
    if (route === 'comment') return await reviewChangeComment(db, access, reviewId(commentMatch[1]), body, method, now);
    if (route === 'links' && method === 'GET') {
      const rows = reviewRows(await db.prepare('SELECT * FROM review_access_links WHERE revoked_at IS NULL ORDER BY id ASC LIMIT 200').all());
      return reviewJson({links: rows.map(reviewLink)});
    }
    if (route === 'links') return await reviewCreateLink(db, access, body, now);
    return await reviewChangeLink(db, access, reviewId((rotateMatch || linkMatch)[1]), body, method, now, route === 'link-rotate');
  } catch (error) {
    if (error instanceof ReviewError) return reviewJson({error: error.message, code: error.code, ...error.details}, error.status);
    return reviewJson({error: '批注服务暂时不可用，请稍后重试', code: 'service_unavailable'}, 503);
  }
}
