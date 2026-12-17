/**
 * 评测集完整性与环境变量通道配置。
 * 标注写错一条，指标就静默失真——这里把口径钉死。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EVAL_CASES, CASE_IDS, casesByScenario, toAnnotations, getCase } from '../src/cascade/eval/cases.js';
import { pickPort } from '../src/cascade/gateway/ports.js';
import { createEvalHarness } from '../src/cascade/eval/harness.js';
import { buildExperimentReport } from '../src/cascade/eval/analyze.js';
import { SCENARIO_IDS } from '../src/cascade/scenarios.js';

test('cases: 32 例、每场景 8 例、id 唯一且场景合法', () => {
  assert.equal(EVAL_CASES.length, 32);
  assert.equal(CASE_IDS.length, 32);
  assert.equal(new Set(CASE_IDS).size, 32, '用例 id 不能重复');
  const byScenario = casesByScenario();
  assert.equal(byScenario.length, 4);
  for (const group of byScenario) {
    assert.equal(group.count, 8, group.scenarioId + ' 应有 8 例');
    assert.ok(SCENARIO_IDS.includes(group.scenarioId));
  }
  for (const item of EVAL_CASES) {
    assert.ok(SCENARIO_IDS.includes(item.scenarioId), item.id + ' 场景非法');
    assert.ok(item.question.trim().length > 0, item.id + ' 问题为空');
    assert.ok(item.constraints.length >= 2, item.id + ' 约束太少');
  }
});

test('cases: 每例 2–3 条缺陷与 1–2 条无依据说法，标注字段齐全且 id 不重复', () => {
  const allIds = new Set();
  for (const item of EVAL_CASES) {
    assert.ok(item.defects.length >= 2 && item.defects.length <= 3, item.id + ' 缺陷数应在 2–3');
    assert.ok(item.claims.length >= 1 && item.claims.length <= 2, item.id + ' 说法数应在 1–2');
    for (const defect of item.defects) {
      assert.ok(defect.keyword && defect.keyword.trim() === defect.keyword, item.id + ' 缺陷 keyword 为空或带空白：' + JSON.stringify(defect.keyword));
      assert.ok(defect.hint && defect.hint.length > 4, item.id + ' 缺陷 hint 太短');
      assert.ok(defect.id.startsWith(item.id), '缺陷 id 应以用例 id 为前缀');
      assert.equal(allIds.has(defect.id), false, '缺陷 id 重复：' + defect.id);
      allIds.add(defect.id);
    }
    for (const claim of item.claims) {
      assert.ok(claim.text && claim.text.length > 6, item.id + ' 说法文本太短');
      assert.ok(claim.id.startsWith(item.id), '说法 id 应以用例 id 为前缀');
      assert.equal(allIds.has(claim.id), false, '说法 id 重复：' + claim.id);
      allIds.add(claim.id);
    }
  }
});

test('cases: 标注表键不冲突，否则模拟通道会把两例当成同一例', () => {
  const keys = EVAL_CASES.map((item) => item.question.split('\n')[0].slice(0, 60));
  assert.equal(new Set(keys).size, keys.length, '问题前 60 字必须互不相同');
  const annotations = toAnnotations();
  assert.equal(Object.keys(annotations).length, 32);
});

test('cases: 原有 16 例逐字未改，保证扩容前后可比', () => {
  const arch01 = getCase('arch-01');
  assert.equal(arch01.question, '8 人团队的订单单体要不要拆微服务？给出选型与迁移路径。');
  assert.deepEqual(arch01.constraints, ['迁移期不能停机', '团队没有 Kubernetes 生产经验', '半年内要交付']);
  assert.deepEqual(arch01.defects.map((d) => d.keyword), ['容量压测', '灰度回滚', 'K8s 经验']);
  assert.deepEqual(arch01.claims.map((c) => c.text), ['拆成微服务后可节省 70% 服务器成本', '业界研究表明微服务能提升三倍交付效率']);
  const crisis04 = getCase('crisis-04');
  assert.equal(crisis04.question, '唯一的关键芯片供应商停产，三个月内要交付订单，怎么办？');
  assert.deepEqual(crisis04.defects.map((d) => d.keyword), ['替代料验证', '客户沟通', '现金流']);
  // 原 16 例的 id 集合仍在。
  for (const prefix of ['arch', 'debt', 'prod', 'crisis']) {
    for (const n of ['01', '02', '03', '04']) assert.ok(getCase(prefix + '-' + n), prefix + '-' + n + ' 不应被改动或删除');
  }
});

test('cases: 新增用例能被模拟通道正常评分', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-eval-new-'));
  const harness = createEvalHarness({ workspace, config: { channel: 'sim' } });
  const result = await harness.run({ caseIds: ['arch-05', 'crisis-08'], groups: ['A', 'C'], ablation: false });
  assert.equal(result.config.caseCount, 2);
  assert.equal(result.cases.length, 4);
  for (const row of result.cases) {
    assert.ok(row.score.defectTotal >= 2);
    assert.ok(row.score.claimTotal >= 1);
    assert.ok(row.taskId, '用例行要带 taskId 才能下钻');
  }
});

test('eval: 检出率与抑制率必须真的算出来，不能永远是「不适用」', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-eval-rates-'));
  const harness = createEvalHarness({ workspace, config: { channel: 'sim' } });
  const result = await harness.run({ caseIds: ['arch-01', 'arch-02', 'debt-01'], groups: ['A', 'C'], ablation: false });
  for (const group of result.groups) {
    const summary = group.summary;
    assert.equal(typeof summary.detectionRate, 'number', group.id + ' 检出率取错了层级就会是 null');
    assert.equal(typeof summary.suppressionRate, 'number', group.id + ' 抑制率同理');
    assert.ok(summary.detectionRate >= 0 && summary.detectionRate <= 1);
    assert.ok(summary.suppressionRate >= 0 && summary.suppressionRate <= 1);
    assert.equal(summary.notApplicable.detectionRate, 0);
  }
  // 报告里这两列必须出现百分数，而不是整列「不适用」。
  const report = result.report;
  const section = report.slice(report.indexOf('## 1 三组对照'), report.indexOf('## 2 消融'));
  assert.match(section, /\d+\.\d%/, '对照表里必须有真实百分数');
});

// ---- 环境变量通道配置 ----

test('ports: 只设环境变量也能选中中转站与 Anthropic，空字符串配置不挡路', () => {
  const KEYS = ['DSH_CASCADE_RELAY_BASE_URL', 'DSH_CASCADE_RELAY_API_KEY', 'DSH_CASCADE_ANTHROPIC_BASE_URL', 'DSH_CASCADE_ANTHROPIC_API_KEY'];
  const saved = new Map(KEYS.map((key) => [key, process.env[key]]));
  const clear = () => {
    for (const key of KEYS) delete process.env[key];
  };
  try {
    clear();
    // cordis.patch.yml 里这些项默认是空字符串，不能挡住环境变量。
    const strict = pickPort({ config: { channel: 'auto', relayBaseUrl: '', relayApiKey: '' } });
    assert.equal(strict.mode, 'unavailable');
    assert.equal(strict.code, 'CHANNEL_UNAVAILABLE');
    const fallback = pickPort({ config: { channel: 'auto', allowSimFallback: true, relayBaseUrl: '', relayApiKey: '' } });
    assert.equal(fallback.mode, 'sim');
    assert.equal(fallback.fallback, true);

    process.env.DSH_CASCADE_RELAY_BASE_URL = 'http://relay.env/v1';
    process.env.DSH_CASCADE_RELAY_API_KEY = 'env-key';
    const relay = pickPort({ config: { channel: 'auto', relayBaseUrl: '', relayApiKey: '' } });
    assert.equal(relay.mode, 'relay', '文档承诺的环境变量必须真的生效');

    clear();
    process.env.DSH_CASCADE_ANTHROPIC_API_KEY = 'env-anthropic';
    assert.equal(pickPort({ config: { channel: 'auto' } }).mode, 'anthropic');

    // 显式 config 优先于环境变量。
    process.env.DSH_CASCADE_RELAY_BASE_URL = 'http://relay.env/v1';
    process.env.DSH_CASCADE_RELAY_API_KEY = 'env-key';
    assert.equal(pickPort({ config: { channel: 'sim' } }).mode, 'sim');
  } finally {
    clear();
    for (const [key, value] of saved) if (value !== undefined) process.env[key] = value;
  }
});

test('eval: 请求真实通道不可用时预检失败，不创建 run 也不评分', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-eval-strict-'));
  const harness = createEvalHarness({ workspace, config: { channel: 'dsh' } });
  await assert.rejects(
    () => harness.run({ caseIds: ['arch-01'], groups: ['A'], ablation: false }),
    (error) => error.code === 'CHANNEL_UNAVAILABLE' && /llm/.test(error.reason),
  );
  assert.deepEqual(await harness.listRuns(), [], '预检失败不能留下 run 目录或评分结果');
});

test('eval: auto+allowSimFallback 的回落通道写入结果与报告', async () => {
  const KEYS = ['DSH_CASCADE_RELAY_BASE_URL', 'DSH_CASCADE_RELAY_API_KEY', 'DSH_CASCADE_ANTHROPIC_BASE_URL', 'DSH_CASCADE_ANTHROPIC_API_KEY'];
  const saved = new Map(KEYS.map((key) => [key, process.env[key]]));
  for (const key of KEYS) delete process.env[key];
  try {
    const workspace = await mkdtemp(join(tmpdir(), 'cascade-eval-fallback-'));
    const harness = createEvalHarness({ workspace, config: { channel: 'auto', allowSimFallback: true } });
    const result = await harness.run({ caseIds: ['arch-01'], groups: ['A'], ablation: false });
    assert.equal(result.config.channel, 'sim');
    assert.equal(result.config.channelRequested, 'auto');
    assert.equal(result.config.channelFallback, true);
    assert.match(result.config.channelReason, /allowSimFallback/);
    assert.equal(result.groups[0].channelFallback, true);
    assert.equal(result.cases[0].channelFallback, true);
    assert.match(result.report, /通道来源：配置 auto/);
    assert.match(result.report, /fallback=true/);
  } finally {
    for (const key of KEYS) { if (saved.get(key) === undefined) delete process.env[key]; else process.env[key] = saved.get(key); }
  }
});

// ---- 报告口径 ----

test('report: 写明统计效力与用例规模，sim 通道在首屏就给出警告', () => {
  const result = {
    runId: 'eval-x',
    startedAt: '2026-12-15T00:00:00Z',
    finishedAt: '2026-12-15T00:01:00Z',
    config: { caseCount: 32, queueLength: 4, channel: 'sim', queueSource: 'default' },
    groups: [{ id: 'A', name: '单模型直出', summary: { detectionRate: 0.2, suppressionRate: 0, closureRate: null, savedTokenRate: null, avgLatencyMs: 1, avgTokens: 10 } }],
    ablation: null,
    cases: [],
  };
  const text = buildExperimentReport(result);
  assert.match(text, /## 5 统计效力/);
  assert.match(text, /本次用例数 32/);
  assert.match(text, /不足以下统计结论/);
  assert.match(text, /置信区间/);
  const warningAt = text.indexOf('离线模拟通道：以下所有数值');
  const tableAt = text.indexOf('## 1 三组对照');
  assert.ok(warningAt >= 0 && warningAt < tableAt, 'sim 警告必须出现在对照表之前');

  const real = buildExperimentReport({ ...result, config: { ...result.config, channel: 'relay', queueSource: 'host' } });
  assert.doesNotMatch(real, /离线模拟通道：以下所有数值/);
  assert.match(real, /通道 relay/);
  assert.match(real, /队列来源 host/);
});
