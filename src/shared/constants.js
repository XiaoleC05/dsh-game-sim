/** 全局常量：schema 版本、事件名、错误码、内核边界。 */

export const SCHEMA_VERSION = 1;

export const EVENT = Object.freeze({
  RUN_START: 'run.start',
  ROUND_START: 'round.start',
  AGENT_INTENT: 'agent.intent',
  SETTLE: 'settle',
  ROUND_END: 'round.end',
  INTERVENE: 'intervene',
  TERMINATE: 'terminate',
  ERROR: 'error',
});

export const TERMINATION = Object.freeze({
  EPSILON: 'epsilon',
  STABLE: 'stable',
  CYCLE: 'cycle',
  MAX_ROUNDS: 'maxRounds',
});

/** 用户可见文案集中在此，界面与报告都从这里取。 */
export const ERRORS = Object.freeze({
  SCENARIO_INVALID: '场景配置不合法',
  LLM_TIMEOUT: '模型响应超时，已沿用上一轮策略',
  LLM_BAD_JSON: '模型返回非合法 JSON，已降级并沿用上一轮策略',
  LLM_OUT_OF_RANGE: '模型给出了场景外的策略，已按置信度回落',
  LLM_ERROR: '模型通道出错，已降级并沿用上一轮策略',
  LLM_BREAKER: '全局耗时超过上限，剩余轮次切回确定性求解器',
  LLM_UNAVAILABLE: '没有可用的模型通道，已回退确定性求解器',
  RUN_NOT_FOUND: '找不到该局推演',
  RUN_TERMINATED: '本局已结束，无法继续干预',
});

export const LIMITS = Object.freeze({
  MIN_AGENTS: 3,
  MAX_AGENTS: 8,
  MAX_STRATEGIES: 32,
  DEFAULT_EPSILON: 1e-6,
});

export const DEFAULT_COOPERATION = 0.25;
