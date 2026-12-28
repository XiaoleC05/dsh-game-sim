window.__ModuleLoader__.load({
  id: '@local/dsh-game-sim',
  chunk: 'client.rpc.js',
  deps: ['./client.views.js'],
  factory(require) {
    const { TASK_TYPES, STATUS_LABELS, VIEW_BY_ID } = require('./client.views.js');
    const SETTINGS_CHANNEL = '/harness-settings';
    const NATIVE_ENGINE_ID = 'deepseek-harness';
    const COLLAB_MODES = ['compare', 'assign', 'relay'];
    const ERROR_MESSAGES = {
      invalid: '输入无效：请确认已选择目标会话、2–4 个不重复的模型，并填写不超过 12000 字的任务内容（智能分工最多 16 行）',
      'no-process': '目标会话已结束或不存在，请刷新会话列表后重试',
      'subagents-unavailable': '本机未启用 DSH 子代理，暂时无法发起多模型协作',
      forbidden: '当前权限不允许这项操作',
      unavailable: '多模型服务暂不可用，请稍后重试',
      readonly: '当前配置只读',
      conflict: '配置已变化，请刷新后重试',
      'unsupported-provider': '该模型路由暂不受支持，请重新选择模型',
      'invalid-engine': '引擎配置无效，请刷新后重试',
      unsupported: '当前状态不支持这项操作',
    };
    // ---- 纯逻辑：便于单测覆盖模型合并、payload 构造与错误翻译。 ----
    function safeArray(value) {
      return Array.isArray(value) ? value : [];
    }
    function keyOf(provider, model) {
      return JSON.stringify([provider, model]);
    }
    function engineProviders(engine) {
      const set = new Set();
      for (const provider of safeArray(engine && engine.providers)) if (typeof provider === 'string' && provider) set.add(provider);
      if (engine && typeof engine.provider === 'string' && engine.provider) set.add(engine.provider);
      return set;
    }
    function mergeModelOptions(doc, catalog) {
      const options = [];
      const seen = new Set();
      const engines = safeArray(doc && doc.engines).filter((engine) => engine && typeof engine === 'object');
      const native = engines.find((engine) => engine.id === NATIVE_ENGINE_ID);
      const nativeName = native && typeof native.name === 'string' && native.name ? native.name : 'DeepSeek Harness';
      const add = (provider, modelId, name, engineId, engineName, source) => {
        const providerId = typeof provider === 'string' ? provider.trim() : '';
        const id = typeof modelId === 'string' ? modelId.trim() : '';
        if (!providerId || !id) return;
        const key = keyOf(providerId, id);
        if (seen.has(key)) return;
        seen.add(key);
        const label = typeof name === 'string' && name.trim() ? name.trim() : id;
        options.push({
          key, provider: providerId, model: id, name: label, engineId, engineName, source,
          label: engineName + ' · ' + label + ' (' + providerId + ')',
        });
      };
      // 外部引擎模型来自 load（engine.models 与 preferences.models 合并）。
      for (const engine of engines) {
        if (engine.id === NATIVE_ENGINE_ID) continue;
        const engineId = typeof engine.id === 'string' ? engine.id : '';
        const engineName = typeof engine.name === 'string' && engine.name ? engine.name : (engineId || '引擎');
        const rows = [...safeArray(engine.models), ...safeArray(engine.preferences && engine.preferences.models)];
        for (const row of rows) {
          if (!row || typeof row !== 'object') continue;
          add(row.provider, row.id, row.name, engineId, engineName, 'load');
        }
      }
      // 原生引擎模型只从 catalog 读取；属于外部引擎 provider 的目录模型归到该引擎。
      for (const group of safeArray(catalog && catalog.groups)) {
        if (!group || typeof group !== 'object' || typeof group.id !== 'string' || !group.id) continue;
        const owner = engines.find((engine) => engine.id !== NATIVE_ENGINE_ID && engineProviders(engine).has(group.id));
        const engineId = owner && typeof owner.id === 'string' ? owner.id : NATIVE_ENGINE_ID;
        const engineName = owner ? (typeof owner.name === 'string' && owner.name ? owner.name : (engineId || '引擎')) : nativeName;
        for (const row of safeArray(group.models)) {
          if (!row || typeof row !== 'object') continue;
          add(group.id, row.id, row.name, engineId, engineName, 'catalog');
        }
      }
      return options;
    }
    function withPanelRoute(url, route) {
      if (typeof url !== 'string' || !url) return url;
      return url.split('#')[0] + '#/' + route;
    }
    function errorCodeOf(error) {
      if (typeof error === 'string') return error.trim();
      if (!error || typeof error !== 'object') return '';
      if (typeof error.code === 'string' && error.code) return error.code;
      if (error.error && typeof error.error.code === 'string') return error.error.code;
      if (typeof error.message === 'string') return error.message;
      return '';
    }
    function describeRpcError(error) {
      const code = errorCodeOf(error);
      if (code && Object.prototype.hasOwnProperty.call(ERROR_MESSAGES, code)) return ERROR_MESSAGES[code];
      if (code && /failed to fetch|networkerror|load failed|network request failed/iu.test(code)) return '无法连接宿主，请确认 DSH 正在运行后重试';
      return '操作失败，请检查宿主连接后重试';
    }
    function taskLabel(task) {
      const parts = [];
      if (task && typeof task.model === 'string' && task.model) parts.push(task.model);
      if (task && typeof task.engine === 'string' && task.engine) parts.push(task.engine);
      if (task && typeof task.sessionId === 'string') parts.push(task.sessionId);
      if (task && task.busy) parts.push('运行中');
      return parts.join(' · ');
    }
    function isTaskRow(row) {
      return !!row && typeof row === 'object' && typeof row.sessionId === 'string' && row.sessionId.length > 0;
    }
    function validateDraft(input) {
      const mode = input && input.mode;
      const prompt = input && typeof input.prompt === 'string' ? input.prompt : '';
      const selected = Array.isArray(input && input.selected) ? input.selected : [];
      const options = Array.isArray(input && input.options) ? input.options : [];
      if (!VIEW_BY_ID[mode] || VIEW_BY_ID[mode].kind !== 'collab') return '未知的协作方式';
      if (!input || typeof input.sessionId !== 'string' || !input.sessionId) return '请选择目标会话';
      if (selected.length < 2 || selected.length > 4) return '请选择 2–4 个模型';
      if (!prompt.trim()) return '请输入任务内容';
      if (prompt.length > 12000) return '任务内容不能超过 12000 字';
      const byKey = new Map();
      for (const option of options) if (option && typeof option.key === 'string') byKey.set(option.key, option);
      const seen = new Set();
      for (const key of selected) {
        const option = byKey.get(key);
        if (!option) return '部分已选模型已失效，请刷新模型目录后重新选择';
        const routeKey = option.provider + String.fromCharCode(0) + option.model;
        if (seen.has(routeKey)) return '模型不能重复';
        seen.add(routeKey);
      }
      if (mode === 'assign') {
        const lines = prompt.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
        if (lines.length === 0) return '请输入任务内容';
        if (lines.length > 16) return '智能分工最多 16 行任务，当前 ' + lines.length + ' 行';
      }
      return '';
    }
    function buildCollaboratePayload(input) {
      const problem = validateDraft(input);
      if (problem) {
        const error = new Error('invalid');
        error.code = 'invalid';
        error.userMessage = problem;
        throw error;
      }
      const byKey = new Map();
      for (const option of input.options) byKey.set(option.key, option);
      const routes = input.selected.map((key) => {
        const option = byKey.get(key);
        const route = { provider: option.provider, model: option.model };
        if (input.mode === 'assign' && input.roles) {
          const prefer = input.roles[key];
          if (prefer && TASK_TYPES.includes(prefer)) route.prefer = prefer;
        }
        return route;
      });
      return { sessionId: input.sessionId, prompt: input.prompt, mode: input.mode, routes };
    }
    function statusLabel(status) {
      return STATUS_LABELS[status] || status || '未知状态';
    }


    return { SETTINGS_CHANNEL, safeArray, keyOf, mergeModelOptions, withPanelRoute, errorCodeOf, describeRpcError, taskLabel, isTaskRow, validateDraft, buildCollaboratePayload, statusLabel };
  },
});
