import { settleArchitecture } from './scenarios/architecture.js';
import { settleProcurement } from './scenarios/procurement.js';
import { settleGovernance } from './scenarios/governance.js';
import { settleEveryday } from './scenarios/everyday.js';
import { settleDevteam } from './scenarios/devteam.js';
import { settleGame } from './scenarios/games.js';

export const PAYOFF_TYPES = ['capability-weights', 'compromise', 'threshold-public-good', 'effort-public-good', 'debt-weakest-link', 'split-cost', 'race', 'coordination'];

/** 按场景类型分发到各自的原始收益函数。 */
export function rawPayoffs(scenario, profile) {
  switch (scenario.payoff?.type) {
    case 'capability-weights':
      return settleArchitecture(scenario, profile);
    case 'compromise':
      return settleProcurement(scenario, profile);
    case 'threshold-public-good':
      return settleGovernance(scenario, profile);
    case 'effort-public-good':
      return settleEveryday(scenario, profile);
    case 'debt-weakest-link':
      return settleDevteam(scenario, profile);
    case 'split-cost':
    case 'race':
    case 'coordination':
      return settleGame(scenario, profile);
    default:
      throw new Error('未知的 payoff 类型：' + String(scenario.payoff?.type));
  }
}

/** 画像签名：用于稳定窗口与环检测，顺序固定。 */
export function profileSignature(scenario, profile) {
  return scenario.agents.map((agent) => String(profile[agent.id])).join('|');
}

/**
 * 单轮结算：π 由场景给出，U = (1−c)·π + c·mean(π)。
 * 纯函数：不修改入参，缺角色策略直接报错而不是静默填默认值。
 */
export function settle(scenario, roundStrategies, state) {
  for (const agent of scenario.agents) {
    if (!(agent.id in roundStrategies)) {
      throw new Error('结算缺少角色策略：' + agent.id);
    }
  }
  const payoffs = rawPayoffs(scenario, roundStrategies);
  const values = scenario.agents.map((agent) => payoffs[agent.id]);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const utilities = {};
  for (const agent of scenario.agents) {
    const cooperation = Math.min(1, Math.max(0, agent.cooperation ?? 0));
    utilities[agent.id] = (1 - cooperation) * payoffs[agent.id] + cooperation * mean;
  }
  const nextState = {
    round: (state?.round ?? 0) + 1,
    lastStrategies: { ...roundStrategies },
    history: [...(state?.history ?? []), profileSignature(scenario, roundStrategies)],
  };
  return { payoffs, utilities, nextState };
}