import { SCHEMA_VERSION, LIMITS } from '../shared/constants.js';
import { PAYOFF_TYPES } from './payoff.js';

/**
 * 场景契约校验：不抛异常，所有问题进 errors。
 * 校验只覆盖契约本身，不评价数值是否合理（那是场景作者的职责）。
 */
export function validateScenario(scenario) {
  const errors = [];
  const push = (message) => errors.push(message);

  if (!scenario || typeof scenario !== 'object') {
    return { ok: false, errors: ['场景必须是对象'] };
  }
  if (scenario.schemaVersion !== SCHEMA_VERSION) {
    push('schemaVersion 必须为 ' + SCHEMA_VERSION + '，当前为 ' + String(scenario.schemaVersion));
  }
  if (typeof scenario.id !== 'string' || !scenario.id) push('id 必须是非空字符串');
  if (typeof scenario.name !== 'string' || !scenario.name) push('name 必须是非空字符串');
  if (typeof scenario.question !== 'string' || !scenario.question) push('question 必须写清这个场景能帮你决定什么');

  const agents = Array.isArray(scenario.agents) ? scenario.agents : [];
  if (agents.length < LIMITS.MIN_AGENTS || agents.length > LIMITS.MAX_AGENTS) {
    push('agents 数量必须在 ' + LIMITS.MIN_AGENTS + '–' + LIMITS.MAX_AGENTS + ' 之间');
  }
  const seen = new Set();
  for (const agent of agents) {
    if (!agent || typeof agent.id !== 'string' || !agent.id) {
      push('每个 agent 必须有非空 id');
      continue;
    }
    if (seen.has(agent.id)) push('agent id 重复：' + agent.id);
    seen.add(agent.id);
    if (!Array.isArray(agent.strategies) || agent.strategies.length === 0) {
      push('agent ' + agent.id + ' 的 strategies 不能为空');
    } else if (agent.strategies.length > LIMITS.MAX_STRATEGIES) {
      push('agent ' + agent.id + ' 的策略数超过上限 ' + LIMITS.MAX_STRATEGIES);
    }
    const cooperation = agent.cooperation;
    if (typeof cooperation !== 'number' || cooperation < 0 || cooperation > 1) {
      push('agent ' + agent.id + ' 的 cooperation 必须在 [0,1] 内');
    }
  }

  const rounds = scenario.rounds ?? {};
  if (!Number.isInteger(rounds.min) || !Number.isInteger(rounds.max)) {
    push('rounds.min 与 rounds.max 必须是整数');
  } else if (rounds.min < 1 || rounds.min > rounds.max) {
    push('rounds 必须满足 1 ≤ min ≤ max');
  }

  if (!PAYOFF_TYPES.includes(scenario.payoff?.type)) {
    push('payoff.type 必须是 ' + PAYOFF_TYPES.join(' / '));
  } else if (!scenario.payoff.data || typeof scenario.payoff.data !== 'object') {
    push('payoff.data 必须存在');
  }

  const observation = scenario.observation ?? {};
  if (typeof observation.publicHistory !== 'boolean') push('observation.publicHistory 必须是布尔值');
  if (typeof observation.includePrivate !== 'boolean') push('observation.includePrivate 必须是布尔值');

  const termination = scenario.termination ?? {};
  const maxRounds = termination.maxRounds;
  if (!Number.isInteger(maxRounds) || maxRounds < 1) push('termination.maxRounds 必须是正整数');
  else if (rounds.max > maxRounds) push('rounds.max 不能超过 termination.maxRounds');
  if (!Number.isInteger(termination.stableWindow) || termination.stableWindow < 1) {
    push('termination.stableWindow 必须 ≥ 1');
  }
  if (typeof termination.epsilon !== 'number' || !(termination.epsilon > 0)) {
    push('termination.epsilon 必须大于 0');
  }

  if (!Array.isArray(scenario.outputs) || scenario.outputs.length === 0) {
    push('outputs 不能为空');
  }

  return { ok: errors.length === 0, errors };
}
