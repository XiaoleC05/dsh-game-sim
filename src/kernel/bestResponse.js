import { hash32, makeRng, shuffle } from './rng.js';
import { settle } from './payoff.js';

function softmax(scores, temperature) {
  const values = Object.values(scores);
  const top = Math.max(...values);
  const weights = {};
  let total = 0;
  for (const [key, score] of Object.entries(scores)) {
    const w = Math.exp((score - top) / temperature);
    weights[key] = w;
    total += w;
  }
  for (const key of Object.keys(weights)) weights[key] /= total;
  return weights;
}

/**
 * 单角色最优响应（轮流调度用）。
 * 期望效用按其他人当前策略确定化计算；temperature > 0 时给出 softmax 分布，
 * seed 只影响并列最优的取舍顺序，不引入额外随机。
 */
export function bestResponse(scenario, currentState, roleId, seed, options = {}) {
  const agent = scenario.agents.find((a) => a.id === roleId);
  if (!agent) throw new Error('未知角色：' + String(roleId));
  const temperature = options.temperature ?? 0;
  const base = currentState?.lastStrategies ?? {};
  const profile = {};
  for (const a of scenario.agents) {
    profile[a.id] = base[a.id] ?? a.strategies[0];
  }
  const order =
    seed === undefined
      ? agent.strategies.slice()
      : shuffle(agent.strategies, makeRng(hash32(seed, 'tie', roleId)));
  const expected = {};
  let best = null;
  let bestUtility = -Infinity;
  for (const strategy of order) {
    const trial = { ...profile, [roleId]: strategy };
    const { utilities } = settle(scenario, trial);
    expected[strategy] = utilities[roleId];
    if (expected[strategy] > bestUtility + 1e-12) {
      bestUtility = expected[strategy];
      best = strategy;
    }
  }
  let distribution;
  if (temperature > 0) {
    distribution = softmax(expected, temperature);
  } else {
    distribution = {};
    for (const strategy of agent.strategies) distribution[strategy] = 0;
    distribution[best] = 1;
  }
  return { strategy: best, distribution, expectedUtility: bestUtility, expected };
}
