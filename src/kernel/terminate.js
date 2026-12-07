import { TERMINATION } from '../shared/constants.js';

/** 环检测：当前签名在更早轮次出现过（只与非相邻轮次比较）。 */
function isCycle(records) {
  const n = records.length;
  if (n < 3) return false;
  const signature = records[n - 1].signature;
  for (let i = 0; i < n - 2; i++) {
    if (records[i].signature === signature) return true;
  }
  return false;
}

function stableWindowMet(records, window) {
  const n = records.length;
  if (n < window) return false;
  const slice = records.slice(n - window);
  return slice.every((record) => record.signature === slice[0].signature);
}

/**
 * 四条件终止判定，优先级 ε-纳什 > 稳定窗口 > 环检测 > 硬上限。
 * rounds.min 之前只报告原因、不结束（deferred），硬上限不受此限。
 */
export function evaluateTermination(scenario, records) {
  const termination = scenario.termination ?? {};
  const minRounds = scenario.rounds?.min ?? 1;
  const maxRounds = termination.maxRounds ?? scenario.rounds?.max ?? 12;
  const epsilon = termination.epsilon ?? 1e-6;
  const window = termination.stableWindow ?? 3;
  const n = records.length;
  if (n === 0) return { done: false, reason: null, deferred: false };

  const last = records[n - 1];
  let reason = null;
  if (last.maxGain < epsilon) reason = TERMINATION.EPSILON;
  else if (stableWindowMet(records, window)) reason = TERMINATION.STABLE;
  else if (isCycle(records)) reason = TERMINATION.CYCLE;
  else if (n >= maxRounds) reason = TERMINATION.MAX_ROUNDS;

  if (!reason) return { done: false, reason: null, deferred: false };
  if (n < minRounds && reason !== TERMINATION.MAX_ROUNDS) {
    return { done: false, reason, deferred: true };
  }
  return { done: true, reason, deferred: false };
}
