// Browser entry. The host loads these package-local scripts without a build step.
window.__ModuleLoader__.load({
  id: '@local/dsh-game-sim',
  deps: ['./client.styles.js', './client.views.js', './client.rpc.js', './client.runtime.js', './client.center.js'],
  factory(require) {
    require('./client.styles.js');
    const React = require('react');
    const h = React.createElement;
    let HostToast;
    try { HostToast = require('@deepseek-ai/dsh-client-ui-primitives').Toast; } catch { /* Optional host presentation. */ }
    const { TAB, VIEWS, TASK_TYPES, TASK_TYPE_LABELS, normalizeView } = require('./client.views.js');
    const { SETTINGS_CHANNEL, keyOf, mergeModelOptions, withPanelRoute, errorCodeOf, describeRpcError, validateDraft, buildCollaboratePayload, statusLabel, taskLabel } = require('./client.rpc.js');
    const { createRuntime } = require('./client.runtime.js');
    const { CascadeIcon, CollaborationCenter } = require('./client.center.js');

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
          yield slots.register({ name: 'main', key: TAB.key, inject: () => ({ runtime, notify: (text, tone) => notify(text, tone) }) }, CollaborationCenter);
        });
      },
      helpers: {
        SETTINGS_CHANNEL, VIEWS, TASK_TYPES, TASK_TYPE_LABELS, keyOf, mergeModelOptions, withPanelRoute,
        errorCodeOf, describeRpcError, validateDraft, buildCollaboratePayload, statusLabel, taskLabel, normalizeView,
      },
    };
  },
});
