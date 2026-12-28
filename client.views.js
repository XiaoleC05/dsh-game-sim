window.__ModuleLoader__.load({
  id: '@local/dsh-game-sim',
  chunk: 'client.views.js',
  factory(require) {
    const TITLE = '多模型协作';
    const TAB = { key: 'cascade', label: TITLE, route: '/cascade/panel-url' };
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
    function normalizeView(view) {
      return typeof view === 'string' && Object.hasOwn(VIEW_BY_ID, view) ? view : null;
    }

    return { TITLE, TAB, VIEWS, VIEW_BY_ID, TASK_TYPES, TASK_TYPE_LABELS, STATUS_LABELS, RUN_LABELS, MODE_TEXT, PANEL_MESSAGE, PANEL_TOKENS, normalizeView };
  },
});
