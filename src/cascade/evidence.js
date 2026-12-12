/**
 * 分歧溯源与闭环校验。
 * 树的边：初始提案 → 审查质疑 → 裁决采纳或驳回。
 * 闭环率 = 终稿中明确给出采纳或驳回理由的异议数 / 本局全部 DISAGREE 异议数。
 * 只提到关键词但没表态，算未回应 —— 否则"闭环率"会虚高。
 */
import { DECISION, LIMITS } from './shared/constants.js';

const ACCEPT_WORDS = ['采纳', '接受', '已并入', '已补充', '纳入', '已修正', '同意该异议'];
const REJECT_WORDS = ['驳回', '不采纳', '不予采纳', '不接受', '不成立', '保留原方案', '无需修改'];
const PREFIX = /^(方案未处理[:：]|未处理[:：]|问题[:：]|异议[:：])\s*/;

function normalize(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * 从异议文本里抽可检索片段：英文词与 2 字以上的中文块，
 * 长片段再补末尾 2–3 字，避免"缺少压测"这类带修饰的表述在终稿里匹配不到"压测"。
 */
export function phrasesOf(text) {
  const source = normalize(text).replace(PREFIX, '');
  const parts = source
    .split(/[，。；、,.;:：—\-–()（）【】\[\]"'“”‘’\s/]+/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 2);
  const out = [];
  for (const part of parts) {
    out.push(part);
    if (part.length >= 4) out.push(part.slice(-2));
    if (part.length >= 7) out.push(part.slice(-3));
  }
  return [...new Set(out)].slice(0, 12);
}

function windowAround(text, index, radius = 120) {
  return text.slice(Math.max(0, index - radius), Math.min(text.length, index + radius));
}

/** 判定终稿对一条异议的处理：必须同时命中要点词与表态词。 */
export function judgeResponse(finalText, issue) {
  const text = normalize(finalText);
  if (!text) return { decision: DECISION.OPEN, reason: '终稿为空', answerSpan: null };
  const phrases = phrasesOf(issue.target || issue.suggestion || '');
  let hit = null;
  for (const phrase of phrases) {
    const index = text.indexOf(phrase);
    if (index >= 0) {
      hit = { phrase, index };
      break;
    }
  }
  if (!hit) return { decision: DECISION.OPEN, reason: '终稿没有提到这条异议', answerSpan: null };
  const near = windowAround(text, hit.index);
  const rejected = REJECT_WORDS.find((word) => near.includes(word));
  const accepted = ACCEPT_WORDS.find((word) => near.includes(word));
  const span = near.trim().slice(0, 240);
  if (rejected && !accepted) return { decision: DECISION.REJECTED, reason: '终稿驳回：出现「' + rejected + '」', answerSpan: span };
  if (accepted && !rejected) return { decision: DECISION.ACCEPTED, reason: '终稿采纳：出现「' + accepted + '」', answerSpan: span };
  if (accepted && rejected) {
    return { decision: DECISION.ACCEPTED, reason: '终稿同时出现采纳与驳回用语，按采纳记录', answerSpan: span };
  }
  return { decision: DECISION.OPEN, reason: '终稿提到了要点但没有给出采纳或驳回理由', answerSpan: span };
}

/** 把审查节点的 issues 摊平成溯源表。 */
export function collectIssues(nodes) {
  const rows = [];
  for (const run of nodes ?? []) {
    if (run.status !== 'disagree') continue;
    const issues = run.envelope?.issues ?? [];
    issues.forEach((issue, index) => {
      rows.push({
        id: run.nodeId + '-' + (index + 1),
        nodeId: run.nodeId,
        modelId: run.usedModelId ?? run.modelId ?? null,
        target: issue.target,
        suggestion: issue.suggestion ?? '',
        decision: DECISION.OPEN,
        reason: null,
        answerSpan: null,
        fixPass: 0,
      });
    });
  }
  return rows.slice(0, LIMITS.MAX_EVIDENCE_ROWS);
}

/**
 * 生成溯源表与闭环统计。
 * @param {object[]} nodes 轨迹节点
 * @param {string} finalText 终稿正文
 */
export function buildEvidence(nodes, finalText) {
  const issues = collectIssues(nodes).map((issue) => ({ ...issue, ...judgeResponse(finalText, issue) }));
  return { issues, closure: closureOf(issues), fixPasses: 0 };
}

export function closureOf(issues) {
  const total = issues.length;
  if (total === 0) return { responded: 0, total: 0, rate: null, note: '本局没有异议，分歧闭环率不适用' };
  const responded = issues.filter((issue) => issue.decision !== DECISION.OPEN).length;
  return { responded, total, rate: Number((responded / total).toFixed(4)), note: null };
}

export function openIssues(evidence) {
  return (evidence?.issues ?? []).filter((issue) => issue.decision === DECISION.OPEN);
}

/**
 * 补写后再判一次：补写只针对缺失条目，不增加整链重跑次数。
 * @param {object} evidence 现有溯源
 * @param {string} fixText 补写正文
 */
export function applyFixPass(evidence, fixText) {
  const issues = (evidence?.issues ?? []).map((issue) => {
    if (issue.decision !== DECISION.OPEN) return issue;
    const verdict = judgeResponse(fixText, issue);
    if (verdict.decision === DECISION.OPEN) return issue;
    return { ...issue, ...verdict, fixPass: (issue.fixPass ?? 0) + 1 };
  });
  return { issues, closure: closureOf(issues), fixPasses: (evidence?.fixPasses ?? 0) + 1 };
}

/** 溯源树：给面板画「初始提案 → 审查质疑 → 裁决处理」。 */
export function buildTree(nodes, evidence) {
  const proposer = (nodes ?? []).find((run) => run.role === 'proposer') ?? null;
  const reviewers = (nodes ?? []).filter((run) => run.role === 'reviewer');
  const judge = (nodes ?? []).find((run) => run.role === 'judge') ?? null;
  const byNode = new Map();
  for (const issue of evidence?.issues ?? []) {
    if (!byNode.has(issue.nodeId)) byNode.set(issue.nodeId, []);
    byNode.get(issue.nodeId).push(issue);
  }
  return {
    root: proposer ? { nodeId: proposer.nodeId, label: '初始提案', status: proposer.status } : null,
    reviews: reviewers.map((run) => ({
      nodeId: run.nodeId,
      status: run.status,
      issues: byNode.get(run.nodeId) ?? [],
      verdict: run.envelope?.status ?? null,
    })),
    judge: judge
      ? {
          nodeId: judge.nodeId,
          status: judge.status,
          executed: ['pass', 'disagree'].includes(judge.status),
          handled: (evidence?.issues ?? []).filter((issue) => issue.decision !== DECISION.OPEN).length,
          open: (evidence?.issues ?? []).filter((issue) => issue.decision === DECISION.OPEN).length,
        }
      : null,
  };
}
