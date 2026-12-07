// dsh-game-sim — 浏览器壳（约 60 行）：把本地面板的地址取回来，挂进右侧栏的一个页签。
// 零 node:*、零 @deepseek-ai 静态导入、零构建步骤；数据由面板自身走 HTTP/SSE。
window.__ModuleLoader__.load({
  id: 'dsh-game-sim',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const ROUTE = '/gamesim/panel-url';

    function PanelFrame() {
      const [state, setState] = React.useState({ phase: 'loading', url: null });
      React.useEffect(() => {
        let alive = true;
        fetch(ROUTE, { credentials: 'same-origin' })
          .then((response) => (response.ok ? response.json() : Promise.reject(new Error('HTTP ' + response.status))))
          .then((payload) => {
            if (!alive) return;
            // 优先同源 /gamesim/panel；只有宿主没挂路由时才用独立端口。
            const src = (payload && payload.url) || (payload && payload.standalone) || null;
            setState(src ? { phase: 'ready', url: src } : { phase: 'idle', url: null });
          })
          .catch(() => {
            if (alive) setState({ phase: 'error', url: null });
          });
        return () => {
          alive = false;
        };
      }, []);

      if (state.phase === 'ready') {
        return h('iframe', {
          src: state.url,
          title: '博弈推演',
          style: { border: '0', width: '100%', height: '100%', minHeight: '480px', background: 'transparent' },
        });
      }
      const copy = {
        loading: '正在连接本地面板…',
        idle: '面板未启动：在终端执行 node bin/gamesim.js panel 后刷新',
        error: '拿不到面板地址，先跑一次 /sim 让宿主插件启动面板',
      }[state.phase];
      return h('div', { style: { padding: '16px', fontSize: '13px', opacity: 0.75 } }, copy);
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('sidebar.right.pane.tab', () =>
          ctx.slots.register({ name: 'sidebar.right.pane.tab', id: 'gamesim', order: 40 }, PanelFrame),
        );
      },
    };
  },
});
