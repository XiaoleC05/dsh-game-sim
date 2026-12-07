import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHostPort } from '../src/adapter/hostPort.js';
import { createEngine } from '../src/engine/index.js';
import { createScenario } from '../src/kernel/index.js';
import { replay, replayEvents } from '../src/engine/replay.js';

async function prepare() {
  const dir = await mkdtemp(join(tmpdir(), 'gamesim-replay-'));
  const host = createHostPort({ workspace: dir, now: () => 1700000000000, log: () => {} });
  const engine = createEngine(host);
  await engine.run(createScenario('architecture', {}, 42), { seed: 42, runId: 'rp' });
  const trace = await host.artifacts.readTrace('rp');
  return { engine, host, trace, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

test('不传 cursor 时回放最后一轮', async () => {
  const env = await prepare();
  try {
    const frame = replay(env.trace);
    assert.equal(frame.ok, true);
    assert.equal(frame.cursor, env.trace.rounds.length);
    assert.equal(frame.isFinal, true);
  } finally {
    await env.cleanup();
  }
});

test('按轮次回放能拿到该轮完整一帧', async () => {
  const env = await prepare();
  try {
    const frame = replay(env.trace, 1);
    const record = env.trace.rounds[0];
    assert.equal(frame.ok, true);
    assert.deepEqual(frame.strategies, record.strategies);
    assert.deepEqual(frame.payoffs, record.payoffs);
    assert.equal(frame.maxGain, record.maxGain);
    assert.equal(frame.isFinal, false);
  } finally {
    await env.cleanup();
  }
});

test('越界轮次返回可读错误而不是抛异常', async () => {
  const env = await prepare();
  try {
    const frame = replay(env.trace, 99);
    assert.equal(frame.ok, false);
    assert.match(frame.message, /不存在/);
    assert.equal(frame.total, env.trace.rounds.length);
  } finally {
    await env.cleanup();
  }
});

test('空 trace 返回 ok=false', () => {
  const frame = replay({ rounds: [] });
  assert.equal(frame.ok, false);
  assert.equal(frame.total, 0);
});

test('engine.replay 能从磁盘读 trace 并回放', async () => {
  const env = await prepare();
  try {
    const frame = await env.engine.replay('rp', 2);
    assert.equal(frame.ok, true);
    assert.equal(frame.cursor, 2);
    const missing = await env.engine.replay('no-such-run');
    assert.equal(missing.ok, false);
  } finally {
    await env.cleanup();
  }
});

test('replayEvents 只保留可回放事件且按轮次截断', async () => {
  const env = await prepare();
  try {
    const events = await env.host.artifacts.readEvents('rp');
    const upToTwo = replayEvents(events, 2);
    assert.ok(upToTwo.length > 0);
    assert.equal(upToTwo.every((event) => event.round <= 2), true);
    assert.equal(upToTwo.every((event) => ['round.start', 'agent.intent', 'settle'].includes(event.type)), true);
  } finally {
    await env.cleanup();
  }
});
