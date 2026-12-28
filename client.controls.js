window.__ModuleLoader__.load({
  id: '@local/dsh-game-sim',
  chunk: 'client.controls.js',
  deps: ['./client.rpc.js', './client.views.js'],
  factory(require) {
    const { createElement: h } = require('react');
    const { taskLabel, statusLabel } = require('./client.rpc.js');
    const { VIEW_BY_ID, TASK_TYPES, TASK_TYPE_LABELS } = require('./client.views.js');
    function Loading({ list = false, label }) {
      return h('div', { className: list ? 'dsh-collab__skeleton' : 'dsh-collab__loading', role: 'status', 'aria-label': label },
        list ? ['first', 'second', 'third'].map((line) => h('span', { key: line, 'aria-hidden': true })) : h('span', { 'aria-hidden': true }));
    }

    function SessionField({ sessionId, setSessionId, tasks, pending, overviewLoading, modelsLoading, overviewError, refreshAll }) {
      return h('section', { 'aria-label': '目标会话', className: 'dsh-collab__card' },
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
          (!overviewLoading && !overviewError && tasks.length === 0) ? h('p', { role: 'status', className: 'dsh-collab__note' }, '暂无可选会话，请在会话中使用一次模型后刷新') : null);
    }

    function ModelFields({ catalogService, modelsLoading, modelsError, options, selected, validSelected, pending, mode, roles, toggleModel, changeRole }) {
      return h('fieldset', { className: 'dsh-collab__card' },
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
              ? '已选 0/4，至少选择 2 个模型'
              : '已选 ' + validSelected.length + '/4，序号表示执行顺序'));
    }

    function Results({ results, resultMode }) {
      if (results.length === 0) return null;
      return h('section', { 'aria-label': '协作结果', className: 'dsh-collab__card' },
          h('h3', { className: 'dsh-collab__section-title' }, '结果 · ' + (VIEW_BY_ID[resultMode] ? VIEW_BY_ID[resultMode].label : resultMode)),
          h('div', { className: 'dsh-collab__stack' },
            results.map((row, index) => h('article', { key: index, className: 'dsh-collab__result' },
              h('strong', null, (row && row.model ? row.model : '未知模型') + ' · ' + statusLabel(row && row.status) + (row && row.provider ? ' (' + row.provider + ')' : '')),
              resultMode === 'assign' && row && row.task ? h('p', { className: 'dsh-collab__note' }, row.task) : null,
              h('pre', { className: 'dsh-collab__pre' }, String(row && row.text !== undefined ? row.text : ''))))));
    }

    return { SessionField, ModelFields, Results, Loading };
  },
});
