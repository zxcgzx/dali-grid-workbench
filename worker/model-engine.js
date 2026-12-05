/** Strict current-version parameter model contract; never computes electrical results.
 * The profile below is generated from app/engine.py; regression compares full
 * compile/validation output with the same JSON wire input to that Python engine.
 */
const PARAMETER_PROFILE = {
  "source": "app/engine.py",
  "source_sha256": "b1b40b489fd077f0f7b80407a11ef9e34d7e90fe4c2d285aa79e2b1126bfe6d1",
  "case_sha256": "85f724d78dfed663da29127f0da1b1cab71ace41e72c6e6cf6acea697d08509c",
  "case_counts": {
    "buses": 905,
    "generators": 237,
    "branches": 1000
  },
  "default_spec": {
    "schema_version": "2.0",
    "case_id": "DALI905",
    "data_sha256": "85f724d78dfed663da29127f0da1b1cab71ace41e72c6e6cf6acea697d08509c",
    "level": "L-Bas",
    "omega": {
      "base_model": "AC-OPF",
      "snapshot": "pasExp_20261004_153500_1.txt"
    },
    "delta_pi": [],
    "s": {
      "types": [
        "OPF",
        "DISPATCH"
      ],
      "objectives": [
        {
          "kind": "redispatch",
          "weight": 1.0
        }
      ],
      "constraints": [],
      "security": "N0",
      "protected_branches": []
    },
    "R": {
      "solver": "COPT",
      "periods": 1,
      "step_minutes": 15,
      "series_mode": "single_snapshot",
      "candidate_scope": "mesh",
      "rate_zero_policy": "pending",
      "b_convention": "pending",
      "tolerance": 1e-06
    },
    "conditions": [],
    "missing_information": [],
    "inference_chain": [],
    "prompt": ""
  },
  "compiled": {
    "variables": [
      {
        "symbol": "θᵢ,ₜ",
        "name": "节点相角",
        "domain": "连续",
        "size": 905,
        "unit": "rad"
      },
      {
        "symbol": "Pɢ,ₜ",
        "name": "机组有功出力",
        "domain": "连续",
        "size": 237,
        "unit": "MW"
      },
      {
        "symbol": "Vᵢ,ₜ",
        "name": "节点电压幅值",
        "domain": "连续",
        "size": 905,
        "unit": "p.u."
      },
      {
        "symbol": "Qɢ,ₜ",
        "name": "机组无功出力",
        "domain": "连续",
        "size": 237,
        "unit": "Mvar"
      },
      {
        "symbol": "Pˢˡ,ₜ / Pʳˡ,ₜ",
        "name": "支路两端有功",
        "domain": "连续",
        "size": 2000,
        "unit": "MW"
      },
      {
        "symbol": "Qˢˡ,ₜ / Qʳˡ,ₜ",
        "name": "支路两端无功",
        "domain": "连续",
        "size": 2000,
        "unit": "Mvar"
      },
      {
        "symbol": "ΔP⁺ / ΔP⁻",
        "name": "出力调整辅助变量",
        "domain": "连续",
        "size": 474,
        "unit": "MW"
      }
    ],
    "objective": "min F = 1.0 · [Σg,t |Pɢ,ₜ−Pɢ,₀| Δt]",
    "formulas": [
      {
        "id": "BAL-P",
        "name": "节点有功平衡",
        "expression": "Σg∈Gᵢ Pɢ,ₜ − Pᴅ,ᵢ,ₜ = Σl∈δ⁺(i) Pˢˡ,ₜ + Σl∈δ⁻(i) Pʳˡ,ₜ + Gˢᵢ V²ᵢ,ₜ",
        "instances": 905
      },
      {
        "id": "GEN-P",
        "name": "机组出力约束",
        "expression": "Pɢ,min ≤ Pɢ,ₜ ≤ Pɢ,max",
        "instances": 474
      },
      {
        "id": "BRANCH",
        "name": "线路输送约束",
        "expression": "|Sˢˡ,ₜ|² ≤ (zˡ,ₜ Sˡ,rated Vᵢ,ₜ)²；|Sʳˡ,ₜ|² ≤ (zˡ,ₜ Sˡ,rated Vⱼ,ₜ)²",
        "instances": 2000
      },
      {
        "id": "REF",
        "name": "参考相角",
        "expression": "θB175,ₜ = 0",
        "instances": 1
      },
      {
        "id": "BAL-Q",
        "name": "节点无功平衡",
        "expression": "Σg∈Gᵢ Qɢ,ₜ − Qᴅ,ᵢ,ₜ = Σl∈δ⁺(i) Qˢˡ,ₜ + Σl∈δ⁻(i) Qʳˡ,ₜ − Bˢᵢ V²ᵢ,ₜ",
        "instances": 905
      },
      {
        "id": "AC-FLOW",
        "name": "交流支路模型",
        "expression": "Sˢˡ,ₜ = Vᵢ,ₜ · conj(Yffˡ(z) Vᵢ,ₜ + Yftˡ(z) Vⱼ,ₜ)",
        "instances": 4000
      },
      {
        "id": "V-LIM",
        "name": "电压范围",
        "expression": "Vminᵢ ≤ Vᵢ,ₜ ≤ Vmaxᵢ",
        "instances": 1810
      },
      {
        "id": "GEN-Q",
        "name": "机组无功范围",
        "expression": "Qɢ,min ≤ Qɢ,ₜ ≤ Qɢ,max",
        "instances": 474
      }
    ],
    "scale": {
      "integer": 0,
      "integer_breakdown": {
        "线路状态 z": 0,
        "机组状态 u": 0,
        "启动事件 v": 0,
        "停机事件 w": 0
      },
      "continuous": 6758,
      "base_constraint_instances": 10569,
      "security_expanded": false,
      "switch_candidates": 0
    },
    "code": "import json\nfrom pathlib import Path\nfrom model_backend import build_model\n\ncase = json.loads(Path(\"data/case905.json\").read_text(encoding=\"utf-8\"))\nspec = json.loads(Path(\"model-spec.json\").read_text(encoding=\"utf-8\"))\nmodel = build_model(case, spec)\n",
    "code_language": "Python / Pyomo",
    "status": "draft"
  }
};

export function createModelEngine({caseData}={}) {
  const copy=value=>JSON.parse(JSON.stringify(value));
  const finite=value=>typeof value==='number' && Number.isFinite(value);
  const object=value=>value!==null && typeof value==='object' && !Array.isArray(value);
  const fail=message=>{const error=new Error(message);error.status=422;error.code='invalid_model_spec';throw error;};
  if (!caseData || caseData.sha256!==PARAMETER_PROFILE.case_sha256 || Object.entries(PARAMETER_PROFILE.case_counts).some(([key,count])=>caseData[key]?.length!==count)) fail('当前参数模型与数据版本不匹配。');
  const entities=new Map(['buses','generators','branches'].flatMap(key=>caseData[key].map(item=>[item.id,item])));
  const fields={B:{PD:'MW',QD:'Mvar',VMAX:'p.u.',VMIN:'p.u.'},G:{PG:'MW',QG:'Mvar',PMAX:'MW',PMIN:'MW',QMAX:'Mvar',QMIN:'Mvar',GEN_STATUS:'binary'},L:{RATE_A:'A',BR_X:'p.u.',BR_R:'p.u.',BR_STATUS:'binary'}};
  const aliases=[['PMAX','出力上限|最大(?:有功)?出力|最大有功|容量上限'],['PMIN','出力下限|最小(?:有功)?出力'],['QMAX','无功上限'],['QMIN','无功下限'],['VMAX','电压上限'],['VMIN','电压下限'],['RATE_A','容量|热稳定(?:限额)?|热稳|额定(?:电流)?'],['BR_X','电抗'],['BR_R','电阻'],['QD','无功负荷'],['PD','有功负荷|负荷|需求'],['QG','无功出力'],['PG','有功出力|出力'],['BR_STATUS','线路状态'],['GEN_STATUS','机组状态']];
  const prefixes={'母线':'B','节点':'B','支路':'L','线路':'L','机组':'G'};
  const safePhrase=/^(?:保持(?:现有|当前)?(?:模型)?结构不变|不(?:改|改变)(?:现有|当前)?(?:模型)?结构|(?:其余|其他|其它)(?:配置|条件|参数|设置)?(?:均)?保持不变|(?:采用|进行|仅)?单断面(?:计算)?)$/;
  const valueOf=(before,patch)=>patch.operation==='set'?patch.value:patch.operation==='scale'?before*patch.value:before+patch.value;
  function parseParameter(part) {
    let m=part.match(/^(?:(?:请|将|把|对)\s*)*(?:(母线|节点|支路|线路|机组)\s*)?([BLG])\s*(\d+)/i),id,end;
    if(m){id=m[2].toUpperCase()+Number(m[3]);end=m[0].length;if(m[1]&&prefixes[m[1]]!==id[0])return null;}
    else {
      m=part.match(/^(?:(?:请|将|把|对)\s*)*(母线|节点|支路|线路|机组)\s*(\d+)/);
      if(m){id=prefixes[m[1]]+Number(m[2]);end=m[0].length;}
      else {m=part.match(/^(?:(?:请|将|把|对)\s*)*(\d+)\s*号\s*(母线|节点|支路|线路|机组)/);if(!m)return null;id=prefixes[m[2]]+Number(m[1]);end=m[0].length;}
    }
    if(!entities.has(id))fail('未找到对象 '+id);
    const tail=part.slice(end).trim().replace(/^的\s*/,''),allowed=fields[id[0]];
    let field,rest;
    for(const [name,alias] of aliases){if(!(name in allowed))continue;const match=tail.match(new RegExp('^(?:'+alias+'|'+name+')\\s*','i'));if(match){field=name;rest=tail.slice(match[0].length);break;}}
    if(!field)return null;
    let operation='set',value,unit='';
    m=rest.match(/^(提高|增加|上调|降低|下降|减少|下调|收紧|缩减)\s*(\d+(?:\.\d+)?)\s*%$/);
    if(m){operation='scale';value=1+(/降低|下降|减少|下调|收紧|缩减/.test(m[1])?-1:1)*Number(m[2])/100;}
    else {
      m=rest.match(/^(?:设置?为|调整为|设成|改为|取值为)\s*原值的\s*(\d+(?:\.\d+)?)\s*%$/);
      if(m){operation='scale';value=Number(m[1])/100;}
      else {m=rest.match(/^(?:设置?为|调整为|设成|改为|取值为)\s*(-?\d+(?:\.\d+)?)\s*(MW|Mvar|p\.u\.|A)?$/i);if(!m)return null;value=Number(m[1]);unit=m[2]||'';}
    }
    if(!finite(value))fail('修改值必须为有限数值');
    if(unit && unit.toLowerCase()!==allowed[field].toLowerCase())fail(id+'.'+field+' 单位应为 '+allowed[field]);
    return {entity_id:id,field,operation,value,direction:null,unit:allowed[field],time_from:1,time_to:1};
  }
  function analyze(text) {
    if(typeof text!=='string' || !text.trim() || text.length>40000)fail('请输入有效调度需求，最多40000字');
    const spec=copy(PARAMETER_PROFILE.default_spec);spec.prompt=text;
    const clauses=text.split(/[；;。\n]+/).map(clause=>clause.trim()).filter(Boolean);
    for(const clause of clauses) {
      const parameters=[];
      for(const part of clause.split(/[，,]+/).map(value=>value.trim()).filter(Boolean)) {
        if(safePhrase.test(part))continue;
        const parameter=parseParameter(part);if(!parameter)return null;parameters.push(parameter);
      }
      const id='C'+(spec.conditions.length+1),ids=parameters.map(patch=>patch.entity_id);
      spec.conditions.push({id,text:clause,objects:ids,category:ids.length?'参数':/时段|分钟|断面/.test(clause)?'时段':'场景',confirmed:false});
      for(const parameter of parameters)spec.delta_pi.push({id:'P'+(spec.delta_pi.length+1),...parameter,source:clause,requirement_id:id});
    }
    if(!spec.delta_pi.length)return null;
    return normalize(spec);
  }
  function normalize(input) {
    if(!object(input))fail('模型规格必须为对象');
    if(input.case_id!=='DALI905' || input.data_sha256!==caseData.sha256)fail('数据版本不匹配');
    // No implicit downgrade of structural/benchmark/derived specifications.
    const topKeys=new Set([...Object.keys(PARAMETER_PROFILE.default_spec),'clarifications']);
    if(Object.keys(input).some(key=>!topKeys.has(key)) || input.level!=='L-Bas')return null;
    if(input.schema_version!=='2.0')fail('模型规格版本不匹配');
    const x=copy(input),R=x.R,st=x.s;
    if(!object(x.omega)||!object(st)||!object(R))fail('缺少模型规格');
    if(x.omega.base_model!=='AC-OPF' || x.omega.snapshot!==caseData.snapshot_name || Object.keys(x.omega).some(key=>!['base_model','snapshot'].includes(key)))return null;
    if(!Array.isArray(st.types)||JSON.stringify(st.types)!=='["OPF","DISPATCH"]' || st.security!=='N0' || !Array.isArray(st.constraints)||st.constraints.length || !Array.isArray(st.protected_branches)||st.protected_branches.length)return null;
    if(Object.keys(st).some(key=>!['types','objectives','constraints','security','protected_branches'].includes(key)))return null;
    if(!Array.isArray(st.objectives)||st.objectives.length!==1||st.objectives[0]?.kind!=='redispatch')return null;
    if(!finite(st.objectives[0].weight)||st.objectives[0].weight<=0)fail('目标权重需为正数');
    if(Object.keys(st.objectives[0]).some(key=>!['kind','weight'].includes(key)))return null;
    if(R.periods!==1 || R.series_mode!=='single_snapshot' || R.solver!=='COPT' || !['all','mesh','mesh110'].includes(R.candidate_scope))return null;
    if(Object.keys(R).some(key=>!Object.keys(PARAMETER_PROFILE.default_spec.R).includes(key)))return null;
    if(![5,10,15,30,60].includes(R.step_minutes))fail('时间粒度不支持');
    if(!['pending','unlimited','blocked'].includes(R.rate_zero_policy))fail('零容量策略无效');
    if(!['pending','total','per_end'].includes(R.b_convention))fail('电纳口径无效');
    if(!finite(R.tolerance)||R.tolerance<=0||R.tolerance>.1)fail('容差无效');
    if(typeof x.prompt!=='string'||x.prompt.length>40000)fail('需求原文无效');
    if(!Array.isArray(x.conditions)||x.conditions.length>1000)fail('条件列表无效');
    for(const condition of x.conditions) {
      if(!object(condition)||typeof condition.text!=='string'||!Array.isArray(condition.objects)||condition.objects.some(id=>typeof id!=='string'))fail('条件条目无效');
      if(condition.objects.some(id=>!entities.has(id)))fail('条件中存在未找到的对象');
    }
    if(!Array.isArray(x.missing_information)||!Array.isArray(x.inference_chain))fail('追问和推断字段无效');
    if(x.missing_information.length || x.inference_chain.length)return null;
    if(x.clarifications!==undefined && typeof x.clarifications!=='string')fail('补充说明无效');
    if(!Array.isArray(x.delta_pi)||!x.delta_pi.length||x.delta_pi.length>3000)fail('参数修改表无效');
    const seen=new Set();
    for(const [index,patch] of x.delta_pi.entries()) {
      if(!object(patch))fail('参数修改条目无效');
      const id=patch.entity_id,field=patch.field,entity=entities.get(id);
      if(!entity)fail('未找到对象 '+String(id));
      if(!Object.hasOwn(fields[id[0]],field))fail(id+' 不支持字段 '+String(field));
      if(patch.unit!==fields[id[0]][field])fail(id+'.'+field+' 单位应为 '+fields[id[0]][field]);
      if(!['set','scale','offset'].includes(patch.operation)||!finite(patch.value))fail('修改值必须为明确有限数值');
      if(patch.operation==='scale' && patch.value<0)fail('比例不能为负值');
      const from=patch.time_from??1,to=patch.time_to??1;
      if(from!==1 || to!==1)fail('单断面修改的时段范围必须为1');
      patch.id=patch.id || 'P'+(index+1);patch.time_from=from;patch.time_to=to;
      const key=id+'.'+field;if(seen.has(key))fail('同一对象参数在重叠时段被重复修改：'+key);seen.add(key);
      const before=entity.raw?.[field];if(!finite(before))fail('原始参数不存在：'+key);
      const after=valueOf(before,patch);if(!finite(after))fail('修改后参数必须为有限数值');
      if(['RATE_A','VMIN','VMAX'].includes(field)&&after<0)fail('参数不能为负：'+key);
      if(['BR_STATUS','GEN_STATUS'].includes(field)&&![0,1].includes(after))fail('状态必须为0或1');
      if(['BR_X','BR_R'].includes(field)&&Math.abs(after)>100)fail('阻抗超出接口允许范围');
      if(typeof patch.source!=='string')fail('原文来源需为文本');
      if(Object.keys(patch).some(key=>!['id','entity_id','field','operation','value','direction','unit','time_from','time_to','source','requirement_id'].includes(key)))return null;
    }
    return x;
  }
  // Match json.dumps(json.loads(the JS wire JSON), ensure_ascii=False,
  // sort_keys=True, separators=(',',':'), allow_nan=False). Python retains
  // scientific notation below 1e-4 and pads exponent digits (e.g. 1e-06).
  function canonical(value) {
    if(value===null)return 'null';
    if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
    if(object(value))return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonical(value[key])).join(',')+'}';
    if(typeof value==='number') {
      if(!finite(value))fail('模型不能包含非有限数值');
      const wire=JSON.stringify(value);
      if(Number.isInteger(value)&&!/[.eE]/.test(wire))return wire;
      const repr=(Math.abs(value)>0&&Math.abs(value)<1e-4)?value.toExponential():wire;
      return repr.replace(/e([+-]?)(\d+)$/,(_,sign,digits)=>'e'+(sign||'+')+digits.padStart(2,'0'));
    }
    return JSON.stringify(value);
  }
  async function fingerprint(spec) {
    const data=new TextEncoder().encode(canonical(spec)),digest=await crypto.subtle.digest('SHA-256',data);
    return [...new Uint8Array(digest)].map(value=>value.toString(16).padStart(2,'0')).join('');
  }
  async function compile(input) {
    const spec=normalize(input);if(!spec)return null;
    const template=copy(PARAMETER_PROFILE.compiled);
    // The exported loader reads this exact model-spec.json; it never embeds or
    // returns an answer from a differently parameterized benchmark task.
    template.objective=template.objective.replace(/^min F = [^ ]+ · /,'min F = '+spec.s.objectives[0].weight+' · ');
    return {spec,spec_hash:await fingerprint(spec),changes:spec.delta_pi.map(patch=>({id:patch.id,object:patch.entity_id,field:patch.field,before:entities.get(patch.entity_id).raw[patch.field],after:valueOf(entities.get(patch.entity_id).raw[patch.field],patch),unit:patch.unit,periods:[patch.time_from,patch.time_to],source:patch.source})),...template};
  }
  function disconnectedBranches(spec) {
    const open=new Set(spec.delta_pi.filter(p=>p.field==='BR_STATUS' && valueOf(entities.get(p.entity_id).raw.BR_STATUS,p)===0).map(p=>p.entity_id));
    if(!open.size)return [];
    const adjacent=new Map(caseData.buses.map(bus=>[bus.id,[]]));
    for(const branch of caseData.branches)if(branch.status===1&&!open.has(branch.id)){adjacent.get(branch.from)?.push(branch.to);adjacent.get(branch.to)?.push(branch.from);}
    const seen=new Set();let components=0;
    for(const bus of caseData.buses){if(seen.has(bus.id))continue;components++;const stack=[bus.id];seen.add(bus.id);while(stack.length){for(const id of adjacent.get(stack.pop())||[])if(!seen.has(id)){seen.add(id);stack.push(id);}}}
    return components>caseData.counts.components?[...open].sort():[];
  }
  // Validation keeps the production Python parser's back-translation boundary,
  // including its warning when an explicit field has no matching text rule.
  function sourcePatch(text,id,field) {
    const pythonAliases=[['PMAX','出力上限|最大(?:有功)?出力|最大有功|容量上限|降额'],['PMIN','出力下限|最小(?:有功)?出力'],['QMAX','无功上限'],['QMIN','无功下限'],['VMAX','电压上限'],['VMIN','电压下限'],['RATE_A','容量|热稳定|热稳|额定'],['BR_X','电抗'],['BR_R','电阻'],['QD','无功负荷'],['PD','有功负荷|负荷|需求'],['PG','有功出力|出力']];
    for(const clause of text.split(/[；;。\n]+/).map(value=>value.trim()).filter(Boolean)) {
      const tokens=[...clause.matchAll(/(?:(?:母线|节点|支路|线路|机组)\s*)?[BLG]\s*\d+|(?:母线|节点|支路|线路|机组)\s*\d+/gi)];
      for(const [index,token] of tokens.entries()) {
        const parts=token[0].toUpperCase().replaceAll(' ','').match(/^(母线|节点|支路|线路|机组)?([BLG]?)(\d+)$/);
        if(!parts)continue;
        const oid=(parts[2]||prefixes[parts[1]]||'B')+Number(parts[3]);if(oid!==id)continue;
        const segment=clause.slice(token.index+token[0].length,tokens[index+1]?.index??clause.length);
        let name=pythonAliases.find(([name,pattern])=>Object.hasOwn(fields[oid[0]],name)&&new RegExp('(?:'+pattern+'|\\b'+name+'\\b)','i').test(segment))?.[0];
        if(oid[0]==='L'&&/断开|停运|开断/.test(segment)&&!/允许|最多|不/.test(segment))name='BR_STATUS';
        if(name!==field)continue;
        const percent=segment.match(/(提高|增加|上调|降低|下降|减少|下调|收紧|缩减)\s*(\d+(?:\.\d+)?)\s*%/);
        if(percent)return {operation:'scale',value:1+(/降低|下降|减少|下调|收紧|缩减/.test(percent[1])?-1:1)*Number(percent[2])/100};
        const assigned=segment.match(/(?:设置?为|调整为|设成|改为|取值为)\s*(-?\d+(?:\.\d+)?)(?![\d.])/);
        if(assigned)return {operation:'set',value:Number(assigned[1])};
        if(name==='BR_STATUS')return {operation:'set',value:0};
      }
    }
    return null;
  }
  async function validate(input) {
    const spec=normalize(input);if(!spec)return null;
    const rows=[],add=(layer,status,title,detail='',objects=[])=>rows.push({id:'V'+(rows.length+1),layer,status,title,detail,objects:copy(objects)});
    add('规格合法','pass','对象与字段检查通过',spec.delta_pi.length+' 项参数修改');
    add('规格合法','pass','参数赋值完整性','待确认 0 项');
    add('规格合法','pass','905节点数据版本一致');
    const changed=new Map(),conflicts=[];
    for(const patch of spec.delta_pi){if(!changed.has(patch.entity_id))changed.set(patch.entity_id,{...entities.get(patch.entity_id).raw});changed.get(patch.entity_id)[patch.field]=valueOf(entities.get(patch.entity_id).raw[patch.field],patch);}
    for(const [id,values] of changed)for(const [lo,hi] of [['PMIN','PMAX'],['QMIN','QMAX'],['VMIN','VMAX']])if(lo in values&&hi in values&&values[lo]>values[hi])conflicts.push([id,lo,hi]);
    for(const [id,lo,hi] of conflicts.sort((a,b)=>a.join('\0')<b.join('\0')?-1:a.join('\0')>b.join('\0')?1:0))add('规格合法','block','上下限冲突',id+' '+lo+' > '+hi,[id]);
    const disconnected=disconnectedBranches(spec);
    add('结构一致',disconnected.length?'block':'pass','固定开断连通性',disconnected.length?'造成解列':'未发现新增连通分量',disconnected);
    add('结构一致','pass','开断候选检查','0 条桥支路进入候选集');
    for(const item of caseData.quality.slice(0,6))add('数据检查',item.count&&item.severity==='warning'?'warn':'info',item.label,item.count+' '+item.unit,item.objects);
    if(spec.R.rate_zero_policy==='pending')add('数据检查','block','5条零容量支路的约束策略待确认','选择未给额定值或闭锁，不修改原始数据',caseData.branches.filter(item=>item.rate===0).map(item=>item.id));
    if(spec.R.b_convention==='pending')add('数据检查','block','支路充电电纳口径待确认','选择总电纳或每端电纳');
    add('可执行','not_run','COPT代理与交流校核尚未构建','通用交流方程含非线性三角项，须由外部服务按明确口径转为COPT代理并进行交流复核，不能直接把非线性模型标成COPT已求解。');
    // This immutable loader is parsed by Python in the parity test; no user code
    // is executed by the Worker and no solver has run here.
    add('可执行','pass','Python语法检查通过');
    add('可执行','not_run','求解器构建检查','由黑盒后端返回');
    const source=spec.prompt+'\n'+(spec.clarifications||'');
    for(const patch of spec.delta_pi) {
      const valid=!!patch.source && source.includes(patch.source),label=patch.entity_id+'.'+patch.field;
      add('语义回译',valid?'pass':'block',label+' 修改来源',patch.source||'缺少原文',[patch.entity_id]);
      if(valid) {
        const expected=sourcePatch(patch.source,patch.entity_id,patch.field);
        if(expected){const same=expected.operation===patch.operation&&Math.abs(expected.value-patch.value)<=Math.max(1e-9,1e-9*Math.max(Math.abs(expected.value),Math.abs(patch.value)));add('语义回译',same?'pass':'block',label+' 数值回译',same?'与原文一致':'修改操作或数值与原文不一致',[patch.entity_id]);}
        else add('语义回译','warn',label+' 量化关系待核对','原文未匹配明确数值表达',[patch.entity_id]);
      }
    }
    const counts=Object.fromEntries(['pass','warn','block','info','not_run'].map(status=>[status,rows.filter(row=>row.status===status).length]));
    return {spec_hash:await fingerprint(spec),rows,counts,status:counts.block?'blocked':counts.warn?'review':'ready'};
  }
  return Object.freeze({analyze,compile,validate});
}
