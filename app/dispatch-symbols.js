/* Symbolic presentation of the current numerical model. Never changes solver input. */
(function (P) {
  'use strict';
  const list = value => Array.isArray(value) ? value : [];
  const copy = value => value == null ? value : JSON.parse(JSON.stringify(value));
  const tex = String.raw;
  const letter = index => {let value = index + 1, out = ''; while (value) {value--; out = String.fromCharCode(97 + value % 26) + out; value = Math.floor(value / 26);} return out;};
  const definitions = new Set(['LOSS-PROXY', 'CURTAILMENT', 'H-BASE-OBJECTIVE']);
  const variableNotes = {
    '基点相角增量':'母线相角相对线性化基点的变化', '基点电压幅值增量':'母线电压幅值相对基点的变化',
    '机组有功出力':'参与当前优化的机组有功决策量', '机组无功出力':'参与当前优化的机组无功决策量',
    '主动开断候选状态':'候选线路的投运或开断决策', '电压上越限松弛':'电压高于上限时的非负松弛量',
    '电压下越限松弛':'电压低于下限时的非负松弛量'
  };

  function project(compiled) {
    if (!compiled) return {objective:'',formulas:[],variables:[],parameters:[]};
    const parameters = new Map(), spec = compiled.spec || {}, baseSpec = spec.base_spec || spec;
    const constraints = list(baseSpec.s?.constraints), objectives = list(baseSpec.s?.objectives);
    let genericIndex = 0;
    const parameter = (symbol, name, unit = '—', value = null, description = name, kind = '参数') => {
      if (!parameters.has(symbol)) parameters.set(symbol, {symbol,name,unit,value:copy(value),description,kind,domain:kind});
      return symbol;
    };
    const constraint = kind => constraints.find(item => item.kind === kind);
    const weight = (kind, symbol, name) => parameter(symbol,name,'权重',objectives.find(item => item.kind === kind)?.weight ?? null);
    const basePower = () => parameter('S_B','基准功率','MVA',baseSpec.R?.base_mva ?? P.case?.baseMVA ?? P.case?.base_mva ?? null);
    const interval = () => parameter(tex`\Delta t`,'时段长度','h',Number.isFinite(spec.R?.step_minutes) ? spec.R.step_minutes / 60 : null);
    const periods = () => parameter('N_T','时段数量','时段',spec.R?.periods ?? null);
    const index = (symbol, name, value) => parameter(symbol,name,'设备 / 集合',value,name,'索引与集合');
    const renewable = () => {
      const bounds = constraint('renewable_bounds');
      index(tex`G_{\mathrm{RE}}`,'新能源机组集合',bounds?.entities || baseSpec.R?.renewable_rows || null);
      parameter(tex`\overline{P}^{\mathrm{avail}}_g`,'机组可发功率','MW',bounds?.upper_mw || bounds?.value || null,'新能源机组在当前断面的可发功率上限');
      return tex`\sum_{g\in G_{\mathrm{RE}}}(\overline{P}^{\mathrm{avail}}_g-P_g)`;
    };

    // Unknown expressions use a token walk, not a global number replacement.
    // Numeric powers, base-point exponents, binary domains and (1-z) remain
    // mathematical constants; data literals receive separate, reversible names.
    function generic(source, label) {
      let out = '', at = 0;
      const value = String(source || '');
      const groupEnd = start => {let depth = 1, cursor = start + 1; for (; cursor < value.length && depth; cursor++) {if (value[cursor] === '{' && value[cursor-1] !== '\\') depth++; if (value[cursor] === '}' && value[cursor-1] !== '\\') depth--;} return cursor;};
      while (at < value.length) {
        const ch = value[at];
        if (ch === '^') {
          const end = value[at+1] === '{' ? groupEnd(at+1) : at + 2;
          out += value.slice(at,end); at = end; continue;
        }
        if (ch === '\\') {
          const command = value.slice(at).match(/^\\(?:mathrm|text|operatorname|mathsf)\{/);
          if (command) {const end=groupEnd(at+command[0].length-1);out+=value.slice(at,end);at=end;continue;}
          const token = value.slice(at).match(/^\\[a-zA-Z]+/);
          if (token) {out+=token[0];at+=token[0].length;continue;}
        }
        const match = value.slice(at).match(/^(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?/);
        if (!match) {out+=ch;at++;continue;}
        const token=match[0], before=value.slice(0,at), after=value.slice(at+token.length);
        const structural = token === '0' || (token === '1' && (/(?:[A-Za-z]_|_\{[a-z]\s*=\s*)$/.test(before) || /^\s*[-−]\s*z/.test(after) || /(?:\{0,|\\\{0,)\s*$/.test(before))) || (token === '2' && /^\s*(?:[A-Za-z]|\\[A-Za-z])/.test(after) && /(?:BAL-|LOSS-)/.test(label));
        if (structural) {out+=token;at+=token.length;continue;}
        const subscript = /_\{(?:[^{}]*,)?\s*$/.test(before) || /_$/.test(before);
        const symbol = (subscript ? 'i' : '\\kappa') + '_{' + letter(genericIndex++) + '}';
        parameter(symbol, (subscript ? '模型对象索引' : label + '参数') + ' ' + letter(genericIndex-1), subscript ? '索引' : '—', Number(token), subscript ? '与原模型中的设备或集合索引一一对应' : '保留原表达式位置与运算关系的输入参数', subscript ? '索引与集合' : '参数');
        out+=subscript && /_$/.test(before) ? '{'+symbol+'}' : symbol;at+=token.length;
      }
      return out;
    }

    function baseObjective(source = compiled.objective) {
      // Only the known proxy family has these objective components. Other
      // backend families retain their exact expression through token projection.
      if (!objectives.some(item=>item.kind==='loss_proxy') || objectives.some(item=>!['loss_proxy','voltage_slack','switching','renewable'].includes(item.kind)) || !String(source).includes('\\widehat{P}_{\\mathrm{loss}}')) return generic(source,'目标函数');
      const byKind=kind=>objectives.find(item=>item.kind===kind)?.weight;
      let expected=tex`\min J = \widehat{P}_{\mathrm{loss}}`;
      if (byKind('loss_proxy')!==1) return generic(source,'目标函数');
      if (byKind('voltage_slack')!==undefined) expected+='+'+byKind('voltage_slack')+tex`\sum_i(s_i^+ + s_i^-)`;
      if (byKind('switching')!==undefined) expected+='+'+byKind('switching')+tex`\sum_{\ell\in C}(1-z_\ell)`;
      if (byKind('renewable')!==undefined) {
        const bounds=constraint('renewable_bounds'),ids=list(bounds?.entities),values=list(bounds?.upper_mw);
        if (ids.length!==2 || values.length!==2 || !ids.every(id=>/^G\d+$/.test(id))) return generic(source,'目标函数');
        expected+='+'+byKind('renewable')+tex`\times`+(spec.R?.step_minutes/60)+tex`\left[`+ids.map((id,i)=>'('+values[i]+'-P_{'+id.slice(1)+'})').join('+')+tex`\right]`;
      }
      if (String(source).replace(/\s/g,'')!==expected.replace(/\s/g,'')) return generic(source,'目标函数');
      let expression = tex`\min J = ` + weight('loss_proxy',tex`w_{\mathrm{loss}}`,'网损代理权重') + tex`\widehat{P}_{\mathrm{loss}}`;
      if (objectives.some(item=>item.kind==='voltage_slack')) expression += '+' + weight('voltage_slack','w_V','电压越限惩罚权重') + tex`\sum_i(s_i^+ + s_i^-)`;
      if (objectives.some(item=>item.kind==='switching')) expression += '+' + weight('switching',tex`w_{\mathrm{sw}}`,'主动开断代价权重') + tex`\sum_{\ell\in C}(1-z_\ell)`;
      if (objectives.some(item=>item.kind==='renewable')) expression += '+' + weight('renewable',tex`w_{\mathrm{curt}}`,'新能源弃电权重') + interval() + renewable();
      return expression;
    }

    function addition(formula) {
      const item=formula.addition, suffix=letter(list(compiled.formulas).filter(row=>row.addition).indexOf(formula));
      if (item.kind==='max_open') return tex`\sum_{\ell\in C}(1-z_\ell)\le ` + parameter(tex`K_{\mathrm{add},`+suffix+'}','追加开断上限','条',item.upper);
      const isVoltage=item.kind==='bus_voltage', idx=(isVoltage?'i':'g')+'_{'+suffix+'}';
      index(idx,isVoltage?'追加约束母线':'追加约束机组',item.entity_id);
      const variable=isVoltage?'V_{'+idx+'}^{0}+\\Delta V_{'+idx+'}':basePower()+'p_{'+idx+'}';
      const root=isVoltage?'V':'P', unit=item.unit || (isVoltage?'p.u.':'MW');
      const symbol=kind=>parameter(root+'_{'+idx+'}^{\\mathrm{'+kind+'}}', (isVoltage?'电压':'有功出力')+(kind==='set'?'设定值':kind==='min'?'硬下限':'硬上限'), unit, kind==='min'?item.lower:item.upper);
      if (item.lower!==null && item.lower===item.upper) return variable+'='+symbol('set');
      return (item.lower!==null?symbol('min')+'\\le ':'')+variable+(item.upper!==null?'\\le '+symbol('max'):'');
    }

    function formulaExpression(formula) {
      const id=formula.id, raw=String(formula.expression || '');
      if (formula.addition) return addition(formula);
      if (id==='LOSS-PROXY') {basePower(); return raw.replace(/\b100(?=\\sum)/g,'S_B');}
      if (id==='TRUST') {
        // The separate bounds share no numeric-to-symbol dictionary: equal
        // values in different physical units must never become one parameter.
        const value=raw.replace(/(\\Delta\\theta_i\|\\le)([\d.]+)/,(_,prefix,n)=>prefix+parameter(tex`\epsilon_\theta`,'相角增量信赖域','rad',Number(n)));
        return value.replace(/(\\Delta V_i\|\\le)([\d.]+)/,(_,prefix,n)=>prefix+parameter(tex`\epsilon_V`,'电压增量信赖域','p.u.',Number(n)));
      }
      if (id==='CANDIDATE-ANGLE') return raw.replace(/\\max\(([\d.]+),2\|([\s\S]*)\|\+([\d.]+)\)/,(_,floor,body,margin)=>'\\max('+parameter(tex`\delta_{\min}`,'最小角差边界','rad',Number(floor))+',2|'+body+'|+'+parameter(tex`\epsilon_\delta`,'角差裕度','rad',Number(margin))+')');
      if (id==='MAX-OPEN') return raw.replace(/(\\le)(\d+)\s*$/,(_,op,n)=>op+' '+parameter(tex`K_{\max}`,'最大主动开断数','条',Number(n)));
      if (id==='RENEWABLE') {renewable(); return tex`0\le P_g\le\overline{P}^{\mathrm{avail}}_g,\quad g\in G_{\mathrm{RE}}`;}
      if (id==='CURTAILMENT') return tex`E_{\mathrm{curt}}=`+interval()+renewable();
      if (id==='Q1-DISPATCH') {
        const item=constraint('generator_fixed');index('g_d','指定调减机组',item?.entities || null);
        parameter('P_{g_d}^{0}','调减前有功出力','MW',item?.baseline_mw);parameter(tex`\Delta P_{g_d}^{\mathrm{down}}`,'调减幅度','MW',item?.down_mw);parameter('P_{g_d}^{\\mathrm{set}}','调整后目标出力','MW',item?.value);
        return tex`P_{g_d}=P_{g_d}^{0}-\Delta P_{g_d}^{\mathrm{down}}=P_{g_d}^{\mathrm{set}}`;
      }
      if (id==='Q1-ALARM') {
        const item=constraint('line_active_limit');index(tex`\ell_a`,'监控线路',item?.entities);parameter(tex`\rho_\ell`,'线路负载率限值','比例',item?.fraction);parameter(tex`F_{\ell_a}^{\mathrm{rated}}`,'线路有功参考容量','MW',item?.rating_mw);parameter(tex`\overline F_{\ell_a}`,'线路有功上限','MW',item?.value);
        return tex`\max(|PF_{\ell_a}|,|PT_{\ell_a}|)\le\rho_\ell F_{\ell_a}^{\mathrm{rated}}=\overline F_{\ell_a}`;
      }
      if (id==='Q1-ONLINE') {index(tex`\ell_a`,'监控线路',constraint('line_active_limit')?.entities);return tex`\mathrm{BR\_STATUS}_{\ell_a}=1`;}
      if (id==='Q2-MAINTENANCE') {index(tex`\ell_m`,'检修线路',constraint('maintenance')?.entities);return tex`\mathrm{BR\_STATUS}_{\ell_m}=0;\quad\ell_m\notin C`;}
      if (id==='Q3-GROUP') {
        const item=constraint('group_cap');index('G_c','限发机组群',item?.entities);parameter(tex`\rho_G`,'机组群装机限发比例','比例',item?.fraction);parameter('C_g','机组装机容量','MW',item?.installed_mw);parameter(tex`\overline P_G`,'机组群有功上限','MW',item?.value);
        return tex`\sum_{g\in G_c}P_g\le\rho_G\sum_{g\in G_c}C_g=\overline P_G`;
      }
      if (id==='Q4-SECTION') {const item=constraint('section_cap');index('L_s','有向送出断面线路',item?.entities || baseSpec.s?.protected_branches);parameter(tex`\overline F_s`,'送出断面有功上限','MW',item?.value);return tex`\sum_{\ell\in L_s}PF_\ell\le\overline F_s`;}
      if (id==='Q4-ONLINE') {index('L_s','有向送出断面线路',baseSpec.s?.protected_branches);return tex`\mathrm{BR\_STATUS}_\ell=1,\quad\ell\in L_s`;}
      if (id==='BAS-PARAMETER' || id.startsWith('BAS-PARAMETER-')) {
        const patch=list(baseSpec.delta_pi).find(item=>id==='BAS-PARAMETER' || id==='BAS-PARAMETER-'+item.field);
        if (patch && ['PD','VMAX','RATE_A'].includes(patch.field)) {
          const line=patch.field==='RATE_A', idx=line?'\\ell_d':'i_d';index(idx,line?'参数调整线路':'参数调整母线',patch.entity_id);
          const lhs=patch.field==='PD'?'P_{D,'+idx+'}':patch.field==='VMAX'?'V_{'+idx+'}^{\\max}':'I_{'+idx+'}^{\\mathrm{rated}}';
          const symbol=parameter(patch.field==='PD'?'\\overline P_{D,'+idx+'}':patch.field==='VMAX'?'\\overline V_{'+idx+'}':'\\overline I_{'+idx+'}',patch.field==='PD'?'有功负荷设定值':patch.field==='VMAX'?'电压上限设定值':'额定电流设定值',patch.unit,patch.value);
          return lhs+'='+symbol;
        }
      }
      if (id==='H-RANGE') {periods();interval();if(raw.includes('\\Omega'))index(tex`\Omega`,'运行方式集合',['正常方式','线路退出方式','机组退出方式']);return tex`\mathcal T=\{1,\ldots,N_T\}`+(raw.includes('\\Omega')?tex`,\quad\omega\in\Omega`:'');}
      if (id==='H-POWER') return tex`P^G_{g,t}[\mathrm{MW}]=`+basePower()+tex`P^G_{g,t}[\mathrm{p.u.}]`;
      if (id==='H-SCHEDULE') {index(tex`\ell_s`,'给定运行方式中的退出线路','L17');return tex`z_{\ell_s,t}^{\omega}=0\quad(t\in\mathcal T,\;\omega\in\Omega)`;}
      if (id==='H-LINE-OUT') {index(tex`\ell_o`,'线路退出场景的目标线路','L876');index(tex`\omega_\ell`,'线路退出运行方式','B0876');return tex`z_{\ell_o,t}^{\omega_\ell}=0,\quad P_{\ell_o,t}^{f}=P_{\ell_o,t}^{r}=Q_{\ell_o,t}^{f}=Q_{\ell_o,t}^{r}=0`;}
      if (id==='H-GEN-OUT') {index('g_o','机组退出场景的目标机组','G192');index(tex`\omega_g`,'机组退出运行方式','G0192');return tex`u_{g_o,t}^{\omega_g}=0,\quad P_{g_o,t}^{G,\omega_g}=Q_{g_o,t}^{G,\omega_g}=0`;}
      if (/^(?:BAL-P|BAL-Q|AC-LINEAR|SW-DISJUNCTION|THERMAL|V-SOFT|GEN-PERMISSION)$/.test(id)) return raw;
      return generic(raw,formula.name || id || '模型');
    }

    const base=compiled.base_compiled ? project(compiled.base_compiled) : null;
    if (base) for (const item of base.parameters) parameters.set(item.symbol,copy(item));
    let objective;
    if (base) {periods();interval();objective=tex`\min J_{\mathcal T}=\sum_{t\in\mathcal T}J_{\mathrm{base}}(x_t;\pi_t)`;}
    else if (String(compiled.objective).includes('N_{\\mathrm{sw}}') && objectives.some(item=>item.kind==='generation_energy')) {
      interval();basePower();weight('voltage_penalty','w_V','电压惩罚权重');weight('switching_event',tex`w_{\mathrm{sw}}`,'开关动作权重');index('G','参与运行计划的机组集合',compiled.scale?.generators ?? null);
      objective=tex`\min J=\Delta t\sum_{t\in\mathcal T}(S_B\sum_{g\in G}P^G_{g,t}+w_V\eta_t)+w_{\mathrm{sw}}N_{\mathrm{sw}}`;
    } else objective=baseObjective();
    const formulas=list(compiled.formulas).map(formula=>{
      let expression;
      if (base && formula.id==='H-BASE-OBJECTIVE') expression=tex`J_{\mathrm{base}}(x_t;\pi_t)=\left.\left[`+base.objective.replace(/^\\min\s+J\s*=\s*/,'')+tex`\right]\right|_{x=x_t,\,\pi=\pi_t}`;
      else if (base && formula.id.startsWith('H-') && base.formulas.some(item=>item.id===formula.id.slice(2))) expression=tex`\left.\left[`+base.formulas.find(item=>item.id===formula.id.slice(2)).expression+tex`\right]\right|_{x=x_t,\,\pi=\pi_t}\quad(t\in\mathcal T)`;
      else expression=formulaExpression(formula);
      const name=String(formula.name||'约束方程').replace(/^\d+号机组/,'指定机组').replace(/^\d+号(?:线路|线)/,'指定线路').replace(/^B\d+/,'指定母线').replace(/^G\d+/,'指定机组');
      return {...copy(formula),name,expression,group:definitions.has(formula.id)||definitions.has(formula.id.replace(/^H-/,''))?'definition':'constraints'};
    });
    // Existing symbolic quantities get explanations alongside newly named data.
    if (formulas.some(item=>item.id.includes('LOSS-PROXY'))) {parameter('w_\\ell','支路网损系数','复合系数',null,'由电阻、变比及基点电压确定');parameter('c_\\ell','支路充电补偿量','p.u.',null,'沿用当前线性化模型的支路补偿参数');index('C','可主动开断线路集合',baseSpec.R?.switch_candidates || null);}
    const expressions=[objective,...formulas.map(item=>item.expression)].join('\n');
    for (const [symbol,name,unit] of [
      [tex`p_{D,i}`,'母线有功负荷','p.u.'],[tex`q_{D,i}`,'母线无功负荷','p.u.'],
      [tex`G_i^s`,'母线并联电导','p.u.'],[tex`B_i^s`,'母线并联电纳','p.u.'],
      [tex`V_i^0`,'线性化基点电压','p.u.'],[tex`f_\ell^0`,'线性化基点潮流','p.u.'],
      [tex`J_\ell^\theta`,'相角潮流灵敏度','p.u. / rad'],[tex`J_\ell^V`,'电压潮流灵敏度','p.u.'],
      [tex`M_\ell`,'支路潮流析取界','p.u.'],[tex`M_\ell^f`,'支路潮流幅值界','p.u.'],
      [tex`\overline{S}_\ell`,'支路热稳容量限值','p.u.'],[tex`V_i^{\min}`,'母线电压下限','p.u.'],[tex`V_i^{\max}`,'母线电压上限','p.u.'],
      [tex`p_g^{\min}`,'机组有功下限','p.u.'],[tex`p_g^{\max}`,'机组有功上限','p.u.'],
      [tex`q_g^{\min}`,'机组无功下限','p.u.'],[tex`q_g^{\max}`,'机组无功上限','p.u.'],
      [tex`\alpha`,'热稳外逼近方向角','rad']
    ]) if (expressions.includes(symbol)) parameter(symbol,name,unit,null,name+'，读取当前系统参数');
    for (const item of list(compiled.parameters)) if (item && (item.symbol || item.name)) parameter(item.symbol || item.name,item.name || '模型参数',item.unit || '—',item.value ?? null,item.description || item.name || '模型输入参数',item.kind || '参数');
    const variables=list(compiled.variables).map(variable=>({...copy(variable),kind:'决策变量',description:variableNotes[variable.name] || variable.name,domain:variable.domain || '连续'}));
    return {objective,formulas,variables,parameters:[...parameters.values()]};
  }
  P.dispatchSymbols=Object.freeze({project});
})(window.PA);
