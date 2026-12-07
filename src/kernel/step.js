import { settle, profileSignature } from './payoff.js';
import { bestResponse } from './bestResponse.js';

/**
 * 单角色一步：只更新该角色策略，供 engine 在每个角色出招后立刻发 agent.intent。
 * 纯函数，不结算、不判终止。
 */
export function stepRole(scenario, state, roleId, strategy) {
  const agent = scenario.agents.find((a) => a.id === roleId);
  if (!agent) throw new Error('未知角色：' + String(roleId));
  if (!agent.strategies.includes(strategy)) {
    throw new Error('角色 ' + roleId + ' 不接受策略：' + String(strategy));
  }
  const strategies = { ...(state?.lastStrategies ?? {}) };
  strategies[roleId] = strategy;
  return { ...state, lastStrategies: strategies };
}

/**
 * 一轮收口：结算 + 逐角色增益 + 签名。solve 与 engine/run 共用。
 * gains[i] = 该角色改投最优响应能多拿的效用，maxGain 即 ε-纳什的判据。
 */
export function finalizeRound(scenario, state, roundStrategies, options = {}) {
  const { payoffs, utilities, nextState } = settle(scenario, roundStrategies, state);
  const gains = {};
  let maxGain = 0;
  for (const agent of scenario.agents) {
    const response = bestResponse(scenario, nextState, agent.id, options.seed);
    const gain = response.expectedUtility - utilities[agent.id];
    gains[agent.id] = Number(gain.toFixed(9));
    if (gain > maxGain) maxGain = gain;
  }
  return {
    payoffs,
    utilities,
    gains,
    maxGain: Number(maxGain.toFixed(9)),
    state: nextState,
    signature: profileSignature(scenario, roundStrategies),
    strategies: { ...roundStrategies },
  };
}
