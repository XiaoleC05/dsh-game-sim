import test from 'node:test';
import assert from 'node:assert/strict';
import { createScenario, validateScenario } from '../src/kernel/index.js';

const base = () => createScenario('architecture');
const clone = (scenario, patch) => ({ ...scenario, ...patch });

test('合法场景通过校验', () => {
  assert.deepEqual(validateScenario(base()), { ok: true, errors: [] });
});

test('schemaVersion 缺失会被拒绝', () => {
  const { schemaVersion, ...rest } = base();
  const result = validateScenario(rest);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(), /schemaVersion/);
});

test('schemaVersion 号段不符会被拒绝', () => {
  const result = validateScenario(clone(base(), { schemaVersion: 2 }));
  assert.equal(result.ok, false);
});

test('角色少于 3 人会被拒绝', () => {
  const scenario = base();
  scenario.agents = scenario.agents.slice(0, 2);
  assert.equal(validateScenario(scenario).ok, false);
});

test('角色 id 重复会被拒绝', () => {
  const scenario = base();
  scenario.agents[1] = { ...scenario.agents[1], id: scenario.agents[0].id };
  const result = validateScenario(scenario);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(), /重复/);
});

test('策略集合为空会被拒绝', () => {
  const scenario = base();
  scenario.agents[0] = { ...scenario.agents[0], strategies: [] };
  assert.equal(validateScenario(scenario).ok, false);
});

test('cooperation 越界会被拒绝', () => {
  const scenario = base();
  scenario.agents[0] = { ...scenario.agents[0], cooperation: 1.5 };
  const result = validateScenario(scenario);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(), /cooperation/);
});

test('rounds 倒挂会被拒绝', () => {
  const result = validateScenario(clone(base(), { rounds: { min: 9, max: 2 } }));
  assert.equal(result.ok, false);
});

test('未知 payoff 类型会被拒绝', () => {
  const scenario = base();
  scenario.payoff = { type: 'nope', data: {} };
  assert.equal(validateScenario(scenario).ok, false);
});

test('epsilon 非正与 outputs 为空会被拒绝', () => {
  const scenario = base();
  scenario.termination = { ...scenario.termination, epsilon: 0 };
  scenario.outputs = [];
  const result = validateScenario(scenario);
  assert.equal(result.ok, false);
  assert.equal(result.errors.length >= 2, true);
});
