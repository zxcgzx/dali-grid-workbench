/** The complete supplied horizon and a model's own answer remain separate, reachable results. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {harness,clone,confirmAll,generateReady} from '../app/tests/dynamic-harness.mjs';

const source=JSON.parse(fs.readFileSync(new URL('../app/data/reference_result.json',import.meta.url)));
const view=env=>env.nodes.get('view').innerHTML;
const scopeButton=(env,scope)=>[...view(env).matchAll(/<button\b[^>]*>/g)].some(([tag])=>tag.includes('data-action="result-scope"')&&tag.includes('data-scope="'+scope+'"')&&!/\sdisabled(?:\s|=|>)/.test(tag));
const switchScope=(env,scope)=>env.P.actions['result-scope']({dataset:{scope}});

async function complete(id='BAS-LOAD'){
  const env=harness({benchmark:true});
  await generateReady(env,env.P.benchmark.task(id).prompt);
  confirmAll(env);await env.P.dynamic.apply();
  await env.P.actions['confirm-and-compute']();
  assert.equal(env.s.page,'result',env.records.toasts.at(-1));
  assert.equal(env.s.modelResult.question_id,id);
  return env;
}

function change(env,id,value){
  for(const listener of env.listeners.get('change')||[])listener({target:{id,value,dataset:{}}});
}
function selectPeriod(env,index){
  const target={dataset:{period:String(index)}};
  for(const listener of env.listeners.get('click')||[])listener({target:{closest:selector=>selector==='[data-period]'?target:null},preventDefault(){}});
}

test('L-Bas completion directly exposes all 16 periods while preserving its own model-bound parameter answer',async()=>{
  const env=await complete(),{P,s}=env;
  assert.equal(s.resultScope,'operating');
  assert.equal(s.result,s.operatingResult);
  assert.equal(s.result.id,source.id);
  assert.equal(s.result.periods.length,16);
  assert.equal(s.result.scenarios.length,3);
  assert.equal(s.result.question_id,undefined);
  assert.equal(P.resultGenerators().length,235);
  for(let i=0;i<16;i++)assert.ok(view(env).includes('data-period="'+i+'"'),'Visible period T'+(i+1));
  assert.ok(scopeButton(env,'operating'));
  assert.ok(scopeButton(env,'model'));
  assert.equal(P.currentModelResult(),s.modelResult);
  assert.equal(P.modelResultCurrent(),true);
  assert.equal(s.modelResult.periods.length,1);
  assert.equal(s.modelResult.periods[0].after.pg.length,237);
  assert.equal(s.modelResult.spec_hash,s.compiled.spec_hash);
  assert.equal(s.modelResult.model_version,s.active);
  assert.ok(P.seven().every(step=>step[3]));
  const parameter=clone(s.modelResult);
  await switchScope(env,'model');
  assert.equal(s.resultScope,'model');
  assert.equal(s.result,s.modelResult);
  assert.deepEqual(clone(s.result),parameter);
  assert.equal(P.resultGenerators().length,237);
  assert.match(view(env),/data-benchmark-reference="BAS-LOAD"/);
  assert.ok(scopeButton(env,'operating'));
  await switchScope(env,'operating');
  assert.deepEqual(clone(s.modelResult),parameter);
  assert.equal(s.result.periods.length,16);
  assert.equal(P.resultGenerators().length,235);
  assert.ok(P.seven().every(step=>step[3]));
});

test('each result scope restores its own period, scenario, tab, chart and device selection',async()=>{
  const env=await complete('BAS-RATING'),{P,s}=env;
  change(env,'result-scenario','G0192');
  selectPeriod(env,15);
  change(env,'chart-generator','G235');
  P.actions['result-tab']({dataset:{tabId:'matrix'}});
  s.selection='G235';
  const operatingBefore=clone(s.result.scenarios);
  await switchScope(env,'model');
  assert.equal(s.period,0);
  assert.equal(P.period().t,1);
  assert.equal(P.resultGenerators().length,237);
  change(env,'chart-generator','G237');
  P.actions['result-tab']({dataset:{tabId:'generators'}});
  s.selection='G237';
  const parameterBefore=clone(s.result);
  await switchScope(env,'operating');
  assert.equal(s.period,15);
  assert.equal(P.period().t,16);
  assert.equal(s.resultScenario,'G0192');
  assert.equal(s.tabs.result,'matrix');
  assert.equal(s.chartGen,'G235');
  assert.equal(s.selection,'G235');
  assert.equal(P.resultGenerators().length,235);
  assert.equal(P.period().after.gen_status[191],0);
  assert.deepEqual(clone(s.result.scenarios),operatingBefore);
  await switchScope(env,'model');
  assert.equal(s.period,0);
  assert.equal(s.tabs.result,'generators');
  assert.equal(s.chartGen,'G237');
  assert.equal(s.selection,'G237');
  assert.deepEqual(clone(s.result),parameterBefore);
  assert.equal(P.modelResultCurrent(),true);
});

test('L-Pro keeps its own answer selected and offers the complete horizon without replacing that answer',async()=>{
  const env=await complete('Q2'),{P,s}=env;
  assert.equal(s.resultScope,'model');
  assert.equal(s.result.question_id,'Q2');
  const model=clone(s.result);
  assert.ok(scopeButton(env,'operating'));
  await switchScope(env,'operating');
  assert.equal(s.result.periods.length,16);
  assert.equal(P.modelResultCurrent(),true);
  assert.ok(P.seven().every(step=>step[3]));
  await switchScope(env,'model');
  assert.deepEqual(clone(s.result),model);
  assert.deepEqual(clone(P.period().open_branches),['L153','L428']);
});

test('a modified model loses its own completion while the independent 16-period archive stays readable',async()=>{
  const env=await complete(),{P,s,records}=env;
  const stored=clone(s.modelResult),archive=clone(s.operatingResult.scenarios);
  P.invalidate('修改当前负荷参数');
  assert.equal(P.modelResultCurrent(),false);
  assert.ok(P.seven().filter(step=>['solve','result'].includes(step[0])).every(step=>step[3]===false));
  await switchScope(env,'operating');
  assert.equal(s.result.periods.length,16);
  assert.deepEqual(clone(s.result.scenarios),archive);
  assert.equal(P.resultCurrent(),true,'The archive is available independently');
  assert.equal(P.modelResultCurrent(),false,'Its availability is not proof of the modified model result');
  assert.ok(P.seven().filter(step=>['solve','result'].includes(step[0])).every(step=>step[3]===false));
  P.actions['export-result']();
  assert.equal(records.downloads.at(-1).value.question_id,undefined);
  assert.equal(records.downloads.at(-1).value.scenarios.length,3);
  assert.equal(P.resultCurrent(stored),false);
  assert.equal(scopeButton(env,'model'),false);
});

test('archive-only browsing cannot mark a pending model as calculated or inherit its question identity',async()=>{
  const env=harness({benchmark:true}),{P,s}=env;
  await generateReady(env,P.benchmark.task('BAS-VOLTAGE').prompt);
  confirmAll(env);await P.dynamic.apply();
  await switchScope(env,'operating');
  assert.equal(s.resultScope,'operating');
  assert.equal(s.result.question_id,undefined);
  assert.equal(P.modelResultCurrent(),false);
  assert.ok(P.seven().filter(step=>['solve','result'].includes(step[0])).every(step=>step[3]===false));
  assert.equal(scopeButton(env,'model'),false);
});
