/**
 * 指标口径。四个比率都在这里算，报告、面板、评测共用同一份实现。
 * - 审查通过率 / 异议率：分母是成功返回信封的审查节点，失败节点不进入
 * - 分歧闭环率：无异议时记 null（不适用），汇总时跳过
 * - 早停 Token 节省率：只在发生早停的任务上计算
 */
export const METRIC_NOTE = Object.freeze({
  passRate: '成功返回信封且 status=PASS 的审查节点数 ÷ 成功返回信封的审查节点数',
  disagreeRate: '成功返回信封且 status=DISAGREE 的审查节点数 ÷ 同一分母',
  closureRate: '终稿给出采纳或驳回理由的异议数 ÷ 本局全部 DISAGREE 异议数',
  savedTokenRate: '被跳过的 MN 估算 Token ÷（实际消耗 Token + 该估算 Token），仅早停任务',
});

function ratio(part, total) {
  if (!Number.isFinite(total) || total <= 0) return null;
  return Number((part / total).toFixed(4));
}

/** 估算被早停跳过的 MN 会消耗多少 Token：输入按 问题 + 核心方案 + 异议摘要。 */
export function estimateSkippedTokens(task, corePlan, disputeText, estimator) {
  const prompt = [task?.question ?? '', corePlan ?? '', disputeText ?? ''].join('\n');
  const input = typeof estimator === 'function' ? estimator(prompt) : Math.round(prompt.length / 2);
  // 输出按核心里程碑估算：裁决正文通常与核心方案同量级。
  const output = typeof estimator === 'function' ? estimator(corePlan ?? '') : Math.round(String(corePlan ?? '').length / 2);
  return input + output;
}

export function computeMetrics(round) {
  const nodes = Array.isArray(round?.nodes) ? round.nodes : [];
  const reviewers = nodes.filter((run) => run.role === 'reviewer');
  const answered = reviewers.filter((run) => run.status === 'pass' || run.status === 'disagree');
  const passed = answered.filter((run) => run.status === 'pass').length;
  const disagreed = answered.filter((run) => run.status === 'disagree').length;
  const failed = reviewers.filter((run) => run.status === 'failed').length;
  const closureRate = round?.evidence?.closure?.rate ?? null;
  const used = Number(round?.budget?.usedTokens ?? 0);
  const saved = Number(round?.budget?.savedTokens ?? 0);
  const savedTokenRate = round?.earlyStop && saved > 0 ? Number((saved / (used + saved)).toFixed(4)) : null;
  return {
    passRate: ratio(passed, answered.length),
    disagreeRate: ratio(disagreed, answered.length),
    closureRate,
    savedTokenRate,
    answeredReviewers: answered.length,
    failedReviewers: failed,
    reviewerCount: reviewers.length,
    usedTokens: used,
    savedTokens: saved,
    earlyStop: Boolean(round?.earlyStop),
    judgeEntered: Boolean(round?.judgeEntered),
    note: round?.evidence?.closure?.note ?? null,
  };
}

/** 节点耗时瀑布图与 Token 占比，面板手绘 SVG 直接吃。 */
export function timelineOf(round) {
  const nodes = Array.isArray(round?.nodes) ? round.nodes : [];
  const totalMs = nodes.reduce((sum, run) => sum + Number(run.latencyMs ?? 0), 0);
  const totalTokens = nodes.reduce((sum, run) => sum + Number(run.tokens?.total ?? 0), 0);
  return nodes.map((run) => ({
    nodeId: run.nodeId,
    role: run.role,
    status: run.status,
    modelId: run.usedModelId ?? run.modelId,
    latencyMs: Number(run.latencyMs ?? 0),
    tokens: Number(run.tokens?.total ?? 0),
    msShare: totalMs > 0 ? Number((Number(run.latencyMs ?? 0) / totalMs).toFixed(4)) : 0,
    tokenShare: totalTokens > 0 ? Number((Number(run.tokens?.total ?? 0) / totalTokens).toFixed(4)) : 0,
  }));
}

/** 汇总多条轨迹的指标，跳过记 null 的任务（不适用）。 */
export function aggregateMetrics(rows) {
  const usable = rows.filter(Boolean);
  const average = (key) => {
    const values = usable.map((row) => row[key]).filter((value) => value !== null && Number.isFinite(value));
    if (values.length === 0) return null;
    return Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(4));
  };
  return {
    count: usable.length,
    passRate: average('passRate'),
    disagreeRate: average('disagreeRate'),
    closureRate: average('closureRate'),
    savedTokenRate: average('savedTokenRate'),
    skipped: {
      passRate: usable.filter((row) => row.passRate === null).length,
      closureRate: usable.filter((row) => row.closureRate === null).length,
      savedTokenRate: usable.filter((row) => row.savedTokenRate === null).length,
    },
  };
}
