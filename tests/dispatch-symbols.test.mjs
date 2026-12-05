import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {harness,clone} from '../app/tests/dynamic-harness.mjs';

const root=new URL('../app/',import.meta.url);
const catalog=JSON.parse(fs.readFileSync(new URL('data/file16-benchmark.json',root),'utf8'));
const source=fs.readFileSync(new URL('dispatch-symbols.js',root),'utf8');
function standalone() {
  const context=vm.createContext({});context.window=context;context.PA={};
  vm.runInContext(fs.readFileSync(new URL('math-renderer.js',root),'utf8'),context);
  vm.runInContext(source,context);return context.PA;
}
function setup() {
  const env=harness({benchmark:true,dispatch:true,manualTimers:true});
  if(!env.P.dispatchSymbols)vm.runInContext(source,env.scope);
  return {...env,D:env.P.dispatch,S:env.P.dispatchStream};
}
function assertTypeset(P,expression,label) {
  const html=P.mathHTML(expression,{label});assert.match(html,/<math\b/,label);assert.doesNotMatch(html,/ad-math-unavailable|ad-math-source/,label);
  return html;
}
function param(display,symbol) {const result=display.parameters.find(item=>item.symbol===symbol);assert.ok(result,'Missing parameter '+symbol);return result;}

test('all seven model projections render symbols while leaving numerical model bytes unchanged',()=>{
  const P=standalone();
  for(const entry of catalog.cases) {
    const compiled=clone(entry.compiled),before=JSON.stringify(compiled),display=P.dispatchSymbols.project(compiled);
    assert.equal(JSON.stringify(compiled),before,entry.id+' cannot mutate solver data');
    assert.equal(display.formulas.length,compiled.formulas.length);
    assert.equal(display.variables.length,compiled.variables.length);
    for(const row of [{id:'objective',expression:display.objective},...display.formulas]) {
      assertTypeset(P,row.expression,entry.id+' '+row.id);
      assert.doesNotMatch(row.expression,/(?:\d+\.\d+|\b(?:100|235|428|190|191|81|82)\b)/,entry.id+' '+row.id+' data literal must have a symbol');
    }
    for(const item of [...display.variables,...display.parameters])assertTypeset(P,item.symbol,item.name);
    assert.equal(param(display,'w_V').value,100);assert.equal(param(display,'w_{\\mathrm{sw}}').value,0.01);
    assert.equal(param(display,'S_B').value,100);assert.equal(param(display,'K_{\\max}').value,1);
  }
});

test('objective parameters retain weights and physical time conversion without changing curtailment or loss',()=>{
  const P=standalone(),display=P.dispatchSymbols.project(catalog.cases.find(item=>item.id==='Q1').compiled);
  assert.equal(param(display,'w_{\\mathrm{loss}}').value,1);
  assert.equal(param(display,'w_{\\mathrm{curt}}').value,10);
  assert.equal(param(display,'\\Delta t').value,0.25);
  assert.deepEqual(clone(param(display,'G_{\\mathrm{RE}}').value),['G81','G82']);
  assert.deepEqual(clone(param(display,'\\overline{P}^{\\mathrm{avail}}_g').value),[6,6]);
  const loss=3.1,slack=0.005,open=1,p81=5,p82=5.8;
  const symbolic=param(display,'w_{\\mathrm{loss}}').value*loss+param(display,'w_V').value*slack+param(display,'w_{\\mathrm{sw}}').value*open+param(display,'w_{\\mathrm{curt}}').value*param(display,'\\Delta t').value*(12-p81-p82);
  assert.equal(symbolic,loss+100*slack+0.01*open+10*0.25*((6-p81)+(6-p82)));
  const lossFormula=display.formulas.find(item=>item.id==='LOSS-PROXY').expression;
  assert.match(lossFormula,/S_B\\sum/);assert.match(lossFormula,/\^2/);assert.match(lossFormula,/\+2c_\\ell/,'Taylor cross-term is a structural coefficient');
  assert.match(display.formulas.find(item=>item.id==='SW-DISJUNCTION').expression,/1-z_\\ell/);
});

test('device and section mappings preserve direction, installed capacity and hard boundaries',()=>{
  const P=standalone(),by=id=>P.dispatchSymbols.project(catalog.cases.find(item=>item.id===id).compiled);
  const q1=by('Q1');assert.equal(param(q1,'P_{g_d}^{0}').value,6);assert.equal(param(q1,'\\Delta P_{g_d}^{\\mathrm{down}}').value,1);assert.equal(param(q1,'P_{g_d}^{\\mathrm{set}}').value,5);
  assert.equal(param(q1,'\\rho_\\ell').value,0.8);assert.equal(param(q1,'F_{\\ell_a}^{\\mathrm{rated}}').value,18.186533540094988);
  const q3=by('Q3');assert.equal(param(q3,'\\rho_G').value,0.55);assert.deepEqual(clone(param(q3,'C_g').value),[10,10]);assert.equal(param(q3,'\\overline P_G').value,11);
  const q4=by('Q4');assert.equal(param(q4,'\\overline F_s').value,14);assert.deepEqual(clone(param(q4,'L_s').value),['L190','L191']);assert.match(q4.formulas.find(item=>item.id==='Q4-SECTION').expression,/PF_\\ell/);assert.doesNotMatch(q4.formulas.find(item=>item.id==='Q4-SECTION').expression,/abs|\|/,'Directed section must not be changed into an absolute sum');
  for(const id of ['BAS-LOAD','BAS-VOLTAGE','BAS-RATING']) {const d=by(id);assert.ok(d.parameters.some(item=>item.value===catalog.cases.find(item=>item.id===id).spec.delta_pi[0].value));}
});

test('unknown expressions use reversible data tokens and keep powers and binary constants',()=>{
  const P=standalone(),model={objective:'\\min J=2.5x^2+7y',variables:[],formulas:[{id:'CUSTOM',name:'附加边界',expression:'V_{37}\\le1.08;\\quad z\\in\\{0,1\\};\\quad\\sum_{\\ell\\in C}(1-z_\\ell)\\le3'}]};
  const before=JSON.stringify(model),d=P.dispatchSymbols.project(model);
  assert.equal(JSON.stringify(model),before);assert.match(d.objective,/x\^2/);assert.match(d.formulas[0].expression,/\\\{0,1\\\}/);assert.match(d.formulas[0].expression,/1-z_\\ell/);
  assert.doesNotMatch(d.formulas[0].expression,/37|1\.08|\\le3/);
  assert.deepEqual(clone(d.parameters.map(item=>item.value)).sort((a,b)=>a-b),[1.08,2.5,3,7,37]);
  assertTypeset(P,d.objective,'generic objective');assertTypeset(P,d.formulas[0].expression,'generic formula');
  const changed=clone(catalog.cases[0].compiled);changed.objective+=' + 0.125r_g';
  const changedDisplay=P.dispatchSymbols.project(changed);
  assert.match(changedDisplay.objective,/r_g/,'A new objective term must not disappear because the remaining model resembles a known case');
  assert.ok(changedDisplay.parameters.some(item=>item.value===0.125));
});

test('additional voltage and opening constraints retain exact bounds with independent symbols',async()=>{
  const {P,D,s}=setup();
  await D.analyze(P.benchmark.task('Q2').prompt);await D.build();
  await D.addConstraint('将母线B3的电压范围设置为0.96至1.05 p.u.，允许主动开断的线路最多0条。');await D.build();
  const before=JSON.stringify(s.compiled),d=P.dispatchSymbols.project(s.compiled),added=d.formulas.filter(item=>item.addition);
  assert.equal(added.length,2);assert.equal(JSON.stringify(s.compiled),before);
  assert.ok(d.parameters.some(item=>item.value===0.96));assert.ok(d.parameters.some(item=>item.value===1.05));assert.ok(d.parameters.some(item=>item.name==='追加开断上限'&&item.value===0));
  for(const row of added) {assertTypeset(P,row.expression,row.name);assert.doesNotMatch(row.expression,/0\.96|1\.05|\\le0\b/);}
});

test('four-hour formulas use time and scenario symbols and preserve the original archive objective',async()=>{
  const {P,D,s}=setup();D.chooseExample('PLAN-4H');await D.analyze(D.state.input);await D.build();
  const before=JSON.stringify(s.compiled),d=P.dispatchSymbols.project(s.compiled);
  assert.equal(JSON.stringify(s.compiled),before);assert.equal(param(d,'N_T').value,16);assert.equal(param(d,'\\Delta t').value,0.25);
  assert.equal(param(d,'w_V').value,10000);assert.equal(param(d,'w_{\\mathrm{sw}}').value,0.0001);
  for(const row of [{name:'objective',expression:d.objective},...d.formulas]) {assertTypeset(P,row.expression,row.name);assert.doesNotMatch(row.expression,/\b(?:16|100|235|876|192)\b|0\.25|10\^/);}
  D.setRange('single');D.setRange('4h');await D.analyze(P.benchmark.task('Q1').prompt);await D.build();
  const expandedBefore=JSON.stringify(s.compiled),expanded=P.dispatchSymbols.project(s.compiled);
  assert.equal(JSON.stringify(s.compiled),expandedBefore);assert.match(expanded.objective,/J_\{\\mathrm\{base\}\}/);
  assert.equal(param(expanded,'N_T').value,16);assert.equal(param(expanded,'w_{\\mathrm{curt}}').value,10);
  for(const row of [{name:'objective',expression:expanded.objective},...expanded.formulas])assertTypeset(P,row.expression,row.name);
});

test('streamed and completed model cards share symbols; the combined menu exposes both variables and parameters',async()=>{
  const {P,D,S,s,control,clock}=setup();await D.analyze(P.benchmark.task('Q1').prompt);await D.build();s.page='model';s.tabs.model='studio';
  D.state.modelSection='objective';const complete=P.views.model();assert.match(complete,/变量与参数/);assert.doesNotMatch(complete,/<mn>100<|<mn>0\.01<|<mn>0\.25</);
  const compiled=clone(s.compiled),frames=[];
  // The live pane keeps the complete model visible as condition-linked
  // equations arrive. Its internal section hint does not change the live tab.
  control.reducedMotion=false;S.configure({durationMs:120,frameMs:12});
  const token=S.start({kind:'build',onUpdate(){frames.push({snapshot:S.snapshot(),html:P.views.model()});}});
  let done=false;const work=S.reveal(token,{conditions:D.conditions(),compiled,summary:D.summary()}).then(value=>{done=true;return value;});
  for(let n=0;n<100&&!done;n++){for(let i=0;i<12;i++)await Promise.resolve();if(clock.pending)clock.next();}
  await work;
  const equationFrames=frames.filter(frame=>frame.html.includes('data-dispatch-formula='));
  assert.ok(equationFrames.some(frame=>frame.snapshot.suggestedSection==='objective'&&frame.html.includes('data-dispatch-formula="objective"')));
  assert.ok(equationFrames.some(frame=>frame.snapshot.suggestedSection==='constraints'&&frame.html.includes('data-dispatch-formula="Q1-DISPATCH"')));
  for(const frame of equationFrames){
    assert.match(frame.html,/<math\b/);assert.match(frame.html,/ds-model-card/);
    assert.doesNotMatch(frame.html,/<mn>100<|<mn>0\.01<|<mn>0\.25</);
  }
  assert.equal(S.snapshot().suggestedSection,'variables');
  const active=P.views.model();assert.match(active,/data-symbol-kind="决策变量"/);assert.match(active,/data-symbol-kind="参数"/);assert.match(active,/<math\b/);
  S.complete(token);D.state.modelSection='variables';const combined=P.views.model();assert.match(combined,/data-symbol-kind="决策变量"/);assert.match(combined,/data-symbol-kind="参数"/);assert.match(combined,/网损代理权重/);assert.match(combined,/当前映射/);
  assert.equal(JSON.stringify(s.compiled),JSON.stringify(compiled));assert.equal(clock.pending,0);
});

test('complete-model cards only append and retain their display order after completion',async()=>{
  const {P,D,S,s,control,clock}=setup();
  await D.analyze(P.benchmark.task('Q1').prompt);await D.build();
  s.page='model';s.tabs.model='studio';D.state.modelSection='all';
  const compiled=clone(s.compiled),before=JSON.stringify(s.compiled),frames=[];
  const ids=html=>[...html.matchAll(/data-dispatch-formula="([^"]+)"/g)].map(match=>match[1]);
  control.reducedMotion=false;S.configure({durationMs:120,frameMs:12});
  const token=S.start({kind:'build',onUpdate(){frames.push({snapshot:S.snapshot(),html:D.workspaceUI.formulasHTML()});}});
  let done=false;const work=S.reveal(token,{conditions:D.conditions(),compiled}).then(()=>{done=true;});
  for(let n=0;n<100&&!done;n++){for(let i=0;i<12;i++)await Promise.resolve();if(clock.pending)clock.next();}
  await work;
  let previous=[];
  for(const frame of frames.filter(frame=>frame.snapshot.hasCompiled)){
    const displayed=ids(frame.html);
    assert.deepEqual(displayed.slice(0,previous.length),previous,'Existing MathML cards cannot be pushed down by a new earlier equation');
    assert.deepEqual(displayed,clone(frame.snapshot.displayFormulaIds));
    assert.doesNotMatch(frame.html,/data-dispatch-pending|is-skeleton/);
    if(frame.snapshot.visibleFormulaCount<frame.snapshot.formulaCount)assert.doesNotMatch(frame.html,/data-symbol-kind=/,'Variables follow the last equation instead of being repeatedly pushed down');
    previous=displayed;
  }
  assert.ok(previous.includes('Q1-DISPATCH'));S.complete(token);
  assert.deepEqual(ids(D.workspaceUI.formulasHTML()),previous,'Finishing preserves the live complete-model sequence');
  const projected=P.dispatchSymbols.project(compiled);
  D.state.modelSection='constraints';
  assert.deepEqual(ids(D.workspaceUI.formulasHTML()),projected.formulas.filter(row=>row.group!=='definition').map(row=>row.id));
  D.state.modelSection='objective';
  assert.deepEqual(ids(D.workspaceUI.formulasHTML()),['objective',...projected.formulas.filter(row=>row.group==='definition').map(row=>row.id)]);
  D.state.modelSection='all';assert.deepEqual(ids(D.workspaceUI.formulasHTML()),previous);
  assert.equal(JSON.stringify(s.compiled),before);assert.equal(clock.pending,0);
});

test('next-step cue is available only for a ready model, and auto dispatch is locked throughout its chain',async()=>{
  const {P,D,s}=setup();s.page='request';
  assert.doesNotMatch(P.views.request(),/class="[^"]*dw-next-step/);
  await D.analyze(P.benchmark.task('BAS-LOAD').prompt);const ready=P.views.request();
  assert.match(ready,/class="[^"]*dw-next-step[^>]*data-action="dispatch-build"[^>]*>下一步/);
  assert.match(ready,/data-action="dispatch-auto"/);assert.match(ready,/data-action="model-config-open"/);assert.match(ready,/data-action="system-data-open"/);
  s.busy=true;assert.doesNotMatch(P.views.request(),/class="[^"]*dw-next-step/);s.busy=false;
  const previous=D.isAutoRunning;D.isAutoRunning=()=>true;
  const locked=P.views.request();assert.match(locked,/data-action="dispatch-auto" disabled/);assert.match(locked,/data-action="dispatch-stop"/);assert.doesNotMatch(locked,/class="[^"]*dw-next-step/);D.isAutoRunning=previous;
});
