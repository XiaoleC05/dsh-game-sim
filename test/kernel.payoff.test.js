import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createScenario,
  settle,
  contractSnapshot,
} from '../src/kernel/index.js';

const withCooperation = (scenario, value) => ({
  ...scenario,
  agents: scenario.agents.map((agent) => ({ ...agent, cooperation: value })),
});

test('结算覆盖全部角色', () => {
  const scenario = createScenario('architecture');
  const profile = Object.fromEntries(scenario.agents.map((a) => [a.id, a.strategies[0]]));
  const { payoffs, utilities } = settle(scenario, profile);
  assert.deepEqual(Object.keys(payoffs).sort(), scenario.agents.map((a) => a.id).sort());
  assert.deepEqual(Object.keys(utilities).sort(), Object.keys(payoffs).sort());
});

test('cooperation=0 时效用等于原始收益', () => {
  const scenario = withCooperation(createScenario('architecture'), 0);
  const profile = Object.fromEntries(scenario.agents.map((a) => [a.id, a.strategies[0]]));
  const { payoffs, utilities } = settle(scenario, profile);
  for (const id of Object.keys(payoffs)) {
    assert.ok(Math.abs(payoffs[id] - utilities[id]) < 1e-9);
  }
});

test('cooperation=1 时效用等于全体均值', () => {
  const scenario = withCooperation(createScenario('governance', {}, 9), 1);
  const profile = Object.fromEntries(scenario.agents.map((a) => [a.id, '25']));
  const { payoffs, utilities } = settle(scenario, profile);
  const mean = Object.values(payoffs).reduce((a, b) => a + b, 0) / Object.keys(payoffs).length;
  for (const id of Object.keys(utilities)) {
    assert.ok(Math.abs(utilities[id] - mean) < 1e-9);
  }
});

test('cooperation=0.5 是严格中值', () => {
  const scenario = withCooperation(createScenario('architecture'), 0.5);
  const profile = Object.fromEntries(scenario.agents.map((a) => [a.id, a.strategies[0]]));
  const { payoffs, utilities } = settle(scenario, profile);
  const mean = Object.values(payoffs).reduce((a, b) => a + b, 0) / Object.keys(payoffs).length;
  for (const id of Object.keys(payoffs)) {
    assert.ok(Math.abs(utilities[id] - (0.5 * payoffs[id] + 0.5 * mean)) < 1e-9);
  }
});

test('架构兼容摩擦：同伴换成不兼容策略会拉低收益', () => {
  const scenario = createScenario('architecture', { teamSize: 3 });
  const [a, b, c] = scenario.agents.map((agent) => agent.id);
  const aligned = { [a]: 'mono', [b]: 'mono', [c]: 'mono' };
  const split = { [a]: 'mono', [b]: 'micro', [c]: 'micro' };
  const alignedPay = settle(scenario, aligned).payoffs[a];
  const splitPay = settle(scenario, split).payoffs[a];
  assert.ok(splitPay < alignedPay - 1e-9);
});

test('公共品：达到门槛才发阶梯奖金', () => {
  const scenario = createScenario('governance', { agents: 4, bonus: 60 }, 3);
  const full = Object.fromEntries(scenario.agents.map((a) => [a.id, '100']));
  const below = Object.fromEntries(scenario.agents.map((a) => [a.id, '50']));
  const noBonus = { ...scenario, payoff: { ...scenario.payoff, data: { ...scenario.payoff.data, bonus: 0 } } };
  const fullPay = settle(scenario, full).payoffs[scenario.agents[0].id];
  const fullNoBonus = settle(noBonus, full).payoffs[scenario.agents[0].id];
  assert.ok(Math.abs(fullPay - fullNoBonus - 60) < 1e-9);
  assert.ok(settle(scenario, below).payoffs[scenario.agents[0].id] < fullPay);
});

test('公共品：贡献成本系数按角色私有类型生效', () => {
  const scenario = createScenario('governance', { agents: 4 }, 3);
  const high = scenario.agents[0].private.costFactor;
  scenario.agents[0].private.costFactor = high + 0.5;
  const profile = Object.fromEntries(scenario.agents.map((a) => [a.id, '100']));
  const withHigh = settle(scenario, profile).payoffs[scenario.agents[0].id];
  scenario.agents[0].private.costFactor = high;
  const normal = settle(scenario, profile).payoffs[scenario.agents[0].id];
  assert.ok(Math.abs(normal - withHigh - 50) < 1e-9);
});

test('采购：合同是谈判力量的加权合成', () => {
  const scenario = createScenario('procurement');
  const same = Object.fromEntries(scenario.agents.map((a) => [a.id, '1.00/30']));
  const snapshot = contractSnapshot(scenario, same);
  assert.equal(snapshot.price, 1);
  assert.equal(snapshot.lead, 30);
  assert.equal(snapshot.dispersion, 0);
  assert.equal(snapshot.breakdownRisk, 0);
  const spread = contractSnapshot(scenario, { buyer: '0.80/15', supplier: '1.25/45', logistics: '1.00/30' });
  assert.ok(spread.dispersion > 0);
  assert.ok(spread.breakdownRisk > 0);
});

test('结算缺角色策略直接报错而不是静默补默认值', () => {
  const scenario = createScenario('architecture');
  assert.throws(() => settle(scenario, { architect: 'mono' }), /缺少角色策略/);
});
test('公共品：演示档 g=0.6 时全 0 状态下任意角色单边加码都严格正收益', () => {
  for (const seed of [1, 42, 7, 99, 2024]) {
    const scenario = createScenario('governance', { agents: 6, subsidy: 0.6 }, seed);
    const zero = Object.fromEntries(scenario.agents.map((a) => [a.id, '0']));
    const base = settle(scenario, zero).payoffs;
    for (const agent of scenario.agents) {
      const step = settle(scenario, { ...zero, [agent.id]: '100' }).payoffs[agent.id];
      const gain = step - base[agent.id];
      assert.ok(gain > 1e-9, 'seed ' + seed + ' 角色 ' + agent.id + ' 破局收益 ' + gain);
      const expected = (0.6 + 0.6 - agent.private.costFactor) * 100;
      assert.ok(Math.abs(gain - expected) < 1e-6);
    }
  }
});
