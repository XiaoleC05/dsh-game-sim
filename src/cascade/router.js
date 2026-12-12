/**
 * 上下文路由器。每个节点拿到的是按规则裁剪后的材料，不是同一份完整记录：
 * - M1：原始问题 + 约束 + 技能
 * - M2：原始问题 + M1 核心方案
 * - Mk：原始问题 + M1 核心方案 + 前序 DISAGREE 摘要（已 PASS 的长文不再附上）
 * - MN：原始问题 + M1 核心方案 + 全部 DISAGREE 摘要
 * 盲审：送审材料里不出现前序模型的 model_id 与厂商名，统一称「待审方案」。
 */
import { MARK } from './shared/markers.js';
import { describeSkill } from './skills.js';
import { vendorOf } from './pool.js';
import { modelName } from './shared/model-ref.js';

const FORMAT_RULES = [
  '输出要求（违反即视为格式失败）：',
  '只输出一个 JSON 对象，不要 Markdown 代码围栏，不要 JSON 之外的任何解释。',
  '{"status":"PASS" 或 "DISAGREE","issues":[{"target":"针对的方案要点","suggestion":"修改建议"}],"body":"自然语言正文"}',
  'status 为 PASS 时 issues 必须是空数组；为 DISAGREE 时 issues 至少 1 条。',
].join('\n');

const CORE_LIMIT = 1600;

/** M1 的可引用核心方案：优先取 core 字段，截断到固定长度。 */
export function corePlanOf(nodeRun, limit = CORE_LIMIT) {
  if (!nodeRun) return '';
  const source = nodeRun.envelope?.core || nodeRun.envelope?.body || nodeRun.cleaned || '';
  return String(source).trim().slice(0, limit);
}

function questionBlock(task) {
  const rows = [MARK.QUESTION_OPEN, task.question.trim()];
  if (Array.isArray(task.constraints) && task.constraints.length > 0) {
    rows.push('', '硬约束：');
    for (const item of task.constraints) rows.push('- ' + item);
  }
  rows.push(MARK.QUESTION_CLOSE);
  return rows.join('\n');
}

/** 分歧摘要：每条 DISAGREE 只留一行，节点编号代替模型身份。 */
export function summarizeDisputes(reviewRuns) {
  const rows = [];
  for (const run of reviewRuns) {
    if (run.status !== 'disagree') continue;
    for (const issue of run.envelope?.issues ?? []) {
      rows.push('- [' + run.nodeId + '] ' + issue.target + (issue.suggestion ? ' —— 建议：' + issue.suggestion : ''));
    }
  }
  return rows.join('\n');
}

function disputesBlock(reviewRuns, opts = {}) {
  // 消融用：全量上下文传递时把前序正文原样附上，而不是只给异议摘要。
  if (opts.full) {
    const rows = [];
    for (const run of reviewRuns) {
      const body = String(run.envelope?.body ?? run.cleaned ?? '').trim();
      if (!body) continue;
      rows.push('[' + run.nodeId + '] ' + body);
    }
    if (rows.length === 0) return MARK.DISPUTES_OPEN + '\n（本节点之前没有前序材料）\n' + MARK.DISPUTES_CLOSE;
    return MARK.DISPUTES_OPEN + '\n全量上下文（前序节点完整正文）：\n' + rows.join('\n\n') + '\n' + MARK.DISPUTES_CLOSE;
  }
  const text = summarizeDisputes(reviewRuns);
  if (!text) return MARK.DISPUTES_OPEN + '\n（本节点之前没有异议）\n' + MARK.DISPUTES_CLOSE;
  const label = opts.all ? '全部异议摘要' : '前序异议摘要（已通过节点的正文不重复附上）';
  return MARK.DISPUTES_OPEN + '\n' + label + '：\n' + text + '\n' + MARK.DISPUTES_CLOSE;
}

function skillBlock(skill) {
  return MARK.SKILL_OPEN + '\n' + describeSkill(skill) + (skill.prompt ? '\n\n附加上下文：\n' + skill.prompt : '') + '\n' + MARK.SKILL_CLOSE;
}

/** M1 提案者提示。 */
export function buildProposerPrompt({ task, skill }) {
  const rows = [
    '[[ROLE:PROPOSER]]',
    '你是级联推演的 M1，主创提案者。你只负责提出初始方案，不做审查。',
    '',
    skillBlock(skill),
    '',
    questionBlock(task),
    '',
    '请给出：',
    '1. 核心方案（不超过 600 字，能被后续节点单独引用）；',
    '2. 完整正文，包含目标、路径、关键取舍与风险。',
    '',
    '输出格式：',
    '{"status":"PASS","issues":[],"core":"核心方案","body":"完整正文"}',
  ];
  return rows.join('\n');
}

/**
 * 审查者提示。
 * @param {{task: object, skill: object, corePlan: string, priorRuns: object[], nodeId: string, position: number, total: number, fullContext?: boolean}} input
 */
export function buildReviewerPrompt(input) {
  const { task, skill, corePlan, priorRuns, nodeId, position, total, fullContext } = input;
  const rows = [
    '[[ROLE:REVIEW]]',
    '你是级联推演的第 ' + position + ' 位审查者（' + nodeId + '，队列共 ' + total + ' 个节点）。',
    '你的任务是审查下面的「待审方案」，不要重写整份方案。',
    '',
    skillBlock(skill),
    '',
    questionBlock(task),
    '',
    MARK.PLAN_OPEN,
    '待审方案：',
    corePlan || '（提案者没有给出可引用的方案正文）',
    MARK.PLAN_CLOSE,
    '',
    disputesBlock(priorRuns, { all: false, full: Boolean(fullContext) }),
    '',
    FORMAT_RULES,
  ];
  return rows.join('\n');
}

/** 终局裁决提示。 */
export function buildJudgePrompt(input) {
  const { task, skill, corePlan, priorRuns, nodeId, fullContext } = input;
  const rows = [
    '[[ROLE:JUDGE]]',
    '你是级联推演的 ' + nodeId + '，终局裁决者。',
    '你要综合初始方案与全部异议，逐条给出采纳或驳回，并定稿。',
    '',
    skillBlock(skill),
    '',
    questionBlock(task),
    '',
    MARK.PLAN_OPEN,
    '初始核心方案：',
    corePlan || '（提案者没有给出可引用的方案正文）',
    MARK.PLAN_CLOSE,
    '',
    disputesBlock(priorRuns, { all: true, full: Boolean(fullContext) }),
    '',
    '要求：',
    '1. 每一条异议都要在正文里写清采纳还是驳回，并给出理由；',
    '2. 『异议处理』一节逐条列，格式为：- 采纳/驳回：<异议> —— 理由：<理由>；',
    '3. 若你认为方案必须整链重来，把 action 设为 "rerun"，否则设为 "final"；只有一次重跑机会。',
    '',
    FORMAT_RULES.replace('{"status"', '{"action":"final","status"'),
  ];
  return rows.join('\n');
}

/** 单模型直出（评测第 1 组）。不加载技能，不做审查。 */
export function buildSinglePrompt({ task }) {
  return [
    '[[ROLE:SINGLE]]',
    '直接回答下面的决策问题，给出可执行的方案。',
    '',
    questionBlock(task),
    '',
    '输出格式：',
    '{"status":"PASS","issues":[],"body":"方案正文"}',
  ].join('\n');
}

/** 补写：只针对终稿没回应的异议，最多一次，不重跑整链。 */
export function buildFixPrompt({ task, missing, finalBody }) {
  const rows = [
    '[[ROLE:JUDGE]]',
    '你是终局裁决者，需要补写上次定稿遗漏的异议回应。',
    '',
    questionBlock(task),
    '',
    '已定稿正文：',
    '---',
    String(finalBody ?? '').slice(0, 2000),
    '---',
    '',
    '以下异议在定稿中没有给出采纳或驳回理由：',
    ...missing.map((line) => '- ' + line),
    '',
    '要求：只针对上面这些异议写补充说明，每条都要明确「采纳」或「驳回」并给出理由。',
    '不要重复整份方案，不要输出 JSON，直接写纯文本。',
  ];
  return rows.join('\n');
}

/**
 * 盲审校验：送审提示里不许出现队列中任何前序节点的模型名、带路由的标识或厂商名。
 * 返回命中的敏感串，空数组代表干净。
 */
export function findBlindLeaks(prompt, queue, pool) {
  const text = String(prompt ?? '');
  const leaks = [];
  for (const node of queue ?? []) {
    const modelId = String(node.modelId ?? '');
    if (modelId && text.includes(modelId)) leaks.push(modelId);
    // 模型标识带 provider 前缀时，正文里只写裸模型名同样算泄漏。
    const bare = modelName(modelId);
    if (bare && bare !== modelId && text.includes(bare)) leaks.push(bare);
    const vendor = vendorOf(modelId, pool);
    if (vendor && vendor !== 'unknown' && text.toLowerCase().includes(vendor.toLowerCase())) leaks.push(vendor);
    if (node.fallbackModelId && text.includes(node.fallbackModelId)) leaks.push(node.fallbackModelId);
  }
  return [...new Set(leaks)];
}

/**
 * 把路由器规则做成可断言的函数：给定轨迹，返回每个节点应得的材料摘要。
 * 面板的「上下文裁剪说明」直接渲染它，测试也断言它。
 */
export function routeTable(task, runs) {
  const proposer = runs.find((run) => run.role === 'proposer');
  const core = corePlanOf(proposer);
  return runs.map((run) => {
    const before = runs.filter((item) => Number(item.order) < Number(run.order));
    if (run.role === 'proposer') return { nodeId: run.nodeId, materials: ['原始问题', '约束', '技能'], plan: null, disputes: 0 };
    if (run.role === 'judge') {
      return { nodeId: run.nodeId, materials: ['原始问题', 'M1 核心方案', '全部异议摘要'], plan: core ? '有' : '缺', disputes: before.filter((item) => item.status === 'disagree').length };
    }
    const disputes = before.filter((item) => item.status === 'disagree');
    const isFirstReviewer = run.order === 1;
    return {
      nodeId: run.nodeId,
      materials: isFirstReviewer ? ['原始问题', 'M1 核心方案'] : ['原始问题', 'M1 核心方案', '前序异议摘要'],
      plan: core ? '有' : '缺',
      disputes: disputes.length,
    };
  });
}
