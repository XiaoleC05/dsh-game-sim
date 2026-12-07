import test from 'node:test';
import assert from 'node:assert/strict';
import { createScenario, evaluateTermination } from '../src/kernel/index.js';

const scenario = createScenario('architecture');
const record = (signature, maxGain) => ({ signature, maxGain });

test('ε-纳什命中即结束', () => {
  const verdict = evaluateTermination(scenario, [record('a', 0), record('b', 0.5), record('c', 0)]);
  assert.deepEqual(verdict, { done: true, reason: 'epsilon', deferred: false });
});

test('稳定窗口命中即结束', () => {
  const records = [record('a', 5), record('x', 5), record('x', 5), record('x', 5)];
  const verdict = evaluateTermination(scenario, records);
  assert.equal(verdict.reason, 'stable');
});

test('环检测命中', () => {
  const records = [record('a', 5), record('b', 5), record('c', 5), record('a', 5)];
  const verdict = evaluateTermination(scenario, records);
  assert.equal(verdict.reason, 'cycle');
});

test('硬上限兜底', () => {
  const records = [];
  for (let i = 0; i < scenario.termination.maxRounds; i++) records.push(record('s' + i, 5));
  const verdict = evaluateTermination(scenario, records);
  assert.equal(verdict.reason, 'maxRounds');
});

test('rounds.min 之前只报告原因、不结束', () => {
  const early = [record('a', 0)];
  const verdict = evaluateTermination(scenario, early);
  assert.equal(verdict.done, false);
  assert.equal(verdict.deferred, true);
  assert.equal(verdict.reason, 'epsilon');
});

test('优先级：ε-纳什优先于硬上限', () => {
  const records = [];
  for (let i = 0; i < scenario.termination.maxRounds - 1; i++) records.push(record('s' + i, 5));
  records.push(record('last', 0));
  assert.equal(evaluateTermination(scenario, records).reason, 'epsilon');
});

test('空记录不判定', () => {
  assert.deepEqual(evaluateTermination(scenario, []), { done: false, reason: null, deferred: false });
});
