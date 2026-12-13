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
  // DSH 的 webserver 直接执行 handler(req, res, peer)，给 {handle} 对象会抛 TypeError，
  // 被兜底成 400 空响应，页签一片空白。这里必须是能直接调用的裸函数。
  assert.equal(typeof prefix.handler, 'function', '前缀处理器必须是函数，不能是 {handle} 对象');
  const exact = routes.find((route) => route.path === PANEL_ROUTE);
  assert.ok(exact, '应挂载 /cascade/panel-url');
  assert.equal(exact.kind, 'exact');
  // 桌面版 iframe 走 dsh-app:// 协议，请求不带 peer。保留默认的 required 会被 webserver
  // 判 503，面板就是一片空白，所以两条路由都必须显式声明 anonymous。
  for (const route of [prefix, exact]) {
    assert.equal(route.auth, 'anonymous', route.path + ' 必须声明 auth: anonymous，否则桌面版 503');
  }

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

test('host: 前缀处理器直连能返回面板 HTML，不会被兜底成 400', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-host-panel-'));
  const { ctx, routes } = fakeContext();
  const plugin = createCascadeHostPlugin(ctx, { workspace, channel: 'sim', route: true, panel: false });
  const dispose = await plugin.activate();
  const prefix = routes.find((route) => route.path === MOUNT_PATH);

  // 照 DSH webserver 的方式调用：直接 await handler(req, res, peer)，中间不做任何适配。
  const chunks = [];
  const res = {
    headersSent: false,
    status: 0,
    writeHead(status) {
      this.status = status;
      this.headersSent = true;
    },
    end(body) {
      if (body !== undefined) chunks.push(Buffer.from(body));
    },
    write(chunk) {
      if (chunk !== undefined) chunks.push(Buffer.from(chunk));
    },
    on() {},
  };
  await prefix.handler({ method: 'GET', url: MOUNT_PATH + '/panel/', headers: {} }, res);
  assert.equal(res.status, 200, '面板首页必须 200；400 说明处理器抛错被兜底了');
  const html = Buffer.concat(chunks).toString('utf8');
  assert.match(html, /多模型协同推演控制台/);

  await dispose();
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

test('host: 走宿主真实通道跑完一局，每个节点都带上 provider 路由', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-host-dsh-'));
  const calls = [];
  const providers = [
    { id: 'codex' },
    { id: 'claude-code' },
    { id: 'deepseek-account' },
  ];
  const models = {
    codex: [{ id: 'gpt-6.1-sol', name: 'GPT 6.1 Sol' }],
    'claude-code': [{ id: 'claude-opus-5-5', name: 'Opus 5.5' }],
    'deepseek-account': [{ id: 'deepseek-flash', name: 'DeepSeek Flash' }],
  };
  // 假宿主 llm：记录每次请求的 provider/model，按角色回合法信封。
  const llm = {
    listProviders: () => providers,
    listModels: async (provider) => models[provider] ?? [],
    async *stream(request) {
      calls.push({ provider: request.provider, model: request.model });
      // messages 的 content 是块数组，拼文本要先取每块的 text。
      const prompt = (request.messages ?? [])
        .map((message) => (Array.isArray(message.content)
          ? message.content.map((block) => (typeof block === 'string' ? block : block?.text ?? '')).join('')
          : String(message.content ?? '')))
        .join('\n');
      let text;
      if (prompt.includes('[[ROLE:PROPOSER]]')) {
        text = JSON.stringify({ status: 'PASS', issues: [], body: '建议先拆读写分离，再评估分库。' });
      } else if (prompt.includes('[[ROLE:REVIEW]]')) {
        // 故意给一条异议，触发裁决节点，让三个模型都真的被调用。
        text = JSON.stringify({ status: 'DISAGREE', issues: ['缺双写回滚预案'], body: '方案可行，但缺回滚预案。' });
      } else {
        text = JSON.stringify({ action: 'final', status: 'PASS', issues: [], body: '定稿：先拆读写分离。' });
      }
      for (let index = 0; index < text.length; index += 16) yield { delta: text.slice(index, index + 16) };
      yield { type: 'finish' };
    },
  };
  const { ctx, tools } = fakeContext();
  ctx.llm = llm;
  ctx.get = (name) => ctx[name];

  const plugin = createCascadeHostPlugin(ctx, { workspace, channel: 'dsh', route: false, panel: false });
  const dispose = await plugin.activate();
  try {
    const runTool = tools.find((tool) => tool.name === 'cascade_run');
    assert.ok(runTool, '缺少 cascade_run 工具');
    const run = await runTool.execute({
      question: '订单库要不要拆？',
      scenarioId: 'architecture',
      models: ['codex/gpt-6.1-sol', 'claude-code/claude-opus-5-5', 'deepseek-account/deepseek-flash'],
    }, { agent: null });

    assert.ok(run.value.taskId, '应返回 taskId');
    assert.match(run.text, /轨迹/);
    // 审查节点可能因为风险条数不够而重试一次，所以只要求至少三次真实请求。
    assert.ok(calls.length >= 3, '提案、审查、裁决三个节点都该发出请求，实际 ' + calls.length);
    // 关键断言：provider 与 model 分开传，不是把整串塞给 model。
    for (const call of calls) {
      assert.ok(call.provider, '每次请求都必须带 provider：' + JSON.stringify(call));
      assert.equal(call.model.includes('/'), false, 'model 不能带路由前缀：' + call.model);
    }
    const sent = new Set(calls.map((call) => call.provider + '/' + call.model));
    assert.deepEqual([...sent].sort(), [
      'claude-code/claude-opus-5-5',
      'codex/gpt-6.1-sol',
      'deepseek-account/deepseek-flash',
    ]);
  } finally {
    await dispose();
  }
});
