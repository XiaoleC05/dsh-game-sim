window.__ModuleLoader__.load({
  id: '@local/dsh-game-sim',
  chunk: 'client.forms.js',
  deps: ['./client.rpc.js', './client.views.js', './client.controls.js'],
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { safeArray, isTaskRow, mergeModelOptions, describeRpcError, validateDraft, buildCollaboratePayload } = require('./client.rpc.js');
    const { MODE_TEXT, RUN_LABELS } = require('./client.views.js');
    const { SessionField, ModelFields, Results, Loading } = require('./client.controls.js');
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
          setRunError({ message: error?.userMessage || describeRpcError(error) });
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
      const validSelected = selected.filter((key) => options.some((option) => option.key === key));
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
        h(SessionField, { sessionId, setSessionId, tasks, pending, overviewLoading, modelsLoading, overviewError, refreshAll }),
        h(ModelFields, { catalogService, modelsLoading, modelsError, options, selected, validSelected, pending, mode, roles, toggleModel, changeRole }),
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
        h(Results, { results, resultMode }));
    }


    return { CollaborationTools, Loading };
  },
});
