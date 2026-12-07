import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHostPort } from '../src/adapter/hostPort.js';
import { createEngine } from '../src/engine/index.js';
import { createScenario } from '../src/kernel/index.js';
import { anchor, verifyAnchors, buildSummaryCsv, CSV_HEADER } from '../src/engine/report.js';

async function runOnce(id, seed) {
  const dir = await mkdtemp(join(tmpdir(), 'gamesim-report-'));
  const host = createHostPort({ workspace: dir, now: () => 1700000000000, log: () => {} });
  const engine = createEngine(host);
  const scenario = createScenario(id, {}, seed);
  const result = await engine.run(scenario, { seed, runId: 'rep-' + id });
  const report = await host.artifacts.readReport('rep-' + id);
  const trace = await host.artifacts.readTrace('rep-' + id);
  const csv = await host.artifacts.readCsv('rep-' + id);
  return { scenario, result, report, trace, csv, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

test('三个场景的报告锚点全部可反查且数值一致', async () => {
  for (const id of ['architecture', 'procurement', 'governance']) {
    const env = await runOnce(id, 42);
    try {
      const check = verifyAnchors(env.report, env.trace);
      assert.ok(check.found >= 10, id + ' 锚点太少：' + check.found);
      assert.deepEqual(check.failures, [], id + ' 锚点校验失败');
    } finally {
      await env.cleanup();
    }
  }
});

test('锚点格式固定为 [r#/roleId/field]=value', () => {
  assert.equal(anchor(3, 'buyer', 'payoff', 24.5234), '[r3/buyer/payoff]=24.52');
  assert.equal(anchor(1, 'architect', 'strategy', 'modular'), '[r1/architect/strategy]=modular');
  assert.equal(anchor(2, 'rep1', 'gain', 0), '[r2/rep1/gain]=0.000');
});

test('报告写清首次均衡轮次与 rounds.min 的关系', async () => {
  const env = await runOnce('architecture', 42);
  try {
    assert.equal(env.result.firstEquilibriumRound, 1);
    assert.match(env.report, /第 1 轮已达成均衡/);
    assert.match(env.report, /rounds.min=3/);
    assert.match(env.report, /第 2–3 轮为保持展示/);
  } finally {
    await env.cleanup();
  }
});

test('三个场景各自的明细块都在报告里', async () => {
  const arch = await runOnce('architecture', 42);
  const proc = await runOnce('procurement', 42);
  const gov = await runOnce('governance', 42);
  try {
    assert.match(arch.report, /被扣摩擦/);
    assert.match(arch.report, /λ/);
    assert.match(proc.report, /谈崩风险 q=0.4δ²/);
    assert.match(proc.report, /合成成交价档/);
    assert.match(gov.report, /单边破局条件/);
    assert.match(gov.report, /总贡献 Σx/);
  } finally {
    await arch.cleanup();
    await proc.cleanup();
    await gov.cleanup();
  }
});

test('summary.csv 表头固定且行数等于轮次乘角色数', async () => {
  const env = await runOnce('procurement', 8);
  try {
    const lines = env.csv.trim().split(String.fromCharCode(10));
    assert.equal(lines[0], CSV_HEADER);
    assert.equal(lines.length, 1 + env.trace.rounds.length * env.scenario.agents.length);
    assert.equal(lines[1].split(',').length, 11);
  } finally {
    await env.cleanup();
  }
});

test('csv 直接用 trace 生成，不依赖运行期对象', async () => {
  const env = await runOnce('governance', 4);
  try {
    const rebuilt = buildSummaryCsv({ scenario: env.scenario, trace: env.trace });
    assert.equal(rebuilt, env.csv);
  } finally {
    await env.cleanup();
  }
});
