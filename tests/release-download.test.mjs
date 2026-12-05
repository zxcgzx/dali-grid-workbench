import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {handleReleaseRequest} from '../worker/release-download.js';

const ORIGIN = 'https://release.example.chatgpt.site';
const FILE = 'Dali-Grid-V1.0.zip';
const OBJECT_KEY = 'releases/V1.0/' + FILE;
const TOKEN = 'test-upload-only-secret-not-for-downloads';
const DOWNLOAD_KEY = '6b'.repeat(32);
const COMMIT = 'c5'.repeat(20);
const DOWNLOAD_PATH = '/downloads/' + DOWNLOAD_KEY + '/';
const BYTES = Buffer.from(Array.from({length: 8197}, (_, index) => index < 4 ? [0x50, 0x4b, 3, 4][index] : (index * 37 + (index >>> 5)) & 255));
const sha256 = value => createHash('sha256').update(value).digest('hex');

function streamed(bytes) {
  let at = 0;
  return new ReadableStream({pull(controller) {
    if (at === bytes.length) {controller.close(); return;}
    const end = Math.min(bytes.length, at + 137);
    controller.enqueue(new Uint8Array(bytes.subarray(at, end))); at = end;
  }});
}

/** A byte-owning R2 stand-in: put verifies the digest before committing an object. */
function storage() {
  let stored = null;
  const calls = {put: [], head: [], get: [], bodies: []};
  const metadata = () => stored && ({
    key: OBJECT_KEY, size: stored.bytes.length, httpEtag: '"' + stored.digest + '"',
    uploaded: new Date('2026-12-02T12:00:00Z'), customMetadata: {...stored.customMetadata},
    httpMetadata: {...stored.httpMetadata},
    writeHttpMetadata(headers) {
      if (stored.httpMetadata.contentType) headers.set('Content-Type', stored.httpMetadata.contentType);
      if (stored.httpMetadata.contentDisposition) headers.set('Content-Disposition', stored.httpMetadata.contentDisposition);
    },
  });
  const bucket = {
    async put(key, body, options = {}) {
      assert.equal(key, OBJECT_KEY);
      calls.put.push({key, body, options});
      assert.ok(body instanceof ReadableStream, 'The upload must pass a stream to R2');
      const reader = body.getReader(), chunks = [];
      for (;;) {const chunk = await reader.read(); if (chunk.done) break; chunks.push(Buffer.from(chunk.value));}
      const bytes = Buffer.concat(chunks), digest = sha256(bytes);
      const supplied = typeof options.sha256 === 'string' ? options.sha256.toLowerCase() : Buffer.from(options.sha256 || []).toString('hex');
      if (digest !== supplied) throw Error('R2 checksum mismatch');
      stored = {bytes, digest, customMetadata: {...options.customMetadata}, httpMetadata: {...options.httpMetadata}};
      return metadata();
    },
    async head(key) {assert.equal(key, OBJECT_KEY); calls.head.push(key); return metadata();},
    async get(key, options = {}) {
      assert.equal(key, OBJECT_KEY); calls.get.push({key, options});
      if (!stored) return null;
      let offset = 0, length = stored.bytes.length;
      if (options.range) {
        const range = options.range;
        assert.ok(!(range instanceof Headers), 'The handler validates the one accepted HTTP range before querying R2');
        if (range.suffix !== undefined) {length = Math.min(range.suffix, length); offset = stored.bytes.length - length;}
        else {offset = range.offset || 0; length = Math.min(range.length ?? (stored.bytes.length - offset), stored.bytes.length - offset);}
        if (offset >= stored.bytes.length || length <= 0) throw Error('Range not satisfiable (10039)');
      }
      const body = streamed(stored.bytes.subarray(offset, offset + length)); calls.bodies.push(body);
      return {...metadata(), body, range: {offset, length}};
    },
  };
  return {bucket, calls, bytes: () => stored?.bytes, metadata};
}

function environment(store = storage()) {
  return {store, env: {RELEASES_BUCKET: store.bucket, RELEASE_UPLOAD_TOKEN: TOKEN, RELEASE_DOWNLOAD_KEY: DOWNLOAD_KEY}};
}

function upload({headers = {}, body = streamed(BYTES), deleteHeaders = []} = {}) {
  const request = new Request(ORIGIN + '/api/releases/v1.0', {method: 'PUT', duplex: 'half', body,
    headers: {'Authorization': 'Bearer ' + TOKEN, 'Content-Type': 'application/zip', 'Content-Length': String(BYTES.length), 'X-Release-SHA256': sha256(BYTES), 'X-Release-Commit': COMMIT, ...headers}});
  deleteHeaders.forEach(name => request.headers.delete(name));
  return request;
}

const download = (path = FILE, options = {}) => new Request(ORIGIN + DOWNLOAD_PATH + path, options);
async function seeded() {const e = environment(); assert.equal((await handleReleaseRequest(upload(), e.env)).status, 201); return e;}
function privateHeaders(response) {
  assert.match(response.headers.get('Cache-Control') || '', /private/);
  assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer');
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.match(response.headers.get('X-Robots-Tag') || '', /noindex/);
}

test('unrelated paths stay unhandled and never enumerate or read release objects', async () => {
  const {env, store} = environment();
  for (const path of ['/', '/api/compile', '/api/releases', '/api/releases/v1.1', '/downloads/', '/source.zip']) {
    assert.equal(await handleReleaseRequest(new Request(ORIGIN + path), env), null, path);
  }
  assert.equal(store.calls.put.length + store.calls.head.length + store.calls.get.length, 0);
});

test('missing or incorrect upload authorization cannot touch storage or disclose credentials', async () => {
  const {env, store} = environment();
  for (const authorization of [null, 'Bearer wrong', 'Basic ' + TOKEN, 'Bearer ' + DOWNLOAD_KEY]) {
    const request = upload();
    if (authorization === null) request.headers.delete('Authorization'); else request.headers.set('Authorization', authorization);
    const response = await handleReleaseRequest(request, env);
    assert.equal(response.status, 401); privateHeaders(response);
    const text = await response.text(); assert.ok(!text.includes(TOKEN) && !text.includes(DOWNLOAD_KEY));
  }
  assert.equal(store.calls.put.length + store.calls.head.length + store.calls.get.length, 0);
});

test('upload validates byte length, type and provenance before reading the body', async () => {
  const {env, store} = environment();
  const invalid = [
    [upload({deleteHeaders: ['Content-Length']}), 411],
    ...['0', '-1', '+1', '1.5', '1e5', 'invalid'].map(value => [upload({headers: {'Content-Length': value}}), 400]),
    [upload({headers: {'Content-Length': '100000001'}}), 413],
    [upload({headers: {'Content-Type': 'text/plain'}}), 415],
    [upload({deleteHeaders: ['X-Release-SHA256']}), 400],
    [upload({headers: {'X-Release-SHA256': 'x'.repeat(64)}}), 400],
    [upload({headers: {'X-Release-SHA256': 'a'.repeat(63)}}), 400],
    [upload({deleteHeaders: ['X-Release-Commit']}), 400],
    [upload({headers: {'X-Release-Commit': 'main'}}), 400],
  ];
  for (const [request, status] of invalid) {const response = await handleReleaseRequest(request, env); assert.equal(response.status, status); assert.equal(request.bodyUsed, false);}
  assert.equal(store.calls.put.length, 0);
});

test('authorized upload streams exact bytes, validates SHA-256 and records bounded provenance', async () => {
  const {env, store} = environment(), request = upload(), originalBody = request.body;
  for (const method of ['arrayBuffer', 'text', 'json', 'formData', 'blob', 'clone']) request[method] = () => {throw Error('Do not buffer or clone the ZIP request');};
  const response = await handleReleaseRequest(request, env);
  assert.equal(response.status, 201); privateHeaders(response);
  assert.equal(store.calls.put.length, 1); assert.equal(store.calls.put[0].body, originalBody);
  assert.deepEqual(store.bytes(), BYTES);
  assert.equal(store.calls.put[0].options.sha256, sha256(BYTES));
  assert.deepEqual(store.calls.put[0].options.customMetadata, {sha256: sha256(BYTES), source_commit: COMMIT, size_bytes: String(BYTES.length), version: 'V1.0', filename: FILE});
  assert.deepEqual(await response.json(), {name: FILE, version: 'V1.0', size_bytes: BYTES.length, sha256: sha256(BYTES), source_commit: COMMIT});
});

test('a mismatched checksum is rejected without a committed object or false success', async () => {
  const {env, store} = environment();
  const response = await handleReleaseRequest(upload({headers: {'X-Release-SHA256': '0'.repeat(64)}}), env);
  assert.equal(response.status, 422); assert.equal(store.calls.put.length, 1); assert.equal(store.bytes(), undefined);
  assert.ok(!(await response.text()).includes('R2 checksum mismatch'));
});

test('a storage failure is bounded and does not echo private provider diagnostics', async () => {
  const {env} = environment();
  const privateDiagnostic = 'unavailable; private-provider-value=' + TOKEN;
  env.RELEASES_BUCKET.put = async () => {throw Error(privateDiagnostic);};
  const response = await handleReleaseRequest(upload(), env);
  assert.equal(response.status, 502); assert.ok(!(await response.text()).includes(privateDiagnostic));
});

test('a returned object length mismatch cannot report successful publication', async () => {
  const {env, store} = environment(), put = env.RELEASES_BUCKET.put.bind(env.RELEASES_BUCKET);
  env.RELEASES_BUCKET.put = async (...args) => ({...await put(...args), size: BYTES.length - 1});
  const response = await handleReleaseRequest(upload(), env);
  assert.equal(response.status, 422); assert.equal(store.calls.put.length, 1);
});

test('missing bucket fails closed for an authorized transfer', async () => {
  const {env} = environment(); delete env.RELEASES_BUCKET;
  assert.equal((await handleReleaseRequest(upload(), env)).status, 503);
  assert.equal((await handleReleaseRequest(download(), env)).status, 503);
});

test('missing release credentials cannot turn a transfer route into anonymous access', async () => {
  const {env, store} = environment(); delete env.RELEASE_UPLOAD_TOKEN;
  const response = await handleReleaseRequest(upload({headers: {Authorization: 'Bearer undefined'}}), env);
  assert.ok(response.status >= 400); delete env.RELEASE_DOWNLOAD_KEY;
  assert.equal((await handleReleaseRequest(download(), env)).status, 404);
  assert.equal(store.calls.put.length + store.calls.head.length + store.calls.get.length, 0);
});

test('download capability is required, cannot be replaced by upload token, and is never listed', async () => {
  const {env, store} = await seeded();
  for (const key of ['0'.repeat(64), TOKEN, DOWNLOAD_KEY.slice(0, -1), 'invalid']) {
    for (const file of ['', FILE]) {
      const response = await handleReleaseRequest(new Request(ORIGIN + '/downloads/' + key + '/' + file), env);
      assert.equal(response.status, 404); privateHeaders(response);
      const text = await response.text(); assert.ok(!text.includes(DOWNLOAD_KEY) && !text.includes(TOKEN));
    }
  }
  assert.equal(store.calls.head.length + store.calls.get.length, 0);
});

test('an unpublished object returns 404 through both approved download routes', async () => {
  const {env} = environment();
  for (const path of ['', FILE]) assert.equal((await handleReleaseRequest(download(path), env)).status, 404);
});

test('full download preserves binary bytes and streams the object body without buffering', async () => {
  const {env, store} = await seeded(), response = await handleReleaseRequest(download(), env);
  assert.equal(response.status, 200); privateHeaders(response);
  assert.equal(response.headers.get('Content-Type'), 'application/zip');
  assert.equal(response.headers.get('Content-Length'), String(BYTES.length));
  assert.equal(response.headers.get('Accept-Ranges'), 'bytes');
  assert.match(response.headers.get('Content-Disposition'), /^attachment;.*filename="Dali-Grid-V1\.0\.zip"/);
  assert.equal(response.body, store.calls.bodies.at(-1));
  assert.equal(store.calls.get.at(-1).options.onlyIf.get('If-Match'), store.metadata().httpEtag);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), BYTES);
  assert.equal(response.headers.get('Content-Range'), null);
});

test('HEAD download exposes exact headers but never reads an object body', async () => {
  const {env, store} = await seeded(), response = await handleReleaseRequest(download(FILE, {method: 'HEAD'}), env);
  assert.equal(response.status, 200); assert.equal(response.headers.get('Content-Length'), String(BYTES.length));
  assert.equal((await response.arrayBuffer()).byteLength, 0); assert.equal(store.calls.get.length, 0); assert.equal(store.calls.head.length, 1);
  privateHeaders(response);
});

test('single range downloads support bounded, open-ended, suffix and clamped reads byte for byte', async () => {
  const {env} = await seeded();
  for (const [range, start, end] of [
    ['bytes=4-9', 4, 9], ['bytes=8190-', 8190, BYTES.length - 1], ['bytes=-8', BYTES.length - 8, BYTES.length - 1],
    ['bytes=8190-999999', 8190, BYTES.length - 1], ['bytes=-999999', 0, BYTES.length - 1],
  ]) {
    const response = await handleReleaseRequest(download(FILE, {headers: {Range: range}}), env);
    assert.equal(response.status, 206, range); assert.equal(response.headers.get('Content-Range'), `bytes ${start}-${end}/${BYTES.length}`);
    assert.equal(response.headers.get('Content-Length'), String(end - start + 1)); assert.equal(response.headers.get('Accept-Ranges'), 'bytes');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), BYTES.subarray(start, end + 1)); privateHeaders(response);
  }
});

test('invalid, multiple and impossible ranges return 416 without fetching object bytes', async () => {
  const {env, store} = await seeded();
  for (const range of ['bytes=foo', 'items=0-4', 'bytes=8-2', 'bytes=-0', 'bytes=0-1,4-5', 'bytes=8197-', 'bytes=999999-1000000']) {
    const response = await handleReleaseRequest(download(FILE, {headers: {Range: range}}), env);
    assert.equal(response.status, 416, range); assert.equal(response.headers.get('Content-Range'), 'bytes */' + BYTES.length); privateHeaders(response);
  }
  assert.equal(store.calls.get.length, 0);
});

test('If-Range only resumes a matching object and otherwise restarts the complete download', async () => {
  const {env, store} = await seeded();
  const resumed = await handleReleaseRequest(download(FILE, {headers: {Range: 'bytes=100-199', 'If-Range': store.metadata().httpEtag}}), env);
  assert.equal(resumed.status, 206); assert.deepEqual(Buffer.from(await resumed.arrayBuffer()), BYTES.subarray(100, 200));
  const restarted = await handleReleaseRequest(download(FILE, {headers: {Range: 'bytes=100-199', 'If-Range': '"outdated-release"'}}), env);
  assert.equal(restarted.status, 200); assert.equal(restarted.headers.get('Content-Range'), null);
  assert.deepEqual(Buffer.from(await restarted.arrayBuffer()), BYTES);
});

test('a replaced object between HEAD and GET cannot combine old metadata with new bytes', async () => {
  const {env, store} = await seeded();
  env.RELEASES_BUCKET.get = async () => store.metadata();
  const response = await handleReleaseRequest(download(), env);
  assert.equal(response.status, 409); privateHeaders(response);
});

test('the Chinese download page has a normal relative link, filename, size and digest with no third-party requests', async () => {
  const {env, store} = await seeded(), response = await handleReleaseRequest(download(''), env), html = await response.text();
  assert.equal(response.status, 200); privateHeaders(response); assert.match(response.headers.get('Content-Type'), /^text\/html/);
  assert.match(html, /下载/); assert.ok(html.includes(FILE)); assert.ok(html.includes(sha256(BYTES)));
  assert.match(html, /(?:[0-9.,]+\s*(?:B|KB|MB|GB|KiB|MiB|GiB)|8197)/);
  assert.match(html, /<a\b[^>]*href=(["'])(?:\.\/)?Dali-Grid-V1\.0\.zip\1/);
  const robots = [...html.matchAll(/<meta\b[^>]*>/gi)].map(match => match[0]).find(tag => /name=["']robots["']/i.test(tag));
  assert.ok(robots); assert.match(robots, /content=["'][^"']*noindex/);
  assert.doesNotMatch(html, /(?:href|src)=["'](?:https?:)?\/\//i);
  assert.ok(!html.includes(TOKEN) && !html.includes(DOWNLOAD_KEY));
  assert.equal(store.calls.get.length, 0, 'The landing page uses metadata only');
});

test('HEAD on the download page returns HTML headers and no body', async () => {
  const {env, store} = await seeded(), response = await handleReleaseRequest(download('', {method: 'HEAD'}), env);
  assert.equal(response.status, 200); assert.match(response.headers.get('Content-Type'), /^text\/html/);
  assert.equal((await response.arrayBuffer()).byteLength, 0); assert.equal(store.calls.get.length, 0); privateHeaders(response);
});
