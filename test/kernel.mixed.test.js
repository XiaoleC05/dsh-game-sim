import test from 'node:test';
import assert from 'node:assert/strict';
import { intentToMixedStrategy } from '../src/kernel/index.js';

const strategies = ['mono', 'modular', 'micro'];
const sum = (distribution) => Object.values(distribution).reduce((a, b) => a + b, 0);

test('没有意图时退化为均匀分布', () => {
  const distribution = intentToMixedStrategy(strategies, {});
  for (const strategy of strategies) assert.ok(Math.abs(distribution[strategy] - 1 / 3) < 1e-9);
});

test('置信度 1 且温度 0 时是 one-hot', () => {
  const distribution = intentToMixedStrategy(strategies, { strategy: 'modular', confidence: 1 }, 0);
  assert.equal(distribution.modular, 1);
  assert.equal(distribution.mono, 0);
});

test('非法策略回落均匀而不是报错', () => {
  const distribution = intentToMixedStrategy(strategies, { strategy: 'quantum', confidence: 0.9 }, 0.7);
  for (const strategy of strategies) assert.ok(Math.abs(distribution[strategy] - 1 / 3) < 1e-9);
});

test('温度升高会削弱集中度', () => {
  const intent = { strategy: 'micro', confidence: 0.6 };
  const sharp = intentToMixedStrategy(strategies, intent, 0.2);
  const flat = intentToMixedStrategy(strategies, intent, 2);
  assert.ok(sharp.micro > flat.micro);
});

test('给出的分布会被裁剪并归一', () => {
  const distribution = intentToMixedStrategy(strategies, { distribution: { mono: 3, bogus: 5 } }, 1);
  assert.ok(Math.abs((distribution.mono ?? 0) - 1) < 1e-9);
  assert.ok(Math.abs(sum(distribution) - 1) < 1e-9);
});

test('任何输入下结果都归一且有非负概率', () => {
  const samples = [
    {},
    { strategy: 'mono' },
    { strategy: 'mono', confidence: 0.3 },
    { distribution: { mono: 0.2, modular: 0.2 } },
  ];
  for (const sample of samples) {
    const distribution = intentToMixedStrategy(strategies, sample, 0.9);
    assert.ok(Math.abs(sum(distribution) - 1) < 1e-9);
    for (const value of Object.values(distribution)) assert.ok(value >= 0);
  }
});
