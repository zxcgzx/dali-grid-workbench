import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../app/review-comments.js', import.meta.url), 'utf8');
const sandbox = {window: {}};
vm.runInNewContext(source, sandbox, {filename: 'review-comments.js'});
const core = sandbox.window.DaliReviewCore;
const plain = value => JSON.parse(JSON.stringify(value));

function element({tag = 'h2', content = '', id = '', attributes = {}, parent = null, reviewUI = false, box = {left: 100, top: 50, width: 200, height: 40}} = {}) {
  const result = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    localName: tag.toLowerCase(),
    id,
    textContent: content,
    parentElement: parent,
    children: [],
    getAttribute(name) { return attributes[name] ?? null; },
    getBoundingClientRect() { return {...box}; },
    closest(selector) { return selector === '[data-review-ui]' && reviewUI ? result : null; },
  };
  if (parent) parent.children.push(result);
  Object.defineProperty(result, 'innerHTML', {
    get() { throw new Error('Review location must not read HTML'); },
    set() { throw new Error('Review location must not write HTML'); },
  });
  return result;
}

function documentFor(entries) {
  const calls = [];
  return {
    calls,
    querySelectorAll(selector) {
      calls.push(selector);
      const result = entries[selector];
      if (result instanceof Error) throw result;
      return result || [];
    },
  };
}

const resultContext = {
  page: 'result',
  tab: 'voltage',
  resultScope: 'operating',
  resultId: 'OP-20261110-020824-F1015',
  questionId: 'Q1',
  specHash: 'model-sha-1',
  period: 15,
  scenario: 'BASE',
  resultBusPage: 0,
  resultBusQuery: 'B3',
};

test('review access parsing accepts only complete opaque credentials, never URLs or truncated tokens', () => {
  assert.equal(core.validAccessToken('a3'.repeat(32)), true);
  for (const invalid of [null, undefined, {}, '', 'a'.repeat(63), 'a'.repeat(65), 'A'.repeat(64), 'g'.repeat(64), 'Bearer ' + 'a'.repeat(64), 'https://example.test/#review-access=' + 'a'.repeat(64), '<script>access</script>']) {
    assert.equal(core.validAccessToken(invalid), false);
  }
});

test('location context separates periods, scenarios, result scopes and model revisions', () => {
  assert.equal(core.sameContext(resultContext, {...resultContext}), true);
  const changedViews = [
    {period: 0},
    {scenario: 'B0876'},
    {resultScope: 'model'},
    {resultId: 'different-run'},
    {questionId: 'Q2'},
    {specHash: 'model-sha-2'},
    {tab: 'lines'},
    {page: 'model'},
    {resultBusPage: 1},
    {resultBusQuery: 'B4'},
  ];
  for (const difference of changedViews) {
    assert.equal(core.sameContext(resultContext, {...resultContext, ...difference}), false, JSON.stringify(difference));
  }
  const reordered = Object.fromEntries(Object.entries(resultContext).reverse());
  assert.equal(core.sameContext(resultContext, reordered), true);
  assert.equal(core.sameContext(resultContext, {...resultContext, authToken: 'must-not-be-part-of-location'}), true);
});

test('context serialization uses a bounded allowlist and excludes credentials or full models', () => {
  const input = {
    ...resultContext,
    token: 'secret-token',
    authorization: 'Bearer private',
    serviceSettings: {password: 'private'},
    apiKey: 'secret-key',
    draft: {allGeneratorData: [1, 2, 3]},
    compiled: {MATLAB: 'private-code'},
    result: {completeModel: true},
    user: {email: 'private@example.test'},
    arbitrary: '<script>not a location</script>',
    generatorPage: -1,
    matrixPage: 1.5,
    resultLinePage: Number.POSITIVE_INFINITY,
    selection: {node: 'B3', secret: 'private'},
    tableKind: ['not a scalar'],
    chartGen: 123,
  };
  const before = JSON.stringify(input);
  assert.deepEqual(plain(core.cleanContext(input)), resultContext);
  assert.equal(JSON.stringify(input), before, 'Location capture must not mutate application state');
  assert.doesNotMatch(core.contextKey(input), /secret-token|Bearer|private-code|allGeneratorData|private@example/);
  const bounded = core.cleanContext({page: 'x'.repeat(1000), specHash: 's'.repeat(500), resultBusQuery: 'B'.repeat(3000)});
  assert.equal(bounded.page.length, 240);
  assert.equal(bounded.specHash.length, 128);
  assert.equal(bounded.resultBusQuery.length, 2000);
});

test('request comments distinguish map and summary while earlier comments stay in summary', () => {
  const legacy = {page:'request',specHash:'same-model',questionId:'Q1'};
  const map = {...legacy,dispatchRequestView:'map'}, summary = {...legacy,dispatchRequestView:'summary'};
  assert.equal(core.sameContext(map,summary),false);
  assert.equal(core.sameContext(legacy,map),false,'Earlier summary comments cannot move to the new map');
  assert.equal(core.sameContext(legacy,summary),true);
  assert.deepEqual(plain(core.cleanContext(legacy)),legacy,'Legacy stored context does not require mutation');
  assert.deepEqual(plain(core.cleanContext(map)),map);
  assert.deepEqual(plain(core.requestViewState(legacy)),{requestView:'summary'});
  assert.deepEqual(plain(core.requestViewState(map)),{requestView:'map'});
  assert.deepEqual(plain(core.requestViewState(summary)),{requestView:'summary'});
});

test('request capture resolves automatic display and location state includes only its view', () => {
  for (const hasDraft of [false,true]) {
    for (const value of ['map','summary']) assert.equal(core.effectiveRequestView(value,hasDraft),value);
    for (const value of ['auto',undefined,null,'unexpected']) assert.equal(core.effectiveRequestView(value,hasDraft),hasDraft?'summary':'map');
  }
  const context = {page:'request',dispatchRequestView:'map',input:'private requirement',apiKey:'private key',draft:{model:'private'}};
  const before = JSON.stringify(context);
  assert.deepEqual(plain(core.requestViewState(context)),{requestView:'map'});
  assert.equal(JSON.stringify(context),before,'Locating a request comment must not mutate its context');
  assert.doesNotMatch(core.contextKey(context),/private|apiKey|input|draft/);
});

test('request view values are a page-specific enum and cannot capture unrelated state', () => {
  for (const page of ['home','model','result','solve','data','']) {
    assert.deepEqual(plain(core.cleanContext({page,dispatchRequestView:'map'})),page?{page}:{});
  }
  for (const value of [null,{},[],0,'','auto','MAP','map ','process','<script>']) {
    assert.deepEqual(plain(core.cleanContext({page:'request',dispatchRequestView:value})),{page:'request'});
  }
});

test('identical request elements never receive pins from the other home view', () => {
  const target = element({id:'dispatch-home-content',content:'调度需求'});
  const anchor = core.buildAnchor(target,{x:150,y:60},documentFor({'#dispatch-home-content':[target]}));
  const legacy = {page:'request'}, map = {...legacy,dispatchRequestView:'map'}, summary = {...legacy,dispatchRequestView:'summary'};
  for (const [expected,visible] of [[map,summary],[summary,map],[legacy,map]]) {
    const doc = documentFor({'#dispatch-home-content':[target],h2:[target]});
    assert.equal(core.resolveAnchor(anchor,doc,expected,visible),null);
    assert.equal(doc.calls.length,0,'A view mismatch must stop before any selector or text lookup');
  }
  const doc = documentFor({'#dispatch-home-content':[target],h2:[target]});
  assert.equal(core.resolveAnchor(anchor,doc,map,{...map}),target);
  assert.equal(core.resolveAnchor(anchor,doc,legacy,summary),target);
});

test('model comment context distinguishes each conversation and formula subview', () => {
  const base = {page:'model',tab:'studio',specHash:'same-model',questionId:'Q1'};
  const contexts = ['process','constraints'].flatMap(dispatchModelView => ['objective','constraints','variables'].map(dispatchModelSection => ({...base,dispatchModelView,dispatchModelSection})));
  assert.equal(new Set(contexts.map(context => core.contextKey(context))).size, 6);
  for (const context of contexts) {
    assert.deepEqual(plain(core.cleanContext(context)), context);
    assert.deepEqual(plain(core.modelViewState(context)), {modelView:context.dispatchModelView,modelSection:context.dispatchModelSection});
    assert.equal(core.sameContext(context,{...context}), true);
  }
  assert.equal(core.sameContext(base,contexts[0]), true, 'Earlier model comments retain the initial process and objective view');
  for (const context of contexts.slice(1)) assert.equal(core.sameContext(base,context), false);
  assert.deepEqual(plain(core.modelViewState(base)),{modelView:'process',modelSection:'objective'});
});

test('model subview values are a page-specific enum and cannot capture unrelated state', () => {
  for (const page of ['request','result','solve','data']) {
    assert.deepEqual(plain(core.cleanContext({page,dispatchModelView:'constraints',dispatchModelSection:'variables'})),{page});
  }
  for (const [field,invalid] of [['dispatchModelView','variables'],['dispatchModelView','process '],['dispatchModelView',{}],['dispatchModelSection','process'],['dispatchModelSection','<script>'],['dispatchModelSection',[]]]) {
    assert.deepEqual(plain(core.cleanContext({page:'model',[field]:invalid})),{page:'model'});
  }
  const original = {page:'model',dispatchModelView:'constraints',dispatchModelSection:'variables',input:'private requirement',apiKey:'private key'};
  const before = JSON.stringify(original);
  assert.deepEqual(plain(core.modelViewState(original)),{modelView:'constraints',modelSection:'variables'});
  assert.equal(JSON.stringify(original),before);
  assert.doesNotMatch(core.contextKey(original),/private|apiKey|input/);
});

test('identical model element fingerprints cannot resolve across model subviews', () => {
  const target = element({id:'model-title',content:'调度条件'});
  const anchor = core.buildAnchor(target,{x:150,y:60},documentFor({'#model-title':[target]}));
  const context = {page:'model',tab:'studio',dispatchModelView:'process',dispatchModelSection:'objective'};
  for (const different of [{...context,dispatchModelView:'constraints'},{...context,dispatchModelSection:'variables'},{...context,dispatchModelSection:'constraints'}]) {
    const doc = documentFor({'#model-title':[target],h2:[target]});
    assert.equal(core.resolveAnchor(anchor,doc,context,different),null);
    assert.equal(doc.calls.length,0,'A subview mismatch must reject before any matching text or selector is inspected');
  }
  const doc = documentFor({'#model-title':[target],h2:[target]});
  assert.equal(core.resolveAnchor(anchor,doc,context,{...context}),target);
  assert.equal(core.resolveAnchor(anchor,doc,{page:'model',tab:'studio'},context),target,'Legacy comments resolve in the default view only');
});

test('form-control fingerprints use labels and never read entered values or textarea contents', () => {
  for (const tag of ['input', 'textarea', 'select']) {
    const control = element({tag, attributes: {'aria-label': '审阅定位字段'}});
    Object.defineProperty(control, 'value', {get() {throw new Error('Entered values are private');}});
    Object.defineProperty(control, 'textContent', {get() {throw new Error('Form contents are private');}});
    assert.equal(core.fingerprint(control), '审阅定位字段');
  }
  const unnamed = element({tag: 'input', attributes: {type: 'password'}});
  Object.defineProperty(unnamed, 'value', {get() {throw new Error('Password must not be read');}});
  assert.equal(core.fingerprint(unnamed), '');
  assert.equal(core.fingerprint(element({tag: 'textarea', attributes: {placeholder: '填写意见'}})), '填写意见');
  assert.equal(core.fingerprint(element({tag: 'input', attributes: {name: 'model-title'}})), 'model-title');
});

test('anchors retain only labels and relative geometry, with safe selector escaping', () => {
  const target = element({tag: 'button', id: 'phase:a', content: '确认模型'});
  const doc = documentFor({'#phase\\3a a': [target]});
  const anchor = core.buildAnchor(target, {x: 150, y: 60}, doc);
  assert.deepEqual(plain(anchor), {selector: '#phase\\3a a', tag: 'button', text: '确认模型', label: '确认模型', x: 0.25, y: 0.25});
  const outside = core.buildAnchor(target, {x: -400, y: 900}, doc);
  assert.equal(outside.x, 0);
  assert.equal(outside.y, 1);
  const control = element({tag: 'input', id: 'private-field', attributes: {'aria-label': '服务名称'}});
  Object.defineProperty(control, 'value', {get() {throw new Error('Do not serialize configured service values');}});
  const fieldAnchor = core.buildAnchor(control, {x: 150, y: 60}, documentFor({'#private-field': [control]}));
  assert.equal(fieldAnchor.text, '服务名称');
  assert.equal(fieldAnchor.label, '服务名称');
});

test('rerendered matching elements resolve without retaining stale DOM references', () => {
  const original = element({id: 'result-title', content: '结果分析'});
  const anchor = core.buildAnchor(original, {x: 200, y: 70}, documentFor({'#result-title': [original]}));
  const rerendered = element({id: 'result-title', content: '结果分析', box: {left: 50, top: 120, width: 320, height: 60}});
  assert.equal(core.resolveAnchor(anchor, documentFor({'#result-title': [rerendered], h2: [rerendered]})), rerendered);
  assert.notEqual(rerendered, original);
  assert.equal(anchor.x, 0.5);
  assert.equal(anchor.y, 0.5);
});

test('ambiguous matches, changed text and matching review-panel controls cannot receive a misplaced marker', () => {
  const anchor = {selector: '.value', tag: 'h2', text: '机组总出力', label: '机组总出力', x: 0.5, y: 0.5};
  const first = element({content: anchor.text}), second = element({content: anchor.text});
  assert.equal(core.resolveAnchor(anchor, documentFor({'.value': [first, second], h2: [first, second]})), null);
  const changed = element({content: '母线电压'});
  assert.equal(core.resolveAnchor(anchor, documentFor({'.value': [changed], h2: [changed]})), null);
  const sidebarCopy = element({content: anchor.text, reviewUI: true});
  assert.equal(core.resolveAnchor(anchor, documentFor({'.value': [sidebarCopy], h2: [sidebarCopy]})), null);
  const wrongTag = element({tag: 'div', content: anchor.text});
  assert.equal(core.resolveAnchor(anchor, documentFor({'.value': [wrongTag], h2: []})), null);
});

test('layout changes recover only a uniquely matching non-empty fingerprint', () => {
  const anchor = {selector: '#old-layout > h2', tag: 'h2', text: '独立的线路统计标题', x: 0.5, y: 0.5};
  const moved = element({content: anchor.text});
  assert.equal(core.resolveAnchor(anchor, documentFor({h2: [element({content: '其他标题'}), moved]})), moved);
  const duplicate = element({content: anchor.text});
  assert.equal(core.resolveAnchor(anchor, documentFor({h2: [moved, duplicate]})), null);
  const emptyAnchor = {...anchor, text: ''};
  const empty = element({content: ''});
  assert.equal(core.resolveAnchor(emptyAnchor, documentFor({h2: [empty]})), null);
  assert.equal(core.resolveAnchor(emptyAnchor, documentFor({'#old-layout > h2': [empty], h2: [empty]})), empty);
});

test('invalid selectors and DOM-query failures fail closed without throwing', () => {
  const anchor = {selector: '#removed', tag: 'h2', text: '结果分析', x: 0.5, y: 0.5};
  assert.equal(core.resolveAnchor(anchor, documentFor({'#removed': new Error('Invalid selector')})), null);
  assert.equal(core.resolveAnchor(anchor, documentFor({h2: new Error('DOM changed during fallback')})), null);
  for (const invalid of [null, {}, {...anchor, selector: null}, {...anchor, tag: 'h2,script'}]) {
    assert.equal(core.resolveAnchor(invalid, documentFor({})), null);
  }
});

test('fingerprints remain inert text and escaping prevents their use as injected markup', () => {
  const payload = '<img src=x onerror="alert(1)"> & \'review\' </textarea><svg/onload=alert(2)>';
  const target = element({id: 'title', content: payload});
  const anchor = core.buildAnchor(target, {x: 200, y: 70}, documentFor({'#title': [target]}));
  assert.equal(anchor.text, payload);
  assert.equal(anchor.label, payload);
  const escaped = core.escapeHTML(anchor.text);
  assert.doesNotMatch(escaped, /[<>"']/);
  assert.match(escaped, /&lt;img/);
  assert.match(escaped, /&quot;/);
  assert.match(escaped, /&#39;/);
  assert.match(escaped, /&amp;/);
  assert.match(escaped, /&lt;\/textarea&gt;/);
});
