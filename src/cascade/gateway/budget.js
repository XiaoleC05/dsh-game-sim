/**
 * 任务级 Token 预算。启动下一个节点前检查一次，超过警戒线就不再启动后续节点，
 * 已完成的节点照常进入合成，报告里标预算截断。
 */
import { LIMITS } from '../shared/constants.js';

export function createBudget(options = {}) {
  const limit = Number.isFinite(Number(options.limit)) ? Math.max(0, Number(options.limit)) : LIMITS.DEFAULT_TOKEN_LIMIT;
  let used = 0;
  const nodes = [];

  return {
    limit,
    get used() {
      return used;
    },
    get remaining() {
      return Math.max(0, limit - used);
    },
    get exceeded() {
      return used >= limit;
    },
    /** 记账并返回本次之后的快照。 */
    charge(nodeId, tokens) {
      const value = Math.max(0, Math.round(Number(tokens) || 0));
      used += value;
      nodes.push({ nodeId, tokens: value, usedAfter: used });
      return this.snapshot();
    },
    canStart() {
      return used < limit;
    },
    snapshot() {
      return { usedTokens: used, limit, exceeded: used >= limit, perNode: [...nodes] };
    },
  };
}
