/**
 * 轨迹追问。只回答本局已落盘的内容：节点信封、溯源树、指标。
 * 找不到依据就返回 null，由调用方给出"本局无法回答"的答复 —— 不编。
 */
import { DECISION } from '../shared/constants.js';

const NODE_PATTERN = /\bM(\d{1,2})\b/gi;
const WHY = /(为什么|为何|原因|理由|凭什么)/;

function findByNode(round, nodeId) {
  return (round?.nodes ?? []).find((run) => String(run.nodeId).toUpperCase() === nodeId.toUpperCase()) ?? null;
}

function statusText(status) {
  const map = {
    pass: 'PASS',
    disagree: 'DISAGREE',
    skipped: '未执行（被早停跳过）',
    failed: '失败',
    running: '推理中',
    pending: '待执行',
    idle: '未开始',
  };
  return map[status] ?? status;
}

function decisionText(decision) {
  const map = { [DECISION.ACCEPTED]: '采纳', [DECISION.REJECTED]: '驳回', [DECISION.OPEN]: '未回应' };
  return map[decision] ?? decision;
}

/** 问题里出现的节点编号，按出现顺序去重。 */
function nodesInQuestion(question) {
  const hits = [];
  for (const match of question.matchAll(NODE_PATTERN)) hits.push('M' + match[1]);
  return [...new Set(hits)];
}

function matchIssue(round, question) {
  const issues = round?.evidence?.issues ?? [];
  if (issues.length === 0) return null;
  let best = null;
  for (const issue of issues) {
    const parts = String(issue.target).split(/[，。；、,;：\s]+/).filter((part) => part.length >= 2);
    const score = parts.filter((part) => question.includes(part)).length;
    if (score > 0 && (!best || score > best.score)) best = { issue, score };
  }
  return best ? best.issue : null;
}

/**
 * @param {object} round 轨迹快照
 * @param {string} question 用户问题
 * @returns {{ text: string, citations: object[] } | null}
 */
export function answerTraceQuestion(round, question) {
  const text = String(question ?? '').trim();
  if (!text) return null;
  const nodes = nodesInQuestion(text);

  // 1. 问到指标
  if (/(通过率|异议率|闭环率|节省率|指标|token|耗时)/i.test(text)) {
    const metrics = round?.metrics ?? {};
    const percent = (value) => (value === null || value === undefined ? '不适用' : (value * 100).toFixed(1) + '%');
    const rows = [
      '审查通过率 ' + percent(metrics.passRate) + '，异议率 ' + percent(metrics.disagreeRate) + '。',
      '分歧闭环率 ' + percent(metrics.closureRate) + '。',
      '早停 Token 节省率 ' + percent(metrics.savedTokenRate) + '。',
      '累计 Token ' + (round?.budget?.usedTokens ?? 0) + ' / 警戒线 ' + (round?.budget?.limit ?? 0) + '。',
    ];
    return {
      text: rows.join('\n'),
      citations: [{ type: 'metric', roundId: round.roundId, nodeId: null }],
    };
  }

  // 2. 问到早停或裁决
  if (/(早停|跳过|裁决|定稿)/.test(text)) {
    const parts = [];
    if (round?.earlyStop) {
      parts.push('本局在审查链全部 PASS 后于 MN-1 早停，' + (round.skipped ?? []).join('、') + ' 未执行。');
    } else if (round?.judgeEntered) {
      parts.push('审查链出现 DISAGREE，因此进入 MN 裁决并定稿。');
    } else {
      parts.push('本局没有走到早停或裁决阶段。');
    }
    parts.push('最终方案来源：' + (round?.final?.source ?? '未记录') + '。');
    if (round?.budget?.truncated) parts.push('注意：本局发生过预算截断，后续节点未启动。');
    return { text: parts.join('\n'), citations: [{ type: 'pipeline', roundId: round.roundId, nodeId: null }] };
  }

  // 3. 问到某条异议的处理（带"异议/采纳/驳回/闭环"这类明确措辞）
  if (/(采纳|驳回|异议|闭环)/.test(text)) {
    const issue = matchIssue(round, text);
    if (issue) {
      const rows = [
        '异议「' + issue.target + '」由 ' + issue.nodeId + ' 提出。',
        '处理结果：' + decisionText(issue.decision) + '。',
        '理由：' + (issue.reason ?? '未记录') + '。',
      ];
      if (issue.answerSpan) rows.push('终稿对应片段：' + issue.answerSpan);
      if (issue.fixPass) rows.push('该条在第 ' + issue.fixPass + ' 次补写中才被回应。');
      return {
        text: rows.join('\n'),
        citations: [{ type: 'issue', roundId: round.roundId, nodeId: issue.nodeId, issueId: issue.id }],
      };
    }
    const closure = round?.evidence?.closure;
    if (closure) {
      return {
        text:
          closure.total === 0
            ? '本局没有异议，分歧闭环率不适用。'
            : '本局共 ' + closure.total + ' 条异议，终稿回应了 ' + closure.responded + ' 条，闭环率 ' + ((closure.rate ?? 0) * 100).toFixed(1) + '%。',
        citations: [{ type: 'closure', roundId: round.roundId, nodeId: null }],
      };
    }
  }

  // 4. 问到某个节点
  if (nodes.length > 0) {
    const nodeId = nodes[0];
    const run = findByNode(round, nodeId);
    if (!run) return null;
    const rows = [
      nodeId + ' 的角色是 ' + run.role + '，状态 ' + statusText(run.status) + '。',
      '实际模型：' + (run.usedModelId ?? run.modelId) + '，耗时 ' + (run.latencyMs ?? 0) + ' ms，Token ' + (run.tokens?.total ?? 0) + '。',
    ];
    if (run.envelope?.status) rows.push('信封 status：' + run.envelope.status + '。');
    if (run.failure?.message) rows.push('失败原因：' + run.failure.message + '。');
    if (run.skipReason === 'earlyStop') rows.push('该节点因早停未执行，不代表已经审查过。');
    if (run.envelope?.body) rows.push('正文摘录：' + String(run.envelope.body).slice(0, 300));
    return {
      text: rows.join('\n'),
      citations: [{ type: 'node', roundId: round.roundId, nodeId }],
    };
  }

  // 5. 只问「为什么」没指明对象：把本局异议清单摊开
  if (WHY.test(text)) {
    const issues = round?.evidence?.issues ?? [];
    if (issues.length > 0) {
      const rows = issues.map(
        (issue) => issue.nodeId + ' 提出「' + issue.target + '」：' + decisionText(issue.decision) + '，理由 ' + (issue.reason ?? '未记录'),
      );
      return {
        text: rows.join('\n'),
        citations: issues.map((issue) => ({ type: 'issue', roundId: round.roundId, nodeId: issue.nodeId, issueId: issue.id })),
      };
    }
  }

  return null;
}
