/** A single release object: authenticated publishing and capability-link downloads. */
const RELEASE_KEY = 'releases/V1.0/Dali-Grid-V1.0.zip';
const FILE_NAME = 'Dali-Grid-V1.0.zip';
const VERSION = 'V1.0';
const MAX_BYTES = 100_000_000;
const HEX_256 = /^[a-f0-9]{64}$/i;
const COMMIT = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;
const PRIVATE_HEADERS = {
  'Cache-Control': 'private, no-store, max-age=0',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
};

function equalSecret(actual, expected) {
  if (typeof actual !== 'string' || typeof expected !== 'string' || !expected || actual.length > 512 || expected.length > 512) return false;
  const encoder = new TextEncoder(), a = encoder.encode(actual), b = encoder.encode(expected);
  let different = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) different |= (a[i] || 0) ^ (b[i] || 0);
  return different === 0;
}

function message(request, text, status, extra = {}) {
  return new Response(request.method === 'HEAD' ? null : text, {
    status, headers: {...PRIVATE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', ...extra},
  });
}

function json(value, status) {
  return new Response(JSON.stringify(value), {
    status, headers: {...PRIVATE_HEADERS, 'Content-Type': 'application/json; charset=utf-8'},
  });
}

async function upload(request, env) {
  if (request.method !== 'PUT') return message(request, '不支持此请求方式。', 405, {Allow: 'PUT'});
  const authorization = request.headers.get('Authorization') || '';
  const match = /^Bearer ([^\s]+)$/i.exec(authorization);
  if (!match || !equalSecret(match[1], env.RELEASE_UPLOAD_TOKEN)) return message(request, '未授权。', 401);
  if (!env.RELEASES_BUCKET?.put) return message(request, '文件发布服务暂不可用。', 503);

  const declared = request.headers.get('Content-Length');
  if (declared === null) return message(request, '需要提供文件长度。', 411);
  if (!/^\d+$/.test(declared)) return message(request, '文件长度无效。', 400);
  const size = Number(declared);
  if (size > MAX_BYTES) return message(request, '文件超过上传大小限制。', 413);
  if (!Number.isSafeInteger(size) || size <= 0 || !request.body) return message(request, '文件长度或内容无效。', 400);
  const type = (request.headers.get('Content-Type') || '').split(';', 1)[0].trim().toLowerCase();
  const encoding = (request.headers.get('Content-Encoding') || 'identity').trim().toLowerCase();
  if (type !== 'application/zip' || encoding !== 'identity') return message(request, '请上传原始 ZIP 文件。', 415);
  const sha256 = request.headers.get('X-Release-SHA256') || '';
  const commit = request.headers.get('X-Release-Commit') || '';
  if (!HEX_256.test(sha256) || !COMMIT.test(commit)) return message(request, '文件校验码或源码版本无效。', 400);

  const digest = sha256.toLowerCase(), sourceCommit = commit.toLowerCase();
  try {
    // Keep the length-aware native request stream intact. R2 verifies the digest
    // while storing it; never buffer, decode or re-encode the ZIP in the Worker.
    const stored = await env.RELEASES_BUCKET.put(RELEASE_KEY, request.body, {
      sha256: digest,
      httpMetadata: {contentType: 'application/zip', contentDisposition: 'attachment; filename="' + FILE_NAME + '"'},
      customMetadata: {sha256: digest, source_commit: sourceCommit, size_bytes: String(size), version: VERSION, filename: FILE_NAME},
    });
    if (!stored) return message(request, '文件保存未完成，请重试。', 502);
    if (stored.size !== size) return message(request, '文件长度校验未通过。', 422);
    return json({name: FILE_NAME, version: VERSION, size_bytes: size, sha256: digest, source_commit: sourceCommit}, 201);
  } catch (error) {
    // Provider errors can contain private request details. Classify without
    // returning or logging the exception, request URL, headers or credentials.
    const integrity = /checksum|digest|sha[\s_-]?256|integrity/i.test(String(error?.message || ''));
    return message(request, integrity ? '文件完整性校验未通过。' : '文件保存未完成，请重试。', integrity ? 422 : 502);
  }
}

function releaseInfo(object) {
  const metadata = object?.customMetadata;
  if (!object || !Number.isSafeInteger(object.size) || object.size <= 0 || object.size > MAX_BYTES ||
      !metadata || !HEX_256.test(metadata.sha256 || '') || !COMMIT.test(metadata.source_commit || '') ||
      metadata.size_bytes !== String(object.size) || metadata.version !== VERSION || metadata.filename !== FILE_NAME) return null;
  return {size: object.size, sha256: metadata.sha256.toLowerCase(), commit: metadata.source_commit.toLowerCase()};
}

function objectEtag(object, info) {
  return typeof object.httpEtag === 'string' && /^"[^"\r\n]+"$/.test(object.httpEtag) ? object.httpEtag : '"' + info.sha256 + '"';
}

function downloadHeaders(object, info) {
  const headers = new Headers({
    ...PRIVATE_HEADERS,
    'Content-Type': 'application/zip',
    'Content-Disposition': 'attachment; filename="' + FILE_NAME + '"',
    'Content-Length': String(info.size),
    'Accept-Ranges': 'bytes',
    'ETag': objectEtag(object, info),
    'X-Release-SHA256': info.sha256,
    'X-Release-Commit': info.commit,
  });
  const uploaded = new Date(object.uploaded);
  if (Number.isFinite(uploaded.getTime())) headers.set('Last-Modified', uploaded.toUTCString());
  return headers;
}

function allowRange(request, object, info) {
  const condition = request.headers.get('If-Range');
  if (!condition) return true;
  if (condition.startsWith('"') || condition.startsWith('W/')) return condition === objectEtag(object, info);
  const date = Date.parse(condition), uploaded = new Date(object.uploaded).getTime();
  return Number.isFinite(date) && Number.isFinite(uploaded) && Math.floor(uploaded / 1000) <= Math.floor(date / 1000);
}

function parseRange(value, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value.trim());
  if (!match || (!match[1] && !match[2])) return null;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null;
    const length = Math.min(suffix, size);
    return {offset: size - length, length};
  }
  const start = Number(match[1]), last = match[2] ? Number(match[2]) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(last) || start >= size || last < start) return null;
  return {offset: start, length: Math.min(last, size - 1) - start + 1};
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, character => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[character]));
}

function readableSize(bytes) {
  if (bytes < 1000) return bytes + ' B';
  if (bytes < 1_000_000) return (bytes / 1000).toFixed(1) + ' KB';
  return (bytes / 1_000_000).toFixed(1) + ' MB';
}

function landingPage(request, info) {
  const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="robots" content="noindex,nofollow,noarchive"><meta name="referrer" content="no-referrer">' +
    '<title>V1.0 完整版本下载</title><style>' +
    '*{box-sizing:border-box}body{margin:0;background:#f4f7fc;color:#1c2a42;font-family:system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;line-height:1.6}' +
    'main{width:min(620px,calc(100% - 32px));margin:clamp(32px,10vh,100px) auto;padding:clamp(24px,5vw,44px);background:#fff;border:1px solid #e0e7f2;border-radius:22px;box-shadow:0 12px 40px #1f3a6810}' +
    '.brand{font-size:14px;font-weight:650;color:#3367b8;letter-spacing:.03em}h1{font-size:clamp(26px,5vw,34px);line-height:1.3;margin:16px 0 12px;letter-spacing:-.02em}p{font-size:16px;color:#52647e;margin:0 0 24px}' +
    '.file{background:#f7f9fd;border:1px solid #e4eaf3;border-radius:12px;padding:18px;margin:26px 0 22px}.name{font-size:16px;font-weight:650;overflow-wrap:anywhere}.size{font-size:14px;color:#536783;margin-top:5px}' +
    'a{display:block;padding:14px 20px;border-radius:11px;background:#3169cf;color:#fff;text-align:center;text-decoration:none;font-size:16px;font-weight:650}a:hover{background:#2457b5}a:focus-visible{outline:3px solid #99b9f4;outline-offset:3px}' +
    '.checksum{border-top:1px solid #e5eaf2;margin-top:26px;padding-top:20px}.label{font-size:14px;color:#52647e;margin-bottom:8px}code{display:block;font:13px/1.65 ui-monospace,SFMono-Regular,Consolas,monospace;color:#415875;overflow-wrap:anywhere;user-select:all}' +
    '</style></head><body><main><div class="brand">运行方式智能调整平台 · V1.0</div><h1>完整版本下载</h1>' +
    '<p>包含网站源码、运行数据、MATLAB 文件与部署说明。解压后双击「打开平台.html」即可打开。</p>' +
    '<div class="file"><div class="name">' + FILE_NAME + '</div><div class="size">ZIP 压缩包 · ' + escapeHTML(readableSize(info.size)) + ' · ' + info.size.toLocaleString('zh-CN') + ' 字节</div></div>' +
    '<a href="./' + FILE_NAME + '" download="' + FILE_NAME + '" rel="noreferrer" referrerpolicy="no-referrer">下载完整版本</a>' +
    '<div class="checksum"><div class="label">SHA-256 文件校验码</div><code>' + escapeHTML(info.sha256) + '</code></div></main></body></html>';
  const length = new TextEncoder().encode(html).byteLength;
  return new Response(request.method === 'HEAD' ? null : html, {headers: {
    ...PRIVATE_HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': String(length),
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
  }});
}

async function download(request, env, page) {
  if (!['GET', 'HEAD'].includes(request.method)) return message(request, '不支持此请求方式。', 405, {Allow: 'GET, HEAD'});
  const bucket = env.RELEASES_BUCKET;
  if (!bucket?.head || !bucket?.get) return message(request, '下载暂未准备好，请稍后重试。', 503);
  let knownSize = null;
  try {
    const head = await bucket.head(RELEASE_KEY);
    if (!head) return message(request, '未找到文件。', 404);
    const info = releaseInfo(head);
    if (!info) return message(request, '文件信息校验未通过，请稍后重试。', 503);
    knownSize = info.size;
    if (page) return landingPage(request, info);
    const headers = downloadHeaders(head, info);
    let range = null;
    if (request.headers.has('Range') && allowRange(request, head, info)) {
      range = parseRange(request.headers.get('Range'), info.size);
      if (!range) return message(request, '请求的文件范围无效。', 416, {'Content-Range': 'bytes */' + info.size, 'Accept-Ranges': 'bytes'});
      headers.set('Content-Length', String(range.length));
      headers.set('Content-Range', 'bytes ' + range.offset + '-' + (range.offset + range.length - 1) + '/' + info.size);
    }
    const status = range ? 206 : 200;
    if (request.method === 'HEAD') return new Response(null, {status, headers});

    // Bind the stream to the object we inspected, so an upload during a resumed
    // download cannot combine bytes from two different releases.
    const object = await bucket.get(RELEASE_KEY, {
      onlyIf: new Headers({'If-Match': headers.get('ETag')}),
      ...(range ? {range} : {}),
    });
    if (!object) return message(request, '未找到文件。', 404);
    if (!object.body) return message(request, '文件正在更新，请重试下载。', 409);
    const actual = releaseInfo(object);
    if (!actual || actual.size !== info.size || actual.sha256 !== info.sha256 || objectEtag(object, actual) !== headers.get('ETag')) {
      await object.body.cancel().catch(() => {});
      return message(request, '文件正在更新，请重试下载。', 409);
    }
    return new Response(object.body, {status, headers});
  } catch (error) {
    // Expected malformed ranges are handled before R2; this also handles its
    // unsatisfiable-range response if storage changes between metadata and get.
    if (knownSize !== null && /\(10039\)$/.test(String(error?.message || ''))) {
      return message(request, '请求的文件范围无效。', 416, {'Content-Range': 'bytes */' + knownSize, 'Accept-Ranges': 'bytes'});
    }
    return message(request, '下载服务暂不可用，请稍后重试。', 502);
  }
}

/** Return null outside these exact routes; the existing Site handles them. */
export async function handleReleaseRequest(request, env = {}) {
  const path = new URL(request.url).pathname;
  if (path === '/api/releases/v1.0') return upload(request, env);
  const route = /^\/downloads\/([^/]+)\/(Dali-Grid-V1\.0\.zip)?$/.exec(path);
  if (!route) return null;
  if (!HEX_256.test(route[1]) || !HEX_256.test(env.RELEASE_DOWNLOAD_KEY || '') || !equalSecret(route[1], env.RELEASE_DOWNLOAD_KEY)) {
    return message(request, '未找到文件。', 404);
  }
  return download(request, env, !route[2]);
}
