/** Homepage geography and view-state regression using the shipped application.
 * The harness does not measure CSS layout. SVG framing is checked geometrically;
 * desktop and mobile layout still require browser verification.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {harness, clone, deferred, persistedState} from '../app/tests/dynamic-harness.mjs';

const storageKey = 'platform-a-workspace-v6';

function setup() {
  const env = harness({benchmark: true, dispatch: true, manualTimers: true});
  env.s.page = 'request';
  env.P.render();
  return {...env, D: env.P.dispatch};
}

function attribute(tag, name) {
  return tag.match(new RegExp('(?:^|\\s)' + name + '="([^"]*)"'))?.[1];
}

function tagsWithClass(html, tagName, className) {
  return [...html.matchAll(new RegExp('<' + tagName + '\\b[^>]*>', 'g'))]
    .map(match => match[0])
    .filter(tag => (attribute(tag, 'class') || '').split(/\s+/).includes(className));
}

function viewBox(svg) {
  const opening = svg.match(/<svg\b[^>]*>/)?.[0];
  assert.ok(opening, 'The map must contain an SVG');
  const values = attribute(opening, 'viewBox')?.trim().split(/\s+/).map(Number);
  assert.equal(values?.length, 4);
  assert.ok(values.every(Number.isFinite));
  assert.ok(values[2] > 0 && values[3] > 0);
  return values;
}

function assertHomeView(html, current) {
  const tabs = [...html.matchAll(/<button\b[^>]*>/g)]
    .map(match => match[0])
    .filter(tag => attribute(tag, 'data-dispatch-home-view'));
  assert.equal(tabs.length, 2, 'The request panel has one map tab and one summary tab');
  assert.deepEqual(tabs.map(tag => attribute(tag, 'data-dispatch-home-view')).sort(), ['map', 'summary']);
  for (const tag of tabs) {
    assert.equal(attribute(tag, 'aria-pressed'), String(attribute(tag, 'data-dispatch-home-view') === current));
  }
  if (current === 'map') {
    assert.match(html, /class="[^"]*\bdw-home-map\b/);
    assert.equal(tagsWithClass(html, 'path', 'region').length, 12);
  } else {
    assert.match(html, /aria-label="需求摘要"/);
    assert.doesNotMatch(html, /class="[^"]*\bdw-home-map\b/);
  }
  assert.equal([...html.matchAll(/id="dispatch-message"/g)].length, 1, 'The single request composer remains available');
}

function renderRequest(env) {
  env.s.page = 'request';
  env.P.render();
  return env.nodes.get('view').innerHTML;
}

async function clickHomeTab(env, value) {
  const tab = {dataset: {dispatchHomeView: value}, disabled: false};
  const event = {
    target: {closest: selector => selector === '[data-dispatch-home-view]' ? tab : null},
    preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}
  };
  for (const listener of env.listeners.get('click') || []) await listener(event);
}

test('the homepage preview uses the 12 bundled geographic regions without inventing electrical locations', () => {
  const {P, s, records} = setup();
  s.mapTransform = {scale: 2.5, x: 101, y: -17};
  s.selection = 'B3';
  const before = JSON.stringify({transform: s.mapTransform, selection: s.selection, coordinates: s.coordinates});
  const networkCalls = records.fetch.length;
  const svg = P.geoPreview({fit: true});
  const regions = tagsWithClass(svg, 'path', 'region');
  const labels = tagsWithClass(svg, 'text', 'county-name');
  assert.equal(P.geo.features.length, 12);
  assert.equal(regions.length, 12);
  assert.equal(labels.length, 12);
  assert.ok(svg.lastIndexOf('<path class="region"') < svg.indexOf('<text class="county-name"'), 'County labels stay above every region fill instead of being covered by a later polygon');
  assert.deepEqual(regions.map(tag => attribute(tag, 'data-county')).sort(),
    clone(P.geo.features.map(feature => P.h(feature.properties.name))).sort());
  for (const feature of P.geo.features) assert.ok(svg.includes('<title>' + P.h(feature.properties.name) + '</title>'));
  assert.match(svg, /role="img"/);
  assert.match(svg, /aria-label="大理区域地图"/);
  assert.doesNotMatch(svg, /data-object=|<circle\b|\sid=|data-map-stage|<image\b|<foreignObject\b|<script\b|(?:href|src)="https?:/i);
  assert.equal(records.fetch.length, networkCalls, 'Displaying the bundled map requires no network request');
  assert.equal(JSON.stringify({transform: s.mapTransform, selection: s.selection, coordinates: s.coordinates}), before);
});

test('the fitted map frames all county boundaries with a 20-unit margin and preserves the legacy preview', () => {
  const {P} = setup();
  const original = P.geoPreview(), fitted = P.geoPreview({fit: true});
  assert.deepEqual(viewBox(original), [0, 0, 1000, 600]);
  assert.equal(P.geoPreview({fit: false}), original);
  const originalPaths = tagsWithClass(original, 'path', 'region').map(tag => attribute(tag, 'd'));
  const fittedPaths = tagsWithClass(fitted, 'path', 'region').map(tag => attribute(tag, 'd'));
  assert.deepEqual(fittedPaths, originalPaths, 'Fitting the viewport must not alter geography');
  const points = fittedPaths.flatMap(path => [...path.matchAll(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)]
    .map(match => [Number(match[1]), Number(match[2])]));
  assert.ok(points.length > 100, 'The test must inspect the real county boundaries');
  const minX = Math.min(...points.map(point => point[0])), maxX = Math.max(...points.map(point => point[0]));
  const minY = Math.min(...points.map(point => point[1])), maxY = Math.max(...points.map(point => point[1]));
  const [x, y, width, height] = viewBox(fitted);
  for (const margin of [minX - x, minY - y, x + width - maxX, y + height - maxY]) {
    assert.ok(Math.abs(margin - 20) <= 0.02, 'Every county boundary must fit within the requested margin');
  }
  assert.ok(width < 800 && height <= 600, 'The fitted view removes the excessive horizontal blank space');
  for (const label of tagsWithClass(fitted, 'text', 'county-name')) {
    const labelX = Number(attribute(label, 'x')), labelY = Number(attribute(label, 'y'));
    assert.ok(labelX >= x && labelX <= x + width && labelY >= y && labelY <= y + height);
  }
  const opening = fitted.match(/<svg\b[^>]*>/)[0];
  assert.doesNotMatch(opening, /\s(?:width|height)="\d/, 'The SVG must adapt to the desktop or mobile container');
});

test('an empty request opens the fitted map and delegates both accessible tab controls', async () => {
  const env = setup(), {P, D, nodes, records} = env;
  assert.equal(D.state.requestView, 'auto');
  assertHomeView(nodes.get('view').innerHTML, 'map');
  assert.ok(nodes.get('view').innerHTML.includes(P.geoPreview({fit: true})), 'The homepage uses the fitted geographic preview');
  const networkCalls = records.fetch.length, renders = records.render.length;
  await clickHomeTab(env, 'summary');
  assert.equal(D.state.requestView, 'summary');
  assertHomeView(nodes.get('view').innerHTML, 'summary');
  await clickHomeTab(env, 'map');
  assert.equal(D.state.requestView, 'map');
  assertHomeView(nodes.get('view').innerHTML, 'map');
  assert.ok(records.render.length >= renders + 2, 'Tab clicks immediately render their selected content');
  assert.equal(records.fetch.length, networkCalls);
});

test('a validated summary is visible while the automatic request is still streaming', async () => {
  const env = setup(), {P, D, s, nodes, control} = env;
  control.reducedMotion = false;
  const firstFrame = deferred();
  // As in the browser, a local text update does not redraw the surrounding panel.
  P.dispatchDOM = {...P.dispatchDOM, update() {
    if (P.dispatchStream.snapshot().status === 'revealing') firstFrame.resolve();
    return true;
  }};
  const run = D.autoDispatch(P.benchmark.task('Q1').prompt);
  const stopped = assert.rejects(run, error => error.name === 'AbortError');
  assertHomeView(nodes.get('view').innerHTML, 'map');
  // The built-in scenario spends the remainder of its short local thinking
  // interval on the manual clock before its first narrated condition.
  for(let attempt=0;attempt<80 && !env.clock.pending;attempt++)await Promise.resolve();
  assert.ok(env.clock.pending);
  env.clock.advance(900);
  await firstFrame.promise;
  assert.equal(s.page, 'request');
  assert.equal(s.busy, true);
  assert.equal(s.draft.benchmark.id, 'Q1');
  assertHomeView(nodes.get('view').innerHTML, 'summary');
  assert.match(nodes.get('view').innerHTML, /正在整理条件/);
  D.stop();
  await stopped;
  assert.equal(s.draft, null);
  assertHomeView(nodes.get('view').innerHTML, 'map');
});

test('analysis prioritizes the summary and tab changes preserve the compiled model and its current result', async () => {
  const env = setup(), {P, s, D, records, clock} = env;
  D.setRequestView('map');
  await D.analyze(P.benchmark.task('Q2').prompt);
  assert.equal(D.state.requestView, 'auto');
  assertHomeView(renderRequest(env), 'summary');
  await D.build();
  assert.ok(s.compiled?.spec_hash);
  s.page = 'model'; s.tabs.model = 'studio'; P.render();
  assert.doesNotMatch(env.nodes.get('view').innerHTML, /\bdw-home-map\b|data-dispatch-home-view=|data-county=/,
    'Dynamic modeling keeps the conversation and mathematics layout');
  await D.run();
  const result = D.currentResult();
  assert.ok(result);
  assert.equal(result.question_id, 'Q2');
  assert.equal(result.spec_hash, s.compiled.spec_hash);
  renderRequest(env);
  s.mapTransform = {scale: 1.8, x: -40, y: 82};
  s.selection = 'B3';
  const before = persistedState(s), transform = JSON.stringify(s.mapTransform);
  const networkCalls = records.fetch.length;
  for (const value of ['map', 'summary', 'map', 'summary']) {
    const renders = records.render.length;
    D.setRequestView(value);
    assert.equal(D.state.requestView, value);
    assertHomeView(env.nodes.get('view').innerHTML, value);
    assert.ok(records.render.length > renders);
    assert.equal(persistedState(s), before, 'Changing the visible panel must not invalidate or replace model/result data');
    assert.equal(JSON.stringify(s.mapTransform), transform);
    assert.equal(s.selection, 'B3');
    assert.equal(D.currentResult(), result);
  }
  assert.equal(records.fetch.length, networkCalls);
  assert.equal(clock.pending, 0);
});

test('choosing an editable example returns to the map and its new analysis returns to the summary', async () => {
  const env = setup(), {P, s, D, records} = env;
  await D.analyze(P.benchmark.task('Q2').prompt);
  D.setRequestView('summary');
  const networkCalls = records.fetch.length;
  D.chooseExample('BAS-LOAD');
  assert.equal(D.state.requestView, 'auto');
  assert.equal(s.draft, null);
  assert.equal(s.compiled, null);
  assert.equal(D.state.input, P.benchmark.task('BAS-LOAD').prompt);
  assertHomeView(env.nodes.get('view').innerHTML, 'map');
  assert.equal(records.fetch.length, networkCalls, 'Choosing an example only prefills the request');
  await D.analyze(D.state.input);
  assert.equal(s.draft.level, 'L-Bas');
  assert.equal(D.state.requestView, 'auto');
  assertHomeView(env.nodes.get('view').innerHTML, 'summary');
});

test('changing the calculation range or starting a new task resets the home panel to automatic selection', () => {
  const env = setup(), {P, D, s, clock} = env;
  for (const range of ['4h', 'single']) {
    D.setRequestView('summary');
    D.setRange(range);
    assert.equal(D.state.range, range);
    assert.equal(D.state.requestView, 'auto');
    assertHomeView(env.nodes.get('view').innerHTML, 'map');
  }
  D.setRequestView('summary');
  const task = s.task.id;
  clock.advance(1);
  P.actions['new-task']();
  assert.notEqual(s.task.id, task);
  assert.equal(D.state.requestView, 'auto');
  assert.equal(s.page, 'request');
  assertHomeView(env.nodes.get('view').innerHTML, 'map');
});

test('work packages persist and restore the chosen home view while keeping the model usable', async () => {
  const initial = setup();
  await initial.D.analyze(initial.P.benchmark.task('BAS-LOAD').prompt);
  for (const value of ['auto', 'map', 'summary']) {
    if (value !== 'auto') initial.D.setRequestView(value);
    const saved = initial.P.saveWork();
    assert.equal(saved.dispatch.requestView, value);
    assert.equal(JSON.parse(initial.storage.get(storageKey)).dispatch.requestView, value);
    const restored = setup();
    restored.storage.set(storageKey, initial.storage.get(storageKey));
    await restored.P.actions['restore-work']();
    assert.equal(restored.D.state.error, '');
    assert.equal(restored.D.state.requestView, value);
    assert.equal(restored.s.draft.benchmark.id, 'BAS-LOAD');
    assert.ok(restored.s.compiled?.spec_hash);
    assert.equal(restored.D.currentResult(), null, 'Restoring a view preference does not claim a new calculation');
    assertHomeView(renderRequest(restored), value === 'map' ? 'map' : 'summary');
  }
});

test('older work packages without a home-view preference restore the automatic map or summary', async () => {
  for (const withDraft of [false, true]) {
    const initial = setup();
    if (withDraft) await initial.D.analyze(initial.P.benchmark.task('BAS-LOAD').prompt);
    const saved = clone(initial.P.saveWork());
    delete saved.dispatch.requestView;
    const restored = setup();
    restored.D.setRequestView('map');
    restored.storage.set(storageKey, JSON.stringify(saved));
    await restored.P.actions['restore-work']();
    assert.equal(restored.D.state.error, '');
    assert.equal(restored.D.state.requestView, 'auto');
    assertHomeView(renderRequest(restored), withDraft ? 'summary' : 'map');
  }
});
