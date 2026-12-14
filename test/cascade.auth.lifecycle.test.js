/**
 * 鉴权收紧与任务生命周期：自报身份不再能冒充，任务可删可改空间可共享，全部留审计。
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
import { createSimPort } from '../src/cascade/gateway/ports.js';
import { createCascadeHandler } from '../src/cascade/panel/api.js';
import { createTokenVerifier, resolveSession } from '../src/cascade/auth.js';
import { createCascadeHostPlugin } from '../src/cascade/host.js';
import { normalizeTaskPatch } from '../src/cascade/task.js';
import { toAnnotations } from '../src/cascade/eval/cases.js';

// ---- 会话解析 ----

test('auth: 未接鉴权时本机自报身份仍可用，离线流程不受影响', async () => {
  const hit = await resolveSession({ headers: { 'x-cascade-user': 'alice' } }, {});
  assert.equal(hit.ok, true);
  assert.equal(hit.session.id, 'alice');
  const anon = await resolveSession({ headers: {} }, {});
  assert.equal(anon.ok, true);
  assert.equal(anon.session.id, 'local');
});

test('auth: 注册真校验器后，自报身份头一律 401，有效令牌才放行', async () => {
  const verifier = createTokenVerifier();
  verifier.register(async (token) => (token === 'good' ? { userId: 'u-1', name: '一号' } : null));

  const spoof = await resolveSession({ headers: { 'x-cascade-user': 'u-1' } }, { verifier });
  assert.equal(spoof.ok, false);
  assert.equal(spoof.status, 401);

  const bad = await resolveSession({ headers: { authorization: 'Bearer bad' } }, { verifier });
  assert.equal(bad.ok, false);
  assert.equal(bad.status, 401);

  const good = await resolveSession({ headers: { authorization: 'Bearer good' } }, { verifier });
  assert.equal(good.ok, true);
  assert.equal(good.session.id, 'u-1');
  assert.equal(good.session.external, true);
});

test('auth: requireAuth 且无校验器时一律 401，不再放行本机用户', async () => {
  const hit = await resolveSession({ headers: { 'x-cascade-user': 'alice' } }, { requireAuth: true });
  assert.equal(hit.ok, false);
  assert.equal(hit.status, 401);
  const anon = await resolveSession({ headers: {} }, { requireAuth: true });
  assert.equal(anon.ok, false);
});

// ---- 任务补丁校验 ----

test('task: 补丁只认 title/space/sharedWith，非法值直接拒', () => {
  assert.deepEqual(normalizeTaskPatch({ space: 'public' }), { ok: true, patch: { space: 'public' } });
  assert.equal(normalizeTaskPatch({ space: 'team' }).ok, false);
  assert.equal(normalizeTaskPatch({ sharedWith: 'alice' }).ok, false);
  assert.equal(normalizeTaskPatch({}).ok, false);
  assert.equal(normalizeTaskPatch({ question: '改问题' }).ok, false, '改问题要走分叉，不能直接改任务');
  const shared = normalizeTaskPatch({ sharedWith: ['alice', 'bob', ''] });
  assert.deepEqual(shared.patch.sharedWith, ['alice', 'bob']);
});

// ---- 接口 ----

async function boot(options = {}) {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-auth-'));
  const store = createStore({ workspace });
  await store.ensure();
  const port = createSimPort({ annotations: toAnnotations(), skillOn: true });
  const engine = createEngine({ store, gateway: createGateway({ port, nodeTimeoutMs: 3_000 }) });
  const handler = createCascadeHandler({
    store, engine, channel: 'sim', basePath: '', version: 'test',
    verifier: options.verifier ?? null,
    requireAuth: options.requireAuth ?? false,
  });
  const server = createServer((req, res) => handler.handle(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  return {
    store, engine, base,
    async call(method, path, { user = 'owner', body, token } = {}) {
      const headers = { 'content-type': 'application/json' };
      if (user) headers['x-cascade-user'] = user;
      if (token) headers.authorization = 'Bearer ' + token;
      const response = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await response.text();
      let parsed = null;
      try { parsed = JSON.parse(text); } catch { parsed = text; }
      return { status: response.status, body: parsed };
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function taskBody(overrides = {}) {
  return {
    question: '单体订单系统要不要拆微服务？',
    constraints: ['迁移期不能停机'],
    scenarioId: 'architecture',
    queue: [{ modelId: 'model-a' }, { modelId: 'model-b' }, { modelId: 'model-c' }],
    space: 'private',
    ...overrides,
  };
}

test('api: 删除任务仅所有者可用，删后读不到，留审计；正在跑的不许删', async () => {
  const app = await boot();
  try {
    const created = await app.call('POST', '/api/tasks', { body: taskBody() });
    const taskId = created.body.task.id;

    const foreign = await app.call('DELETE', '/api/tasks/' + taskId, { user: 'someone-else' });
    assert.equal(foreign.status, 403);
    assert.ok(await app.store.readTask(taskId), '非所有者删除必须无效');

    const deleted = await app.call('DELETE', '/api/tasks/' + taskId);
    assert.equal(deleted.status, 200);
    assert.equal(deleted.body.deleted, true);
    assert.equal(await app.store.readTask(taskId), null);
    assert.equal((await app.call('GET', '/api/tasks/' + taskId)).status, 404);

    const audit = await app.store.readAudit(50);
    assert.ok(audit.some((row) => row.action === 'task.deleted' && row.taskId === taskId));

    // 正在跑的任务不许删。
    const second = await app.call('POST', '/api/tasks', { body: taskBody() });
    const runningId = second.body.task.id;
    await app.call('POST', '/api/tasks/' + runningId + '/run', { body: {} });
    const busy = await app.call('DELETE', '/api/tasks/' + runningId);
    assert.equal(busy.status, 409);
    await new Promise((resolve) => setTimeout(resolve, 400));
  } finally {
    await app.close();
  }
});

test('api: 改空间与共享名单生效，非所有者 403，非法值 400，全部留审计', async () => {
  const app = await boot();
  try {
    const created = await app.call('POST', '/api/tasks', { body: taskBody() });
    const taskId = created.body.task.id;
    const path = '/api/tasks/' + taskId;

    // 私有：他人读不到。
    assert.equal((await app.call('GET', path, { user: 'bob' })).status, 403);

    const foreign = await app.call('PATCH', path, { user: 'bob', body: { space: 'public' } });
    assert.equal(foreign.status, 403);

    const opened = await app.call('PATCH', path, { body: { space: 'public' } });
    assert.equal(opened.status, 200);
    assert.equal(opened.body.task.space, 'public');
    assert.equal((await app.call('GET', path, { user: 'bob' })).status, 200, '公共空间他人可读');
    // 公共也只读：他人不能启动。
    assert.equal((await app.call('POST', path + '/run', { user: 'bob', body: {} })).status, 403);

    const closed = await app.call('PATCH', path, { body: { space: 'private', sharedWith: ['bob'] } });
    assert.equal(closed.status, 200);
    assert.equal((await app.call('GET', path, { user: 'bob' })).status, 200, '共享名单内的人可读私有任务');
    assert.equal((await app.call('GET', path, { user: 'carol' })).status, 403, '名单外的人读不到');

    const revoked = await app.call('PATCH', path, { body: { sharedWith: [] } });
    assert.equal(revoked.status, 200);
    assert.equal((await app.call('GET', path, { user: 'bob' })).status, 403);

    assert.equal((await app.call('PATCH', path, { body: { space: 'team' } })).status, 400);
    assert.equal((await app.call('PATCH', path, { body: {} })).status, 400);
    assert.equal((await app.call('PATCH', path, { body: { question: '改问题' } })).status, 400);

    const audit = await app.store.readAudit(80);
    const updates = audit.filter((row) => row.action === 'task.updated' && row.taskId === taskId);
    assert.ok(updates.length >= 3, '三次成功改动都要留痕');
    assert.ok(updates.every((row) => row.before && row.after), '审计要记下改动前后');
  } finally {
    await app.close();
  }
});

test('api: 开启鉴权后自报身份头拿不到任务列表，有效令牌可以', async () => {
  const verifier = createTokenVerifier();
  verifier.register(async (token) => (token === 'good' ? { userId: 'owner', name: '所有者' } : null));
  const app = await boot({ verifier });
  try {
    const created = await app.call('POST', '/api/tasks', { body: taskBody(), token: 'good', user: null });
    assert.equal(created.status, 201);
    const spoof = await app.call('GET', '/api/tasks', { user: 'owner' });
    assert.equal(spoof.status, 401);
    const good = await app.call('GET', '/api/tasks', { user: null, token: 'good' });
    assert.equal(good.status, 200);
    assert.equal(good.body.tasks.length, 1);
  } finally {
    await app.close();
  }
});

test('api: requireAuth 且无校验器时需要会话的接口一律 401', async () => {
  const app = await boot({ requireAuth: true });
  try {
    assert.equal((await app.call('GET', '/api/tasks')).status, 401);
    assert.equal((await app.call('POST', '/api/tasks', { body: taskBody() })).status, 401);
    // bootstrap 是公开元数据，仍可读。
    assert.equal((await app.call('GET', '/api/bootstrap', { user: null })).status, 200);
  } finally {
    await app.close();
  }
});

// ---- 宿主自动接鉴权 ----

test('host: 宿主提供 auth 服务时自动注册校验器，自报身份随之失效', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-host-auth-'));
  const ctx = {
    logger: { info: () => {}, warn: () => {} },
    auth: { verifyToken: async (token) => (token === 'host-token' ? { id: 'host-user', name: '宿主用户' } : null) },
    get(name) { return ctx[name]; },
  };
  const plugin = createCascadeHostPlugin(ctx, { workspace, channel: 'sim', route: false, panel: false });
  assert.equal(plugin.verifier.size, 1);
  const hit = await plugin.verifier.verify('host-token');
  assert.equal(hit.userId, 'host-user');
  assert.equal(await plugin.verifier.verify('nope'), null);

  const spoof = await resolveSession({ headers: { 'x-cascade-user': 'host-user' } }, { verifier: plugin.verifier });
  assert.equal(spoof.ok, false);
  const good = await resolveSession({ headers: { 'x-cascade-token': 'host-token' } }, { verifier: plugin.verifier });
  assert.equal(good.ok, true);
  assert.equal(good.session.id, 'host-user');
});

test('host: 配置里直接给校验函数也能注册；没有鉴权来源时保持本机行为', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-host-auth2-'));
  const ctx = { logger: { info: () => {}, warn: () => {} }, get: () => null };
  const withFn = createCascadeHostPlugin(ctx, {
    workspace, channel: 'sim', route: false, panel: false,
    verifyToken: async (token) => (token === 't' ? { userId: 'cfg-user' } : null),
  });
  assert.equal(withFn.verifier.size, 1);
  assert.equal((await withFn.verifier.verify('t')).userId, 'cfg-user');

  const plain = createCascadeHostPlugin(ctx, { workspace, channel: 'sim', route: false, panel: false });
  assert.equal(plain.verifier.size, 0);
  const local = await resolveSession({ headers: { 'x-cascade-user': 'alice' } }, { verifier: plain.verifier });
  assert.equal(local.ok, true);
});
