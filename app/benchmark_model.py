"""File16 model catalogue, generated from the user's frozen reference evidence.

This module describes and validates the supplied MIQP formulation. It does not
run COPT and never treats the supplied answers as a new solver execution.
"""
from __future__ import annotations

import copy
import hashlib
import io
import json
import math
import re
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parent
CATALOG = ROOT / 'data/file16-benchmark.json'
EVIDENCE = ROOT / 'data/file16-evidence.json'
PARAMETER_RESULTS = ROOT / 'data/lbas-operating-results.json'
SCHEMA = 'file16-benchmark.1'


def canonical_prompt(text):
    # Whitespace and sentence-ending punctuation are editorial, numbers are not.
    return re.sub(r'[\s。；;]+', '', str(text)).strip()


def mathematical_hash(spec):
    value = {key: spec[key] for key in ('schema_version', 'case_id', 'data_sha256',
             'level', 'omega', 'delta_pi', 's', 'R', 'benchmark') if key in spec}
    # A patch's source text is provenance, not a coefficient.
    value = copy.deepcopy(value)
    for patch in value.get('delta_pi', []):
        patch.pop('source', None)
        patch.pop('requirement_id', None)
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True,
                                    separators=(',', ':'), allow_nan=False).encode()).hexdigest()


def load_catalog():
    return json.loads(CATALOG.read_text(encoding='utf-8')) if CATALOG.exists() else None


def find_case(prompt):
    catalog = load_catalog()
    if not catalog or not isinstance(prompt, str):
        return None
    key = canonical_prompt(prompt)
    for item in catalog['cases']:
        if key in {canonical_prompt(value) for value in [item['prompt'], item.get('original_prompt', ''), *item.get('aliases', [])] if value}:
            return item
    return None


def _case_by_id(case_id):
    catalog = load_catalog()
    return next((item for item in (catalog or {}).get('cases', []) if item['id'] == case_id), None)


def validate_spec(spec, case):
    if not isinstance(spec, dict) or not isinstance(spec.get('benchmark'), dict):
        raise ValueError('File16 模型缺少基准标识')
    marker = spec['benchmark']
    item = _case_by_id(marker.get('id'))
    if not item or marker.get('schema_version') != SCHEMA:
        raise ValueError('File16 基准任务不存在或版本不一致')
    expected = item['spec']
    if spec.get('data_sha256') != case['sha256'] or spec.get('case_id') != 'DALI905':
        raise ValueError('File16 数据版本不匹配')
    if mathematical_hash(spec) != mathematical_hash(expected):
        raise ValueError('当前规格已偏离 File16 标准题，不能继续绑定原题参考答案；请重新选择题目或按自定义模型重新建模。')
    if find_case(spec.get('prompt', '')) is None or find_case(spec.get('prompt', ''))['id'] != item['id']:
        raise ValueError('题面已变更，不能套用原题的模型和参考答案')
    actual_conditions = copy.deepcopy(spec.get('conditions', []))
    expected_conditions = copy.deepcopy(expected['conditions'])
    for entry in actual_conditions + expected_conditions:
        if not isinstance(entry, dict) or type(entry.get('confirmed', False)) is not bool:
            raise ValueError('需求确认状态无效')
        entry.pop('confirmed', None)
    if actual_conditions != expected_conditions or spec.get('missing_information') != []:
        raise ValueError('File16 题目与澄清条件发生变化，请重新建模')
    if spec.get('clarifications') != expected.get('clarifications') or spec.get('inference_chain') != expected.get('inference_chain'):
        raise ValueError('File16 澄清口径不一致')
    json.dumps(spec, allow_nan=False)
    return copy.deepcopy(spec)


def compile_spec(spec, case):
    x = validate_spec(spec, case)
    item = _case_by_id(x['benchmark']['id'])
    result = copy.deepcopy(item['compiled'])
    result['spec'] = x
    result['spec_hash'] = mathematical_hash(x)
    return result


def validation(spec, case):
    x = validate_spec(spec, case)
    result = copy.deepcopy(_case_by_id(x['benchmark']['id'])['validation_template'])
    result['spec_hash'] = mathematical_hash(x)
    return result


def _condition(text, index, objects=(), category='场景'):
    return {'id': 'C' + str(index), 'text': text, 'objects': list(objects),
            'category': category, 'confirmed': False}


def _patch(index, entity, field, before, after, unit, source, condition):
    return {'id': 'P' + str(index), 'entity_id': entity, 'field': field,
            'operation': 'set', 'value': after, 'direction': None, 'unit': unit,
            'time_from': 1, 'time_to': 1, 'source': source, 'requirement_id': condition,
            'baseline_value': before}


def _make_spec(item, evidence, case):
    qid = item['id']
    renewable = qid in ('Q1', 'Q3', 'Q4')
    result = item.get('reference_result') or evidence['baseline']['reference_result']
    conditions = [_condition(item['prompt'], 1, category='调度需求')]
    common = evidence['common']['clarifications']
    clarifications = dict(common)
    clarifications.update(item.get('clarifications', {}))
    for title, text in clarifications.items():
        conditions.append(_condition(title + '：' + text, len(conditions) + 1, category='已提供口径'))
    candidates = ['L' + str(i) for i in result['candidates']]
    objectives = [{'kind': 'loss_proxy', 'weight': 1},
                  {'kind': 'voltage_slack', 'weight': 100},
                  {'kind': 'switching', 'weight': 0.01}]
    constraints = [
        {'kind': 'max_open', 'value': 1, 'source': common['网络与开关']},
        {'kind': 'connected_network', 'value': 1, 'source': common['网络与开关']},
        {'kind': 'full_supply', 'value': 1, 'source': common['网络与开关']},
    ]
    x = {'schema_version': '2.0', 'case_id': 'DALI905', 'data_sha256': case['sha256'],
         'level': item['level'],
         'omega': {'base_model': 'AC-OPF', 'snapshot': case['snapshot_name'],
                   'formulation': 'linearized_ac_miqp', 'baseline': 'equivalent_v1'},
         'delta_pi': [],
         's': {'types': ['OPF', 'DISPATCH', 'OTS'], 'objectives': objectives,
               'constraints': constraints, 'security': 'N0', 'protected_branches': []},
         'R': {'solver': 'COPT', 'periods': 1, 'step_minutes': 15,
               'series_mode': 'single_snapshot', 'candidate_scope': 'file16',
               'candidate_ids': candidates, 'rate_zero_policy': 'unlimited',
               'b_convention': 'per_end', 'tolerance': 1e-6,
               'period_hours': 0.25, 'ac_validation': 'MATPOWER',
               'rating_input_unit': 'A', 'model_power_unit': 'p.u.',
               'base_mva': 100, 'voltage_bounds': 'soft', 'theta_trust_rad': 0.3,
               'voltage_trust_pu': 0.05},
         'conditions': conditions, 'missing_information': [], 'inference_chain': [],
         'prompt': item['prompt'],
         'clarifications': '\n'.join(key + '：' + value for key, value in clarifications.items()),
         'benchmark': {'id': qid, 'schema_version': SCHEMA, 'source_sha256': case['sha256'],
                       'kind': 'verified_task' if qid.startswith('Q') else 'parameter_example',
                       'frozen': True}}
    source = item['prompt']
    if qid in ('Q1', 'Q3', 'Q4'):
        objectives.append({'kind': 'renewable', 'weight': 10})
        x['R']['renewable_rows'] = ['G81', 'G82']
        x['R']['renewable_available_mw'] = [6, 6]
        x['R']['predispatch_mw'] = [6, 6]
        for gid in ('G81', 'G82'):
            for field, before, value in [('PMIN', 6, 0), ('PMAX', 6, 6)]:
                x['delta_pi'].append(_patch(len(x['delta_pi']) + 1, gid, field, before, value, 'MW', source, 'C1'))
        constraints.append({'kind': 'renewable_bounds', 'value': 6, 'entities': ['G81', 'G82'],
                            'lower_mw': 0, 'upper_mw': [6, 6], 'source': source})
    if qid == 'Q1':
        x['delta_pi'] = [p for p in x['delta_pi'] if p['entity_id'] != 'G81']
        for field in ('PMIN', 'PMAX'):
            x['delta_pi'].append(_patch(len(x['delta_pi']) + 1, 'G81', field, 6, 5, 'MW', source, 'C1'))
        constraints.extend([
            {'kind': 'generator_fixed', 'value': 5, 'entities': ['G81'], 'baseline_mw': 6, 'down_mw': 1, 'source': source},
            {'kind': 'line_active_limit', 'value': result['alarm_cap_mw'], 'entities': ['L235'],
             'rating_mw': result['alarm_rating_mw'], 'fraction': 0.8,
             'measurement': 'max(abs(PF),abs(PT))', 'source': source},
        ])
        x['s']['protected_branches'] = ['L235']
    elif qid == 'Q2':
        x['delta_pi'].append(_patch(1, 'L428', 'BR_STATUS', 1, 0, 'binary', source, 'C1'))
        constraints.append({'kind': 'maintenance', 'value': 0, 'entities': ['L428'],
                            'counts_as_optional_open': False, 'optional_open_cost': 0, 'source': source})
        x['R']['linearization'] = 'maintenance_topology_acopf_first'
    elif qid == 'Q3':
        constraints.append({'kind': 'group_cap', 'value': 11, 'entities': ['G81', 'G82'],
                            'installed_mw': [10, 10], 'fraction': 0.55, 'source': source})
    elif qid == 'Q4':
        constraints.append({'kind': 'section_cap', 'value': 14, 'entities': ['L190', 'L191'],
                            'weights': [1, 1], 'measurement': 'PF', 'direction_from_bus': 'B204',
                            'single_sided': True, 'source': source})
        x['s']['protected_branches'] = ['L190', 'L191']
    else:
        # L-Bas changes numerical parameters of the existing baseline; no new
        # variable, objective, or constraint family is introduced.
        parameter = item['parameter']
        x['delta_pi'].append(_patch(1, parameter['entity_id'], parameter['field'],
                            parameter['before'], parameter['after'], parameter['unit'], source, 'C1'))
    mappings = {
        'Q1': [
            ('精确调减1 MW', '以81号机组调令前实发6 MW为基点，执行后固定为5 MW。', 'P81 = 5 MW'),
            ('235号线80%警戒线', '两端有功绝对值的较大者除以18.186533540094988 MW额定有功；两端均为硬上限。', '|PF235|、|PT235| ≤ 14.549226832075991 MW'),
        ],
        'Q2': [
            ('428号线检修停运', '先对检修拓扑求固定拓扑交流解，再形成COPT线性化基点；检修不占主动开断名额。', 'z428 = 0，428 ∉ C'),
            ('重算全网运行方式', '保留27条允许候选，至多再主动开断1条；本题没有新能源覆盖或弃电项。', 'Σl∈C (1−zˡ) ≤ 1'),
        ],
        'Q3': [
            ('机组群按装机55%限发', '总装机为10+10=20 MW，55%对应合计11 MW硬上限。', 'P81 + P82 ≤ 11 MW'),
            ('组内出力可调', '每台可发6 MW，分别在0—6 MW内自由分配；5.5/5.5是参考解而非分机约束。', '0 ≤ P81,P82 ≤ 6 MW'),
        ],
        'Q4': [
            ('送出断面压到14 MW以内', '取190、191号线首端PF，按母线204向外为正，权重+1；使用单侧有向代数和。', 'PF190 + PF191 ≤ 14 MW'),
            ('保持断面线路投运', '两条断面线保持在线，原各线热稳限额继续生效；不叠加Q3机组群55%约束。', 'z190 = z191 = 1'),
        ],
    }
    for event, mechanism, parameter in mappings.get(qid, [('显式参数替换', '保留基准模型结构，仅更新题面指定的参数值。', item.get('parameter', {}).get('field', '参数'))]):
        x['inference_chain'].append({'event': event, 'mechanism': mechanism,
                                      'parameter': parameter, 'direction': 'explicit', 'source': source})
    if renewable:
        x['inference_chain'].append({'event': '尽量少弃电', 'mechanism': '以两台合计可发12 MW减实际出力，按0.25小时积分；每MWh权重10。',
                                      'parameter': '10 × 0.25 × [(6−P81)+(6−P82)]', 'direction': 'explicit', 'source': source})
    # Parameter identifiers stay unique after the Q1 fixed-output replacement.
    for index, patch in enumerate(x['delta_pi'], 1):
        patch['id'] = 'P' + str(index)
        patch['before_basis'] = '调令前有效机组权限' if patch['entity_id'] in ['G81', 'G82'] else '源表参数'
    return x


def _compile(spec, evidence, case, item):
    qid = item['id']; candidates = spec['R']['candidate_ids']; nc = len(candidates)
    renewable = qid in ('Q1', 'Q3', 'Q4'); ns = 905 - 3
    variables = [
        {'symbol': 'Δθᵢ', 'name': '基点相角增量', 'domain': '连续', 'size': 905, 'unit': 'rad'},
        {'symbol': 'ΔVᵢ', 'name': '基点电压幅值增量', 'domain': '连续', 'size': 905, 'unit': 'p.u.'},
        {'symbol': 'Pɢ', 'name': '机组有功出力', 'domain': '连续', 'size': 237, 'unit': 'p.u.'},
        {'symbol': 'Qɢ', 'name': '机组无功出力', 'domain': '连续', 'size': 237, 'unit': 'p.u.'},
        {'symbol': 'Pˢˡ', 'name': '支路首端有功', 'domain': '连续', 'size': 1000, 'unit': 'p.u.'},
        {'symbol': 'Qˢˡ', 'name': '支路首端无功', 'domain': '连续', 'size': 1000, 'unit': 'p.u.'},
        {'symbol': 'Pʳˡ', 'name': '候选支路末端有功', 'domain': '连续', 'size': nc, 'unit': 'p.u.'},
        {'symbol': 'Qʳˡ', 'name': '候选支路末端无功', 'domain': '连续', 'size': nc, 'unit': 'p.u.'},
        {'symbol': 'zˡ', 'name': '主动开断候选状态', 'domain': '二进制', 'size': nc, 'unit': '0/1'},
        {'symbol': 's⁺ᵢ', 'name': '电压上越限松弛', 'domain': '连续', 'size': ns, 'unit': 'p.u.'},
        {'symbol': 's⁻ᵢ', 'name': '电压下越限松弛', 'domain': '连续', 'size': ns, 'unit': 'p.u.'},
    ]
    objective = r'\min J = \widehat{P}_{\mathrm{loss}} + 100\sum_i(s_i^+ + s_i^-) + 0.01\sum_{\ell\in C}(1-z_\ell)'
    if renewable:
        objective += r' + 10\times0.25\left[(6-P_{81})+(6-P_{82})\right]'
    formulas = [
        {'id': 'LOSS-PROXY', 'name': '二次网损代理（标幺潮流）', 'expression': 'P̂loss = 100 · Σl∉C wˡ [(pˢˡ)² + (qˢˡ + cˡ)²] + 100 · Σl∈C wˡ [(pˢˡ)² + (qˢˡ)² + 2cˡqˢˡ + (cˡ)²zˡ]', 'instances': 1,
         'detail': 'w=max(r,0)|τ|²/Vf0²，c=bVf0²/(2|τ|²)；求和仅含基点投运支路。p、q为p.u.，P̂loss为MW。候选线路补偿常数以z线性进入，避免把开关乘入二次项。'},
        {'id': 'BAL-P', 'name': '线性化节点有功平衡', 'expression': 'Σg∈Gᵢ pɢ − pᴅ,ᵢ = Σl∈δ⁺(i) pˢˡ + Σl∈δ⁻(i) pʳˡ + Gˢᵢ[(V⁰ᵢ)² + 2V⁰ᵢΔVᵢ]', 'instances': 905},
        {'id': 'BAL-Q', 'name': '线性化节点无功平衡', 'expression': 'Σg∈Gᵢ qɢ − qᴅ,ᵢ = Σl∈δ⁺(i) qˢˡ + Σl∈δ⁻(i) qʳˡ − Bˢᵢ[(V⁰ᵢ)² + 2V⁰ᵢΔVᵢ]', 'instances': 905},
        {'id': 'AC-LINEAR', 'name': '交流潮流一阶展开', 'expression': 'fˡ = f⁰ˡ + Jθˡ Δθ + JVˡ ΔV', 'instances': 2 * (1000 - nc),
         'detail': '固定拓扑AC-OPF解提供线性化点；非候选末端潮流通过同一雅可比表达式代入平衡。'},
        {'id': 'SW-DISJUNCTION', 'name': '候选支路 Big-M 析取', 'expression': '−Mˡ(1−zˡ) ≤ fˡ−f̂ˡ ≤ Mˡ(1−zˡ)；−Mᶠˡzˡ ≤ fˡ ≤ Mᶠˡzˡ', 'instances': 16 * nc,
         'detail': '首末端P/Q均执行；z=1使用线性化潮流，z=0潮流归零。'},
        {'id': 'THERMAL', 'name': '额定电流热稳八边形外逼近', 'expression': '−S̄ˡV⁰ᵢ ≤ cos(α)pˡ + sin(α)qˡ ≤ S̄ˡV⁰ᵢ', 'instances': None,
         'detail': 'α∈{0,π/4,π/2,3π/4}。源额定电流A按√3×首端kV×I/1000折算，保留P0有效热稳限额；代理外逼近后仍须交流复核。'},
        {'id': 'V-SOFT', 'name': '电压软边界', 'expression': 'Vminᵢ − s⁻ᵢ ≤ V⁰ᵢ + ΔVᵢ ≤ Vmaxᵢ + s⁺ᵢ；s⁺ᵢ,s⁻ᵢ ≥ 0', 'instances': 2 * ns,
         'detail': '175、176、314边界母线电压固定；其他母线允许有惩罚的越限，不能将求解成功等同于电压全部达标。'},
        {'id': 'GEN-PERMISSION', 'name': '基准机组有功与无功权限', 'expression': 'Pminɢ ≤ Pɢ ≤ Pmaxɢ；Qminɢ ≤ Qɢ ≤ Qmaxɢ', 'instances': 4 * 237,
         'detail': '沿用equivalent_v1与P0试验权限。普通机组有功按断面固定，外网平衡机可调；新能源题仅额外开放81、82号机组。'},
        {'id': 'TRUST', 'name': '线性化信赖域', 'expression': '|Δθᵢ| ≤ 0.3 rad；|ΔVᵢ| ≤ 0.05 p.u.', 'instances': 2 * 905},
        {'id': 'CANDIDATE-ANGLE', 'name': '候选支路两端角差边界', 'expression': '|Δθf − Δθt + (θ⁰f − θ⁰t)| ≤ δˡ；δˡ = max(0.35, 2|θ⁰f − θ⁰t| + 0.05)', 'instances': nc,
         'detail': '单位rad。这是候选支路的双边角差行，与每个母线的0.3rad相角增量信赖域分别生效。'},
        {'id': 'MAX-OPEN', 'name': '主动开断数量与连通性', 'expression': 'Σl∈C (1 − zˡ) ≤ 1；网络连通，负荷全量供给', 'instances': 1,
         'detail': '最多主动开断一条，也可以不开。检修停运不属于主动开断候选且不计费。'},
    ]
    if renewable:
        formulas.extend([
            {'id': 'RENEWABLE', 'name': '新能源可发边界', 'expression': '0 ≤ P81 ≤ 6 MW；0 ≤ P82 ≤ 6 MW', 'instances': 4},
            {'id': 'CURTAILMENT', 'name': '单断面弃电量', 'expression': 'Ecurt = 0.25 · [(6 − P81) + (6 − P82)] MWh', 'instances': 1,
             'detail': '此处P81、P82按MW表达；COPT内部机组功率为p.u.，乘100转换。15分钟仅用于弃电积分，不把整个目标再乘0.25。'},
        ])
    if qid == 'Q1':
        formulas.extend([
            {'id': 'Q1-DISPATCH', 'name': '81号机组精确调减', 'expression': 'P81 = 6 − 1 = 5 MW', 'instances': 1},
            {'id': 'Q1-ALARM', 'name': '235号线两端有功硬上限', 'expression': 'max(|PF235|, |PT235|) ≤ 0.8 × 18.186533540094988 = 14.549226832075991 MW', 'instances': 4},
            {'id': 'Q1-ONLINE', 'name': '监控线路保持投运', 'expression': 'BR_STATUS235 = 1', 'instances': 1,
             'detail': '固定设备状态参数；235不属于候选集，不新增二进制决策变量。'},
        ])
    elif qid == 'Q2':
        formulas.append({'id': 'Q2-MAINTENANCE', 'name': '428号线检修拓扑', 'expression': 'BR_STATUS428 = 0；428 ∉ C', 'instances': 1,
                         'detail': '固定设备状态参数，不新增二进制变量。先按检修拓扑求固定拓扑AC-OPF，再以所得交流解构建COPT代理。候选从28条变为27条；无新能源覆盖和弃电项。'})
    elif qid == 'Q3':
        formulas.append({'id': 'Q3-GROUP', 'name': '机组群按装机比例限发', 'expression': 'P81 + P82 ≤ 0.55 × (10 + 10) = 11 MW', 'instances': 1,
                         'detail': '55%作用于两台总装机20MW，不是12MW可发功率；各台在0—6MW范围内自由分配，不强制各5.5MW。'})
    elif qid == 'Q4':
        formulas.extend([
            {'id': 'Q4-SECTION', 'name': '送出断面有向合计限额', 'expression': 'PF190 + PF191 ≤ 14 MW', 'instances': 1,
             'detail': '取两线首端PF，从母线204向外为正，权重均+1；单侧有向代数和，不是绝对值之和或逐线14MW。'},
            {'id': 'Q4-ONLINE', 'name': '断面线路保持投运', 'expression': 'BR_STATUS190 = 1；BR_STATUS191 = 1', 'instances': 2,
             'detail': '固定设备状态参数，不新增二进制变量。仍保留各线有效热稳约束；本题没有Q3的机组群55%约束。'},
        ])
    else:
        p = item['parameter']
        formulas.append({'id': 'BAS-PARAMETER', 'name': '显式参数替换',
                         'expression': p['entity_id'] + '.' + p['field'] + ' = ' + format(p['after'], '.12g') + ' ' + p['unit'],
                         'instances': 1, 'detail': '保留基准变量、目标与约束类型；按当前参数复核交流运行状态。'})
    source = "from pathlib import Path\nimport json\nfrom benchmark_model import validate_spec, prepare_reference_entry\n\nroot = Path(__file__).resolve().parent\ncase = json.loads((root / 'data/case905.json').read_text(encoding='utf-8'))\nspec = json.loads((root / 'model-spec.json').read_text(encoding='utf-8'))\nvalidate_spec(spec, case)\ninfo = prepare_reference_entry(spec, root)\nprint(json.dumps(info, ensure_ascii=False, indent=2))\n"
    # Store standard TeX as renderer input. The browser presents MathML, never
    # raw TeX by default; narrative source/clarification text stays plain prose.
    symbols = [r'\Delta\theta_i', r'\Delta V_i', r'p_g', r'q_g', r'p_\ell^s', r'q_\ell^s',
               r'p_\ell^r', r'q_\ell^r', r'z_\ell', r's_i^+', r's_i^-']
    for variable, symbol in zip(variables, symbols):
        variable['symbol'] = symbol
    expressions = {
        'LOSS-PROXY': r'\widehat{P}_{\mathrm{loss}}=100\sum_{\ell\notin C}w_\ell\left[(p_\ell^s)^2+(q_\ell^s+c_\ell)^2\right]+100\sum_{\ell\in C}w_\ell\left[(p_\ell^s)^2+(q_\ell^s)^2+2c_\ell q_\ell^s+c_\ell^2z_\ell\right]',
        'BAL-P': r'\sum_{g\in G_i}p_g-p_{D,i}=\sum_{\ell\in\delta^+(i)}p_\ell^s+\sum_{\ell\in\delta^-(i)}p_\ell^r+G_i^s\left[(V_i^0)^2+2V_i^0\Delta V_i\right]',
        'BAL-Q': r'\sum_{g\in G_i}q_g-q_{D,i}=\sum_{\ell\in\delta^+(i)}q_\ell^s+\sum_{\ell\in\delta^-(i)}q_\ell^r-B_i^s\left[(V_i^0)^2+2V_i^0\Delta V_i\right]',
        'AC-LINEAR': r'f_\ell=f_\ell^0+J_\ell^\theta\Delta\theta+J_\ell^V\Delta V',
        'SW-DISJUNCTION': r'-M_\ell(1-z_\ell)\le f_\ell-\widehat{f}_\ell\le M_\ell(1-z_\ell);\quad -M_\ell^fz_\ell\le f_\ell\le M_\ell^fz_\ell',
        'THERMAL': r'-\overline{S}_\ell V_i^0\le\cos(\alpha)p_\ell+\sin(\alpha)q_\ell\le\overline{S}_\ell V_i^0',
        'V-SOFT': r'V_i^{\min}-s_i^-\le V_i^0+\Delta V_i\le V_i^{\max}+s_i^+;\quad s_i^+,s_i^-\ge0',
        'GEN-PERMISSION': r'p_g^{\min}\le p_g\le p_g^{\max};\quad q_g^{\min}\le q_g\le q_g^{\max}',
        'TRUST': r'|\Delta\theta_i|\le0.3\ \mathrm{rad};\quad |\Delta V_i|\le0.05\ \mathrm{p.u.}',
        'CANDIDATE-ANGLE': r'|\Delta\theta_f-\Delta\theta_t+(\theta_f^0-\theta_t^0)|\le\delta_\ell;\quad\delta_\ell=\max(0.35,2|\theta_f^0-\theta_t^0|+0.05)',
        'MAX-OPEN': r'\sum_{\ell\in C}(1-z_\ell)\le1',
        'RENEWABLE': r'0\le P_{81}\le6\ \mathrm{MW};\quad0\le P_{82}\le6\ \mathrm{MW}',
        'CURTAILMENT': r'E_{\mathrm{curt}}=0.25\left[(6-P_{81})+(6-P_{82})\right]\ \mathrm{MWh}',
        'Q1-DISPATCH': r'P_{81}=6-1=5\ \mathrm{MW}',
        'Q1-ALARM': r'\max(|PF_{235}|,|PT_{235}|)\le0.8\times18.186533540094988=14.549226832075991\ \mathrm{MW}',
        'Q1-ONLINE': r'\mathrm{BR\_STATUS}_{235}=1',
        'Q2-MAINTENANCE': r'\mathrm{BR\_STATUS}_{428}=0;\quad428\notin C',
        'Q3-GROUP': r'P_{81}+P_{82}\le0.55\times(10+10)=11\ \mathrm{MW}',
        'Q4-SECTION': r'PF_{190}+PF_{191}\le14\ \mathrm{MW}',
        'Q4-ONLINE': r'\mathrm{BR\_STATUS}_{190}=1;\quad\mathrm{BR\_STATUS}_{191}=1',
    }
    for formula in formulas:
        if formula['id'] in expressions:
            formula['expression'] = expressions[formula['id']]
        elif formula['id'] == 'BAS-PARAMETER':
            parameter = item['parameter']
            row = parameter['entity_id'][1:]
            name = {'PD': 'P_{D,' + row + '}', 'VMAX': r'V_{' + row + r'}^{\max}',
                    'RATE_A': r'I_{' + row + r'}^{\mathrm{rated}}'}[parameter['field']]
            formula['expression'] = name + '=' + format(parameter['after'], '.12g') + r'\ \mathrm{' + parameter['unit'] + '}'
    ref = item.get('reference_result')
    return {'spec': copy.deepcopy(spec), 'spec_hash': mathematical_hash(spec),
            'changes': _changes(spec),
            'variables': variables, 'objective': objective, 'formulas': formulas,
            'scale': {'integer': nc, 'integer_breakdown': {'线路状态 z': nc},
                      'continuous': sum(v['size'] for v in variables if v['domain'] == '连续'),
                      'base_constraint_instances': ref.get('row_count') if ref else None,
                      'security_expanded': False, 'switch_candidates': nc,
                      'scale_source': '基准变量布局' if item['level'] == 'L-Bas' else '附件COPT MPS与日志' if ref else '基准变量布局；约束矩阵待重新构建'},
            'code': source, 'code_language': 'Python / MATLAB + COPT', 'status': 'draft',
            'formulation': 'COPT MIQP：线性化交流潮流＋二次网损代理',
            'solver_pipeline': ['固定拓扑交流基点', 'COPT MIQP拓扑优化', '选定拓扑交流再调度与校核'],
            'reference_provenance': {'case_id': qid, 'source_sha256': case['sha256'],
                                     'answer_available': bool(ref), 'solver_called': False,
                                     'result_kind': ref.get('result_kind') if ref else None,
                                     'label': '参数调整方案' if ref and item['level'] == 'L-Bas' else '附件参考结果' if ref else '尚无求解结果'},
            'objective_notes': ['全部权重为基准试验评分系数，不是真实电价。',
                                '代理目标与交流复核总评分分别展示。',
                                '电压采用软边界；参考解仍有非零电压越限。']}


def _validation_template(spec, item):
    rows = [
        {'id': 'F1', 'layer': '规格合法', 'status': 'pass', 'title': 'File16源数据与题目匹配', 'detail': '设备按源Gen/Branch行号，使用同一SHA256断面。', 'objects': []},
        {'id': 'F2', 'layer': '规格合法', 'status': 'pass', 'title': '单断面与15分钟积分', 'detail': '一个业务时刻；弃电量按0.25小时计算。', 'objects': []},
        {'id': 'F3', 'layer': '结构一致', 'status': 'pass', 'title': '目标与硬边界已按提供口径构建', 'detail': '网损代理、电压松弛、主动开断费用；新能源题另加弃电项。', 'objects': []},
        {'id': 'F4', 'layer': '语义回译', 'status': 'pass', 'title': '题面与澄清条件逐项保留', 'detail': '确认动作不改变数学规格；修改题面或系数将取消基准绑定。', 'objects': []},
        {'id': 'F5', 'layer': '数据检查', 'status': 'warn', 'title': '基准试验权限与软电压边界', 'detail': '采用附件equivalent_v1与P0试验设置；软电压越限允许存在并计入目标。', 'objects': []},
        {'id': 'F6', 'layer': '可执行', 'status': 'not_run', 'title': '本次尚未调用COPT或交流求解', 'detail': '参考答案来自用户附件；新的实时求解须运行随包MATLAB/COPT入口或提交外部求解服务。', 'objects': []},
    ]
    if item.get('reference_result', {}).get('result_kind') == 'parameter_recalculation':
        rows[-1] = {'id': 'F6', 'layer': '可执行', 'status': 'pass', 'title': '参数调整运行方案已关联',
                    'detail': '已保存对应参数的交流状态；运行时核对当前模型、设备限额与功率平衡。', 'objects': []}
    counts = {key: sum(row['status'] == key for row in rows) for key in ['pass', 'warn', 'block', 'info', 'not_run']}
    return {'spec_hash': mathematical_hash(spec), 'rows': rows, 'counts': counts, 'status': 'review',
            'solver_called': False, 'reference_answer_available': bool(item.get('reference_result'))}


def _combination(task, originals):
    sources = [originals[source_id] for source_id in task['sourceIds']]
    business = [source for source in sources if source['level'] == 'L-Pro']
    parameters = [source for source in sources if source['level'] == 'L-Bas']
    if len(business) > 1 or not parameters or len(sources) < 2 or len(set(task['sourceIds'])) != len(sources):
        raise ValueError('组合题要求不同的参数条件，并且最多包含一道业务题：' + task['id'])
    base = (business or parameters)[0]
    spec = copy.deepcopy(base['spec'])
    spec['prompt'] = task['prompt']
    spec['benchmark'].update(id=task['id'], kind='combination', source_ids=task['sourceIds'])
    spec['conditions'] = [_condition(task['prompt'], 1, category='调度需求')]
    spec['delta_pi'] = spec['delta_pi'] if business else []
    spec['inference_chain'] = []
    for patch in spec['delta_pi']:
        patch['source'] = task['prompt']
    for constraint in spec['s']['constraints']:
        if 'entities' in constraint:
            constraint['source'] = task['prompt']
    compiled = copy.deepcopy(base['compiled'])
    compiled['formulas'] = [row for row in compiled['formulas'] if row['id'] != 'BAS-PARAMETER']
    # Derive the explanations from the active equations. A parent study's
    # historical dispatch, flows and solved matrix are not combination inputs.
    for formula in compiled['formulas']:
        if formula['id'].startswith(base['id'] + '-'):
            spec['inference_chain'].append({'event': formula['name'], 'mechanism': formula['name'],
                                            'parameter': formula['expression'], 'direction': 'explicit',
                                            'source': task['prompt']})
    for parameter in parameters:
        patch = copy.deepcopy(parameter['spec']['delta_pi'][0])
        index = len(spec['conditions']) + 1
        condition = _condition(parameter['prompt'].split('，')[0] + '。', index, [patch['entity_id']], '参数调整')
        spec['conditions'].append(condition)
        patch.update(id='P' + str(len(spec['delta_pi']) + 1), requirement_id=condition['id'], source=condition['text'])
        spec['delta_pi'].append(patch)
        formula = copy.deepcopy(next(f for f in parameter['compiled']['formulas'] if f['id'] == 'BAS-PARAMETER'))
        formula.update(id='BAS-PARAMETER-' + patch['field'], name=parameter['title'])
        compiled['formulas'].append(formula)
        spec['inference_chain'].append({'event': condition['text'], 'mechanism': '在同一断面更新参数',
                                        'parameter': formula['expression'], 'direction': 'explicit', 'source': condition['text']})
    spec['clarifications'] = '所有条件作用于同一断面；按更新后的参数计算基点、运行状态与约束。'
    compiled['spec'] = spec
    compiled['spec_hash'] = mathematical_hash(spec)
    compiled['changes'] = _changes(spec)
    compiled['scale'].update(base_constraint_instances=None, scale_source='基准变量布局；约束矩阵待重新构建')
    compiled['reference_provenance'] = {'case_id': task['id'], 'source_sha256': spec['data_sha256'],
                                        'answer_available': False, 'solver_called': False,
                                        'result_kind': None, 'label': '待本题独立求解'}
    compiled['objective_notes'] = ['电压软越限计入目标。', '代理目标与交流复核总评分分别计算。']
    compiled['code'] = ("from pathlib import Path\nimport json\n\n"
                        "root = Path(__file__).resolve().parent\n"
                        "spec = json.loads((root / 'model-spec.json').read_text(encoding='utf-8'))\n"
                        "compiled = json.loads((root / 'compiled-model.json').read_text(encoding='utf-8'))\n"
                        "request = {'solver': 'COPT', 'case_id': spec['case_id'], 'data_sha256': spec['data_sha256'],\n"
                        "           'spec': spec, 'spec_hash': compiled['spec_hash']}\n"
                        "(root / 'solver-request.json').write_text(json.dumps(request, ensure_ascii=False, indent=2), encoding='utf-8')\n")
    compiled['code_language'] = 'Python / MATLAB + COPT 请求'
    item = {key: task[key] for key in ('id', 'title', 'prompt')}
    item.update(level=spec['level'], business_type='组合测评', spec=spec, compiled=compiled)
    validation = _validation_template(spec, item)
    validation['rows'][-1]['detail'] = '组合规格已生成；需提交本题求解请求并完成交流校核。'
    item['validation_template'] = validation
    return item


def _changes(spec):
    return [{'id': p['id'], 'object': p['entity_id'], 'field': p['field'],
             'before': p['baseline_value'], 'after': p['value'], 'unit': p['unit'],
             'before_basis': p['before_basis'], 'periods': [1, 1], 'source': p['source']}
            for p in spec['delta_pi']]


def build_catalog(evidence, case):
    if evidence['source_sha256'] != case['sha256']:
        raise ValueError('File16证据与当前断面不一致')
    catalog = {key: copy.deepcopy(evidence[key]) for key in
               ['source_sha256', 'definitions', 'common', 'baseline', 'source_notes']}
    catalog['schema_version'] = SCHEMA
    catalog['cases'] = []
    parameter_data = json.loads(PARAMETER_RESULTS.read_text(encoding='utf-8')) if PARAMETER_RESULTS.is_file() else None
    if parameter_data and (parameter_data.get('schema_version') != 'lbas-operating.1' or parameter_data.get('source_sha256') != case['sha256']):
        raise ValueError('参数调整结果与当前断面不一致')
    parameter_records = {record['id']: record for record in (parameter_data or {}).get('cases', [])}
    baseline_examples = [
        {'id': 'BAS-LOAD', 'level': 'L-Bas', 'title': '有功负荷上调', 'business_type': '显式参数修改',
         'prompt': '将母线B3的有功负荷上调10%，保持现有模型结构不变。',
         'parameter': {'entity_id': 'B3', 'field': 'PD', 'unit': 'MW'}},
        {'id': 'BAS-VOLTAGE', 'level': 'L-Bas', 'title': '电压上限设置', 'business_type': '显式参数修改',
         'prompt': '将母线B3的电压上限设置为1.04，保持现有模型结构不变。',
         'parameter': {'entity_id': 'B3', 'field': 'VMAX', 'unit': 'p.u.', 'after': 1.04}},
        {'id': 'BAS-RATING', 'level': 'L-Bas', 'title': '热稳额定电流调整', 'business_type': '显式参数修改',
         'prompt': '将235号线路额定电流调整为原值的80%，保持现有模型结构不变。',
         'parameter': {'entity_id': 'L235', 'field': 'RATE_A', 'unit': 'A'}},
    ]
    entities = {row['id']: row for key in ['buses', 'generators', 'branches'] for row in case[key]}
    for example in baseline_examples:
        p = example['parameter']; p['before'] = entities[p['entity_id']]['raw'][p['field']]
        if 'after' not in p:
            p['after'] = p['before'] * (1.1 if p['field'] == 'PD' else 0.8)
        example['original_prompt'] = example['prompt']; example['aliases'] = []
        example['clarifications'] = {'参数口径': '显式修改对应参数，保留基准模型结构。额定电流按A计量，交流状态使用当前参数校核。'}
        record = parameter_records.get(example['id'])
        if record:
            if record.get('parameter') != p or record.get('calculation', {}).get('status') != 'feasible':
                raise ValueError('参数调整结果与题目参数不一致：' + example['id'])
            example['reference_result'] = copy.deepcopy(record['reference_result'])
            example['calculation'] = copy.deepcopy(record['calculation'])
            example['source_paths'] = [record['source_path'], 'data/lbas-operating-results.json']
    for item in [*evidence['cases'], *baseline_examples]:
        entry = copy.deepcopy(item)
        if entry['id'] == 'Q2':
            entry['aliases'].append('下午2点，428号线路检修停运，请按检修后的接线重算潮流并调整全网运行方式。')
        spec = _make_spec(entry, evidence, case)
        entry['spec'] = spec
        entry['compiled'] = _compile(spec, evidence, case, entry)
        entry['validation_template'] = _validation_template(spec, entry)
        catalog['cases'].append(entry)
    # The browser question bank is a JSON array assigned to one global.
    # Parse the literal as data without executing application JavaScript.
    source = (ROOT / 'data/file16-agent-tasks.js').read_text(encoding='utf-8')
    task_list = json.loads(source.split('window.FILE16_AGENT_TASKS = ', 1)[1].strip().removesuffix(';'))
    originals = {entry['id']: entry for entry in catalog['cases']}
    catalog['cases'].extend(_combination(task, originals) for task in task_list if 'sourceIds' in task)
    return catalog


def prepare_reference_entry(spec, destination):
    """Prepare an explicit runner; neither this function nor compilation solves."""
    destination = Path(destination)
    qid = spec.get('benchmark', {}).get('id')
    if qid in ['BAS-LOAD', 'BAS-VOLTAGE', 'BAS-RATING']:
        result_path = destination / 'operating-result.json'
        if not result_path.is_file():
            raise ValueError('参数调整运行方案文件缺失')
        record = json.loads(result_path.read_text(encoding='utf-8'))
        parameter = _case_by_id(qid)['parameter']
        if record.get('id') != qid or record.get('parameter') != parameter:
            raise ValueError('参数调整运行方案与当前模型不一致')
        return {'status': 'ready', 'solver_called': False, 'result': str(result_path),
                'parameter': parameter, 'objective': record['reference_result']['ac_total_score'],
                'calculation': record['calculation'], 'result_kind': 'parameter_recalculation'}
    if qid not in ['Q1', 'Q2', 'Q3', 'Q4']:
        raise ValueError('未知业务题目')
    entry = destination / 'run_file16.m'
    # qid is selected only from the fixed allow-list above, not interpolated input.
    entry.write_text("% Explicit COPT + MATPOWER reference run.\n"
                     "here = fileparts(mfilename('fullpath'));\n"
                     "addpath(fullfile(here, 'reference', 'file16'));\n"
                     "run_study('" + qid + "', fullfile(here, 'output', '" + qid + "'));\n", encoding='utf-8')
    return {'status': 'prepared', 'solver_called': False, 'entry': str(entry),
            'requires': ['MATLAB', 'MATPOWER 8.0', 'COPT MATLAB interface and license'],
            'next_step': '确认运行环境后，在MATLAB中显式运行run_file16；新结果写入output。'}


def create_package(spec, case=None):
    """Return a self-contained ZIP as bytes; packaging never executes a solver."""
    case = case or json.loads((ROOT / 'data/case905.json').read_text(encoding='utf-8'))
    compiled = compile_spec(spec, case)
    marker = compiled['spec']['benchmark']; qid = marker['id']
    if marker.get('kind') == 'combination':
        buffer = io.BytesIO()
        with ZipFile(buffer, 'w', ZIP_DEFLATED) as archive:
            for name, value in [('model-spec.json', spec), ('compiled-model.json', compiled),
                                ('solver-request.json', {'case_id': spec['case_id'], 'data_sha256': spec['data_sha256'],
                                                         'solver': spec['R']['solver'], 'spec_hash': compiled['spec_hash'], 'spec': spec})]:
                archive.writestr(name, json.dumps(value, ensure_ascii=False, indent=2))
            archive.writestr('build.py', compiled['code'])
        return buffer.getvalue()
    reference = ROOT / 'reference/file16'
    if not reference.is_dir():
        raise ValueError('缺少File16可复现参考实现，不能导出空模型包')
    buffer = io.BytesIO()
    with ZipFile(buffer, 'w', ZIP_DEFLATED) as archive:
        archive.writestr('model-spec.json', json.dumps(compiled['spec'], ensure_ascii=False, indent=2))
        archive.writestr('compiled-model.json', json.dumps(compiled, ensure_ascii=False, indent=2))
        archive.writestr('build.py', compiled['code'])
        archive.writestr('requirements.txt', '# Python build.py uses the standard library only.\n')
        archive.writestr('README.md', '# 运行方式模型与结果\n\n运行 python build.py 验证当前规格并读取对应记录。L-Bas 的 operating-result.json 包含当前参数、调整前后完整交流状态及计算记录；保存的方案在既定拓扑上调整控制量，未重新搜索线路开断组合，也不宣称混合整数全局最优。Q1—Q4 在 MATLAB 中运行 run_file16 可重新计算，需要 MATPOWER 与 COPT MATLAB 接口及许可证。\n')
        for name in ['engine.py', 'model_backend.py', 'benchmark_model.py', 'data/case905.json',
                     'data/scenarios.json', 'data/file16-benchmark.json', 'data/file16-evidence.json']:
            archive.write(ROOT / name, name)
        for file in sorted(reference.rglob('*')):
            rel = file.relative_to(reference)
            if not file.is_file() or file.is_symlink() or any(part.startswith('.') for part in rel.parts):
                continue
            if file.suffix.lower() not in ['.m', '.txt', '.json', '.mps', '.csv', '.log', '.md']:
                continue
            # A parameter example has no corresponding solved matrix or answer.
            if rel.parts[:2] == ('benchmark', 'verified'):
                if marker['kind'] != 'verified_task' or len(rel.parts) <= 2 or rel.parts[2] not in ['BASE', qid]:
                    continue
            archive.write(file, 'reference/file16/' + rel.as_posix())
        if qid in ['Q1', 'Q2', 'Q3', 'Q4']:
            archive.writestr('run_file16.m', "here=fileparts(mfilename('fullpath'));\naddpath(fullfile(here,'reference','file16'));\nrun_study('" + qid + "',fullfile(here,'output','" + qid + "'));\n")
        else:
            record = next((item for item in json.loads(PARAMETER_RESULTS.read_text(encoding='utf-8'))['cases'] if item['id'] == qid), None)
            if not record:
                raise ValueError('缺少当前参数调整结果：' + qid)
            archive.writestr('operating-result.json', json.dumps(record, ensure_ascii=False, separators=(',', ':'), allow_nan=False))
    return buffer.getvalue()
