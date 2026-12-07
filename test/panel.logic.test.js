import test from 'node:test';
import assert from 'node:assert/strict';
import { clampCursor, stepCursor, frameAt, convergenceSeries, firstEquilibrium, chartPoints, summarizeRun } from '../src/panel/store.js';

const rounds = [
  { round: 1, maxGain: 0.62, payoffs: { a: 1 }, intervened: false },
  { round: 2, maxGain: 0, payoffs: { a: 2 }, intervened: true },
  { round: 3, maxGain: 0, payoffs: { a: 3 }, intervened: false },
];

test('光标越界夹到两端', () => {
  assert.equal(clampCursor(rounds, -5), 0);
  assert.equal(clampCursor(rounds, 99), 2);
  assert.equal(clampCursor(rounds, null), 2);
  assert.equal(clampCursor([], 0), 0);
});

test('单步不越界', () => {
  assert.equal(stepCursor(rounds, 0, -1), 0);
  assert.equal(stepCursor(rounds, 2, 1), 2);
  assert.equal(stepCursor(rounds, 0, 1), 1);
});

test('取帧返回对应轮次', () => {
  assert.equal(frameAt(rounds, 1).round.round, 2);
  assert.equal(frameAt(rounds, 1).index, 1);
  assert.equal(frameAt([], 0), null);
});

test('收敛序列保留原始增益', () => {
  assert.deepEqual(convergenceSeries(rounds), [
    { round: 1, maxGain: 0.62 },
    { round: 2, maxGain: 0 },
    { round: 3, maxGain: 0 },
  ]);
});

test('首次均衡优先用结果字段，缺失时回退首个零增益轮', () => {
  assert.equal(firstEquilibrium(rounds, { firstEquilibriumRound: 1 }), 1);
  assert.equal(firstEquilibrium(rounds, {}), 2);
  assert.equal(firstEquilibrium([{ round: 1, maxGain: 1 }], {}), null);
});

test('折线点数量与序列一致，坐标为数值', () => {
  const points = chartPoints([{ maxGain: 1 }, { maxGain: 0.5 }, { maxGain: 0 }], 200, 100, 10);
  const parts = points.split(' ');
  assert.equal(parts.length, 3);
  for (const part of parts) assert.match(part, /^\d+\.\d,\d+\.\d$/);
});

test('全零增益不制造波动', () => {
  const points = chartPoints([{ maxGain: 0 }, { maxGain: 0 }], 200, 100, 10);
  const ys = points.split(' ').map((part) => part.split(',')[1]);
  assert.equal(new Set(ys).size, 1);
});

test('汇总统计干预轮次与降级数（结果字段缺失时按轮次兜底）', () => {
  const summary = summarizeRun({ runId: 'x', status: 'done', meta: { scenarioId: 'architecture' }, result: { converged: true, reason: 'epsilon', firstEquilibriumRound: 2 }, rounds });
  assert.equal(summary.roundCount, 3);
  assert.equal(summary.converged, true);
  assert.equal(summary.firstEquilibriumRound, 2);
  assert.equal(summary.intervenedRounds, 1);
  assert.equal(summary.channel, 'solver');
  assert.equal(summary.degradedIntents, 0);
  assert.deepEqual(summary.degradedRounds, []);
  assert.equal(summarizeRun(null), null);
});

test('运行中还没有 result 时，降级数从逐轮记录累加', () => {
  const streaming = {
    runId: 'y',
    status: 'running',
    meta: { scenarioId: 'governance', channel: 'llm' },
    result: null,
    rounds: [
      { round: 1, maxGain: 0, degradedCount: 2, latencyMs: 240 },
      { round: 2, maxGain: 0, degraded: true, degradedCount: 1, latencyMs: 120 },
    ],
  };
  const summary = summarizeRun(streaming);
  assert.equal(summary.channel, 'llm');
  assert.equal(summary.degradedIntents, 3);
  assert.deepEqual(summary.degradedRounds, [1, 2]);
});
