/* Verify the supplied COPT / MATPOWER operating solution against the active model. */
(function (P) {
  'use strict';
  const DATA_SHA256 = '4d6f86d8da67897cba2a8a74a4ccf3f417332682a0bc22ac241eacb4e8f8d6c2';
  const DATA_URL = 'data/file16-operating-results.json';
  const LBAS_DATA_SHA256 = '2f110718d2270ec631696f9c81bca25ba502a9cace3cdd638592cc93e16fc441';
  const LBAS_DATA_URL = 'data/lbas-operating-results.json';
  const COMBINATION_DATA_SHA256 = '08cfa8b04d273016b101f5e5cb828e14b9ad711b518169e3093fe6e797a80ae0';
  const COMBINATION_DATA_URL = 'data/file16-combination-results.json';
  const copy = value => JSON.parse(JSON.stringify(value));
  const sum = values => values.reduce((total, value) => total + value, 0);
  const ids = value => Array.isArray(value) ? value : Number.isFinite(value) ? [value] : [];
  const stable = value => value === null || typeof value !== 'object' ? JSON.stringify(value)
    : Array.isArray(value) ? '[' + value.map(stable).join(',') + ']'
    : '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stable(value[key])).join(',') + '}';
  const datasets = {
    original: {url: DATA_URL, hash: DATA_SHA256, schema: 'file16-operating.1', count: 4},
    parameter: {url: LBAS_DATA_URL, hash: LBAS_DATA_SHA256, schema: 'lbas-operating.1', count: 3},
    combination: {url: COMBINATION_DATA_URL, hash: COMBINATION_DATA_SHA256, schema: 'file16-combination-operating.1', count: 13},
  };
  function datasetFor(task) {
    if (task?.spec?.benchmark?.kind === 'combination' && P.file16AssessmentParts(task.id)) return datasets.combination;
    if (!task?.reference_result) return null;
    return task.reference_result.result_kind === 'parameter_recalculation' ? datasets.parameter : datasets.original;
  }

  function canRun() {
    const state = P.state, compiled = state.compiled;
    const task = P.benchmark.forSpec(state.draft);
    const fail = (code, reason, nextPage, action = '') => ({ok: false, reason, taskId: task?.id || null, code, nextPage, action});
    if (!state.draft) return fail('model_required', '请先生成调度模型', 'model', 'dm-open');
    if (!task) return fail('unsupported_model', '当前模型没有对应的已验证方案', 'model', 'dm-open');
    if (!datasetFor(task)) return fail('computation_required', '当前模型没有对应的已验证方案', 'solve');
    if (!compiled || compiled.spec_hash !== task.compiled.spec_hash || P.benchmark.forSpec(compiled.spec)?.id !== task.id) return fail('compile_required', '请先生成当前模型', 'model', 'dm-open');
    if (compiled.objective !== task.compiled.objective || stable(compiled.formulas) !== stable(task.compiled.formulas)) return fail('model_changed', '模型方程已改变，请重新建模', 'model', 'dm-open');
    if (!state.active || !Array.isArray(state.versions) || !state.versions.some(version => version.id === state.active && version.hash === compiled.spec_hash)) return fail('version_required', '请先保存当前模型版本', 'model', 'dm-open');
    if (!state.draft.conditions.every(item => item.confirmed === true) || !compiled.spec.conditions.every(item => item.confirmed === true)) return fail('conditions_required', '请先确认调度需求', 'request');
    if (!state.confirmed || compiled.formulas.some(formula => state.reviews?.[formula.id] !== 'accept')) return fail('review_required', '请先确认数学模型', 'math', 'confirm-and-validate');
    if (!state.report || state.report.spec_hash !== compiled.spec_hash || !Array.isArray(state.report.rows)) return fail('validation_required', '请先校验当前模型', 'check', 'validate');
    if (state.report.counts?.block !== 0 || state.report.rows.some(row => row.status === 'block')) return fail('validation_blocked', '请先处理模型校验中的阻断项', 'check', 'validate');
    return {ok: true, reason: '', taskId: task.id, code: 'ready', nextPage: 'solve', action: 'run-verified'};
  }

  function assertActive(snapshot, signal) {
    if (signal?.aborted) throw new DOMException('已停止方案复核', 'AbortError');
    const state = P.state, gate = canRun();
    if (!gate.ok || gate.taskId !== snapshot.taskId || state.revision !== snapshot.revision || state.active !== snapshot.version || state.compiled?.spec_hash !== snapshot.hash) throw Error('当前模型已更新，请重新复核运行方案');
  }

  function portableSHA256(buffer) {
    // Same SHA-256 integrity check for HTTP LAN deployments without Web Crypto.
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
        const s0 = rotate(x, 7) ^ rotate(x, 18) ^ (x >>> 3), s1 = rotate(y, 17) ^ rotate(y, 19) ^ (y >>> 10);
        words[index] = (words[index - 16] + s0 + words[index - 7] + s1) >>> 0;
      }
      let [a,b,c,d,e,f,g,h] = hash;
      for (let index = 0; index < 64; index++) {
        const upperE = rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25), choose = (e & f) ^ (~e & g);
        const t1 = (h + upperE + choose + constants[index] + words[index]) >>> 0;
        const upperA = rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22), majority = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (upperA + majority) >>> 0;
        h=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;
      }
      [a,b,c,d,e,f,g,h].forEach((value,index) => {hash[index] = (hash[index] + value) >>> 0;});
    }
    return hash.map(value => value.toString(16).padStart(8, '0')).join('');
  }

  async function loadData(signal, dataset) {
    if (dataset.cache) return dataset.cache;
    const response = await fetch(dataset.url, {credentials: 'same-origin', signal});
    if (!response.ok) throw Error('运行方案数据暂时无法载入');
    const raw = await response.arrayBuffer();
    const digest = typeof crypto !== 'undefined' && crypto?.subtle?.digest
      ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', raw)), value => value.toString(16).padStart(2, '0')).join('')
      : portableSHA256(raw);
    if (digest !== dataset.hash) throw Error('运行方案数据校验失败，请刷新页面');
    const parsed = JSON.parse(new TextDecoder().decode(raw));
    if (parsed.schema_version !== dataset.schema || parsed.source_sha256 !== P.case.sha256 || parsed.cases?.length !== dataset.count) throw Error('运行方案与当前断面不一致');
    if (dataset === datasets.parameter && parsed.cases.map(item => item.id).sort().join(',') !== 'BAS-LOAD,BAS-RATING,BAS-VOLTAGE') throw Error('参数调整方案目录不完整');
    dataset.cache = parsed;
    return parsed;
  }

  function finiteArray(values, length, name) {
    if (!Array.isArray(values) || values.length !== length || values.some(value => !Number.isFinite(value))) throw Error(name + '数据不完整');
  }

  function validateArrays(record) {
    for (const phase of ['before', 'after']) {
      for (const [key, count] of [['vm', 905], ['va', 905], ['pg', 237], ['qg', 237], ['pf', 1000], ['qf', 1000], ['pt', 1000], ['qt', 1000], ['branch_status', 1000], ['gen_status', 237]]) finiteArray(record[phase]?.[key], count, phase + '.' + key);
      if (record[phase].vm.some(value => value <= 0)) throw Error('母线电压数据不正确');
      if (['branch_status', 'gen_status'].some(key => record[phase][key].some(value => value !== 0 && value !== 1))) throw Error('设备投退数据不正确');
    }
    const expectedBusIds = P.case.buses.map(bus => bus.raw.BUS_I);
    if (JSON.stringify(record.bus_ids) !== JSON.stringify(expectedBusIds)) throw Error('母线编号顺序不一致');
    for (const [key, count] of [['gen_bus_ids', 237], ['branch_from', 1000], ['branch_to', 1000]]) finiteArray(record[key], count, key);
    for (const key of ['pd', 'qd', 'gs', 'bs']) finiteArray(record.network[key], 905, key);
    for (const key of ['pmin', 'pmax', 'qmin', 'qmax']) finiteArray(record.bounds[key], 237, key);
    for (const key of ['vmin', 'vmax']) finiteArray(record.bounds[key], 905, key);
    finiteArray(record.bounds.effective_rate_mva, 1000, '有效热稳限额');
    if (!Array.isArray(record.bounds.soft_bus_indices) || record.bounds.soft_bus_indices.some(index => !Number.isInteger(index) || index < 0 || index >= 905) || new Set(record.bounds.soft_bus_indices).size !== 902) throw Error('电压软边界数据不正确');
    const busSet = new Set(record.bus_ids);
    if ([...record.gen_bus_ids, ...record.branch_from, ...record.branch_to].some(id => !busSet.has(id))) throw Error('方案包含未知母线');
  }

  function electricalMetrics(record) {
    const after = record.after, bounds = record.bounds;
    const busIndex = new Map(record.bus_ids.map((id, i) => [id, i]));
    const p = record.network.pd.map((value, i) => -value - record.network.gs[i] * after.vm[i] ** 2);
    const q = record.network.qd.map((value, i) => -value + record.network.bs[i] * after.vm[i] ** 2);
    let genExcess = 0, thermalExcess = 0, loss = 0;
    const graph = Array.from({length: 905}, () => []);
    for (let index = 0; index < 237; index++) {
      if (!after.gen_status[index]) continue;
      const bus = busIndex.get(record.gen_bus_ids[index]);
      p[bus] += after.pg[index]; q[bus] += after.qg[index];
      genExcess = Math.max(genExcess, after.pg[index] - bounds.pmax[index], bounds.pmin[index] - after.pg[index], after.qg[index] - bounds.qmax[index], bounds.qmin[index] - after.qg[index]);
    }
    for (let index = 0; index < 1000; index++) {
      const from = busIndex.get(record.branch_from[index]), to = busIndex.get(record.branch_to[index]);
      p[from] -= after.pf[index]; p[to] -= after.pt[index];
      q[from] -= after.qf[index]; q[to] -= after.qt[index];
      loss += after.pf[index] + after.pt[index];
      if (!after.branch_status[index]) {
        if ([after.pf[index], after.pt[index], after.qf[index], after.qt[index]].some(value => Math.abs(value) > 1e-8)) throw Error('退出线路仍存在非零潮流');
        continue;
      }
      graph[from].push(to); graph[to].push(from);
      const rate = bounds.effective_rate_mva[index];
      if (rate > 0) thermalExcess = Math.max(thermalExcess, Math.hypot(after.pf[index], after.qf[index]) / after.vm[from] - rate, Math.hypot(after.pt[index], after.qt[index]) / after.vm[to] - rate);
    }
    let islands = 0;
    const visited = new Set();
    for (let index = 0; index < 905; index++) {
      if (visited.has(index)) continue;
      islands++; const queue = [index]; visited.add(index);
      for (let at = 0; at < queue.length; at++) for (const next of graph[queue[at]]) if (!visited.has(next)) {visited.add(next); queue.push(next);}
    }
    const voltageViolation = sum(bounds.soft_bus_indices.map(index => Math.max(0, after.vm[index] - bounds.vmax[index]) + Math.max(0, bounds.vmin[index] - after.vm[index])));
    return {loss_mw: loss, max_mismatch_mw: Math.max(...p.map(Math.abs)), max_mismatch_mvar: Math.max(...q.map(Math.abs)), generator_bound_excess: genExcess, thermal_excess: thermalExcess, voltage_violation_pu: voltageViolation, islands};
  }

  function verifySolution(task, record) {
    validateArrays(record);
    const reference = task.reference_result, after = record.after, before = record.before;
    const metrics = electricalMetrics(record), checks = [];
    function check(id, label, passed, detail, status = 'pass') {
      checks.push({id, label, status: passed ? status : 'block', detail});
      if (!passed) throw Error(label + '未通过：' + detail);
    }
    const near = (a, b, tol = 1e-6) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tol;
    const expectedOpen = [...ids(reference.maintenance), ...ids(reference.optional_open)].sort((a, b) => a - b);
    const actualOpen = after.branch_status.flatMap((status, index) => status === 0 ? [index + 1] : []);
    check('equipment', '投退方案', JSON.stringify(expectedOpen) === JSON.stringify(actualOpen) && metrics.islands === 1, actualOpen.map(id => id + '号线').join('、') + '退出；网络连通');
    check('balance', '交流功率平衡', metrics.max_mismatch_mw < 0.01 && metrics.max_mismatch_mvar < 0.01 && near(metrics.max_mismatch_mw, reference.max_mismatch_mw) && near(metrics.max_mismatch_mvar, reference.max_mismatch_mvar), '有功 ' + metrics.max_mismatch_mw.toExponential(3) + ' MW · 无功 ' + metrics.max_mismatch_mvar.toExponential(3) + ' Mvar');
    check('limits', '设备运行限额', metrics.generator_bound_excess < 1e-6 && metrics.thermal_excess < 1e-6, '机组边界与有效电流热稳限额通过');
    check('loss', '交流网损', near(metrics.loss_mw, reference.ac_loss_mw), metrics.loss_mw.toFixed(6) + ' MW');
    let business = true, businessDetail = '', spill = 0;
    if (task.id !== 'Q2') {
      const use = after.pg[80] + after.pg[81];
      spill = (12 - use) * 0.25;
      business = near(before.pg[80], 6) && near(before.pg[81], 6) && [after.pg[80], after.pg[81]].every(value => value >= -1e-6 && value <= 6 + 1e-6) && near(use, reference.renewable_used_mw) && near(spill, reference.spill_mwh);
      if (task.id === 'Q1') {
        const loading = Math.max(Math.abs(after.pf[234]), Math.abs(after.pt[234])) / reference.alarm_rating_mw * 100;
        business = business && near(after.pg[80], 5) && loading <= 80 + 1e-6 && after.branch_status[234] === 1 && near(loading, reference.alarm_after_pct);
        businessDetail = '81号机组 5 MW；235号线 ' + loading.toFixed(4) + '%';
      } else if (task.id === 'Q3') {
        business = business && use <= 11 + 1e-6 && near(reference.group_installed_mw * 0.55, 11);
        businessDetail = '机组群出力 ' + use.toFixed(6) + ' MW / 11 MW';
      } else if (task.id === 'Q4') {
        const section = after.pf[189] + after.pf[190];
        business = business && section <= 14 + 1e-6 && near(section, reference.section_after_mw) && after.branch_status[189] === 1 && after.branch_status[190] === 1;
        businessDetail = '送出断面 ' + section.toFixed(6) + ' MW / 14 MW';
      }
    } else {
      business = after.branch_status[427] === 0 && reference.spill_score === 0 && ids(reference.optional_open).length <= 1;
      businessDetail = '428号线检修退出；153号线主动开断';
    }
    check('business', '调度要求', business, businessDetail);
    metrics.spill_mwh = task.id === 'Q2' ? null : spill;
    metrics.objective = metrics.loss_mw + 100 * metrics.voltage_violation_pu + 0.01 * ids(reference.optional_open).length + 10 * spill;
    check('objective', '目标值一致性', near(metrics.objective, reference.ac_total_score) && near(metrics.voltage_violation_pu, reference.ac_voltage_violation_pu), metrics.objective.toFixed(6) + ' 目标单位');
    check('voltage', '电压软边界', true, '越限量合计 ' + metrics.voltage_violation_pu.toFixed(6) + ' p.u.，已计入目标', metrics.voltage_violation_pu > 1e-6 ? 'warn' : 'pass');
    return {metrics, checks};
  }

  function verifyParameterSolution(task, record) {
    validateArrays(record);
    const reference = task.reference_result, parameter = task.parameter, patch = task.spec.delta_pi[0];
    const beforeBounds = record.before_bounds, beforeNetwork = record.before_network;
    const metrics = electricalMetrics(record), checks = [];
    const near = (a, b, tol = 1e-6) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tol;
    function check(id, label, passed, detail, status = 'pass') {
      checks.push({id, label, status: passed ? status : 'block', detail});
      if (!passed) throw Error(label + '未通过：' + detail);
    }
    if (!beforeBounds || !beforeNetwork || record.id !== task.id || record.spec_hash !== task.compiled.spec_hash || record.calculation?.status !== 'feasible') throw Error('参数调整计算记录不完整');
    finiteArray(record.after.loading_ratio, 1000, '当前线路负载率');
    for (const [key, count] of [['vmin', 905], ['vmax', 905], ['pmin', 237], ['pmax', 237], ['qmin', 237], ['qmax', 237], ['effective_rate_mva', 1000]]) finiteArray(beforeBounds[key], count, '调整前 ' + key);
    for (const key of ['pd', 'qd', 'gs', 'bs']) finiteArray(beforeNetwork[key], 905, '调整前 ' + key);
    const matchingParameter = parameter && patch && task.level === 'L-Bas' && task.spec.delta_pi.length === 1 &&
      record.parameter?.entity_id === parameter.entity_id && record.parameter.field === parameter.field &&
      record.parameter.unit === parameter.unit && near(record.parameter.before, parameter.before) && near(record.parameter.after, parameter.after) &&
      patch.entity_id === parameter.entity_id && patch.field === parameter.field && patch.operation === 'set' && near(patch.value, parameter.after);
    let updated = matchingParameter;
    const bus = record.bus_ids.indexOf(Number(parameter.entity_id.slice(1))), branch = Number(parameter.entity_id.slice(1)) - 1;
    for (const key of ['pd', 'qd', 'gs', 'bs']) record.network[key].forEach((value, index) => {
      const expected = parameter.field === 'PD' && key === 'pd' && index === bus ? parameter.after : beforeNetwork[key][index];
      if (!near(value, expected, 1e-8)) updated = false;
    });
    for (const key of ['vmin', 'vmax', 'pmin', 'pmax', 'qmin', 'qmax', 'effective_rate_mva']) record.bounds[key].forEach((value, index) => {
      let expected = beforeBounds[key][index];
      if (parameter.field === 'VMAX' && key === 'vmax' && index === bus) expected = parameter.after;
      if (parameter.field === 'RATE_A' && key === 'effective_rate_mva' && index === branch) expected *= parameter.after / parameter.before;
      if (!near(value, expected, 1e-8)) updated = false;
    });
    check('parameter', '参数更新', updated, parameter.entity_id + ' · ' + parameter.field + '：' + parameter.before + ' → ' + parameter.after + ' ' + parameter.unit);
    const expectedOpen = [...ids(reference.maintenance), ...ids(reference.optional_open)].sort((a,b) => a-b);
    const actualOpen = record.after.branch_status.flatMap((status,index) => status === 0 ? [index + 1] : []);
    check('equipment', '投退与网络结构', stable(actualOpen) === stable(expectedOpen) && metrics.islands === 1 && stable(record.before.branch_status) === stable(record.after.branch_status) && stable(record.before.gen_status) === stable(record.after.gen_status), '保持所选拓扑；网络连通');
    check('balance', '交流功率平衡', metrics.max_mismatch_mw < 0.001 && metrics.max_mismatch_mvar < 0.001 && near(metrics.max_mismatch_mw, reference.max_mismatch_mw) && near(metrics.max_mismatch_mvar, reference.max_mismatch_mvar), '有功 ' + metrics.max_mismatch_mw.toExponential(3) + ' MW · 无功 ' + metrics.max_mismatch_mvar.toExponential(3) + ' Mvar');
    check('limits', '设备运行限额', metrics.generator_bound_excess < 1e-6 && metrics.thermal_excess < 1e-6, '机组权限与当前有效电流限额通过');
    check('loss', '交流网损', near(metrics.loss_mw, reference.ac_loss_mw), metrics.loss_mw.toFixed(6) + ' MW');
    metrics.objective = metrics.loss_mw + 100 * metrics.voltage_violation_pu + 0.01 * ids(reference.optional_open).length;
    metrics.spill_mwh = null;
    check('objective', '目标值一致性', near(metrics.objective, reference.ac_total_score) && near(metrics.objective, record.after.objective) && near(metrics.voltage_violation_pu, reference.ac_voltage_violation_pu), metrics.objective.toFixed(6) + ' 目标单位');
    check('business', '调度要求', matchingParameter, parameter.entity_id + ' ' + parameter.field + ' = ' + parameter.after + ' ' + parameter.unit);
    check('voltage', '电压软边界', true, '越限量合计 ' + metrics.voltage_violation_pu.toFixed(6) + ' p.u.，已计入目标', metrics.voltage_violation_pu > 1e-6 ? 'warn' : 'pass');
    return {metrics, checks};
  }

  function combinationSummary(task, record) {
    const after = record.after, info = record.business_metrics, parts = task.spec.benchmark.source_ids, out = [];
    const show = value => Number(value.toFixed(4)).toString();
    if (parts.includes('Q1')) out.push('G81 实发 ' + show(after.pg[80]) + ' MW，L235 两端最大有功 ' +
      show(Math.max(Math.abs(after.pf[234]), Math.abs(after.pt[234]))) + ' MW（上限 ' + show(info.alarm_cap_mw) + ' MW）');
    if (parts.includes('Q2')) out.push('L428 已按检修计划退出');
    if (parts.includes('Q3')) out.push('G81 与 G82 合计实发 ' + show(after.pg[80] + after.pg[81]) + ' MW（上限 ' + show(info.group_limit_mw) + ' MW）');
    if (parts.includes('Q4')) out.push('L190 与 L191 送出断面有功 ' + show(after.pf[189] + after.pf[190]) + ' MW（上限 ' + show(info.section_limit_mw) + ' MW）');
    if (parts.includes('BAS-LOAD')) out.push('B3 有功负荷 ' + show(record.network.pd[2]) + ' MW');
    if (parts.includes('BAS-VOLTAGE')) out.push('B3 电压 ' + show(after.vm[2]) + ' p.u.（软上限 ' + show(record.bounds.vmax[2]) + ' p.u.）');
    if (parts.includes('BAS-RATING')) {
      const current = P.file16LineCurrentA(after, 234);
      const rated = task.spec.delta_pi.find(patch => patch.field === 'RATE_A').value;
      out.push('L235 两端最大电流 ' + show(current) + ' A（额定 ' + show(rated) + ' A）');
    }
    return out.join('；') + '。';
  }

  function verifyCombination(task, record) {
    if (record.spec_hash !== task.compiled.spec_hash || record.source_sha256 !== P.case.sha256 ||
      record.calculation?.status !== 'feasible' || !record.calculation?.solver) throw Error('组合场景的方案与当前模型或计算记录不一致');
    const metrics = electricalMetrics(record), checks = [];
    function check(id, label, passed, detail) {
      if (!passed) throw Error(label + '核对失败：' + detail);
      checks.push({id, label, status:'pass', detail});
    }
    const optional = ids(record.optional_open), maintenance = ids(record.maintenance);
    const open = record.after.branch_status.flatMap((status, index) => status === 0 ? [index + 1] : []);
    const expected = [...maintenance, ...optional].sort((a,b) => a-b);
    const candidates = task.spec.R.candidate_ids;
    check('equipment', '投退与网络连通', metrics.islands === 1 && stable(open) === stable(expected) &&
      optional.every(id => candidates.includes('L' + id)), '退出线路 ' + open.length + ' 条，全网连通');
    check('balance', '交流功率平衡', metrics.max_mismatch_mw < 0.001 && metrics.max_mismatch_mvar < 0.001,
      '有功偏差 ' + metrics.max_mismatch_mw.toExponential(2) + ' MW，无功偏差 ' + metrics.max_mismatch_mvar.toExponential(2) + ' Mvar');
    check('limits', '设备运行限额', metrics.generator_bound_excess < 0.001 && metrics.thermal_excess < 0.001, '机组边界与支路有效电流限额');
    const period = {after: record.after, voltage_limits: record.bounds, effective_rate_a_mva: record.bounds.effective_rate_mva};
    const conditions = P.file16CombinationConditions(task.id, period);
    const failed = conditions.find(row => row.status !== 'pass');
    check('business', '调度要求', !failed, failed ? failed.label + '，' + failed.actual : combinationSummary(task, record));
    const renewables = task.spec.s.constraints.find(item => item.kind === 'renewable_bounds');
    metrics.spill_mwh = renewables ? renewables.entities.reduce((spill, id, i) => spill + renewables.upper_mw[i] - record.after.pg[P.genIndex[id]], 0) * task.spec.R.period_hours : null;
    const weights = Object.fromEntries(task.spec.s.objectives.map(item => [item.kind, item.weight]));
    metrics.objective = metrics.loss_mw + weights.voltage_slack * metrics.voltage_violation_pu + weights.switching * optional.length + (weights.renewable || 0) * (metrics.spill_mwh || 0);
    check('objective', '交流评分', Math.abs(metrics.objective - record.after.objective) <= 0.001 &&
      Math.abs(metrics.loss_mw - record.after.loss_mw) <= 0.001, metrics.objective.toFixed(6) + ' 目标单位');
    checks.push({id:'voltage', label:'电压软边界', status:metrics.voltage_violation_pu > 1e-6 ? 'warn' : 'pass', detail:'越限量合计 ' + metrics.voltage_violation_pu.toFixed(6) + ' p.u.'});
    return {metrics, checks};
  }

  async function runVerified({onProgress, signal} = {}) {
    const gate = canRun();
    if (!gate.ok) throw Error(gate.reason);
    const snapshot = {taskId: gate.taskId, revision: P.state.revision, version: P.state.active, hash: P.state.compiled.spec_hash};
    const task = P.benchmark.forSpec(P.state.draft);
    function progress(index, label, detail) {assertActive(snapshot, signal); onProgress?.({index, total: 5, label, detail});}
    progress(1, '模型匹配', task.title);
    const dataset = datasetFor(task), parameter = dataset === datasets.parameter, combination = dataset === datasets.combination;
    const data = await loadData(signal, dataset);
    assertActive(snapshot, signal);
    const record = data.cases.find(item => item.id === task.id);
    if (!record) throw Error('当前业务方案数据缺失');
    progress(2, '载入运行方案', '905母线 · 237机组 · 1000支路');
    validateArrays(record);
    progress(3, '复核交流状态', '节点平衡、设备限额与网络连通');
    const verified = combination ? verifyCombination(task, record) : parameter ? verifyParameterSolution(task, record) : verifySolution(task, record);
    progress(4, '核对调度要求', verified.checks.find(item => item.id === 'business').detail);
    const reference = combination ? {...record.business_metrics, status:record.calculation.status, ac_total_score:record.after.objective, maintenance:record.maintenance, optional_open:record.optional_open} : task.reference_result;
    const at = new Date().toISOString();
    const result = {
      id: 'F16-' + task.id + '-' + snapshot.version + '-' + snapshot.hash.slice(0, 10),
      schema_version: 'operating-result.1', case_id: 'DALI905', data_sha256: P.case.sha256,
      title: task.title, origin: 'verified', status: 'verified', question_id: task.id,
      model_version: snapshot.version, spec_hash: snapshot.hash, revision: snapshot.revision,
      solver: combination ? record.calculation.solver : parameter ? '交流参数调整' : 'COPT / MATPOWER', solver_executed_now: false, source_origin: combination ? 'calculated_combination_plan' : parameter ? 'calculated_parameter_plan' : 'attachment_reference',
      reference_status: reference.status, model_scope: '单断面', series_label: '15分钟',
      objective: reference.ac_total_score, objective_unit: '目标单位', period_minutes: 15,
      candidate_ids: copy(task.spec.R.candidate_ids),
      periods: [{t: 1, before: copy(record.before), after: copy(record.after),
        open_branches: [...ids(reference.maintenance), ...ids(reference.optional_open)].sort((a,b) => a-b).map(id => 'L' + id),
        maintenance_branches: ids(reference.maintenance).map(id => 'L' + id),
        optional_open_branches: ids(reference.optional_open).map(id => 'L' + id),
        effective_rate_a_mva: copy(record.bounds.effective_rate_mva),
        generator_limits: {pmin: copy(record.bounds.pmin), pmax: copy(record.bounds.pmax), qmin: copy(record.bounds.qmin), qmax: copy(record.bounds.qmax)},
        recorded: {loss_no_opening_MW: record.before.loss_mw, loss_MW: record.after.loss_mw},
        business_metrics: copy(reference)}],
      verification: {status: 'passed', executed_at: at, run_type: 'consistency_recheck', checks: verified.checks, metrics: verified.metrics,
        source_path: record.source_path, source_ac_sha256: record.source_ac_sha256, runtime_data_sha256: dataset.hash},
    };
    if (combination) {
      result.result_kind = 'combination_recalculation';
      result.calculation = copy(record.calculation);
      result.parameters = task.spec.delta_pi.filter(patch => ['PD','VMAX','RATE_A'].includes(patch.field)).map(patch =>
        ({entity_id:patch.entity_id, field:patch.field, unit:patch.unit, before:patch.baseline_value, after:patch.value}));
      const period = result.periods[0];
      period.voltage_limits = {vmin:copy(record.bounds.vmin), vmax:copy(record.bounds.vmax)};
      period.before.pd = copy(record.network.pd);
      period.after.pd = copy(record.network.pd);
    }
    if (parameter) {
      result.result_kind = 'parameter_recalculation';
      result.parameter = copy(record.parameter);
      result.calculation = copy(record.calculation);
      result.parameter_metrics = copy(reference.parameter_metrics || {});
      const period = result.periods[0];
      period.voltage_limits = {vmin: copy(record.bounds.vmin), vmax: copy(record.bounds.vmax)};
      period.before_voltage_limits = {vmin: copy(record.before_bounds.vmin), vmax: copy(record.before_bounds.vmax)};
      period.before_effective_rate_a_mva = copy(record.before_bounds.effective_rate_mva);
      period.before_generator_limits = Object.fromEntries(['pmin','pmax','qmin','qmax'].map(key => [key, copy(record.before_bounds[key])]));
      period.parameter = copy(record.parameter);
      period.parameter_metrics = copy(reference.parameter_metrics || {});
      period.metrics = {line_loading_max: Math.max(...record.after.loading_ratio)};
    }
    progress(5, '运行方案就绪', '复核完成');
    assertActive(snapshot, signal);
    return result;
  }

  function summaryHTML(result = P.state.result) {
    if (result?.origin !== 'verified' || result.spec_hash !== P.state.compiled?.spec_hash || result.model_version !== P.state.active) return '';
    return '<div class="wf-check-list">' + result.verification.checks.map(item => '<div class="wf-check-row"><span class="bm-status ' + (item.status === 'warn' ? 'is-warn' : 'is-pass') + '">' + (item.status === 'warn' ? '关注' : '通过') + '</span><strong>' + P.h(item.label) + '</strong><span>' + P.h(item.detail) + '</span></div>').join('') + '</div>';
  }

  P.workflow = {canRun, runVerified, summaryHTML, hasSavedPlan: task => Boolean(datasetFor(task))};
})(window.PA);
