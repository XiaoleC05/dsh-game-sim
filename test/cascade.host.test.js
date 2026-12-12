import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createCascadeHostPlugin, MOUNT_PATH, PANEL_ROUTE, resolveWorkspace, VERSION } from '../src/cascade/host.js';

/** 假 ctx：只实现插件会探测的三个服务与 logger。 */
function fakeContext(options = {}) {
  const commands = [];
  const tools = [];
  const routes = [];
  const warnings = [];
  const ctx = {
    logger: { info: () => {}, warn: (payload) => warnings.push(payload) },
    commands: {
      register(definition) {
        commands.push(definition);
        return () => {
          const index = commands.indexOf(definition);
          if (index >= 0) commands.splice(index, 1);
        };
      },
    },
    tools: {
      register(definition) {
        if (options.toolsThrow && definition.name === options.toolsThrow) throw new Error('工具名冲突');
        tools.push(definition);
        return () => {
          const index = tools.indexOf(definition);
          if (index >= 0) tools.splice(index, 1);
        };
      },
    },
    webServer: {
      register(route) {
        routes.push(route);
        return () => {
          const index = routes.indexOf(route);
          if (index >= 0) routes.splice(index, 1);
        };
      },
    },
    get(name) {
      return ctx[name];
    },
  };
  return { ctx, commands, tools, routes, warnings };
}

test('host: 注册命令、工具与两条面板路由', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-host-'));
  const { ctx, commands, tools, routes } = fakeContext();
  const plugin = createCascadeHostPlugin(ctx, { workspace, channel: 'sim', route: true });
  const dispose = await plugin.activate();

  assert.deepEqual(commands.map((item) => item.name), ['cascade', 'cascade.list', 'cascade.show']);
  const toolNames = tools.map((item) => item.name);
  for (const name of ['cascade_run', 'cascade_list', 'cascade_report', 'cascade_ask', 'cascade_eval']) {
    assert.ok(toolNames.includes(name), '缺少工具 ' + name);
  }
  for (const tool of tools) {
    assert.equal(tool.parameters.type, 'object', tool.name);
    assert.equal(typeof tool.execute, 'function', tool.name);
  }
  const prefix = routes.find((route) => route.path === MOUNT_PATH);
  assert.ok(prefix, '应挂载 /cascade 前缀');
  assert.equal(prefix.kind, 'prefix');
  // 与既有博弈推演面板一致：宿主接受带 handle() 的处理器对象，也接受裸函数。
  const callable = typeof prefix.handler === 'function' || typeof prefix.handler?.handle === 'function';
  assert.ok(callable, '前缀处理器必须可调用');
  const exact = routes.find((route) => route.path === PANEL_ROUTE);
  assert.ok(exact, '应挂载 /cascade/panel-url');
  assert.equal(exact.kind, 'exact');

  // panel-url 返回同源相对路径
  const res = {
    headers: {},
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
    },
    end(body) {
      this.body = body;
    },
  };
  await exact.handler({ url: PANEL_ROUTE, method: 'GET', headers: {} }, res);
  assert.equal(res.status, 200);
  const payload = JSON.parse(res.body);
  assert.equal(payload.url, MOUNT_PATH + '/panel/');
  assert.equal(payload.sameOrigin, true);
  assert.equal(payload.version, VERSION);

  await dispose();
  assert.equal(commands.length, 0, 'dispose 后命令注销');
  assert.equal(tools.length, 0, 'dispose 后工具注销');
  assert.equal(routes.length, 0, 'dispose 后路由注销');
});

test('host: /cascade 命令跑一局并写出报告', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-host-cmd-'));
  const { ctx, commands } = fakeContext();
  const plugin = createCascadeHostPlugin(ctx, { workspace, channel: 'sim', route: false, panel: false });
  const dispose = await plugin.activate();
  const command = commands.find((item) => item.name === 'cascade');
  const result = await command.handler({ agent: null, rawInput: '单体订单系统要不要拆微服务？' });
  assert.equal(result.kind, 'success');
  assert.match(result.text, /轨迹/);
  assert.match(result.text, /指标/);
  const list = await commands.find((item) => item.name === 'cascade.list').handler({ agent: null });
  assert.match(list.text, /done|paused|draft/);
  await dispose();
});

test('host: 空输入的命令给出用法而不是抛错', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-host-usage-'));
  const { ctx, commands } = fakeContext();
  const plugin = createCascadeHostPlugin(ctx, { workspace, channel: 'sim', route: false, panel: false });
  const dispose = await plugin.activate();
  const result = await commands.find((item) => item.name === 'cascade').handler({ agent: null, rawInput: '   ' });
  assert.equal(result.kind, 'error');
  assert.match(result.text, /用法/);
  const missing = await commands.find((item) => item.name === 'cascade.show').handler({ agent: null, rawInput: '' });
  assert.equal(missing.kind, 'error');
  await dispose();
});

test('host: 工具跑一局并返回可读摘要，report 与 ask 复用同一份落盘记录', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-host-tool-'));
  const { ctx, tools } = fakeContext();
  const plugin = createCascadeHostPlugin(ctx, { workspace, channel: 'sim', route: false, panel: false });
  const dispose = await plugin.activate();

  const run = await tools.find((item) => item.name === 'cascade_run').execute(
    { question: '核心支付链路大促当天 30% 超时，第一小时怎么处置？', scenarioId: 'crisis' },
    { agent: null },
  );
  assert.match(run.text, /轨迹/);
  assert.ok(run.value.taskId);
  assert.ok(run.value.roundId);

  const report = await tools.find((item) => item.name === 'cascade_report').execute(
    { taskId: run.value.taskId, roundId: run.value.roundId },
    { agent: null },
  );
  assert.match(report.text, /决策报告|异议/);

  const ask = await tools.find((item) => item.name === 'cascade_ask').execute(
    { taskId: run.value.taskId, question: '这局闭环率是多少' },
    { agent: null },
  );
  assert.match(ask.text, /闭环率/);

  const missing = await tools.find((item) => item.name === 'cascade_report').execute({ taskId: 'nope' }, { agent: null });
  assert.match(missing.text, /找不到/);
  await dispose();
});

test('host: 工具注册失败不拖垮插件，其余工具照常可用', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-host-degrade-'));
  const { ctx, tools, warnings } = fakeContext({ toolsThrow: 'cascade_list' });
  const plugin = createCascadeHostPlugin(ctx, { workspace, channel: 'sim', route: false, panel: false });
  const dispose = await plugin.activate();
  assert.equal(tools.some((item) => item.name === 'cascade_list'), false);
  assert.equal(tools.some((item) => item.name === 'cascade_run'), true);
  assert.ok(warnings.some((row) => row.event === 'cascade.tool.failed'));
  await dispose();
});

test('host: 没有 webServer 时不抛错（面板缺席也能用命令）', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-host-noweb-'));
  const { ctx, commands } = fakeContext();
  ctx.webServer = undefined;
  const plugin = createCascadeHostPlugin(ctx, { workspace, channel: 'sim', route: true, panel: false });
  const dispose = await plugin.activate();
  assert.ok(commands.length >= 1);
  assert.equal(plugin.mounted, false);
  await dispose();
  // dispose 之后不能残留定时器把进程挂住
});

test('host: 工作区解析顺序为会话路径优先于配置', () => {
  assert.equal(resolveWorkspace({ workspacePath: 'D:/a' }, { workspace: 'D:/b' }), 'D:/a');
  assert.equal(resolveWorkspace({}, { workspace: 'D:/b' }), 'D:/b');
  assert.equal(resolveWorkspace(null, {}).length > 0, true);
});
