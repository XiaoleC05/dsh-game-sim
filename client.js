// dsh-game-sim — 浏览器壳：在右侧栏注册「博弈推演」图标与整页，页面内容是同源 /gamesim/panel。
// 槽位契约与 dsh-confluence 一致：sidebar.panellist 出图标，main 出内容（key 与 id 同名）。
// 零 node:*、零 @deepseek-ai 静态导入、零构建步骤；数据由面板自身走 HTTP/SSE。
window.__ModuleLoader__.load({
  id: '@local/dsh-game-sim',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const ROUTE = '/gamesim/panel-url';
    const KEY = 'gamesim';
    const LABEL = '博弈推演';

    /** 三个节点连成一个环：推演里的互相牵连。 */
    function PanelIcon() {
      return h(
        'svg',
        { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
        h('circle', { cx: 12, cy: 5, r: 2.3, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('circle', { cx: 5.5, cy: 17.5, r: 2.3, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('circle', { cx: 18.5, cy: 17.5, r: 2.3, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('path', { d: 'M10.6 7.1 6.6 15.4M13.4 7.1 17.4 15.4M7.8 17.5h8.4', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
      );
    }

    function PanelPage() {
      const [state, setState] = React.useState({ phase: 'loading', src: null });
      React.useEffect(() => {
        let alive = true;
        fetch(ROUTE, { credentials: 'same-origin' })
          .then((response) => (response.ok ? response.json() : Promise.reject(new Error('HTTP ' + response.status))))
          .then((payload) => {
            if (!alive) return;
            // 优先同源 /gamesim/panel；只有宿主没挂路由时才用独立端口。
            const src = (payload && payload.url) || (payload && payload.standalone) || null;
            setState(src ? { phase: 'ready', src } : { phase: 'idle', src: null });
          })
          .catch(() => {
            if (alive) setState({ phase: 'error', src: null });
          });
        return () => {
          alive = false;
        };
      }, []);

      if (state.phase === 'ready') {
        return h('iframe', {
          src: state.src,
          title: LABEL,
          style: { border: '0', display: 'block', width: '100%', height: '100%', minHeight: '520px', background: 'transparent' },
        });
      }
      const copy = {
        loading: '正在连接面板…',
        idle: '面板未启动：在终端执行 node bin/gamesim.js panel 后重开本页',
        error: '拿不到面板地址，先跑一次 /sim 让宿主插件启动面板',
      }[state.phase];
      return h('div', { style: { padding: '16px', fontSize: '13px', opacity: 0.75 } }, copy);
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const slots = ctx === null || ctx === undefined ? undefined : ctx.slots;
        if (slots === null || slots === undefined) return;
        if (typeof slots.inject !== 'function' || typeof slots.register !== 'function') return;
        slots.inject('sidebar.panellist', () =>
          slots.register({ name: 'sidebar.panellist', id: KEY, order: 40, label: () => LABEL }, PanelIcon),
        );
        slots.inject('main', function* () {
          yield slots.register({ name: 'main', key: KEY }, PanelPage);
        });
      },
    };
  },
});