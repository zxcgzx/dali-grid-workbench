/* Append-only hard constraints over the immutable single-snapshot catalogue. */
(function (P, g) {
  'use strict';
  const SCHEMA = 'dispatch-derived.1';
  const copy = value => JSON.parse(JSON.stringify(value));
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const stable = value => value === null || typeof value !== 'object' ? JSON.stringify(value)
    : Array.isArray(value) ? '[' + value.map(stable).join(',') + ']'
    : '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stable(value[key])).join(',') + '}';
  const fail = (message, code = 'invalid_constraint') => {const error = new Error(message); error.code = code; throw error;};
  const isDerived = spec => !!spec && typeof spec === 'object' && spec.derived_from?.schema_version === SCHEMA;
  const unitFor = kind => kind === 'bus_voltage' ? 'p.u.' : kind === 'generator_active' ? 'MW' : 'count';
  const additionKey = item => item.kind + ':' + (item.entity_id || '');
  const num = value => String(Object.is(value, -0) ? 0 : value);
  const entity = id => [...(P.case?.buses || []), ...(P.case?.generators || []), ...(P.case?.branches || [])].find(item => item.id === id);
  const stripConfirmed = condition => {const result = copy(condition); delete result.confirmed; return result;};

  function portableSHA256(buffer) {
    const input = new Uint8Array(buffer), size = Math.ceil((input.length + 9) / 64) * 64;
    const bytes = new Uint8Array(size); bytes.set(input); bytes[input.length] = 0x80;
    const view = new DataView(bytes.buffer);
    view.setUint32(size - 8, Math.floor(input.length / 0x20000000));
    view.setUint32(size - 4, (input.length * 8) >>> 0);
    const constants = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
    const hash = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19], words = new Uint32Array(64);
    const rotate = (value, bits) => (value >>> bits) | (value << (32 - bits));
    for (let offset = 0; offset < size; offset += 64) {
      for (let index = 0; index < 16; index++) words[index] = view.getUint32(offset + index * 4);
      for (let index = 16; index < 64; index++) {
        const x = words[index - 15], y = words[index - 2];
        words[index] = (words[index - 16] + (rotate(x,7)^rotate(x,18)^(x>>>3)) + words[index-7] + (rotate(y,17)^rotate(y,19)^(y>>>10))) >>> 0;
      }
      let [a,b,c,d,e,f,g,h] = hash;
      for (let index = 0; index < 64; index++) {
        const t1 = (h + (rotate(e,6)^rotate(e,11)^rotate(e,25)) + ((e&f)^(~e&g)) + constants[index] + words[index]) >>> 0;
        const t2 = ((rotate(a,2)^rotate(a,13)^rotate(a,22)) + ((a&b)^(a&c)^(b&c))) >>> 0;
        h=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;
      }
      [a,b,c,d,e,f,g,h].forEach((value,index) => {hash[index]=(hash[index]+value)>>>0;});
    }
    return hash.map(value=>value.toString(16).padStart(8,'0')).join('');
  }
  async function digest(value) {
    const bytes = new TextEncoder().encode(stable(value));
    if (g.crypto?.subtle?.digest) return Array.from(new Uint8Array(await g.crypto.subtle.digest('SHA-256', bytes)), value => value.toString(16).padStart(2,'0')).join('');
    return portableSHA256(bytes);
  }
  function getTask(id) {
    const task = P.benchmark?.task?.(id);
    if (!task || !task.spec || !task.compiled || task.spec.R?.periods !== 1 || task.spec.case_id !== 'DALI905' || task.spec.data_sha256 !== P.case?.sha256 || !/^[a-f0-9]{64}$/.test(task.compiled.spec_hash || '')) fail('基础单断面模型不存在或数据版本不一致。', 'invalid_base');
    return task;
  }
  function normalizeAddition(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('追加约束格式不正确。');
    const kind = value.kind;
    if (!['bus_voltage','generator_active','max_open'].includes(kind)) fail('这类追加约束需要建模服务处理。', 'unsupported_constraint');
    const allowed = kind === 'max_open' ? ['kind','upper','unit'] : ['kind','entity_id','lower','upper','unit'];
    if (Object.keys(value).some(key=>!allowed.includes(key)) || value.unit !== unitFor(kind)) fail('追加约束字段或单位不正确。');
    if (kind === 'max_open') {
      if (!Number.isInteger(value.upper) || value.upper < 0 || value.upper > P.case.branches.length) fail('主动开断上限必须为有效的非负整数。');
      return {kind,upper:value.upper,unit:'count'};
    }
    const id = value.entity_id, expectedPrefix = kind === 'bus_voltage' ? 'B' : 'G';
    if (typeof id !== 'string' || !new RegExp('^'+expectedPrefix+'[1-9][0-9]*$').test(id) || !entity(id)) fail('未找到约束对象：' + String(id || '未填写编号'));
    const lower = value.lower == null ? null : value.lower, upper = value.upper == null ? null : value.upper;
    if ((lower === null && upper === null) || (lower !== null && !finite(lower)) || (upper !== null && !finite(upper))) fail('请填写有限的约束数值。');
    if (kind === 'bus_voltage' && ((lower !== null && lower <= 0) || (upper !== null && upper <= 0))) fail('运行电压边界必须大于 0 p.u.。');
    if (lower !== null && upper !== null && lower > upper) fail(id + ' 的下限高于上限，约束区间为空。');
    return {kind,entity_id:id,lower:lower === null ? null : +num(lower),upper:upper === null ? null : +num(upper),unit:unitFor(kind)};
  }
  function canonicalAdditions(values) {
    if (!Array.isArray(values) || !values.length || values.length > 1000) fail('请至少添加一条有效约束。');
    const map = new Map();
    for (const raw of values) {
      const item = normalizeAddition(raw), key = additionKey(item), previous = map.get(key);
      if (!previous) {map.set(key,item); continue;}
      if (item.kind === 'max_open') previous.upper = Math.min(previous.upper,item.upper);
      else {
        if (item.lower !== null) previous.lower = previous.lower === null ? item.lower : Math.max(previous.lower,item.lower);
        if (item.upper !== null) previous.upper = previous.upper === null ? item.upper : Math.min(previous.upper,item.upper);
        normalizeAddition(previous);
      }
    }
    return [...map.values()].sort((a,b)=>additionKey(a)<additionKey(b)?-1:additionKey(a)>additionKey(b)?1:0);
  }
  function description(item) {
    if (item.kind === 'max_open') return '主动开断候选线路不超过 ' + item.upper + ' 条';
    const target = (item.kind === 'bus_voltage' ? '母线 ' : '机组 ') + item.entity_id + (item.kind === 'bus_voltage' ? ' 运行电压' : ' 有功出力');
    const unit = item.unit;
    if (item.lower !== null && item.upper !== null) return target + (item.lower === item.upper ? '等于 '+num(item.lower) : '范围为 '+num(item.lower)+' 至 '+num(item.upper)) + ' ' + unit;
    return target + (item.lower !== null ? '不低于 '+num(item.lower) : '不高于 '+num(item.upper)) + ' ' + unit;
  }
  function extraConditions(additions) {
    return additions.map((item,index)=>({id:'ADD-C'+(index+1),text:'追加硬约束：'+description(item),objects:item.entity_id?[item.entity_id]:[],category:'追加约束',confirmed:false}));
  }
  function makeSpec(task, additions) {
    const spec = copy(task.spec); delete spec.benchmark;
    spec.level = 'L-Pro'; spec.derived_from = {schema_version:SCHEMA,base_id:task.id,base_spec_hash:task.compiled.spec_hash};
    spec.additions = additions;
    spec.conditions = [...spec.conditions.map(condition=>({...condition,confirmed:false})),...extraConditions(additions)];
    spec.prompt = task.spec.prompt + '\n追加条件：' + additions.map(description).join('；') + '。';
    return spec;
  }
  function baseBounds(task, id) {
    let lower = null, upper = null;
    for (const constraint of task.spec.s.constraints || []) {
      const at = (constraint.entities || []).indexOf(id); if (at < 0) continue;
      if (constraint.kind === 'generator_fixed' && finite(constraint.value)) lower = upper = constraint.value;
      if (constraint.kind === 'renewable_bounds') {
        const lo = constraint.lower_mw, hi = Array.isArray(constraint.upper_mw) ? constraint.upper_mw[at] : constraint.upper_mw;
        if (finite(lo)) lower = lower === null ? lo : Math.max(lower,lo);
        if (finite(hi)) upper = upper === null ? hi : Math.min(upper,hi);
      }
    }
    for (const patch of task.spec.delta_pi || []) {
      if (patch.entity_id !== id || !['PMIN','PMAX'].includes(patch.field) || !finite(patch.value)) continue;
      const original = patch.baseline_value ?? entity(id)?.raw?.[patch.field];
      const value = patch.operation === 'set' ? patch.value : patch.operation === 'scale' ? original * patch.value : patch.operation === 'offset' ? original + patch.value : null;
      if (!finite(value)) continue;
      if (patch.field === 'PMIN') lower = lower === null ? value : Math.max(lower,value);
      else upper = upper === null ? value : Math.min(upper,value);
    }
    return {lower,upper};
  }
  function validateIntersections(task, additions) {
    for (const item of additions) {
      if (item.kind === 'generator_active') {
        const base = baseBounds(task,item.entity_id);
        const lower = Math.max(item.lower ?? -Infinity,base.lower ?? -Infinity), upper = Math.min(item.upper ?? Infinity,base.upper ?? Infinity);
        if (lower > upper) fail(item.entity_id+' 的新增出力约束与原模型冲突，原有业务要求不会自动删除。');
      }
      if (item.kind === 'max_open') {
        if (!task.spec.s.types.includes('OTS') || !Array.isArray(task.spec.R.candidate_ids)) fail('原模型没有可追加开断约束的候选集合。');
        const existing = task.spec.s.constraints.find(constraint=>constraint.kind==='max_open');
        if (existing && item.upper > existing.value) fail('追加约束不能放宽原有开断上限 '+existing.value+' 条；请明确修改原业务要求。');
      }
    }
  }
  function inspect(spec) {
    if (!isDerived(spec) || spec.benchmark) fail('这不是有效的派生模型，不能沿用标准任务的答案。', 'invalid_derived');
    const marker = spec.derived_from;
    if (Object.keys(marker).sort().join(',') !== 'base_id,base_spec_hash,schema_version') fail('派生模型来源字段不正确。');
    const task = getTask(marker.base_id);
    if (marker.base_spec_hash !== task.compiled.spec_hash) fail('基础模型摘要不一致，请重新生成。', 'invalid_base');
    const additions = canonicalAdditions(spec.additions), expected = makeSpec(task,additions);
    if (stable(spec.additions) !== stable(additions)) fail('追加约束未规范化或包含重复内容。');
    const keys = Object.keys(expected).filter(key=>key!=='conditions');
    if (Object.keys(spec).sort().join(',') !== Object.keys(expected).sort().join(',')) fail('派生模型包含未知或缺失字段。');
    for (const key of keys) if (stable(spec[key]) !== stable(expected[key])) fail('派生模型的 '+key+' 已改变，原始数学定义必须完整保留。', 'base_changed');
    if (!Array.isArray(spec.conditions) || spec.conditions.length !== expected.conditions.length || spec.conditions.some((condition,index)=>typeof condition?.confirmed !== 'boolean' || stable(stripConfirmed(condition)) !== stable(stripConfirmed(expected.conditions[index])))) fail('派生模型条件清单已改变。');
    validateIntersections(task,additions);
    return {spec:copy(spec),task,additions};
  }
  function hashPayload(info) {return {schema_version:SCHEMA,base_id:info.task.id,base_spec_hash:info.task.compiled.spec_hash,additions:info.additions};}
  const NUMBER = '[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:e[+-]?\\d+)?';
  function parseBounds(raw, unit, requiredUnit) {
    const suffix = unit === 'MW' ? '(?:MW|兆瓦)' : '(?:p\\.?u\\.?|标幺值?)';
    if ((unit === 'MW' && /kW|Mvar|MVAr|%|千瓦|无功/i.test(raw)) || (unit !== 'MW' && /kV|V\b|伏|%/i.test(raw))) fail('约束单位不正确：请使用 '+unit+'。');
    if (requiredUnit && !new RegExp(suffix,'i').test(raw)) fail('请明确有功出力单位 MW。');
    const value = raw.replace(new RegExp(suffix,'ig'),'').replace(/\s+/g,'').replace(/^(?:范围)/,'');
    let match = value.match(new RegExp('^(?:设置为|设为|调整为|控制在|保持在|介于|为)?('+NUMBER+')(?:至|到|~|～|—|-)('+NUMBER+')(?:之间|以内)?$','i'));
    if (match) return {lower:Number(match[1]),upper:Number(match[2])};
    match = value.match(new RegExp('^(?:(?:上限|最大值)(?:设置为|设为|调整为|为)?|不高于|不超过|小于等于|<=|≤)('+NUMBER+')(?:以内)?$','i'));
    if (match) return {lower:null,upper:Number(match[1])};
    match = value.match(new RegExp('^(?:(?:下限|最小值)(?:设置为|设为|调整为|为)?|不低于|不少于|大于等于|>=|≥)('+NUMBER+')(?:以上)?$','i'));
    if (match) return {lower:Number(match[1]),upper:null};
    match = value.match(new RegExp('^(?:固定为|等于|设置为|设为|调整为|为|=)('+NUMBER+')$','i'));
    if (match) return {lower:Number(match[1]),upper:Number(match[1])};
    fail('暂不能确定这条边界：'+raw+'。请写明上限、下限或范围及数值。', 'unsupported_constraint');
  }
  function parseClause(raw) {
    let text = raw.trim().replace(/^(?:请)?\s*(?:新增|增加|添加|补充)(?:一条|一个)?(?:硬)?约束\s*[:：]?\s*/, '').replace(/^(?:请)?\s*(?:将|把|让|对)?\s*/, '');
    if (/^(?:其余|其他|其它)(?:条件|参数|配置|设置)?(?:均)?保持不变$/.test(text)) return null;
    if (/^(?:禁止|不允许|不进行)主动开断(?:线路|支路)?$/.test(text)) return {kind:'max_open',upper:0,unit:'count'};
    const count = '('+NUMBER+'|零|一|二|两|三|四|五|六|七|八|九|十)';
    const patterns = [
      '^(?:允许)?(?:主动)?开断(?:的)?(?:候选)?(?:线路|支路)?(?:数量|条数|数)?(?:上限)?(?:最多|不超过|不多于|小于等于|设置为|设为|调整为|为|≤|<=)'+count+'(?:条(?:候选)?(?:线路|支路)?)?$',
      '^(?:最多|不超过)(?:主动)?开断'+count+'条(?:候选)?(?:线路|支路)?$',
      '^(?:最多|不超过)'+count+'条(?:候选)?(?:线路|支路)(?:主动)?开断$'
    ];
    for (const pattern of patterns) {const match=text.replace(/\s+/g,'').match(new RegExp(pattern,'i'));if(match){const cn={零:0,一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10};return {kind:'max_open',upper:cn[match[1]]??Number(match[1]),unit:'count'};}}
    const match = text.match(/^(?:(母线|节点|机组)\s*)?([BG]\s*\d+|\d+)(?:号(母线|节点|机组)?)?\s*(?:的)?\s*(.+)$/i);
    if (!match) fail('暂不支持这条追加约束：'+raw+'。请给出母线电压、机组有功出力或主动开断上限。','unsupported_constraint');
    const label=match[1]||match[3], identifier=match[2].replace(/\s+/g,'').toUpperCase(), kind=identifier[0]==='B'||['母线','节点'].includes(label)?'bus_voltage':identifier[0]==='G'||label==='机组'?'generator_active':null;
    if (!kind || (identifier[0]==='G' && ['母线','节点'].includes(label)) || (identifier[0]==='B'&&label==='机组')) fail('请明确约束对象是母线 B 编号还是机组 G 编号。');
    const id=(kind==='bus_voltage'?'B':'G')+Number(identifier.replace(/^[BG]/,''));
    const parameter=kind==='bus_voltage'?/^(?:运行)?电压(?:幅值)?/:/^(?:有功)?出力/;
    if (!parameter.test(match[4])) fail('当前追加模型只支持运行电压与机组有功出力边界。','unsupported_constraint');
    return {kind,entity_id:id,...parseBounds(match[4].replace(parameter,''),unitFor(kind),kind==='generator_active'),unit:unitFor(kind)};
  }
  function parseInput(text) {
    if (typeof text!=='string' || !text.trim() || text.length>40000) fail('请输入有效的追加约束。');
    const clauses=text.split(/[；;。\n，,]+/).map(value=>value.trim()).filter(Boolean);
    const values=clauses.map(parseClause).filter(Boolean);
    if (!values.length) fail('没有识别到需要追加的约束。');
    return canonicalAdditions(values);
  }
  function supports(text) {return typeof text==='string' && /电压|有功出力|机组.*出力|G\s*\d+.*出力|主动开断|(?:最多|不超过).*开断/i.test(text) && !/无功|负载率|机组群|总出力/.test(text);}
  async function derive(baseSpec,text) {
    let task, previous=[];
    if (isDerived(baseSpec)) {const base=inspect(baseSpec);task=base.task;previous=base.additions;}
    else {
      const matched=P.benchmark?.forSpec?.(baseSpec);
      if (!matched) fail('基础模型已经改变，不能在旧答案上直接追加约束。','invalid_base');
      task=getTask(matched.id);
    }
    const parsed=parseInput(text), additions=canonicalAdditions([...previous,...parsed]);
    if (previous.length && stable(additions)===stable(previous)) fail('现有追加约束已包含这些边界，没有产生新修改。');
    const spec=makeSpec(task,additions);inspect(spec);return spec;
  }
  function formula(item,index,baseMVA) {
    const id='ADD-'+(index+1), number=item.entity_id?.slice(1);
    if(item.kind==='max_open')return {id,name:'主动开断硬上限',expression:'\\sum_{\\ell\\in C}(1-z_\\ell)\\le'+item.upper,instances:1,addition:copy(item)};
    const variable=item.kind==='bus_voltage'?'V_{'+number+'}^{0}+\\Delta V_{'+number+'}':num(baseMVA)+'p_{'+number+'}';
    let expression=(item.lower!==null?num(item.lower)+'\\le ':'')+variable+(item.upper!==null?'\\le '+num(item.upper):'');
    if(item.lower!==null&&item.lower===item.upper)expression=variable+'='+num(item.lower);
    expression+='\\quad\\mathrm{'+item.unit+'}';
    return {id,name:item.entity_id+(item.kind==='bus_voltage'?'运行电压硬边界':'有功出力硬边界'),expression,instances:item.lower!==null&&item.upper!==null&&item.lower!==item.upper?2:1,addition:copy(item)};
  }
  async function compile(spec) {
    const info=inspect(spec), result=copy(info.task.compiled), hash=await digest(hashPayload(info));
    const baseMVA=info.task.spec.R.base_mva;
    if(!finite(baseMVA)||baseMVA<=0)fail('基础模型功率基准不完整。');
    result.spec=info.spec;result.spec_hash=hash;
    result.formulas=[...result.formulas,...info.additions.map((item,index)=>formula(item,index,baseMVA))];
    result.changes=[...(result.changes||[]),...info.additions.map((item,index)=>({id:'ADD-'+(index+1),object:item.entity_id||'候选线路',field:item.kind,before:'保留原约束',after:description(item),unit:item.unit,periods:[1,1],source:'追加硬约束'}))];
    result.scale.base_constraint_instances=null;result.scale.additional_constraint_instances=result.formulas.slice(info.task.compiled.formulas.length).reduce((sum,item)=>sum+item.instances,0);result.scale.scale_source='基准结构与追加约束；矩阵规模由计算服务构建后返回';
    result.reference_provenance={case_id:info.task.id,source_sha256:P.case.sha256,answer_available:false,solver_called:false,label:'当前约束需要新的计算结果'};
    result.status='draft';result.solver_called=false;result.requires_new_computation=true;
    result.derived_model={...copy(info.spec.derived_from),additions:copy(info.additions),spec_hash:hash};
    result.code='import json\nfrom pathlib import Path\n\nspec = json.loads(Path("model-spec.json").read_text(encoding="utf-8"))\ncompiled = json.loads(Path("compiled-model.json").read_text(encoding="utf-8"))\nassert spec["derived_from"]["schema_version"] == "dispatch-derived.1"\nrequest = {"solver": "COPT", "spec": spec, "spec_hash": compiled["spec_hash"], "derived_model": {**spec["derived_from"], "additions": spec["additions"]}}\nPath("solver-request.json").write_text(json.dumps(request, ensure_ascii=False, indent=2), encoding="utf-8")\nprint("Model request prepared. A MATLAB + COPT service must apply every additional constraint and return a new single-snapshot result. No solver has been called.")\n';
    result.code_language='Python / MATLAB + COPT 请求';
    return result;
  }
  async function validate(spec) {
    const info=inspect(spec), confirmed=info.spec.conditions.length>0&&info.spec.conditions.every(condition=>condition.confirmed===true);
    const rows=[
      {id:'DERIVED-BASE',layer:'结构一致',status:'pass',title:'基础数学模型完整',detail:'保留原变量、目标与全部业务方程。',objects:[]},
      {id:'DERIVED-BOUND',layer:'规格合法',status:'pass',title:'追加硬约束有效',detail:info.additions.length+' 组边界已核对对象、单位、区间与明确的原有固定值。',objects:info.additions.map(item=>item.entity_id).filter(Boolean)},
      {id:'DERIVED-CONFIRM',layer:'规格合法',status:confirmed?'pass':'block',title:'当前调度条件',detail:confirmed?'当前条件已整理。':'请重新生成当前模型。',objects:[]},
      {id:'DERIVED-SOLVE',layer:'可执行',status:'not_run',title:'新的 MATLAB + COPT 计算',detail:'旧方案不适用于追加后的模型，必须提交完整基础模型和新增约束重新计算。',objects:[]}
    ];
    const counts=Object.fromEntries(['pass','warn','block','info','not_run'].map(key=>[key,rows.filter(row=>row.status===key).length]));
    return {spec_hash:await digest(hashPayload(info)),rows,counts,status:counts.block?'blocked':'ready',solver_called:false,reference_answer_available:false};
  }
  async function verifyResult(spec,result) {
    const info=inspect(spec), hash=await digest(hashPayload(info)), tolerance=1e-6;
    if(!result || result.spec_hash!==hash || !Array.isArray(result.periods) || result.periods.length!==1 || result.solver_executed_now===false)fail('计算结果不属于当前派生模型，不能使用原方案。','result_mismatch');
    const after=result.periods[0].after;
    for(const [key,expected] of [['vm',P.case.buses.length],['pg',P.case.generators.length],['branch_status',P.case.branches.length]]) {
      if(!Array.isArray(after?.[key])||after[key].length!==expected||after[key].some(value=>!finite(value)))fail('计算结果缺少完整的 '+key+' 数值，不能仅凭检查状态通过。','invalid_result');
    }
    if(after.vm.some(value=>value<=0)||after.branch_status.some(value=>value!==0&&value!==1))fail('结果中的电压或线路状态不正确。','invalid_result');
    const busIndex=new Map(P.case.buses.map((item,index)=>[item.id,index])), genIndex=new Map(P.case.generators.map((item,index)=>[item.id,index])), branchIndex=new Map(P.case.branches.map((item,index)=>[item.id,index]));
    const checks=[];
    for(const item of info.additions){
      let actual,lower=item.lower,upper=item.upper;
      if(item.kind==='bus_voltage')actual=after.vm[busIndex.get(item.entity_id)];
      else if(item.kind==='generator_active'){
        actual=after.pg[genIndex.get(item.entity_id)];const base=baseBounds(info.task,item.entity_id);
        lower=Math.max(lower??-Infinity,base.lower??-Infinity);upper=Math.min(upper??Infinity,base.upper??Infinity);
      }else actual=info.task.spec.R.candidate_ids.reduce((total,id)=>{const index=branchIndex.get(id);if(index===undefined)fail('基础候选线路缺少对应关系。');return total+(after.branch_status[index]===0?1:0);},0);
      if((lower!=null&&actual<lower-tolerance)||(upper!=null&&actual>upper+tolerance))fail(description(item)+'未满足，返回值为 '+num(actual)+' '+item.unit+'。','constraint_violation');
      checks.push({id:additionKey(item),status:'pass',actual,unit:item.unit});
    }
    return {passed:true,spec_hash:hash,checks,solver_called:false};
  }
  P.dispatchConstraints=Object.freeze({supports,derive,compile,validate,verifyResult,isDerived});
})(window.PA,window);
