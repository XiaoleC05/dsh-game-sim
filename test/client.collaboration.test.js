import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const fakeReact = { createElement: () => null };

async function loadHelpers() {
  const loaded = [];
  const previous = globalThis.window;
  globalThis.window = { __ModuleLoader__: { load: (mod) => loaded.push(mod) } };
  try {
    const href = pathToFileURL(join(process.cwd(), 'client.js')).href + '?v=' + Date.now() + Math.random();
    await import(href);
  } finally {
    globalThis.window = previous;
  }
  assert.equal(loaded.length, 1);
  const plugin = loaded[0].factory((name) => {
    if (name === 'react') return fakeReact;
    throw new Error('意外的 require：' + name);
  });
  assert.ok(plugin.helpers, 'client 应暴露纯逻辑测试入口');
  return plugin.helpers;
}

const doc = {
  engines: [
    {
      id: 'deepseek-harness', name: 'DeepSeek Harness', provider: 'deepseek-account', providers: ['deepseek-account'], model: 'deepseek-chat',
      models: [{ provider: 'deepseek-account', id: 'native-from-load', name: '不该出现' }],
      preferences: { id: 'deepseek-harness', models: [{ provider: 'deepseek-account', id: 'native-pref', name: '也不该出现' }] },
    },
    {
      id: 'claude-code', name: 'Claude Code', provider: 'claude-code', providers: ['claude-code', 'claude-alt'], model: 'opus',
      models: [
        { provider: 'claude-code', id: 'opus', name: 'Opus' },
        { provider: 'claude-code', id: 'sonnet', name: 'Sonnet' },
      ],
      preferences: {
        id: 'claude-code',
        models: [
          { provider: 'claude-code', id: 'sonnet', name: 'Sonnet 偏好' },
          { provider: 'claude-code', id: 'haiku', name: 'Haiku' },
        ],
      },
    },
  ],
};
const catalog = {
  groups: [
    { id: 'deepseek-account', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }, { id: 'deepseek-reasoner', name: 'DeepSeek Reasoner' }] },
    { id: 'claude-code', models: [{ id: 'opus', name: 'Opus 目录' }, { id: 'new-model', name: 'New Model' }] },
    { id: 'third-party', models: [{ id: 'm', name: 'M' }] },
  ],
};

test('client helpers: 模型由 load 与 catalog 合并去重，原生模型只取 catalog', async () => {
  const { mergeModelOptions, keyOf } = await loadHelpers();
  const options = mergeModelOptions(doc, catalog);
  const keys = options.map((option) => option.key);
  assert.equal(new Set(keys).size, keys.length, 'provider/model 必须唯一');
  // 外部引擎模型先来自 load（含 preferences.models），按首次出现保留。
  assert.equal(options[0].key, keyOf('claude-code', 'opus'));
  assert.equal(options[0].label, 'Claude Code · Opus (claude-code)');
  assert.deepEqual(options.slice(0, 3).map((option) => option.model), ['opus', 'sonnet', 'haiku']);
  assert.equal(options[1].name, 'Sonnet', '重复模型保留 load 首次出现的名称');
  // catalog 补充外部引擎的新模型与原生引擎模型。
  assert.ok(options.some((option) => option.key === keyOf('claude-code', 'new-model') && option.engineId === 'claude-code'));
  const nativeChat = options.find((option) => option.key === keyOf('deepseek-account', 'deepseek-chat'));
  assert.ok(nativeChat, '原生模型必须从 catalog 进入');
  assert.equal(nativeChat.engineId, 'deepseek-harness');
  assert.equal(nativeChat.source, 'catalog');
  assert.equal(nativeChat.label, 'DeepSeek Harness · DeepSeek Chat (deepseek-account)');
  assert.ok(options.some((option) => option.key === keyOf('deepseek-account', 'deepseek-reasoner')));
  assert.ok(options.some((option) => option.key === keyOf('third-party', 'm') && option.engineId === 'deepseek-harness'));
  assert.equal(keys.includes(keyOf('deepseek-account', 'native-from-load')), false, '原生模型不许来自 load');
  assert.equal(keys.includes(keyOf('deepseek-account', 'native-pref')), false, '原生模型不许来自 preferences');
  assert.equal(options.filter((option) => option.key === keyOf('claude-code', 'opus')).length, 1, '目录重复项不另增');
  assert.deepEqual(mergeModelOptions(null, null), []);
  assert.deepEqual(mergeModelOptions({ engines: 'bad' }, { groups: 'bad' }), []);
});

test('client helpers: iframe 路由只替换 hash，保留原有路径与查询串', async () => {
  const { withPanelRoute } = await loadHelpers();
  assert.equal(withPanelRoute('/cascade/panel/', 'setup'), '/cascade/panel/#/setup');
  assert.equal(withPanelRoute('/cascade/panel/?a=1', 'eval'), '/cascade/panel/?a=1#/eval');
  assert.equal(withPanelRoute('http://127.0.0.1:57510/panel/#/old', 'history'), 'http://127.0.0.1:57510/panel/#/history');
  assert.equal(withPanelRoute(null, 'eval'), null);
});

test('client helpers: 六个视图可定位，未知视图被拒绝', async () => {
  const { VIEWS, normalizeView } = await loadHelpers();
  assert.deepEqual(VIEWS.map((view) => view.label), ['同题对比', '智能分工', '接力复核', '协同推演', '模型评测', '历史']);
  assert.deepEqual(VIEWS.slice(3).map((view) => view.route), ['setup', 'eval', 'history']);
  for (const view of VIEWS) assert.equal(normalizeView(view.id), view.id);
  assert.equal(normalizeView('nope'), null);
  assert.equal(normalizeView(undefined), null);
});

test('client helpers: RPC 错误码翻译成中文，网络失败与未知码有兜底', async () => {
  const { describeRpcError, errorCodeOf } = await loadHelpers();
  assert.match(describeRpcError({ code: 'invalid' }), /2–4 个/);
  assert.match(describeRpcError({ code: 'no-process' }), /目标会话/);
  assert.match(describeRpcError({ code: 'subagents-unavailable' }), /子代理/);
  assert.match(describeRpcError({ code: 'forbidden' }), /权限/);
  assert.match(describeRpcError({ code: 'unavailable' }), /暂不可用/);
  assert.match(describeRpcError(new Error('conflict')), /配置已变化/);
  assert.match(describeRpcError({ message: 'Failed to fetch' }), /无法连接宿主/);
  assert.doesNotMatch(describeRpcError({ code: 'weird-code' }), /weird-code|。$/);
  assert.match(describeRpcError(null), /操作失败/);
  assert.equal(errorCodeOf({ error: { code: 'invalid' } }), 'invalid');
});

test('client helpers: 同题对比按勾选顺序构造 routes，不夹带 prefer', async () => {
  const { mergeModelOptions, buildCollaboratePayload, keyOf } = await loadHelpers();
  const options = mergeModelOptions(doc, catalog);
  const first = keyOf('claude-code', 'sonnet');
  const second = keyOf('deepseek-account', 'deepseek-chat');
  const payload = buildCollaboratePayload({
    mode: 'compare', sessionId: 's-1', prompt: '检查结果', selected: [first, second], options,
    roles: { [first]: 'review' },
  });
  assert.deepEqual(payload, {
    sessionId: 's-1', prompt: '检查结果', mode: 'compare',
    routes: [{ provider: 'claude-code', model: 'sonnet' }, { provider: 'deepseek-account', model: 'deepseek-chat' }],
  });
  const reversed = buildCollaboratePayload({
    mode: 'relay', sessionId: 's-1', prompt: '复核', selected: [second, first], options,
  });
  assert.deepEqual(reversed.routes.map((route) => route.model), ['deepseek-chat', 'sonnet']);
});

test('client helpers: 智能分工只带有效的 prefer，规则校验 2–4 个模型、prompt 与 16 行上限', async () => {
  const { mergeModelOptions, buildCollaboratePayload, keyOf } = await loadHelpers();
  const options = mergeModelOptions(doc, catalog);
  const keys = options.map((option) => option.key);
  const payload = buildCollaboratePayload({
    mode: 'assign', sessionId: 's-1', prompt: '[代码] 实现登录\n[文档] 写 README', selected: [keys[0], keys[1]], options,
    roles: { [keys[0]]: 'code', [keys[1]]: 'bogus' },
  });
  assert.deepEqual(payload.routes, [
    { provider: 'claude-code', model: 'opus', prefer: 'code' },
    { provider: 'claude-code', model: 'sonnet' },
  ]);
  assert.equal('prefer' in payload.routes[1], false);
  const base = { mode: 'assign', sessionId: 's-1', prompt: '任务', selected: [keys[0], keys[1]], options };
  const expectInvalid = (patch, pattern) => assert.throws(
    () => buildCollaboratePayload({ ...base, ...patch }),
    (error) => error.code === 'invalid' && pattern.test(error.userMessage),
  );
  expectInvalid({ sessionId: '' }, /目标会话/);
  expectInvalid({ selected: [keys[0]] }, /2–4/);
  expectInvalid({ selected: keys.slice(0, 5) }, /2–4/);
  expectInvalid({ selected: [keys[0], 'missing'] }, /失效/);
  expectInvalid({ selected: [keys[0], keys[0]] }, /不能重复/);
  expectInvalid({ prompt: '   ' }, /任务内容/);
  expectInvalid({ prompt: 'x'.repeat(12001) }, /12000/);
  expectInvalid({ prompt: Array.from({ length: 17 }, (_, i) => '任务' + i).join('\n') }, /16 行/);
  expectInvalid({ mode: 'bogus' }, /未知/);
});
