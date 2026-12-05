/* Validated system snapshots. Imported measurements remain separate from solved cases. */
(function (P) {
  'use strict';
  const KEY = 'dali-system-snapshot-v1', MAX_ROWS = 50000, MAX_BYTES = 8000000;
  const fields = {
    B: {PD:['有功负荷','MW'], QD:['无功负荷','Mvar'], VM:['电压幅值','p.u.'], VA:['电压相角','rad'], VMIN:['电压下限','p.u.'], VMAX:['电压上限','p.u.'], BASE_KV:['额定电压','kV']},
    G: {PG:['有功出力','MW'], QG:['无功出力','Mvar'], PMIN:['有功下限','MW'], PMAX:['有功上限','MW'], QMIN:['无功下限','Mvar'], QMAX:['无功上限','Mvar'], GEN_STATUS:['运行状态','binary']},
    L: {RATE_A:['额定电流','A'], BR_R:['支路电阻','p.u.'], BR_X:['支路电抗','p.u.'], BR_B:['支路电纳','p.u.'], BR_STATUS:['运行状态','binary'], PF:['首端有功','MW'], QF:['首端无功','Mvar'], PT:['末端有功','MW'], QT:['末端无功','Mvar']}
  };
  const aliases = {PD:'pd', QD:'qd', VM:'vm', VA:'va', VMIN:'vmin', VMAX:'vmax', BASE_KV:'kv', PG:'pg', QG:'qg', PMIN:'pmin', PMAX:'pmax', QMIN:'qmin', QMAX:'qmax', GEN_STATUS:'status', RATE_A:'rate', BR_R:'r', BR_X:'x', BR_B:'b', BR_STATUS:'status', PF:'pf', QF:'qf', PT:'pt', QT:'qt'};
  const ui = {pending:null, error:'', storage:'', query:'', page:0, busy:false};
  let active = null, loaded = false;
  const clone = value => P.clone(value);
  const fail = text => {throw Error(text);};

  function csv(text) {
    const rows = []; let row = [], cell = '', quoted = false;
    const raw = text.replace(/^\uFEFF/, '');
    for (let i=0;i<raw.length;i++) {
      const character=raw[i];
      if (character==='"') {
        if (quoted && raw[i+1]==='"') {cell+='"';i++;} else quoted=!quoted;
      } else if (character===',' && !quoted) {row.push(cell);cell='';}
      else if ((character==='\n'||character==='\r') && !quoted) {
        if (character==='\r'&&raw[i+1]==='\n') i++;
        row.push(cell);if(row.some(value=>value.trim()))rows.push(row);cell='';row=[];
      } else cell+=character;
    }
    if(quoted)fail('CSV 引号不完整，请检查文件。');
    row.push(cell);if(row.some(value=>value.trim()))rows.push(row);
    if(rows.length<2)fail('文件中没有数据记录。');
    const header=rows.shift().map(value=>value.trim());
    if(header.some(value=>!value)||new Set(header).size!==header.length)fail('CSV 字段为空或重复。');
    if(!['entity_id','field','value'].every(key=>header.includes(key)))fail('CSV 需要 entity_id、field、value 字段。');
    return rows.map((cells,index)=>{
      if(cells.length!==header.length)fail('CSV 第 '+(index+2)+' 行的列数不一致。');
      return Object.fromEntries(header.map((key,i)=>[key,cells[i].trim()]));
    });
  }

  function flatten(value) {
    if(Array.isArray(value))return value;
    if(Array.isArray(value?.records))return value.records;
    if(Array.isArray(value?.rows))return value.rows;
    const rows=[];
    for(const [kind,name] of [['B','buses'],['G','generators'],['L','branches']]) {
      if(value?.[name]===undefined)continue;
      if(!Array.isArray(value[name]))fail(name+' 必须是记录数组。');
      for(const item of value[name]) {
        if(!item||typeof item!=='object')fail('设备记录格式不正确。');
        const id=item.entity_id??item.id;
        if(typeof id!=='string'||!id.startsWith(kind))fail('设备编号与数据类型不一致。');
        let count=0;
        for(const [field,definition] of Object.entries(fields[kind])) {
          const number=item.raw?.[field]??item[field]??item[aliases[field]];
          if(number===undefined||number===null)continue;
          rows.push({entity_id:id,field,value:number,unit:definition[1]});count++;
        }
        if(!count)fail('设备 '+id+' 没有支持的数据字段。');
      }
    }
    return rows;
  }

  function normalize(value, name='系统快照.json') {
    if(!P.case||!P.entities)fail('系统数据尚未加载，请稍后重试。');
    if(!value||typeof value!=='object')fail('请导入 JSON 对象、记录数组或 CSV 文件。');
    if(value.case_id&&value.case_id!=='DALI905')fail('文件的系统标识与当前工作台不一致。');
    const sourceHash=value.base_data_sha256??value.data_sha256;
    if(sourceHash&&sourceHash!==P.case.sha256)fail('文件的基础数据版本与当前系统不一致。');
    const input=flatten(value);
    if(!input.length||input.length>MAX_ROWS)fail('请提供 1 至 '+MAX_ROWS+' 条数据记录。');
    const seen=new Set(), records=input.map((row,index)=>{
      if(!row||typeof row!=='object')fail('第 '+(index+1)+' 条记录格式不正确。');
      const id=String(row.entity_id??row.id??'').trim().toUpperCase(), field=String(row.field??'').trim().toUpperCase();
      if(!/^[BGL]\d+$/.test(id)||!Object.hasOwn(P.entities,id))fail('第 '+(index+1)+' 条记录的对象不存在：'+id);
      const definition=fields[id[0]]?.[field];
      if(!definition)fail(id+' 不支持字段 '+field+'。');
      if(!['number','string'].includes(typeof row.value)||(typeof row.value==='string'&&!row.value.trim()))fail(id+' 的 '+field+' 缺少有效数值。');
      const number=Number(row.value);
      if(!Number.isFinite(number)||Math.abs(number)>1e12)fail(id+' 的 '+field+' 不是有效数值。');
      if(field.endsWith('STATUS')&&number!==0&&number!==1)fail(id+' 的运行状态只能为 0 或 1。');
      if(['VM','VMIN','VMAX','BASE_KV','RATE_A'].includes(field)&&number<0)fail(id+' 的 '+field+' 不能为负数。');
      const unit=String(row.unit??definition[1]).trim();
      if(unit!==definition[1])fail(id+' 的 '+field+' 单位应为 '+definition[1]+'。');
      const key=id+':'+field;if(seen.has(key))fail('同一快照包含重复记录：'+key);seen.add(key);
      return {entity_id:id,field,value:number,unit};
    });
    const byKey=new Map(records.map(row=>[row.entity_id+':'+row.field,row.value]));
    for(const [low,high] of [['VMIN','VMAX'],['PMIN','PMAX'],['QMIN','QMAX']])for(const row of records) {
      if(row.field===low&&byKey.has(row.entity_id+':'+high)&&row.value>byKey.get(row.entity_id+':'+high))fail(row.entity_id+' 的下限不能大于上限。');
    }
    const times=[...new Set(input.map(row=>row?.timestamp).filter(Boolean).map(String))];
    if(times.length>1)fail('一个文件应包含同一时刻的系统快照。');
    const timestamp=value.observed_at??value.timestamp??times[0]??new Date().toISOString();
    if(!Number.isFinite(Date.parse(timestamp)))fail('快照时间格式不正确。');
    const observed_at=new Date(timestamp).toISOString();
    records.sort((a,b)=>a.entity_id.localeCompare(b.entity_id,undefined,{numeric:true})||a.field.localeCompare(b.field));
    return {schema_version:'dali-system-data.1',case_id:'DALI905',base_data_sha256:P.case.sha256,
      observed_at,source_name:String(name||'系统快照.json').slice(0,200),records};
  }

  async function fingerprint(snapshot) {
    const bytes=new TextEncoder().encode(JSON.stringify({case_id:snapshot.case_id,base_data_sha256:snapshot.base_data_sha256,observed_at:snapshot.observed_at,records:snapshot.records}));
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),value=>value.toString(16).padStart(2,'0')).join('');
  }
  function load() {
    if(loaded||!P.case)return;loaded=true;
    try {const raw=localStorage.getItem(KEY);if(raw){const stored=JSON.parse(raw);active=normalize(stored,stored.source_name);active.fingerprint=typeof stored.fingerprint==='string'?stored.fingerprint:'';ui.storage='已保存至此浏览器';}}
    catch {ui.error='已保存的系统快照无法读取，请重新导入。';}
  }
  async function prepare(value,name) {
    const snapshot=normalize(value,name);snapshot.fingerprint=await fingerprint(snapshot);
    ui.pending=snapshot;ui.error='';ui.page=0;ui.query='';return clone(snapshot);
  }
  async function importText(text,name='系统快照.json') {
    if(typeof text!=='string'||new TextEncoder().encode(text).length>MAX_BYTES)fail('文件不能超过 8 MB。');
    let value;
    try {value=/\.csv$/i.test(name)?csv(text):JSON.parse(text.replace(/^\uFEFF/,''));}
    catch(error) {if(error instanceof SyntaxError)fail('JSON 格式不正确，请检查文件。');throw error;}
    return prepare(value,name);
  }
  function commit() {
    if(!ui.pending)fail('请先选择并检查数据文件。');
    const snapshot=clone(ui.pending);
    try {localStorage.setItem(KEY,JSON.stringify(snapshot));ui.storage='已保存至此浏览器';}
    catch {ui.storage='浏览器存储不可用，本次会话可用';}
    active=snapshot;loaded=true;ui.pending=null;ui.error='';P.log('导入系统数据',snapshot.records.length+' 条记录');return clone(active);
  }
  function current() {load();return active?clone(active):null;}
  function summary(snapshot) {
    const rows=snapshot?.records||[];
    return {records:rows.length,buses:new Set(rows.filter(row=>row.entity_id[0]==='B').map(row=>row.entity_id)).size,
      generators:new Set(rows.filter(row=>row.entity_id[0]==='G').map(row=>row.entity_id)).size,
      branches:new Set(rows.filter(row=>row.entity_id[0]==='L').map(row=>row.entity_id)).size};
  }
  function template() {
    const ids=[['B3','PD'],['G1','PG'],['L1','RATE_A']];
    return {schema_version:'dali-system-data.1',case_id:'DALI905',base_data_sha256:P.case.sha256,
      observed_at:new Date().toISOString(),records:ids.map(([id,field])=>({entity_id:id,field,value:P.entities[id].raw[field],unit:fields[id[0]][field][1]}))};
  }
  function contract() {return {version:'dali-system-data.1',transport:{method:'GET',path:P.config.topic2Data?.path||'/api/data/snapshot',authentication:'Bearer token（按服务配置）'},response:template(),supported_fields:clone(fields),purpose:'系统快照导入、预览与后续接口对接；计算结果仍绑定其模型和基础断面。'};}
  async function fetchRealtime() {
    if(!P.config.topic2Data?.baseUrl)fail('请先配置实时数据地址。');
    const response=await P.remote('topic2Data',null,'GET');
    return prepare(response?.snapshot??response?.data??response,'实时系统快照');
  }
  P.systemData={ui,fields,current,summary,normalize,importText,prepare,commit,template,contract,fetchRealtime,
    discard(){ui.pending=null;ui.error='';ui.page=0;ui.query='';},
    clear(){localStorage.removeItem(KEY);active=null;loaded=true;ui.pending=null;ui.storage='';ui.page=0;ui.query='';}};
})(window.PA);
