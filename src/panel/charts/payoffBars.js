import { el, fmt } from '../dom.js';

/** 终局收益条：以绝对值最大者为满格，负值用警示色。 */
export function renderPayoffBars(frame, agents) {
  if (!frame) return el('div', { class: 'empty' }, '还没有轮次数据');
  const rows = (agents ?? []).map((agent) => ({
    id: agent.id,
    role: agent.role ?? agent.id,
    payoff: Number(frame.payoffs?.[agent.id] ?? 0),
  }));
  const scale = Math.max(...rows.map((row) => Math.abs(row.payoff)), 1);
  const wrap = el('div', { class: 'bars' });
  for (const row of rows) {
    const width = (Math.abs(row.payoff) / scale) * 100;
    wrap.append(
      el(
        'div',
        { class: 'bar', title: row.id + '：' + fmt(row.payoff, 2) },
        el('span', {}, row.role),
        el('span', { class: 'track' }, el('span', { class: 'fill' + (row.payoff < 0 ? ' neg' : ''), style: 'width:' + width.toFixed(1) + '%' })),
        el('span', { class: 'num' }, fmt(row.payoff, 2)),
      ),
    );
  }
  return wrap;
}
