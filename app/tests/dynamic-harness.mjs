/**
 * Dynamic-modeling state and stream regression tests; no browser is launched.
 * Run from any directory: node --test tests/test_dynamic_modeling.mjs
 * Python fixtures and compile responses come from the production engine.
 * The minimal DOM stores generated HTML only: this is not visual/browser QA.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
import {spawnSync} from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const python = process.env.PYTHON || 'python3';
const clone = value => JSON.parse(JSON.stringify(value));
const pythonProgram = `
import json, sys
import engine
request = json.load(sys.stdin)
operation = request['operation']
if operation == 'fixtures':
    cases = {
        'explicit': {'id': 'generic-explicit', 'level': 'L-Bas', 'title': '显式负荷与容量修改', 'prompt': '将母线B3的有功负荷提高12%；将机组G1的有功出力上限设置为31MW；保持模型结构不变。采用3个时段，每时段15分钟。'},
        'uncertain': {'id': 'generic-uncertain', 'level': 'L-Bas', 'title': '待澄清线路参数', 'prompt': '受持续高温影响，线路L151的热稳定裕度下降，需要收紧线路容量。具体调整幅度尚待确认，保持模型结构不变。'},
        'structural': {'id': 'generic-structural', 'level': 'L-Pro', 'title': '明确参数与结构扩展', 'prompt': '将母线B3的有功负荷提高12%；从OPF扩展为OTS，允许网状支路开断，同时调整机组出力；每个时段最多开断1条支路，全时域最多4次开关动作；增加电压偏移目标项。采用3个时段，每时段15分钟。'},
        'uncertainStructural': {'id': 'generic-uncertain-structural', 'level': 'L-Pro', 'title': '待澄清参数与结构扩展', 'prompt': '高温使线路L151的热稳定裕度下降，同时机组G1需要降额运行。请推断参数调整方向，具体幅度由调度员确认；从OPF扩展为OTS，允许网状支路开断并联合调整机组出力；增加电压偏移目标项。'}
    }
    for value in cases.values(): value['compiled'] = engine.compile_spec(engine.analyze(value['prompt']))
    output = {'case': engine.CASE, 'cases': cases,
              'schema': json.loads((engine.ROOT / 'data/model-spec.schema.json').read_text(encoding='utf-8'))}
elif operation == 'compile':
    output = engine.compile_spec(request['spec'])
elif operation == 'analyze':
    output = engine.analyze(request['prompt'])
elif operation == 'stream':
    body = request['body']
    spec = (body['spec'] if 'spec' in body else
            engine.revise_spec(body['base_spec'], body['prompt']) if 'base_spec' in body else
            engine.analyze(body['prompt']))
    output = engine.compile_spec(spec)
else:
    raise ValueError('Unknown fixture operation')
print(json.dumps(output, ensure_ascii=False, allow_nan=False))
`;

function engine(request) {
  const result = spawnSync(python, ['-c', pythonProgram], {
    cwd: root, input: JSON.stringify(request), encoding: 'utf8', maxBuffer: 8 * 1024 * 1024
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr || 'Python fixture generator failed');
  return JSON.parse(result.stdout);
}

const fixtures = engine({operation: 'fixtures'});
const entryHTML = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const sourceNames = [...entryHTML.matchAll(/<script\s+src="([^"]+)"\s*>/g)].map(match => match[1]);
const sources = Object.fromEntries(sourceNames.map(name => [name, fs.readFileSync(path.join(root, name), 'utf8')]));
const localJSON = name => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
const encoder = new TextEncoder();

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return {promise, resolve, reject};
}

function eventsFor(compiled) {
  return [
    {type: 'started', data: {source: 'local-rules'}},
    {type: 'analysis', data: clone(compiled.spec)},
    {type: 'compiled', data: clone(compiled)},
    {type: 'complete', data: {spec_hash: compiled.spec_hash}, elapsed_ms: 8}
  ];
}

function streamResponse(events, sizes = [31, 257, 7, 1024]) {
  const bytes = encoder.encode(events.map(item => JSON.stringify(item)).join('\n') + '\n');
  let offset = 0, index = 0;
  return new Response(new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) { controller.close(); return; }
      const next = Math.min(bytes.length, offset + sizes[index++ % sizes.length]);
      controller.enqueue(bytes.slice(offset, next));
      offset = next;
    }
  }), {headers: {'Content-Type': 'application/x-ndjson'}});
}

function delayedResponse() {
  let streamController;
  const reading = deferred();
  const response = new Response(new ReadableStream({start(controller) { streamController = controller; }}));
  const getReader = response.body.getReader.bind(response.body);
  response.body.getReader = () => {
    const reader = getReader(), read = reader.read.bind(reader);
    reader.read = (...args) => { reading.resolve(); return read(...args); };
    return reader;
  };
  return {
    response, reading: reading.promise,
    send(events, close = true) {
      for (const event of events) streamController.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
      if (close) streamController.close();
    }
  };
}

// The default harness exercises the stable compiler, stream and legacy internal
// action contracts without the newer four-step presentation/controller overlay.
// Public workflow tests MUST pass dispatch:true; the portable-build suite always
// executes every shipped script and the real initialization, without filtering.
// sourceNames itself intentionally remains the complete production entry order.
function harness({manualTimers = false, benchmark = false, dispatch = false, presentation = false, research = false} = {}) {
  const nodes = new Map(), listeners = new Map(), storage = new Map();
  const records = {fetch: [], compile: [], toasts: [], downloads: [], render: [], initCalls: 0};
  const timers = new Map();
  let clockNow = 0, timerId = 0;
  const clock = {
    get now() { return clockNow; },
    get pending() { return timers.size; },
    next() {
      const entry = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (!entry) return false;
      const [id, timer] = entry;
      timers.delete(id); clockNow = timer.at; timer.fn();
      return true;
    },
    advance(milliseconds) {
      const until = clockNow + milliseconds;
      let steps = 0;
      while ([...timers.values()].some(timer => timer.at <= until)) {
        if (++steps > 1000) throw Error('Timer loop failed to terminate');
        clock.next();
      }
      clockNow = until;
    }
  };
  let scope;
  function element(id = '') {
    return {
      id, innerHTML: '', textContent: '', value: '', dataset: {}, disabled: false,
      scrollTop: 0, scrollHeight: 400, selectionStart: 0, selectionEnd: 0,
      classList: {add() {}, remove() {}, toggle() {}},
      style: {setProperty() {}, removeProperty() {}},
      addEventListener() {}, setAttribute() {}, querySelectorAll() { return []; },
      querySelector() { return null; }, matches() { return false; },
      focus() { document.activeElement = this; },
      setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
      scrollIntoView() {}, showModal() { this.open = true; }, close() { this.open = false; }, click() {}
    };
  }
  for (const id of ['nav', 'breadcrumb-page', 'page-title', 'taskbar', 'steps', 'view', 'footer-context', 'settings-shortcut', 'toast', 'dialog', 'dialog-content', 'file-input', 'dm-model-body', 'dm-messages']) nodes.set(id, element(id));
  for (const [, id] of entryHTML.matchAll(/\bid="([^"]+)"/g)) if (!nodes.has(id)) nodes.set(id, element(id));
  const document = {
    activeElement: null,
    documentElement: element('html'),
    body: element('body'),
    getElementById(id) { return nodes.get(id) || null; },
    querySelector() { return null; }, querySelectorAll() { return []; },
    createElement: element,
    addEventListener(type, handler) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(handler); }
  };
  const control = {sessionFactory: null, streamFactory: null, compileGate: null, proxyResponse: null, reducedMotion: true};
  const fetchMock = async (url, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : null;
    records.fetch.push({url: String(url), body, signal: options.signal});
    if (['data/file16-operating-results.json', 'data/lbas-operating-results.json', 'data/file16-combination-results.json', 'data/file16-solve-reference.json'].includes(String(url))) return new Response(fs.readFileSync(path.join(root, String(url))), {headers:{'Content-Type':'application/json'}});
    if (['/api/archive/ACOTS','data/reference_result.json'].includes(String(url))) return new Response(fs.readFileSync(path.join(root, 'data/reference_result.json')), {headers:{'Content-Type':'application/json'}});
    if (String(url) === '/api/session') return control.sessionFactory ? control.sessionFactory(options) : Response.json({token: 'isolated-test-session'});
    if (String(url) === '/api/model/stream') {
      if (control.streamFactory) return control.streamFactory(body, options);
      return streamResponse(eventsFor(engine({operation: 'stream', body})));
    }
    if (String(url) === '/api/compile') {
      records.compile.push(clone(body.spec));
      if (control.compileGate) await control.compileGate.promise;
      return Response.json(engine({operation: 'compile', spec: body.spec}));
    }
    if (String(url) === '/api/analyze') return Response.json(engine({operation: 'analyze', prompt: body.prompt}));
    if (String(url) === '/api/proxy' && control.proxyResponse) return Response.json(control.proxyResponse);
    throw Error('Unexpected network path in isolated test: ' + url);
  };
  const epoch = Date.UTC(2026, 10, 30, 12);
  class ClockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [epoch + clockNow])); }
    static now() { return epoch + clockNow; }
  }
  scope = vm.createContext({
    console, document,
    localStorage: {getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key)},
    fetch: fetchMock, crypto: webcrypto, TextDecoder, TextEncoder, Uint8Array, AbortController, DOMException, Response, ReadableStream, URL, URLSearchParams, Blob,
    navigator: {}, Date: manualTimers ? ClockDate : Date,
    confirm: () => true,
    setTimeout(fn, delay) {
      if (manualTimers) { const id = ++timerId; timers.set(id, {at: clockNow + Math.max(0, Number(delay) || 0), fn}); return id; }
      const timer = setTimeout(fn, delay); timer.unref?.(); return timer;
    },
    clearTimeout(timer) { if (manualTimers) timers.delete(timer); else clearTimeout(timer); },
    atob: value => Buffer.from(value, 'base64').toString('binary'),
    matchMedia: () => ({matches: control.reducedMotion}), scrollTo() {}
  });
  scope.window = scope;
  for (const name of sourceNames) {
    if (!dispatch && ['dispatch-constraints.js', 'dispatch-presentation.js', 'dispatch-stream.js', 'dispatch-horizon.js', 'dispatch-flow.js', 'dispatch-workspace.js', 'dispatch-results.js', 'dispatch-dom.js'].includes(name)) continue;
    // The production bootstrap captures init before actions and releases it after
    // the shell loads. Substitute I/O before that same boundary, not after it.
    if (name === 'ad-bootstrap.js') scope.PA.init = async () => { records.initCalls++; };
    vm.runInContext(sources[name], scope, {filename: name});
  }
  // The archived report viewer and its datasets are not part of the operator entry point.
  if (research) {
    for (const name of ['data/file16-agent-tasks.js', 'data/file16-history.js', 'file16-platform-test.js', 'file16-agent-ui.js']) {
      vm.runInContext(fs.readFileSync(path.join(root, name), 'utf8'), scope, {filename: name});
    }
  }
  const P = scope.PA, s = P.state;
  P.dispatchPresentation?.configure({enabled:presentation});
  // The default reduced-motion media setting keeps data regressions independent of animation.
  P.case = clone(fixtures.case);
  P.schema = clone(fixtures.schema);
  P.scenarios = Object.values(fixtures.cases).map(({compiled, ...scenario}) => clone(scenario));
  if (benchmark) P.benchmark.install(localJSON('data/file16-benchmark.json'));
  P.layout = localJSON('data/topology905.json');
  P.geo = localJSON('assets/geography/dali-reference.geojson');
  P.features = localJSON('data/features.json');
  P.entities = Object.fromEntries([...P.case.buses, ...P.case.generators, ...P.case.branches].map(item => [item.id, item]));
  P.busIndex = Object.fromEntries(P.case.buses.map((item, i) => [item.id, i]));
  P.genIndex = Object.fromEntries(P.case.generators.map((item, i) => [item.id, i]));
  P.branchIndex = Object.fromEntries(P.case.branches.map((item, i) => [item.id, i]));
  P.toast = message => records.toasts.push(String(message));
  P.download = (name, value, mime) => records.downloads.push({name, value: clone(value), mime});
  const render = P.render;
  P.render = () => { render(); records.render.push({status: P.dynamic.state().status, stage: P.dynamic.state().stage, visible: P.dynamic.state().visible}); };
  s.page = 'model'; s.tabs.model = 'studio'; s.prompt = benchmark ? P.benchmark.task('Q1').prompt : fixtures.cases.explicit.prompt;
  P.render();
  return {P, s, nodes, listeners, records, control, scope, clock, storage};
}

function persistedState(s) {
  const keys = ['draft', 'compiled', 'active', 'versions', 'revision', 'confirmed', 'reviews', 'report', 'build', 'externalReports', 'risk', 'rewardReceipt', 'result', 'modelResult', 'operatingResult', 'resultScope', 'resultViewState'];
  return JSON.stringify(Object.fromEntries(keys.map(key => [key, s[key]])));
}

function seedApplied(env, fixture = fixtures.cases.explicit.compiled, resultOrigin = 'computed') {
  const spec = clone(fixture.spec);
  spec.conditions.forEach(condition => { condition.confirmed = true; });
  const compiled = engine({operation: 'compile', spec});
  env.P.acceptDraft(compiled.spec, 'test baseline');
  env.P.saveVersion(compiled, 'test baseline');
  env.s.confirmed = true;
  env.s.reviews = Object.fromEntries(compiled.formulas.map(formula => [formula.id, 'accept']));
  env.s.report = {spec_hash: compiled.spec_hash, counts: {block: 0}};
  env.s.build = {status: 'built'};
  env.s.externalReports = [{spec_hash: compiled.spec_hash}];
  env.s.risk = {level: '低'};
  env.s.rewardReceipt = {accepted: true};
  env.s.result = {origin: resultOrigin, periods: []};
  return compiled;
}

function confirmAll(env) { env.P.actions['dm-confirm-all'](); }

async function generateReady(env, prompt = fixtures.cases.explicit.prompt) {
  await env.P.dynamic.generate({prompt});
  assert.equal(env.P.dynamic.state().status, 'ready', env.P.dynamic.state().error);
}


export {harness, fixtures, clone, engine, sourceNames, persistedState, seedApplied, confirmAll, generateReady, deferred, delayedResponse, eventsFor, streamResponse, encoder};
