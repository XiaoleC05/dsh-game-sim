import { panelError } from '../dom.js';
/**
 * 指标看板：四个比率 + 耗时瀑布 + Token 占比 + 口径说明。
 * 比率为 null 时显示「不适用」，不显示 0%。
 */
import {
  badge,
  button,
  card,
  el,
  emptyState,
  errorBox,
  msText,
  percent,
  selectControl,
  tokenText,
} from '../dom.js';
import { renderWaterfall } from '../charts/waterfall.js';
import { renderShare } from '../charts/share.js';

const KIND_LABEL = { r1: '首轮', rerun: '重跑', fork: '分叉' };

const METRIC_ITEMS = [
  { key: 'passRate', label: '审查通过率', note: '成功返回信封且 status=PASS 的审查节点占比' },
  { key: 'disagreeRate', label: '异议率', note: '成功返回信封且 status=DISAGREE 的审查节点占比' },
  { key: 'closureRate', label: '分歧闭环率', note: '终稿给出采纳或驳回理由的异议占比' },
  { key: 'savedTokenRate', label: '早停 Token 节省率', note: '被跳过节点的估算 Token 占比，仅早停任务' },
];

export async function render(ctx) {
  const taskId = ctx.state.taskId;
  if (!taskId) {
    return {
      node: emptyState(
        '还没有选中任务',
        '指标页要先有一条跑完的轨迹。',
        button('去历史', () => ctx.navigate('history'), { variant: 'btn-primary' }),
      ),
    };
  }

  let detail;
  try {
    detail = await ctx.get('/tasks/' + encodeURIComponent(taskId));
  } catch (error) {
    return { node: errorBox(panelError(error), () => ctx.navigate('metrics/' + encodeURIComponent(taskId))) };
  }
  if (!detail.ok) return { node: errorBox('无法读取数据，请重试') };

  const task = detail.task ?? {};
  const rounds = Array.isArray(detail.rounds) ? detail.rounds : [];
  if (rounds.length === 0) {
    return {
      node: emptyState(
        '这条任务还没有轨迹',
        '跑完一轮后才有可算的比率。',
        button('去运行', () => ctx.navigate('live/' + encodeURIComponent(taskId)), { variant: 'btn-primary' }),
      ),
    };
  }

  let roundId = ctx.state.roundId || task.latestRoundId || rounds[rounds.length - 1].roundId;
  if (!rounds.some((item) => item.roundId === roundId)) roundId = rounds[rounds.length - 1].roundId;
  const round = rounds.find((item) => item.roundId === roundId);
  const metrics = round.metrics ?? {};
  const timeline = Array.isArray(round.timeline) ? round.timeline : [];

  let bootstrap = null;
  try {
    bootstrap = await ctx.getBootstrap();
  } catch {
    bootstrap = null;
  }
  const notes = bootstrap?.metricNotes ?? {};

  const bigGrid = el(
    'div',
    { class: 'grid-3' },
    METRIC_ITEMS.map((item) => {
      const value = metrics[item.key];
      const notApplicable = value === null || value === undefined;
      return el(
        'div',
        { class: 'kpi' },
        el('div', { class: 'kpi-label', text: item.label }),
        el('div', { class: 'big-number' + (notApplicable ? ' na' : ''), text: notApplicable ? '不适用' : percent(value) }),
        el('div', { class: 'kpi-foot', text: notApplicable ? '本局没有可算的分母（' + item.note + '）' : item.note }),
      );
    }),
  );

  const counts = [
    ['审查节点数', String(metrics.reviewerCount ?? 0)],
    ['成功返回信封', String(metrics.answeredReviewers ?? 0)],
    ['失败审查节点', String(metrics.failedReviewers ?? 0)],
    ['实际消耗 Token', tokenText(metrics.usedTokens ?? round.budget?.usedTokens ?? 0)],
    ['节省 Token（早停估算）', tokenText(metrics.savedTokens ?? round.budget?.savedTokens ?? 0)],
    ['Token 警戒线', tokenText(round.budget?.limit ?? task.limits?.tokenLimit ?? 0)],
    ['Token 口径', round.tokenBasis?.label ?? '未记录'],
    ['分叉复用 Token', tokenText(round.budget?.reusedTokens ?? 0)],
  ];

  const roundSelect = selectControl(
    rounds.map((item) => ({
      value: item.roundId,
      label:
        (KIND_LABEL[item.kind] ?? item.kind ?? '轨迹') +
        ' · ' +
        item.roundId.slice(-12) +
        (item.earlyStop ? '（早停）' : '') +
        (item.judgeEntered ? '（进入裁决）' : ''),
    })),
    roundId,
    (value) => {
      ctx.setContext({ taskId, roundId: value, nodeId: '' });
      ctx.navigate('metrics/' + encodeURIComponent(taskId) + '/' + encodeURIComponent(value));
    },
    { 'aria-label': '选择轨迹' },
  );

  const noteRows = METRIC_ITEMS.map((item) =>
    el(
      'div',
      { class: 'field-row' },
      badge(item.label, 'info'),
      el('span', { class: 'hint', text: notes[item.key] ?? item.note }),
    ),
  );

  return {
    node: el(
      'div',
      { class: 'stack' },
      card(
        task.title || '指标',
        {
          subtitle: '四个比率的分子分母都写在这里；null 代表不适用，不当成 0%。',
          actions: [badge(KIND_LABEL[round.kind] ?? round.kind ?? '轨迹', 'info'), round.budget?.truncated ? badge('预算截断', 'warn') : null].filter(Boolean),
        },
        el('div', { class: 'row' }, roundSelect),
        bigGrid,
        el(
          'div',
          { class: 'kpi-grid' },
          counts.map(([label, value]) =>
            el('div', { class: 'kpi' }, el('div', { class: 'kpi-label', text: label }), el('div', { class: 'kpi-value small', text: value })),
          ),
        ),
        metrics.note ? el('p', { class: 'hint', text: metrics.note }) : null,
        el(
          'div',
          { class: 'row tight' },
          badge(metrics.earlyStop ? '已早停' : '未早停', metrics.earlyStop ? 'warn' : ''),
          badge(metrics.judgeEntered ? '已进入裁决' : '未进入裁决', metrics.judgeEntered ? 'info' : ''),
          el('span', { class: 'hint', text: '本局合计耗时 ' + msText(timeline.reduce((sum, row) => sum + Number(row.latencyMs ?? 0), 0)) }),
        ),
      ),
      card(
        '节点耗时瀑布',
        { subtitle: '宽度按本轨迹最长节点缩放；未执行节点长度为零并标注。' },
        renderWaterfall(timeline, { caption: '每个节点的耗时与占全链比例' }),
      ),
      card('Token 占比', { subtitle: '按节点实际消耗切分；合计为 0 时占比不适用。' }, renderShare(timeline)),
      card(
        '口径说明',
        { subtitle: '报告、面板、评测共用同一份实现（metrics.js）。' },
        el('div', { class: 'stack' }, noteRows),
        el(
          'p',
          { class: 'hint' },
          '采样与重算都基于轨迹快照：比率可以离线重算，不需要重新请求模型。',
        ),
      ),
    ),
  };
}
