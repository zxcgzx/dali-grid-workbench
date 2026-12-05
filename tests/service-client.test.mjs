/** Shared service-error and portable-request behavior; no browser or remote service. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import test from 'node:test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const clone = value => JSON.parse(JSON.stringify(value));
const generated = spawnSync(process.env.PYTHON || 'python3', ['-c',
  "import engine,json; print(json.dumps({'case':{'sha256':engine.CASE['sha256']},'spec':engine.analyze(engine.SCENARIOS[2]['prompt'])},ensure_ascii=False))"
], {cwd: path.join(root, 'app'), encoding: 'utf8', maxBuffer: 1024 * 1024});
assert.equal(generated.status, 0, generated.stderr);
const fixture = JSON.parse(generated.stdout);

function harness(fetchImpl = async () => Response.json({ok: true})) {
  const requests = [], downloads = [], storage = new Map(), timers = new Map();
  const epoch = Date.UTC(2026, 10, 30, 12);
  let now = 0, timerId = 0;
  class ClockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [epoch + now])); }
    static now() { return epoch + now; }
  }
  const clock = {
    get now() { return epoch + now; },
    advance(milliseconds) {
      const until = now + milliseconds;
      let steps = 0;
      while ([...timers.values()].some(item => item.at <= until)) {
        assert.ok(++steps < 1000, 'timer loop must terminate');
        const [id, timer] = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
        timers.delete(id); now = timer.at; timer.fn();
      }
      now = until;
    }
  };
  const scope = vm.createContext({
    Date: ClockDate, console, Response, Headers, AbortController, DOMException, URL, Blob, TextDecoder, TextEncoder,
    fetch: async (url, options = {}) => {
      requests.push({url: String(url), options});
      return fetchImpl(String(url), options);
    },
    localStorage: {getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key)},
    document: {addEventListener() {}, querySelector() { return null; }, getElementById() { return null; }, documentElement: {style: {setProperty() {}}}},
    setTimeout(fn, delay) { const id = ++timerId; timers.set(id, {at: now + Math.max(0, Number(delay) || 0), fn}); return id; },
    clearTimeout(id) { timers.delete(id); },
    navigator: {}, scrollTo() {}
  });
  scope.window = scope;
  vm.runInContext(fs.readFileSync(path.join(root, 'app/state.js'), 'utf8'), scope, {filename: 'state.js'});
  const P = scope.PA;
  P.case = clone(fixture.case);
  P.download = (name, value, mime) => downloads.push({name, value: clone(value), mime});
  P.toast = () => {};
  for (const name of ['service-client.js', 'request-transfer.js']) {
    vm.runInContext(fs.readFileSync(path.join(root, 'app', name), 'utf8'), scope, {filename: name});
  }
  return {P, requests, downloads, storage, clock};
}

const fileFor = value => {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return {name: 'modeling-request.json', size: Buffer.byteLength(text), text: async () => text};
};

test('429 blocks further API work until Retry-After expires and never retries automatically', async () => {
  let limited = true;
  const env = harness(async url => {
    if (url === '/api/session') return limited
      ? Response.json({error: '建模服务请求受限'}, {status: 429, headers: {'Retry-After': '7'}})
      : Response.json({token: 'test-only-session'});
    return Response.json({compiled: true});
  });
  await assert.rejects(env.P.api('/api/compile', {spec: {}}), error => error.status === 429);
  assert.equal(env.P.service.snapshot().remainingSeconds, 7);
  assert.equal(env.requests.length, 1);
  await assert.rejects(env.P.api('/api/compile', {spec: {}}));
  assert.equal(env.requests.length, 1, 'cooldown must prevent session and model calls');
  env.clock.advance(6999);
  assert.throws(() => env.P.service.assertAvailable());
  env.clock.advance(1);
  assert.doesNotThrow(() => env.P.service.assertAvailable());
  assert.equal(env.requests.length, 1, 'expiry must not cause an automatic request');
  limited = false;
  assert.deepEqual(clone(await env.P.api('/api/compile', {spec: {}})), {compiled: true});
  assert.equal(env.requests.length, 3);
  const headers = new Headers(env.requests.at(-1).options.headers);
  assert.equal(headers.get('X-Platform-Token'), 'test-only-session');
  assert.equal(env.storage.size, 0, 'service credentials must not enter persistent storage');
});

test('Retry-After supports HTTP dates, preserves long waits and rejects malformed values', async () => {
  for (const [value, seconds] of [['12', 12], ['86401', 86401], ['tomorrow', 30], ['-1', 30], ['1.5', 30],
    ['Tue, 30 Nov 2026 12:01:00 GMT', 30], ['Mon, 31 Feb 2026 12:00:00 GMT', 30]]) {
    const {P} = harness();
    const error = await P.service.errorFromResponse(Response.json({error: '请求受限'}, {status: 429, headers: {'Retry-After': value}}));
    assert.equal(error.status, 429);
    assert.equal(P.service.snapshot().remainingSeconds, seconds, value);
  }
  const {P, clock} = harness();
  const when = new Date(clock.now + 13000).toUTCString();
  await P.service.errorFromResponse(Response.json({error: '请求受限'}, {status: 429, headers: {'Retry-After': when}}));
  assert.equal(P.service.snapshot().remainingSeconds, 13);
  clock.advance(13000);
  assert.doesNotThrow(() => P.service.assertAvailable());
});

test('later rate-limit errors cannot shorten an already established retry boundary', async () => {
  const {P, clock} = harness();
  const first = await P.service.errorFromResponse(Response.json({error: '请求受限'}, {status: 429, headers: {'Retry-After': '120'}}));
  clock.advance(1000);
  const next = await P.service.errorFromResponse(Response.json({error: '请求受限'}, {status: 429}));
  assert.equal(next.retryAt, first.retryAt);
  assert.equal(next.retryAfterSeconds, 119);
  assert.equal(P.service.snapshot().remainingSeconds, 119);
  assert.equal(P.service.snapshot().retrySource, 'upstream');
});

test('aborted diagnostics preserve an already received429 retry boundary and propagate cancellation', async () => {
  const {P} = harness();
  const response = new Response(new ReadableStream({start(controller) {
    controller.error(new DOMException('Canceled during error body', 'AbortError'));
  }}), {status: 429, headers: {'Content-Type': 'application/json', 'Retry-After': '9'}});
  await assert.rejects(P.service.errorFromResponse(response), error => error.name === 'AbortError');
  assert.equal(P.service.snapshot().remainingSeconds, 9);
  assert.throws(() => P.service.assertAvailable());
});

test('ordinary service failures do not invent a rate limit and explicit retry instructions are honored', async () => {
  const env = harness();
  const error = await env.P.service.errorFromResponse(Response.json({error: '服务暂时不可用'}, {status: 503}));
  assert.equal(error.status, 503);
  assert.equal(env.P.service.snapshot().remainingSeconds, 0);
  assert.doesNotThrow(() => env.P.service.assertAvailable());
  await env.P.service.errorFromResponse(new Response('<html>unavailable</html>', {status: 503, headers: {'Retry-After': '4', 'Content-Type': 'text/html'}}));
  assert.equal(env.P.service.snapshot().remainingSeconds, 4);
  assert.equal(env.requests.length, 0);
});

test('legacy service model-type errors explain compatibility without changing valid branch diagnostics', async () => {
  for (const message of [
    '请选择L1—L4建模层级',
    '模型级别 L3 不支持',
    'level must be one of L1, L2, L3, L4',
    'Unsupported modeling level L2'
  ]) {
    const env = harness(async () => Response.json({error: message}));
    const http = await env.P.service.errorFromResponse(Response.json({error: message}, {status: 422}));
    assert.match(http.message, /仅支持 L-Bas \/ L-Pro/);
    assert.doesNotMatch(http.message, /\bL[1-4]\b/);
    assert.equal(http.status, 422);
    await assert.rejects(env.P.api('/api/schema'), error => {
      assert.equal(error.message, http.message, 'HTTP errors and successful error envelopes share a boundary');
      return true;
    });
  }
  const {P} = harness();
  for (const message of ['线路 L1—L4 负载率越限，请调整机组出力。', '模型校验失败：线路 L1 与 L4 存在潮流越限。', '线路 L153 未找到']) {
    const error = await P.service.errorFromResponse(Response.json({error: message}, {status: 422}));
    assert.equal(error.message, message);
  }
});

test('analyze accepts only documented draft envelopes and spelling aliases of the current two types', async () => {
  for (const [level,canonical] of [['L-Bas','L-Bas'],[' L-Base ','L-Bas'],['l-bas','L-Bas'],['Ｌ－Ｂａｓ','L-Bas'],['L‑Pro','L-Pro'],['l-pro','L-Pro']]) {
    for (const wrapped of [false,true]) {
      const source={...clone(fixture.spec),level},before=JSON.stringify(source);
      const env=harness(async url=>url==='/api/session'?Response.json({token:'test-only-session'}):Response.json(wrapped?{spec:source}:source));
      const draft=await env.P.api('/api/analyze',{prompt:source.prompt});
      assert.equal(draft.level,canonical);assert.equal(JSON.stringify(source),before);
      assert.deepEqual(clone({...draft,level}),source,'Only the type spelling may be normalized');
    }
  }
});

test('analyze rejects unknown and retired types rather than defaulting to a current type', async () => {
  for (const level of ['L1','L2','L3','L4','Base','L-Unknown','__proto__',null,1,{}]) {
    const env=harness(async url=>url==='/api/session'?Response.json({token:'test-only-session'}):Response.json({...fixture.spec,level}));
    await assert.rejects(env.P.api('/api/analyze',{prompt:'current request'}),error=>error.kind==='contract');
  }
  const {P}=harness();
  for(const response of [null,[],{spec:null},{spec:[]},{data:clone(fixture.spec)}])assert.throws(()=>P.modelContract.draft(response),error=>error.kind==='contract');
});

test('cooldown subscriptions update locally and unsubscribe without additional network work', async () => {
  const env = harness(), received = [];
  const stop = env.P.service.subscribe(() => received.push(env.P.service.snapshot().remainingSeconds));
  await env.P.service.errorFromResponse(Response.json({error: '请求受限'}, {status: 429, headers: {'Retry-After': '3'}}));
  env.clock.advance(1000);
  assert.ok(received.some(value => value > 0));
  const before = received.length;
  stop();
  env.clock.advance(4000);
  assert.equal(received.length, before);
  assert.equal(env.P.service.snapshot().remainingSeconds, 0);
  assert.equal(env.requests.length, 0);
});

test('API timeout aborts the underlying request and does not create a cooldown', async () => {
  let open;
  const opened = new Promise(resolve => { open = resolve; });
  const env = harness(async (url, options) => {
    if (url === '/api/session') return Response.json({token: 'test-only-session'});
    open();
    return new Promise((resolve, reject) => {
      const abort = () => reject(new DOMException('Aborted', 'AbortError'));
      if (options.signal.aborted) abort();
      else options.signal.addEventListener('abort', abort, {once: true});
    });
  });
  const pending = env.P.api('/api/compile', {spec: {}}, 50);
  await opened;
  env.clock.advance(50);
  await assert.rejects(pending, /超时/);
  assert.equal(env.requests.at(-1).options.signal.aborted, true);
  assert.equal(env.P.service.snapshot().remainingSeconds, 0);
  assert.doesNotThrow(() => env.P.service.assertAvailable());
});

test('operation cancellation aborts only its own request and does not cancel an independent initialization GET',async()=>{
  let releaseSchema,sessionSignal,schemaSignal,entered;
  const ready=new Promise(resolve=>{entered=resolve;});
  const env=harness(async(url,options)=>{
    if(url==='/api/schema'){schemaSignal=options.signal;return new Promise(resolve=>{releaseSchema=()=>resolve(Response.json({version:'current'}));});}
    if(url==='/api/session'){sessionSignal=options.signal;entered();return new Promise((resolve,reject)=>sessionSignal.addEventListener('abort',()=>reject(new DOMException('Stopped','AbortError')),{once:true}));}
    throw Error('A stopped session must not submit an analysis');
  });
  const initial=env.P.api('/api/schema'),controller=new AbortController();
  const operation=env.P.api('/api/analyze',{prompt:'test request'},180000,{signal:controller.signal});
  const rejected=assert.rejects(operation,error=>error.name==='AbortError');await ready;controller.abort();await rejected;
  assert.equal(sessionSignal.aborted,true);assert.equal(schemaSignal.aborted,false);releaseSchema();assert.deepEqual(clone(await initial),{version:'current'});
  assert.equal(env.P.service.snapshot().remainingSeconds,0);
});

test('portable edit requests preserve their base and omit runtime credentials and service configuration', async () => {
  const env = harness(), original = clone(fixture.spec);
  env.P.keys.primary = 'secret-session-key-never-export';
  env.P.config.primary.baseUrl = 'https://private.example.invalid/v1';
  const prompt = '将母线B3的有功负荷提高15%；每个时段最多开断2条支路。';
  const payload = env.P.requestTransfer.exportRequest({prompt, intent: 'edit', baseSpec: original, token: 'must-not-export'});
  assert.equal(env.downloads.length, 1);
  assert.deepEqual(clone(env.downloads[0].value), clone(payload));
  const imported = await env.P.requestTransfer.readFile(fileFor(payload));
  assert.equal(imported.prompt, prompt);
  assert.equal(imported.intent, 'edit');
  assert.deepEqual(clone(imported.baseSpec), original);
  assert.deepEqual(original, fixture.spec, 'export must not mutate the base model');
  const serialized = JSON.stringify(payload);
  assert.doesNotMatch(serialized, /secret-session-key-never-export|private\.example|must-not-export/);
  assert.equal(env.requests.length, 0, 'handoff must not send or generate a model');
  assert.equal(env.storage.size, 0, 'handoff must not silently persist data');
});

test('portable new requests remain new and invalid or incompatible files are rejected', async () => {
  const env = harness();
  const payload = env.P.requestTransfer.exportRequest({prompt: fixture.spec.prompt, intent: 'new'});
  const imported = await env.P.requestTransfer.readFile(fileFor(payload));
  assert.equal(imported.intent, 'new');
  assert.ok(imported.baseSpec == null);
  for (const mutate of [
    value => { value.case_id = 'OTHER'; },
    value => { value.data_sha256 = 'different-data'; },
    value => { value.prompt = 'x'.repeat(40001); },
    value => { value.intent = 'edit'; delete value.base_spec; },
    value => { value.schema_version = 'unsupported'; }
  ]) {
    const wrong = clone(payload); mutate(wrong);
    await assert.rejects(env.P.requestTransfer.readFile(fileFor(wrong)));
  }
  await assert.rejects(env.P.requestTransfer.readFile(fileFor('{invalid-json')));
  let read = false;
  await assert.rejects(env.P.requestTransfer.readFile({size: 2 * 1024 * 1024 + 1, text: async () => { read = true; return JSON.stringify(payload); }}));
  assert.equal(read, false, 'oversized files should be rejected before reading');
  assert.equal(env.requests.length, 0);
});
