/**
 * 差异对比：相邻演进、首尾演进、任意两节点。
 * preview 里的 +{...} 渲染成新增、-{...} 渲染成删除。
 */
import {
  badge,
  button,
  card,
  diffPreview,
  el,
  emptyState,
  errorBox,
  field,
  percent,
  selectControl,
} from '../dom.js';

const KIND_LABEL = { r1: '首轮', rerun: '重跑', fork: '分叉' };

function statsLine(stats) {
  const data = stats ?? {};
  return el(
    'span',
    { class: 'diff-stats' },
    '新增 ' + (data.added ?? 0) + ' · 删除 ' + (data.removed ?? 0) + ' · 保留 ' + (data.kept ?? 0) + ' · 改动占比 ' + percent(Number(data.ratio ?? 0)),
  );
}

function diffEntry(title, diff, options = {}) {
  return el(
    'details',
    { class: 'entry', open: options.open ? true : null },
    el(
      'summary',
      {},
      el('strong', { text: title }),
      statsLine(diff?.stats),
      diff?.note ? badge('含未执行节点', 'warn') : null,
    ),
    el(
      'div',
      { class: 'entry-body' },
      diff?.note ? el('p', { class: 'hint warn', text: diff.note }) : null,
      diffPreview(diff?.preview ?? '（无差异）'),
    ),
  );
}

export async function render(ctx) {
  const taskId = ctx.state.taskId;
  if (!taskId) {
    return {
      node: emptyState(
        '还没有选中任务',
        '差异页要先有一条轨迹：从历史里选任务，或先跑一轮。',
        button('去历史', () => ctx.navigate('history'), { variant: 'btn-primary' }),
      ),
    };
  }

  let detail;
  try {
    detail = await ctx.get('/tasks/' + encodeURIComponent(taskId));
  } catch (error) {
    return { node: errorBox(error.message, () => ctx.navigate('diff/' + encodeURIComponent(taskId))) };
  }
  if (!detail.ok) return { node: errorBox(detail.message ?? '任务读取失败') };

  const task = detail.task ?? {};
  const rounds = Array.isArray(detail.rounds) ? detail.rounds : [];
  if (rounds.length === 0) {
    return {
      node: emptyState(
        '这条任务还没有轨迹',
        '跑完一轮才有可对比的正文。',
        button('去运行', () => ctx.navigate('live/' + encodeURIComponent(taskId)), { variant: 'btn-primary' }),
      ),
    };
  }

  let roundId = ctx.state.roundId || task.latestRoundId || rounds[rounds.length - 1].roundId;
  if (!rounds.some((item) => item.roundId === roundId)) roundId = rounds[rounds.length - 1].roundId;

  const adjacentRegion = el('div', { class: 'stack' });
  const headTailRegion = el('div', { class: 'stack' });
  const crossRegion = el('div', { class: 'stack' });
  const crossFormRegion = el('div', { class: 'stack' });

  let diffs = null;
  try {
    const payload = await ctx.get('/tasks/' + encodeURIComponent(taskId) + '/rounds/' + encodeURIComponent(roundId) + '/diff');
    if (!payload.ok) throw new Error(payload.message ?? '差异读取失败');
    diffs = payload.diffs ?? {};
  } catch (error) {
    adjacentRegion.replaceChildren(errorBox(error.message, () => ctx.navigate('diff/' + encodeURIComponent(taskId) + '/' + encodeURIComponent(roundId))));
  }

  if (diffs) {
    const adjacent = Array.isArray(diffs.adjacent) ? diffs.adjacent : [];
    adjacentRegion.replaceChildren(
      adjacent.length === 0
        ? el('p', { class: 'hint', text: '只有一个节点被执行，没有相邻可比的一对。' })
        : el(
            'div',
            { class: 'stack' },
            adjacent.map((item) => diffEntry(item.fromLabel + ' → ' + item.toLabel, item, { open: false })),
          ),
    );

    headTailRegion.replaceChildren(
      diffs.headTail
        ? diffEntry(diffs.headTail.fromLabel + ' → ' + diffs.headTail.toLabel, diffs.headTail, { open: true })
        : el('p', { class: 'hint', text: '没有首尾演进数据。' }),
    );

    const available = Array.isArray(diffs.crossAvailable) ? diffs.crossAvailable : [];
    const options = available.map((item) => ({
      value: item.nodeId,
      label: item.nodeId + (item.executed ? '（已执行，' + item.status + '）' : '（未执行，无正文）'),
    }));

    const crossState = {
      from: available.find((item) => item.executed)?.nodeId ?? available[0]?.nodeId ?? '',
      to: available[available.length - 1]?.nodeId ?? '',
    };

    async function loadCross() {
      if (!crossState.from || !crossState.to) return;
      crossRegion.replaceChildren(el('p', { class: 'hint', text: '正在对比…' }));
      try {
        const payload = await ctx.get(
          '/tasks/' +
            encodeURIComponent(taskId) +
            '/rounds/' +
            encodeURIComponent(roundId) +
            '/diff?from=' +
            encodeURIComponent(crossState.from) +
            '&to=' +
            encodeURIComponent(crossState.to),
        );
        if (!payload.ok) throw new Error(payload.message ?? '对比失败');
        const cross = payload.cross;
        crossRegion.replaceChildren(diffEntry(cross.fromLabel + ' → ' + cross.toLabel, cross, { open: true }));
      } catch (error) {
        crossRegion.replaceChildren(errorBox(error.message, () => loadCross()));
      }
    }

    crossFormRegion.replaceChildren(
      el(
        'div',
        { class: 'grid-2' },
        field(
          '起点节点',
          selectControl(options, crossState.from, (value) => {
            crossState.from = value;
          }, { 'aria-label': '对比起点节点' }),
        ),
        field(
          '终点节点',
          selectControl(options, crossState.to, (value) => {
            crossState.to = value;
          }, { 'aria-label': '对比终点节点' }),
        ),
      ),
      el(
        'div',
        { class: 'row' },
        button('对比这两个节点', () => loadCross(), { variant: 'btn-primary' }),
        el('span', { class: 'hint', text: diffs.skipped?.length ? '未执行节点：' + diffs.skipped.join('、') + '，选中它对比结果只代表空缺。' : '全部节点都已执行。' }),
      ),
    );
  }

  const roundSelect = selectControl(
    rounds.map((item) => ({
      value: item.roundId,
      label: (KIND_LABEL[item.kind] ?? item.kind ?? '轨迹') + ' · ' + item.roundId.slice(-12),
    })),
    roundId,
    (value) => {
      ctx.setContext({ taskId, roundId: value, nodeId: '' });
      ctx.navigate('diff/' + encodeURIComponent(taskId) + '/' + encodeURIComponent(value));
    },
    { 'aria-label': '选择轨迹' },
  );

  return {
    node: el(
      'div',
      { class: 'stack' },
      card(
        task.title || '差异对比',
        { subtitle: '绿色片段是新增，红色片段是删除；改动占比按词级 LCS 计算。', actions: [badge('轨迹 ' + roundId.slice(-12), 'info')] },
        roundSelect,
      ),
      card('相邻演进', { subtitle: '按执行顺序，节点与上一个已执行节点比；跳过的节点不插入比较。' }, adjacentRegion),
      card('首尾演进', { subtitle: 'M1 核心方案 vs 最终方案。' }, headTailRegion),
      card('任意两节点', { subtitle: '两个下拉铺开所有节点，未执行的也在列并标注。' }, crossFormRegion, crossRegion),
    ),
  };
}
