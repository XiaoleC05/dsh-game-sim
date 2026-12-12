/**
 * 面板用的瀑布与占比数据。指标口径在 metrics.js，这里只做展示整形：
 * 未执行节点保留在序列里并标出，避免读者把 skipped 当成已经审完。
 */
import { NODE_STATUS } from '../shared/constants.js';
import { timelineOf } from '../metrics.js';

const ROLE_LABEL = { proposer: '提案', reviewer: '审查', judge: '裁决' };

export function clusterTimeline(round) {
  const rows = timelineOf(round);
  const nodes = Array.isArray(round?.nodes) ? round.nodes : [];
  return rows.map((row, index) => {
    const run = nodes[index] ?? {};
    const executed = row.status === NODE_STATUS.PASS || row.status === NODE_STATUS.DISAGREE || row.status === NODE_STATUS.RUNNING;
    return {
      ...row,
      roleLabel: ROLE_LABEL[row.role] ?? row.role,
      executed,
      label: round?.skipped?.includes(row.nodeId) ? '未执行' : null,
      skipReason: run.skipReason ?? null,
      failure: run.failure?.message ?? null,
    };
  });
}
