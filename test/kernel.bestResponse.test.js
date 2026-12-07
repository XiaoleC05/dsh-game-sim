import test from 'node:test';
import assert from 'node:assert/strict';
import { createScenario, settle, bestResponse } from '../src/kernel/index.js';

const scenario = createScenario('architecture');
const profile = Object.fromEntries(scenario.agents.map((a) => [a.id, 'mono']));
const state = { lastStrategies: profile };

test('最优响应确实是可选集合里效用最高的那个', () => {
  const roleId = scenario.agents[0].id;
  const response = bestResponse(scenario, state, roleId, 42);
  const manual = scenario.agents[0].strategies.map((strategy) => ({
    strategy,
    utility: settle(scenario, { ...profile, [roleId]: strategy }).utilities[roleId],
  }));
  const top = Math.max(...manual.map((m) => m.utility));
  assert.ok(Math.abs(response.expectedUtility - top) < 1e-9);
});

test('分布归一', () => {
  const response = bestResponse(scenario, state, scenario.agents[1].id, 42, { temperature: 1.5 });
  const total = Object.values(response.distribution).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(total - 1) < 1e-9);
});

test('温度 0 时分布是 one-hot', () => {
  const response = bestResponse(scenario, state, scenario.agents[1].id, 42);
  const entries = Object.entries(response.distribution);
  assert.equal(entries.filter(([, w]) => w === 1).length, 1);
  assert.equal(response.distribution[response.strategy], 1);
});

test('温度 > 0 时每个合法策略都有正概率', () => {
  const response = bestResponse(scenario, state, scenario.agents[2].id, 42, { temperature: 2 });
  for (const strategy of scenario.agents[2].strategies) {
    assert.ok(response.distribution[strategy] > 0);
  }
});

test('同种子重复调用结果一致', () => {
  const a = bestResponse(scenario, state, scenario.agents[3].id, 7);
  const b = bestResponse(scenario, state, scenario.agents[3].id, 7);
  assert.deepEqual(a, b);
});

test('不同种子只在并列最优时可能改变结果', () => {
  const a = bestResponse(scenario, state, scenario.agents[4].id, 1);
  const b = bestResponse(scenario, state, scenario.agents[4].id, 999);
  assert.ok(Math.abs(a.expectedUtility - b.expectedUtility) < 1e-9);
});

test('未知角色报错', () => {
  assert.throws(() => bestResponse(scenario, state, 'nobody', 1), /未知角色/);
});
