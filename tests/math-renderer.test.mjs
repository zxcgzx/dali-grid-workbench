import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const context={window:{PA:{}}};
vm.runInNewContext(fs.readFileSync(path.join(root,'app/math-renderer.js'),'utf8'),context);
const render=context.window.PA.mathHTML;
const mathOnly=html=>html.match(/<math\b[\s\S]*<\/math>/)?.[0];

test('all current File16 and generic AC/DC engine expressions render without changing the model',()=>{
  const fixture=spawnSync(process.env.PYTHON||'python3',['-c',`
import engine,json
catalog=json.loads((engine.ROOT/'data/file16-benchmark.json').read_text(encoding='utf-8'))
specs=[engine.analyze(s['prompt']) for s in catalog['cases']]
for base in ['AC-OPF','DC-OPF']:
    s=engine.default_spec()
    s['omega']['base_model']=base
    s['s']['types']=['OPF','OTS','DISPATCH','UC']
    s['s']['security']='N-1'
    s['s']['constraints']=[{'kind':'max_open','value':2},{'kind':'switch_budget','value':4},{'kind':'ramp','value':12.5},{'kind':'min_hold','value':3}]
    s['s']['objectives']=[{'kind':k,'weight':1.25} for k in ['redispatch','voltage_deviation','economy','reliability','renewable','line_loading']]
    specs.append(s)
print(json.dumps({'case_ids':[s['id'] for s in catalog['cases']], 'compiled':[engine.compile_spec(s) for s in specs]},ensure_ascii=False))
`],{cwd:path.join(root,'app'),encoding:'utf8',maxBuffer:8*1024*1024});
  assert.equal(fixture.status,0,fixture.stderr);
  const {case_ids,compiled}=JSON.parse(fixture.stdout),unchanged=JSON.stringify(compiled),xml=[];
  for(const id of ['Q1','Q2','Q3','Q4'])assert.ok(case_ids.includes(id),'Missing benchmark expression coverage: '+id);
  assert.equal(compiled.length,case_ids.length+2);
  const expectedExpressions=compiled.reduce((count,c)=>count+1+c.formulas.length+c.variables.length,0);
  for(const c of compiled){
    for(const [id,expression] of [['objective',c.objective],...c.formulas.map(f=>[f.id,f.expression]),...c.variables.map(v=>[v.name,v.symbol])]){
      const html=render(expression,{compiled:c,id});
      assert.ok(mathOnly(html),'No rendered math for '+id+': '+expression);
      assert.doesNotMatch(html,/ad-math-unavailable/);
      xml.push(mathOnly(html));
    }
  }
  assert.equal(xml.length,expectedExpressions);
  assert.equal(JSON.stringify(compiled),unchanged,'Rendering must not change compiled models');
  const parsed=spawnSync(process.env.PYTHON||'python3',['-c','import json,sys,xml.etree.ElementTree as E; [E.fromstring(x) for x in json.load(sys.stdin)]'],{input:JSON.stringify(xml),encoding:'utf8'});
  assert.equal(parsed.status,0,parsed.stderr);
});

test('File16 objective sums, loss compensation, device subscripts and hard limits retain mathematical structure',()=>{
  const catalog=JSON.parse(fs.readFileSync(path.join(root,'app/data/file16-benchmark.json'),'utf8'));
  const task=id=>catalog.cases.find(item=>item.id===id);
  const formula=(id,key)=>task(id).compiled.formulas.find(item=>item.id===key);
  const objective=mathOnly(render(task('Q1').compiled.objective));
  assert.equal((objective.match(/<munder>/g)||[]).length,2,'Voltage and switching sums need their own limits');
  for(const coefficient of ['100','0.01','10','0.25'])assert.ok(objective.includes('<mn>'+coefficient+'</mn>'),coefficient);
  const loss=mathOnly(render(formula('Q1','LOSS-PROXY').expression));
  assert.equal((loss.match(/<munder>/g)||[]).length,2,'Candidate and noncandidate loss sums must both be explicit');
  assert.match(loss,/<mo>∉<\/mo>/);
  assert.match(loss,/<mover[^>]*accent="true"/,'Loss proxy hat must be a mathematical accent');
  assert.doesNotMatch(loss,/[Σˡᵢɢᴅˢʳ]/,'Compact source indices must be converted to real MathML scripts');
  const q1=mathOnly(render(formula('Q1','Q1-ALARM').expression));
  assert.match(q1,/<mn>14\.549226832075991<\/mn>/);
  assert.match(q1,/<mo>≤<\/mo>/);
  assert.match(q1,/<mi>F<\/mi>/);assert.match(q1,/<mi>T<\/mi>/,'Both branch-end measurements must remain present');
  const q3=mathOnly(render(formula('Q3','Q3-GROUP').expression));
  assert.match(q3,/<mn>0\.55<\/mn>/);assert.match(q3,/<mn>11<\/mn>/);
  assert.ok((q3.match(/<msub>/g)||[]).length>=2,'Both generator identifiers must be subscripts');
  const q4=mathOnly(render(formula('Q4','Q4-SECTION').expression));
  assert.match(q4,/<mn>14<\/mn>/);assert.match(q4,/<mo>≤<\/mo>/);
  assert.ok((q4.match(/<msub>|<msubsup>/g)||[]).length>=2,'Both directional branch identifiers must retain scripts');
  assert.doesNotMatch(q4,/<mo[^>]*>\|<\/mo>/,'Directed section sum must not become an absolute sum');
  assert.equal(task('Q2').spec.s.objectives.some(item=>item.kind==='renewable'),false);
  assert.equal(task('Q2').compiled.formulas.some(item=>item.id==='CURTAILMENT'),false);
  assert.equal(task('Q4').spec.s.constraints.some(item=>item.kind==='group_cap'),false);
  assert.equal(task('Q4').compiled.formulas.some(item=>item.id==='Q3-GROUP'),false);
  const generator=task('Q1').compiled.variables.find(item=>item.name==='机组有功出力');
  assert.equal(generator.unit,'p.u.');
  assert.match(mathOnly(render(generator.symbol)),/<msub><mi>p<\/mi><mi>g<\/mi><\/msub>/);
  const angle=mathOnly(render(formula('Q1','CANDIDATE-ANGLE').expression));
  assert.match(angle,/<mn>0\.35<\/mn>/);assert.match(angle,/<mn>0\.05<\/mn>/);
  for(const id of ['Q1','Q2','Q3','Q4']){
    const item=task(id);
    assert.equal(item.compiled.variables.reduce((total,variable)=>total+variable.size,0),item.reference_result.variable_count);
    assert.equal(item.compiled.scale.integer,item.reference_result.binary_count);
  }
});

test('power-balance limits, bus/time subscripts and voltage square retain their meaning',()=>{
  const html=render('Σg∈Gᵢ Pɢ,ₜ − Pᴅ,ᵢ,ₜ = Σl∈δ⁺(i) Pˢˡ,ₜ + Σl∈δ⁻(i) Pʳˡ,ₜ + Gˢᵢ V²ᵢ,ₜ');
  assert.equal((html.match(/<munder>/g)||[]).length,3);
  assert.match(html,/<mi>g<\/mi><mo>∈<\/mo><msub><mi>G<\/mi><mi>i<\/mi>/);
  assert.match(html,/<mi>D<\/mi><mo>,<\/mo><mi>i<\/mi><mo>,<\/mo><mi>t<\/mi>/);
  assert.match(html,/<msubsup><mi>V<\/mi><mrow><mi>i<\/mi><mo>,<\/mo><mi>t<\/mi><\/mrow><mrow><mn>2<\/mn>/);
  assert.equal((html.match(/<mo>=<\/mo>/g)||[]).length,1);
});

test('DC denominator, multi-line branch limits and real decimal thresholds are preserved',()=>{
  const dc=render('fˡ,ₜ = zˡ,ₜ · baseMVA/(xˡ τˡ) · (θᵢ,ₜ−θⱼ,ₜ−φˡ)');
  assert.match(dc,/<mfrac>/);assert.match(dc,/<mi>τ<\/mi>/);assert.match(dc,/<mi>φ<\/mi>/);
  const branch=render('|Sˢˡ,ₜ|² ≤ (zˡ,ₜ Sˡ,max)²；|Sʳˡ,ₜ|² ≤ (zˡ,ₜ Sˡ,max)²');
  assert.equal((branch.match(/<mtr>/g)||[]).length,2);
  assert.equal((branch.match(/<mo>≤<\/mo>/g)||[]).length,2);
  assert.match(render('|Pɢ,ₜ−Pɢ,ₜ₋₁| ≤ 12.5 MW'),/<mn>12\.5<\/mn>/);
});

test('received LaTeX is rendered as fractions, roots, scripts, limits and aligned rows',()=>{
  const expressions=[
    String.raw`\[ \min_{x} \sum_{i=1}^{n} \frac{(x_i-\mu)^2}{\sigma_i^2} \]`,
    String.raw`\sqrt[3]{a^2+b^2}`,String.raw`\left|\frac{x_{i,t}}{y}\right|\leq 2`,
    String.raw`\begin{aligned} P_{g,t}&\leq P_g^{\max} \\ Q_{g,t}&\geq Q_g^{\min}\end{aligned}`,
    String.raw`\sum_{i\in N} x_i \leq 12\quad\text{运行约束}`
  ];
  for(const source of expressions){const html=render(source);assert.ok(mathOnly(html),source);assert.doesNotMatch(mathOnly(html),/\\(?:frac|sum|text|begin)/);}
  assert.match(render(expressions[0]),/<munderover>/);
  assert.match(render(expressions[1]),/<mroot>/);
  assert.equal((render(expressions[3]).match(/<mtr>/g)||[]).length,2);
  assert.match(render(expressions[4]),/<mtext>运行约束<\/mtext>/);
});

test('unknown or malformed notation is explicit and never substituted with a different formula',()=>{
  for(const source of [String.raw`\unsupported{x}`,String.raw`\frac{1}`,String.raw`x_{i`,String.raw`\href{javascript:alert(1)}{x}`]){
    const html=render(source);assert.match(html,/ad-math-unavailable/);assert.doesNotMatch(html,/<math\b/);assert.match(html,/<details class="ad-math-source">/);
  }
});

test('untrusted expressions and labels cannot inject HTML or MathML attributes',()=>{
  const source=String.raw`\text{<img src=x onerror="alert(1)">}`;
  const html=render(source,{label:'"><svg onload=alert(1)>'});
  assert.doesNotMatch(html,/<img|<svg|onload="|onerror="/);
  assert.match(html,/&lt;img/);assert.match(html,/&quot;/);
  const fallback=render(String.raw`\href{<script>alert(1)</script>}{x}`);
  assert.doesNotMatch(fallback,/<script>/);assert.match(fallback,/&lt;script&gt;/);
});

test('inline symbols stay inline and excessive input fails safely',()=>{
  assert.match(render('ΔP⁺ / ΔP⁻',{inline:true}),/^<span class="ad-math is-inline"><math[^>]+display="inline"/);
  assert.match(render('x'.repeat(16001)),/ad-math-unavailable/);
  assert.match(render('{'.repeat(50)+'x'+'}'.repeat(50)),/ad-math-unavailable/);
});
