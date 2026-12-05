/* Portable modeling requests. Imports only preload a request; they never apply or run a model. */
(function (P) {
  'use strict';
  const FORMAT = 'ad-modeling-request.1', MAX_BYTES = 2 * 1024 * 1024, MAX_PROMPT = 40000;
  const specKeys = ['schema_version', 'case_id', 'data_sha256', 'level', 'omega', 'delta_pi', 's', 'R', 'conditions', 'missing_information', 'inference_chain', 'prompt', 'clarifications', 'benchmark'];
  const blockedKey = /^(?:__proto__|constructor|prototype|api[-_]?key|authorization|password|secret|token|credentials?|config|services?|headers)$/i;
  const object = value => !!value && typeof value === 'object' && !Array.isArray(value);
  function requireCase() { if (!P.case?.sha256) throw Error('请等待905节点数据加载完成。'); }
  function cleanTree(value, depth = 0) {
    if (depth > 32) throw Error('需求文件结构过深。');
    if (value == null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number') { if (!Number.isFinite(value)) throw Error('需求文件包含无效数值。'); return value; }
    if (Array.isArray(value)) { if (value.length > 10000) throw Error('需求文件内容过多。'); return value.map(item => cleanTree(item, depth + 1)); }
    if (!object(value)) throw Error('需求文件包含不支持的内容。');
    const output = {};
    for (const [key, item] of Object.entries(value)) {
      if (blockedKey.test(key)) throw Error('模型基础中不能包含凭据或服务配置。');
      output[key] = cleanTree(item, depth + 1);
    }
    return output;
  }
  function checkSchema(value, schema, name = '模型基础') {
    if (!schema) return;
    if ('const' in schema && value !== schema.const) throw Error(name + '的固定值不正确。');
    if (schema.enum && !schema.enum.includes(value)) throw Error(name + '含有不支持的选项。');
    const types = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
    const matches = type => type === 'null' ? value === null : type === 'object' ? object(value) : type === 'array' ? Array.isArray(value)
      : type === 'integer' ? Number.isInteger(value) : type === 'number' ? typeof value === 'number' && Number.isFinite(value) : typeof value === type;
    if (types.length && !types.some(matches)) throw Error(name + '的数据类型不正确。');
    if (object(value)) {
      for (const key of schema.required || []) if (!(key in value)) throw Error(name + '缺少字段：' + key);
      for (const [key, child] of Object.entries(schema.properties || {})) if (key in value) checkSchema(value[key], child, name + '.' + key);
    }
    if (Array.isArray(value) && schema.items) value.forEach(item => checkSchema(item, schema.items, name));
    if (typeof value === 'number' && ((schema.minimum != null && value < schema.minimum) || (schema.maximum != null && value > schema.maximum) || (schema.exclusiveMinimum != null && value <= schema.exclusiveMinimum))) throw Error(name + '超出允许范围。');
    if (typeof value === 'string' && schema.pattern && !new RegExp(schema.pattern).test(value)) throw Error(name + '格式不正确。');
  }
  function baseCopy(base) {
    if (!object(base)) throw Error('修改需求必须包含有效的基础模型。');
    const copied = {};
    for (const key of specKeys) if (Object.hasOwn(base, key)) copied[key] = cleanTree(base[key]);
    if (copied.schema_version !== '2.0' || copied.case_id !== 'DALI905' || copied.data_sha256 !== P.case.sha256 || !['L-Bas', 'L-Pro'].includes(copied.level)) throw Error('基础模型与当前905断面版本不一致。');
    if (!object(copied.omega) || !object(copied.s) || !object(copied.R) || !Array.isArray(copied.delta_pi) || !Array.isArray(copied.conditions) || !Array.isArray(copied.missing_information) || !Array.isArray(copied.inference_chain)) throw Error('基础模型结构不完整。');
    checkSchema(copied, P.schema);
    return copied;
  }
  function normalize(input) {
    requireCase();
    if (!object(input) || typeof input.prompt !== 'string' || !input.prompt.trim() || input.prompt.length > MAX_PROMPT) throw Error('调度需求应为1—40000字。');
    if (!['new', 'edit'].includes(input.intent)) throw Error('需求操作类型不正确。');
    return {prompt: input.prompt.trim(), intent: input.intent, baseSpec: input.intent === 'edit' ? baseCopy(input.baseSpec) : null};
  }
  P.requestTransfer = {
    exportRequest(input) {
      const value = normalize({intent: 'new', ...input});
      const payload = {schema_version: FORMAT, case_id: 'DALI905', data_sha256: P.case.sha256, created_at: new Date().toISOString(),
        prompt: value.prompt, intent: value.intent, ...(value.baseSpec ? {base_spec: value.baseSpec} : {})};
      if (new TextEncoder().encode(JSON.stringify(payload)).length > MAX_BYTES) throw Error('需求文件超过2 MB，请缩小需求范围。');
      P.download('AD-建模需求.json', payload);
      return payload;
    },
    async readFile(file) {
      if (!file || typeof file.text !== 'function' || !Number.isFinite(file.size) || file.size < 1 || file.size > MAX_BYTES) throw Error('请选择不超过2 MB的建模需求JSON文件。');
      const text = await file.text();
      if (new TextEncoder().encode(text).length > MAX_BYTES) throw Error('需求文件超过2 MB。');
      let payload;
      try { payload = JSON.parse(text); } catch { throw Error('需求文件不是有效的JSON。'); }
      requireCase();
      if (!object(payload) || payload.schema_version !== FORMAT || payload.case_id !== 'DALI905' || payload.data_sha256 !== P.case.sha256) throw Error('需求文件格式或905断面版本不一致。');
      return normalize({prompt: payload.prompt, intent: payload.intent, baseSpec: payload.base_spec});
    }
  };
})(window.PA);
