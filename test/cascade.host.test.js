import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir } from 'node:fs/promises';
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
        // 照 DSH 0.3 的 commands 校验：命令名不能含点。
        if (!/^[a-z][a-z0-9_-]*$/u.test(definition?.name ?? '')) {
          throw new TypeError('command name "' + definition?.name + '" must match /^[a-z][a-z0-9_-]*$/u');
        }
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
        // 照 DSH 0.3 的 assertToolDefinition：没有 output 声明直接拒绝注册。
        if (!definition.output || typeof definition.output.schema !== 'object' || typeof definition.output.render !== 'function') {
          throw new TypeError(`tool "${definition.name}" must declare output { schema, render, presentationMeta? }`);
        }
        tools.push(definition);
        return () => {
          const index = tools.indexOf(definition);
          if (index >= 0) tools.splice(index, 1);
        };
      },
    },
    workingDirectory: options.workingDirectory,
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

/** 按 DSH 0.3 的流水线语义取工具结果：execute 给规范值，模型只看到 render 的文本块。 */
async function callTool(tools, name, args = {}, exec = { agent: null }) {
  const tool = tools.find((item) => item.name === name);
  assert.ok(tool, '缺少工具 ' + name);
  const canonical = await tool.execute(args, exec);
  assert.equal(typeof canonical?.text, 'string', name + ' 的规范值必须带 text');
  assert.ok(Object.hasOwn(canonical, 'value'), name + ' 的规范值必须带 value');
  const content = tool.output.render(args, canonical);
  assert.ok(Array.isArray(content) && content.length > 0, name + ' 的 render 必须返回非空内容块');
  assert.ok(content.every((block) => block?.type === 'text' && typeof block.text === 'string'), name + ' 的 render 只能产出文本块');
  return { text: content.map((block) => block.text).join(''), canonical };
}

test('host: 注册命令、工具与两条面板路由', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-host-'));
  const { ctx, commands, tools, routes } = fakeContext();
  const plugin = createCascadeHostPlugin(ctx, { workspace, channel: 'sim', route: true });
  const dispose = await plugin.activate();

  assert.deepEqual(commands.map((item) => item.name), ['cascade', 'cascade-list', 'cascade-show']);
  const toolNames = tools.map((item) => item.name);
  for (const name of ['cascade_run', 'cascade_cancel', 'cascade_list', 'cascade_report', 'cascade_ask', 'cascade_eval']) {
    assert.ok(toolNames.includes(name), '缺少工具 ' + name);
  }
  for (const tool of tools) {
    assert.equal(tool.parameters.type, 'object', tool.name);
    assert.equal(typeof tool.execute, 'function', tool.name);
    // DSH 0.3 注册网关：output 缺失会抛 TypeError，工具静默消失。
    assert.equal(tool.output.schema.type, 'object', tool.name + ' 缺 output.schema');
    assert.deepEqual(tool.output.schema.required, ['text', 'value'], tool.name + ' 的规范值字段不全');
    assert.deepEqual(tool.output.render({}, { text: '摘要', value: { ok: true } }), [{ type: 'text', text: '摘要' }], tool.name + ' 的 render 要投影文本块');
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
  const list = await commands.find((item) => item.name === 'cascade-list').handler({ agent: null });
  assert.match(list.text, /done|paused|draft/);
  await dispose();
});

test('host: 显式真实通道缺失 fail-closed，不创建任务也不回落模拟', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-host-strict-'));
  const { ctx, commands, tools } = fakeContext();
  const plugin = createCascadeHostPlugin(ctx, { workspace, channel: 'dsh', allowSimFallback: true, route: false, panel: false });
  const dispose = await plugin.activate();
  const entry = plugin.contextFor(workspace);
  assert.equal(entry.mode, 'unavailable');
  assert.equal(entry.port, null);
  const result = await commands.find((item) => item.name === 'cascade').handler({ agent: null, rawInput: '单体订单系统要不要拆微服务？' });
  assert.equal(result.kind, 'error');
  assert.match(result.text, /CHANNEL_UNAVAILABLE/);
  assert.match(result.text, /宿主没有 llm 服务/);
  assert.equal((await entry.store.listTasks()).length, 0, '通道不可用时不能先落任务再失败');
  await assert.rejects(
    () => callTool(tools, 'cascade_run', { question: '单体订单系统要不要拆微服务？' }),
    (error) => error.code === 'CHANNEL_UNAVAILABLE' && /llm/.test(error.reason),
  );
  assert.equal((await entry.store.listTasks()).length, 0);
  await dispose();
});

test('host: auto+allowSimFallback 的回落写入命令、工具、快照与报告', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-host-fallback-'));
  const { ctx, commands, tools } = fakeContext();
  const plugin = createCascadeHostPlugin(ctx, { workspace, channel: 'auto', allowSimFallback: true, route: false, panel: false });
  const dispose = await plugin.activate();
  const command = await commands.find((item) => item.name === 'cascade').handler({ agent: null, rawInput: '单体订单系统要不要拆微服务？' });
  assert.equal(command.kind, 'success');
  assert.match(command.text, /通道 sim（回落）/);
  assert.match(command.text, /allowSimFallback/);
  const entry = plugin.contextFor(workspace);
  const task = (await entry.store.listTasks())[0];
  const snapshot = await entry.store.readSnapshot(task.id, task.latestRoundId);
  assert.equal(snapshot.channel, 'sim');
  assert.equal(snapshot.channelRequested, 'auto');
  assert.equal(snapshot.channelFallback, true);
  assert.match(snapshot.channelReason, /allowSimFallback/);
  assert.equal(snapshot.nodes.find((run) => run.nodeId === 'M1').channel, 'sim');
  const report = await entry.store.readReport(task.id, task.latestRoundId);
  assert.match(report, /通道 sim（回落）/);
  assert.match(report, /通道来源：配置 auto/);
  assert.match(report, /fallback=true/);
  const run = await callTool(tools, 'cascade_run', { question: '大促当天支付超时怎么处置？', scenarioId: 'crisis' });
  assert.equal(run.canonical.value.channel, 'sim');
  assert.equal(run.canonical.value.channelRequested, 'auto');
  assert.equal(run.canonical.value.channelFallback, true);
  assert.match(run.canonical.value.channelReason, /allowSimFallback/);
  assert.match(run.text, /通道 sim（回落）/);
  await dispose();
});

test('host: llm 迟到后重新解析通道，provider 名单就绪后按拆分路由请求', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-host-late-'));
  const { ctx } = fakeContext();
  const plugin = createCascadeHostPlugin(ctx, { workspace, channel: 'dsh', route: false, panel: false });
  const dispose = await plugin.activate();
  const entry = plugin.contextFor(workspace);
  assert.equal(entry.mode, 'unavailable');
  const calls = [];
  ctx.llm = {
    listProviders: () => [{ id: 'late-route' }],
    listModels: async () => [{ id: 'model-a', name: 'Model A' }],
    async *stream(request) {
      calls.push({ provider: request.provider, model: request.model });
      yield { delta: JSON.stringify({ status: 'PASS', issues: [], body: 'ok' }) };
      yield { type: 'finish' };
    },
  };
  ctx.get = (name) => ctx[name];
  await entry.refreshChannel();
  assert.equal(entry.mode, 'dsh');
  assert.ok(entry.port);
  const result = await entry.gateway.call({ nodeId: 'M1', modelId: 'late-route/model-a', messages: [{ role: 'user', content: '只回复 ok' }] });
  assert.equal(result.ok, true);
  assert.deepEqual(calls.at(-1), { provider: 'late-route', model: 'model-a' });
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
  const missing = await commands.find((item) => item.name === 'cascade-show').handler({ agent: null, rawInput: '' });
  assert.equal(missing.kind, 'error');
  await dispose();
});

test('host: 工具跑一局并返回可读摘要，report 与 ask 复用同一份落盘记录', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-host-tool-'));
  const { ctx, tools } = fakeContext();
  const plugin = createCascadeHostPlugin(ctx, { workspace, channel: 'sim', route: false, panel: false });
  const dispose = await plugin.activate();

  const run = await callTool(tools, 'cascade_run', { question: '核心支付链路大促当天 30% 超时，第一小时怎么处置？', scenarioId: 'crisis' });
  assert.match(run.text, /轨迹/);
  assert.ok(run.canonical.value.taskId);
  assert.ok(run.canonical.value.roundId);

  const report = await callTool(tools, 'cascade_report', { taskId: run.canonical.value.taskId, roundId: run.canonical.value.roundId });
  assert.match(report.text, /决策报告|异议/);

  const ask = await callTool(tools, 'cascade_ask', { taskId: run.canonical.value.taskId, question: '这局闭环率是多少' });
  assert.match(ask.text, /闭环率/);

  const missing = await callTool(tools, 'cascade_report', { taskId: 'nope' });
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

test('host: 工作区解析优先显式配置，再取 workingDirectory 与会话 cwd', () => {
  const legacy = { workspace: { path: 'D:/removed-workspace' }, workspacePath: 'D:/removed-agent-path', cwd: 'D:/removed-agent-cwd' };
  const session = { header: { cwd: 'D:/h' } };
  const workingDirectory = { get: (value) => (value === session ? 'D:/w' : undefined), defaultDirectory: 'D:/default' };
  assert.equal(resolveWorkspace({ ...legacy, session }, { workspace: 'D:/b' }, workingDirectory), 'D:/b', '显式 workspace 最优先');
  assert.equal(resolveWorkspace({}, { workspace: 'D:/b' }), 'D:/b');
  assert.equal(resolveWorkspace({ session }, { workspace: '' }), 'D:/h');
  assert.equal(resolveWorkspace({ session }, { workspace: '' }, workingDirectory), 'D:/w', 'workingDirectory.get(session) 优先于 session.header.cwd');
  assert.equal(resolveWorkspace({ session: { header: {} } }, { workspace: '' }, workingDirectory), 'D:/default', '无会话目录记录时回退 defaultDirectory');
  assert.equal(resolveWorkspace(null, { workspace: '' }, workingDirectory), 'D:/default');
  assert.equal(resolveWorkspace(null, {}).length > 0, true);
});

test('host: DSH 0.4 已移除的 Agent/Workspace 字段不再参与工作区解析', () => {
  const removed = {
    workspace: { path: 'D:/removed-workspace' },
    workspacePath: 'D:/removed-agent-path',
    cwd: 'D:/removed-agent-cwd',
    session: { header: {}, cwd: 'D:/removed-session-cwd' },
  };
  assert.equal(resolveWorkspace(removed, { workspace: '' }), process.cwd(), '仅带已移除字段时应回退进程 cwd');
  const workingDirectory = { get: () => undefined, defaultDirectory: 'D:/default' };
  assert.equal(resolveWorkspace(removed, { workspace: '' }, workingDirectory), 'D:/default', '已移除字段不得压过 defaultDirectory');
  const session = { header: { cwd: 'D:/h' } };
  const withSession = { get: (value) => (value === session ? 'D:/w' : undefined), defaultDirectory: 'D:/default' };
  assert.equal(resolveWorkspace({ ...removed, session }, { workspace: '' }, withSession), 'D:/w', 'workingDirectory.get(session) 优先于 header.cwd 与已移除字段');
  assert.equal(resolveWorkspace({ ...removed, session }, { workspace: '' }), 'D:/h', 'header.cwd 仍是权威回退，且优先于已移除字段');
  assert.ok(resolveWorkspace(removed, { workspace: '' }, null).length > 0);
});

test('host: 命令按会话工作区落盘，面板存储根使用默认工作区且相对 storageRoot 基于工作区', async () => {
  const defaultDir = await mkdtemp(join(tmpdir(), 'cascade-host-default-'));
  const sessionDir = await mkdtemp(join(tmpdir(), 'cascade-host-session-'));
  const session = { header: { cwd: sessionDir } };
  const agent = { id: 's1', session };
  const workingDirectory = { get: (value) => (value === session ? sessionDir : undefined), defaultDirectory: defaultDir };
  const { ctx, commands } = fakeContext({ workingDirectory });
  const plugin = createCascadeHostPlugin(ctx, { workspace: '', channel: 'sim', route: false, panel: false });
  const dispose = await plugin.activate();
  assert.equal(plugin.storageRoot, join(defaultDir, '.cascade'));
  const result = await commands.find((item) => item.name === 'cascade').handler({ agent, rawInput: '会话工作区测试' });
  assert.equal(result.kind, 'success');
  const sessionTasks = await readdir(join(sessionDir, '.cascade', 'tasks'));
  assert.ok(sessionTasks.length > 0, '命令生成的轨迹应落在会话工作区');
  await assert.rejects(() => readdir(join(defaultDir, '.cascade', 'tasks')), /ENOENT/, '不能落到默认/进程工作区');
  await dispose();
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
    const run = await callTool(tools, 'cascade_run', {
      question: '订单库要不要拆？',
      scenarioId: 'architecture',
      models: ['codex/gpt-6.1-sol', 'claude-code/claude-opus-5-5', 'deepseek-account/deepseek-flash'],
    });

    assert.ok(run.canonical.value.taskId, '应返回 taskId');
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

test('host: 宿主 signal 中止时，cascade_run 工具与 /cascade 命令都落成 cancelled', async () => {
  for (const via of ['tool', 'command']) {
    const workspace = await mkdtemp(join(tmpdir(), 'cascade-host-abort-'));
    let markStarted;
    const started = new Promise((resolve) => { markStarted = resolve; });
    const llm = {
      listProviders: () => [{ id: 'slow' }],
      listModels: async () => [
        { id: 'node-a', name: 'Node A' },
        { id: 'node-b', name: 'Node B' },
        { id: 'node-c', name: 'Node C' },
        { id: 'node-d', name: 'Node D' },
      ],
      async *stream(request) {
        markStarted();
        await new Promise((_resolve, reject) => {
          const abort = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
          if (request.signal?.aborted) abort();
          else request.signal?.addEventListener('abort', abort, { once: true });
        });
        yield { type: 'finish' };
      },
    };
    const { ctx, tools, commands } = fakeContext();
    ctx.llm = llm;
    ctx.get = (name) => ctx[name];
    const plugin = createCascadeHostPlugin(ctx, { workspace, channel: 'dsh', route: false, panel: false });
    const dispose = await plugin.activate();
    try {
      const controller = new AbortController();
      const pending = via === 'tool'
        ? callTool(tools, 'cascade_run', {
          question: '订单库要不要拆？',
          scenarioId: 'architecture',
          models: ['slow/node-a', 'slow/node-b', 'slow/node-c'],
        }, { agent: null, signal: controller.signal })
        : commands.find((item) => item.name === 'cascade').handler({
          agent: null,
          rawInput: '订单库要不要拆？',
          signal: controller.signal,
        });
      await started;
      controller.abort();
      await pending;
      const tasks = await plugin.contextFor(workspace).store.listTasks();
      assert.equal(tasks.length, 1, via + ' 应该落一条任务');
      assert.equal(tasks[0].status, 'cancelled', via + ' 应把宿主取消落成 cancelled');
    } finally {
      await dispose();
    }
  }
});
