/** 纯逻辑：不碰 DOM，便于 node:test 直接验证。 */

export function createStore(initial) {
  let state = initial;
  const listeners = new Set();
  return {
    get: () => state,
    set(patch) {
      state = { ...state, ...patch };
      for (const listener of listeners) listener(state);
      return state;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** 光标落在哪一轮：越界时夹到两端，不返回 undefined。 */
export function clampCursor(rounds, cursor) {
  if (!Array.isArray(rounds) || rounds.length === 0) return 0;
  const max = rounds.length - 1;
  if (cursor == null) return max;
  const index = Math.trunc(Number(cursor));
  if (!Number.isFinite(index)) return max;
  return Math.min(max, Math.max(0, index));
}

/** 单步移动光标；到边界后原地不动。 */
export function stepCursor(rounds, cursor, delta) {
  const index = clampCursor(rounds, cursor);
  return clampCursor(rounds, index + Number(delta || 0));
}

/** 取某一帧：返回该轮的策略、收益、增益与是否干预。 */
export function frameAt(rounds, cursor) {
  if (!Array.isArray(rounds) || rounds.length === 0) return null;
  const index = clampCursor(rounds, cursor);
  return { index, round: rounds[index] };
}

/** 收敛曲线数据：每轮最大增益，保留原始值供面板标注。 */
export function convergenceSeries(rounds) {
  return (rounds ?? []).map((record) => ({ round: record.round, maxGain: Number(record.maxGain ?? 0) }));
}

/** 首次均衡轮次优先用结果里的字段，缺失时退回「首个增益接近 0 的轮次」。 */
export function firstEquilibrium(rounds, result) {
  if (result && Number.isFinite(result.firstEquilibriumRound)) return result.firstEquilibriumRound;
  const list = rounds ?? [];
  for (const record of list) if (Number(record.maxGain ?? 1) < 1e-6) return record.round;
  return null;
}

/** 把序列映射成 SVG 折线点；maxGain 全为 0 时贴底显示，不伪造波动。 */
export function chartPoints(series, width, height, padding = 8) {
  if (!series || series.length === 0) return '';
  const top = Math.max(...series.map((point) => point.maxGain), 1e-9);
  const innerW = Math.max(1, width - padding * 2);
  const innerH = Math.max(1, height - padding * 2);
  const stepX = series.length > 1 ? innerW / (series.length - 1) : 0;
  return series
    .map((point, index) => {
      const x = padding + stepX * index;
      const y = padding + innerH - (point.maxGain / top) * innerH;
      return x.toFixed(1) + ',' + y.toFixed(1);
    })
    .join(' ');
}

/** 汇总面板顶部徽标需要的事实，不掺推测。 */
export function summarizeRun(detail) {
  if (!detail) return null;
  const rounds = detail.rounds ?? [];
  const result = detail.result ?? null;
  const finalRound = rounds[rounds.length - 1];
  const degradedFromRounds = rounds.reduce((sum, record) => sum + (record.degradedCount ?? (record.degraded ? 1 : 0)), 0);
  return {
    runId: detail.runId,
    status: detail.status,
    scenarioId: detail.meta?.scenarioId ?? null,
    roundCount: rounds.length,
    reason: result?.reason ?? null,
    converged: Boolean(result?.converged),
    firstEquilibriumRound: firstEquilibrium(rounds, result),
    finalMaxGain: finalRound ? Number(finalRound.maxGain) : null,
    intervenedRounds: rounds.filter((record) => record.intervened).length,
    channel: result?.channel ?? detail.meta?.channel ?? 'solver',
    degradedIntents: result?.degradedIntents ?? degradedFromRounds,
    degradedRounds:
      result?.degradedRounds ??
      rounds.filter((record) => (record.degradedCount ?? 0) > 0 || record.degraded).map((record) => record.round),
    breakerAtRound: result?.breakerAtRound ?? null,
    elapsedMs: result?.elapsedMs ?? null,
    avgLatencyMs: result?.avgLatencyMs ?? null,
  };
}
