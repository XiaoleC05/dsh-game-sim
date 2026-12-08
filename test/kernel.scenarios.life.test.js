import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createScenario, solve, settle, bestResponse, rawPayoffs } from '../src/kernel/index.js';
import { createHostPort } from '../src/adapter/hostPort.js';
import { createEngine } from '../src/engine/index.js';
import { verifyAnchors } from '../src/engine/report.js';
import { parseSlots } from '../src/adapter/nl.js';
import { EFFORT } from '../src/kernel/scenarios/everyday.js';
import { DELIVERY, DEBT_DELTA } from '../src/kernel/scenarios/devteam.js';

const NEW_IDS = ['everyday', 'devteam'];

function profileOf(scenario, pick) {
  const out = {};
  for (const agent of scenario.agents) out[agent.id] = pick(agent);
  return out;
}

test('两个新场景：同参数必得同场景，角色池按人数裁剪', () => {
  for (const id of NEW_IDS) {
    assert.deepEqual(createScenario(id, {}, 7), createScenario(id, {}, 7), id + ' 不可复现');
    for (const size of [3, 4, 5]) {
      const key = id === 'everyday' ? 'roommates' : 'teamSize';
      const scenario = createScenario(id, { [key]: size });
      assert.equal(scenario.agents.length, size, id + ' 人数裁剪不对');
      assert.deepEqual(scenario.agents[0].strategies.length, 3);
      for (const agent of scenario.agents) assert.equal(typeof agent.private, 'object');
    }
  }
});

test('合租共处：加班党想躲，爱干净的人先动手', () => {
  const scenario = createScenario('everyday', { roommates: 5 }, 1);
  const others = profileOf(scenario, () => 'take');
  const busyTake = rawPayoffs(scenario, { ...others, busy: 'take' }).busy;
  const busySkip = rawPayoffs(scenario, { ...others, busy: 'skip' }).busy;
  assert.ok(busySkip > busyTake, '加班党在别人都主动时仍应更想躲：' + busySkip + ' vs ' + busyTake);

  const lazy = profileOf(scenario, () => 'skip');
  const cleanTake = rawPayoffs(scenario, { ...lazy, clean: 'take' }).clean;
  const cleanSkip = rawPayoffs(scenario, lazy).clean;
  assert.ok(cleanTake > cleanSkip, '大家都躲时爱干净的人应更愿动手：' + cleanTake + ' vs ' + cleanSkip);
  assert.ok(EFFORT.take > EFFORT.share && EFFORT.share > EFFORT.skip);
});

test('交付与技术债：债务越高，还债相对赶工越划算', () => {
  const low = createScenario('devteam', { teamSize: 4, debt: 0.1 }, 1);
  const high = createScenario('devteam', { teamSize: 4, debt: 0.9 }, 1);
  const base = profileOf(low, () => 'ship');
  const advantage = (scenario) => {
    const refactor = rawPayoffs(scenario, { ...base, qa: 'refactor' }).qa;
    const hack = rawPayoffs(scenario, { ...base, qa: 'hack' }).qa;
    return refactor - hack;
  };
  assert.ok(advantage(high) > advantage(low), '高债环境下还债应更有吸引力');
  assert.ok(DELIVERY.hack > DELIVERY.ship && DELIVERY.ship > DELIVERY.refactor);
  assert.ok(DEBT_DELTA.hack > DEBT_DELTA.ship && DEBT_DELTA.ship > DEBT_DELTA.refactor);
});

test('两个新场景都能收敛到纯策略纳什均衡', () => {
  for (const id of NEW_IDS) {
    const scenario = createScenario(id, {}, 42);
    const result = solve(scenario, { seed: 42 });
    assert.equal(result.converged, true, id + ' 未收敛：' + result.reason);
    const final = result.rounds[result.rounds.length - 1].strategies;
    const { utilities } = settle(scenario, final);
    for (const agent of scenario.agents) {
      const response = bestResponse(scenario, { lastStrategies: final }, agent.id, 13);
      assert.ok(response.expectedUtility - utilities[agent.id] <= 1e-9, id + ' 的 ' + agent.id + ' 还能改招提分');
    }
  }
});

test('两个新场景能跑完整局并产出报告与 CSV', async () => {
  for (const id of NEW_IDS) {
    const dir = await mkdtemp(join(tmpdir(), 'gamesim-life-'));
    try {
      const host = createHostPort({ workspace: dir, now: () => 1700000000000, log: () => {} });
      const engine = createEngine(host);
      const scenario = createScenario(id, {}, 42);
      await engine.run(scenario, { seed: 42, runId: 'life-' + id });
      const report = await host.artifacts.readReport('life-' + id);
      const trace = await host.artifacts.readTrace('life-' + id);
      const csv = await host.artifacts.readCsv('life-' + id);
      assert.match(report, /## 场景明细/);
      const detail = id === 'everyday' ? '公共环境质量' : '结算后技术债';
      assert.match(report, new RegExp(detail), id + ' 报告缺少场景明细');
      const check = verifyAnchors(report, trace);
      assert.deepEqual(check.failures, [], id + ' 锚点校验失败');
      assert.ok(csv.split(String.fromCharCode(10)).length > scenario.agents.length, id + ' CSV 行数不足');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
});
test('一句话入口能认出两个新场景', () => {
  assert.equal(parseSlots('合租室友谁打扫公共区域').scenarioId, 'everyday');
  assert.equal(parseSlots('这个迭代的技术债到底还不还').scenarioId, 'devteam');
  assert.equal(parseSlots('技术债 seed=9 用模型').seed, 9);
});
