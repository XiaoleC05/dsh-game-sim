// dsh-game-sim — 浏览器壳：右侧栏两个页签（博弈推演 / 协同推演），内容同源 iframe，零构建。
window.__ModuleLoader__.load({
  id: '@local/dsh-game-sim',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const svg = (...children) =>
      h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' }, ...children);
    const S = { stroke: 'currentColor', strokeWidth: 1.5 };
    const FRAME = { border: '0', display: 'block', width: '100%', height: '100%', minHeight: '520px' };
    // 三个节点连成环：博弈推演里的互相牵连。
    function GameIcon() {
      return svg(
        h('circle', { cx: 12, cy: 5, r: 2.3, ...S }),
        h('circle', { cx: 5.5, cy: 17.5, r: 2.3, ...S }),
        h('circle', { cx: 18.5, cy: 17.5, r: 2.3, ...S }),
        h('path', { d: 'M10.6 7.1 6.6 15.4M13.4 7.1 17.4 15.4M7.8 17.5h8.4', ...S, strokeWidth: 1.4 }),
      );
    }
    // 一排节点收束成一条线：提案 → 审查 → 裁决。
    function CascadeIcon() {
      return svg(
        h('rect', { x: 2.5, y: 3.5, width: 5, height: 5, rx: 1.2, ...S }),
        h('rect', { x: 9.5, y: 3.5, width: 5, height: 5, rx: 1.2, ...S }),
        h('rect', { x: 16.5, y: 3.5, width: 5, height: 5, rx: 1.2, ...S }),
        h('path', { d: 'M5 10.5v4.3h14v-4.3M12 14.8v4.4M9.6 19.2h4.8', ...S, strokeWidth: 1.4 }),
      );
    }

    const TABS = [
      { key: 'gamesim', label: '博弈推演', route: '/gamesim/panel-url', icon: GameIcon, bin: 'bin/gamesim.js' },
      { key: 'cascade', label: '协同推演', route: '/cascade/panel-url', icon: CascadeIcon, bin: 'bin/cascade.js' },
    ];
    function makePage(tab) {
      return function PanelPage() {
        const [state, setState] = React.useState({ phase: 'loading', src: null });
        React.useEffect(() => {
          let alive = true;
          fetch(tab.route, { credentials: 'same-origin' })
            .then((response) => (response.ok ? response.json() : Promise.reject(new Error('HTTP ' + response.status))))
            .then((payload) => {
              // 优先同源相对路径；宿主没挂路由时才用独立端口。
              const src = (payload && payload.url) || (payload && payload.standalone) || null;
              if (alive) setState(src ? { phase: 'ready', src } : { phase: 'idle', src: null });
            })
            .catch(() => {
              if (alive) setState({ phase: 'error', src: null });
            });
          return () => {
            alive = false;
          };
        }, []);
        if (state.phase === 'ready') return h('iframe', { src: state.src, title: tab.label, style: FRAME });
        const copy = {
          loading: '正在连接面板…',
          idle: '面板未启动：在终端执行 node ' + tab.bin + ' panel 后重开本页',
          error: '拿不到面板地址，先跑一次该功能入口让宿主插件启动面板',
        }[state.phase];
        return h('div', { style: { padding: '16px', fontSize: '13px', opacity: 0.75 } }, copy);
      };
    }
    return {
      inject: ['slots'],
      apply(ctx) {
        const slots = ctx === null || ctx === undefined ? undefined : ctx.slots;
        if (slots === null || slots === undefined) return;
        if (typeof slots.inject !== 'function' || typeof slots.register !== 'function') return;
        TABS.forEach((tab, index) => {
          slots.inject('sidebar.panellist', () =>
            slots.register({ name: 'sidebar.panellist', id: tab.key, order: 40 + index, label: () => tab.label }, tab.icon),
          );
          slots.inject('main', function* () {
            yield slots.register({ name: 'main', key: tab.key }, makePage(tab));
          });
        });
      },
    };
  },
});
