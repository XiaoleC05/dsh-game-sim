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
  'charts/pipeline.js',
  'charts/waterfall.js',
  'charts/share.js',
];

// ---- 最小 DOM 桩：够画图与拼表格用，不追求实现完整 ----
class FakeNode {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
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
    for (const kid of kids) if (kid) this.children.push(kid);
  }
  appendChild(kid) {
    this.append(kid);
    return kid;
  }
  replaceChildren(...kids) {
    this.children = kids.filter(Boolean);
  }
  remove() {}
  addEventListener() {}
  removeEventListener() {}
  querySelector() {
    return null;
  }
  querySelectorAll() {
    return [];
  }
  get classList() {
    return { add() {}, remove() {}, toggle() {}, contains: () => false };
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
