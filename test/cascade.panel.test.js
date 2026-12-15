import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import fs, { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createStore } from '../src/cascade/store.js';
import { createEngine } from '../src/cascade/engine.js';
import { createGateway } from '../src/cascade/gateway/index.js';
import { createSimPort } from '../src/cascade/gateway/ports.js';
import { createCascadeHandler } from '../src/cascade/panel/api.js';
import { toAnnotations } from '../src/cascade/eval/cases.js';
import { answerTraceQuestion } from '../src/cascade/panel/answer.js';

async function boot(options = {}) {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-panel-'));
  const store = createStore({ workspace });
  await store.ensure();
  const port = createSimPort({ annotations: toAnnotations(), skillOn: true });
  const gateway = createGateway({ port, nodeTimeoutMs: 3_000 });
  const engine = createEngine({ store, gateway });
  const handler = createCascadeHandler({
    store,
    engine,
    channel: 'sim',
    basePath: options.basePath ?? '',
    version: 'test',
  });
  const server = createServer((req, res) => handler.handle(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  return {
    workspace,
    store,
    engine,
    handler,
    base,
    prefix: options.basePath ?? '',
    async close() {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

async function api(app, path, init = {}) {
  const response = await fetch(app.base + app.prefix + path, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
  });
  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: response.status, body, headers: response.headers };
}

function taskBody(overrides = {}) {
  return {
    question: '8 人团队的订单单体要不要拆微服务？给出选型与迁移路径。',
    constraints: ['迁移期不能停机', '团队没有 Kubernetes 生产经验'],
    scenarioId: 'architecture',
    skillId: 'arch-review',
    queue: [{ modelId: 'model-a' }, { modelId: 'model-b' }, { modelId: 'model-c' }, { modelId: 'model-d' }],
    space: 'private',
    ...overrides,
  };
}

/** 读到 done 事件为止；带超时兜底，避免测挂在流上。 */
async function readStream(app, path, { timeoutMs = 8_000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const events = [];
  let done = null;
  try {
    const response = await fetch(app.base + app.prefix + path, { signal: controller.signal });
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
        if (name === 'done') {
          done = payload;
          return { events, done };
        }
      }
    }
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  return { events, done };
}

test('panel bootstrap: 场景、技能、模型池、搭配预设与指标口径齐全', async () => {
  const app = await boot();
  try {
    const { status, body } = await api(app, '/api/bootstrap');
    assert.equal(status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.channel, 'sim');
    assert.equal(body.scenarios.length, 4);
    assert.equal(body.skills.length, 4);
    assert.ok(body.pool.length >= 6);
    assert.equal(body.presets.length, 4);
    assert.ok(body.metricNotes.closureRate.includes('采纳或驳回'));
    const scenario = body.scenarios.find((item) => item.id === 'architecture');
    assert.ok(scenario.sampleQuestion.length > 5);
    assert.equal(scenario.skillId, 'arch-review');
    for (const preset of body.presets) {
      assert.ok(preset.queue.length >= 3 && preset.queue.length <= 5);
      assert.equal(preset.queue[0].role, 'proposer');
      assert.equal(preset.queue[preset.queue.length - 1].role, 'judge');
    }
  } finally {
    await app.close();
  }
});

test('panel 任务：创建、列表、详情与 404', async () => {
  const app = await boot();
  try {
    const created = await api(app, '/api/tasks', { method: 'POST', body: JSON.stringify(taskBody()) });
    assert.equal(created.status, 201);
    const taskId = created.body.task.id;
    assert.equal(created.body.task.queueLength, 4);
    assert.equal(created.body.task.status, 'draft');

    const list = await api(app, '/api/tasks');
    assert.equal(list.body.tasks.length, 1);
    assert.equal(list.body.tasks[0].id, taskId);

    const detail = await api(app, '/api/tasks/' + taskId);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.task.canWrite, true);
    assert.ok(detail.body.task.skill.standards.length >= 3);
    assert.deepEqual(detail.body.rounds, []);

    const missing = await api(app, '/api/tasks/nope');
    assert.equal(missing.status, 404);
    assert.equal(missing.body.ok, false);

    const badQueue = await api(app, '/api/tasks', {
      method: 'POST',
      body: JSON.stringify(taskBody({ queue: [{ modelId: 'a' }, { modelId: 'a' }] })),
    });
    assert.equal(badQueue.status, 400);
    assert.match(badQueue.body.message, /模型|队列/);
  } finally {
    await app.close();
  }
});

test('panel 任务详情每轮只读一次快照，恢复后按创建时间排列', async (t) => {
  const app = await boot();
  try {
    const { body: { task } } = await api(app, '/api/tasks', { method: 'POST', body: JSON.stringify(taskBody()) });
    const { latest: older } = await app.engine.run(await app.store.readTask(task.id));
    const newer = { ...older, roundId: 'newer', createdAt: new Date(Date.parse(older.createdAt) + 60_000).toISOString() };
    const newerPath = await app.store.writeSnapshot(task.id, newer.roundId, newer);
    const olderPath = join(app.store.roundDir(task.id, older.roundId), 'snapshot.json');
    await writeFile(olderPath, '{"nodes": [', 'utf8');
    await app.store.appendEvent(task.id, 'unfinished', { type: 'round.start' });

    const reads = new Map([[olderPath, 0], [newerPath, 0]]);
    const readFile = fs.readFile;
    const spy = t.mock.method(fs, 'readFile', (path, ...args) => {
      if (reads.has(path)) reads.set(path, reads.get(path) + 1);
      return readFile(path, ...args);
    });
    syncBuiltinESMExports();
    try {
      const { status, body } = await api(app, '/api/tasks/' + task.id);
      assert.equal(status, 200);
      assert.equal(reads.get(newerPath), 1);
      assert.equal(reads.get(olderPath), 1);
      assert.deepEqual(body.rounds.map(({ roundId }) => roundId), [older.roundId, newer.roundId]);
      assert.equal(body.rounds[0].rebuilt, true);
      assert.equal(body.rounds[0].final.body, older.final.body);
      assert.deepEqual(body.rounds[1].metrics, newer.metrics);
    } finally {
      spy.mock.restore();
      syncBuiltinESMExports();
    }
  } finally {
    await app.close();
    await rm(app.workspace, { recursive: true, force: true });
  }
});

test('panel 运行：启动后 SSE 补历史并推到 done，返回含 skipped 与 timeline', async () => {
  const app = await boot();
  try {
    const created = await api(app, '/api/tasks', { method: 'POST', body: JSON.stringify(taskBody()) });
    const taskId = created.body.task.id;
    const started = await api(app, '/api/tasks/' + taskId + '/run', { method: 'POST', body: '{}' });
    assert.equal(started.status, 202);

    // 等流水线写出事件；先取任务拿到 roundId。
    let roundId = null;
    for (let attempt = 0; attempt < 40 && !roundId; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const detail = await api(app, '/api/tasks/' + taskId);
      roundId = detail.body.rounds[0]?.roundId ?? null;
    }
    assert.ok(roundId, '流水线应写出轨迹');

    const { events, done } = await readStream(app, '/api/tasks/' + taskId + '/rounds/' + roundId + '/stream?after=0');
    assert.ok(events.length >= 5, 'SSE 应先补历史事件');
    assert.ok(done, 'SSE 应推送 done');
    const types = events.map((event) => event.type);
    assert.ok(types.includes('node.start'));
    assert.ok(done.skipped.length >= 0);
    assert.ok(Array.isArray(done.timeline));
    const judge = done.nodes.find((run) => run.nodeId === 'M4');
    assert.ok(judge);
    assert.equal(judge.skipReason === 'earlyStop' || judge.status === 'pass' || judge.status === 'disagree', true);
    const timelineRow = done.timeline.find((row) => row.nodeId === 'M4');
    assert.equal(timelineRow.executed, done.status === 'done' && judge.status !== 'skipped');
  } finally {
    await app.close();
  }
});

test('panel 运行：同一任务重复启动返回 409', async () => {
  const app = await boot();
  try {
    const created = await api(app, '/api/tasks', { method: 'POST', body: JSON.stringify(taskBody()) });
    const first = await api(app, '/api/tasks/' + created.body.task.id + '/run', { method: 'POST', body: '{}' });
    assert.equal(first.status, 202);
    const second = await api(app, '/api/tasks/' + created.body.task.id + '/run', { method: 'POST', body: '{}' });
    assert.equal(second.status, 409);
    await new Promise((resolve) => setTimeout(resolve, 600));
  } finally {
    await app.close();
  }
});

test('panel 差异、报告与追问', async () => {
  const app = await boot();
  try {
    const created = await api(app, '/api/tasks', { method: 'POST', body: JSON.stringify(taskBody()) });
    const taskId = created.body.task.id;
    await api(app, '/api/tasks/' + taskId + '/run', { method: 'POST', body: '{}' });
    let round = null;
    for (let attempt = 0; attempt < 60 && !round; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 60));
      const detail = await api(app, '/api/tasks/' + taskId);
      round = detail.body.rounds[0] ?? null;
    }
    assert.ok(round);
    const roundId = round.roundId;

    const diffs = await api(app, '/api/tasks/' + taskId + '/rounds/' + roundId + '/diff');
    assert.equal(diffs.status, 200);
    assert.ok(diffs.body.diffs);
    assert.ok(Array.isArray(diffs.body.diffs.crossAvailable));

    const pairs = ['M1', 'M2', 'M3', 'M4'];
    const cross = await api(app, '/api/tasks/' + taskId + '/rounds/' + roundId + '/diff?from=' + pairs[0] + '&to=' + pairs[3]);
    assert.equal(cross.status, 200);
    assert.ok(cross.body.cross, '交叉对比应有结果');

    const report = await api(app, '/api/tasks/' + taskId + '/rounds/' + roundId + '/report');
    assert.equal(report.status, 200);
    assert.match(report.body.markdown, /决策报告|异议/);
    assert.equal(report.body.filename, roundId + '.md');

    const askMetric = await api(app, '/api/tasks/' + taskId + '/rounds/' + roundId + '/ask', {
      method: 'POST',
      body: JSON.stringify({ question: '这局闭环率是多少？' }),
    });
    assert.equal(askMetric.status, 200);
    assert.match(askMetric.body.answer, /闭环率/);
    assert.ok(askMetric.body.citations.length >= 1);

    const askNode = await api(app, '/api/tasks/' + taskId + '/rounds/' + roundId + '/ask', {
      method: 'POST',
      body: JSON.stringify({ question: 'M1 为什么 PASS？' }),
    });
    assert.match(askNode.body.answer, /M1/);

    const askNothing = await api(app, '/api/tasks/' + taskId + '/rounds/' + roundId + '/ask', {
      method: 'POST',
      body: JSON.stringify({ question: '明天天气怎么样' }),
    });
    assert.equal(askNothing.status, 200);
    assert.match(askNothing.body.answer, /找不到/);
  } finally {
    await app.close();
  }
});

test('panel 分叉：从节点分叉生成新轨迹', async () => {
  const app = await boot();
  try {
    const created = await api(app, '/api/tasks', { method: 'POST', body: JSON.stringify(taskBody()) });
    const taskId = created.body.task.id;
    await api(app, '/api/tasks/' + taskId + '/run', { method: 'POST', body: '{}' });
    let round = null;
    for (let attempt = 0; attempt < 60 && !round; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 60));
      const detail = await api(app, '/api/tasks/' + taskId);
      round = detail.body.rounds[0] ?? null;
    }
    assert.ok(round);
    const forked = await api(app, '/api/tasks/' + taskId + '/fork', {
      method: 'POST',
      body: JSON.stringify({ roundId: round.roundId, fromNode: 'M2', patch: { question: '换约束：必须半年内交付' } }),
    });
    assert.equal(forked.status, 201);
    assert.notEqual(forked.body.round.roundId, round.roundId);
    assert.equal(forked.body.round.parentRoundId, round.roundId);
    assert.equal(forked.body.round.forkChanges.some((change) => change.path === 'question'), true);
    const detail = await api(app, '/api/tasks/' + taskId);
    assert.equal(detail.body.rounds.length, 2, '原轨迹与新轨迹都在');
  } finally {
    await app.close();
  }
});

test('panel 权限：公共空间他人只读，私有空间他人 403', async () => {
  const app = await boot();
  try {
    const publicTask = await api(app, '/api/tasks', { method: 'POST', body: JSON.stringify(taskBody({ space: 'public' })) });
    const privateTask = await api(app, '/api/tasks', { method: 'POST', body: JSON.stringify(taskBody()) });
    const other = { 'x-cascade-user': 'visitor' };

    const publicDetail = await api(app, '/api/tasks/' + publicTask.body.task.id, { headers: other });
    assert.equal(publicDetail.status, 200);
    assert.equal(publicDetail.body.task.canWrite, false);

    const runByOther = await api(app, '/api/tasks/' + publicTask.body.task.id + '/run', { method: 'POST', body: '{}', headers: other });
    assert.equal(runByOther.status, 403);

    const privateDetail = await api(app, '/api/tasks/' + privateTask.body.task.id, { headers: other });
    assert.equal(privateDetail.status, 403);

    const list = await api(app, '/api/tasks', { headers: other });
    assert.deepEqual(list.body.tasks.map((task) => task.id), [publicTask.body.task.id]);
  } finally {
    await app.close();
  }
});

test('panel 前缀挂载：/cascade 前缀被正确剥离', async () => {
  const app = await boot({ basePath: '/cascade' });
  try {
    const bootstrap = await api(app, '/api/bootstrap');
    assert.equal(bootstrap.status, 200);
    const panelUrl = await api(app, '/panel-url');
    assert.equal(panelUrl.body.url, '/cascade/panel/');
    const noPrefix = await api(app, '/api/bootstrap'.replace('/api', '/nope'));
    assert.equal(noPrefix.status, 404);
  } finally {
    await app.close();
  }
});

test('panel 审计：创建、启动、导出都留痕', async () => {
  const app = await boot();
  try {
    const created = await api(app, '/api/tasks', { method: 'POST', body: JSON.stringify(taskBody()) });
    const taskId = created.body.task.id;
    await api(app, '/api/tasks/' + taskId + '/run', { method: 'POST', body: '{}' });
    let round = null;
    for (let attempt = 0; attempt < 60 && !round; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 60));
      const detail = await api(app, '/api/tasks/' + taskId);
      round = detail.body.rounds[0] ?? null;
    }
    await api(app, '/api/tasks/' + taskId + '/rounds/' + round.roundId + '/report');
    const audit = await api(app, '/api/audit');
    const actions = audit.body.rows.map((row) => row.action);
    assert.ok(actions.includes('task.created'));
    assert.ok(actions.includes('pipeline.started'));
    assert.ok(actions.includes('report.exported'));
  } finally {
    await app.close();
  }
});

test('panel 追问纯函数：指标、早停、异议、节点、无法回答', () => {
  const round = {
    roundId: 'round-1',
    earlyStop: true,
    judgeEntered: false,
    skipped: ['M4'],
    final: { source: 'M3 确认通过，正文取 M1 核心方案' },
    budget: { usedTokens: 1200, limit: 60000, truncated: false },
    metrics: { passRate: 1, disagreeRate: 0, closureRate: null, savedTokenRate: 0.12 },
    evidence: { closure: { total: 0, responded: 0, rate: null }, issues: [] },
    nodes: [{ nodeId: 'M1', role: 'proposer', status: 'pass', modelId: 'm', usedModelId: 'm', latencyMs: 12, tokens: { total: 30 }, envelope: { body: '核心方案' } }],
  };
  assert.match(answerTraceQuestion(round, '通过率多少').text, /100.0%/);
  assert.match(answerTraceQuestion(round, '闭环率').text, /不适用/);
  assert.match(answerTraceQuestion(round, '为什么早停').text, /MN-1/);
  assert.match(answerTraceQuestion(round, 'M1 为什么 PASS').text, /M1/);
  assert.match(answerTraceQuestion(round, '本局闭环率').text, /不适用/);
  assert.match(answerTraceQuestion(round, '有没有异议').text, /没有异议/);
  assert.equal(answerTraceQuestion(round, '随便问问'), null);
});

test('panel 评测接口：启动后轮询能读到三组结果与报告', async () => {
  const app = await boot();
  try {
    const before = await api(app, '/api/eval/results');
    assert.equal(before.status, 200);
    assert.equal(before.body.result, null);
    const started = await api(app, '/api/eval/run', {
      method: 'POST',
      body: JSON.stringify({ caseIds: ['arch-01', 'debt-01'], groups: ['A', 'C'], ablation: false }),
    });
    assert.equal(started.status, 202);
    const second = await api(app, '/api/eval/run', { method: 'POST', body: JSON.stringify({ caseIds: ['arch-01'] }) });
    assert.equal(second.status, 409, '同一时刻只允许一个评测');
    let result = null;
    for (let attempt = 0; attempt < 240 && !result; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      const response = await api(app, '/api/eval/results');
      result = response.body.result;
    }
    assert.ok(result, '评测应产出结果');
    assert.equal(result.groups.length, 2);
    assert.equal(result.cases.length, 4);
    assert.match(result.report, /定量对照评测报告/);
    const runs = await api(app, '/api/eval/runs');
    assert.ok(runs.body.runs.includes(result.runId));
  } finally {
    await app.close();
  }
});
