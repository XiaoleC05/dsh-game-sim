import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHostPort } from '../src/adapter/hostPort.js';
import { createEngine } from '../src/engine/index.js';
import { createPanelServer, DEFAULT_PORT } from '../src/adapter/panelServer.js';

async function boot(options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'gamesim-panel-'));
  const host = createHostPort({ workspace: dir, log: () => {} });
  const engine = createEngine(host);
  const server = createPanelServer({ host, engine, port: options.port, llm: options.llm, env: options.env ?? {} });
  const url = await server.start();
  return { dir, host, engine, server, url, cleanup: async () => { await server.stop(); await rm(dir, { recursive: true, force: true }); } };
}

async function readSse(url, until = 'done', timeoutMs = 8000) {
  const response = await fetch(url);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const events = [];
  let buffer = '';
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index;
    while ((index = buffer.indexOf(String.fromCharCode(10, 10))) >= 0) {
      const chunk = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      const eventName = /event: (.+)/.exec(chunk);
      const dataLine = /data: (.+)/.exec(chunk);
      if (!eventName) continue;
      events.push({ event: eventName[1].trim(), data: dataLine ? JSON.parse(dataLine[1]) : null });
      if (eventName[1].trim() === until) {
        await reader.cancel();
        return events;
      }
    }
  }
  await reader.cancel();
  return events;
}

async function waitDone(url, runId, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const response = await fetch(url + 'api/runs/' + runId);
    if (response.ok) {
      const payload = await response.json();
      if (payload.status === 'done') return payload;
    }
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  throw new Error('等待运行结束超时：' + runId);
}

test('服务只绑 127.0.0.1，端口从 57410 起', async () => {
  const env = await boot();
  try {
    assert.match(env.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    assert.ok(env.server.port >= DEFAULT_PORT);
    const health = await (await fetch(env.url + 'api/health')).json();
    assert.equal(health.ok, true);
  } finally {
    await env.cleanup();
  }
});

test('端口被占用时顺延到下一个', async () => {
  const first = await boot();
  const taken = first.server.port;
  await first.cleanup();
  const blocker = createServer((req, res) => res.end('x'));
  await new Promise((resolve, reject) => {
    blocker.once('error', reject);
    blocker.listen(taken, '127.0.0.1', resolve);
  });
  const second = await boot();
  try {
    assert.notEqual(second.server.port, taken);
    assert.ok(second.server.port > taken);
  } finally {
    await second.cleanup();
    await new Promise((resolve) => blocker.close(resolve));
  }
});

test('面板页与静态模块可访问', async () => {
  const env = await boot();
  try {
    const page = await fetch(env.url);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /博弈推演/);
    const app = await fetch(env.url + 'assets/app.js');
    assert.equal(app.status, 200);
    assert.match(await app.text(), /subscribe/);
    const view = await fetch(env.url + 'assets/views/live.js');
    assert.equal(view.status, 200);
  } finally {
    await env.cleanup();
  }
});

test('静态资源路径穿越被挡住', async () => {
  const env = await boot();
  try {
    const response = await fetch(env.url + 'assets/../../package.json');
    assert.equal(response.status, 404);
  } finally {
    await env.cleanup();
  }
});

test('未知场景拒绝开局', async () => {
  const env = await boot();
  try {
    const response = await fetch(env.url + 'api/runs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scenarioId: 'bogus' }),
    });
    assert.equal(response.status, 400);
    assert.match((await response.json()).message, /未知场景/);
  } finally {
    await env.cleanup();
  }
});

test('POST /api/runs 立即返回 runId，轮询可拿到完成态', async () => {
  const env = await boot();
  try {
    const response = await fetch(env.url + 'api/runs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scenarioId: 'architecture', seed: 42 }),
    });
    assert.equal(response.status, 202);
    const { runId } = await response.json();
    assert.ok(runId);
    const detail = await waitDone(env.url, runId);
    assert.equal(detail.rounds.length, 3);
    assert.equal(detail.result.reason, 'epsilon');
    assert.equal(detail.status, 'done');
    const list = await (await fetch(env.url + 'api/runs')).json();
    assert.ok(list.runs.some((run) => run.runId === runId));
  } finally {
    await env.cleanup();
  }
});

test('SSE 先补历史再推 done', async () => {
  const env = await boot();
  try {
    const created = await fetch(env.url + 'api/runs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scenarioId: 'governance', seed: 7 }),
    });
    const { runId } = await created.json();
    const events = await readSse(env.url + 'api/runs/' + runId + '/stream');
    const kinds = events.map((item) => item.event);
    assert.equal(kinds[0], 'meta');
    assert.equal(kinds.filter((kind) => kind === 'round').length, 3);
    assert.equal(kinds[kinds.length - 1], 'done');
    const done = events[events.length - 1].data;
    assert.equal(done.reason, 'epsilon');
  } finally {
    await env.cleanup();
  }
});

test('演示档在第 2 轮注入 g=0.6 并抬高贡献', async () => {
  const env = await boot();
  try {
    const created = await fetch(env.url + 'api/runs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scenarioId: 'governance', seed: 11, rounds: 6, demoInjection: 'g06' }),
    });
    const { runId, demo } = await created.json();
    assert.equal(demo, true);
    const detail = await waitDone(env.url, runId);
    assert.equal(detail.interventions.length, 1);
    assert.equal(detail.interventions[0].round, 2);
    const injected = detail.rounds.find((record) => record.intervened);
    assert.equal(injected.round, 2);
    assert.equal(Object.values(injected.strategies).join('/'), '100/100/100/100');
    assert.equal(detail.result.firstEquilibriumRound, 2);
  } finally {
    await env.cleanup();
  }
});

test('演示档只对 governance 开放', async () => {
  const env = await boot();
  try {
    const response = await fetch(env.url + 'api/runs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scenarioId: 'architecture', demoInjection: 'g06' }),
    });
    assert.equal(response.status, 400);
  } finally {
    await env.cleanup();
  }
});

test('面板带模型通道时，载荷与逐轮统计带真实通道与延迟', async () => {
  const stub = {
    route: { engine: 'llm', via: 'stub', model: 'stub-model' },
    model: 'stub-model',
    via: 'stub',
    ask: async ({ agent }) => ({ ok: true, strategy: agent.strategies[agent.strategies.length - 1] }),
  };
  const env = await boot({ llm: stub });
  try {
    const health = await (await fetch(env.url + 'api/health')).json();
    assert.equal(health.llm.engine, 'llm');
    const created = await fetch(env.url + 'api/runs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scenarioId: 'governance', seed: 5, channel: 'llm', rounds: 3 }),
    });
    const payload = await created.json();
    assert.equal(payload.channel, 'llm');
    const detail = await waitDone(env.url, payload.runId);
    assert.equal(detail.result.channel, 'llm');
    assert.equal(detail.result.degradedIntents, 0);
    assert.ok(detail.rounds.every((record) => record.degradedCount === 0));
    assert.ok(detail.rounds.every((record) => record.intents.every((item) => item.engine === 'llm')));
  } finally {
    await env.cleanup();
  }
});

test('没有模型通道时请求 llm 会被降级为 solver 并说明', async () => {
  const env = await boot({ env: {} });
  try {
    const created = await fetch(env.url + 'api/runs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scenarioId: 'architecture', seed: 3, channel: 'llm' }),
    });
    const payload = await created.json();
    assert.equal(payload.channel, 'solver');
    assert.match(payload.note, /回退 solver/);
    // 等这一局落盘完再删目录，否则 Windows 上会撞 ENOTEMPTY
    await waitDone(env.url, payload.runId);
  } finally {
    await env.cleanup();
  }
});

test('对已结束的局干预返回 409 与中文原因', async () => {
  const env = await boot();
  try {
    const created = await fetch(env.url + 'api/runs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scenarioId: 'procurement', seed: 3 }),
    });
    const { runId } = await created.json();
    await waitDone(env.url, runId);
    const response = await fetch(env.url + 'api/runs/' + runId + '/intervene', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'pause' }),
    });
    assert.equal(response.status, 409);
    assert.match((await response.json()).message, /已结束/);
  } finally {
    await env.cleanup();
  }
});

test('不存在的局返回 404', async () => {
  const env = await boot();
  try {
    const detail = await fetch(env.url + 'api/runs/nope');
    assert.equal(detail.status, 404);
    const stream = await fetch(env.url + 'api/runs/nope/stream');
    assert.equal(stream.status, 200);
    const events = [];
    const reader = stream.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      if (buffer.includes('event: error')) {
        events.push('error');
        break;
      }
    }
    await reader.cancel();
    assert.deepEqual(events, ['error']);
  } finally {
    await env.cleanup();
  }
});