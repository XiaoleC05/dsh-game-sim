import { EVENT } from '../shared/constants.js';

/**
 * 按轮次回放：cursor 为空时取最后一轮。只读 trace，不改任何状态。
 * 返回的字段与报告锚点一一对应，面板单步查看直接用它。
 */
export function replay(trace, cursor) {
  const rounds = Array.isArray(trace?.rounds) ? trace.rounds : [];
  if (rounds.length === 0) return { ok: false, message: '该局没有可回放的轮次', total: 0 };
  const target = cursor == null ? rounds[rounds.length - 1].round : Number(cursor);
  const record = rounds.find((item) => item.round === target);
  if (!record) {
    return { ok: false, message: '第 ' + target + ' 轮不存在（共 ' + rounds.length + ' 轮）', total: rounds.length };
  }
  const last = rounds[rounds.length - 1].round;
  return {
    ok: true,
    cursor: record.round,
    total: rounds.length,
    isFinal: record.round === last,
    strategies: record.strategies,
    payoffs: record.payoffs,
    utilities: record.utilities,
    gains: record.gains,
    maxGain: record.maxGain,
    degraded: record.degraded ?? false,
    intervened: record.intervened ?? false,
    interventions: (trace.interventions ?? []).filter((item) => item.round === record.round),
  };
}

/** 从事件流单步重建：给崩溃恢复后的会话用，口径与 foldEvents 一致。 */
export function replayEvents(events, cursor) {
  const types = new Set([EVENT.ROUND_START, EVENT.AGENT_INTENT, EVENT.SETTLE]);
  const filtered = events.filter((event) => types.has(event.type) && (cursor == null || event.round <= Number(cursor)));
  return filtered;
}
