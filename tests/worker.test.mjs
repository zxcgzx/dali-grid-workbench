import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {deflateRawSync} from 'node:zlib';
import {createWorker} from '../worker/index.js';

const SITE = 'https://ad.example.chatgpt.site';
const UPSTREAM = 'https://dali-grid-platform.onrender.com';
const encode = text => new TextEncoder().encode(text);
const reply = (value, status = 200) => new Response(JSON.stringify(value), {status, headers: {'Content-Type': 'application/json'}});
const post = (path = '/api/compile', body = {spec: {}}, headers = {}) => new Request(SITE + path, {method: 'POST', headers: {'Origin': SITE, 'Content-Type': 'application/json', ...headers}, body: JSON.stringify(body)});
const asset = text => ({type: 'application/json; charset=utf-8', hash: 'fixture-hash', body: Buffer.from(text).toString('base64')});

test('the current platform session and changed parameter model do not wait for a legacy backend session',async()=>{
  const catalog=fs.readFileSync(new URL('../app/data/file16-benchmark.json',import.meta.url),'utf8');
  const caseData=fs.readFileSync(new URL('../app/data/case905.json',import.meta.url),'utf8');let upstreamCalls=0;
  const worker=createWorker({assets:{'/data/file16-benchmark.json':asset(catalog),'/data/case905.json':asset(caseData)},fetchImpl:()=>{upstreamCalls++;throw Error('Legacy backend is unavailable');}});
  const session=await worker.fetch(new Request(SITE+'/api/session'));assert.equal(session.status,200);
  const info=await session.json();assert.equal(info.version,'1.0');assert.match(info.token,/^v1\./);assert.equal(session.headers.get('Cache-Control'),'no-store');
  const response=await worker.fetch(post('/api/analyze',{prompt:'将母线B3的有功负荷上调12%，保持现有模型结构不变。'},{'X-Platform-Token':info.token}));
  assert.equal(response.status,200);assert.equal((await response.json()).delta_pi[0].value,1.12);assert.equal(upstreamCalls,0);
  assert.equal((await worker.fetch(post('/api/analyze',{prompt:'将母线B3的有功负荷上调12%。'},{Origin:'https://other.invalid','X-Platform-Token':info.token}))).status,403);
});

test('all shipped questions have the current server-side analyze contract without contacting the legacy service',async()=>{
  const catalog=JSON.parse(fs.readFileSync(new URL('../app/data/file16-benchmark.json',import.meta.url),'utf8'));
  const caseData=JSON.parse(fs.readFileSync(new URL('../app/data/case905.json',import.meta.url),'utf8'));
  const worker=createWorker({assets:{'/data/file16-benchmark.json':asset(JSON.stringify(catalog)),'/data/case905.json':asset(JSON.stringify(caseData))},fetchImpl:()=>{throw Error('The old service must not parse shipped questions');}});
  for(const task of catalog.cases){
    const response=await worker.fetch(post('/api/analyze',{prompt:task.prompt}));assert.equal(response.status,200);
    const spec=await response.json();assert.equal(spec.level,task.level);assert.equal(spec.R.periods,1);assert.equal(spec.data_sha256,caseData.sha256);
    assert.deepEqual(spec,task.spec,'The Worker returns the original specification, not a synthetic result');
    assert.match(response.headers.get('X-Dali-Model-Contract'),/L-Bas/);
    spec.conditions.forEach(item=>{item.confirmed=true;});
    const compiled=await(await worker.fetch(post('/api/compile',{spec}))).json();
    assert.deepEqual(compiled,{...task.compiled,spec});
    const report=await(await worker.fetch(post('/api/validate',{spec}))).json();
    assert.equal(report.spec_hash,task.compiled.spec_hash);assert.equal(report.counts.block,0);assert.equal(report.solver_called,false);
    const stream=await worker.fetch(post('/api/model/stream',{spec}));
    const events=(await stream.text()).trim().split('\n').map(line=>JSON.parse(line));
    assert.deepEqual(events.map(event=>event.type),['started','analysis','compiled','complete']);
    assert.equal(events[2].data.spec_hash,compiled.spec_hash);assert.equal(events[2].data.spec.level,task.level);
  }
  const load=catalog.cases.find(item=>item.id==='BAS-LOAD'),withSpacing='  '+load.prompt.replaceAll('B3','B3 ')+ '  ';
  const spaced=await (await worker.fetch(post('/api/analyze',{prompt:withSpacing}))).json();
  assert.equal(spaced.level,'L-Bas');assert.equal(spaced.delta_pi[0].value,load.spec.delta_pi[0].value);assert.equal(spaced.prompt,withSpacing.trim());
  assert.equal((await worker.fetch(post('/api/analyze',{prompt:load.prompt},{Origin:'https://other.invalid'}))).status,403);
  const changed=structuredClone(load.spec);changed.delta_pi[0].value*=1.02;
  for(const path of ['/api/compile','/api/validate','/api/model/stream'])assert.equal((await worker.fetch(post(path,{spec:changed}))).status,422,'An edited task must not keep the original mathematical identity');
});

test('a changed load requirement uses the current parameter model instead of the legacy service or an old answer',async()=>{
  const catalog=JSON.parse(fs.readFileSync(new URL('../app/data/file16-benchmark.json',import.meta.url),'utf8'));
  const caseData=JSON.parse(fs.readFileSync(new URL('../app/data/case905.json',import.meta.url),'utf8'));
  const worker=createWorker({assets:{'/data/file16-benchmark.json':asset(JSON.stringify(catalog)),'/data/case905.json':asset(JSON.stringify(caseData))},fetchImpl:()=>{throw Error('Current parameter modeling must not reach the legacy service');}});
  const prompt=catalog.cases.find(item=>item.id==='BAS-LOAD').prompt.replace('10%','12%');
  const response=await worker.fetch(post('/api/analyze',{prompt}));assert.equal(response.status,200);
  const spec=await response.json();assert.equal(spec.level,'L-Bas');assert.equal(spec.R.periods,1);assert.equal(spec.benchmark,undefined);
  assert.equal(spec.delta_pi[0].value,1.12);assert.equal(spec.delta_pi[0].time_to,1);assert.equal(spec.result,undefined);
  spec.conditions.forEach(item=>{item.confirmed=true;});
  const baseline=catalog.cases.find(item=>item.id==='Q2').spec.R;for(const key of ['rate_zero_policy','b_convention'])spec.R[key]=baseline[key];
  const compiled=await(await worker.fetch(post('/api/compile',{spec}))).json();
  assert.equal(compiled.spec.level,'L-Bas');assert.equal(compiled.changes[0].after,caseData.buses.find(item=>item.id==='B3').raw.PD*1.12);
  assert.notEqual(compiled.spec_hash,catalog.cases.find(item=>item.id==='BAS-LOAD').compiled.spec_hash);
  assert.match(compiled.code,/model-spec\.json/);assert.equal(compiled.periods,undefined);
  const report=await(await worker.fetch(post('/api/validate',{spec}))).json();assert.equal(report.spec_hash,compiled.spec_hash);assert.equal(report.counts.block,0);
  const stream=await worker.fetch(post('/api/model/stream',{spec}));
  const events=(await stream.text()).trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(events.at(-1).data.spec_hash,compiled.spec_hash);assert.equal(events[2].data.spec.delta_pi[0].value,1.12);
});

test('unsupported structural modeling still uses its service boundary without dropping requested constraints',async()=>{
  const catalog=JSON.parse(fs.readFileSync(new URL('../app/data/file16-benchmark.json',import.meta.url),'utf8'));
  const caseData=JSON.parse(fs.readFileSync(new URL('../app/data/case905.json',import.meta.url),'utf8'));
  const seen=[];const worker=createWorker({assets:{'/data/file16-benchmark.json':asset(JSON.stringify(catalog)),'/data/case905.json':asset(JSON.stringify(caseData))},fetchImpl:async(url,options)=>{
    if(url.endsWith('/api/session'))return reply({token:'test-only-upstream-session'});
    seen.push(JSON.parse(new TextDecoder().decode(options.body)));return reply({error:'needs current model service'},422);
  }});
  const prompt='将母线B3的有功负荷上调12%；从OPF扩展为OTS，允许网状线路开断。';
  const response=await worker.fetch(post('/api/analyze',{prompt}));assert.equal(response.status,422);
  assert.deepEqual(seen,[{prompt}]);assert.equal((await response.json()).spec,undefined);
});

test('versioned data and static assets work without a backend connection', async () => {
  const worker = createWorker({assets: {'/data/case905.json': asset('{"case_id":"DALI905"}'), '/index.html': {...asset('<h1>A+D</h1>'), type: 'text/html; charset=utf-8'}}, fetchImpl: () => {throw Error('network must not be called');}});
  assert.equal((await (await worker.fetch(new Request(SITE + '/api/case'))).json()).case_id, 'DALI905');
  const page = await worker.fetch(new Request(SITE + '/'));
  assert.match(await page.text(), /A\+D/);
  assert.match(page.headers.get('Content-Security-Policy'), /connect-src 'self'/);
  const unchanged = await worker.fetch(new Request(SITE + '/', {headers: {'If-None-Match': '"fixture-hash"'}}));
  assert.equal(unchanged.status, 304);
});

test('compact UTF-8 assets preserve result bytes, API aliases and binary downloads', async () => {
  const text = JSON.stringify({title: '多时段运行优化', value: 29136.356776666024, lines: ['第一行\n第二行', '电压 0.9618466052']});
  const bytes = Buffer.from([0x50, 0x4b, 0, 0xff, 0x80, 0x7f]);
  const worker = createWorker({assets: {
    '/data/reference_result.json': {...asset(text), body: text, encoding: 'utf8'},
    '/assets/package.zip': {type: 'application/zip', hash: 'binary-hash', body: bytes.toString('base64')},
  }, fetchImpl: () => {throw Error('network must not be called');}});
  for (const route of ['/data/reference_result.json', '/api/archive/ACOTS']) {
    const response = await worker.fetch(new Request(SITE + route));
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), encode(text));
  }
  const binary = await worker.fetch(new Request(SITE + '/assets/package.zip'));
  assert.deepEqual(Buffer.from(await binary.arrayBuffer()), bytes);
  assert.equal(binary.headers.get('Content-Type'), 'application/zip');
});

test('ZIP downloads reconstruct exact headers and directory bytes around a shared compressed member', async () => {
  const data = Buffer.from(Array.from({length: 8192}, (_, i) => (i * 31 + Math.floor(i / 251)) & 255));
  const compressed = deflateRawSync(data), digest = bytes => createHash('sha256').update(bytes).digest('hex');
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  crc = (crc ^ 0xffffffff) >>> 0;
  function zip(name) {
    const filename = Buffer.from(name), local = Buffer.alloc(30 + filename.length), central = Buffer.alloc(46 + filename.length), end = Buffer.alloc(22);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(compressed.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(filename.length, 26); filename.copy(local, 30);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(compressed.length, 20); central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(filename.length, 28); filename.copy(central, 46);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
    end.writeUInt32LE(central.length, 12); end.writeUInt32LE(local.length + compressed.length, 16);
    const parts = [local, compressed, Buffer.concat([central, end])];
    return {parts, bytes: Buffer.concat(parts)};
  }
  const originals = {'/assets/first.zip': zip('first/model.mps'), '/assets/second.zip': zip('second/model.mps')};
  const binaryParts = {}, assets = {};
  for (const [name, original] of Object.entries(originals)) {
    assets[name] = {type: 'application/zip', hash: digest(original.bytes), encoding: 'segments', byteLength: original.bytes.length, parts: original.parts.map(part => {
      const id = digest(part); binaryParts[id] = part.toString('base64'); return id;
    })};
  }
  assert.equal(assets['/assets/first.zip'].parts[1], assets['/assets/second.zip'].parts[1]);
  assert.equal(Object.keys(binaryParts).length, 5);
  const worker = createWorker({assets, binaryParts, fetchImpl: () => {throw Error('network must not be called');}});
  for (const [name, original] of Object.entries(originals)) {
    const response = await worker.fetch(new Request(SITE + name));
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.deepEqual(bytes, original.bytes);
    assert.equal(response.headers.get('Content-Type'), 'application/zip');
    assert.equal(response.headers.get('ETag'), '"' + digest(original.bytes) + '"');
    bytes.fill(0);
    assert.deepEqual(Buffer.from(await (await worker.fetch(new Request(SITE + name))).arrayBuffer()), original.bytes);
    const head = await worker.fetch(new Request(SITE + name, {method: 'HEAD'}));
    assert.equal(head.status, 200); assert.equal((await head.arrayBuffer()).byteLength, 0);
    assert.equal((await worker.fetch(new Request(SITE + name, {headers: {'If-None-Match': response.headers.get('ETag')}}))).status, 304);
  }
});

test('incomplete binary segment metadata cannot return a truncated download', async () => {
  for (const fixture of [{parts: ['missing'], byteLength: 3}, {parts: ['part'], byteLength: 4}, {parts: ['part'], byteLength: 2}]) {
    const worker = createWorker({assets: {'/broken.zip': {type: 'application/zip', hash: 'fixture', encoding: 'segments', ...fixture}}, binaryParts: {part: Buffer.from([1, 2, 3]).toString('base64')}});
    await assert.rejects(worker.fetch(new Request(SITE + '/broken.zip')), /binary (?:part|asset length mismatch)/);
  }
});

test('cross-site and originless POST requests are rejected before network activity', async () => {
  let calls = 0;
  const worker = createWorker({fetchImpl: () => {calls++; throw Error('unreachable');}});
  assert.equal((await worker.fetch(post('/api/compile', {}, {'Origin': 'https://attacker.example'}))).status, 403);
  const request = post(); request.headers.delete('Origin');
  assert.equal((await worker.fetch(request)).status, 403);
  assert.equal(calls, 0);
});

test('invalid, empty, non-object, non-JSON and oversized bodies never reach upstream', async () => {
  let calls = 0;
  const worker = createWorker({fetchImpl: () => {calls++; throw Error('unreachable');}});
  assert.equal((await worker.fetch(post('/api/compile', {}, {'Content-Type': 'text/plain'}))).status, 415);
  assert.equal((await worker.fetch(post('/api/compile', [], {}))).status, 400);
  assert.equal((await worker.fetch(new Request(SITE + '/api/compile', {method: 'POST', headers: {Origin: SITE, 'Content-Type': 'application/json'}, body: '{bad'}))).status, 400);
  assert.equal((await worker.fetch(post('/api/model/stream', {}, {'Content-Length': '2000001'}))).status, 413);
  assert.equal((await worker.fetch(post('/api/compile', {text: 'x'.repeat(8000001)}))).status, 413);
  assert.equal(calls, 0);
});

test('only explicit API routes are admitted and source files are never served', async () => {
  let calls = 0;
  const worker = createWorker({fetchImpl: () => {calls++; throw Error('unreachable');}});
  for (const path of ['/api/unknown', '/server.py', '/data/source/905.zip', '/tests/worker.test.mjs']) assert.equal((await worker.fetch(new Request(SITE + path))).status, 404);
  assert.equal((await worker.fetch(post('/api/session'))).status, 404);
  assert.equal(calls, 0);
});

test('gateway fixes the upstream origin, keeps body data and does not forward ambient credentials', async () => {
  const calls = [];
  const worker = createWorker({fetchImpl: async (url, options) => {
    calls.push({url, options});
    return url.endsWith('/api/session') ? reply({token: 'upstream-token', version: '0.8.0'}) : reply({spec_hash: 'compiled'});
  }});
  const response = await worker.fetch(post('/api/compile', {spec: {case_id: 'DALI905'}}, {Cookie: 'private=session', Authorization: 'Bearer browser-secret', 'X-Platform-Token': 'untrusted-client-token'}));
  assert.equal((await response.json()).spec_hash, 'compiled');
  assert.deepEqual(calls.map(x => x.url), [UPSTREAM + '/api/session', UPSTREAM + '/api/compile']);
  const headers = calls[1].options.headers;
  assert.equal(headers.get('X-Platform-Token'), 'upstream-token');
  for (const name of ['Cookie', 'Authorization', 'Origin', 'Host', 'Sec-Fetch-Site']) assert.equal(headers.has(name), false);
  assert.equal(calls[1].options.redirect, 'manual');
  assert.equal(JSON.parse(new TextDecoder().decode(calls[1].options.body)).spec.case_id, 'DALI905');
});

test('an expired token is refreshed exactly once after a 403 and subsequent calls reuse it', async () => {
  let sessions = 0, compilations = 0;
  const tokens = [];
  const worker = createWorker({fetchImpl: async (url, options) => {
    if (url.endsWith('/api/session')) return reply({token: 'token-' + (++sessions)});
    compilations++; tokens.push(options.headers.get('X-Platform-Token'));
    return compilations === 1 ? reply({error: 'expired'}, 403) : reply({status: 'compiled'});
  }});
  const first = await worker.fetch(post()); assert.equal(first.status, 200); await first.text();
  const second = await worker.fetch(post()); assert.equal(second.status, 200); await second.text();
  assert.deepEqual(tokens, ['token-1', 'token-2', 'token-2']);
  assert.equal(sessions, 2);
});

test('a repeated 403 is preserved without an infinite retry loop', async () => {
  let sessions = 0, requests = 0;
  const worker = createWorker({fetchImpl: async url => url.endsWith('/api/session') ? reply({token: 't' + (++sessions)}) : (requests++, reply({error: 'host not allowed'}, 403))});
  const result = await worker.fetch(post('/api/proxy', {service: 'primary'}));
  assert.equal(result.status, 403);
  assert.equal((await result.json()).error, 'host not allowed');
  assert.equal(requests, 2); assert.equal(sessions, 2);
});

test('NDJSON chunks are delivered before the upstream completes', async () => {
  let input;
  const stream = new ReadableStream({start(controller) {input = controller; controller.enqueue(encode('{"type":"started"}\n'));}});
  const worker = createWorker({fetchImpl: async url => url.endsWith('/api/session') ? reply({token: 't'}) : new Response(stream, {headers: {'Content-Type': 'application/x-ndjson'}})});
  const response = await worker.fetch(post('/api/model/stream', {prompt: 'B3'}));
  const reader = response.body.getReader();
  const first = await reader.read();
  assert.equal(new TextDecoder().decode(first.value), '{"type":"started"}\n');
  input.enqueue(encode('{"type":"complete"}\n')); input.close();
  assert.equal(new TextDecoder().decode((await reader.read()).value), '{"type":"complete"}\n');
  assert.equal((await reader.read()).done, true);
  assert.equal(response.headers.get('X-Accel-Buffering'), 'no');
});

test('stopping the client cancels the upstream stream and its request signal', async () => {
  let signal, canceled = false;
  const stream = new ReadableStream({start(controller) {controller.enqueue(encode('{"type":"started"}\n'));}, cancel() {canceled = true;}});
  const worker = createWorker({fetchImpl: async (url, options) => {
    if (url.endsWith('/api/session')) return reply({token: 't'});
    signal = options.signal;
    return new Response(stream, {headers: {'Content-Type': 'application/x-ndjson'}});
  }});
  const response = await worker.fetch(post('/api/model/stream', {prompt: 'B3'}));
  const reader = response.body.getReader(); await reader.read(); await reader.cancel('user stopped');
  assert.equal(canceled, true); assert.equal(signal.aborted, true);
});

test('aborting the original browser request interrupts an in-flight stream', async () => {
  let canceled = false;
  const browser = new AbortController();
  const input = new ReadableStream({start(controller) {controller.enqueue(encode('{"type":"started"}\n'));}, cancel() {canceled = true;}});
  const worker = createWorker({fetchImpl: async url => url.endsWith('/api/session') ? reply({token: 't'}) : new Response(input, {headers: {'Content-Type': 'application/x-ndjson'}})});
  const request = new Request(post('/api/model/stream', {prompt: 'B3'}), {signal: browser.signal});
  const response = await worker.fetch(request);
  const reader = response.body.getReader(); await reader.read();
  browser.abort();
  await assert.rejects(reader.read(), error => error.name === 'AbortError');
  assert.equal(canceled, true);
});

test('backend errors and the external-only solve boundary remain truthful', async () => {
  const worker = createWorker({fetchImpl: async url => url.endsWith('/api/session') ? reply({token: 't'}) : reply({error: '求解通过独立黑盒服务提交'}, 501)});
  const result = await worker.fetch(post('/api/solve'));
  assert.equal(result.status, 501); assert.match((await result.json()).error, /独立黑盒/);
});

test('cold-start HTML is converted to a clear availability error', async () => {
  const worker = createWorker({fetchImpl: async () => new Response('<html>Starting</html>', {status: 200, headers: {'Content-Type': 'text/html'}})});
  const result = await worker.fetch(new Request(SITE + '/api/session'));
  assert.equal(result.status, 503); assert.match((await result.json()).error, /启动/);
});

test('backend timeout returns a clear 504 and aborts the upstream', async () => {
  let signal;
  const worker = createWorker({timeoutMs: 20, fetchImpl: (url, options) => new Promise((resolve, reject) => {
    signal = options.signal; signal.addEventListener('abort', () => reject(signal.reason), {once: true});
  })});
  const result = await worker.fetch(new Request(SITE + '/api/session'));
  assert.equal(result.status, 504); assert.equal(signal.aborted, true); assert.match((await result.json()).error, /超时/);
});

test('session failure diagnostics retain safe metadata without leaking credentials', async () => {
  const credential = 'do-not-expose-this-private-value';
  const worker = createWorker({fetchImpl: async () => new Response(JSON.stringify({
    error: 'Too many requests; api_key=' + credential,
    token: credential, credentials: {password: credential}, headers: {Authorization: 'Bearer ' + credential},
  }), {status: 429, headers: {'Content-Type': 'application/json; charset=utf-8', 'Server': 'cloudflare', 'Retry-After': '30'}})});
  const result = await worker.fetch(new Request(SITE + '/api/session'));
  assert.equal(result.status, 429);
  assert.equal(result.headers.get('Retry-After'), '30');
  const raw = await result.text(), value = JSON.parse(raw);
  assert.equal(value.service_error.upstream_status, 429);
  assert.equal(value.service_error.server, 'cloudflare');
  assert.equal(value.service_error.retry_after, '30');
  assert.equal(value.service_error.error, '[sensitive diagnostic text omitted]');
  assert.equal(raw.includes(credential), false);
  for (const key of ['token', 'credentials', 'headers']) assert.equal(key in value.service_error, false);
});

test('429 cooldown rejects further upstream work until its retry time while bundled data stay available', async () => {
  let time = Date.parse('2026-11-30T09:00:00Z'), calls = 0;
  const worker = createWorker({now: () => time, assets: {'/data/case905.json': asset('{"case_id":"DALI905"}')}, fetchImpl: async () => {
    calls++;
    return calls === 1 ? new Response('{"error":"rate limited"}', {status: 429, headers: {'Content-Type': 'application/json', 'Retry-After': '30'}}) : reply({token: 'recovered-session'});
  }});
  const first = await worker.fetch(new Request(SITE + '/api/session'));
  assert.equal(first.status, 429); assert.match((await first.json()).error, /请求受限/);
  time += 12500;
  const blocked = await worker.fetch(post('/api/model/stream', {prompt: 'B3'}));
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('Retry-After'), '18');
  const details = (await blocked.json()).service_error;
  assert.equal(details.cooldown, true); assert.equal(details.retry_source, 'upstream');
  assert.equal(details.retry_after, '18'); assert.equal(calls, 1);
  const local = await worker.fetch(new Request(SITE + '/api/case'));
  assert.equal(local.status, 200); assert.equal((await local.json()).case_id, 'DALI905');
  assert.equal(calls, 1);
  time += 17500;
  const recovered = await worker.fetch(new Request(SITE + '/api/session'));
  assert.equal(recovered.status, 200); assert.equal((await recovered.json()).token, 'recovered-session');
  assert.equal(calls, 2);
});

test('stream and JSON request throttling preserve their status and Retry-After with safe diagnostics', async () => {
  for (const path of ['/api/model/stream', '/api/compile']) for (const type of ['application/json', 'text/html']) {
    let calls = 0;
    const worker = createWorker({fetchImpl: async url => {
      calls++;
      if (url.endsWith('/api/session')) return reply({token: 't'});
      const body = type === 'text/html' ? '<title>Rate limited</title><p>Not a model result</p>' : '{"error":"Too many requests","token":"must-not-leak"}';
      return new Response(body, {status: 429, headers: {'Content-Type': type, 'Retry-After': '12'}});
    }});
    const response = await worker.fetch(post(path));
    assert.equal(response.status, 429); assert.equal(response.headers.get('Retry-After'), '12');
    const raw = await response.text(), value = JSON.parse(raw);
    assert.match(value.error, /请求受限/); assert.equal(value.service_error.stage, 'request');
    assert.equal(value.service_error.upstream_status, 429); assert.equal(value.service_error.retry_source, 'upstream');
    assert.equal(raw.includes('must-not-leak'), false);
    const blocked = await worker.fetch(post('/api/analyze', {prompt: 'B3'}));
    assert.equal(blocked.status, 429); await blocked.text();
    assert.equal(calls, 2);
  }
});

test('valid HTTP-date hints are retained and cooldown uses their absolute time', async () => {
  let time = Date.parse('2026-11-30T09:00:00Z'), calls = 0;
  const retry = new Date(time + 60000).toUTCString();
  const worker = createWorker({now: () => time, fetchImpl: async () => {
    calls++;
    return calls === 1 ? new Response('<title>Busy</title>', {status: 429, headers: {'Content-Type': 'text/html', 'Retry-After': retry}}) : reply({token: 't'});
  }});
  const first = await worker.fetch(new Request(SITE + '/api/session'));
  assert.equal(first.headers.get('Retry-After'), retry); assert.equal((await first.json()).service_error.retry_after, retry);
  time += 45000;
  const blocked = await worker.fetch(new Request(SITE + '/api/session'));
  assert.equal(blocked.headers.get('Retry-After'), '15'); await blocked.text(); assert.equal(calls, 1);
  time += 15000;
  const ready = await worker.fetch(new Request(SITE + '/api/session'));
  assert.equal(ready.status, 200); await ready.text(); assert.equal(calls, 2);
});

test('missing or malformed retry hints use an explicit gateway pause rather than an upstream recovery claim', async () => {
  for (const hint of [null, '-1', '1.5', 'tomorrow', 'Mon, 32 Nov 2026 09:00:00 GMT', '1000000000']) {
    let calls = 0;
    const worker = createWorker({fetchImpl: async () => {
      calls++;
      return new Response('{"error":"limited"}', {status: 429, headers: {'Content-Type': 'application/json', ...(hint === null ? {} : {'Retry-After': hint})}});
    }});
    const response = await worker.fetch(new Request(SITE + '/api/session'));
    assert.equal(response.headers.get('Retry-After'), '30');
    const value = await response.json();
    assert.equal(value.service_error.retry_source, 'gateway');
    assert.equal(value.service_error.retry_after, '30');
    const blocked = await worker.fetch(new Request(SITE + '/api/session'));
    assert.equal(blocked.status, 429); await blocked.text(); assert.equal(calls, 1);
  }
});

test('zero or elapsed upstream retry times do not force a new 30-second cooldown', async () => {
  const time = Date.parse('2026-11-30T09:00:00Z');
  for (const hint of ['0', new Date(time - 1000).toUTCString()]) {
    let calls = 0;
    const worker = createWorker({now: () => time, fetchImpl: async () => {
      calls++;
      return calls === 1 ? new Response('{}', {status: 429, headers: {'Content-Type': 'application/json', 'Retry-After': hint}}) : reply({token: 'ready'});
    }});
    const first = await worker.fetch(new Request(SITE + '/api/session'));
    assert.equal(first.headers.get('Retry-After'), hint); await first.text();
    const next = await worker.fetch(new Request(SITE + '/api/session'));
    assert.equal(next.status, 200); await next.text(); assert.equal(calls, 2);
  }
});

test('503 and upstream 504 are distinct from throttling and retain valid retry hints', async () => {
  const retryDate = 'Mon, 30 Nov 2026 09:01:00 GMT';
  for (const [status, type, hint, expected] of [[503, 'text/html', retryDate, /不可用/], [503, 'application/json', '15', /不可用/], [504, 'application/json', '5', /超时/]]) {
    const worker = createWorker({fetchImpl: async url => url.endsWith('/api/session') ? reply({token: 't'}) : new Response(type === 'text/html' ? '<title>Starting</title>' : '{"error":"unavailable"}', {status, headers: {'Content-Type': type, 'Retry-After': hint}})});
    const response = await worker.fetch(post('/api/model/stream'));
    assert.equal(response.status, status); assert.equal(response.headers.get('Retry-After'), hint);
    const value = await response.json(); assert.match(value.error, expected);
    assert.equal(value.service_error.upstream_status, status);
    assert.equal(value.service_error.cooldown, undefined);
  }
});

test('a slow upstream error body still obeys the request timeout and is canceled', async () => {
  let canceled = false;
  const body = new ReadableStream({start(controller) {controller.enqueue(encode('<title>Starting'))}, cancel() {canceled = true;}});
  const worker = createWorker({timeoutMs: 20, fetchImpl: async () => new Response(body, {status: 503, headers: {'Content-Type': 'text/html', 'Retry-After': '15'}})});
  const response = await worker.fetch(new Request(SITE + '/api/session'));
  assert.equal(response.status, 504); assert.match((await response.json()).error, /超时/);
  assert.equal(canceled, true);
});

test('client cancellation interrupts error diagnostics while retaining an already-received throttle limit', async () => {
  let entered, canceled = false, calls = 0, time = Date.parse('2026-11-30T09:00:00Z');
  const started = new Promise(resolve => {entered = resolve;});
  const body = new ReadableStream({start(controller) {controller.enqueue(encode('{"error":'))}, cancel() {canceled = true;}});
  const worker = createWorker({now: () => time, fetchImpl: async () => {
    calls++;
    if (calls > 1) return reply({token: 'ready'});
    entered(); return new Response(body, {status: 429, headers: {'Content-Type': 'application/json', 'Retry-After': '30'}});
  }});
  const controller = new AbortController();
  const pending = worker.fetch(new Request(SITE + '/api/session', {signal: controller.signal}));
  await started; controller.abort();
  const response = await pending;
  assert.equal(response.status, 499); assert.match((await response.json()).error, /取消/);
  assert.equal(canceled, true);
  const blocked = await worker.fetch(new Request(SITE + '/api/session'));
  assert.equal(blocked.status, 429); assert.equal(blocked.headers.get('Retry-After'), '30'); await blocked.text();
  assert.equal(calls, 1);
  time += 30000;
  const next = await worker.fetch(new Request(SITE + '/api/session'));
  assert.equal(next.status, 200); await next.text(); assert.equal(calls, 2);
});
