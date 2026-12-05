import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import test, {after} from 'node:test';
import {buildPortable} from '../scripts/build-portable.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const types = {'.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.json':'application/json; charset=utf-8', '.geojson':'application/geo+json; charset=utf-8', '.png':'image/png', '.svg':'image/svg+xml', '.ico':'image/x-icon', '.zip':'application/zip', '.woff2':'font/woff2'};
const blocked = new Set(['source','tests','docs','tools','reference','references','runtime','artifacts','node_modules','__pycache__']);
const assets = {};
async function collect(directory, prefix = '') {
  for (const entry of await fs.readdir(directory, {withFileTypes:true})) {
    if (entry.name.startsWith('.') || blocked.has(entry.name) || entry.isSymbolicLink()) continue;
    const relative = prefix + entry.name;
    if (entry.isDirectory()) { await collect(path.join(directory, entry.name), relative + '/'); continue; }
    if (!entry.isFile() || !types[path.extname(entry.name)] || ['package.json','VERIFICATION.json','source_manifest.json','file16-evidence.json'].includes(entry.name)) continue;
    const bytes = await fs.readFile(path.join(directory, entry.name));
    assets['/' + relative] = Object.freeze({type:types[path.extname(entry.name)], body:bytes.toString('base64'), hash:digest(bytes)});
  }
}
await collect(path.join(root, 'app'));
Object.freeze(assets);
const temporary = await fs.mkdtemp(path.join(root, '.portable-test-'));
after(() => fs.rm(temporary, {recursive:true, force:true}));
const built = await buildPortable({root:temporary, assets});
const html = await fs.readFile(built.output, 'utf8');
const entry = Buffer.from(assets['/index.html'].body, 'base64').toString('utf8');
const scriptBlocks = source => [...source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)].map(([,attrs,source]) => ({attrs,source}));
const blocks = scriptBlocks(html);
const mapBlock = blocks.find(block => /\bid="ad-portable-assets"/.test(block.attrs));
const embedded = JSON.parse(mapBlock.source);
const clone = value => JSON.parse(JSON.stringify(value));

async function runtime({source = html, scripts = blocks, initialize = true} = {}) {
  const nodes = new Map(), storage = new Map(), timers = new Set();
  const records = {network:[], fetch:[], toasts:[], downloads:[]};
  function element(id = '') {
    return {id, innerHTML:'', textContent:'', value:'', dataset:{}, disabled:false,
      scrollTop:0, scrollHeight:400, selectionStart:0, selectionEnd:0,
      classList:{add(){}, remove(){}, toggle(){}}, style:{setProperty(){}, removeProperty(){}},
      addEventListener(){}, setAttribute(){}, querySelectorAll(){return [];}, querySelector(){return null;},
      matches(){return false;}, closest(){return null;}, focus(){document.activeElement=this;},
      setSelectionRange(start,end){this.selectionStart=start;this.selectionEnd=end;},
      scrollIntoView(){}, showModal(){this.open=true;}, close(){this.open=false;}, click(){}};
  }
  const markup = source.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>|<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, '');
  for (const [,id] of markup.matchAll(/\bid="([^"]+)"/g)) nodes.set(id, element(id));
  for (const id of ['dm-model-body','dm-messages','ad-portable-assets']) nodes.set(id, element(id));
  nodes.get('ad-portable-assets').textContent = scripts.find(block => /\bid="ad-portable-assets"/.test(block.attrs)).source;
  const document = {activeElement:null, documentElement:element('html'), body:element('body'),
    getElementById:id=>nodes.get(id)||null, querySelector(){return null;}, querySelectorAll(){return [];},
    createElement:element, addEventListener(){}};
  const scope = vm.createContext({console, document,
    location:{href:new URL('file:///C:/Users/BUG终结者/Desktop/A+D/打开平台.html').href},
    localStorage:{getItem:key=>storage.get(key)||null, setItem:(key,value)=>storage.set(key,String(value)), removeItem:key=>storage.delete(key)},
    fetch:async(...args)=>{records.network.push(args);throw Error('Network access is forbidden');},
    crypto:undefined, TextDecoder, TextEncoder, Uint8Array, AbortController, DOMException, Response, Request, ReadableStream, URL, URLSearchParams, Blob,
    navigator:{}, confirm:()=>true, matchMedia:()=>({matches:true}), scrollTo(){},
    atob:value=>Buffer.from(value,'base64').toString('binary'), btoa:value=>Buffer.from(value,'binary').toString('base64'),
    setTimeout(fn,delay){const timer=setTimeout(()=>{timers.delete(timer);fn();},delay);timer.unref?.();timers.add(timer);return timer;},
    clearTimeout(timer){timers.delete(timer);clearTimeout(timer);}
  });
  scope.window = scope;
  for (const block of scripts) {
    if (/\btype="application\/json"/.test(block.attrs)) continue;
    vm.runInContext(block.source, scope, {filename:(block.attrs.match(/data-portable-source="([^"]+)"/)||[])[1]||'portable-bootstrap.js'});
    if (/\bid="ad-portable-runtime"/.test(block.attrs)) {
      const fetch = scope.fetch;
      scope.fetch = (...args) => {records.fetch.push(String(args[0]?.url??args[0]));return fetch(...args);};
    }
  }
  const close = () => {for(const timer of timers) clearTimeout(timer);timers.clear();};
  if (!initialize) return {scope,nodes,records,close};
  // Observe the actual application init launched by ad-shell.js. It is not replaced
  // or preloaded with fixtures, and every response comes from the embedded file.
  for (let attempt=0;attempt<100&&(!scope.PA?.case||!scope.PA?.entities||!scope.PA?.benchmark?.task('Q4'));attempt++) await new Promise(resolve=>setImmediate(resolve));
  const P=scope.PA;
  assert.ok(P?.case, nodes.get('view')?.innerHTML||'Portable application did not initialize');
  assert.equal(P.benchmark.task('Q4').id,'Q4');
  assert.equal(P.case.buses.length,905);
  assert.equal(P.state.prompt,'');
  assert.equal(P.state.page,'request');
  assert.equal(P.state.result,null);
  assert.ok(P.dispatch,'The portable entry must load the full four-step workflow');
  assert.ok(P.dispatchPresentation,'The portable entry must ship the same independent presentation controller');
  assert.equal(typeof P.dispatchPresentation.nextFrame,'function');
  assert.equal(typeof P.dispatchPresentation.pause,'undefined');
  assert.equal(typeof P.dispatchPresentation.skip,'undefined');
  // Numerical/data regressions run without wall-clock presentation waits;
  // the timed controller/stream suites exercise the production defaults.
  P.dispatchPresentation.configure({enabled:false});
  P.dispatchStream.configure({enabled:false});
  P.toast=message=>records.toasts.push(String(message));
  P.download=(name,value,mime)=>records.downloads.push({name,value:clone(value),mime});
  return {P,s:P.state,scope,nodes,records,close};
}

test('portable build embeds original bytes, stylesheet/script order and every visible asset', () => {
  assert.equal(built.bytes,Buffer.byteLength(html));
  assert.equal(built.sha256,digest(html));
  assert.equal(built.assetCount,Object.keys(assets).length);
  assert.match(built.output,/dist[\\/]portable[\\/]打开平台\.html$/);
  assert.deepEqual(Object.keys(embedded).sort(),Object.keys(assets).sort());
  for(const [key,asset] of Object.entries(embedded)) {
    assert.equal(digest(Buffer.from(asset.body,'base64')),assets[key].hash,key);
    assert.equal(asset.hash,assets[key].hash,key);
  }
  const originalScripts=[...entry.matchAll(/<script\s+src="([^"]+)"/g)].map(match=>'/'+match[1]);
  assert.deepEqual(blocks.filter(block=>/data-portable-source=/.test(block.attrs)).map(block=>block.attrs.match(/data-portable-source="([^"]+)"/)[1]),originalScripts);
  const expectedCSS=[...entry.matchAll(/<link\s+rel="stylesheet"\s+href="([^"]+)"/g)].map(match=>'/'+match[1]);
  assert.deepEqual([...html.matchAll(/<style data-portable-source="([^"]+)"/g)].map(match=>match[1]),expectedCSS);
  const markup=html.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>|<style\b[^>]*>[\s\S]*?<\/style\s*>/gi,'');
  for(const [,value]of markup.matchAll(/\b(?:src|href)="([^"]+)"/g)) assert.match(value,/^(?:data:|#)/);
  for(const [,css]of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    assert.doesNotMatch(css,/@import\b/i);
    for(const [,quoted]of css.matchAll(/url\(\s*("[^"]*"|'[^']*'|[^)]*)\s*\)/gi)) assert.match(quoted.replace(/^['"]|['"]$/g,''),/^(?:data:|#)/);
  }
  assert.match(markup,/connect-src 'none'/);
  assert.doesNotMatch(markup,/\bdemo\b|本地打通/i);
});

test('generated file opens the single input and completes all seven four-step flows without network, Python or Web Crypto', async () => {
  const env=await runtime(),{P,s,nodes,records}=env,D=P.dispatch;
  try {
    assert.equal(s.page,'request');
    assert.equal(s.prompt,'');
    assert.equal(s.draft,null);
    assert.equal(s.result,null);
    assert.equal(P.seven().length,4);
    assert.deepEqual(Array.from(P.seven(),step=>step[0]),['request','model','solve','result']);
    assert.ok(!records.fetch.includes('/api/archive/ACOTS'),'The entry must not load a multi-period answer automatically');
    assert.match(nodes.get('view').innerHTML,/id="dispatch-message"/);
    assert.doesNotMatch(nodes.get('view').innerHTML,/NaN|undefined|本地打通|\bdemo\b/i);
    const parameterObjectives = [];
    for(const id of ['Q1','Q2','Q3','Q4','BAS-LOAD','BAS-VOLTAGE','BAS-RATING']) {
      const parameter = id.startsWith('BAS-'),task=P.benchmark.task(id);
      await D.analyze(task.prompt);
      assert.equal(s.page,'request');
      assert.equal(s.draft.level,parameter?'L-Bas':'L-Pro');
      assert.equal(s.draft.R.periods,1);
      await D.build();
      assert.equal(s.page,'model');
      assert.equal(s.confirmed,false);
      assert.match(nodes.get('view').innerHTML,/<math\b/);
      await D.run();
      assert.equal(s.page,'solve',D.state.error);
      assert.match(nodes.get('view').innerHTML,/data-action="dispatch-open-result"[^>]*>下一步/);
      assert.ok(P.modelResultCurrent(),'Actual calculation data is accepted before opening the analysis');
      await D.openResults();
      assert.equal(s.page,'result',D.state.error);
      assert.equal(s.report.counts.block,0);
      assert.equal(s.resultScope,'model');
      assert.equal(s.result.periods.length,1);
      assert.equal(s.result.scenarios,undefined);
      assert.equal(P.modelResultCurrent(),true);
      assert.ok(P.seven().every(step=>step[3]));
      assert.equal(s.result.question_id,id);
      assert.equal(s.result.origin,'verified');
      assert.equal(s.result.solver_executed_now,false);
      assert.equal(s.result.model_version,s.active);
      assert.equal(s.result.spec_hash,s.compiled.spec_hash);
      assert.equal(s.result.verification.status,'passed');
      assert.equal(s.result.periods[0].before.vm.length,905);
      assert.equal(s.result.periods[0].after.pg.length,237);
      assert.equal(s.result.periods[0].after.pf.length,1000);
      assert.deepEqual(Array.from(s.result.periods[0].open_branches),id==='Q2'?['L153','L428']:['L153']);
      assert.equal(s.result.objective,task.reference_result.ac_total_score);
      const dataPath=parameter?'/data/lbas-operating-results.json':'/data/file16-operating-results.json';
      const record=JSON.parse(Buffer.from(assets[dataPath].body,'base64')).cases.find(item=>item.id===id);
      assert.deepEqual(clone(s.result.periods[0].before),clone(record.before),'Every original pre-adjustment array is preserved for '+id);
      assert.deepEqual(clone(s.result.periods[0].after),clone(record.after),'Every original post-adjustment array is preserved for '+id);
      const metrics=D.resultUI.metrics(s.result),minimum=Math.min(...record.after.vm);
      assert.equal(metrics.minimum,minimum);
      assert.equal(metrics.minimumBus,P.case.buses[record.after.vm.indexOf(minimum)].id);
      assert.match(nodes.get('view').innerHTML,/最低运行点电压/);
      assert.ok(nodes.get('view').innerHTML.includes(P.num(minimum,5)));
      assert.ok(nodes.get('view').innerHTML.includes(P.num(s.result.objective,3)));
      assert.equal(D.state.progress.percent,100);
      assert.match(nodes.get('view').innerHTML,/aria-valuenow="100"/);
      if(parameter) {
        assert.equal(s.result.result_kind,'parameter_recalculation');
        assert.deepEqual(clone(s.result.parameter),clone(task.parameter));
        parameterObjectives.push(s.result.objective);
        assert.doesNotMatch(nodes.get('view').innerHTML,/COPT 目标值|代理矩阵|IPOPT|NaN|undefined/);
      }
      for(const tab of ['map','geography','voltage','generators']) {
        D.state.resultTab=tab;s.tabs.result=tab;s.mapMode=tab==='geography'?'geography':'topology';P.render();
        assert.equal(D.resultUI.activeTab(),tab);
        assert.doesNotMatch(nodes.get('view').innerHTML,/NaN|undefined|暂无方案对比|暂无机组出力/);
        if(tab==='map')assert.match(nodes.get('view').innerHTML,/svg/);
        if(tab==='geography')assert.match(nodes.get('view').innerHTML,/大理区域底图已显示/);
        if(tab==='voltage')assert.match(nodes.get('view').innerHTML,/母线电压明细/);
        if(tab==='generators')assert.match(nodes.get('view').innerHTML,/G237/);
      }
      // Detailed historical result renderers stay supported independently of the
      // compact public overview; exercise their numeric views explicitly.
      for(const tab of ['matrix','compare','process']) {
        s.tabs.result=tab;
        assert.doesNotMatch(D.legacyResultView(),/NaN|undefined|暂无方案对比|暂无机组出力/);
      }
      P.actions['export-run']();
      assert.equal(records.downloads.at(-1).mime,'text/html');
      assert.match(records.downloads.at(-1).value,/<math\b/);
      assert.match(records.downloads.at(-1).value,/本次执行方案数据与约束复核/);
      assert.match(records.downloads.at(-1).value,new RegExp('data-benchmark-reference="'+id+'"'));
      if(parameter) assert.doesNotMatch(records.downloads.at(-1).value,/COPT 目标值|代理矩阵|IPOPT|data-benchmark-reference="Q[1-4]"/);
      P.actions['export-result']();
      assert.deepEqual(records.downloads.at(-1).value,clone(s.result));
      assert.equal(records.downloads.at(-1).value.question_id,id);
      const pkg=await P.api('/api/model/package',{spec:s.compiled.spec});
      assert.equal(digest(Buffer.from(pkg.content_base64,'base64')),assets['/assets/benchmark-packages/File16-'+id+'.zip'].hash);
    }
    assert.equal(new Set(parameterObjectives).size,3,'Every L-Bas parameter adjustment has its own calculated answer');
    assert.equal(records.network.length,0);
    assert.ok(records.fetch.includes('/api/case'));
    assert.ok(records.fetch.includes('data/file16-operating-results.json'));
    assert.ok(records.fetch.includes('data/lbas-operating-results.json'));
    assert.ok(!records.fetch.includes('/api/archive/ACOTS'),'None of the seven single-snapshot calculations may replace its result with the horizon');
    assert.ok(records.fetch.every(value=>!value.startsWith('http')));
    P.invalidate('调整业务参数');
    assert.equal(s.result,null);
    assert.equal(P.workflow.canRun().ok,false);
    await assert.rejects(P.api('/api/analyze',{prompt:'自定义业务需求：新的未配置电网任务'}),/自定义建模或重新求解/);
    assert.equal(s.result,null);
    assert.equal(records.network.length,0);
  } finally {env.close();}
});

test('portable archive remains explicitly loadable with all 48 original states and complete exports', async () => {
  const env=await runtime(),{P,s,records}=env,D=P.dispatch;
  try {
    assert.equal(s.result,null);
    assert.ok(!records.fetch.includes('/api/archive/ACOTS'));
    const archive=await P.loadOperatingResult();
    P.setResult(archive);s.page='result';s.tabs.result='benchmark';
    assert.equal(s.result.schema_version,'operating-result.2');
    assert.equal(s.result.origin,'archive');
    assert.equal(s.result.periods.length,16);
    assert.equal(s.result.scenarios.length,3);
    assert.equal(s.result.periods[0].after.pg.length,235);
    assert.equal(s.result.periods[0].before,null);
    assert.equal(P.resultGenerators().length,235);
    assert.equal(D.currentResult(),null,'An explicitly opened archive cannot become a single-snapshot model answer');
    const original=JSON.parse(Buffer.from(assets['/data/reference_result.json'].body,'base64'));
    assert.deepEqual(clone(s.result.scenarios),clone(original.scenarios));
    for(const scenario of s.result.scenarios) {
      P.selectResultScenario(scenario.id);
      for(let index=0;index<16;index++) {
        P.selectResultPeriod(index);
        assert.equal(P.period().t,index+1);
        assert.equal(P.period().after.pg.length,235);
        assert.deepEqual(clone(P.period().after),clone(scenario.periods[index].after));
        const rendered=D.legacyResultView();
        assert.doesNotMatch(rendered,/NaN|undefined/);
        assert.ok(rendered.includes('T'+String(index+1).padStart(2,'0')));
      }
    }
    P.actions['export-result']();
    const horizon=records.downloads.at(-1).value;
    assert.equal(horizon.periods.length,16);
    assert.equal(horizon.scenarios.reduce((count,scenario)=>count+scenario.periods.length,0),48);
    assert.equal(horizon.question_id,undefined);
    P.actions['export-run']();
    assert.equal(records.downloads.at(-1).mime,'text/html');
    const report=records.downloads.at(-1).value;
    assert.match(report,/多时段运行优化/);
    assert.equal([...report.matchAll(/<td>T(?:0[1-9]|1[0-6])<\/td>/g)].length,48);
    assert.equal(records.network.length,0);
    assert.ok(records.fetch.includes('/api/archive/ACOTS'));
  } finally {env.close();}
});

test('embedded fetch preserves bytes, GET/HEAD semantics, read aborts and strict resource boundaries', async () => {
  const env=await runtime({scripts:blocks.slice(0,2),initialize:false}),{scope,records}=env;
  try {
    const expected=assets['/data/case905.json'];
    for(const url of ['/api/case','./data/case905.json','/data/case905.json?cache=1',new URL('data/case905.json',scope.location.href),new Request(new URL('data/case905.json',scope.location.href))]) {
      const response=await scope.fetch(url);
      assert.equal(response.status,200);
      assert.equal(response.headers.get('X-Portable-Asset-SHA256'),expected.hash);
      assert.equal(digest(Buffer.from(await response.arrayBuffer())),expected.hash);
    }
    const head=await scope.fetch('/api/case',{method:'HEAD'});
    assert.equal(head.status,200);assert.equal(await head.text(),'');
    assert.equal(Number(head.headers.get('Content-Length')),Buffer.from(expected.body,'base64').length);
    const reader=(await scope.fetch('/api/case')).body.getReader(),part=await reader.read();part.value[0]^=1;await reader.cancel();
    assert.equal(digest(Buffer.from(await(await scope.fetch('/api/case')).arrayBuffer())),expected.hash);
    for(const value of ['../data/case905.json','/data/../data/case905.json','%2e%2e/data/case905.json','%252e%252e/data/case905.json','/data\\case905.json','/data/%00case905.json']) assert.equal((await scope.fetch(value)).status,400,value);
    for(const value of ['https://example.com/data/case905.json','//example.com/data/case905.json','file:///C:/outside/case905.json']) assert.equal((await scope.fetch(value)).status,403,value);
    assert.equal((await scope.fetch('/missing.json')).status,404);
    assert.equal((await scope.fetch('/data/case905.json',{method:'POST'})).status,405);
    for(const [url,options]of [['/api/session',{}],['/api/solve',{method:'POST'}]]) {
      const response=await scope.fetch(url,options);
      assert.equal(response.status,501);
      assert.match((await response.json()).error,/启动程序打开平台服务/);
    }
    const already=new AbortController();already.abort();
    await assert.rejects(scope.fetch('/api/case',{signal:already.signal}),{name:'AbortError'});
    const during=new AbortController(),pending=scope.fetch('/api/case',{signal:during.signal});during.abort();
    await assert.rejects(pending,{name:'AbortError'});
    const reading=new AbortController(),response=await scope.fetch('/api/case',{signal:reading.signal});reading.abort();
    await assert.rejects(response.arrayBuffer(),{name:'AbortError'});
    assert.equal(records.network.length,0);
  } finally {env.close();}
});

test('builder safely embeds raw-text terminators and refuses corrupt or external dependencies', async () => {
  const asset=(value,type)=>({type,body:Buffer.from(value).toString('base64'),hash:digest(value)});
  const fixture={
    '/index.html':asset('<!doctype html><html><head><link rel="stylesheet" href="sheet.css"></head><body><script src="main.js"></script></body></html>','text/html'),
    '/sheet.css':asset('body{background-image:url(image.svg)}','text/css'),
    '/image.svg':asset('<svg xmlns="http://www.w3.org/2000/svg"/>','image/svg+xml'),
    '/main.js':asset('window.terminator="</ScRiPt><script>window.injected=true</script>";','text/javascript')
  };
  const result=await buildPortable({root:temporary,assets:fixture}),source=await fs.readFile(result.output,'utf8'),scripts=scriptBlocks(source);
  assert.equal(scripts.length,3);
  const env=await runtime({source,scripts,initialize:false});
  assert.equal(env.scope.terminator,'</ScRiPt><script>window.injected=true</script>');
  assert.equal(env.scope.injected,undefined);env.close();
  await assert.rejects(buildPortable({root:temporary,assets:{...fixture,'/main.js':{...fixture['/main.js'],hash:'0'.repeat(64)}}}),/integrity mismatch/);
  await assert.rejects(buildPortable({root:temporary,assets:{...fixture,'/../outside.js':fixture['/main.js']}}),/Invalid portable asset path/);
  const external=asset('<html><head></head><body><script src="https://example.com/main.js"></script></body></html>','text/html');
  await assert.rejects(buildPortable({root:temporary,assets:{...fixture,'/index.html':external}}),/Unsupported portable dependency/);
});

test('portable V1.0 entry completes the selectable four-hour plan with all 16 periods and three operating modes', async () => {
  const env = await runtime(), {P,s,records,close} = env;
  try {
    const D=P.dispatch;
    D.setRange('4h');D.chooseExample('PLAN-4H');
    assert.equal(s.draft,null,'An example only prefills the input');
    assert.equal(D.state.input,P.dispatchHorizon.archivePrompt);
    await D.analyze(D.state.input);await D.build();await D.run();
    const result=D.currentResult();
    assert.ok(result);assert.equal(result.periods.length,16);assert.equal(result.scenarios.length,3);
    assert.equal(D.state.progress.percent,100);assert.equal(result.solver_executed_now,false);
    for(const mode of result.scenarios){
      P.selectResultScenario(mode.id);
      for(let index=0;index<16;index++){
        P.selectResultPeriod(index);
        assert.equal(D.resultUI.metrics(result).minimum,Math.min(...mode.periods[index].after.vm));
        assert.equal(D.resultUI.metrics(result).generation,mode.periods[index].after.pg.reduce((sum,value)=>sum+value,0));
      }
    }
    assert.match(D.resultUI.horizonControls(result),/T16/);
    assert.match(D.resultUI.periodsHTML(result),/T16/);
    assert.doesNotMatch(D.resultUI.generatorsHTML(result),/调整前/);
    P.actions['export-result']();
    assert.equal(records.downloads.at(-1).value.scenarios.reduce((sum,mode)=>sum+mode.periods.length,0),48);
    assert.equal(records.network.length,0,'The downloadable file must complete this route without network');
    D.setRange('single');assert.equal(D.currentResult(),null);assert.equal(s.compiled,null);
  } finally { close(); }
});
