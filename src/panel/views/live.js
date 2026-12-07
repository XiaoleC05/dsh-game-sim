import { el, fmt } from '../dom.js';

const REASON_TEXT = {
  epsilon: 'ε-纳什均衡',
  stable: '稳定窗口',
  cycle: '检出循环',
  maxRounds: '轮次上限',
};

/** 顶部徽标：状态、终止原因、首次均衡轮次、干预轮次、降级占位。 */
export function renderBadges(summary, { streaming = false } = {}) {
  if (!summary) return el('span', { class: 'muted' }, '选一局开始');
  const badges = [
    el('span', { class: 'pill' + (summary.status === 'done' ? ' ok' : ' warn') }, summary.status === 'done' ? '已完成' : streaming ? '运行中' : '未完成'),
    summary.reason ? el('span', { class: 'pill' }, REASON_TEXT[summary.reason] ?? summary.reason) : null,
    el(
      'span',
      { class: 'pill' + (summary.converged ? ' ok' : '') },
      '首次均衡 ' + (summary.firstEquilibriumRound == null ? '—' : 'r' + summary.firstEquilibriumRound) + ' / 共 ' + summary.roundCount + ' 轮',
    ),
    el('span', { class: 'pill' }, '干预 ' + summary.intervenedRounds + ' 轮'),
    el(
      'span',
      { class: 'pill', title: summary.breakerAtRound ? '第 ' + summary.breakerAtRound + ' 轮起全局熔断切回 solver' : '请求通道' },
      '通道 ' + summary.channel,
    ),
    el(
      'span',
      {
        class: 'pill' + (summary.degradedIntents > 0 ? ' degraded' : ''),
        title: summary.degradedIntents > 0 ? '降级轮次：第 ' + summary.degradedRounds.join('、') + ' 轮' : '没有降级调用',
      },
      '降级 ' + summary.degradedIntents + (summary.degradedIntents > 0 ? '（' + summary.degradedRounds.length + ' 轮）' : ''),
    ),
    summary.avgLatencyMs ? el('span', { class: 'pill' }, '平均延迟 ' + summary.avgLatencyMs + ' ms') : null,
  ];
  const wrap = el('div', { class: 'badges' }, badges.filter(Boolean));
  return wrap;
}

/** 逐轮表：点行切换回放光标。 */
export function renderLive(summary, detail, { cursor = null, onPick } = {}) {
  if (!detail) return el('div', { class: 'empty' }, '还没有数据');
  const rounds = detail.rounds ?? [];
  if (rounds.length === 0) return el('div', { class: 'empty' }, '运行中…');
  const table = el(
    'table',
    {},
    el(
      'thead',
      {},
      el('tr', {}, el('th', {}, '轮次'), el('th', {}, '最大增益'), el('th', {}, '干预'), el('th', {}, '降级'), el('th', {}, '延迟'), el('th', {}, '画像')),
    ),
  );
  const body = el('tbody', {});
  for (const record of rounds) {
    const active = cursor != null && rounds[cursor]?.round === record.round;
    body.append(
      el(
        'tr',
        {
          style: active ? 'background:#eff6ff;cursor:pointer' : 'cursor:pointer',
          onclick: () => onPick && onPick(record.round),
        },
        el('td', { class: 'num' }, String(record.round)),
        el('td', { class: 'num' }, fmt(record.maxGain, 6)),
        el('td', {}, record.intervened ? '是' : '否'),
        el('td', { class: record.degradedCount > 0 ? 'num degraded-cell' : 'num' }, String(record.degradedCount ?? 0)),
        el('td', { class: 'num' }, String(record.latencyMs ?? 0) + ' ms'),
        el('td', { class: 'muted' }, Object.values(record.strategies ?? {}).join(' / ')),
      ),
    );
  }
  table.append(body);
  void summary;
  return table;
}

/** 当前帧的各方明细，数值全部来自该轮记录。 */
export function renderFrame(frame, agents) {
  if (!frame) return el('div', { class: 'empty' }, '没有可显示的帧');
  const rows = (agents ?? []).map((agent) =>
    el(
      'tr',
      {},
      el('td', {}, agent.role ?? agent.id),
      el('td', {}, String(frame.strategies?.[agent.id] ?? '—')),
      el('td', { class: 'num' }, fmt(frame.payoffs?.[agent.id], 2)),
      el('td', { class: 'num' }, fmt(frame.utilities?.[agent.id], 2)),
      el('td', { class: 'num' }, fmt(frame.gains?.[agent.id], 3)),
    ),
  );
  return el(
    'table',
    {},
    el('thead', {}, el('tr', {}, el('th', {}, '角色'), el('th', {}, '策略'), el('th', {}, '收益'), el('th', {}, '效用'), el('th', {}, '增益'))),
    el('tbody', {}, rows),
  );
}
