import test from 'node:test';
import assert from 'node:assert/strict';
import { createScenario, solve, settle, bestResponse } from '../src/kernel/index.js';

function isPureNE(scenario, profile) {
  const { utilities } = settle(scenario, profile);
  for (const agent of scenario.agents) {
    const response = bestResponse(scenario, { lastStrategies: profile }, agent.id, 13);
    if (response.expectedUtility - utilities[agent.id] > 1e-9) return false;
  }
  return true;
}

test('三个内置场景都能收敛', () => {
  for (const id of ['architecture', 'procurement', 'governance']) {
    const scenario = createScenario(id, {}, 42);
    const result = solve(scenario, { seed: 42 });
    assert.equal(result.converged, true, id + ' 未收敛：' + result.reason);
    assert.equal(result.reason, 'epsilon');
  }
});

test('求解结果落在纯策略纳什均衡上', () => {
  for (const id of ['architecture', 'procurement', 'governance']) {
    const scenario = createScenario(id, {}, 42);
    const result = solve(scenario, { seed: 42 });
    const final = result.rounds[result.rounds.length - 1].strategies;
    assert.ok(isPureNE(scenario, final), id + ' 的收敛画像不是纳什均衡');
  }
});

test('同场景同 seed 两次结果逐字节一致', () => {
  const scenario = createScenario('procurement');
  const a = JSON.stringify(solve(scenario, { seed: 2024 }));
  const b = JSON.stringify(solve(scenario, { seed: 2024 }));
  assert.equal(a, b);
});

test('不同 seed 会改变起点但仍在均衡上结束', () => {
  const scenario = createScenario('architecture');
  const a = solve(scenario, { seed: 1 });
  const b = solve(scenario, { seed: 2 });
  assert.equal(a.converged, true);
  assert.equal(b.converged, true);
});

test('maxRounds 选项生效，且记录首次达成均衡的轮次', () => {
  const scenario = createScenario('governance', {}, 7);
  const result = solve(scenario, { seed: 7, maxRounds: 1 });
  assert.equal(result.rounds.length, 1);
  assert.equal(result.converged, false);
  const full = solve(scenario, { seed: 7 });
  assert.equal(typeof full.firstEquilibriumRound, 'number');
  assert.ok(full.firstEquilibriumRound >= 1);
});

test('每轮记录都带完整的收益/效用/增益', () => {
  const scenario = createScenario('procurement');
  const result = solve(scenario, { seed: 5 });
  for (const record of result.rounds) {
    assert.equal(Object.keys(record.payoffs).length, scenario.agents.length);
    assert.equal(Object.keys(record.gains).length, scenario.agents.length);
    assert.equal(typeof record.maxGain, 'number');
  }
});
