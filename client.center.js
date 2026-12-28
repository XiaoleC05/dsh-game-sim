window.__ModuleLoader__.load({
  id: '@local/dsh-game-sim',
  chunk: 'client.center.js',
  deps: ['./client.rpc.js', './client.views.js', './client.forms.js'],
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { withPanelRoute } = require('./client.rpc.js');
    const { TITLE, VIEWS, VIEW_BY_ID, normalizeView, PANEL_TOKENS, PANEL_MESSAGE } = require('./client.views.js');
    const { CollaborationTools, Loading } = require('./client.forms.js');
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

    function PanelFrame({ view, runtime, notify }) {
      const [state, setState] = React.useState({ phase: 'loading', src: null });
      const [attempt, setAttempt] = React.useState(0);
      const iframe = React.useRef(null);
      const postToFrame = (message) => {
        const node = iframe.current;
        if (!node?.contentWindow) return;
        const origin = new URL(node.src, window.location.href).origin;
        if (origin === window.location.origin) node.contentWindow.postMessage({ channel: PANEL_MESSAGE, ...message }, origin);
      };
      const postTheme = () => {
        if (!iframe.current) return;
        const style = window.getComputedStyle(iframe.current);
        const tokens = Object.fromEntries(PANEL_TOKENS.map((key) => [key, style.getPropertyValue(key).trim()]).filter(([, value]) => value));
        const scheme = style.colorScheme.includes('dark') && !style.colorScheme.includes('light') ? 'dark' : 'light';
        postToFrame({ type: 'theme', scheme, tokens, toast: notify() });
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
        const dismiss = () => postToFrame({ type: 'dismiss' });
        const onEscape = (event) => { if (event.key === 'Escape') dismiss(); };
        window.addEventListener('message', receive);
        window.addEventListener('keydown', onEscape);
        window.addEventListener('pointerdown', dismiss, true);
        const observer = typeof MutationObserver === 'function' ? new MutationObserver(postTheme) : null;
        observer?.observe(document.documentElement, { attributes: true });
        observer?.observe(document.body, { attributes: true });
        postTheme();
        return () => {
          window.removeEventListener('message', receive);
          window.removeEventListener('keydown', onEscape);
          window.removeEventListener('pointerdown', dismiss, true);
          observer?.disconnect();
        };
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


    return { CascadeIcon, CollaborationCenter };
  },
});
