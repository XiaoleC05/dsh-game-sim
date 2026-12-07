/** 意图解析的通用件：硬超时与降级兜底，纯函数 + 定时器，不碰 node:* 与 adapter。 */
import { makeRng, hash32 } from '../kernel/rng.js';

export const LLM_TIMEOUT_MS = 8000;
export const LLM_BREAKER_MS = 75000;

/**
 * 硬超时：到点就返回 { timeout: true }，不等底层 promise 收拾干净。
 * 底层若永不 settle（或忽略 AbortSignal），这里也能保证本局继续往下走。
 */
export function withDeadline(promise, ms) {
  const settled = Promise.resolve(promise).then(
    (value) => ({ ok: true, value }),
    (error) => ({ ok: false, error }),
  );
  if (!Number.isFinite(ms) || ms <= 0) return settled;
  let timer = null;
  const guard = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, timeout: true }), ms);
  });
  return Promise.race([settled, guard]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/** 均匀分布 + 按种子确定性地挑一个，保证首轮兜底也可复现。 */
export function uniformIntent(agent, round, seed) {
  const strategies = agent.strategies;
  const weight = 1 / strategies.length;
  const distribution = Object.fromEntries(strategies.map((strategy) => [strategy, weight]));
  const rng = makeRng(hash32(seed, 'llm-fallback', round, agent.id));
  const strategy = strategies[Math.floor(rng() * strategies.length) % strategies.length];
  return { strategy, distribution, fallback: 'uniform' };
}

/** 降级兜底：第二轮起沿用上一轮策略，首轮回落均匀分布。 */
export function fallbackIntent(agent, round, lastStrategies, seed) {
  const previous = lastStrategies?.[agent.id];
  if (round > 1 && previous != null && agent.strategies.includes(previous)) {
    return {
      strategy: previous,
      distribution: Object.fromEntries(agent.strategies.map((strategy) => [strategy, strategy === previous ? 1 : 0])),
      fallback: 'previous',
    };
  }
  return uniformIntent(agent, round, seed);
}

/** 单点策略转成 one-hot 分布，供面板显示确定性选择。 */
export function oneHot(agent, strategy) {
  return Object.fromEntries(agent.strategies.map((item) => [item, item === strategy ? 1 : 0]));
}
