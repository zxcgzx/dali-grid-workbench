/** Multi-period operating results preserve the supplied quantities and scenario identities. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {harness, generateReady, confirmAll} from '../app/tests/dynamic-harness.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const resultBytes = fs.readFileSync(path.join(root, 'app/data/reference_result.json'));
const source = JSON.parse(resultBytes);
const clone = value => JSON.parse(JSON.stringify(value));
const near = (actual, expected, tolerance = 1e-8) => assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected}`);
const view = env => env.nodes.get('view').innerHTML;
const clean = html => assert.doesNotMatch(html, /NaN|undefined|本地打通|\bdemo\b|演示/i);

function environment() {
  const env = harness({benchmark: true});
  const baseFetch = env.scope.fetch;
  env.scope.fetch = async (url, options) => {
    if (String(url) === '/api/archive/ACOTS') {
      env.records.fetch.push({url: String(url), body: null});
      return new Response(resultBytes, {headers: {'Content-Type': 'application/json'}});
    }
    return baseFetch(url, options);
  };
  return env;
}

async function loaded() {
  const env = environment();
  await env.P.actions['load-archive']();
  assert.equal(env.s.page, 'result', env.records.toasts.at(-1));
  assert.equal(env.s.result.id, source.id, env.records.toasts.at(-1));
  assert.equal(env.s.result.origin, 'archive');
  assert.equal(env.s.tabs.result, 'benchmark');
  return env;
}

function change(env, id, value) {
  for (const listener of env.listeners.get('change') || []) listener({target: {id, value, dataset: {}}});
}

function period(env, index) {
  const target = {dataset: {period: String(index)}};
  const event = {target: {closest: selector => selector === '[data-period]' ? target : null}, preventDefault() {}};
  for (const listener of env.listeners.get('click') || []) listener(event);
}

test('published result retains 48 actual states, 235 generator rows and independently checked CSV quantities', () => {
  assert.equal(source.schema_version, 'operating-result.2');
  assert.equal(source.origin, 'archive');
  assert.equal(source.solver_executed_now, false);
  assert.equal(source.load_factor, 1.015);
  assert.equal(source.period_minutes, 15);
  assert.equal(source.comparison_available, false);
  near(source.objective, 29136.356776666024);
  assert.equal(source.source.archive_sha256, 'c9432ae320255871b37a970084546915057870184090c138ddc88779e682e994');
  assert.equal(source.source.executed_solver, 'IPOPT 3.14.20');
  assert.equal(source.flow_origin, 'reconstructed_from_voltage');
  assert.equal(source.flow_validation.source_validation_is_separate, true);
  near(source.objective_breakdown.reduce((sum, item) => sum + item.value, 0), source.objective);
  assert.equal(source.summary.iterations, 18);
  assert.deepEqual(source.scenarios.map(item => item.id), ['BASE', 'B0876', 'G0192']);
  assert.equal(source.devices.generators.length, 235);
  assert.deepEqual(source.devices.generators.slice(232).map(item => [item.id, item.bus]), [['G233', 'B314'], ['G234', 'B175'], ['G235', 'B176']]);
  const dimensions = {vm:905, va:905, pg:235, qg:235, pf:1000, qf:1000, pt:1000, qt:1000, branch_status:1000, gen_status:235};
  for (const scenario of source.scenarios) {
    assert.equal(scenario.periods.length, 16, scenario.id);
    assert.deepEqual(scenario.periods.map(p => p.t), Array.from({length:16}, (_,i) => i+1));
    assert.equal(new Set(scenario.periods.map(p => JSON.stringify([p.after.vm,p.after.pg,p.after.qg]))).size,16, scenario.id + ': 16 independently recorded states, not repeated copies of T01');
    for (const p of scenario.periods) {
      assert.equal(p.before, null, `${scenario.id}/T${p.t}: no supplied pre-adjustment solution`);
      for (const [key, count] of Object.entries(dimensions)) {
        assert.equal(p.after[key].length, count, `${scenario.id}/T${p.t}/${key}`);
        assert.ok(p.after[key].every(Number.isFinite), `${scenario.id}/T${p.t}/${key} must contain finite values`);
      }
      assert.equal(p.after.branch_status[16], 0, 'Line 17 remains open in every state');
      assert.ok(p.open_branches.includes('L17'));
      if (scenario.id === 'B0876') {
        assert.equal(p.after.branch_status[875], 0);
        near(p.after.pf[875], 0); near(p.after.qf[875], 0);
        near(p.after.pt[875], 0); near(p.after.qt[875], 0);
      }
      if (scenario.id === 'G0192') {
        assert.equal(p.after.gen_status[191], 0);
        near(p.after.pg[191], 0); near(p.after.qg[191], 0);
      }
    }
  }
  const anchors = {
    BASE: [[0.9618466052, 711.0116992272], [0.96236988, 447.6332620585]],
    B0876: [[0.956635786, 711.1105444668], [0.956569263, 448.4750647739]],
    G0192: [[0.9735316337, 720.195641334], [0.9701338896, 448.515955125]]
  };
  for (const scenario of source.scenarios) for (const [j, index] of [0,15].entries()) {
    near(scenario.periods[index].after.vm[0], anchors[scenario.id][j][0], 5e-10);
    near(scenario.periods[index].after.pg[233], anchors[scenario.id][j][1], 5e-10);
  }
  const base = source.scenarios[0].periods;
  near(base[0].after.pg[0], 13.878399975556336);
  near(base[0].after.qg[0], 2.594687855164446);
  near(base[0].after.vm[0], 0.9618466051812176);
  near(base[0].after.va[0], 15.523910947702218 * Math.PI / 180);
  near(base[15].after.pg[234], 3.5734179999999496);
  assert.equal(source.validation.original_voltage_limits_pass, false);
  assert.equal(source.validation.AC_states_pass, 48);
  assert.equal(source.metrics.N1.checks_total, 19696);
  near(source.metrics.N1.pass_rate_relative, 0.47547725426482534);
  near(source.metrics.N1.pass_rate_strict, 0);
  near(source.metrics.loss_energy_MWh, 470.25085487802556);
});

test('the result boundary rejects an incomplete device array instead of showing the wrong generator rows', async () => {
  const {P} = environment();
  assert.doesNotThrow(() => P.validateOperatingResult(clone(source)));
  const broken = clone(source);
  broken.scenarios[0].periods[0].after.pg.pop();
  assert.throws(() => P.validateOperatingResult(broken));
  const unknown = clone(source);
  unknown.devices.generators[234].bus = 'B99999999';
  assert.throws(() => P.validateOperatingResult(unknown));
  for (const scenarioIndex of [0,1,2]) {
    const missing = clone(source);
    missing.scenarios[scenarioIndex].periods.splice(7,1);
    assert.throws(() => P.validateOperatingResult(missing), /运行时段数据不完整/);
    const duplicate = clone(source);
    duplicate.scenarios[scenarioIndex].periods[15].t=1;
    assert.throws(() => P.validateOperatingResult(duplicate), /运行时段内容不正确/);
  }
});

test('scenario and period controls update real quantities and preserve the 235-row generator mapping', async () => {
  const env = await loaded(), {P,s,nodes} = env;
  assert.equal(P.resultGenerators().length, 235);
  assert.equal(P.resultGenIndex().G235, 234);
  assert.equal(P.case.generators.length, 237, 'The business-model source network must remain unchanged');
  for (const scenario of source.scenarios) {
    change(env, 'result-scenario', scenario.id);
    assert.equal(s.resultScenario, scenario.id);
    for (const index of Array.from({length:16}, (_,i)=>i)) {
      period(env,index);
      assert.equal(s.period,index);
      near(P.period().after.vm[0], scenario.periods[index].after.vm[0]);
      assert.deepEqual(clone(P.measurements()),clone(scenario.periods[index].after));
      near(P.metrics().pg,scenario.periods[index].after.pg.reduce((sum,value)=>sum+value,0));
      assert.equal(P.isOpen('L876'),scenario.id==='B0876');
      for (const tab of [0,7,15].includes(index)?['benchmark','map','generators','voltage','matrix','compare','process']:['benchmark']) {
        P.actions['result-tab']({dataset:{tabId:tab}});
        clean(view(env));
      }
    }
  }
  s.selection='G233';
  const detail=P.objectDetail();
  assert.match(detail,/B314/);
  assert.doesNotMatch(detail,/B175/);
  P.actions['result-tab']({dataset:{tabId:'generators'}});
  change(env,'chart-generator','G235');
  assert.match(view(env),/G235/);
  assert.match(view(env),/B176/);
  assert.doesNotMatch(view(env),/G237|调整前|调整后/);
  P.actions['result-tab']({dataset:{tabId:'compare'}});
  assert.match(view(env),/时段对比/);
  change(env,'result-compare-period','0');
  assert.equal(s.resultComparePeriod,0);
  clean(view(env));
  assert.doesNotMatch(view(env),/调整前|调整后/);
  assert.ok(nodes.get('taskbar').innerHTML.includes('16'));
});

test('report and JSON exports describe the selected multi-period solution without borrowing a different model', async () => {
  const env=environment(),{P,s,records}=env;
  await generateReady(env,P.benchmark.task('Q1').prompt);
  confirmAll(env);await P.dynamic.apply();
  assert.equal(s.compiled.spec.benchmark.id,'Q1');
  await P.actions['load-archive']();
  change(env,'result-scenario','B0876');
  P.actions['export-run']();
  const report=records.downloads.at(-1);
  assert.equal(report.mime,'text/html');
  assert.match(report.name,/\.html$/);
  assert.match(report.value,/多时段运行优化/);
  assert.equal([...report.value.matchAll(/<td>T(?:0[1-9]|1[0-6])<\/td>/g)].length,48,'Report contains every period in all three operating modes');
  for(const scenario of source.scenarios){
    assert.ok(report.value.includes('data-result-period-summary="'+scenario.id+'"'));
    for(const period of scenario.periods){
      const row=report.value.match(new RegExp('<tr data-result-period="'+period.t+'" data-scenario="'+scenario.id+'"[^>]*>([\\s\\S]*?)<\\/tr>'));
      assert.ok(row,scenario.id+' / T'+period.t+' exists in the complete report');
      assert.ok(row[1].includes(P.num(period.after.pg.reduce((sum,value)=>sum+value,0),6)),scenario.id+' / T'+period.t+' has its own generation values');
    }
  }
  assert.doesNotMatch(report.value,/data-benchmark-reference="Q1"|235号线调整前|81号机组从当前实发调减1/);
  clean(report.value);
  P.actions['export-result']();
  const data=records.downloads.at(-1).value;
  assert.equal(data.id,source.id);
  assert.equal(data.scenarios.length,3);
  assert.equal(data.periods.length,16);
  assert.equal(data.periods[0].after.pg.length,235);
  assert.equal(data.periods[0].after.branch_status[875],0);
  assert.equal(data.question_id,undefined);
  assert.deepEqual(data.scenarios,clone(source.scenarios));
});
