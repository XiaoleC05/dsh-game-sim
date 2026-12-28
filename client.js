const COLLABORATION_CSS = `
/* Full-page rhythm follows Plugins. The host currently has no shared spacing or row type scale. */
.dsh-collab {
  --collab-inset: clamp(20px, 4vw, 48px);
  --collab-content: 960px;
  --collab-gap-section: 24px;
  --collab-gap-card: 16px;
  --collab-gap-control: 8px;
  --collab-gap-label: 4px;
  --collab-type-row: 13px/20px var(--dsw-font-family);
  --collab-type-section: 16px/24px var(--dsw-font-family);
  --collab-type-page: 20px/28px var(--dsw-font-family);
  box-sizing: border-box;
  container: dsh-collab / inline-size;
  height: 100%;
  min-width: 0;
  overflow-y: auto;
  padding: calc(var(--dsh-frame-top-clearance, 0px) + var(--collab-top-inset, 28px)) var(--collab-inset) 48px;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font: var(--collab-type-row);
  overflow-wrap: anywhere;
}
.dsh-collab__wrap { display: grid; gap: var(--collab-gap-section); max-width: var(--collab-content); margin-inline: auto; }
.dsh-collab__header, .dsh-collab__row { display: flex; align-items: center; gap: var(--collab-gap-control); flex-wrap: wrap; min-width: 0; }
.dsh-collab__header { justify-content: space-between; align-items: flex-start; }
.dsh-collab__heading, .dsh-collab__field, .dsh-collab__result { display: grid; gap: var(--collab-gap-label); min-width: 0; }
.dsh-collab__title, .dsh-collab__section-title { margin: 0; font: var(--collab-type-page); font-weight: 500; }
.dsh-collab__section-title { font: var(--collab-type-section); font-weight: 500; }
.dsh-collab__note, .dsh-collab__warn, .dsh-collab__error { margin: 0; color: var(--dsw-alias-label-secondary); }
.dsh-collab__warn { color: var(--dsw-alias-state-warn-label); }
.dsh-collab__error { color: var(--dsw-alias-state-error-primary); }
.dsh-collab__tabs {
  display: flex;
  flex-wrap: wrap;
  gap: var(--collab-gap-label) var(--collab-gap-control);
  border-bottom: 0.5px solid var(--dsw-alias-border-l3);
  padding-block-end: var(--collab-gap-control);
}
.dsh-collab__panel { min-width: 0; }
.dsh-collab__stack { display: grid; gap: var(--collab-gap-card); min-width: 0; }
.dsh-collab__card, .dsh-collab__result {
  display: grid;
  gap: var(--collab-gap-control);
  min-inline-size: 0;
  margin: 0;
  padding: var(--collab-gap-card);
  border: 0.5px solid var(--dsw-alias-settings-card-stroke);
  border-radius: var(--dsw-radius-xl);
  background: var(--dsw-alias-settings-card-fill);
}
.dsh-collab__result { border-radius: var(--dsw-radius-lg); background: var(--dsw-alias-bg-layer-1); }
.dsh-collab__legend { padding-inline: var(--collab-gap-label); font-weight: 500; }
.dsh-collab__button, .dsh-collab__tab, .dsh-collab__select, .dsh-collab__textarea {
  box-sizing: border-box;
  min-height: 36px;
  min-width: 0;
  max-width: 100%;
  padding: var(--collab-gap-label) var(--collab-gap-control);
  border: 0.5px solid var(--dsw-alias-border-l4);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font: inherit;
}
.dsh-collab__button, .dsh-collab__tab { cursor: pointer; font-weight: 500; }
.dsh-collab__tab { border-color: transparent; background: transparent; color: var(--dsw-alias-label-secondary); }
.dsh-collab__tab[aria-selected='true'] { background: var(--dsw-alias-appearance-selected-fill); color: var(--dsw-alias-label-primary); }
.dsh-collab__button--primary {
  border-color: transparent;
  background: var(--dsw-alias-button-primary-fill);
  color: var(--dsw-alias-label-primary-foreground);
}
@media (hover: hover) {
  .dsh-collab__button:not(:disabled):hover, .dsh-collab__tab:not(:disabled):hover { background: var(--dsw-alias-interactive-bg-hover); }
  .dsh-collab__tab[aria-selected='true']:hover { background: var(--dsw-alias-button-ghost-active-hover); }
  .dsh-collab__button--primary:not(:disabled):hover { background: var(--dsw-alias-button-primary-hover); }
  .dsh-collab__select:not(:disabled):hover, .dsh-collab__textarea:not(:disabled):hover { border-color: var(--dsw-alias-border-selected); }
}
.dsh-collab__button:not(:disabled):active, .dsh-collab__tab:active { background: var(--dsw-alias-interactive-bg-active); }
.dsh-collab__button--primary:not(:disabled):active { background: var(--dsw-alias-button-primary-hover); }
.dsh-collab__button:disabled, .dsh-collab__select:disabled, .dsh-collab__textarea:disabled { cursor: default; opacity: 0.6; }
.dsh-collab :is(button, input, select, textarea, iframe):focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 2px;
}
.dsh-collab__select { width: 100%; text-overflow: ellipsis; }
.dsh-collab__textarea { padding-block: var(--collab-gap-control); resize: vertical; width: 100%; }
.dsh-collab__models { display: grid; gap: var(--collab-gap-control); min-width: 0; }
.dsh-collab__model { display: flex; align-items: center; gap: var(--collab-gap-control); min-width: 0; max-width: 100%; }
.dsh-collab__model .dsh-collab__select { width: auto; }
.dsh-collab__model input { flex: none; margin: 0; accent-color: var(--dsw-alias-state-business-primary); }
.dsh-collab__order { flex: none; min-width: 2ch; font-weight: 500; color: var(--dsw-alias-state-business-primary); }
.dsh-collab__pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; }
.dsh-collab__result strong { font-weight: 500; }
:where([data-platform='darwin']) .dsh-collab { --collab-top-inset: var(--collab-gap-card); }
.dsh-collab__frame { border: 0; display: block; width: 100%; height: 100%; min-height: 0; }
.dsh-collab[data-panel-frame] { display: flex; flex-direction: column; overflow: hidden; padding-bottom: var(--collab-gap-card); }
.dsh-collab[data-panel-frame] .dsh-collab__wrap { display: flex; flex: 1; flex-direction: column; width: 100%; min-height: 0; }
.dsh-collab[data-panel-frame] .dsh-collab__panel { flex: 1; min-height: 0; }
.dsh-collab[data-panel-frame] .dsh-collab__wrap > :is(header, nav) { flex: none; }
.dsh-collab [role='tabpanel']:focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 2px;
}
.dsh-collab__model > label { flex: 1 1 16rem; }
.dsh-collab__model-label { min-width: 0; overflow-wrap: anywhere; }
.dsh-collab__session-row { align-items: end; }
.dsh-collab__session-row > .dsh-collab__field { flex: 1 1 16rem; }
@media (max-height: 560px) {
  .dsh-collab[data-panel-frame] { display: block; overflow-y: auto; }
  .dsh-collab[data-panel-frame] .dsh-collab__panel { min-height: 55dvh; }
  .dsh-collab__frame { height: 55dvh; }
}
@container dsh-collab (max-width: 420px) {
  .dsh-collab__wrap { gap: var(--collab-gap-card); }
  .dsh-collab__tabs { gap: var(--collab-gap-label); }
}
.dsh-collab__panel-message, .dsh-collab__loading {
  display: grid;
  min-height: 12rem;
  place-content: center;
  justify-items: center;
  gap: var(--collab-gap-control);
  padding: var(--collab-gap-card);
}
.dsh-collab__loading span {
  width: 20px;
  height: 20px;
  border: 2px solid var(--dsw-alias-border-l3);
  border-top-color: var(--dsw-alias-state-business-primary);
  border-radius: 50%;
  corner-shape: round;
  animation: dsh-collab-spin 0.8s linear infinite;
}
@keyframes dsh-collab-spin { to { transform: rotate(1turn); } }
@media (prefers-reduced-motion: reduce) { .dsh-collab__loading span { animation: none; } }
.dsh-collab__skeleton { display: grid; gap: var(--collab-gap-control); }
.dsh-collab__skeleton span { height: 20px; border-radius: var(--dsw-radius-xs); background: var(--dsw-alias-bg-skeleton); }
.dsh-collab__skeleton span:nth-child(2) { width: 75%; }
.dsh-collab__skeleton span:nth-child(3) { width: 50%; }
.dsh-collab__select[aria-invalid='true'] { border-color: var(--dsw-alias-state-error-primary); }
@media (pointer: coarse) {
  .dsh-collab__select, .dsh-collab__textarea { font: var(--collab-type-section); }
}
`;

// dsh-game-sim — 浏览器壳：多模型协作中心。前三个入口直接调 Harness owner RPC，后三个内嵌 Cascade 控制台。
window.__ModuleLoader__.load({
  id: '@local/dsh-game-sim',
  meta: () => ({ stylesheets: { 'collaboration.css': { text: () => COLLABORATION_CSS } } }),
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    let HostToast;
    try { HostToast = require('@deepseek-ai/dsh-client-ui-primitives').Toast; } catch { /* Optional host presentation. */ }

    const SETTINGS_CHANNEL = '/harness-settings';
    const NATIVE_ENGINE_ID = 'deepseek-harness';
    const TITLE = '多模型协作';
    const TAB = { key: 'cascade', label: TITLE, route: '/cascade/panel-url', bin: 'bin/cascade.js' };
    const VIEWS = [
      { id: 'compare', label: '同题对比', kind: 'collab' },
      { id: 'assign', label: '智能分工', kind: 'collab' },
      { id: 'relay', label: '接力复核', kind: 'collab' },
      { id: 'setup', label: '协同推演', kind: 'panel', route: 'setup' },
      { id: 'eval', label: '模型评测', kind: 'panel', route: 'eval' },
      { id: 'history', label: '历史', kind: 'panel', route: 'history' },
    ];
    const PANEL_MESSAGE = 'dsh-game-sim:panel';
    const PANEL_TOKENS = [
      '--dsw-alias-bg-base', '--dsw-alias-settings-card-fill', '--dsw-alias-bg-module-platform',
      '--dsw-alias-bg-overlay', '--dsw-alias-border-l3', '--dsw-alias-border-l4',
      '--dsw-alias-label-primary', '--dsw-alias-label-secondary', '--dsw-alias-state-business-primary',
      '--dsw-alias-state-business-tertiary', '--dsw-alias-state-success-primary', '--dsw-alias-state-success-tertiary',
      '--dsw-alias-state-warn-label', '--dsw-alias-state-warn-tertiary', '--dsw-alias-state-error-primary',
      '--dsw-alias-interactive-bg-hover-danger', '--dsw-alias-label-primary-foreground', '--dsw-alias-button-primary-fill',
      '--dsw-alias-button-primary-hover', '--dsw-alias-interactive-bg-hover', '--dsw-alias-interactive-bg-active',
      '--dsw-alias-appearance-selected-fill', '--dsw-alias-border-selected', '--dsw-alias-tooltip-bg',
      '--dsw-alias-tooltip-label', '--dsw-alias-bg-skeleton', '--dsw-alias-bg-mask-1',
      '--dsw-alias-scrollbar-bg-l1', '--dsw-alias-state-done-primary', '--dsw-font-family',
      '--ds-font-family-code', '--dsw-focus-ring-color', '--dsw-focus-ring-width',
      '--dsw-radius-xs', '--dsw-radius-sm', '--dsw-radius-md',
      '--dsw-radius-lg', '--dsw-radius-xl', '--dsw-radius-panel',
    ];
    const VIEW_BY_ID = {};
    for (const view of VIEWS) VIEW_BY_ID[view.id] = view;
    const COLLAB_MODES = ['compare', 'assign', 'relay'];
    const TASK_TYPES = ['code', 'review', 'docs', 'general'];
    const TASK_TYPE_LABELS = { code: '代码', review: '审查', docs: '文档', general: '通用' };
    const STATUS_LABELS = { completed: '完成', cancelled: '已取消', failed: '失败', error: '失败', 'max-tokens': '达到上限' };
    const RUN_LABELS = { compare: '开始同题对比', assign: '开始智能分工', relay: '开始接力复核' };
    const MODE_TEXT = {
      compare: {
        title: '同题对比',
        description: '同一个问题同时发给选中的每个模型，各自独立作答，不互相查看结果；结果按勾选顺序返回。',
        hint: '各模型共用目标会话的工作目录，请避免让它们并行修改同一文件。',
      },
      assign: {
        title: '智能分工',
        description: '把任务按行拆开，用固定规则决定每个任务交给哪个模型；模型只执行分到的任务，不会自主规划或继续拆解。',
        hint: '每行一个任务（最多 16 行），行首可写 [代码]、[文档]、[审查] 或 [通用]；不写标签时按关键词判断（如 实现/修复 → 代码，审查/复核 → 审查，文档/README → 文档），判断不出算通用。优先分给声明了该任务类型的模型，其次分给未限定类型的模型；候选之间按（已分任务数 + 1）× 近期平均耗时从小到大分配。每个模型只看到自己的任务。',
      },
      relay: {
        title: '接力复核',
        description: '按勾选顺序串行接力：第一个模型作答，后面的模型会看到原始任务和上一个模型的结果，并被要求复核并给出修订；某个模型未完成就停止。',
        hint: '接力严格按勾选顺序执行，不会并行；每个模型只在上一棒成功完成后开始。',
      },
    };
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
    function normalizeView(view) {
      return typeof view === 'string' && Object.prototype.hasOwnProperty.call(VIEW_BY_ID, view) ? view : null;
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
      if (!VIEW_BY_ID[mode] || VIEW_BY_ID[mode].kind !== 'collab') return '未知的协作方式。';
      if (!input || typeof input.sessionId !== 'string' || !input.sessionId) return '请选择目标会话。';
      if (selected.length < 2 || selected.length > 4) return '请选择 2–4 个模型。';
      if (!prompt.trim()) return '请输入任务内容。';
      if (prompt.length > 12000) return '任务内容不能超过 12000 字。';
      const byKey = new Map();
      for (const option of options) if (option && typeof option.key === 'string') byKey.set(option.key, option);
      const seen = new Set();
      for (const key of selected) {
        const option = byKey.get(key);
        if (!option) return '部分已选模型已失效，请刷新模型目录后重新选择。';
        const routeKey = option.provider + String.fromCharCode(0) + option.model;
        if (seen.has(routeKey)) return '模型不能重复。';
        seen.add(routeKey);
      }
      if (mode === 'assign') {
        const lines = prompt.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
        if (lines.length === 0) return '请输入任务内容。';
        if (lines.length > 16) return '智能分工最多 16 行任务，当前 ' + lines.length + ' 行。';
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

    function createNav() {
      let current = 'compare';
      const listeners = new Set();
      return {
        get current() { return current; },
        set(view) {
          const next = normalizeView(view);
          if (!next) return false;
          if (next === current) return true;
          current = next;
          for (const listener of [...listeners]) { try { listener(next); } catch (error) { void error; } }
          return true;
        },
        subscribe(listener) {
          listeners.add(listener);
          return () => { listeners.delete(listener); };
        },
      };
    }

    function createRuntime(ctx) {
      const nav = createNav();
      const summaryState = { totalRuns: 0, busyRuns: 0, lastStatus: 'idle', updatedAt: new Date().toISOString() };
      // connection、remote 与 remote:models 的访问权限属于可选子作用域；根插件只有 slots 也不会丢失 iframe。
      const scopes = new Map();
      const availabilityListeners = new Set();
      const notifyAvailability = () => {
        for (const listener of [...availabilityListeners]) { try { listener(); } catch (error) { void error; } }
      };
      const service = (name) => {
        const source = scopes.get(name) || ctx;
        try {
          if (source && typeof source.get === 'function') {
            const value = source.get(name);
            if (value !== undefined) return value;
          }
        } catch (error) { void error; }
        try { return source ? source[name] : undefined; } catch (error) { void error; return undefined; }
      };
      const hasConnection = () => {
        try {
          const connection = service('connection');
          return !!(connection && connection.rpc && typeof connection.rpc.call === 'function');
        } catch (error) { return false; }
      };
      const callHarness = async (method, data, signal) => {
        let rpc = null;
        try {
          const connection = service('connection');
          if (connection && connection.rpc && typeof connection.rpc.call === 'function') rpc = connection.rpc;
        } catch (error) { void error; }
        if (!rpc) {
          const error = new Error('unavailable');
          error.code = 'unavailable';
          throw error;
        }
        const payload = data === undefined ? null : data;
        let result;
        try {
          result = await rpc.call(SETTINGS_CHANNEL, method, payload, signal);
        } catch (error) {
          if (signal && signal.aborted) throw error;
          const code = errorCodeOf(error) || 'unavailable';
          const wrapped = new Error(code);
          wrapped.code = code;
          throw wrapped;
        }
        if (!result || result.ok !== true) {
          const code = result && result.error && typeof result.error.code === 'string' ? result.error.code : 'unavailable';
          const error = new Error(code);
          error.code = code;
          throw error;
        }
        return result.value;
      };
      const catalogService = () => {
        try {
          const models = service('remote:models') || service('remote')?.models;
          return typeof models?.catalog === 'function' ? models : null;
        } catch { return null; }
      };
      const fetchCatalog = async () => {
        const models = catalogService();
        if (!models) return null;
        const response = await models.catalog();
        if (response && response.ok === false) {
          const code = response.error && typeof response.error.code === 'string' ? response.error.code : 'unavailable';
          const error = new Error(code);
          error.code = code;
          throw error;
        }
        if (response && response.ok === true) return response.value || null;
        return response || null;
      };
      let panelPromise = null;
      const loadPanel = () => {
        if (panelPromise) return panelPromise;
        if (typeof fetch !== 'function') return Promise.reject(new Error('fetch-unavailable'));
        panelPromise = fetch(TAB.route, { credentials: 'same-origin' })
          .then((response) => (response.ok ? response.json() : Promise.reject(new Error('HTTP ' + response.status))))
          .then((payload) => {
            const src = (payload && (payload.url || payload.standalone)) || null;
            if (!src) panelPromise = null;
            return src;
          })
          .catch((error) => { panelPromise = null; throw error; });
        return panelPromise;
      };
      const open = (view) => {
        const next = normalizeView(view);
        if (!next) return false;
        const layout = service('layout');
        if (layout && typeof layout.selectPanel === 'function') {
          try { layout.selectPanel(TAB.key); } catch (error) { void error; }
        }
        return nav.set(next);
      };
      const updateSummary = (patch) => {
        if (!patch || typeof patch !== 'object') return;
        for (const key of ['totalRuns', 'busyRuns', 'lastStatus', 'updatedAt']) {
          if (patch[key] !== undefined) summaryState[key] = patch[key];
        }
      };
      const summary = () => ({
        headline: TITLE,
        view: nav.current,
        totalRuns: summaryState.totalRuns,
        busyRuns: summaryState.busyRuns,
        lastStatus: summaryState.lastStatus,
        updatedAt: summaryState.updatedAt,
      });
      const attach = (names, scope) => {
        if (!scope) return;
        for (const name of names) scopes.set(name, scope);
        notifyAvailability();
      };
      const detach = (names, scope) => {
        for (const name of names) if (scopes.get(name) === scope) scopes.delete(name);
        notifyAvailability();
      };
      const onAvailability = (listener) => {
        availabilityListeners.add(listener);
        return () => { availabilityListeners.delete(listener); };
      };
      return { nav, service, hasConnection, catalogService, callHarness, fetchCatalog, loadPanel, open, updateSummary, summary, attach, detach, onAvailability };
    }

    // 一排节点收束成一条线：提案 → 审查 → 裁决。
    function CascadeIcon() {
      const svg = (...children) => h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' }, ...children);
      const stroke = { stroke: 'currentColor', strokeWidth: 1.5 };
      return svg(
        h('rect', { x: 2.5, y: 3.5, width: 5, height: 5, rx: 1.2, ...stroke }),
        h('rect', { x: 9.5, y: 3.5, width: 5, height: 5, rx: 1.2, ...stroke }),
        h('rect', { x: 16.5, y: 3.5, width: 5, height: 5, rx: 1.2, ...stroke }),
        h('path', { d: 'M5 10.5v4.3h14v-4.3M12 14.8v4.4M9.6 19.2h4.8', ...stroke, strokeWidth: 1.4 }),
      );
    }

    function CollaborationCenter({ runtime, notify }) {
      const [view, setView] = React.useState(runtime.nav.current);
      const [focusTab, setFocusTab] = React.useState(runtime.nav.current);
      const tabButtons = React.useRef(new Map());
      const onTabKey = (event, id) => {
        const index = VIEWS.findIndex((item) => item.id === id);
        const next = {
          ArrowLeft: (index + VIEWS.length - 1) % VIEWS.length,
          ArrowRight: (index + 1) % VIEWS.length, Home: 0, End: VIEWS.length - 1,
        }[event.key];
        if (typeof next !== 'number') return;
        event.preventDefault();
        const target = VIEWS[next].id;
        setFocusTab(target);
        tabButtons.current.get(target)?.focus();
      };
      const [, refreshAvailability] = React.useState(0);
      React.useEffect(() => runtime.nav.subscribe((next) => { setView(next); setFocusTab(next); }), [runtime]);
      React.useEffect(() => runtime.onAvailability(() => refreshAvailability((value) => value + 1)), [runtime]);
      const current = VIEW_BY_ID[normalizeView(view) || 'compare'];
      const connected = runtime.hasConnection();
      return h('div', { className: 'dsh-collab', 'data-collaboration-view': current.id, 'data-panel-frame': current.kind === 'panel' ? '' : undefined },
        h('div', { className: 'dsh-collab__wrap' },
          h('header', { className: 'dsh-collab__header' },
            h('div', { className: 'dsh-collab__heading' },
              h('h1', { className: 'dsh-collab__title' }, TITLE),
              h('p', { className: 'dsh-collab__note' }, '同题对比、按规则分工与接力复核调用 Harness 子代理；协同推演、模型评测与历史打开原 Cascade 控制台。')),
            connected ? null : h('span', { className: 'dsh-collab__note', role: 'status' }, '未连接宿主')),
          h('nav', { role: 'tablist', 'aria-label': '多模型协作入口', className: 'dsh-collab__tabs' },
            VIEWS.map((item) => h('button', {
              key: item.id, type: 'button', role: 'tab', id: 'collab-tab-' + item.id,
              'aria-selected': current.id === item.id, 'aria-controls': 'collab-panel-' + item.id,
              'data-view': item.id, className: 'dsh-collab__tab', tabIndex: focusTab === item.id ? 0 : -1,
              ref: (node) => { if (node) tabButtons.current.set(item.id, node); else tabButtons.current.delete(item.id); },
              onKeyDown: (event) => onTabKey(event, item.id),
              onClick: () => { runtime.nav.set(item.id); },
            }, item.label))),
          h('section', { role: 'tabpanel', id: 'collab-panel-' + current.id, 'aria-labelledby': 'collab-tab-' + current.id, className: 'dsh-collab__panel', tabIndex: 0 },
            current.kind === 'collab'
              ? h(CollaborationTools, { mode: current.id, runtime, notify })
              : h(PanelFrame, { key: current.id, view: current, runtime, notify }))));
    }

    function Loading({ list = false, label }) {
      return h('div', { className: list ? 'dsh-collab__skeleton' : 'dsh-collab__loading', role: 'status', 'aria-label': label },
        list ? ['first', 'second', 'third'].map((line) => h('span', { key: line, 'aria-hidden': true })) : h('span', { 'aria-hidden': true }));
    }

    function PanelFrame({ view, runtime, notify }) {
      const [state, setState] = React.useState({ phase: 'loading', src: null });
      const [attempt, setAttempt] = React.useState(0);
      const iframe = React.useRef(null);
      const postTheme = () => {
        const node = iframe.current;
        if (!node?.contentWindow) return;
        const origin = new URL(node.src, window.location.href).origin;
        if (origin !== window.location.origin) return;
        const style = window.getComputedStyle(node);
        const tokens = Object.fromEntries(PANEL_TOKENS.map((key) => [key, style.getPropertyValue(key).trim()]).filter(([, value]) => value));
        const scheme = style.colorScheme.includes('dark') && !style.colorScheme.includes('light') ? 'dark' : 'light';
        node.contentWindow.postMessage({ channel: PANEL_MESSAGE, type: 'theme', scheme, tokens, toast: notify() }, origin);
      };
      React.useEffect(() => {
        if (!state.src || typeof window === 'undefined' || typeof window.addEventListener !== 'function' || !iframe.current) return;
        const receive = (event) => {
          if (event.source !== iframe.current?.contentWindow || event.origin !== window.location.origin ||
              event.data?.channel !== PANEL_MESSAGE) return;
          if (event.data.type === 'ready') postTheme();
          if (event.data.type === 'notice' && typeof event.data.text === 'string') {
            notify(event.data.text.slice(0, 200), event.data.success === true ? 'success' : undefined);
          }
        };
        window.addEventListener('message', receive);
        const observer = typeof MutationObserver === 'function' ? new MutationObserver(postTheme) : null;
        observer?.observe(document.documentElement, { attributes: true });
        observer?.observe(document.body, { attributes: true });
        postTheme();
        return () => { window.removeEventListener('message', receive); observer?.disconnect(); };
      }, [state.src]);
      React.useEffect(() => {
        let alive = true;
        setState({ phase: 'loading', src: null });
        runtime.loadPanel().then((src) => {
          if (!alive) return;
          setState(src ? { phase: 'ready', src: withPanelRoute(src, view.route) } : { phase: 'idle', src: null });
        }, () => {
          if (alive) setState({ phase: 'error', src: null });
        });
        return () => { alive = false; };
      }, [view.id, runtime, attempt]);
      if (state.phase === 'ready') return h('iframe', { src: state.src, title: view.label, className: 'dsh-collab__frame', ref: iframe, onLoad: postTheme });
      if (state.phase === 'loading') return h(Loading, { label: '正在打开控制台' });
      const copy = state.phase === 'idle' ? '控制台尚未启动，请启动插件面板后重试' : '无法打开控制台，请重试';
      return h('div', { className: 'dsh-collab__panel-message' },
        h('p', { className: 'dsh-collab__error', role: 'alert' }, copy),
        h('button', { type: 'button', className: 'dsh-collab__button', onClick: () => setAttempt((value) => value + 1) }, '重试'));
    }

    function CollaborationTools({ mode, runtime, notify }) {
      const connected = runtime.hasConnection();
      const catalogService = runtime.catalogService();
      const [tasks, setTasks] = React.useState([]);
      const [overviewLoading, setOverviewLoading] = React.useState(connected);
      const [overviewError, setOverviewError] = React.useState('');
      const [doc, setDoc] = React.useState(null);
      const [catalog, setCatalog] = React.useState(null);
      const [modelsLoading, setModelsLoading] = React.useState(connected);
      const [modelsError, setModelsError] = React.useState('');
      const [sessionId, setSessionId] = React.useState('');
      const [selected, setSelected] = React.useState([]);
      const [roles, setRoles] = React.useState({});
      const [prompt, setPrompt] = React.useState('');
      const [pending, setPending] = React.useState(false);
      const [cancelling, setCancelling] = React.useState(false);
      const runMode = React.useRef(mode);
      const [runError, setRunError] = React.useState('');
      const [feedback, setFeedback] = React.useState('');
      const [results, setResults] = React.useState([]);
      const [resultMode, setResultMode] = React.useState(mode);
      const alive = React.useRef(true);
      const active = React.useRef(null);
      const busyRef = React.useRef(false);
      const docRef = React.useRef(null);
      const catalogRef = React.useRef(null);
      const overviewRead = React.useRef(0);
      const modelsRead = React.useRef(0);

      const refreshOverview = async () => {
        if (!alive.current || busyRef.current || !runtime.hasConnection()) return;
        const read = ++overviewRead.current;
        const current = () => alive.current && read === overviewRead.current;
        setOverviewLoading(true);
        setOverviewError('');
        try {
          const snapshot = await runtime.callHarness('overview', {});
          if (!current()) return;
          const rows = safeArray(snapshot && snapshot.tasks).filter(isTaskRow);
          setTasks(rows);
          runtime.updateSummary({ totalRuns: rows.length, busyRuns: rows.filter((row) => row.busy).length, updatedAt: new Date().toISOString() });
          setSessionId((previous) => (previous && !rows.some((row) => row.sessionId === previous) ? '' : previous));
        } catch (error) {
          if (current()) setOverviewError(describeRpcError(error));
        } finally {
          if (current()) setOverviewLoading(false);
        }
      };

      const refreshModels = async () => {
        if (!alive.current || busyRef.current || !runtime.hasConnection()) return;
        const read = ++modelsRead.current;
        setModelsLoading(true);
        setModelsError('');
        const [loaded, catalogResult] = await Promise.allSettled([runtime.callHarness('load'), runtime.fetchCatalog()]);
        if (!alive.current || read !== modelsRead.current) return;
        if (loaded.status === 'fulfilled' && loaded.value) { docRef.current = loaded.value; setDoc(loaded.value); }
        if (catalogResult.status === 'fulfilled' && catalogResult.value) { catalogRef.current = catalogResult.value; setCatalog(catalogResult.value); }
        const nextOptions = mergeModelOptions(docRef.current, catalogRef.current);
        setSelected((previous) => previous.filter((key) => nextOptions.some((option) => option.key === key)));
        if (loaded.status === 'rejected' || catalogResult.status === 'rejected') setModelsError('部分模型读取失败，请刷新后重试');
        setModelsLoading(false);
      };

      React.useEffect(() => {
        alive.current = true;
        if (connected) void refreshOverview();
        return () => {
          alive.current = false;
          overviewRead.current++;
          modelsRead.current++;
          active.current?.abort();
        };
      }, [connected, runtime]);
      React.useEffect(() => {
        if (connected) void refreshModels();
      }, [connected, catalogService, runtime]);
      React.useEffect(() => {
        if (runMode.current !== mode && active.current) {
          setCancelling(true);
          active.current.abort();
        }
      }, [mode]);

      const toggleModel = (key, checked) => {
        if (busyRef.current) return;
        setSelected((previous) => {
          if (checked) {
            if (previous.includes(key) || previous.length >= 4) return previous;
            return [...previous, key];
          }
          return previous.filter((item) => item !== key);
        });
      };
      const changeRole = (key, value) => {
        if (busyRef.current) return;
        setRoles((previous) => {
          const next = { ...previous };
          if (value) next[key] = value; else delete next[key];
          return next;
        });
      };
      const cancelRun = () => {
        if (active.current && !active.current.signal.aborted) { setCancelling(true); active.current.abort(); }
      };
      const refreshAll = () => {
        if (busyRef.current) return;
        void refreshOverview();
        void refreshModels();
      };

      const runCollaboration = async () => {
        if (busyRef.current || active.current || overviewLoading || modelsLoading || !runtime.hasConnection()) return;
        const optionsNow = mergeModelOptions(docRef.current, catalogRef.current);
        let payload;
        try {
          payload = buildCollaboratePayload({ mode, sessionId, prompt, selected, options: optionsNow, roles });
        } catch (error) {
          setRunError(error && error.userMessage ? error.userMessage : describeRpcError(error));
          return;
        }
        const controller = new AbortController();
        active.current = controller;
        runMode.current = mode;
        busyRef.current = true;
        setPending(true);
        setRunError('');
        setFeedback('');
        runtime.updateSummary({ lastStatus: 'running', updatedAt: new Date().toISOString() });
        try {
          const value = await runtime.callHarness('collaborate', payload, controller.signal);
          if (controller.signal.aborted) {
            if (alive.current) setFeedback('已取消');
            runtime.updateSummary({ lastStatus: 'cancelled', updatedAt: new Date().toISOString() });
            return;
          }
          if (!alive.current) return;
          const rows = Array.isArray(value) ? value : [];
          setResults(rows);
          setResultMode(mode);
          const allDone = rows.length > 0 && rows.every((row) => row && row.status === 'completed');
          const outcome = rows.length > 0 ? '协作已结束，返回 ' + rows.length + ' 条结果' : '协作已结束，暂无结果';
          if (!notify(outcome, allDone ? 'success' : undefined) || rows.length === 0) setFeedback(outcome);
          runtime.updateSummary({ lastStatus: rows.length === 0 ? 'empty' : (allDone ? 'completed' : 'attention'), updatedAt: new Date().toISOString() });
        } catch (error) {
          if (controller.signal.aborted) {
            if (alive.current) setFeedback('已取消');
            runtime.updateSummary({ lastStatus: 'cancelled', updatedAt: new Date().toISOString() });
            return;
          }
          if (!alive.current) return;
          const message = describeRpcError(error);
          setRunError({ message, announced: notify(message) });
          runtime.updateSummary({ lastStatus: 'error', updatedAt: new Date().toISOString() });
        } finally {
          if (active.current === controller) active.current = null;
          busyRef.current = false;
          if (alive.current) { setPending(false); setCancelling(false); }
        }
      };

      const options = mergeModelOptions(doc, catalog);
      const optionByKey = new Map();
      for (const option of options) optionByKey.set(option.key, option);
      const validSelected = selected.filter((key) => optionByKey.has(key));
      const problem = validateDraft({ mode, sessionId, prompt, selected, options, roles });
      const canRun = connected && !pending && !overviewLoading && !modelsLoading && problem === '';
      const copy = MODE_TEXT[mode];
      const runLabel = RUN_LABELS[mode];
      const placeholder = mode === 'compare' ? '输入要对比的问题' : mode === 'assign' ? '每行一个任务，例如：[代码] 实现登录校验' : '输入要依次复核的任务';

      if (!connected) {
        return h('div', { className: 'dsh-collab__stack' },
          h('div', { className: 'dsh-collab__heading' }, h('h2', { className: 'dsh-collab__section-title' }, copy.title), h('p', { className: 'dsh-collab__note' }, copy.description)),
          h('p', { role: 'status', className: 'dsh-collab__warn' }, '未连接宿主，协同推演、模型评测与历史仍可尝试打开'));
      }

      return h('div', { className: 'dsh-collab__stack' },
        h('div', { className: 'dsh-collab__heading' },
          h('h2', { className: 'dsh-collab__section-title' }, copy.title),
          h('p', { className: 'dsh-collab__note' }, copy.description),
          h('p', { className: 'dsh-collab__note' }, copy.hint)),
        h('section', { 'aria-label': '目标会话', className: 'dsh-collab__card' },
          h('div', { className: 'dsh-collab__row dsh-collab__session-row' },
            h('label', { className: 'dsh-collab__field' }, '目标会话',
              h('select', {
                'aria-label': '目标会话', value: sessionId, className: 'dsh-collab__select',
                disabled: pending || overviewLoading || tasks.length === 0, 'aria-invalid': overviewError ? true : undefined,
                onChange: (event) => setSessionId(event.target.value),
              },
                h('option', { value: '' }, overviewLoading ? '正在读取会话…' : '请选择目标会话'),
                tasks.map((task) => h('option', { key: task.sessionId, value: task.sessionId }, taskLabel(task))))),
            h('button', { type: 'button', className: 'dsh-collab__button', disabled: pending || overviewLoading || modelsLoading, onClick: refreshAll },
              overviewLoading || modelsLoading ? '刷新中…' : '刷新模型与会话')),
          h('p', { className: 'dsh-collab__note' }, '请选择一个可用会话，当前聊天不会自动选中'),
          overviewLoading && tasks.length === 0 ? h(Loading, { list: true, label: '正在读取会话' }) : null,
          overviewError ? h('p', { role: 'alert', className: 'dsh-collab__error' }, overviewError) : null,
          (!overviewLoading && !overviewError && tasks.length === 0) ? h('p', { role: 'status', className: 'dsh-collab__note' }, '暂无可选会话，请在会话中使用一次模型后刷新') : null),
        h('fieldset', { className: 'dsh-collab__card' },
          h('legend', { className: 'dsh-collab__legend' }, '模型（选择 2–4 个，按勾选顺序执行）'),
          modelsLoading && options.length === 0 ? h(Loading, { list: true, label: '正在读取模型' }) : null,
          !catalogService && !modelsLoading ? h('p', { className: 'dsh-collab__note' }, '原生模型目录暂不可用，仍可使用已加载的模型') : null,
          modelsError ? h('p', { role: 'alert', className: 'dsh-collab__error' }, modelsError) : null,
          (!modelsLoading && options.length === 0) ? h('p', { className: 'dsh-collab__note' }, '没有可用模型。原生引擎模型来自模型目录，外部引擎模型来自 Harness 配置。') : null,
          options.length > 0 ? h('div', { className: 'dsh-collab__models' },
            options.map((option) => {
              const index = selected.indexOf(option.key);
              const checked = index >= 0;
              return h('div', { key: option.key, className: 'dsh-collab__row dsh-collab__model' },
                h('label', { className: 'dsh-collab__model' },
                  h('input', {
                    type: 'checkbox', checked, 'aria-label': option.label,
                    disabled: pending || (!checked && selected.length >= 4),
                    onChange: (event) => toggleModel(option.key, Boolean(event.target.checked)),
                  }),
                  checked ? h('span', { className: 'dsh-collab__order' }, '#' + (index + 1)) : null,
                  h('span', { className: 'dsh-collab__model-label' }, option.label)),
                mode === 'assign' && checked ? h('select', {
                  'aria-label': option.label + ' 的任务类型', value: roles[option.key] || '', className: 'dsh-collab__select', disabled: pending,
                  onChange: (event) => changeRole(option.key, event.target.value),
                },
                  h('option', { value: '' }, '不限'),
                  TASK_TYPES.map((type) => h('option', { key: type, value: type }, TASK_TYPE_LABELS[type]))) : null);
            })) : null,
          h('p', { className: 'dsh-collab__note' },
            validSelected.length === 0
              ? '已选 0/4：尚未选择模型，至少选择 2 个。'
              : '已选 ' + validSelected.length + '/4（按勾选顺序）：' + validSelected.map((key, index) => (index + 1) + '. ' + optionByKey.get(key).label).join('；'))),
        h('label', { className: 'dsh-collab__field' }, '任务内容',
          h('textarea', {
            'aria-label': '任务内容', rows: mode === 'assign' ? 5 : 4, value: prompt, className: 'dsh-collab__textarea',
            maxLength: 12000, placeholder, disabled: pending,
            onChange: (event) => setPrompt(event.target.value),
          })),
        h('p', { className: 'dsh-collab__note' }, mode === 'assign' ? '每行一个任务，最多 16 行；行首可写任务类型标签。' : '最多 12000 字。'),
        (problem && !pending) ? h('p', { className: 'dsh-collab__warn', 'data-role': 'validation' }, problem) : null,
        h('div', { className: 'dsh-collab__row' },
          h('button', { type: 'button', 'aria-label': runLabel, 'aria-busy': pending, className: 'dsh-collab__button dsh-collab__button--primary', disabled: !canRun, onClick: () => { void runCollaboration(); } },
            pending ? (cancelling ? '正在取消…' : '协作中…') : runLabel),
          pending ? h('button', { type: 'button', className: 'dsh-collab__button', disabled: cancelling, onClick: cancelRun }, '取消协作') : null,
          pending ? h('span', { className: 'dsh-collab__note' }, '正在等待模型返回；切换到其他页签或离开本页会取消本次协作。') : null),
        runError ? h('p', { role: runError.announced ? undefined : 'alert', className: 'dsh-collab__error' }, runError.message) : null,
        feedback ? h('p', { role: 'status', className: 'dsh-collab__note' }, feedback) : null,
        results.length > 0 ? h('section', { 'aria-label': '协作结果', className: 'dsh-collab__card' },
          h('h3', { className: 'dsh-collab__section-title' }, '结果 · ' + (VIEW_BY_ID[resultMode] ? VIEW_BY_ID[resultMode].label : resultMode)),
          h('div', { className: 'dsh-collab__stack' },
            results.map((row, index) => h('article', { key: index, className: 'dsh-collab__result' },
              h('strong', null, (row && row.model ? row.model : '未知模型') + ' · ' + statusLabel(row && row.status) + (row && row.provider ? ' (' + row.provider + ')' : '')),
              resultMode === 'assign' && row && row.task ? h('p', { className: 'dsh-collab__note' }, row.task) : null,
              h('pre', { className: 'dsh-collab__pre' }, String(row && row.text !== undefined ? row.text : '')))))) : null);
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const slots = ctx === null || ctx === undefined ? undefined : ctx.slots;
        if (slots === null || slots === undefined) return;
        if (typeof slots.inject !== 'function' || typeof slots.register !== 'function') return;
        const runtime = createRuntime(ctx);
        for (const names of [['connection'], ['remote', 'remote:models']]) {
          try {
            ctx.inject?.(names, (scope) => {
              runtime.attach(names, scope);
              return () => runtime.detach(names, scope);
            });
          } catch { /* Optional services may be absent from the host. */ }
        }
        let notify = () => false;
        if (HostToast) {
          try {
            slots.inject('shell.overlay', () => {
              let notice = null;
              let serial = 0;
              const listeners = new Set();
              const publish = (next) => {
                notice = next;
                for (const listener of listeners) listener(next);
              };
              function CollaborationToast() {
                const [current, setCurrent] = React.useState(() => notice);
                React.useEffect(() => {
                  listeners.add(setCurrent);
                  setCurrent(notice);
                  return () => { listeners.delete(setCurrent); };
                }, []);
                return current ? h(HostToast, {
                  key: current.id, text: current.text, tone: current.tone,
                  onDone: () => { if (notice === current) publish(null); },
                }) : null;
              }
              const dispose = slots.register({ name: 'shell.overlay', id: 'cascade.collaboration-toast' }, CollaborationToast);
              notify = (text, tone) => { if (typeof text === 'string') publish({ id: ++serial, text, tone }); return true; };
              return () => { notify = () => false; dispose?.(); };
            });
          } catch { /* Other carriers may not expose the overlay slot. */ }
        }
        const navigation = { open: (view) => runtime.open(view) };
        try {
          if (typeof ctx.provide === 'function' && runtime.service('collaborationNavigation') === undefined) ctx.provide('collaborationNavigation', navigation);
        } catch (error) { void error; }
        try {
          if (typeof ctx.inject === 'function') {
            ctx.inject(['dshWorkbenchSummaries'], (scope) => {
              const store = (scope && scope.dshWorkbenchSummaries) || (scope && typeof scope.get === 'function' ? scope.get('dshWorkbenchSummaries') : undefined);
              if (!store || typeof store.register !== 'function') return undefined;
              const off = store.register('collaboration', () => runtime.summary());
              return () => { if (typeof off === 'function') { try { off(); } catch (error) { void error; } } };
            });
          }
        } catch (error) { void error; }
        // Workbench owns the sidebar entry while present; standalone installs keep this one.
        slots.inject('sidebar.panellist', () => {
          let dispose = null;
          const sync = () => {
            const managed = typeof window !== 'undefined' && window.__DSH_WORKBENCH_ACTIVE__ === true;
            if (managed) {
              if (dispose) { try { dispose(); } catch {} dispose = null; }
            } else if (dispose === null) {
              dispose = slots.register({ name: 'sidebar.panellist', id: TAB.key, order: 40, label: () => TAB.label }, CascadeIcon);
            }
          };
          const onPresence = () => sync();
          if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener('dsh-workbench:presence', onPresence);
          sync();
          return () => {
            if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') window.removeEventListener('dsh-workbench:presence', onPresence);
            if (dispose) { try { dispose(); } catch {} dispose = null; }
          };
        });
        slots.inject('main', function* () {
          function CenterPage(props) { return h(CollaborationCenter, { ...props, runtime, notify: (text, tone) => notify(text, tone) }); }
          yield slots.register({ name: 'main', key: TAB.key }, CenterPage);
        });
      },
      helpers: {
        SETTINGS_CHANNEL, VIEWS, TASK_TYPES, TASK_TYPE_LABELS, keyOf, mergeModelOptions, withPanelRoute,
        errorCodeOf, describeRpcError, validateDraft, buildCollaboratePayload, statusLabel, taskLabel, normalizeView,
      },
    };
  },
});
