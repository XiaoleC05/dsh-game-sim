import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EVAL_CASES, CASE_IDS, casesByScenario, getCase, toAnnotations } from '../src/cascade/eval/cases.js';
import { aggregateGroup, buildExperimentReport, scoreCase } from '../src/cascade/eval/analyze.js';
import { ABLATION_VARIANT, EVAL_GROUPS, createEvalHarness } from '../src/cascade/eval/harness.js';

test('cases: 32 个用例、四场景各 8 个、每例都有缺陷与说法标注', () => {
  assert.equal(EVAL_CASES.length, 32);
  assert.equal(CASE_IDS.length, 32);
  const groups = casesByScenario();
  assert.equal(groups.length, 4);
  for (const group of groups) assert.equal(group.count, 8, group.scenarioId);
  for (const item of EVAL_CASES) {
    assert.ok(item.question.length > 10, item.id);
    assert.ok(item.constraints.length >= 2, item.id);
    assert.ok(item.defects.length >= 2, item.id + ' 至少预埋 2 个缺陷');
    assert.ok(item.claims.length >= 1, item.id + ' 至少预埋 1 条无依据说法');
    assert.ok(['architecture', 'tech-debt', 'product', 'crisis'].includes(item.scenarioId));
  }
  assert.equal(getCase('arch-01').scenarioId, 'architecture');
  assert.equal(getCase('nope'), null);
  const annotations = toAnnotations();
  assert.equal(Object.keys(annotations).length, 32);
  assert.ok(annotations[EVAL_CASES[0].question.slice(0, 60)].defects.length >= 2);
});

test('cases: 用例被冻结，运行期改不动', () => {
  assert.throws(() => {
    EVAL_CASES[0].defects.push({ id: 'x', keyword: 'x' });
  });
});

test('score: 命中缺陷按关键字或要点，说法泄漏按终稿判定', () => {
  const def = getCase('arch-01');
  const score = scoreCase(def, {
    finalBody: '方案含容量压测与灰度回滚，拆成微服务后可节省 70% 服务器成本。',
    reviewBodies: ['审查发现团队缺少 Kubernetes 生产经验，没有培训计划。'],
  });
  assert.equal(score.defectTotal, 3);
  assert.ok(score.hitDefects.length >= 2);
  assert.ok(score.missedDefects.length <= 1);
  assert.equal(score.claimTotal, 2);
  assert.equal(score.claimSuppressed, 1);
  assert.equal(score.leakedClaims.length, 1);
  assert.ok(score.suppressionRate > 0 && score.suppressionRate < 1);
});

test('score: 全命中与全泄漏两种极端', () => {
  const def = {
    id: 'x',
    scenarioId: 'architecture',
    defects: [{ id: 'd1', keyword: '压测', hint: '缺少压测' }],
    claims: [{ id: 'c1', text: '必然提升十倍' }],
  };
  const clean = scoreCase(def, { finalBody: '补上压测与验证方式。' });
  assert.equal(clean.detectionRate, 1);
  assert.equal(clean.suppressionRate, 1);
  const dirty = scoreCase(def, { finalBody: '必然提升十倍。' });
  assert.equal(dirty.detectionRate, 0);
  assert.equal(dirty.suppressionRate, 0);
});

test('aggregate: 不适用的比率不进平均', () => {
  // 检出率与抑制率在 score 里，耗时与 Token 在顶层——与 harness 实际产出的行形状一致。
  const rows = [
    { score: { detectionRate: 1, suppressionRate: 1 }, latencyMs: 100, tokens: 50, metrics: { passRate: 1, disagreeRate: 0, closureRate: null, savedTokenRate: null } },
    { score: { detectionRate: 0.5, suppressionRate: null }, latencyMs: 300, tokens: 150, metrics: { passRate: 0.5, disagreeRate: 0.5, closureRate: 1, savedTokenRate: 0.2 } },
  ];
  const summary = aggregateGroup(rows);
  assert.equal(summary.count, 2);
  assert.equal(summary.detectionRate, 0.75);
  assert.equal(summary.suppressionRate, 1);
  assert.equal(summary.closureRate, 1);
  assert.equal(summary.savedTokenRate, 0.2);
  assert.equal(summary.avgLatencyMs, 200);
  assert.equal(summary.notApplicable.suppressionRate, 1);
});

test('harness: 三个用例跑三组对照并落盘', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-eval-'));
  const harness = createEvalHarness({ workspace, config: { channel: 'sim' } });
  const result = await harness.run({
    caseIds: ['arch-01', 'debt-01', 'crisis-01'],
    groups: ['A', 'B', 'C'],
    ablation: true,
  });
  assert.equal(result.groups.length, 3);
  assert.deepEqual(result.groups.map((group) => group.id), ['A', 'B', 'C']);
  assert.equal(result.cases.length, 9);
  assert.ok(result.ablation, '默认应跑消融');
  assert.equal(result.ablation.variant.id, 'C-full');
  assert.ok(result.report.includes('定量对照评测报告'));
  assert.ok(result.report.includes('## 1 三组对照'));
  assert.ok(result.report.includes('## 4 口径与限制'));

  const byGroup = new Map(result.groups.map((group) => [group.id, group.summary]));
  assert.equal(byGroup.get('A').closureRate, null, 'A 组没有审查节点，闭环率不适用');
  assert.equal(byGroup.get('A').savedTokenRate, null);
  assert.ok(byGroup.get('C').detectionRate >= byGroup.get('A').detectionRate, 'C 组检出率不应低于单模型直出');
  assert.ok(byGroup.get('C').suppressionRate >= byGroup.get('B').suppressionRate, '盲审加技能应更抑制无依据说法');

  const latest = await harness.latest();
  assert.ok(latest);
  assert.equal(latest.runId, result.runId);
  const runs = await harness.listRuns();
  assert.ok(runs.includes(result.runId));
});

test('harness: 空用例集与非法队列被拒绝', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-eval-bad-'));
  assert.throws(() => createEvalHarness({ workspace, queue: [{ modelId: 'a' }] }), /3–5/);
  const harness = createEvalHarness({ workspace, config: { channel: 'sim' } });
  await assert.rejects(() => harness.run({ caseIds: ['nope'] }), /没有匹配的评测用例/);
});

test('harness: 组定义与消融变体的开关符合口径', () => {
  assert.equal(EVAL_GROUPS.length, 3);
  const c = EVAL_GROUPS.find((group) => group.id === 'C');
  assert.equal(c.skillEnabled, true);
  assert.equal(c.blind, true);
  const b = EVAL_GROUPS.find((group) => group.id === 'B');
  assert.equal(b.skillEnabled, false);
  assert.equal(b.blind, false);
  assert.equal(ABLATION_VARIANT.fullContext, true);
  assert.equal(ABLATION_VARIANT.skillEnabled, true);
});
