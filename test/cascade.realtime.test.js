/**
 * 实时性与运行控制：首局立刻可订阅、逐字增量、事件推送、中止、重跑子轮跟随。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';

import { createStore } from '../src/cascade/store.js';
import { createEngine } from '../src/cascade/engine.js';
import { createGateway } from '../src/cascade/gateway/index.js';
import { createCascadeHandler } from '../src/cascade/panel/api.js';
import { createRunRegistry } from '../src/cascade/runs.js';
import { buildTask } from '../src/cascade/task.js';
import { TASK_STATUS } from '../src/cascade/shared/constants.js';

function envelope(status, body, issues = [], extra = {}) {
  return JSON.stringify({ status, issues, body, ...extra });
}

const PLAN = envelope('PASS', '初始方案正文：先锁约束，再定路线。', [], { core: '核心方案：分三步迁移。' });
const DISAGREE = envelope('DISAGREE', '缺少容量压测，不同意直接通过。', [{ target: '缺少容量压测', suggestion: '补压测' }]);
const PASS = envelope('PASS', '同意，风险已覆盖，确认通过。');
const RERUN = envelope('PASS', '异议处理：- 采纳：缺少容量压测 —— 理由：已补。方案必须整链重来。', [], { action: 'rerun' });

/** 可手动放行的通道：用来把流水线卡在某个节点上，验证中途订阅与中止。 */
function gatedPort(script) {
  let index = 0;
  let open = false;
  const gates = [];
  const started = [];
  const port = {
    id: 'gated',
    label: '闸门通道',
    calls: [],
    /** 等到第 n 次调用真的开始（从 0 起）。用它替代 sleep，去掉时序竞态。 */
    waitForCall(n, timeoutMs = 5_000) {
      if (started[n]) return Promise.resolve();
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('第 ' + n + ' 次调用没在 ' + timeoutMs + 'ms 内开始')), timeoutMs);
        started[n] = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    },
    /** 放行第 n 次调用，后续节点仍然卡住。 */
    release(n) {
      gates[n]?.();
    },
    /** 全开：已卡住的立刻放行，之后的节点不再等待。 */
    releaseAll() {
      open = true;
      for (const gate of gates) gate?.();
    },
    async *stream(request = {}) {
      const current = index;
      index += 1;
      this.calls.push({ model: request.model, prompt: (request.messages ?? []).map((m) => m.content).join('\n') });
      started[current]?.();
      started[current] = true;
      // 与真实通道一样尊重 signal：否则中止时 generator 关不掉，drain 的 finally 会挂住。
      if (!open) {
        await new Promise((resolve) => {
          gates[current] = resolve;
          const signal = request.signal;
          if (!signal) return;
          if (signal.aborted) resolve();
          else signal.addEventListener('abort', () => resolve(), { once: true });
        });
      }
      if (request.signal?.aborted) return;
      const text = script[Math.min(current, script.length - 1)];
      // 分两块吐，验证增量真的按块推。
      const half = Math.ceil(text.length / 2);
      yield { delta: text.slice(0, half) };
      yield { delta: text.slice(half) };
    },
  };
  return port;
}

async function boot(port, options = {}) {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-realtime-'));
  const store = createStore({ workspace });
  await store.ensure();
  const runs = createRunRegistry();
  const engine = createEngine({ store, gateway: createGateway({ port, nodeTimeoutMs: options.nodeTimeoutMs ?? 5_000, maxFormatRetry: 0 }) });
  const handler = createCascadeHandler({ store, engine, runs, channel: 'sim', basePath: '', version: 'test' });
  const server = createServer((req, res) => handler.handle(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  return {
    workspace, store, engine, runs, base,
    async close() {
      port.releaseAll?.();
      handler.dispose?.();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

async function post(app, path, body = {}, user = 'owner') {
  const response = await fetch(app.base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-cascade-user': user },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

async function get(app, path, user = 'owner') {
  const response = await fetch(app.base + path, { headers: { 'x-cascade-user': user } });
  return { status: response.status, body: await response.json() };
}

function taskBody() {
  return {
    question: '单体订单系统要不要拆微服务？',
    constraints: ['迁移期不能停机'],
    scenarioId: 'architecture',
    skillId: 'arch-review',
    queue: [{ modelId: 'model-a' }, { modelId: 'model-b' }, { modelId: 'model-c' }, { modelId: 'model-d' }],
    space: 'private',
  };
}

/** 读 SSE 直到 done 或超时；返回 trace 事件、delta 事件、done 与 spawned。 */
async function readStream(app, path, { timeoutMs = 6_000, stopOnDone = true } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const events = [];
  const deltas = [];
  let done = null;
  let spawned = null;
  let cancelled = null;
  try {
    const response = await fetch(app.base + path, { signal: controller.signal });
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done: finished } = await reader.read();
      if (finished) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() ?? '';
      for (const block of blocks) {
        const name = /^event: (.+)$/m.exec(block)?.[1];
        const dataLine = /^data: (.+)$/m.exec(block)?.[1];
        if (!name || !dataLine) continue;
        const payload = JSON.parse(dataLine);
        if (name === 'trace') events.push(payload);
        else if (name === 'delta') deltas.push(payload);
        else if (name === 'spawned') spawned = payload;
        else if (name === 'cancelled') cancelled = payload;
        else if (name === 'done') {
          done = payload;
          if (stopOnDone) return { events, deltas, done, spawned, cancelled };
        }
      }
    }
  } catch {
    // 超时中止按已收到的内容返回
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  return { events, deltas, done, spawned, cancelled };
}

test('realtime: POST /run 立刻回 roundId，快照还没落盘就能订阅到 round.start', async () => {
  const port = gatedPort([PLAN, PASS, PASS]);
  const app = await boot(port);
  try {
    const created = await post(app, '/api/tasks', taskBody());
    const taskId = created.body.task.id;
    const started = await post(app, '/api/tasks/' + taskId + '/run');
    assert.equal(started.status, 202);
    assert.ok(started.body.roundId, '202 必须带 roundId');

    // 卡在 M1：此时快照一定还没落盘。
    const detail = await get(app, '/api/tasks/' + taskId);
    assert.equal(detail.body.rounds.length, 0, '跑完前不该有快照');

    const streamPromise = readStream(app, '/api/tasks/' + taskId + '/rounds/' + started.body.roundId + '/stream?after=0', { timeoutMs: 8_000 });
    await port.waitForCall(0);
    port.releaseAll();
    const { events, done } = await streamPromise;
    assert.ok(events.some((event) => event.type === 'round.start'), '首局就能实时收到 round.start');
    assert.ok(done, '应推到 done');
    assert.equal(done.roundId, started.body.roundId);
  } finally {
    await app.close();
  }
});

test('realtime: SSE 推逐字增量，带节点身份', async () => {
  const port = gatedPort([PLAN, PASS, PASS]);
  const app = await boot(port);
  try {
    const created = await post(app, '/api/tasks', taskBody());
    const taskId = created.body.task.id;
    const started = await post(app, '/api/tasks/' + taskId + '/run');
    const streamPromise = readStream(app, '/api/tasks/' + taskId + '/rounds/' + started.body.roundId + '/stream?after=0');
    await port.waitForCall(0);
    port.releaseAll();
    const { deltas, done } = await streamPromise;
    assert.ok(deltas.length >= 6, '每个节点至少两块增量');
    assert.ok(deltas.every((row) => typeof row.text === 'string' && row.text.length > 0));
    assert.ok(deltas.some((row) => row.nodeId === 'M1'), '增量要带 nodeId');
    assert.ok(done);
  } finally {
    await app.close();
  }
});

test('realtime: 中止正在跑的流水线，已完成节点保留，轨迹落 cancelled', async () => {
  const port = gatedPort([PLAN, PASS, PASS, PASS]);
  const app = await boot(port);
  try {
    const created = await post(app, '/api/tasks', taskBody());
    const taskId = created.body.task.id;
    const started = await post(app, '/api/tasks/' + taskId + '/run');
    const roundId = started.body.roundId;

    // 先订阅再中止：cancelled 是实时通知，订阅前发的收不到。
    const streamPromise = readStream(app, '/api/tasks/' + taskId + '/rounds/' + roundId + '/stream?after=0');
    await port.waitForCall(0);
    port.release(0); // M1 完成
    await port.waitForCall(1);
    // 此刻卡在 M2。
    const cancelled = await post(app, '/api/tasks/' + taskId + '/cancel');
    assert.equal(cancelled.status, 202);
    assert.equal(cancelled.body.roundId, roundId);

    const { done, cancelled: notice } = await streamPromise;
    assert.ok(notice, 'SSE 应收到 cancelled 通知');
    assert.ok(done);
    assert.equal(done.status, TASK_STATUS.CANCELLED);
    assert.equal(done.nodes.find((run) => run.nodeId === 'M1').status, 'pass', 'M1 已完成，必须保留');
    const m2 = done.nodes.find((run) => run.nodeId === 'M2');
    assert.equal(m2.failure.code, 'CANCELLED');
    assert.equal((await app.store.readTask(taskId)).status, TASK_STATUS.CANCELLED);
  } finally {
    await app.close();
  }
});

test('realtime: 没在跑的任务取消返回 409，非所有者返回 403', async () => {
  const port = gatedPort([PLAN, PASS, PASS]);
  const app = await boot(port);
  try {
    const created = await post(app, '/api/tasks', taskBody());
    const taskId = created.body.task.id;
    const idle = await post(app, '/api/tasks/' + taskId + '/cancel');
    assert.equal(idle.status, 409);

    await post(app, '/api/tasks/' + taskId + '/run');
    const foreign = await post(app, '/api/tasks/' + taskId + '/cancel', {}, 'someone-else');
    assert.equal(foreign.status, 403);
  } finally {
    await app.close();
  }
});

test('realtime: 裁决打回时父轮 SSE 收到 spawned，带子轮 roundId', async () => {
  const port = gatedPort([PLAN, DISAGREE, PASS, RERUN, PLAN, PASS, PASS]);
  const app = await boot(port);
  try {
    const created = await post(app, '/api/tasks', taskBody());
    const taskId = created.body.task.id;
    const started = await post(app, '/api/tasks/' + taskId + '/run');
    const streamPromise = readStream(app, '/api/tasks/' + taskId + '/rounds/' + started.body.roundId + '/stream?after=0');
    await port.waitForCall(0);
    port.releaseAll();
    const { done, spawned } = await streamPromise;
    assert.ok(done);
    assert.equal(done.rerunRequested, true);
    assert.ok(spawned?.roundId, '必须告诉面板子轮去哪订阅');
    assert.notEqual(spawned.roundId, started.body.roundId);

    const child = await readStream(app, '/api/tasks/' + taskId + '/rounds/' + spawned.roundId + '/stream?after=0');
    assert.ok(child.done, '子轮轨迹应能独立订阅并跑完');
    assert.equal(child.done.kind, 'rerun');
    assert.equal((await app.store.readTask(taskId)).latestRoundId, spawned.roundId);
  } finally {
    await app.close();
  }
});

test('runs: 登记处管订阅、当前轨迹与中止信号', () => {
  const runs = createRunRegistry();
  assert.equal(runs.isRunning('t1'), false);
  assert.equal(runs.current('t1'), null);
  assert.equal(runs.cancel('t1'), false);

  const handle = runs.begin('t1', 'r1');
  assert.equal(runs.isRunning('t1'), true);
  assert.equal(runs.current('t1').roundId, 'r1');
  assert.throws(() => runs.begin('t1', 'r2'), /正在跑/);

  const seen = [];
  const off = runs.subscribe('t1', 'r1', (channel, payload) => seen.push([channel, payload]));
  handle.onEvent({ taskId: 't1', roundId: 'r1', seq: 1, type: 'node.start', payload: {} });
  handle.onDelta('字', { nodeId: 'M1', role: 'proposer', modelId: 'a' });
  assert.deepEqual(seen.map((row) => row[0]), ['trace', 'delta']);
  assert.equal(seen[1][1].nodeId, 'M1');

  // 重跑换轨迹号后，增量要跟着推到新轨迹。
  const next = [];
  runs.subscribe('t1', 'r2', (channel, payload) => next.push([channel, payload]));
  handle.onEvent({ taskId: 't1', roundId: 'r2', seq: 1, type: 'round.start', payload: {} });
  handle.onDelta('新', { nodeId: 'M1' });
  assert.equal(runs.current('t1').roundId, 'r2');
  assert.equal(next.filter((row) => row[0] === 'delta').length, 1);

  assert.equal(handle.signal.aborted, false);
  assert.equal(runs.cancel('t1'), true);
  assert.equal(handle.signal.aborted, true);
  off();
  handle.end();
  assert.equal(runs.isRunning('t1'), false);
});

test('engine: observe 可在构造后挂观察者，退订后不再收事件', async () => {
  const port = gatedPort([PLAN, PASS, PASS]);
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-observe-'));
  const store = createStore({ workspace });
  await store.ensure();
  const engine = createEngine({ store, gateway: createGateway({ port, nodeTimeoutMs: 5_000 }) });
  const built = buildTask({ question: 'q', scenarioId: 'architecture', queue: [{ modelId: 'a' }, { modelId: 'b' }, { modelId: 'c' }] });
  const task = await store.createTask(built.task);
  const seen = [];
  const off = engine.observe((event) => seen.push(event.type));
  const running = engine.run(task);
  await port.waitForCall(0);
  port.releaseAll();
  await running;
  assert.ok(seen.includes('round.start'));
  assert.ok(seen.includes('round.end'));
  off();
  const count = seen.length;
  await engine.run(await store.readTask(task.id)).catch(() => {});
  assert.equal(seen.length, count, '退订后不该再收事件');
});
