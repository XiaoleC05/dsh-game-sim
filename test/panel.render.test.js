import test from 'node:test';
import assert from 'node:assert/strict';

// 极简 DOM 桩：只为验证视图函数不抛错、输出文本可核对，不模拟样式与布局。
class MiniNode {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.attrs = {};
    this.textContent = '';
    this.className = '';
    this.dataset = {};
  }
  get nodeType() {
    return 1;
  }
  get firstChild() {
    return this.children[0] ?? null;
  }
  append(...nodes) {
    // 真实 DOM 的 append 接受字符串并自动建文本节点，桩也要一致，否则测不出真实行为。
    for (const node of nodes) this.children.push(node && typeof node === 'object' && 'children' in node ? node : makeText(node));
  }
  removeChild(node) {
    const index = this.children.indexOf(node);
    if (index >= 0) this.children.splice(index, 1);
    return node;
  }
  setAttribute(key, value) {
    this.attrs[key] = value;
  }
  addEventListener() {}
}

const makeText = (value) => {
  const node = new MiniNode('#text');
  node.textContent = String(value);
  return node;
};

globalThis.Node = MiniNode;
globalThis.document = {
  createElement: (tag) => new MiniNode(tag),
  createElementNS: (_namespace, tag) => new MiniNode(tag),
  createTextNode: (value) => makeText(value),
};

const deepText = (node) => {
  if (!node) return '';
  const own = node.textContent || '';
  return own + node.children.map(deepText).join(' ');
};

const rounds = [
  { round: 1, maxGain: 0.62, intervened: false, strategies: { a: '单体', b: '单体' }, payoffs: { a: 56.9, b: 41.2 }, utilities: { a: 50.1, b: 38.4 }, gains: { a: 0, b: 0.62 } },
  { round: 2, maxGain: 0, intervened: true, strategies: { a: '微服务', b: '微服务' }, payoffs: { a: 72.4, b: 61.8 }, utilities: { a: 66.2, b: 55.1 }, gains: { a: 0, b: 0 } },
];
const detail = {
  runId: 'run-x',
  status: 'done',
  meta: { scenarioId: 'architecture', agents: [{ id: 'a', role: '架构师' }, { id: 'b', role: '后端' }] },
  result: { converged: true, reason: 'epsilon', firstEquilibriumRound: 2 },
  rounds,
  interventions: [{ round: 2, type: 'injectEvent', changes: [{ path: 'x', before: 0, after: 1 }], note: '从本轮起生效' }],
};

test('健康检查：视图与图表在真实数据下不抛错', async () => {
  const live = await import('../src/panel/views/live.js');
  const replay = await import('../src/panel/views/replay.js');
  const setup = await import('../src/panel/views/setup.js');
  const history = await import('../src/panel/views/history.js');
  const convergence = await import('../src/panel/charts/convergence.js');
  const payoffBars = await import('../src/panel/charts/payoffBars.js');
  const store = await import('../src/panel/store.js');

  const summary = store.summarizeRun(detail);
  const badges = deepText(live.renderBadges(summary));
  assert.match(badges, /首次均衡 r2/);
  assert.match(badges, /降级 0/);

  const table = deepText(live.renderLive(summary, detail, { cursor: 1, onPick: () => {} }));
  assert.match(table, /微服务/);
  assert.match(table, /0\.620000/);

  const frame = store.frameAt(rounds, 1);
  assert.match(deepText(live.renderFrame(frame.round, detail.meta.agents)), /72\.40/);

  const controls = deepText(replay.renderReplayControls(rounds, 0, { onStep: () => {}, onJump: () => {} }));
  assert.match(controls, /第 1 \/ 2 轮/);
  assert.match(deepText(replay.renderInterventions(detail.interventions, 2)), /injectEvent/);
  assert.match(deepText(replay.renderInterventions(detail.interventions, 1)), /本轮无干预/);

  assert.match(deepText(setup.renderSetup({ onStart: () => {} })), /开始推演/);
  assert.match(deepText(setup.renderSetup({ onStart: () => {}, busy: true })), /运行中/);

  assert.match(deepText(history.renderHistory([{ runId: 'run-x', status: 'done', rounds: 2, converged: true, scenarioId: 'architecture' }], { currentRunId: 'run-x', onSelect: () => {} })), /已完成 · 2 轮 · 收敛/);

  const chart = convergence.renderConvergence(rounds, detail.result);
  assert.equal(chart.tagName, 'svg');
  assert.equal(chart.children.filter((child) => child.tagName === 'polyline').length, 1);
  assert.match(deepText(chart), /首次均衡 r2/);

  assert.match(deepText(payoffBars.renderPayoffBars(rounds[1], detail.meta.agents)), /架构师/);
});

test('空数据不留白屏，给明确提示', async () => {
  const live = await import('../src/panel/views/live.js');
  const replay = await import('../src/panel/views/replay.js');
  const convergence = await import('../src/panel/charts/convergence.js');
  assert.match(deepText(live.renderLive(null, null, {})), /还没有数据/);
  assert.match(deepText(live.renderFrame(null, [])), /没有可显示的帧/);
  assert.match(deepText(replay.renderReplayControls([], 0, {})), /没有可回放的轮次/);
  assert.match(deepText(convergence.renderConvergence([], null)), /还没有轮次数据/);
});
