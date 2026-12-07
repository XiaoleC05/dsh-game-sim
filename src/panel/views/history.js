import { el, fmt } from '../dom.js';
import { SCENARIO_LABELS } from './setup.js';

/** 历史列表：按落盘时间倒序，点一条即加载。 */
export function renderHistory(runs, { currentRunId, onSelect }) {
  if (!runs || runs.length === 0) return el('div', { class: 'empty' }, '还没有推演记录');
  const list = el('div', {});
  for (const run of runs) {
    const active = run.runId === currentRunId;
    list.append(
      el(
        'button',
        { class: 'run-item' + (active ? ' active' : ''), type: 'button', onclick: () => onSelect(run.runId) },
        el('span', {}, SCENARIO_LABELS[run.scenarioId] ?? run.scenarioId ?? run.runId),
        el(
          'small',
          {},
          (run.status === 'done' ? '已完成 · ' + (run.rounds ?? '?') + ' 轮' : '运行中') +
            (run.converged == null ? '' : run.converged ? ' · 收敛' : ' · 未收敛') +
            ' · ' + run.runId.slice(-12),
        ),
      ),
    );
  }
  void fmt;
  return list;
}
