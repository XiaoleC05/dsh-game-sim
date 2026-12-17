import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  applyFixPass,
  buildEvidence,
  buildTree,
  closureOf,
  collectIssues,
  judgeResponse,
  openIssues,
  phrasesOf,
} from '../src/cascade/evidence.js';
import { buildDiffs, crossDiff, renderDiff, wordDiff } from '../src/cascade/diff.js';
import { aggregateMetrics, computeMetrics, estimateSkippedTokens, timelineOf } from '../src/cascade/metrics.js';
import { buildReport, composeFinal } from '../src/cascade/compose.js';
import { DECISION, NODE_STATUS } from '../src/cascade/shared/constants.js';

function node(over = {}) {
  return {
    nodeId: 'M1',
    role: 'proposer',
    modelId: 'm1',
    usedModelId: 'm1',
    status: NODE_STATUS.PASS,
    envelope: { status: 'PASS', issues: [], body: '初始方案正文' },
    cleaned: '初始方案正文',
    tokens: { input: 10, output: 10, total: 20 },
    latencyMs: 100,
    order: 0,
    ...over,
  };
}

function reviewer(nodeId, status, issues, body, order) {
  return node({
    nodeId,
    role: 'reviewer',
    status,
    order,
    envelope: { status: status === NODE_STATUS.DISAGREE ? 'DISAGREE' : 'PASS', issues, body },
    cleaned: body,
  });
}

function judge(nodeId, body, order) {
  return node({ nodeId, role: 'judge', status: NODE_STATUS.PASS, order, envelope: { status: 'PASS', issues: [], body }, cleaned: body });
}

function roundOf(nodes, over = {}) {
  const base = {
    roundId: 'task-1-r1-abc',
    taskId: 'task-1',
    index: 1,
    nodes,
    earlyStop: false,
    judgeEntered: true,
    skipped: [],
    budget: { usedTokens: 200, limit: 10_000, truncated: false, savedTokens: 0 },
    final: { body: '终稿', source: 'M4 定稿', judgeNodeId: 'M4' },
    evidence: { issues: [], closure: closureOf([]) },
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  const merged = { ...base, ...over };
  merged.evidence = merged.evidence ?? buildEvidence(merged.nodes, merged.final.body);
  merged.metrics = computeMetrics(merged);
  merged.diffs = buildDiffs(merged);
  return merged;
}

const taskOf = (queue = ['M1', 'M2', 'M3', 'M4']) => ({
  id: 'task-1',
  title: '拆不拆微服务',
  question: '单体订单系统要不要拆微服务？',
  constraints: ['迁移期不能停机'],
  scenarioId: 'architecture',
  skillId: 'arch-review',
  queue: queue.map((nodeId, index) => ({
    nodeId,
    role: index === 0 ? 'proposer' : index === queue.length - 1 ? 'judge' : 'reviewer',
    modelId: 'model-' + index,
    fallbackModelId: null,
  })),
  limits: { nodeTimeoutMs: 60_000, tokenLimit: 100_000, maxRerun: 1, blind: true },
});

test('evidence: 只有 DISAGREE 节点贡献异议，编号按节点与序号拼', () => {
  const nodes = [
    node(),
    reviewer('M2', NODE_STATUS.DISAGREE, [{ target: '缺少压测', suggestion: '补压测' }, { target: '缺少回滚', suggestion: '补回滚' }], '不同意', 1),
    reviewer('M3', NODE_STATUS.PASS, [], '同意', 2),
  ];
  const issues = collectIssues(nodes);
  assert.equal(issues.length, 2);
  assert.deepEqual(issues.map((issue) => issue.id), ['M2-1', 'M2-2']);
  assert.equal(issues[0].decision, DECISION.OPEN);
});

test('evidence: 终稿给出采纳或驳回才算回应，只提要点算未闭环', () => {
  const accepted = judgeResponse('异议处理：- 采纳：缺少压测 —— 理由：已补压测方案。', { target: '缺少压测' });
  assert.equal(accepted.decision, DECISION.ACCEPTED);
  const rejected = judgeResponse('异议处理：- 驳回：缺少压测 —— 理由：已有全链路压测。', { target: '缺少压测' });
  assert.equal(rejected.decision, DECISION.REJECTED);
  const neutral = judgeResponse('我们在压测上投入了很多。', { target: '缺少压测' });
  assert.equal(neutral.decision, DECISION.OPEN);
  assert.match(neutral.reason, /没有给出采纳或驳回理由/);
  const missing = judgeResponse('别的内容。', { target: '缺少压测' });
  assert.equal(missing.decision, DECISION.OPEN);
});

test('evidence: phrasesOf 去掉「方案未处理」前缀并保留可检索片段', () => {
  const rows = phrasesOf('方案未处理：缺少容量压测与压测环境');
  assert.ok(rows.includes('缺少容量压测与压测环境'));
  assert.ok(!rows.some((row) => row.startsWith('方案未处理')));
});

test('evidence: 闭环率分母是全部异议，无异议记不适用', () => {
  const empty = closureOf([]);
  assert.equal(empty.rate, null);
  assert.match(empty.note, /不适用/);
  const rows = [
    { decision: DECISION.ACCEPTED },
    { decision: DECISION.REJECTED },
    { decision: DECISION.OPEN },
  ];
  const stats = closureOf(rows);
  assert.equal(stats.total, 3);
  assert.equal(stats.responded, 2);
  assert.equal(stats.rate, 0.6667);
});

test('evidence: 补写只处理未闭环条目，且可重复判定', () => {
  const evidence = {
    issues: [
      { id: 'M2-1', nodeId: 'M2', target: '缺少压测', decision: DECISION.OPEN, reason: null },
      { id: 'M2-2', nodeId: 'M2', target: '缺少回滚', decision: DECISION.ACCEPTED, reason: '终稿采纳' },
    ],
    closure: closureOf([]),
    fixPasses: 0,
  };
  const fixed = applyFixPass(evidence, '补充说明：- 采纳：缺少压测 —— 理由：已加上。');
  assert.equal(fixed.issues[0].decision, DECISION.ACCEPTED);
  assert.equal(fixed.issues[0].fixPass, 1);
  assert.equal(fixed.issues[1].fixPass, undefined);
  assert.equal(fixed.closure.responded, 2);
  assert.equal(fixed.fixPasses, 1);
  assert.deepEqual(openIssues(fixed), []);
});

test('evidence: 溯源树把提案、审查、裁决串起来', () => {
  const nodes = [
    node(),
    reviewer('M2', NODE_STATUS.DISAGREE, [{ target: '缺少压测', suggestion: '补' }], '不同意', 1),
  ];
  const evidence = buildEvidence(nodes, '异议处理：- 采纳：缺少压测 —— 理由：已补。');
  const tree = buildTree(nodes, evidence);
  assert.equal(tree.root.nodeId, 'M1');
  assert.equal(tree.reviews.length, 1);
  assert.equal(tree.reviews[0].issues.length, 1);
  assert.equal(tree.judge, null);
  assert.equal(tree.reviews[0].verdict, 'DISAGREE');
});

test('diff: 词级差分能识别新增与删除，相同文本 ratio 为 0', () => {
  const same = wordDiff('一样的话', '一样的话');
  assert.equal(same.stats.ratio, 0);
  assert.ok(same.ops.every((op) => op.type === 'same'));
  const changed = wordDiff('补上压测与压测环境', '补上压测');
  assert.ok(changed.stats.removed > 0);
  assert.equal(changed.stats.added, 0);
  const rendered = renderDiff(changed);
  assert.ok(rendered.includes('-{'));
});

test('diff: 早停跳过的节点不插入相邻比较，但可被交叉对比选中', () => {
  const nodes = [
    node(),
    reviewer('M2', NODE_STATUS.PASS, [], '同意，方案可行', 1),
    node({ nodeId: 'M3', role: 'judge', status: NODE_STATUS.SKIPPED, envelope: null, cleaned: '', order: 2 }),
  ];
  const round = roundOf(nodes, { earlyStop: true, judgeEntered: false, skipped: ['M3'], final: { body: '同意，方案可行', source: 'M2 确认方案', judgeNodeId: null } });
  const diffs = buildDiffs(round);
  assert.equal(diffs.adjacent.length, 1);
  assert.equal(diffs.adjacent[0].from, 'M1');
  assert.equal(diffs.adjacent[0].to, 'M2');
  assert.deepEqual(diffs.skipped, ['M3']);
  const cross = crossDiff(round, 'M1', 'M3');
  assert.equal(cross.toExecuted, false);
  assert.ok(cross.note.includes('未执行'));
  assert.equal(crossDiff(round, 'M1', 'M9'), null);
});

test('metrics: 失败节点不进审查通过率与异议率分母', () => {
  const nodes = [
    node(),
    reviewer('M2', NODE_STATUS.PASS, [], '同意', 1),
    reviewer('M3', NODE_STATUS.DISAGREE, [{ target: '缺少压测', suggestion: '补' }], '不同意', 2),
    node({ nodeId: 'M4', role: 'reviewer', status: NODE_STATUS.FAILED, envelope: null, failure: { message: '超时' }, order: 3 }),
  ];
  const round = roundOf(nodes, { judgeEntered: false, final: { body: 'x', source: 'M1', judgeNodeId: null } });
  assert.equal(round.metrics.answeredReviewers, 2);
  assert.equal(round.metrics.failedReviewers, 1);
  assert.equal(round.metrics.passRate, 0.5);
  assert.equal(round.metrics.disagreeRate, 0.5);
});

test('metrics: 早停 Token 节省率只在早停时计算', () => {
  const nodes = [node(), reviewer('M2', NODE_STATUS.PASS, [], '同意', 1)];
  const early = roundOf(nodes, {
    earlyStop: true,
    judgeEntered: false,
    budget: { usedTokens: 300, limit: 10_000, truncated: false, savedTokens: 100 },
    final: { body: '同意', source: 'M2 确认方案', judgeNodeId: null },
  });
  assert.equal(early.metrics.savedTokenRate, 0.25);
  const late = roundOf(nodes, { earlyStop: false, budget: { usedTokens: 300, limit: 10_000, truncated: false, savedTokens: 100 } });
  assert.equal(late.metrics.savedTokenRate, null);
});

test('metrics: 瀑布图与占比数据自洽，聚合跳过不适用项', () => {
  const round = roundOf([node(), reviewer('M2', NODE_STATUS.PASS, [], '同意', 1)]);
  const timeline = timelineOf(round);
  assert.equal(timeline.length, 2);
  assert.equal(timeline.reduce((sum, row) => sum + row.msShare, 0).toFixed(4), '1.0000');
  const aggregate = aggregateMetrics([{ ...round.metrics, closureRate: 0.5 }, { ...round.metrics, closureRate: null }]);
  assert.equal(aggregate.count, 2);
  assert.equal(aggregate.closureRate, 0.5);
  assert.equal(aggregate.skipped.closureRate, 1);
  assert.equal(estimateSkippedTokens({ question: 'q' }, 'core', 'dispute', () => 5), 10);
});

test('compose: 早停取 MN-1 确认文本，短确认语回落到 M1 核心方案', () => {
  const task = taskOf();
  const nodes = [node({ envelope: { status: 'PASS', issues: [], body: 'M1 完整方案正文，足够长的一句话。', core: '核心方案' } }), reviewer('M2', NODE_STATUS.PASS, [], '同意，可以执行。', 1)];
  const early = composeFinal({ earlyStop: true, judgeEntered: false, nodes, budget: {} }, task);
  assert.equal(early.source, 'M3 确认通过，正文取 M1 核心方案');
  assert.equal(early.body, 'M1 完整方案正文，足够长的一句话。');

  const longConfirm = reviewer('M3', NODE_STATUS.PASS, [], '这是一段足够长的确认文本，明确认可方案的全部要点，并确认可以进入交付。', 2);
  const longResult = composeFinal({ earlyStop: true, judgeEntered: false, nodes: [node(), longConfirm], budget: {} }, task);
  assert.equal(longResult.source, 'M3 确认方案');
  assert.ok(longResult.body.includes('足够长的确认文本'));
});

test('compose: 裁决取 MN 定稿，预算截断回落到 M1 并标注', () => {
  const task = taskOf();
  const judged = composeFinal(
    { earlyStop: false, judgeEntered: true, nodes: [node(), judge('M4', '终局定稿正文', 3)], budget: {} },
    task,
  );
  assert.equal(judged.source, 'M4 定稿');
  assert.equal(judged.body, '终局定稿正文');
  const truncated = composeFinal(
    { earlyStop: false, judgeEntered: false, nodes: [node()], budget: { truncated: true } },
    task,
  );
  assert.match(truncated.source, /预算截断/);
});

test('compose: 报告包含议题、方案、异议表、早停原因、指标与复现说明', () => {
  const task = taskOf();
  const nodes = [
    node(),
    reviewer('M2', NODE_STATUS.DISAGREE, [{ target: '缺少容量压测', suggestion: '补压测' }], '不同意，缺少容量压测', 1),
    judge('M4', '异议处理：\n- 采纳：缺少容量压测 —— 理由：已补压测方案。', 3),
  ];
  const round = roundOf(nodes, {
    final: { body: '异议处理：\n- 采纳：缺少容量压测 —— 理由：已补压测方案。', source: 'M4 定稿', judgeNodeId: 'M4' },
  });
  const report = buildReport(round, task, { scenarioName: '软件架构选型', skillName: '软件架构评审', channel: '离线模拟', channelRequested: 'auto', channelFallback: true, channelReason: '测试回落' });
  assert.ok(report.startsWith('# 决策报告'));
  assert.ok(report.includes('## 1 议题与约束'));
  assert.ok(report.includes('## 4 异议处理（溯源）'));
  assert.ok(report.includes('采纳'));
  assert.ok(report.includes('## 7 指标'));
  assert.ok(report.includes('## 9 复现说明'));
  assert.ok(report.includes('通道 离线模拟（回落）'));
  assert.match(report, /通道来源：配置 auto/);
  assert.match(report, /fallback=true/);
  assert.match(report, /原因：测试回落/);
  assert.ok(report.includes('审查通过率'));
});

test('compose: 无异议时报告写不适用而不是 0%', () => {
  const task = taskOf();
  const nodes = [node(), reviewer('M2', NODE_STATUS.PASS, [], '同意，方案覆盖完整。', 1)];
  const round = roundOf(nodes, {
    earlyStop: true,
    judgeEntered: false,
    final: { body: '同意，方案覆盖完整。', source: 'M3 确认方案', judgeNodeId: null },
  });
  const report = buildReport(round, task, {});
  assert.ok(report.includes('分歧闭环率不适用') || report.includes('不适用'));
});
