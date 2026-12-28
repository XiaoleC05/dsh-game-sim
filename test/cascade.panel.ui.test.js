import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';

import { createStore } from '../src/cascade/store.js';
import { createEngine } from '../src/cascade/engine.js';
import { createGateway } from '../src/cascade/gateway/index.js';
import { createSimPort } from '../src/cascade/gateway/ports.js';
import { createCascadeHandler } from '../src/cascade/panel/api.js';

const ROOT = process.cwd();
const PANEL = 'src/cascade/panel';
const read = (relative) => readFile(join(ROOT, relative), 'utf8');

const BROWSER_FILES = [
  'dom.js',
  'app.js',
  'views/setup.js',
  'views/history.js',
  'views/live.js',
  'views/trace.js',
  'views/diff.js',
  'views/metrics.js',
  'views/replay.js',
  'views/eval.js',
  'views/sharing.js',
  'charts/pipeline.js',
  'charts/waterfall.js',
  'charts/share.js',
];

// ---- 最小 DOM 桩：够画图与拼表格用，不追求实现完整 ----
class FakeNode {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    // dom.js 的 append 靠 nodeType 区分元素与文本；缺了它会把子元素 stringify 掉。
    this.nodeType = 1;
    this.attributes = {};
    this.children = [];
    this.style = {};
    this.dataset = {};
    this._text = '';
    this.className = '';
  }
  setAttribute(key, value) {
    this.attributes[key] = String(value);
  }
  getAttribute(key) {
    return Object.prototype.hasOwnProperty.call(this.attributes, key) ? this.attributes[key] : null;
  }
  removeAttribute(key) {
    delete this.attributes[key];
  }
  append(...kids) {
    for (const kid of kids) {
      if (kid === null || kid === undefined || kid === false || kid === '') continue;
      if (typeof kid === 'object') {
        this.children.push(kid);
        continue;
      }
      const text = new FakeNode('#text');
      text.textContent = String(kid);
      this.children.push(text);
    }
  }
  appendChild(kid) {
    this.append(kid);
    return kid;
  }
  replaceChildren(...kids) {
    this.children = kids.filter(Boolean);
  }
  remove() {}
  addEventListener(name, fn) {
    if (typeof fn !== 'function') return;
    this._listeners = this._listeners ?? {};
    this._listeners[name] = [...(this._listeners[name] ?? []), fn];
  }
  removeEventListener() {}
  /** 测试用：触发已登记的事件，验证按钮真的接上了处理函数。 */
  dispatch(name) {
    for (const fn of this._listeners?.[name] ?? []) fn({ target: this, currentTarget: this });
  }
  querySelector() {
    return null;
  }
  querySelectorAll() {
    return [];
  }
  get classList() {
    return { add() {}, remove() {}, toggle() {}, contains: () => false };
  }
  // 真实 DOM 上 disabled 是属性也是内容属性；桩要两边都反映，才能断言按钮可用性。
  get disabled() {
    return Object.prototype.hasOwnProperty.call(this.attributes, 'disabled');
  }
  set disabled(value) {
    if (value) this.attributes.disabled = '';
    else delete this.attributes.disabled;
  }
  get textContent() {
    if (this.children.length === 0) return this._text;
    return this.children.map((kid) => kid.textContent).join('');
  }
  set textContent(value) {
    this._text = String(value ?? '');
    this.children = [];
  }
}

function installDom() {
  globalThis.document = {
    createElement: (tag) => new FakeNode(tag),
    createElementNS: (_ns, tag) => new FakeNode(tag),
    createTextNode: (text) => {
      const node = new FakeNode('#text');
      node.textContent = text;
      return node;
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
    visibilityState: 'visible',
  };
  return () => {
    delete globalThis.document;
  };
}

/** 收集节点树里的全部可见文本与 title，用于断言关键文案确实渲染出来了。 */
function texts(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (node._text) out.push(String(node._text));
  for (const key of ['title', 'aria-label', 'value', 'data-status']) {
    if (node.attributes?.[key]) out.push(String(node.attributes[key]));
  }
  for (const kid of node.children ?? []) texts(kid, out);
  return out;
}

/** 深度优先找第一个文本命中的节点。 */
function findNode(node, predicate) {
  if (!node || typeof node !== 'object') return null;
  if (predicate(node)) return node;
  for (const kid of node.children ?? []) {
    const hit = findNode(kid, predicate);
    if (hit) return hit;
  }
  return null;
}

test('回放视图：真实提示与原始响应按需加载，失败只降级该卡片', async () => {
  const undo = installDom();
  try {
    const view = await import('../src/cascade/panel/views/replay.js');
    const round = {
      roundId: 'task-x-r1-abc',
      kind: 'r1',
      status: 'done',
      createdAt: '2026-12-15T00:00:00.000Z',
      earlyStop: true,
      judgeEntered: false,
      nodes: [{ nodeId: 'M1', role: 'proposer', status: 'pass', modelId: 'a', tokens: { total: 10 }, latencyMs: 5 }],
      timeline: [{ nodeId: 'M1', role: 'proposer', modelId: 'a', status: 'pass', tokens: 10, latencyMs: 5 }],
    };
    let replayCalls = 0;
    let failNext = true;
    const ctx = {
      state: { taskId: 'task-x', roundId: round.roundId, nodeId: '' },
      navigate() {},
      setContext() {},
      notice() {},
      getBootstrap: async () => ({ skills: [] }),
      get: async (path) => {
        if (path.endsWith('/replay')) {
          replayCalls += 1;
          if (failNext) throw new Error('回放缓存读不到');
          return { ok: true, replay: [{ nodeId: 'M1', role: 'proposer', ok: true, prompt: '完整提示词正文', raw: '原始响应正文', cleaned: '原始响应正文', tokens: { total: 10 }, latencyMs: 5, attempts: [] }] };
        }
        return { ok: true, task: { id: 'task-x', title: '回放测试', latestRoundId: round.roundId }, rounds: [round] };
      },
    };
    const rendered = await view.render(ctx);
    assert.equal(replayCalls, 0, '不点按钮就不该发回放请求');
    const all = texts(rendered.node).join('|');
    assert.match(all, /真实提示与原始响应/);

    const loadBtn = findNode(rendered.node, (node) => node.tagName === 'BUTTON' && String(node.textContent) === '载入回放缓存');
    assert.ok(loadBtn, '必须有载入按钮');
    loadBtn.dispatch('click');
    await new Promise((resolve) => setImmediate(resolve));
    assert.match(texts(rendered.node).join('|'), /操作失败，请重试/, '失败要就地显示并可重试');

    failNext = false;
    const retryBtn = findNode(rendered.node, (node) => node.tagName === 'BUTTON' && String(node.textContent) === '重试');
    assert.ok(retryBtn, '失败卡片必须自带重试入口');
    retryBtn.dispatch('click');
    await new Promise((resolve) => setImmediate(resolve));
    const after = texts(rendered.node).join('|');
    assert.match(after, /完整提示词正文/);
    assert.match(after, /原始响应正文/);
    assert.equal(replayCalls, 2);
    rendered.cleanup?.();
  } finally {
    undo();
  }
});

test('轨迹视图：分叉表单能换模型，并提前说明会不会整链重跑', async () => {
  const undo = installDom();
  try {
    const view = await import('../src/cascade/panel/views/trace.js');
    const round = {
      roundId: 'task-y-r1-abc',
      kind: 'r1',
      status: 'done',
      createdAt: '2026-12-15T00:00:00.000Z',
      earlyStop: true,
      judgeEntered: false,
      nodes: [
        { nodeId: 'M1', role: 'proposer', status: 'pass', order: 0, modelId: 'a', tokens: { total: 10 }, latencyMs: 1, issues: [] },
        { nodeId: 'M2', role: 'reviewer', status: 'pass', order: 1, modelId: 'b', tokens: { total: 10 }, latencyMs: 1, issues: [] },
        { nodeId: 'M3', role: 'reviewer', status: 'pass', order: 2, modelId: 'c', tokens: { total: 10 }, latencyMs: 1, issues: [] },
      ],
      timeline: [],
      evidence: { issues: [], closure: { rate: null } },
      diffs: { adjacent: [], headTail: null, crossAvailable: [] },
    };
    const ctx = {
      state: { taskId: 'task-y', roundId: round.roundId, nodeId: 'M3' },
      navigate() {},
      setContext() {},
      notice() {},
      getBootstrap: async () => ({ skills: [{ id: 'arch-review', name: '软件架构评审' }], pool: [{ modelId: 'a', label: 'A' }, { modelId: 'b', label: 'B' }, { modelId: 'c', label: 'C' }, { modelId: 'z', label: 'Z' }] }),
      get: async () => ({
        ok: true,
        task: { id: 'task-y', title: '分叉测试', question: '原问题', constraints: ['约束一'], skillId: 'arch-review', latestRoundId: round.roundId, queue: [{ modelId: 'a' }, { modelId: 'b' }, { modelId: 'c' }], limits: { tokenLimit: 120000 }, canWrite: true },
        rounds: [round],
      }),
      post: async () => ({ ok: true, round: { roundId: 'task-y-fork-abc' } }),
    };
    const rendered = await view.render(ctx);
    const all = texts(rendered.node).join('|');
    assert.match(all, /将复用 M1、M2 的已完成产物/, '默认对准 M3，应提示复用前两个节点');
    assert.match(all, /换模型或改 Token 警戒线/);

    const m1Select = findNode(rendered.node, (node) => node.tagName === 'SELECT' && node.attributes['aria-label'] === 'M1 模型');
    assert.ok(m1Select, '分叉表单必须能改每个节点的模型');
    rendered.cleanup?.();
  } finally {
    undo();
  }
});

test('运行看板：中止要二次确认，逐字增量与连接状态真的接上了', async () => {
  const undo = installDom();
  const sources = [];
  class FakeEventSource {
    static CLOSED = 2;
    constructor(url) {
      this.url = url;
      this.listeners = {};
      this.readyState = 1;
      sources.push(this);
    }
    addEventListener(name, fn) {
      (this.listeners[name] = this.listeners[name] ?? []).push(fn);
    }
    close() {
      this.readyState = 2;
    }
    dispatch(name, data) {
      for (const fn of this.listeners[name] ?? []) fn({ data: JSON.stringify(data) });
    }
  }
  globalThis.EventSource = FakeEventSource;
  globalThis.history = { replaceState() {} };
  const posts = [];
  try {
    const view = await import('../src/cascade/panel/views/live.js');
    const round = {
      roundId: 'task-z-r1-abc',
      kind: 'r1',
      status: 'running',
      createdAt: '2026-12-15T00:00:00.000Z',
      earlyStop: false,
      judgeEntered: false,
      nodes: [],
      timeline: [
        { nodeId: 'M1', role: 'proposer', modelId: 'a', status: 'pass', tokens: 10, latencyMs: 5, executed: true },
        { nodeId: 'M2', role: 'reviewer', modelId: 'b', status: 'running', tokens: 0, latencyMs: 0, executed: true },
      ],
      budget: { usedTokens: 10, limit: 120000 },
    };
    const ctx = {
      state: { taskId: 'task-z', roundId: round.roundId, nodeId: '' },
      navigate() {},
      setContext() {},
      notice() {},
      getBootstrap: async () => ({}),
      get: async () => ({ ok: true, task: { id: 'task-z', title: '运行看板', canWrite: true, latestRoundId: round.roundId, limits: { tokenLimit: 120000 } }, rounds: [round] }),
      post: async (path, body) => {
        posts.push(path);
        return { ok: true, roundId: round.roundId };
      },
    };
    const rendered = await view.render(ctx);
    assert.equal(sources.length, 1, '应订阅一条事件流');
    assert.match(sources[0].url, /after=0/);

    const stream = sources[0];
    stream.dispatch('open', {});
    stream.dispatch('trace', { seq: 1, ts: Date.now(), type: 'node.start', payload: { nodeId: 'M2', role: 'reviewer', modelId: 'b' } });
    stream.dispatch('delta', { nodeId: 'M2', role: 'reviewer', modelId: 'b', text: '正在逐字推理' });
    const all = texts(rendered.node).join('|');
    assert.match(all, /实时推送/, '连接状态要显示为实时推送');
    assert.match(all, /正在逐字推理/, '增量文本要渲染出来');
    assert.match(all, /M2 正在推理/);

    const cancelBtn = findNode(rendered.node, (node) => node.tagName === 'BUTTON' && String(node.textContent) === '中止本轮');
    assert.ok(cancelBtn, '运行中必须能中止');
    assert.match(cancelBtn.className, /btn-danger/, '高危操作要有区别于只读跳转的样式');
    cancelBtn.dispatch('click');
    assert.equal(posts.length, 0, '第一次点只进入待确认态，不发请求');
    const armed = findNode(rendered.node, (node) => node.tagName === 'BUTTON' && String(node.textContent).includes('确认中止'));
    assert.ok(armed, '必须出现二次确认按钮');
    armed.dispatch('click');
    assert.deepEqual(posts, ['/tasks/task-z/cancel'], '第二次点才真的发中止请求');
    rendered.cleanup?.();
  } finally {
    delete globalThis.EventSource;
    delete globalThis.history;
    undo();
  }
});

/** 内存版 sessionStorage：视图保存与上下文恢复都靠它。 */
function installStorage() {
  const map = new Map();
  globalThis.sessionStorage = {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
  return () => {
    delete globalThis.sessionStorage;
  };
}

test('历史页：首屏给健康度汇总，删除要强确认，非所有者看不到删除入口', async () => {
  const undo = installDom();
  const undoStorage = installStorage();
  const dels = [];
  try {
    const view = await import('../src/cascade/panel/views/history.js');
    let deleteFails = true;
    const tasks = [
      { id: 'task-a', title: '甲任务', scenarioId: 'architecture', skillId: 'arch-review', space: 'private', owner: { id: 'me', name: '我' }, status: 'done', queueLength: 4, updatedAt: '2026-12-15T00:00:00Z', canWrite: true, latestRoundId: 'r1' },
      { id: 'task-b', title: '乙任务', scenarioId: 'architecture', skillId: 'arch-review', space: 'public', owner: { id: 'other', name: '别人' }, status: 'paused', queueLength: 3, updatedAt: '2026-12-15T00:00:00Z', canWrite: false },
    ];
    const ctx = {
      state: { taskId: '', roundId: '', nodeId: '', space: 'all' },
      navigate() {}, setContext() {}, notice() {},
      getBootstrap: async () => ({ scenarios: [{ id: 'architecture', name: '软件架构选型' }], skills: [{ id: 'arch-review', name: '软件架构评审' }] }),
      get: async (path) => {
        if (path.startsWith('/tasks?') || path === '/tasks') return { ok: true, tasks };
        return { ok: true, markdown: '# 报告', filename: 'r1.md' };
      },
      del: async (path) => {
        dels.push(path);
        if (deleteFails) throw new Error('private server failure');
        return { ok: true, deleted: true };
      },
    };
    const rendered = await view.render(ctx);
    const all = texts(rendered.node).join('|');
    assert.match(all, /任务总数/);
    assert.match(all, /需要处理/);
    assert.match(all, /运行中/);
    assert.match(all, /公共空间/);
    assert.match(all, /私有 · 仅所有者与共享者/);
    assert.match(all, /公共 · 所有人可读/);

    const deleteButtons = [];
    (function walk(node) {
      if (!node || typeof node !== 'object') return;
      if (node.tagName === 'BUTTON' && String(node.textContent) === '删除') deleteButtons.push(node);
      for (const kid of node.children ?? []) walk(kid);
    })(rendered.node);
    assert.equal(deleteButtons.length, 1, '只有所有者的任务才出现删除入口');

    deleteButtons[0].dispatch('click');
    const confirmText = texts(rendered.node).join('|');
    assert.match(confirmText, /无法恢复/, '必须说明影响范围');
    assert.equal(dels.length, 0, '展开确认框时不该已经删除');

    const confirmBtn = findNode(rendered.node, (node) => node.tagName === 'BUTTON' && String(node.textContent) === '永久删除');
    assert.ok(confirmBtn);
    assert.equal(confirmBtn.disabled, true, '没输入任务 id 前不许点');
    confirmBtn.dispatch('click');
    assert.equal(dels.length, 0);

    const input = findNode(rendered.node, (node) => node.tagName === 'INPUT' && node.attributes['aria-label'] === '输入 task-a 以确认');
    assert.ok(input, '必须要求原样输入任务 id');
    input.value = 'task-a';
    input.dispatch('input');
    assert.equal(confirmBtn.disabled, false);
    confirmBtn.dispatch('click');
    await new Promise((resolve) => setImmediate(resolve));
    const failed = texts(rendered.node).join('|');
    assert.match(failed, /甲任务/, '删除失败必须保留原行');
    assert.match(failed, /无法删除任务/);
    assert.doesNotMatch(failed, /private server failure/);
    deleteFails = false;
    const retryDelete = findNode(rendered.node, (node) => node.tagName === 'BUTTON' && String(node.textContent) === '重试');
    retryDelete.dispatch('click');
    const retryInput = findNode(rendered.node, (node) => node.tagName === 'INPUT' && node.attributes['aria-label'] === '输入 task-a 以确认');
    retryInput.value = 'task-a';
    retryInput.dispatch('input');
    findNode(rendered.node, (node) => node.tagName === 'BUTTON' && String(node.textContent) === '永久删除').dispatch('click');
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(dels, ['/tasks/task-a', '/tasks/task-a']);
    rendered.cleanup?.();
  } finally {
    undoStorage();
    undo();
  }
});

test('历史页：搜索防抖，筛选与搜索词被记住', async () => {
  const undo = installDom();
  const undoStorage = installStorage();
  try {
    const view = await import('../src/cascade/panel/views/history.js');
    const tasks = [
      { id: 't1', title: '微服务选型', scenarioId: 'architecture', skillId: 'arch-review', space: 'private', status: 'done', queueLength: 4, canWrite: true },
      { id: 't2', title: '技术债排序', scenarioId: 'tech-debt', skillId: 'debt-refactor', space: 'private', status: 'done', queueLength: 3, canWrite: true },
    ];
    const ctx = {
      state: { taskId: '', roundId: '', nodeId: '', space: 'all' },
      navigate() {}, setContext() {}, notice() {},
      getBootstrap: async () => ({ scenarios: [], skills: [] }),
      get: async () => ({ ok: true, tasks }),
      del: async () => ({ ok: true }),
    };
    const rendered = await view.render(ctx);
    const search = findNode(rendered.node, (node) => node.tagName === 'INPUT' && node.attributes['aria-label'] === '搜索任务');
    assert.ok(search);
    search.value = '微服务';
    search.dispatch('input');
    // 防抖窗口内不该立刻过滤
    assert.match(texts(rendered.node).join('|'), /技术债排序/);
    await new Promise((resolve) => setTimeout(resolve, 320));
    const after = texts(rendered.node).join('|');
    assert.match(after, /微服务选型/);
    assert.doesNotMatch(after, /技术债排序/);
    assert.match(after, /显示 1 \/ 2/);
    const saved = JSON.parse(globalThis.sessionStorage.getItem('cascade.panel.history.view'));
    assert.equal(saved.query, '微服务');
    rendered.cleanup?.();
  } finally {
    undoStorage();
    undo();
  }
});

test('评测页：按真实契约渲染三组与消融，能发起评测并显示进度', async () => {
  const undo = installDom();
  const posts = [];
  try {
    const view = await import('../src/cascade/panel/views/eval.js');
    const result = {
      runId: 'eval-x',
      startedAt: '2026-12-15T00:00:00Z',
      finishedAt: '2026-12-15T00:01:00Z',
      config: { caseCount: 2, caseIds: ['arch-01', 'debt-01'], queueLength: 4, queue: ['a/1', 'b/2', 'c/3', 'd/4'], queueSource: 'host', channel: 'sim', tokenLimit: 60000, nodeTimeoutMs: 60000 },
      groups: [
        { id: 'A', name: '单模型直出', channel: 'sim', summary: { count: 2, detectionRate: 0.25, suppressionRate: 0, closureRate: null, savedTokenRate: null, avgLatencyMs: 10, avgTokens: 100 } },
        { id: 'C', name: '预设技能 + 盲审', channel: 'sim', summary: { count: 2, detectionRate: 0.9, suppressionRate: 1, closureRate: 0.8, savedTokenRate: 0.03, avgLatencyMs: 40, avgTokens: 400 } },
      ],
      ablation: {
        baseline: { id: 'C', name: '预设技能 + 盲审', summary: { detectionRate: 0.9, suppressionRate: 1, closureRate: 0.8, savedTokenRate: 0.03, avgTokens: 400 } },
        variant: { id: 'C-full', name: '全量上下文传递', summary: { detectionRate: 0.95, suppressionRate: 1, closureRate: 0.8, savedTokenRate: 0.02, avgTokens: 900 } },
      },
      cases: [{ groupId: 'C', caseId: 'arch-01', taskId: 'task-1', roundId: 'r1', ok: true, latencyMs: 40, tokens: 400, score: { defectHit: 2, defectTotal: 2, claimSuppressed: 1, claimTotal: 1, hitDefects: ['d1'], missedDefects: [], leakedClaims: [] } }],
      report: '# 评测报告',
    };
    const ctx = {
      state: { taskId: '', roundId: '', nodeId: '' },
      navigate() {}, setContext() {}, notice() {},
      get: async (path) => {
        if (path === '/eval/results') return { ok: true, running: false, result };
        if (path === '/eval/progress') return { ok: true, running: false, completed: 8, total: 8 };
        return { ok: true };
      },
      post: async (path, body) => {
        posts.push({ path, body });
        return { ok: true, running: true };
      },
    };
    const rendered = await view.render(ctx);
    const all = texts(rendered.node).join('|');
    assert.match(all, /25\.0%/, 'A 组检出率必须真的渲染出来');
    assert.match(all, /90\.0%/, 'C 组检出率');
    assert.match(all, /不适用/, 'null 比率显示不适用');
    assert.match(all, /离线模拟通道/, 'sim 通道必须给出数字不可采信的警告');
    assert.match(all, /宿主运行时发现/, '队列来源要标出来');
    assert.match(all, /全量上下文/, '消融对照要渲染');
    assert.match(all, /\+5\.0 个百分点/, '消融差值要算出来');
    assert.match(all, /arch-01/, '用例下钻');

    const runBtn = findNode(rendered.node, (node) => node.tagName === 'BUTTON' && String(node.textContent) === '开始评测');
    assert.ok(runBtn, '必须有发起评测的入口');
    runBtn.dispatch('click');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(posts.length, 1);
    assert.equal(posts[0].path, '/eval/run');
    assert.deepEqual(posts[0].body.groups, ['A', 'B', 'C']);
    rendered.cleanup?.();
  } finally {
    undo();
  }
});

test('共享管理：改公共前说明影响范围，保存走 PATCH', async () => {
  const undo = installDom();
  const patches = [];
  try {
    const { sharingCard } = await import('../src/cascade/panel/views/sharing.js');
    const ctx = {
      notice() {},
      patch: async (path, body) => {
        patches.push({ path, body });
        return { ok: true, task: { id: 'task-s', ...body } };
      },
    };
    const node = sharingCard(ctx, { id: 'task-s', space: 'private', sharedWith: ['bob'] });
    const all = texts(node).join('|');
    assert.match(all, /只有你与名单内的人能读/);
    assert.match(all, /bob/);

    const select = findNode(node, (n) => n.tagName === 'SELECT' && n.attributes['aria-label'] === '讨论空间');
    select.value = 'public';
    select.dispatch('change');
    assert.match(texts(node).join('|'), /任何能访问本面板的人都能读到/, '改公共必须提示影响范围');

    const save = findNode(node, (n) => n.tagName === 'BUTTON' && String(n.textContent) === '保存可见性');
    assert.equal(save.disabled, false);
    save.dispatch('click');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(patches.length, 1);
    assert.equal(patches[0].path, '/tasks/task-s');
    assert.equal(patches[0].body.space, 'public');
    assert.deepEqual(patches[0].body.sharedWith, ['bob']);
  } finally {
    undo();
  }
});

test('错误提示：HTTP 状态映射为建议动作，隐藏底层报文', async () => {
  const { explainHttp } = await import('../src/cascade/panel/dom.js');
  assert.match(explainHttp(403, '内部报文'), /联系任务所有者/);
  assert.match(explainHttp(401), /重新登录/);
  assert.match(explainHttp(404), /历史列表/);
  assert.match(explainHttp(409), /等它结束/);
  assert.match(explainHttp(400), /检查表单/);
  assert.doesNotMatch(explainHttp(500, '内部报文', 'req-abc'), /内部报文|req-abc|。$/);
});

test('新建页：低频参数折叠，盲审与重跑上限真的提交到任务', async () => {
  const undo = installDom();
  const posts = [];
  try {
    const view = await import('../src/cascade/panel/views/setup.js');
    const ctx = {
      state: { taskId: '', roundId: '', nodeId: '' },
      navigate() {}, setContext() {}, notice() {},
      getBootstrap: async () => ({
        scenarios: [{ id: 'architecture', name: '软件架构选型', skillId: 'arch-review', defaultQueueLength: 4, sampleQuestion: '要不要拆微服务？', sampleConstraints: ['半年交付'] }],
        skills: [{ id: 'arch-review', name: '软件架构评审', dimensions: ['容量'], thresholds: { minRisks: 1, maxRisks: 2, disagreeWhen: '有风险' } }],
        pool: [{ modelId: 'a/1', label: 'A' }, { modelId: 'b/2', label: 'B' }, { modelId: 'c/3', label: 'C' }, { modelId: 'd/4', label: 'D' }],
        presets: [{ id: 'p', name: '预设', queue: [{ modelId: 'a/1' }, { modelId: 'b/2' }, { modelId: 'c/3' }, { modelId: 'd/4' }] }],
        defaultPreset: 'p',
        spaces: ['private', 'public'],
      }),
      post: async (path, body) => {
        posts.push({ path, body });
        return { ok: true, task: { id: 'task-new', title: '新任务' } };
      },
    };
    const rendered = await view.render(ctx);
    const all = texts(rendered.node).join('|');
    assert.match(all, /高级运行参数/);
    assert.match(all, /盲审/);
    assert.match(all, /整链重跑上限/);
    assert.match(all, /选公共意味着任何能访问本面板的人都能读到/);

    const submit = findNode(rendered.node, (node) => node.tagName === 'BUTTON' && String(node.textContent) === '创建任务');
    assert.ok(submit);
    submit.dispatch('click');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(posts.length, 1);
    assert.equal(posts[0].body.limits.blind, true);
    assert.equal(posts[0].body.limits.maxRerun, 1);
    assert.equal(posts[0].body.limits.fullContext, false);
  } finally {
    undo();
  }
});

test('面板静态资源：零 node:*、零外部依赖、零 innerHTML', async () => {
  for (const file of BROWSER_FILES) {
    const source = await read(PANEL + '/' + file);
    assert.doesNotMatch(source, /from\s+['"]node:/, file + ' 不能引 node:*');
    assert.doesNotMatch(source, /from\s+['"]\.\.\/\.\.\/(engine|store|gateway)/, file + ' 不能引服务端模块');
    assert.doesNotMatch(source, /require\(|import\s*\(\s*['"]http/, file);
    assert.doesNotMatch(source, /\.innerHTML\s*=/, file + ' 禁用 innerHTML');
  }
});

test('面板页面：八个页签、相对路径、模块脚本', async () => {
  const html = await read(PANEL + '/index.html');
  const routes = [...html.matchAll(/data-route="([a-z]+)"/g)].map((match) => match[1]);
  assert.deepEqual(routes, ['setup', 'history', 'live', 'trace', 'diff', 'metrics', 'replay', 'eval']);
  assert.match(html, /<script type="module" src="\.\/app\.js">/);
  assert.match(html, /href="\.\/styles\.css"/);
  assert.doesNotMatch(html, /(src|href)="\/(?!\/)/, '不得使用站点根绝对路径');
  assert.match(html, /aria-live="polite"/);
  assert.match(html, /skip-link/);
});

test('面板接口基址与八视图路由登记一致', async () => {
  const source = await read(PANEL + '/app.js');
  assert.match(source, /const API_BASE = '\.\/\.\.\/api'/);
  for (const view of ['setup', 'history', 'live', 'trace', 'diff', 'metrics', 'replay', 'eval']) {
    assert.match(source, new RegExp(view + 'View'), '缺少 ' + view + ' 视图接线');
  }
  const live = await read(PANEL + '/views/live.js');
  assert.match(live, /after=/, 'SSE 必须支持按 seq 续接');
  assert.match(live, /EventSource|getReader/, '运行页必须真的订阅事件流');
});

test('流水线图：跳过的节点照样画出来并写「未执行」', async () => {
  const undo = installDom();
  try {
    const { renderPipeline } = await import('../src/cascade/panel/charts/pipeline.js');
    const nodes = [
      { nodeId: 'M1', role: 'proposer', status: 'pass', modelId: 'a', latencyMs: 120, tokens: 300 },
      { nodeId: 'M2', role: 'reviewer', status: 'pass', modelId: 'b', latencyMs: 90, tokens: 200 },
      { nodeId: 'M3', role: 'reviewer', status: 'skipped', modelId: 'c', skipReason: 'earlyStop' },
    ];
    const svg = renderPipeline(nodes, { current: 'M2' });
    assert.ok(svg.tagName === 'SVG' || svg.tagName === 'DIV', '顶层是 SVG 或带图例的容器');
    const lines = texts(svg).join(' | ');
    assert.match(lines, /M1/);
    assert.match(lines, /M3/);
    assert.match(lines, /未执行（早停跳过）/);
    assert.match(lines, /提案/);
    assert.match(lines, /审查/);
  } finally {
    undo();
  }
});

test('流水线图：没有节点时给出可执行提示', async () => {
  const undo = installDom();
  try {
    const { renderPipeline } = await import('../src/cascade/panel/charts/pipeline.js');
    const node = renderPipeline([]);
    assert.equal(node.tagName, 'P');
    assert.match(node.textContent, /先启动一轮流水线/);
  } finally {
    undo();
  }
});

test('指标与占比：空值写不适用，零 Token 节点也不省略', async () => {
  const undo = installDom();
  try {
    const dom = await import('../src/cascade/panel/dom.js');
    assert.equal(dom.percent(null), '不适用');
    assert.equal(dom.percent(0), '0.0%');
    const { renderWaterfall } = await import('../src/cascade/panel/charts/waterfall.js');
    const bars = renderWaterfall([
      { nodeId: 'M1', role: 'proposer', status: 'pass', latencyMs: 100, executed: true },
      { nodeId: 'M4', role: 'judge', status: 'skipped', latencyMs: 0, executed: false, label: '未执行' },
    ]);
    const lines = texts(bars).join(' | ');
    assert.match(lines, /M1/);
    assert.match(lines, /M4/);
    assert.match(lines, /未执行/);
    const { renderShare } = await import('../src/cascade/panel/charts/share.js');
    const share = renderShare([
      { nodeId: 'M1', tokens: 300, status: 'pass' },
      { nodeId: 'M2', tokens: 0, status: 'pass' },
    ]);
    assert.match(texts(share).join(' | '), /M2/);
  } finally {
    undo();
  }
});

test('静态资源经处理器可达，越权路径被挡', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-ui-'));
  const store = createStore({ workspace });
  await store.ensure();
  const gateway = createGateway({ port: createSimPort({ annotations: {}, skillOn: true }), nodeTimeoutMs: 3_000 });
  const engine = createEngine({ store, gateway });
  const handler = createCascadeHandler({ store, engine, channel: 'sim', basePath: '' });
  const server = createServer((req, res) => handler.handle(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    for (const [path, type] of [
      ['/', 'text/html'],
      ['/panel/', 'text/html'],
      ['/panel/app.js', 'text/javascript'],
      ['/panel/theme.js', 'text/javascript'],
      ['/panel/styles.css', 'text/css'],
      ['/panel/views/live.js', 'text/javascript'],
      ['/panel/charts/pipeline.js', 'text/javascript'],
    ]) {
      const response = await fetch(base + path);
      assert.equal(response.status, 200, path);
      assert.match(response.headers.get('content-type'), new RegExp(type), path);
    }
    const missing = await fetch(base + '/panel/nope.js');
    assert.equal(missing.status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
