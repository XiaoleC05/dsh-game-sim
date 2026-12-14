/**
 * 三条自愈与复用路径：分叉复用前序节点、快照从事件流重建、回放缓存对外可读。
 * 共同底线：全程不重新请求模型。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';

import { createStore, newRoundId } from '../src/cascade/store.js';
import { createEngine, planForkReuse } from '../src/cascade/engine.js';
import { createGateway } from '../src/cascade/gateway/index.js';
import { createSimPort } from '../src/cascade/gateway/ports.js';
import { createCascadeHandler } from '../src/cascade/panel/api.js';
import { toAnnotations } from '../src/cascade/eval/cases.js';
import { buildTask } from '../src/cascade/task.js';
import { foldSnapshot } from '../src/cascade/snapshot.js';

function envelope(status, body, issues = [], extra = {}) {
  return JSON.stringify({ status, issues, body, ...extra });
}

function scriptPort(script) {
  let index = 0;
  return {
    id: 'script',
    label: '脚本通道',
    calls: [],
    async *stream(request = {}) {
      const prompt = (request.messages ?? []).map((message) => message.content).join('\n');
      const step = script[Math.min(index, script.length - 1)];
      index += 1;
      this.calls.push({ model: request.model, prompt });
      yield { delta: String(step) };
    },
  };
}

async function harness(script, options = {}) {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-recovery-'));
  const store = createStore({ workspace });
  await store.ensure();
  const port = scriptPort(script);
  const gateway = createGateway({ port, nodeTimeoutMs: 3_000, maxFormatRetry: 0 });
  const engine = createEngine({ store, gateway });
  const built = buildTask({
    question: '单体订单系统要不要拆微服务？',
    scenarioId: 'architecture',
    constraints: ['迁移期不能停机'],
    queue: [{ modelId: 'model-a' }, { modelId: 'model-b' }, { modelId: 'model-c' }, { modelId: 'model-d' }],
    limits: options.limits,
  });
  if (!built.ok) throw new Error(built.message);
  const task = await store.createTask(built.task);
  return { workspace, store, port, engine, task };
}

const PLAN = envelope('PASS', '初始方案正文：先锁约束，再定路线，最后给回退。', [], { core: '核心方案：分三步迁移。' });
const CONFIRM = envelope('PASS', '同意，风险已被覆盖，确认通过，可以交付。');

// ---- 分叉复用 ----

test('fork: 只改限额时复用分叉点之前的节点，不重新请求模型', async () => {
  const h = await harness([PLAN, envelope('PASS', '同意，方案覆盖完整。'), CONFIRM, envelope('PASS', '分叉后重新审查，确认通过。')]);
  await h.engine.run(h.task);
  assert.equal(h.port.calls.length, 3, '首轮早停，只调用 M1/M2/M3');

  const forked = await h.engine.fork(h.task, {
    roundId: (await h.store.readTask(h.task.id)).latestRoundId,
    fromNode: 'M3',
    patch: { limits: { tokenLimit: 999_999 } },
  });

  assert.equal(h.port.calls.length, 4, '分叉只重跑 M3，M1/M2 复用');
  assert.deepEqual(forked.forkReuse.reused, ['M1', 'M2']);
  assert.equal(forked.nodes.find((run) => run.nodeId === 'M1').prompt, h.port.calls[0].prompt, 'M1 提示词与原轮一致');
  assert.ok(forked.budget.reusedTokens > 0, '复用的 Token 单独记账');
  assert.equal(forked.status, 'done');
});

test('fork: 改了问题就整链重跑，复用会拿旧材料审新问题', async () => {
  const h = await harness([PLAN, envelope('PASS', '同意。'), CONFIRM, PLAN, envelope('PASS', '新问题审查通过。'), CONFIRM]);
  const first = await h.engine.run(h.task);
  const before = h.port.calls.length;
  const forked = await h.engine.fork(h.task, {
    roundId: first.latest.roundId,
    fromNode: 'M3',
    patch: { question: '换一个完全不同的问题' },
  });
  assert.deepEqual(forked.forkReuse.reused, []);
  assert.match(forked.forkReuse.reason, /前序提示词已失效/);
  assert.equal(h.port.calls.length - before, 3, 'M1/M2/M3 全部重跑');
});

test('fork: 未指定节点或节点不存在时不复用', async () => {
  const h = await harness([PLAN, envelope('PASS', '同意。'), CONFIRM, PLAN, envelope('PASS', '同意。'), CONFIRM]);
  const first = await h.engine.run(h.task);
  const noNode = await h.engine.fork(h.task, { roundId: first.latest.roundId, patch: { limits: { tokenLimit: 999_999 } } });
  assert.deepEqual(noNode.forkReuse.reused, []);
  const badNode = await h.engine.fork(h.task, { roundId: first.latest.roundId, fromNode: 'M9', patch: { limits: { tokenLimit: 999_999 } } });
  assert.deepEqual(badNode.forkReuse.reused, []);
  assert.match(badNode.forkReuse.reason, /不在原轨迹里/);
});

test('planForkReuse: 只认已完成节点，失败与跳过的不复用', () => {
  const source = {
    nodes: [
      { nodeId: 'M1', order: 0, status: 'pass' },
      { nodeId: 'M2', order: 1, status: 'failed' },
      { nodeId: 'M3', order: 2, status: 'skipped' },
      { nodeId: 'M4', order: 3, status: 'pass' },
    ],
  };
  const reuse = planForkReuse(source, 'M4', [], [{ nodeId: 'M1' }, { nodeId: 'M2' }, { nodeId: 'M3' }, { nodeId: 'M4' }]);
  assert.deepEqual(reuse.reused, ['M1'], 'M2 失败、M3 跳过，都不能当已完成产物复用');
});

test('planForkReuse: 新队列里没有的节点不复用', () => {
  const source = { nodes: [{ nodeId: 'M1', order: 0, status: 'pass' }, { nodeId: 'M2', order: 1, status: 'pass' }] };
  const reuse = planForkReuse(source, 'M2', [], [{ nodeId: 'M2' }, { nodeId: 'M3' }, { nodeId: 'M4' }]);
  assert.deepEqual(reuse.reused, [], 'M1 不在新队列里');
});

// ---- 快照重建 ----

async function ranRound() {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-rebuild-'));
  const store = createStore({ workspace });
  await store.ensure();
  const port = createSimPort({ annotations: toAnnotations(), skillOn: true });
  const gateway = createGateway({ port, nodeTimeoutMs: 3_000 });
  const engine = createEngine({ store, gateway });
  const built = buildTask({
    question: '8 人团队的订单单体要不要拆微服务？给出选型与迁移路径。',
    constraints: ['迁移期不能停机', '团队没有 Kubernetes 生产经验'],
    scenarioId: 'architecture',
    queue: [{ modelId: 'model-a' }, { modelId: 'model-b' }, { modelId: 'model-c' }, { modelId: 'model-d' }],
  });
  const task = await store.createTask(built.task);
  const { latest } = await engine.run(task);
  return { store, task, latest, snapshotPath: join(store.roundDir(task.id, latest.roundId), 'snapshot.json') };
}

test('store: 快照文件被删掉后从事件流重建，指标与终稿一致', async () => {
  const { store, task, latest, snapshotPath } = await ranRound();
  await rm(snapshotPath, { force: true });
  const rebuilt = await store.readSnapshot(task.id, latest.roundId);
  assert.ok(rebuilt, '必须能重建');
  assert.equal(rebuilt.rebuilt, true);
  assert.equal(rebuilt.status, latest.status);
  assert.equal(rebuilt.earlyStop, latest.earlyStop);
  assert.equal(rebuilt.judgeEntered, latest.judgeEntered);
  assert.deepEqual(rebuilt.nodes.map((run) => run.nodeId + ':' + run.status), latest.nodes.map((run) => run.nodeId + ':' + run.status));
  assert.equal(rebuilt.final.body, latest.final.body);
  assert.equal(rebuilt.final.source, latest.final.source);
  assert.deepEqual(rebuilt.metrics, latest.metrics);
  assert.equal(rebuilt.budget.usedTokens, latest.budget.usedTokens);
  // 重建结果写回，第二次直接命中缓存。
  const again = await store.readSnapshot(task.id, latest.roundId);
  assert.equal(again.rebuilt, true);
  assert.ok(JSON.parse(await readFile(snapshotPath, 'utf8')).nodes.length > 0);
});

test('store: 快照写坏成半行 JSON 也能重建', async () => {
  const { store, task, latest, snapshotPath } = await ranRound();
  await writeFile(snapshotPath, '{"nodes": [ 写坏了', 'utf8');
  const rebuilt = await store.readSnapshot(task.id, latest.roundId);
  assert.ok(rebuilt);
  assert.equal(rebuilt.rebuilt, true);
  assert.equal(rebuilt.final.body, latest.final.body);
});

test('store: 事件流为空的轨迹不重建，返回 null', async () => {
  const { store, task } = await ranRound();
  const empty = newRoundId(task.id, 'r1');
  await store.appendEvent(task.id, empty, { type: 'node.start', payload: { nodeId: 'M1' } });
  // 没有 round.start：这轮没真正开始过，不该凭空造快照。
  assert.equal(await store.rebuildSnapshot(task.id, empty), null);
  assert.equal(await store.readSnapshot(task.id, newRoundId(task.id, 'r1')), null, '没落过盘的轨迹返回 null');
});

test('foldSnapshot: 信封从原始响应重新解析，拿回事件里被截断的正文', () => {
  const long = '长'.repeat(2000);
  const raw = envelope('DISAGREE', long, [{ target: '缺少压测', suggestion: '补压测' }]);
  const events = [
    { seq: 1, type: 'round.start', ts: 1, payload: { kind: 'r1', queue: [{ nodeId: 'M1', role: 'proposer', modelId: 'a' }, { nodeId: 'M2', role: 'reviewer', modelId: 'b' }], limits: { tokenLimit: 1000 } } },
    { seq: 2, type: 'node.start', ts: 2, payload: { nodeId: 'M1', role: 'proposer', modelId: 'a', order: 0 } },
    { seq: 3, type: 'node.envelope', ts: 3, payload: { nodeId: 'M1', status: 'pass', envelopeStatus: 'PASS', issues: [], body: '短', tokens: { total: 10 } } },
    { seq: 4, type: 'node.start', ts: 4, payload: { nodeId: 'M2', role: 'reviewer', modelId: 'b', order: 1 } },
    { seq: 5, type: 'node.envelope', ts: 5, payload: { nodeId: 'M2', status: 'disagree', envelopeStatus: 'DISAGREE', issues: [], body: long.slice(0, 1500), tokens: { total: 20 } } },
    { seq: 6, type: 'round.end', ts: 6, payload: { status: 'done', earlyStop: false, judgeEntered: false, truncated: false } },
  ];
  const replays = [
    { nodeId: 'M1', role: 'proposer', requestedModelId: 'a', usedModelId: 'a', prompt: 'p1', raw: envelope('PASS', '提案正文'), ok: true, tokens: { total: 10 } },
    { nodeId: 'M2', role: 'reviewer', requestedModelId: 'b', usedModelId: 'b', prompt: 'p2', raw, ok: true, tokens: { total: 20 } },
  ];
  const folded = foldSnapshot({ events, replays, task: { id: 't', question: 'q', queue: [{ nodeId: 'M1' }, { nodeId: 'M2' }] }, roundId: 'r1' });
  const m2 = folded.nodes.find((run) => run.nodeId === 'M2');
  assert.equal(m2.status, 'disagree');
  assert.equal(m2.envelope.body.length, long.length, '正文不被事件的 1500 字截断');
  assert.equal(m2.envelope.issues.length, 1);
  assert.equal(m2.prompt, 'p2');
  assert.equal(folded.budget.usedTokens, 30);
});

// ---- 回放接口 ----

async function bootPanel() {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-replay-api-'));
  const store = createStore({ workspace });
  await store.ensure();
  const port = createSimPort({ annotations: toAnnotations(), skillOn: true });
  const engine = createEngine({ store, gateway: createGateway({ port, nodeTimeoutMs: 3_000 }) });
  const handler = createCascadeHandler({ store, engine, channel: 'sim', basePath: '', version: 'test' });
  const server = createServer((req, res) => handler.handle(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    store,
    engine,
    base: 'http://127.0.0.1:' + server.address().port,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('api: GET .../replay 返回完整提示与原始响应，受读权限约束', async () => {
  const app = await bootPanel();
  try {
    const created = await (await fetch(app.base + '/api/tasks', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-cascade-user': 'owner' },
      body: JSON.stringify({
        question: '8 人团队的订单单体要不要拆微服务？给出选型与迁移路径。',
        constraints: ['迁移期不能停机', '团队没有 Kubernetes 生产经验'],
        scenarioId: 'architecture',
        queue: [{ modelId: 'model-a' }, { modelId: 'model-b' }, { modelId: 'model-c' }, { modelId: 'model-d' }],
        space: 'private',
      }),
    })).json();
    const taskId = created.task.id;
    await app.engine.run(await app.store.readTask(taskId));
    const roundId = (await app.store.readTask(taskId)).latestRoundId;

    const hit = await (await fetch(app.base + '/api/tasks/' + taskId + '/rounds/' + roundId + '/replay', {
      headers: { 'x-cascade-user': 'owner' },
    })).json();
    assert.equal(hit.ok, true);
    assert.ok(hit.replay.length >= 3);
    for (const row of hit.replay) {
      assert.ok(row.prompt.length > 0, '每个节点都要有完整提示');
      assert.ok(row.raw.length > 0, '每个节点都要有原始响应');
    }

    // 私有空间的他人拿不到回放。
    const denied = await fetch(app.base + '/api/tasks/' + taskId + '/rounds/' + roundId + '/replay', {
      headers: { 'x-cascade-user': 'someone-else' },
    });
    assert.equal(denied.status, 403);

    const missing = await fetch(app.base + '/api/tasks/' + taskId + '/rounds/' + newRoundId(taskId, 'r1') + '/replay', {
      headers: { 'x-cascade-user': 'owner' },
    });
    assert.equal(missing.status, 404);

    // 非法路径参数是客户端错误，回 400 而不是 500。
    const badId = await fetch(app.base + '/api/tasks/' + taskId + '/rounds/..%2F..%2Fetc/replay', {
      headers: { 'x-cascade-user': 'owner' },
    });
    assert.equal(badId.status, 400);
  } finally {
    await app.close();
  }
});
