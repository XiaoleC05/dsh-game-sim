import { hash32, makeRng, shuffle } from './rng.js';
import { bestResponse } from './bestResponse.js';
import { finalizeRound } from './step.js';
import { evaluateTermination } from './terminate.js';

/**
 * 整局离线求解：轮流最优响应（Best-Response Dynamics）。
 * 纯计算、无 I/O、无异步；同参数同 seed 结果逐字节一致。
 */
export function solve(scenario, opts = {}) {
  const seed = opts.seed ?? 1;
  const termination = scenario.termination ?? {};
  const maxRounds = opts.maxRounds ?? termination.maxRounds ?? scenario.rounds?.max ?? 12;
  const order = opts.order ?? 'fixed';

  const initRng = makeRng(hash32(seed, 'init'));
  const profile = {};
  for (const agent of scenario.agents) {
    profile[agent.id] = agent.strategies[Math.floor(initRng() * agent.strategies.length) % agent.strategies.length];
  }

  const records = [];
  let state = { round: 0, lastStrategies: { ...profile }, history: [] };
  let firstEquilibriumRound = null;
  let reason = 'maxRounds';

  for (let round = 1; round <= maxRounds; round++) {
    const sequence =
      order === 'random'
        ? shuffle(scenario.agents.map((a) => a.id), makeRng(hash32(seed, 'order', round)))
        : scenario.agents.map((a) => a.id);
    for (const roleId of sequence) {
      const response = bestResponse(scenario, { lastStrategies: profile }, roleId, seed);
      profile[roleId] = response.strategy;
    }
    const result = finalizeRound(scenario, { round, lastStrategies: { ...profile }, history: [] }, profile, { seed });
    const record = {
      round,
      strategies: { ...profile },
      payoffs: result.payoffs,
      utilities: result.utilities,
      gains: result.gains,
      maxGain: result.maxGain,
      signature: result.signature,
    };
    records.push(record);
    if (firstEquilibriumRound === null && result.maxGain < (termination.epsilon ?? 1e-6)) {
      firstEquilibriumRound = round;
    }
    const verdict = evaluateTermination(scenario, records);
    state = { round, lastStrategies: { ...profile }, history: records.map((r) => r.signature) };
    if (verdict.done) {
      reason = verdict.reason;
      break;
    }
    reason = verdict.reason ?? 'maxRounds';
  }

  const last = records[records.length - 1];
  const converged = reason === 'epsilon' || reason === 'stable';
  return {
    rounds: records,
    converged,
    epsilon: last ? last.maxGain : Number.POSITIVE_INFINITY,
    reason,
    firstEquilibriumRound,
    finalState: state,
  };
}
