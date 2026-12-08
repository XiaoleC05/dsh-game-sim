import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSlots, scoreScenarios, describeSlots } from '../src/adapter/nl.js';

test('经典场景与通用骨架都能从一句话里认出来', () => {
  assert.equal(parseSlots('帮我推演微服务和单体的架构选型').scenarioId, 'architecture');
  assert.equal(parseSlots('供应商议价：三家报价怎么谈').scenarioId, 'procurement');
  assert.equal(parseSlots('小区公共品治理，要不要发补贴').scenarioId, 'governance');
  // 什么都不像时落到通用对齐骨架，而不是某条业务线。
  const fallback = parseSlots('随便看看');
  assert.equal(fallback.scenarioId, 'auto:align');
  assert.equal(fallback.unmatched, true);
});

test('关键词命中多的场景胜出，平手标 ambiguous', () => {
  assert.equal(scoreScenarios('治理 补贴 搭便车')[0].id, 'governance');
  const tie = parseSlots('架构 采购');
  assert.equal(tie.ambiguous, true);
});

test('seed / 轮次 / 通道都能抽出来', () => {
  const slots = parseSlots('推演一次治理，seed 7，跑 6 轮，用模型');
  assert.equal(slots.scenarioId, 'governance');
  assert.equal(slots.seed, 7);
  assert.equal(slots.rounds, 6);
  assert.equal(slots.channel, 'llm');
  assert.equal(parseSlots('混排一下采购').channel, 'mixed');
  assert.equal(parseSlots('普通推演').channel, 'solver');
});

test('轮次被上限截断，默认场景可配置，摘要可读', () => {
  assert.equal(parseSlots('跑 999 轮治理', { maxRounds: 12 }).rounds, 12);
  assert.equal(parseSlots('随便', { defaultScenario: 'procurement' }).scenarioId, 'procurement');
  const line = describeSlots(parseSlots('治理 seed 3'));
  assert.match(line, /场景=governance/);
  assert.match(line, /seed=3/);
});