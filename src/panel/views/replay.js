import { el } from '../dom.js';
import { clampCursor, frameAt } from '../store.js';

/** 回放控件：单步、跳转、当前帧序号。 */
export function renderReplayControls(rounds, cursor, { onStep, onJump }) {
  if (!rounds || rounds.length === 0) return el('div', { class: 'empty' }, '没有可回放的轮次');
  const index = clampCursor(rounds, cursor);
  const frame = frameAt(rounds, index);
  const label = el('span', { class: 'muted' }, '第 ' + frame.round.round + ' / ' + rounds[rounds.length - 1].round + ' 轮');
  return el(
    'div',
    {},
    el(
      'div',
      { class: 'row', style: 'align-items:center' },
      el('button', { type: 'button', onclick: () => onStep(-1), disabled: index === 0 ? 'disabled' : null }, '上一轮'),
      el('button', { type: 'button', onclick: () => onStep(1), disabled: index === rounds.length - 1 ? 'disabled' : null }, '下一轮'),
      el('button', { type: 'button', onclick: () => onJump(0) }, '回到首轮'),
      el('button', { type: 'button', onclick: () => onJump(rounds.length - 1) }, '跳到终局'),
      label,
    ),
  );
}

/** 该轮的干预记录，没有就明说没有。 */
export function renderInterventions(interventions, roundNumber) {
  const hits = (interventions ?? []).filter((item) => item.round === roundNumber);
  if (hits.length === 0) return el('div', { class: 'muted', style: 'margin-top:8px' }, '本轮无干预');
  return el(
    'div',
    { class: 'frame' },
    hits.map((item) =>
      el(
        'div',
        {},
        '第 ' + item.round + ' 轮 · ' + item.type + '：' +
          (item.changes ?? []).map((change) => change.path + ' ' + JSON.stringify(change.before) + ' → ' + JSON.stringify(change.after)).join('；') +
          (item.note ? '（' + item.note + '）' : ''),
      ),
    ),
  );
}
