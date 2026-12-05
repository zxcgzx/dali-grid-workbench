import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const htmlAttribute = value => String(value).replace(/[&"<>]/g, c => ({'&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;'}[c]));
const inlineScript = source => source.replace(/<\/script/gi, match => '<\\/' + match.slice(2));
const inlineJSON = value => JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

function attributes(tag) {
  const found = Object.create(null);
  for (const match of tag.matchAll(/\s([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
    found[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
  }
  return found;
}

function replaceAttribute(tag, name, value) {
  return tag.replace(new RegExp('(\\s' + name + '\\s*=\\s*)(?:"[^"]*"|\'[^\']*\'|[^\\s"\'=<>`]+)', 'i'),
    (_, prefix) => prefix + '"' + htmlAttribute(value) + '"');
}

/** This function is serialized into the HTML before the unchanged application. */
function portableRuntime() {
  'use strict';
  const assets = JSON.parse(document.getElementById('ad-portable-assets').textContent);
  const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  const base = new URL('.', location.href);
  const cache = new Map();
  const apiAssets = {
    '/api/case': '/data/case905.json',
    '/api/scenarios': '/data/scenarios.json',
    '/api/schema': '/data/model-spec.schema.json',
    '/api/features': '/data/features.json',
    '/api/archive': '/data/catalog.json',
    '/api/archive/ACOTS': '/data/reference_result.json'
  };
  const serviceMessage = '此文件支持内置业务场景。自定义建模或重新求解，请通过启动程序打开平台服务，并配置所需计算服务。';
  const abortError = () => new DOMException('请求已取消', 'AbortError');
  const checkAbort = signal => { if (signal?.aborted) throw abortError(); };

  function failure(message, status) {
    const error = new Error(message); error.status = status; throw error;
  }

  // Inspect the original spelling, before URL() could normalize away dot segments.
  function inspectPath(value) {
    let decoded = value;
    for (let pass = 0; pass < 8; pass++) {
      if (/[\\\u0000-\u001f\u007f]/.test(decoded) || decoded.split('/').includes('..')) failure('资源路径无效。', 400);
      let next;
      try { next = decodeURIComponent(decoded); }
      catch { if (pass === 0) failure('资源路径编码无效。', 400); return decoded; }
      if (next === decoded) return decoded;
      decoded = next;
    }
    failure('资源路径编码无效。', 400);
  }

  function resourcePath(input) {
    const raw = typeof input === 'object' && input !== null && typeof input.url === 'string' ? input.url : String(input);
    if (raw !== raw.trim() || /[\\\u0000-\u001f\u007f]/.test(raw)) failure('资源路径无效。', 400);
    if (raw.startsWith('//')) failure('当前文件不访问外部资源。', 403);
    const pathPart = raw.split(/[?#]/, 1)[0];
    inspectPath(pathPart);
    let logical = pathPart;
    if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(raw)) {
      let url;
      try { url = new URL(raw); } catch { failure('资源地址无效。', 400); }
      if (url.protocol !== 'file:' || base.protocol !== 'file:' || url.host !== base.host || !url.pathname.startsWith(base.pathname)) {
        failure('当前文件不访问外部资源。', 403);
      }
      logical = url.pathname.slice(base.pathname.length);
    }
    logical = inspectPath(logical);
    const parts = logical.split('/').filter(part => part && part !== '.');
    return parts.length ? '/' + parts.join('/') : '/index.html';
  }

  function bytesFor(key) {
    if (!cache.has(key)) {
      const binary = atob(assets[key].body), bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      cache.set(key, bytes);
    }
    return cache.get(key);
  }

  function response(bytes, {status = 200, headers = {}, signal, head = false} = {}) {
    checkAbort(signal);
    if (head) return new Response(null, {status, headers});
    let detach = () => {};
    // Demand-driven bodies preserve AbortSignal behavior even after fetch resolves,
    // and each reader receives its own bytes rather than a mutable cached buffer.
    const body = new ReadableStream({
      start(controller) {
        if (!signal) return;
        const abort = () => { controller.error(abortError()); detach(); };
        detach = () => signal.removeEventListener('abort', abort);
        signal.addEventListener('abort', abort, {once: true});
        if (signal.aborted) abort();
      },
      pull(controller) {
        try { checkAbort(signal); controller.enqueue(bytes.slice()); controller.close(); }
        catch (error) { controller.error(error); }
        finally { detach(); }
      },
      cancel() { detach(); }
    }, {highWaterMark: 0});
    return new Response(body, {status, headers});
  }

  function jsonError(message, status, signal, head) {
    return response(new TextEncoder().encode(JSON.stringify({error: message})), {
      status, signal, head, headers: {'Content-Type': 'application/json; charset=utf-8'}
    });
  }

  window.fetch = async function (input, options = {}) {
    const signal = options.signal ?? input?.signal;
    const method = String(options.method ?? input?.method ?? 'GET').toUpperCase();
    const head = method === 'HEAD';
    checkAbort(signal);
    await Promise.resolve();
    checkAbort(signal);
    let key;
    try { key = resourcePath(input); }
    catch (error) { return jsonError(error.message, error.status || 400, signal, head); }
    if (method !== 'GET' && !head) {
      return jsonError(key.startsWith('/api/') ? serviceMessage : '资源仅支持读取。', key.startsWith('/api/') ? 501 : 405, signal, head);
    }
    if (own(apiAssets, key)) key = apiAssets[key];
    else if (key.startsWith('/api/')) return jsonError(serviceMessage, 501, signal, head);
    if (!own(assets, key)) return jsonError('当前文件未包含此资源。', 404, signal, head);
    const asset = assets[key], bytes = bytesFor(key);
    checkAbort(signal);
    return response(bytes, {signal, head, headers: {
      'Content-Type': asset.type,
      'Content-Length': String(bytes.byteLength),
      'X-Portable-Asset-SHA256': asset.hash
    }});
  };
}

/** Build a self-contained file from exactly the same verified assets as the worker. */
export async function buildPortable({root, assets}) {
  if (typeof root !== 'string' || !root || !assets || typeof assets !== 'object' || Array.isArray(assets)) {
    throw new TypeError('buildPortable requires root and an asset map');
  }
  const embedded = Object.create(null), decoded = new Map();
  for (const key of Object.keys(assets).sort()) {
    if (!key.startsWith('/') || key.startsWith('//') || /[\\?#\u0000-\u001f\u007f%]/.test(key) || key.split('/').some(part => part === '.' || part === '..')) {
      throw new Error('Invalid portable asset path: ' + key);
    }
    const asset = assets[key];
    if (!asset || typeof asset.type !== 'string' || /[\r\n]/.test(asset.type) || typeof asset.body !== 'string' || !/^[a-f0-9]{64}$/.test(asset.hash)) {
      throw new Error('Invalid portable asset metadata: ' + key);
    }
    const bytes = Buffer.from(asset.body, 'base64');
    if (bytes.toString('base64') !== asset.body || digest(bytes) !== asset.hash) throw new Error('Portable asset integrity mismatch: ' + key);
    embedded[key] = {type: asset.type, body: asset.body, hash: asset.hash};
    decoded.set(key, bytes);
  }
  if (!decoded.has('/index.html')) throw new Error('Missing portable entry: /index.html');

  function assetPath(value, owner = '/index.html') {
    if (/^(?:[A-Za-z][A-Za-z0-9+.-]*:|\/\/)/.test(value) || /[\\?#\u0000-\u001f]/.test(value)) {
      throw new Error('Unsupported portable dependency: ' + value);
    }
    const key = path.posix.resolve(path.posix.dirname(owner), value);
    if (!decoded.has(key)) throw new Error('Missing portable dependency: ' + key);
    return key;
  }
  const dataURI = key => 'data:' + embedded[key].type.split(';', 1)[0] + ';base64,' + embedded[key].body;
  function cssSource(key) {
    let css = decoded.get(key).toString('utf8');
    if (/@import\b/i.test(css)) throw new Error('Portable styles must not use @import: ' + key);
    css = css.replace(/url\(\s*("[^"]*"|'[^']*'|[^)]*)\s*\)/gi, (whole, quoted) => {
      const value = quoted.trim().replace(/^(['"])([\s\S]*)\1$/, '$2');
      if (!value || value.startsWith('#') || /^data:/i.test(value)) return whole;
      return 'url("' + dataURI(assetPath(value, key)) + '")';
    });
    // A closing raw-text element must never terminate a generated style block.
    return css.replace(/<\/style/gi, match => '\\3C /' + match.slice(2));
  }

  const entry = decoded.get('/index.html').toString('utf8');
  let html = entry.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>|<link\b[^>]*>|<(?:img|source|video|audio|input)\b[^>]*>/gi, tag => {
    const attrs = attributes(tag.slice(0, tag.indexOf('>') + 1));
    if (/^<script\b/i.test(tag)) {
      if (!attrs.src) return tag;
      if ('async' in attrs || 'defer' in attrs || attrs.type === 'module') throw new Error('Portable runtime expects ordered classic scripts');
      const key = assetPath(attrs.src);
      return '<script data-portable-source="' + htmlAttribute(key) + '">\n' + inlineScript(decoded.get(key).toString('utf8')) + '\n</script>';
    }
    if (/^<link\b/i.test(tag) && attrs.rel?.toLowerCase() === 'stylesheet') {
      const key = assetPath(attrs.href || '');
      return '<style data-portable-source="' + htmlAttribute(key) + '"' + (attrs.media ? ' media="' + htmlAttribute(attrs.media) + '"' : '') + '>\n' + cssSource(key) + '\n</style>';
    }
    if ('srcset' in attrs) throw new Error('Portable entry must use explicit image sources');
    for (const name of /^<link\b/i.test(tag) ? ['href'] : ['src', 'poster']) {
      if (attrs[name] && !/^(?:data:|#)/i.test(attrs[name])) tag = replaceAttribute(tag, name, dataURI(assetPath(attrs[name])));
    }
    return tag;
  });
  const bootstrap = '<script id="ad-portable-assets" type="application/json">' + inlineJSON(embedded) + '</script>\n' +
    '<script id="ad-portable-runtime">(' + inlineScript(portableRuntime.toString()) + ')();</script>\n';
  const firstScript = html.search(/<script\b/i);
  if (firstScript < 0) throw new Error('Portable entry has no application scripts');
  html = html.slice(0, firstScript) + bootstrap + html.slice(firstScript);
  html = html.replace(/<head\b[^>]*>/i, head => head + '\n<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; font-src data:; connect-src \'none\'; object-src \'none\'; base-uri \'none\'; form-action \'none\'">');
  const output = path.join(path.resolve(root), 'dist', 'portable', '打开平台.html');
  await fs.mkdir(path.dirname(output), {recursive: true});
  await fs.writeFile(output, html, 'utf8');
  return {output, bytes: Buffer.byteLength(html), assetCount: Object.keys(embedded).length, sha256: digest(html)};
}
