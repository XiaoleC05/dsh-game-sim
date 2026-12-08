import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AUTO_OPTIONS, SKELETONS, DOMAIN_LABELS, createScenario, solve, settle, bestResponse, rawPayoffs, isKnownScenarioId, matchSkeleton } from '../src/kernel/index.js';
import { parseSlots } from '../src/adapter/nl.js';
import { createHostPort } from '../src/adapter/hostPort.js';
import { createEngine } from '../src/engine/index.js';
import { verifyAnchors } from '../src/engine/report.js';

test('通用骨架覆盖日常生活与软件工程两域，且 id 统一 auto:', () => {
  const domains = new Set(SKELETONS.map((item) => item.domain));
  assert.ok(domains.has('life'));
  assert.ok(domains.has('dev'));
  for (const option of AUTO_OPTIONS) {
    assert.match(option.id, /^auto:/);
    assert.equal(isKnownScenarioId(option.id), true);
    assert.ok(DOMAIN_LABELS[option.domain]);
  }
  assert.equal(isKnownScenarioId('auto:不存在'), false);
  assert.equal(isKnownScenarioId('architecture'), true);
  assert.equal(isKnownScenarioId('nope'), false);
});

test('一句话按关键词落到对应骨架，没命中走通用对齐', () => {
  assert.equal(matchSkeleton('室友 AA 水电费怎么分').key, 'aa-cost');
  assert.equal(matchSkeleton('联调环境谁先起').key, 'integration');
  assert.equal(parseSlots('这个版本抢首发还是押后').scenarioId, 'auto:release');
  assert.equal(parseSlots('周末去哪吃').scenarioId, 'auto:weekend');
  assert.equal(parseSlots('今天天气不错').scenarioId, 'auto:align');
});

test('分摊成本内核：没人牵头时产出归零，装死蹭不到东西', () => {
  const scenario = createScenario('auto:aa-cost');
  const all = {};
  for (const agent of scenario.agents) all[agent.id] = 'dodge';
  const lazy = rawPayoffs(scenario, all);
  for (const agent of scenario.agents) assert.ok(lazy[agent.id] <= 0, agent.id + ' 装死无收益');
  const lead = { ...all, organizer: 'lead' };
  assert.ok(rawPayoffs(scenario, lead).organizer > 0);
});

test('抢资源内核：挤的人越多，早到者越亏', () => {
  const scenario = createScenario('auto:queue');
  const one = { eager: 'early', worker: 'ontime', student: 'late' };
  const crowd = { eager: 'early', worker: 'early', student: 'late' };
  assert.ok(rawPayoffs(scenario, crowd).eager < rawPayoffs(scenario, one).eager);
});

test('对齐内核：跟多数派有额外收益，偏离要付返工', () => {
  const scenario = createScenario('auto:review');
  const aligned = { author: 'approve', reviewer: 'approve', owner: 'approve' };
  const deviant = { author: 'approve', reviewer: 'approve', owner: 'block' };
  assert.ok(rawPayoffs(scenario, aligned).owner > rawPayoffs(scenario, deviant).owner);
});

test('每个通用骨架都能收敛到纯策略纳什均衡', () => {
  for (const option of AUTO_OPTIONS) {
    const scenario = createScenario(option.id);
    const result = solve(scenario, { seed: 11 });
    assert.equal(result.converged, true, option.id + ' 未收敛：' + result.reason);
    const final = result.rounds[result.rounds.length - 1].strategies;
    const { utilities } = settle(scenario, final);
    for (const agent of scenario.agents) {
      const response = bestResponse(scenario, { lastStrategies: final }, agent.id, 13);
      assert.ok(response.expectedUtility - utilities[agent.id] <= 1e-9, option.id + '/' + agent.id + ' 还能改招提分');
    }
  }
});

test('通用骨架能跑完整局，报告有域与内核明细', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gamesim-auto-'));
  try {
    const host = createHostPort({ workspace: dir, now: () => 1700000000000, log: () => {} });
    const engine = createEngine(host);
    const scenario = createScenario('auto:release');
    await engine.run(scenario, { seed: 5, runId: 'auto-1' });
    const report = await host.artifacts.readReport('auto-1');
    const trace = await host.artifacts.readTrace('auto-1');
    assert.match(report, /## 场景明细/);
    assert.match(report, /抢同一份资源/);
    assert.match(report, /软件工程/);
    const check = verifyAnchors(report, trace);
    assert.deepEqual(check.failures, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
