import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHostPlugin, resolveWorkspace, PANEL_ROUTE, MOUNT_PATH } from '../src/adapter/dshHost.js';

function makeCtx(options = {}) {
  const commands = new Map();
  const tools = new Map();
  const routes = new Map();
  const ctx = {
    logger: { info() {}, warn() {} },
    get(name) {
      if (name === 'commands') {
        return {
          register(definition) { commands.set(definition.name, definition); return () => commands.delete(definition.name); },
          list() { return [...commands.values()]; },
        };
      }
      if (name === 'tools') {
        return { register(definition) { tools.set(definition.name, definition); return () => tools.delete(definition.name); } };
      }
      if (name === 'llm') return options.llm;
      if (name === 'jobs') return options.jobs;
      if (name === 'webServer') return options.webServer;
      return undefined;
    },
    inject(names, fn) { fn({ ...ctx, webServer: options.webServer }); },
    effect(fn) { return fn(); },
  };
  return { ctx, commands, tools, routes };
}

const makeWebServer = (routes) => ({
  register({ path, handler }) { routes.set(path, handler); return () => routes.delete(path); },
});

async function makeWorkspace() {
  const dir = await mkdtemp(join(tmpdir(), 'gamesim-host-'));
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

const runIdOf = (text) => /推演完成：(.+)/.exec(text)[1].trim();

test('工作区解析顺序：代理路径 → 配置 → cwd', () => {
  assert.equal(resolveWorkspace({ workspace: { path: '/a' } }, { workspace: '/b' }), '/a');
  assert.equal(resolveWorkspace({}, { workspace: '/b' }), '/b');
  assert.equal(typeof resolveWorkspace({}, {}), 'string');
});

test('注册 /sim 与 gamesim.* 命令，卸载后清空', async () => {
  const { ctx, commands } = makeCtx({ webServer: makeWebServer(new Map()) });
  const dispose = await createHostPlugin(ctx, { panel: false }).activate();
  assert.deepEqual([...commands.keys()].sort(), ['gamesim.list', 'gamesim.show', 'sim']);
  assert.match(commands.get('sim').description, /博弈推演/);
  await dispose();
  assert.equal(commands.size, 0);
});

test('同名 sim 已存在时让位，不抛错', async () => {
  const { ctx, commands } = makeCtx({ webServer: makeWebServer(new Map()) });
  commands.set('sim', { name: 'sim', description: '别人的' });
  const dispose = await createHostPlugin(ctx, { panel: false }).activate();
  assert.equal(commands.get('sim').description, '别人的');
  assert.equal([...commands.keys()].filter((name) => name === 'sim').length, 1);
  await dispose();
});

test('/sim 跑一局并把三个产物落到工作区', async () => {
  const workspace = await makeWorkspace();
  try {
    const { ctx, commands } = makeCtx({ webServer: makeWebServer(new Map()) });
    const dispose = await createHostPlugin(ctx, { panel: false, workspace: workspace.dir }).activate();
    const answer = await commands.get('sim').handler({ agent: null, rawInput: '推演一次治理 seed 5，3 轮' });
    assert.equal(answer.kind, 'success', answer.text);
    assert.match(answer.text, /governance/);
    const runId = runIdOf(answer.text);
    const dir = join(workspace.dir, '.game-sim', runId);
    assert.match(await readFile(join(dir, 'report.md'), 'utf8'), /## 每轮摘要/);
    assert.ok((await stat(join(dir, 'trace.json'))).size > 100);
    assert.match(await readFile(join(dir, 'summary.csv'), 'utf8'), /runId,round,roleId/);
    await dispose();
  } finally {
    await workspace.cleanup();
  }
});

test('四个工具注册且可直接执行：跑一局、列记录', async () => {
  const workspace = await makeWorkspace();
  try {
    const { ctx, tools } = makeCtx({ webServer: makeWebServer(new Map()) });
    const dispose = await createHostPlugin(ctx, { panel: false, workspace: workspace.dir }).activate();
    assert.deepEqual([...tools.keys()].sort(), ['gamesim_intervene', 'gamesim_list', 'gamesim_run', 'gamesim_show']);
    for (const definition of tools.values()) {
      assert.equal(typeof definition.execute, 'function');
      assert.equal(definition.parameters.type, 'object');
      assert.equal(definition.parameters.additionalProperties, false);
    }
    const answer = await tools.get('gamesim_run').execute({ text: '供应商议价 seed 9' }, { agent: null });
    assert.match(answer.text, /procurement/);
    assert.match((await tools.get('gamesim_list').execute({}, { agent: null })).text, /-procurement-/);
    await dispose();
  } finally {
    await workspace.cleanup();
  }
});

test('有 ctx.jobs 时进后台作业，进度写进作业输出且任务只跑一次', async () => {
  const workspace = await makeWorkspace();
  try {
    const started = [];
    const progress = [];
    const jobs = {
      start(spec) {
        started.push(spec);
        const job = { id: 'gamesim-abc', updateProgress: (line) => progress.push(line), append: () => {} };
        const hooks = spec.run(job);
        return { id: job.id, done: hooks.done };
      },
    };
    const { ctx, commands } = makeCtx({ jobs, webServer: makeWebServer(new Map()) });
    const dispose = await createHostPlugin(ctx, { panel: false, workspace: workspace.dir }).activate();
    const answer = await commands.get('sim').handler({ agent: null, rawInput: '推演治理 seed 3' });
    assert.equal(answer.kind, 'success', answer.text);
    assert.equal(started.length, 1);
    assert.equal(started[0].kind, 'gamesim');
    assert.equal(started[0].label, '/sim 推演治理 seed 3');
    assert.ok(progress.some((line) => /轮最大增益/.test(line)), progress.join('|'));
    await dispose();
  } finally {
    await workspace.cleanup();
  }
});

function fakeResponse() {
  const captured = { status: 0, headers: null, body: '' };
  return {
    captured,
    headersSent: false,
    writeHead(status, headers) { captured.status = status; captured.headers = headers; this.headersSent = true; },
    end(body) { if (body !== undefined && body !== null) captured.body += String(body); this.headersSent = true; },
    write(chunk) { captured.body += String(chunk); return true; },
    flushHeaders() {},
  };
}

test('面板以 /gamesim 前缀挂到 webServer：页面、接口、地址路由都就位，且不再额外监听', async () => {
  const routes = new Map();
  const { ctx } = makeCtx({ webServer: makeWebServer(routes) });
  const plugin = createHostPlugin(ctx, { panel: false, standaloneGraceMs: 40 });
  const dispose = await plugin.activate();
  assert.equal(plugin.mounted, true);
  await new Promise((resolve) => setTimeout(resolve, 90));
  assert.equal(plugin.panelUrl, null, '宽限期后也不该起独立端口');
  assert.equal(plugin.panelUrl, null, '同源挂载时不该再开端口');
  assert.ok(routes.has(MOUNT_PATH), '前缀路由缺失');
  assert.ok(routes.has(PANEL_ROUTE), '地址路由缺失');

  const url = await new Promise((resolve) => {
    routes.get(PANEL_ROUTE)({}, { writeHead() {}, end(json) { resolve(JSON.parse(json)); } });
  });
  assert.equal(url.sameOrigin, true);
  assert.equal(url.url, MOUNT_PATH + '/panel/');
  assert.equal(url.standalone, null);
  assert.equal(url.version, '0.5.0');

  const page = fakeResponse();
  await routes.get(MOUNT_PATH)({ method: 'GET', url: MOUNT_PATH + '/panel' }, page);
  assert.equal(page.captured.status, 200);
  assert.match(page.captured.body, /博弈推演 · 面板/);

  const health = fakeResponse();
  await routes.get(MOUNT_PATH)({ method: 'GET', url: MOUNT_PATH + '/api/health' }, health);
  assert.equal(health.captured.status, 200);
  assert.equal(JSON.parse(health.captured.body).llm.engine, 'solver');

  await dispose();
  assert.equal(routes.size, 0, '卸载应清掉两条路由');
});

test('同源面板能出增量事件游标（SSE 之外的第二通道）', async () => {
  const workspace = await makeWorkspace();
  try {
    const routes = new Map();
    const { ctx, tools } = makeCtx({ webServer: makeWebServer(routes) });
    const dispose = await createHostPlugin(ctx, { panel: false, workspace: workspace.dir }).activate();
    const answer = await tools.get('gamesim_run').execute({ text: '治理 seed 8', rounds: 3 }, { agent: null });
    const runId = runIdOf(answer.text);
    const first = fakeResponse();
    await routes.get(MOUNT_PATH)({ method: 'GET', url: MOUNT_PATH + '/api/runs/' + runId + '/events?after=0' }, first);
    const payload = JSON.parse(first.captured.body);
    assert.equal(payload.ok, true);
    assert.ok(payload.events.length > 5, '事件数 ' + payload.events.length);
    assert.equal(payload.events[0].type, 'run.start');
    assert.equal(payload.done, true);
    const second = fakeResponse();
    await routes.get(MOUNT_PATH)({ method: 'GET', url: MOUNT_PATH + '/api/runs/' + runId + '/events?after=' + payload.next }, second);
    assert.equal(JSON.parse(second.captured.body).events.length, 0, '游标之后应无新事件');
    await dispose();
  } finally {
    await workspace.cleanup();
  }
});
test('注入 ctx.llm 后 channel=llm 真的走模型通道', async () => {
  const workspace = await makeWorkspace();
  try {
    const llm = {
      async *stream() {
        yield { type: 'text-delta', text: '{"strategy":"100"}' };
        yield { type: 'finish' };
      },
    };
    const { ctx, tools } = makeCtx({ llm, webServer: makeWebServer(new Map()) });
    const plugin = createHostPlugin(ctx, { panel: false, workspace: workspace.dir });
    assert.equal(plugin.dshLlm.available, true);
    const dispose = await plugin.activate();
    const answer = await tools.get('gamesim_run').execute({ text: '推演治理', channel: 'llm', rounds: 3 }, { agent: null });
    assert.match(answer.text, /通道 llm/);
    assert.match(answer.text, /降级 0 次/);
    await dispose();
  } finally {
    await workspace.cleanup();
  }
});

test('卸载不删除工作区的 .game-sim 产物', async () => {
  const workspace = await makeWorkspace();
  try {
    const { ctx, commands } = makeCtx({ webServer: makeWebServer(new Map()) });
    const dispose = await createHostPlugin(ctx, { panel: false, workspace: workspace.dir }).activate();
    const answer = await commands.get('sim').handler({ agent: null, rawInput: '治理 seed 2' });
    const runId = runIdOf(answer.text);
    await dispose();
    assert.ok((await readFile(join(workspace.dir, '.game-sim', runId, 'report.md'), 'utf8')).length > 0);
  } finally {
    await workspace.cleanup();
  }
});