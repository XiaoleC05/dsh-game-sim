import { panelError } from '../dom.js';
/**
 * 历史任务：首屏先给健康度汇总，明细下沉；搜索防抖、视图保存、删除强确认。
 * 只读跳转与写操作在视觉上分开，不可逆操作必须输入任务 id 才放行。
 */
import {
  TASK_STATUS_LABEL,
  badge,
  bindVisibility,
  button,
  card,
  confirmDialog,
  debounce,
  downloadText,
  el,
  emptyState,
  errorBox,
  freshnessStamp,
  inputControl,
  kpi,
  loading,
  selectControl,
  spaceBadge,
  statusLegend,
  table,
  timeText,
} from '../dom.js';

const SPACE_FILTERS = [
  { value: 'all', label: '全部' },
  { value: 'private', label: '私有' },
  { value: 'public', label: '公共' },
];

const STATUS_FILTERS = [
  { value: 'all', label: '全部状态' },
  { value: 'running', label: '运行中' },
  { value: 'paused', label: '已暂停' },
  { value: 'done', label: '已完成' },
  { value: 'cancelled', label: '已中止' },
  { value: 'draft', label: '草稿' },
];

const VIEW_KEY = 'cascade.panel.history.view';

function readView() {
  try {
    return JSON.parse(sessionStorage.getItem(VIEW_KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

function writeView(value) {
  try {
    sessionStorage.setItem(VIEW_KEY, JSON.stringify(value));
  } catch {
    // 隐私模式下 sessionStorage 可能被拒，筛选仍在本次会话内生效
  }
}

function statusKind(status) {
  if (status === 'done') return 'ok';
  if (status === 'running') return 'info';
  if (status === 'paused' || status === 'failed') return 'bad';
  if (status === 'cancelled') return 'warn';
  return '';
}

export async function render(ctx) {
  let bootstrap = null;
  try {
    bootstrap = await ctx.getBootstrap();
  } catch {
    bootstrap = null;
  }

  const scenarioName = (id) => bootstrap?.scenarios?.find((item) => item.id === id)?.name ?? id ?? '—';
  const skillName = (id) => bootstrap?.skills?.find((item) => item.id === id)?.name ?? id ?? '—';

  const saved = readView();
  const view = {
    space: ctx.state.space && ctx.state.space !== 'all' ? ctx.state.space : (saved.space ?? 'all'),
    status: saved.status ?? 'all',
    query: saved.query ?? '',
  };

  const kpiRegion = el('div', { class: 'kpi-grid' });
  const listRegion = el('div', { class: 'stack' });
  const countHint = el('span', { class: 'hint' });
  const freshness = freshnessStamp();
  let tasks = [];
  let unbindVisibility = () => {};
  let refreshTimer = null;

  function persist() {
    writeView(view);
    ctx.setContext({ space: view.space });
  }

  function paintKpis() {
    const count = (status) => tasks.filter((task) => task.status === status).length;
    const attention = count('paused') + count('failed') + count('cancelled');
    kpiRegion.replaceChildren(
      kpi('任务总数', tasks.length, '当前筛选与权限下可见'),
      kpi('运行中', count('running'), '正在请求模型', count('running') > 0 ? 'info' : ''),
      kpi('需要处理', attention, '暂停 / 失败 / 已中止', attention > 0 ? 'bad' : 'ok'),
      kpi('已完成', count('done'), '可看报告与回放', 'ok'),
      kpi('公共空间', tasks.filter((task) => task.space === 'public').length, '所有人可读，注意影响范围', 'warn'),
    );
  }

  function matches(task) {
    if (view.status !== 'all' && task.status !== view.status) return false;
    const query = view.query.trim().toLowerCase();
    if (!query) return true;
    return [task.title, task.id, task.question, scenarioName(task.scenarioId), skillName(task.skillId), task.owner?.name, task.owner?.id]
      .filter(Boolean)
      .some((field) => String(field).toLowerCase().includes(query));
  }

  /** 删除是不可逆操作：就地展开强确认，必须原样输入任务 id。 */
  function deleteFlow(task, host, trigger) {
    const dialog = confirmDialog({
        title: '删除任务「' + (task.title || task.id) + '」',
        impact: '该任务的全部轨迹、事件流、回放缓存与报告都会被删除，无法恢复。公共空间里别人正在读的报告也会消失。',
        phrase: task.id,
        actionLabel: '永久删除',
        onConfirm: async () => {
          host.replaceChildren(loading('正在删除…'));
          try {
            const result = await ctx.del('/tasks/' + encodeURIComponent(task.id));
            if (!result.ok) throw new Error('删除失败');
            tasks = tasks.filter((row) => row.id !== task.id);
            paintKpis();
            paintList();
            ctx.notice('已删除任务', 'ok');
          } catch (error) {
            host.replaceChildren(errorBox(panelError(error, '无法删除任务，请重试'), () => deleteFlow(task, host, trigger)));
          }
        },
        onCancel: () => { host.replaceChildren(); trigger?.focus(); },
    });
    host.replaceChildren(dialog);
    dialog.showModal?.();
  }

  function paintList() {
    const visible = tasks.filter(matches);
    countHint.textContent = '显示 ' + visible.length + ' / ' + tasks.length + ' 个任务';
    if (visible.length === 0) {
      listRegion.replaceChildren(
        emptyState(
          tasks.length === 0 ? '还没有任务' : '没有匹配的任务',
          tasks.length === 0
            ? '去「新建」里选场景、配队列，创建第一个推演任务。'
            : '换个搜索词或把筛选放宽试试。',
          tasks.length === 0
            ? button('去新建', () => ctx.navigate('setup'), { variant: 'btn-primary' })
            : button('清空筛选', () => {
                view.query = '';
                view.status = 'all';
                view.space = 'all';
                searchInput.value = '';
                statusSelect.value = 'all';
                persist();
                paintFilters();
                paintList();
              }),
        ),
      );
      return;
    }
    const rows = visible.map((task) => {
      const actionsHost = el('div', { class: 'row tight' });
      actionsHost.append(
        button('打开', () => ctx.navigate('live/' + encodeURIComponent(task.id)), { variant: 'btn-small btn-primary' }),
        button('轨迹', () => ctx.navigate('trace/' + encodeURIComponent(task.id)), { variant: 'btn-small' }),
        task.latestRoundId
          ? button('报告', async () => {
              try {
                const report = await ctx.get(
                  '/tasks/' + encodeURIComponent(task.id) + '/rounds/' + encodeURIComponent(task.latestRoundId) + '/report',
                );
                if (!report.ok) throw new Error('报告生成失败');
                downloadText(report.filename ?? task.latestRoundId + '.md', report.markdown ?? '');
                ctx.notice('报告已下载：' + (report.filename ?? ''), 'ok');
              } catch (error) {
                ctx.notice(panelError(error, '无法下载报告，请重试'), 'bad');
              }
            }, { variant: 'btn-small' })
          : null,
        // 写操作与只读跳转分开：只有所有者看得到，且走危险色与强确认。
        task.canWrite
          ? button('删除', (event) => deleteFlow(task, actionsHost, event.currentTarget), { variant: 'btn-small btn-danger' })
          : null,
      );
      return [
        el('div', {}, el('strong', { text: task.title || '（无标题）' }), el('div', { class: 'hint mono', text: task.id })),
        scenarioName(task.scenarioId),
        skillName(task.skillId),
        spaceBadge(task.space),
        task.owner?.name ?? task.owner?.id ?? '—',
        badge(TASK_STATUS_LABEL[task.status] ?? task.status, statusKind(task.status)),
        String(task.queueLength ?? (task.models?.length ?? 0)),
        el('span', { class: 'nowrap', text: timeText(task.updatedAt) }),
        actionsHost,
      ];
    });
    listRegion.replaceChildren(
      card(
        '任务明细',
        { subtitle: '点「打开」进入运行看板；点「轨迹」看节点与溯源。删除只对所有者出现。', flush: true },
        table(
          ['标题', '场景', '技能', '空间', '所有者', '状态', '队列', '更新时间', '操作'],
          rows,
          { caption: '历史任务列表' },
        ),
      ),
    );
  }

  async function load() {
    listRegion.replaceChildren(loading('正在读取任务列表', 'list'));
    try {
      const query = view.space === 'all' ? '' : '?space=' + encodeURIComponent(view.space);
      const payload = await ctx.get('/tasks' + query);
      if (!payload.ok) throw new Error('任务列表读取失败');
      tasks = Array.isArray(payload.tasks) ? payload.tasks : [];
      freshness.mark();
      paintKpis();
      paintList();
    } catch (error) {
      // 只降级明细区，KPI 与工具条仍可用。
      listRegion.replaceChildren(errorBox(panelError(error), () => load()));
    }
  }

  const filters = SPACE_FILTERS.map((item) =>
    button(item.label, () => {
      view.space = item.value;
      persist();
      paintFilters();
      load();
    }, { variant: 'btn-small' }),
  );

  function paintFilters() {
    filters.forEach((node, index) => {
      node.setAttribute('aria-pressed', SPACE_FILTERS[index].value === view.space ? 'true' : 'false');
    });
  }

  const searchInput = inputControl({
    value: view.query,
    placeholder: '搜索标题、任务 id、场景、技能或所有者',
    'aria-label': '搜索任务',
    type: 'search',
  });
  const applySearch = debounce((value) => {
    view.query = value;
    persist();
    paintList();
  }, 250);
  searchInput.addEventListener('input', () => applySearch(searchInput.value));

  const statusSelect = selectControl(STATUS_FILTERS, view.status, (value) => {
    view.status = value;
    persist();
    paintList();
  }, { 'aria-label': '按状态筛选' });

  paintFilters();
  const root = el(
    'div',
    { class: 'stack' },
    card(
      '总览',
      {
        subtitle: '先看健康度，再下钻明细。「需要处理」包含暂停、失败与已中止。',
        actions: [button('新建任务', () => ctx.navigate('setup'), { variant: 'btn-primary' })],
      },
      kpiRegion,
      statusLegend(),
    ),
    card(
      '历史',
      {
        subtitle: '按更新时间倒序；私有任务只有所有者与共享者能读到。筛选与搜索词会被记住。',
        actions: [freshness.node, button('刷新', () => load(), { variant: 'btn-small' })],
      },
      el(
        'div',
        { class: 'toolbar' },
        searchInput,
        el('span', { class: 'hint', text: '空间：' }),
        filters,
        statusSelect,
        el('div', { class: 'spacer' }),
        countHint,
      ),
    ),
    listRegion,
  );

  await load();

  // 页面不可见时停掉自动刷新，回来再补一次：别在后台白打接口。
  unbindVisibility = bindVisibility({
    onHide: () => {
      if (refreshTimer) clearInterval(refreshTimer);
      refreshTimer = null;
    },
    onShow: () => {
      if (!refreshTimer) {
        load();
        refreshTimer = setInterval(load, 15_000);
        refreshTimer.unref?.();
      }
    },
  });
  refreshTimer = setInterval(load, 15_000);
  refreshTimer.unref?.();

  return {
    node: root,
    cleanup: () => {
      unbindVisibility();
      if (refreshTimer) clearInterval(refreshTimer);
      refreshTimer = null;
      applySearch.cancel();
    },
  };
}
