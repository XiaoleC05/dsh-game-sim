/**
 * 历史任务：按空间筛选，点进去看运行、轨迹、报告。
 */
import {
  SPACE_LABEL,
  TASK_STATUS_LABEL,
  badge,
  button,
  card,
  downloadText,
  el,
  emptyState,
  errorBox,
  loading,
  table,
  timeText,
} from '../dom.js';

const SPACE_FILTERS = [
  { value: 'all', label: '全部' },
  { value: 'private', label: '私有' },
  { value: 'public', label: '公共' },
];

export async function render(ctx) {
  let bootstrap = null;
  try {
    bootstrap = await ctx.getBootstrap();
  } catch {
    bootstrap = null;
  }

  const scenarioName = (id) => bootstrap?.scenarios?.find((item) => item.id === id)?.name ?? id ?? '—';
  const skillName = (id) => bootstrap?.skills?.find((item) => item.id === id)?.name ?? id ?? '—';

  const listRegion = el('div', { class: 'stack' });
  const countHint = el('span', { class: 'hint' });
  let space = ctx.state.space ?? 'all';

  const filters = SPACE_FILTERS.map((item) =>
    button(
      item.label,
      () => {
        space = item.value;
        ctx.setContext({ space });
        paintFilters();
        load();
      },
      { variant: 'btn-small' },
    ),
  );

  function paintFilters() {
    filters.forEach((node, index) => {
      node.setAttribute('aria-pressed', SPACE_FILTERS[index].value === space ? 'true' : 'false');
    });
  }

  async function load() {
    listRegion.replaceChildren(loading('正在读取任务列表…'));
    try {
      const query = space === 'all' ? '' : '?space=' + encodeURIComponent(space);
      const payload = await ctx.get('/tasks' + query);
      if (!payload.ok) throw new Error(payload.message ?? '任务列表读取失败');
      const tasks = Array.isArray(payload.tasks) ? payload.tasks : [];
      countHint.textContent = '共 ' + tasks.length + ' 个任务';
      if (tasks.length === 0) {
        listRegion.replaceChildren(
          emptyState(
            space === 'all' ? '还没有任务' : '这个空间里没有任务',
            '去「新建」里选场景、配队列，创建第一个推演任务。',
            button('去新建', () => ctx.navigate('setup'), { variant: 'btn-primary' }),
          ),
        );
        return;
      }
      const rows = tasks.map((task) => [
        el(
          'div',
          {},
          el('strong', { text: task.title || '（无标题）' }),
          el('div', { class: 'hint mono', text: task.id }),
        ),
        scenarioName(task.scenarioId),
        skillName(task.skillId),
        badge(SPACE_LABEL[task.space] ?? task.space, task.space === 'public' ? 'info' : ''),
        task.owner?.name ?? task.owner?.id ?? '—',
        badge(TASK_STATUS_LABEL[task.status] ?? task.status, task.status === 'done' ? 'ok' : task.status === 'running' ? 'info' : ''),
        String(task.queueLength ?? (task.models?.length ?? 0)),
        el('span', { class: 'mono', text: task.latestRoundId ?? '未运行' }),
        el('span', { class: 'nowrap', text: timeText(task.updatedAt) }),
        el(
          'div',
          { class: 'row tight' },
          button('打开', () => ctx.navigate('live/' + encodeURIComponent(task.id)), { variant: 'btn-small btn-primary' }),
          button('轨迹', () => ctx.navigate('trace/' + encodeURIComponent(task.id)), { variant: 'btn-small' }),
          task.latestRoundId
            ? button(
                '报告',
                async () => {
                  try {
                    const report = await ctx.get(
                      '/tasks/' + encodeURIComponent(task.id) + '/rounds/' + encodeURIComponent(task.latestRoundId) + '/report',
                    );
                    if (!report.ok) throw new Error(report.message ?? '报告生成失败');
                    downloadText(report.filename ?? task.latestRoundId + '.md', report.markdown ?? '');
                    ctx.notice('报告已下载：' + (report.filename ?? ''), 'ok');
                  } catch (error) {
                    ctx.notice(error.message ?? '报告下载失败', 'bad');
                  }
                },
                { variant: 'btn-small' },
              )
            : null,
        ),
      ]);
      listRegion.replaceChildren(
        card(
          '任务列表',
          { subtitle: '点「打开」进入运行看板；点「轨迹」看节点与溯源。', flush: true },
          table(
            ['标题', '场景', '技能', '空间', '所有者', '状态', '队列', '最近轨迹', '更新时间', '操作'],
            rows,
            { caption: '历史任务列表' },
          ),
        ),
      );
    } catch (error) {
      listRegion.replaceChildren(errorBox(error.message, () => load()));
    }
  }

  paintFilters();
  const root = el(
    'div',
    { class: 'stack' },
    card(
      '历史',
      {
        subtitle: '按更新时间倒序；私有任务只有所有者能读到。',
        actions: [button('新建任务', () => ctx.navigate('setup'), { variant: 'btn-primary' })],
      },
      el('div', { class: 'row' }, el('span', { class: 'hint', text: '空间：' }), filters, el('div', { class: 'spacer' }), countHint, button('刷新', () => load(), { variant: 'btn-small' })),
    ),
    listRegion,
  );

  await load();
  return { node: root };
}
