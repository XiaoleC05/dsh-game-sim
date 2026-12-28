import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// ---- 极简 React hooks 渲染器：测试零依赖，不引 jsdom / @testing-library。 ----
function createMiniReact() {
  const internals = { current: null, instances: new Map(), pendingEffects: [], dirty: false, tree: null, rootElement: null };
  const useState = (initial) => {
    const instance = internals.current;
    const index = instance.cursor++;
    if (!Object.prototype.hasOwnProperty.call(instance.hooks, index)) {
      instance.hooks[index] = typeof initial === 'function' ? initial() : initial;
    }
    const set = (value) => {
      const next = typeof value === 'function' ? value(instance.hooks[index]) : value;
      if (!Object.is(next, instance.hooks[index])) { instance.hooks[index] = next; internals.dirty = true; }
    };
    return [instance.hooks[index], set];
  };
  const useRef = (initial) => {
    const instance = internals.current;
    const index = instance.cursor++;
    if (!Object.prototype.hasOwnProperty.call(instance.hooks, index)) instance.hooks[index] = { current: initial };
    return instance.hooks[index];
  };
  const useEffect = (fn, deps) => {
    const instance = internals.current;
    const index = instance.cursor++;
    const previous = instance.effects[index];
    const changed = !previous || !deps || deps.length !== previous.deps.length || deps.some((value, i) => !Object.is(value, previous.deps[i]));
    if (changed) internals.pendingEffects.push({ instance, index, fn, deps });
  };
  const createElement = (type, props, ...children) => {
    const flat = [];
    const push = (items) => { for (const item of items) { if (Array.isArray(item)) push(item); else flat.push(item); } };
    push(children);
    return { type, props: props || {}, children: flat };
  };
  const React = { createElement, useState, useRef, useEffect };
  const cleanupInstance = (instance) => {
    for (const key of Object.keys(instance.effects)) {
      const effect = instance.effects[key];
      if (effect && typeof effect.cleanup === 'function') { try { effect.cleanup(); } catch (error) { void error; } }
    }
    instance.effects = {};
  };
  const renderNode = (node, path, seen) => {
    if (node === null || node === undefined || typeof node === 'boolean') return null;
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) {
      const out = [];
      node.forEach((child) => { const rendered = renderNode(child, path + '[' + out.length + ']', seen); if (Array.isArray(rendered)) out.push(...rendered); else if (rendered !== null) out.push(rendered); });
      return out;
    }
    if (typeof node.type === 'function') {
      const name = node.type.name || 'Anonymous';
      const id = path + ':' + name;
      seen.add(id);
      let instance = internals.instances.get(id);
      if (!instance) { instance = { hooks: {}, effects: {}, cursor: 0, id }; internals.instances.set(id, instance); }
      instance.cursor = 0;
      internals.current = instance;
      let output;
      try { output = node.type({ ...node.props, children: node.children }); } finally { internals.current = null; }
      return renderNode(output, path + '/>' + name, seen);
    }
    const children = [];
    node.children.forEach((child, index) => {
      const rendered = renderNode(child, path + '/' + index, seen);
      if (Array.isArray(rendered)) children.push(...rendered); else if (rendered !== null) children.push(rendered);
    });
    return { tag: node.type, props: node.props, children };
  };
  const commit = () => {
    const effects = internals.pendingEffects;
    internals.pendingEffects = [];
    for (const { instance, index, fn, deps } of effects) {
      const previous = instance.effects[index];
      if (previous && typeof previous.cleanup === 'function') { try { previous.cleanup(); } catch (error) { void error; } }
      const cleanup = fn();
      instance.effects[index] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : null };
    }
  };
  const render = (element) => {
    internals.rootElement = element;
    let guard = 0;
    do {
      internals.dirty = false;
      internals.pendingEffects = [];
      const seen = new Set();
      internals.tree = renderNode(element, 'root', seen);
      commit();
      for (const [id, instance] of [...internals.instances]) {
        if (!seen.has(id)) { cleanupInstance(instance); internals.instances.delete(id); }
      }
      guard++;
    } while (internals.dirty && guard < 50);
    return internals.tree;
  };
  const flush = async (rounds = 8) => {
    for (let i = 0; i < rounds; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (internals.dirty || internals.pendingEffects.length) render(internals.rootElement);
    }
    return internals.tree;
  };
  const unmount = () => {
    for (const instance of internals.instances.values()) cleanupInstance(instance);
    internals.instances.clear();
    internals.tree = null;
    internals.dirty = false;
  };
  return { React, render, flush, unmount, get tree() { return internals.tree; } };
}

function textOf(node) {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (node.children) return node.children.map(textOf).join('');
  return '';
}
function findAll(node, predicate, out = []) {
  if (node === null || node === undefined || typeof node === 'string') return out;
  if (Array.isArray(node)) { for (const child of node) findAll(child, predicate, out); return out; }
  if (predicate(node)) out.push(node);
  if (node.children) for (const child of node.children) findAll(child, predicate, out);
  return out;
}
function findOne(node, predicate) {
  return findAll(node, predicate)[0];
}
function hasText(node, text) {
  return textOf(node).includes(text);
}

const TASKS = [
  { sessionId: 's1', engine: 'Codex', model: 'gpt-5', busy: false },
  { sessionId: 's2', engine: 'Claude Code', model: 'opus', busy: true },
];
const DOC = {
  engines: [
    {
      id: 'deepseek-harness', name: 'DeepSeek Harness', provider: 'deepseek-account', providers: ['deepseek-account'], model: 'deepseek-chat',
      models: [{ provider: 'deepseek-account', id: 'native-from-load', name: '不该出现' }],
      preferences: { id: 'deepseek-harness', models: [] },
    },
    {
      id: 'claude-code', name: 'Claude Code', provider: 'claude-code', providers: ['claude-code'], model: 'opus',
      models: [{ provider: 'claude-code', id: 'opus', name: 'Opus' }],
      preferences: { id: 'claude-code', models: [{ provider: 'claude-code', id: 'sonnet', name: 'Sonnet' }] },
    },
  ],
  sessionDefaults: {}, revision: 4, providers: [], canOpenSwitch: false,
};
const CATALOG = {
  groups: [
    { id: 'deepseek-account', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }, { id: 'deepseek-reasoner', name: 'DeepSeek Reasoner' }] },
    { id: 'claude-code', models: [{ id: 'opus', name: 'Opus' }, { id: 'new-model', name: 'New Model' }] },
  ],
};
const SONNET = 'Claude Code · Sonnet (claude-code)';
const OPUS = 'Claude Code · Opus (claude-code)';
const NEW_MODEL = 'Claude Code · New Model (claude-code)';
const CHAT = 'DeepSeek Harness · DeepSeek Chat (deepseek-account)';
const REASONER = 'DeepSeek Harness · DeepSeek Reasoner (deepseek-account)';

function makeEnv() {
  const calls = [];
  let collaborate = async () => ({ ok: true, value: [] });
  const connection = { rpc: { call: async (channel, method, data, signal) => {
    calls.push({ channel, method, data, signal });
    if (method === 'overview') return { ok: true, value: { tasks: TASKS, metrics: [], current: null, isCustom: false, selected: '' } };
    if (method === 'load') return { ok: true, value: DOC };
    if (method === 'collaborate') return collaborate(data, signal);
    return { ok: false, error: { code: 'unsupported', message: 'unsupported' } };
  } } };
  const catalogCalls = [];
  const remote = { models: { catalog: async () => { catalogCalls.push(1); return { ok: true, value: CATALOG }; } } };
  return { calls, catalogCalls, connection, remote, setCollaborate(fn) { collaborate = fn; } };
}

function createSlots() {
  const slotNames = [];
  const registrations = [];
  const slots = {
    inject(name, factory) {
      slotNames.push(name);
      const result = factory();
      if (result && typeof result.next === 'function') for (const _ of result) { void _; }
      return () => {};
    },
    register(options, component) {
      const item = { options, component, disposed: false };
      registrations.push(item);
      return () => { item.disposed = true; };
    },
  };
  return { slots, slotNames, registrations };
}

function createSummaryStore() {
  const entries = [];
  return {
    entries,
    register(id, getter) {
      const entry = { id, getter, active: true };
      entries.push(entry);
      return () => { entry.active = false; };
    },
  };
}

async function loadPlugin(React) {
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
    if (name === 'react') return React;
    throw new Error('意外的 require：' + name);
  });
  return { mod: loaded[0], plugin };
}

function applyPlugin(plugin, { services = {}, summaryStore } = {}) {
  const slotState = createSlots();
  const provided = {};
  const pendingInjections = [];
  const ready = (deps) => deps.every((name) => name === 'remote:models'
    ? (services['remote:models'] !== undefined || Boolean(services.remote && services.remote.models))
    : services[name] !== undefined);
  const scopeOf = () => {
    const scope = {
      ...services,
      get(name) {
        if (name === 'remote:models') return services['remote:models'] ?? (services.remote && services.remote.models);
        if (name === 'remote') return scope.remote;
        return services[name];
      },
    };
    // 模拟 Cordis 的关联解析：scope.remote.models 来自独立注册的 remote:models 服务。
    if (services.remote) {
      scope.remote = services['remote:models'] !== undefined
        ? Object.create(services.remote, { models: { get: () => services['remote:models'], enumerable: true } })
        : services.remote;
    }
    return scope;
  };
  const ctx = {
    slots: slotState.slots,
    get(name) { return services[name]; },
    provide(name, value) { provided[name] = value; return () => { delete provided[name]; }; },
    inject(deps, callback) {
      if (!Array.isArray(deps)) return () => {};
      if (deps.includes('dshWorkbenchSummaries')) {
        if (!summaryStore) return () => {};
        callback({ dshWorkbenchSummaries: summaryStore, get(name) { return name === 'dshWorkbenchSummaries' ? summaryStore : undefined; } });
        return () => {};
      }
      const entry = { deps, callback, active: false, cleanup: null };
      pendingInjections.push(entry);
      if (ready(deps)) {
        entry.active = true;
        const cleanup = callback(scopeOf());
        entry.cleanup = typeof cleanup === 'function' ? cleanup : null;
      }
      return () => { entry.active = false; if (entry.cleanup) { try { entry.cleanup(); } catch {} entry.cleanup = null; } };
    },
  };
  plugin.apply(ctx);
  const main = slotState.registrations.find((item) => item.options.name === 'main');
  assert.ok(main, '缺少 main 槽位注册');
  return { ctx, main, slotState, provided, pendingInjections, scopeOf, ready };
}

async function mount(plugin, app, runtime) {
  runtime.render(runtime.React.createElement(app.main.component, {}));
  await runtime.flush();
}

function checkbox(tree, label) {
  return findOne(tree, (node) => node.tag === 'input' && node.props.type === 'checkbox' && node.props['aria-label'] === label);
}
function tab(tree, view) {
  return findOne(tree, (node) => node.tag === 'button' && node.props['data-view'] === view);
}
function runButton(tree, label) {
  return findOne(tree, (node) => node.tag === 'button' && node.props['aria-label'] === label);
}
async function toggleModel(runtime, label) {
  const box = checkbox(runtime.tree, label);
  assert.ok(box, '缺少模型复选框：' + label);
  box.props.onChange({ target: { checked: true } });
  await runtime.flush();
}
async function chooseTab(runtime, view) {
  tab(runtime.tree, view).props.onClick();
  await runtime.flush();
}

test('client UI: 六个入口按顺序渲染，iframe 入口用 hash 定位并保留完整 Cascade 面板', async () => {
  const runtime = createMiniReact();
  const { plugin } = await loadPlugin(runtime.React);
  const env = makeEnv();
  const app = applyPlugin(plugin, { services: { connection: env.connection, remote: env.remote } });
  const previousFetch = globalThis.fetch;
  const fetched = [];
  globalThis.fetch = async (url) => { fetched.push(url); return { ok: true, status: 200, json: async () => ({ url: '/cascade/panel/' }) }; };
  try {
    await mount(plugin, app, runtime);
    let tree = runtime.tree;
    const tabs = findAll(tree, (node) => node.tag === 'button' && node.props.role === 'tab');
    assert.deepEqual(tabs.map(textOf), ['同题对比', '智能分工', '接力复核', '协同推演', '模型评测', '历史']);
    assert.equal(tabs[0].props['aria-selected'], true);
    assert.ok(env.calls.some((call) => call.method === 'overview'));
    assert.ok(env.calls.some((call) => call.method === 'load'));
    assert.equal(env.catalogCalls.length, 1);
    for (const [view, route, title] of [['setup', 'setup', '协同推演'], ['eval', 'eval', '模型评测'], ['history', 'history', '历史']]) {
      tab(runtime.tree, view).props.onClick();
      await runtime.flush();
      const iframe = findOne(runtime.tree, (node) => node.tag === 'iframe');
      assert.ok(iframe, view + ' 应渲染 iframe');
      assert.equal(iframe.props.src, '/cascade/panel/#/' + route);
      assert.equal(iframe.props.title, title);
    }
    assert.ok(fetched.length >= 1);
    assert.equal(fetched.every((url) => url === '/cascade/panel-url'), true, 'iframe 入口只取同源面板地址');
  } finally {
    globalThis.fetch = previousFetch;
    runtime.unmount();
  }
});

test('client UI: 会话来自 overview.tasks，模型合并 load 与 catalog，同题对比按勾选顺序提交并支持取消', async () => {
  const runtime = createMiniReact();
  const { plugin } = await loadPlugin(runtime.React);
  const env = makeEnv();
  env.setCollaborate((_data, signal) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  }));
  const app = applyPlugin(plugin, { services: { connection: env.connection, remote: env.remote } });
  await mount(plugin, app, runtime);
  let tree = runtime.tree;
  const sessionSelect = findOne(tree, (node) => node.tag === 'select' && node.props['aria-label'] === '目标会话');
  assert.ok(sessionSelect, '缺少目标会话选择器');
  assert.equal(sessionSelect.props.value, '', '不得隐式使用当前聊天');
  const sessionOptions = findAll(sessionSelect, (node) => node.tag === 'option');
  assert.deepEqual(sessionOptions.map((option) => option.props.value), ['', 's1', 's2']);
  assert.deepEqual(sessionOptions.map(textOf), ['请选择目标会话', 'gpt-5 · Codex · s1', 'opus · Claude Code · s2 · 运行中']);
  const boxes = findAll(tree, (node) => node.tag === 'input' && node.props.type === 'checkbox');
  assert.deepEqual(boxes.map((box) => box.props['aria-label']), [OPUS, SONNET, CHAT, REASONER, NEW_MODEL]);
  assert.equal(boxes.some((box) => box.props['aria-label'].includes('native-from-load')), false, '原生模型不许来自 load');
  // 选择会话、按顺序勾选 Sonnet → DeepSeek Chat。
  sessionSelect.props.onChange({ target: { value: 's2' } });
  await runtime.flush();
  await toggleModel(runtime, SONNET);
  await toggleModel(runtime, CHAT);
  assert.equal(checkbox(runtime.tree, SONNET).props.checked, true);
  assert.match(textOf(runtime.tree), /已选 2\/4（按勾选顺序）：1\. Claude Code · Sonnet \(claude-code\)；2\. DeepSeek Harness · DeepSeek Chat \(deepseek-account\)/);
  const textarea = findOne(runtime.tree, (node) => node.tag === 'textarea' && node.props['aria-label'] === '任务内容');
  textarea.props.onChange({ target: { value: '检查结果' } });
  await runtime.flush();
  let start = runButton(runtime.tree, '开始同题对比');
  assert.equal(start.props.disabled, false);
  // 同一帧连点两次也只提交一次。
  start.props.onClick();
  start.props.onClick();
  await runtime.flush();
  const collaborativeCalls = env.calls.filter((call) => call.method === 'collaborate');
  assert.equal(collaborativeCalls.length, 1, '重复点击必须被 busy 守卫挡住');
  const call = collaborativeCalls[0];
  assert.equal(call.channel, '/harness-settings');
  assert.deepEqual(call.data, {
    sessionId: 's2', prompt: '检查结果', mode: 'compare',
    routes: [{ provider: 'claude-code', model: 'sonnet' }, { provider: 'deepseek-account', model: 'deepseek-chat' }],
  });
  assert.ok(call.signal instanceof AbortSignal, '协作请求必须带 AbortSignal');
  assert.equal(call.signal.aborted, false);
  start = runButton(runtime.tree, '开始同题对比');
  assert.equal(textOf(start), '协作中…');
  assert.equal(start.props.disabled, true);
  const cancel = findOne(runtime.tree, (node) => node.tag === 'button' && textOf(node) === '取消协作');
  assert.ok(cancel, '协作中应提供取消按钮');
  cancel.props.onClick();
  await runtime.flush();
  assert.equal(call.signal.aborted, true, '取消必须 abort 传给 RPC 的 signal');
  tree = runtime.tree;
  assert.match(textOf(tree), /已取消/);
  assert.equal(findOne(tree, (node) => node.tag === 'button' && textOf(node) === '取消协作'), undefined);
  start = runButton(tree, '开始同题对比');
  assert.equal(textOf(start), '开始同题对比');
  assert.equal(start.props.disabled, false);
});

test('client UI: 智能分工校验行数与 prefer，接力按勾选顺序且不带 prefer', async () => {
  const runtime = createMiniReact();
  const { plugin } = await loadPlugin(runtime.React);
  const env = makeEnv();
  const app = applyPlugin(plugin, { services: { connection: env.connection, remote: env.remote } });
  await mount(plugin, app, runtime);
  await chooseTab(runtime, 'assign');
  assert.match(textOf(runtime.tree), /不会自主规划或继续拆解/);
  const sessionSelect = findOne(runtime.tree, (node) => node.tag === 'select' && node.props['aria-label'] === '目标会话');
  sessionSelect.props.onChange({ target: { value: 's1' } });
  await runtime.flush();
  await toggleModel(runtime, SONNET);
  let assign = runButton(runtime.tree, '开始智能分工');
  assert.equal(assign.props.disabled, true);
  assert.match(textOf(runtime.tree), /请选择 2–4 个模型/);
  await toggleModel(runtime, OPUS);
  const roleSelect = findOne(runtime.tree, (node) => node.tag === 'select' && node.props['aria-label'] === SONNET + ' 的任务类型');
  assert.ok(roleSelect, '智能分工应为已选模型提供任务类型');
  roleSelect.props.onChange({ target: { value: 'code' } });
  await runtime.flush();
  const textarea = () => findOne(runtime.tree, (node) => node.tag === 'textarea' && node.props['aria-label'] === '任务内容');
  textarea().props.onChange({ target: { value: '[代码] 实现登录\n[文档] 写 README' } });
  await runtime.flush();
  env.setCollaborate(async () => ({ ok: true, value: [
    { provider: 'claude-code', model: 'sonnet', status: 'completed', task: '[代码] 实现登录', text: '已实现' },
    { provider: 'claude-code', model: 'opus', status: 'completed', task: '[文档] 写 README', text: '文档草案' },
  ] }));
  assign = runButton(runtime.tree, '开始智能分工');
  assert.equal(assign.props.disabled, false);
  assign.props.onClick();
  await runtime.flush();
  let last = env.calls.filter((call) => call.method === 'collaborate').at(-1);
  assert.deepEqual(last.data, {
    sessionId: 's1', prompt: '[代码] 实现登录\n[文档] 写 README', mode: 'assign',
    routes: [
      { provider: 'claude-code', model: 'sonnet', prefer: 'code' },
      { provider: 'claude-code', model: 'opus' },
    ],
  });
  assert.match(textOf(runtime.tree), /结果 · 智能分工/);
  assert.match(textOf(runtime.tree), /已实现/);
  assert.match(textOf(runtime.tree), /文档草案/);
  assert.match(textOf(runtime.tree), /\[文档\] 写 README/);
  // 17 行任务必须在客户端就被拦住。
  textarea().props.onChange({ target: { value: Array.from({ length: 17 }, (_, i) => '任务' + i).join('\n') } });
  await runtime.flush();
  assert.equal(runButton(runtime.tree, '开始智能分工').props.disabled, true);
  assert.match(textOf(runtime.tree), /智能分工最多 16 行任务，当前 17 行/);
  // 接力：同一选择顺序，忽略 assign 的 prefer；按顺序提交。
  await chooseTab(runtime, 'relay');
  assert.match(textOf(runtime.tree), /上一个模型/);
  textarea().props.onChange({ target: { value: '复核方案' } });
  await runtime.flush();
  env.setCollaborate(async () => ({ ok: true, value: [{ provider: 'claude-code', model: 'sonnet', status: 'completed', text: '修订稿' }] }));
  const relay = runButton(runtime.tree, '开始接力复核');
  assert.equal(relay.props.disabled, false);
  relay.props.onClick();
  await runtime.flush();
  last = env.calls.filter((call) => call.method === 'collaborate').at(-1);
  assert.deepEqual(last.data, {
    sessionId: 's1', prompt: '复核方案', mode: 'relay',
    routes: [{ provider: 'claude-code', model: 'sonnet' }, { provider: 'claude-code', model: 'opus' }],
  });
  assert.match(textOf(runtime.tree), /结果 · 接力复核/);
  assert.match(textOf(runtime.tree), /修订稿/);
});

test('client UI: connection 服务迟到时从降级提示切到协作表单并拉取模型目录', async () => {
  const runtime = createMiniReact();
  const { plugin } = await loadPlugin(runtime.React);
  const env = makeEnv();
  const services = {};
  const app = applyPlugin(plugin, { services });
  await mount(plugin, app, runtime);
  assert.match(textOf(runtime.tree), /未连接宿主/);
  assert.equal(env.calls.length, 0);
  services.connection = env.connection;
  services.remote = env.remote;
  const entry = app.pendingInjections.find((item) => item.deps.includes('connection'));
  assert.ok(entry, '应登记可选的 connection/remote 子作用域');
  const catalogEntry = app.pendingInjections.find((item) => item.deps.includes('remote:models'));
  assert.ok(catalogEntry, 'remote 模型目录应使用独立的冒号关联键');
  assert.equal(catalogEntry.deps.includes('remote.models'), false, '不应继续注入旧点号关联键');
  assert.equal(entry.active, false);
  entry.active = true;
  const cleanup = entry.callback(app.scopeOf());
  catalogEntry.callback(app.scopeOf());
  entry.cleanup = typeof cleanup === 'function' ? cleanup : null;
  await runtime.flush();
  assert.doesNotMatch(textOf(runtime.tree), /未连接宿主/);
  assert.ok(env.calls.some((call) => call.method === 'overview'));
  assert.ok(env.calls.some((call) => call.method === 'load'));
  assert.equal(env.catalogCalls.length, 1);
  assert.ok(findOne(runtime.tree, (node) => node.tag === 'select' && node.props['aria-label'] === '目标会话'));
  assert.ok(checkbox(runtime.tree, SONNET));
  runtime.unmount();
});

test('client UI: 0.4 冒号关联服务 remote:models 就绪时注入并拉取目录，旧点号键不再满足注入', async () => {
  const runtime = createMiniReact();
  const { plugin } = await loadPlugin(runtime.React);
  const env = makeEnv();
  const services = { connection: env.connection, remote: {}, 'remote:models': env.remote.models };
  const app = applyPlugin(plugin, { services });
  const entry = app.pendingInjections.find((item) => item.deps.includes('connection'));
  assert.ok(entry, '应登记可选的 connection/remote:models 子作用域');
  assert.equal(entry.active, true, '冒号关联服务就绪时应激活注入');
  await mount(plugin, app, runtime);
  assert.equal(env.catalogCalls.length, 1, '应从独立注册的 remote:models 服务拉取模型目录');
  assert.ok(checkbox(runtime.tree, SONNET));
  runtime.unmount();

  const stale = applyPlugin(plugin, { services: { connection: env.connection, remote: {}, 'remote.models': env.remote.models } });
  assert.equal(stale.ready(['connection', 'remote', 'remote:models']), false, '旧点号键不得再满足 remote:models 注入');
  assert.equal(stale.pendingInjections.find((item) => item.deps.includes('remote:models')).active, false);
  assert.equal(stale.pendingInjections.find((item) => item.deps.includes('connection')).active, true);
  await mount(plugin, stale, runtime);
  assert.match(textOf(runtime.tree), /原生模型目录暂不可用/);
  assert.ok(checkbox(runtime.tree, SONNET), '目录缺席时保留外部模型');
  runtime.unmount();
});

test('client UI: RPC 错误码映射中文并恢复可重试状态', async () => {
  const runtime = createMiniReact();
  const { plugin } = await loadPlugin(runtime.React);
  const env = makeEnv();
  env.setCollaborate(async () => ({ ok: false, error: { code: 'no-process', message: 'no-process' } }));
  const app = applyPlugin(plugin, { services: { connection: env.connection, remote: env.remote } });
  await mount(plugin, app, runtime);
  const sessionSelect = findOne(runtime.tree, (node) => node.tag === 'select' && node.props['aria-label'] === '目标会话');
  sessionSelect.props.onChange({ target: { value: 's1' } });
  await runtime.flush();
  await toggleModel(runtime, SONNET);
  await toggleModel(runtime, OPUS);
  findOne(runtime.tree, (node) => node.tag === 'textarea' && node.props['aria-label'] === '任务内容').props.onChange({ target: { value: '检查结果' } });
  await runtime.flush();
  runButton(runtime.tree, '开始同题对比').props.onClick();
  await runtime.flush();
  const alert = findOne(runtime.tree, (node) => node.props.role === 'alert');
  assert.ok(alert, '错误应通过 role=alert 展示');
  assert.match(textOf(alert), /目标会话已结束或不存在/);
  const start = runButton(runtime.tree, '开始同题对比');
  assert.equal(start.props.disabled, false, '失败后应允许重试');
  const draft = findOne(runtime.tree, (node) => node.tag === 'textarea');
  assert.equal(draft.props.value, '检查结果');
  assert.equal(checkbox(runtime.tree, SONNET).props.checked, true);
  assert.equal(checkbox(runtime.tree, OPUS).props.checked, true);
});

test('client UI: 无 connection 不崩，六个入口仍在且 Cascade iframe 可用', async () => {
  const runtime = createMiniReact();
  const { plugin } = await loadPlugin(runtime.React);
  const app = applyPlugin(plugin, { services: {} });
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ url: '/cascade/panel/' }) });
  try {
    await mount(plugin, app, runtime);
    let tree = runtime.tree;
    assert.match(textOf(tree), /未连接宿主/);
    assert.equal(findAll(tree, (node) => node.tag === 'button' && node.props.role === 'tab').length, 6);
    await chooseTab(runtime, 'history');
    const iframe = findOne(runtime.tree, (node) => node.tag === 'iframe');
    assert.ok(iframe);
    assert.equal(iframe.props.src, '/cascade/panel/#/history');
  } finally {
    globalThis.fetch = previousFetch;
    runtime.unmount();
  }
});

test('client UI: collaborationNavigation 切到对应页签，可选摘要为扁平字段', async () => {
  const runtime = createMiniReact();
  const { plugin } = await loadPlugin(runtime.React);
  const env = makeEnv();
  const layout = { calls: [], selectPanel(id) { this.calls.push(id); } };
  const summaryStore = createSummaryStore();
  const app = applyPlugin(plugin, { services: { connection: env.connection, remote: env.remote, layout }, summaryStore });
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ url: '/cascade/panel/' }) });
  try {
    const nav = app.provided.collaborationNavigation;
    assert.equal(typeof nav.open, 'function', '应提供 collaborationNavigation 服务');
    assert.equal(summaryStore.entries.length, 1);
    assert.equal(summaryStore.entries[0].id, 'collaboration');
    await mount(plugin, app, runtime);
    let summary = summaryStore.entries[0].getter();
    assert.equal(summary.headline, '多模型协作');
    assert.equal(summary.view, 'compare');
    assert.equal(summary.totalRuns, 2);
    assert.equal(summary.busyRuns, 1);
    assert.equal(typeof summary.updatedAt, 'string');
    assert.ok(summary.updatedAt.length > 0);
    assert.equal(Object.values(summary).every((value) => value === null || ['string', 'number', 'boolean'].includes(typeof value) || Array.isArray(value)), true, '摘要不能有嵌套对象');
    assert.equal(nav.open('eval'), true);
    await runtime.flush();
    assert.deepEqual(layout.calls, ['cascade']);
    const iframe = findOne(runtime.tree, (node) => node.tag === 'iframe');
    assert.ok(iframe);
    assert.equal(iframe.props.src, '/cascade/panel/#/eval');
    assert.equal(summaryStore.entries[0].getter().view, 'eval');
    assert.equal(nav.open('bogus'), false);
    assert.equal(summaryStore.entries[0].getter().view, 'eval');
  } finally {
    globalThis.fetch = previousFetch;
    runtime.unmount();
  }
});

test('client UI: standalone 显示自入口，Workbench 激活时隐藏，退出后恢复', async () => {
  const runtime = createMiniReact();
  const { plugin } = await loadPlugin(runtime.React);
  const listeners = {};
  const fakeWindow = {
    __DSH_WORKBENCH_ACTIVE__: true,
    addEventListener(name, fn) { (listeners[name] ||= []).push(fn); },
    removeEventListener(name, fn) { listeners[name] = (listeners[name] || []).filter((item) => item !== fn); },
  };
  const previous = globalThis.window;
  globalThis.window = fakeWindow;
  try {
    const app = applyPlugin(plugin, { services: {} });
    const sidebar = () => app.slotState.registrations.find((item) => item.options.name === 'sidebar.panellist');
    assert.equal(sidebar(), undefined, 'Workbench 激活时不注册自己的侧栏入口');
    fakeWindow.__DSH_WORKBENCH_ACTIVE__ = false;
    for (const fn of listeners['dsh-workbench:presence'] || []) fn();
    assert.ok(sidebar(), 'standalone 时应显示原侧栏入口');
    assert.equal(sidebar().options.id, 'cascade');
    assert.equal(sidebar().options.label(), '多模型协作');
    fakeWindow.__DSH_WORKBENCH_ACTIVE__ = true;
    for (const fn of listeners['dsh-workbench:presence'] || []) fn();
    assert.equal(sidebar().disposed, true, 'Workbench 激活后应隐藏自入口');
  } finally {
    globalThis.window = previous;
    runtime.unmount();
  }
});
