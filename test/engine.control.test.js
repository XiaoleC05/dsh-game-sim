import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeAction, createRunController, readPath, writePath } from '../src/engine/control.js';
import { createHostPort } from '../src/adapter/hostPort.js';
import { createEngine } from '../src/engine/index.js';
import { createScenario } from '../src/kernel/index.js';

test('未知干预类型被拒绝', () => {
  assert.throws(() => normalizeAction({ type: 'drop' }), /未知干预类型/);
  assert.throws(() => normalizeAction(null), /干预动作必须是对象/);
});

test('setGoal 缺 roleId 或空 goal 被拒绝', () => {
  assert.throws(() => normalizeAction({ type: 'setGoal', goal: 'x' }), /roleId/);
  assert.throws(() => normalizeAction({ type: 'setGoal', roleId: 'a', goal: '  ' }), /非空 goal/);
  assert.deepEqual(normalizeAction({ type: 'setGoal', roleId: 'buyer', goal: ' 压价优先 ' }), { type: 'setGoal', roleId: 'buyer', goal: '压价优先' });
});

test('injectEvent 的 path 校验挡住原型污染写法', () => {
  assert.throws(() => normalizeAction({ type: 'injectEvent', value: 1 }), /需要 path/);
  assert.throws(() => normalizeAction({ type: 'injectEvent', path: 'a.__proto__.b', value: 1 }), /非法片段/);
  assert.deepEqual(normalizeAction({ type: 'injectEvent', path: 'payoff.data.subsidy', value: 0.6 }), {
    type: 'injectEvent',
    path: 'payoff.data.subsidy',
    value: 0.6,
  });
});

test('writePath 不改原对象，读数走 readPath', () => {
  const source = { payoff: { data: { subsidy: 0 } }, agents: [{ id: 'a' }] };
  const next = writePath(source, 'payoff.data.subsidy', 0.6);
  assert.equal(readPath(next, 'payoff.data.subsidy'), 0.6);
  assert.equal(readPath(source, 'payoff.data.subsidy'), 0);
  assert.notEqual(next.payoff.data, source.payoff.data);
  assert.equal(readPath(source, 'nope.deep.path'), undefined);
});

test('控制器：注入类动作排队，pause 阻塞 gate，resume 放行', async () => {
  const controller = createRunController('r1');
  controller.submit({ type: 'injectEvent', path: 'payoff.data.subsidy', value: 0.6 });
  assert.equal(controller.pending, 1);
  assert.equal(controller.drain().length, 1);
  assert.equal(controller.drain().length, 0);
  controller.submit({ type: 'pause' });
  assert.equal(controller.status, 'paused');
  let released = false;
  const waiting = controller.gate().then(() => { released = true; });
  await Promise.resolve();
  assert.equal(released, false);
  controller.submit({ type: 'resume' });
  await waiting;
  assert.equal(released, true);
  controller.finish();
  assert.equal(controller.status, 'terminated');
});

test('运行中注入补贴，diff 记进 trace 并从下一轮生效', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gamesim-ctrl-'));
  const host = createHostPort({ workspace: dir, now: () => 1700000000000, log: () => {} });
  const engine = createEngine(host);
  const controller = createRunController('inject');
  controller.submit({ type: 'injectEvent', path: 'payoff.data.subsidy', value: 0.6 });
  try {
    await engine.run(createScenario('governance', {}, 42), { seed: 42, runId: 'inject', controller });
    const trace = await host.artifacts.readTrace('inject');
    assert.equal(trace.interventions.length, 1);
    assert.equal(trace.interventions[0].changes[0].before, 0);
    assert.equal(trace.interventions[0].changes[0].after, 0.6);
    assert.equal(trace.rounds[0].intervened, true);
    assert.equal(trace.result.reason, 'epsilon');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('setGoal 在求解器通道被如实标注为不生效', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gamesim-goal-'));
  const host = createHostPort({ workspace: dir, now: () => 1700000000000, log: () => {} });
  const engine = createEngine(host);
  const controller = createRunController('goal');
  controller.submit({ type: 'setGoal', roleId: 'buyer', goal: '先保交期再谈价' });
  try {
    await engine.run(createScenario('procurement', {}, 3), { seed: 3, runId: 'goal', controller });
    const trace = await host.artifacts.readTrace('goal');
    assert.equal(trace.interventions.length, 1);
    assert.match(trace.interventions[0].note, /求解器通道/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
