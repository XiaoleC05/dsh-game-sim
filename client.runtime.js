window.__ModuleLoader__.load({
  id: '@local/dsh-game-sim',
  chunk: 'client.runtime.js',
  deps: ['./client.rpc.js', './client.views.js'],
  factory(require) {
    const { SETTINGS_CHANNEL, errorCodeOf } = require('./client.rpc.js');
    const { TITLE, TAB, normalizeView } = require('./client.views.js');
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


    return { createRuntime };
  },
});
