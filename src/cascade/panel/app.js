/**
 * 控制台入口：hash 路由、接口封装、视图挂载。
 * 页面跑在同源 /cascade/panel/，接口一律相对路径 ./../api，不假设站点根。
 */
import { clear, el, errorBox, explainHttp, loading, panelError } from './dom.js';
import * as setupView from './views/setup.js';
import * as historyView from './views/history.js';
import * as liveView from './views/live.js';
import * as traceView from './views/trace.js';
import * as diffView from './views/diff.js';
import * as metricsView from './views/metrics.js';
import * as replayView from './views/replay.js';
import * as evalView from './views/eval.js';
import { installPanelBridge } from './theme.js';
import { installTitleTooltips } from './tooltip.js';

const API_BASE = './../api';
const STORE_KEY = 'cascade.panel.context';

const VIEWS = {
  setup: setupView,
  history: historyView,
  live: liveView,
  trace: traceView,
  diff: diffView,
  metrics: metricsView,
  replay: replayView,
  eval: evalView,
};

const CONTEXT_ROUTES = new Set(['live', 'trace', 'diff', 'metrics', 'replay']);

const state = { taskId: '', roundId: '', nodeId: '', space: 'all' };

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'ApiError';
    this.status = status ?? null;
  }
}

function readStore() {
  try {
    return JSON.parse(sessionStorage.getItem(STORE_KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

function writeStore(value) {
  try {
    sessionStorage.setItem(STORE_KEY, JSON.stringify(value));
  } catch {
    // 隐私模式下 sessionStorage 可能被拒，路由仍靠 hash 恢复
  }
}

async function request(path, options = {}) {
  const url = API_BASE + path;
  let response;
  try {
    response = await fetch(url, {
      method: options.method ?? 'GET',
      headers: {
        accept: 'application/json',
        ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch {
    throw new ApiError('无法连接控制台，请重试');
  }
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    // 把状态码翻译成原因与建议动作，所有视图共用一份，不必各自解释。
    throw new ApiError(
      explainHttp(response.status),
      response.status,
    );
  }
  if (!payload) throw new ApiError('无法读取控制台数据，请重试');
  return payload;
}

let bootstrapPromise = null;

function getBootstrap(force = false) {
  if (force) bootstrapPromise = null;
  if (!bootstrapPromise) {
    bootstrapPromise = request('/bootstrap')
      .then((payload) => {
        if (!payload.ok) throw new ApiError('无法读取控制台设置，请重试');
        return payload;
      })
      .catch((error) => {
        bootstrapPromise = null;
        throw error;
      });
  }
  return bootstrapPromise;
}

function encodeEach(parts) {
  return parts.filter(Boolean).map((part) => encodeURIComponent(part)).join('/');
}

function contextSuffix() {
  return encodeEach([state.taskId, state.roundId, state.nodeId]) ? '/' + encodeEach([state.taskId, state.roundId, state.nodeId]) : '';
}

function hashFor(route, ids = []) {
  const suffix = encodeEach(ids);
  return '#/' + route + (suffix ? '/' + suffix : '');
}

function navigate(path) {
  const next = '#/' + String(path ?? '').replace(/^#?\/?/, '');
  if (location.hash === next) {
    renderRoute();
    return;
  }
  location.hash = next;
}

function setContext(patch = {}) {
  if (Object.prototype.hasOwnProperty.call(patch, 'taskId')) state.taskId = patch.taskId ? String(patch.taskId) : '';
  if (Object.prototype.hasOwnProperty.call(patch, 'roundId')) state.roundId = patch.roundId ? String(patch.roundId) : '';
  if (Object.prototype.hasOwnProperty.call(patch, 'nodeId')) state.nodeId = patch.nodeId ? String(patch.nodeId) : '';
  if (Object.prototype.hasOwnProperty.call(patch, 'space')) state.space = patch.space ? String(patch.space) : 'all';
  writeStore({ taskId: state.taskId, roundId: state.roundId, nodeId: state.nodeId, space: state.space });
  applyNavContext();
}

function restoreContext() {
  const saved = readStore();
  state.taskId = saved.taskId ?? '';
  state.roundId = saved.roundId ?? '';
  state.nodeId = saved.nodeId ?? '';
  state.space = saved.space ?? 'all';
}

function parseHash() {
  const raw = String(location.hash ?? '').replace(/^#\/?/, '');
  const chunks = raw
    .split('/')
    .filter(Boolean)
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    });
  const name = VIEWS[chunks[0]] ? chunks[0] : 'history';
  return { name, parts: chunks.slice(1) };
}

function applyNavContext() {
  const tabs = document.querySelectorAll('.tab');
  for (const tab of tabs) {
    const route = tab.dataset.route;
    if (!route) continue;
    const suffix = CONTEXT_ROUTES.has(route) ? contextSuffix() : '';
    tab.setAttribute('href', hashFor(route) + suffix);
  }
}

function markNav(name) {
  const tabs = document.querySelectorAll('.tab');
  for (const tab of tabs) {
    if (tab.dataset.route === name) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
}

let notifyHost = () => false;

function notice(text, kind = '') {
  const box = document.getElementById('global-notice');
  if (!box) return;
  const copy = String(text ?? '').replace(/[。\s]+$/u, '');
  if (!copy || (kind && notifyHost(copy, kind === 'ok'))) {
    box.hidden = true;
    box.textContent = '';
    return;
  }
  box.hidden = false;
  box.textContent = copy;
  box.dataset.kind = kind;
}

function contextFor(route) {
  return {
    route,
    state: { ...state },
    get: request,
    post: (path, body) => request(path, { method: 'POST', body: body ?? {} }),
    patch: (path, body) => request(path, { method: 'PATCH', body: body ?? {} }),
    del: (path) => request(path, { method: 'DELETE' }),
    getBootstrap,
    navigate,
    setContext,
    notice,
    taskHref: (taskId, roundId = '', nodeId = '') =>
      hashFor('live', [taskId ?? state.taskId, roundId, nodeId]),
  };
}

let cleanup = null;
let renderToken = 0;

async function renderRoute() {
  const hash = parseHash();
  const parts = CONTEXT_ROUTES.has(hash.name) ? hash.parts : [];
  if (CONTEXT_ROUTES.has(hash.name) && parts.length > 0) {
    // hash 里有 id 就以 hash 为准，刷新后能回到同一视图
    setContext({ taskId: parts[0] ?? '', roundId: parts[1] ?? '', nodeId: parts[2] ?? '' });
  }
  markNav(hash.name);
  applyNavContext();

  const root = document.getElementById('cascade-app');
  if (!root) return;
  if (typeof cleanup === 'function') {
    try {
      cleanup();
    } catch {
      // 卸载失败不阻断新视图
    }
  }
  cleanup = null;
  clear(root);
  root.append(hash.name === 'history' ? loading('正在读取任务列表', 'list') : loading('正在加载', 'page'));

  const token = ++renderToken;
  const view = VIEWS[hash.name];
  try {
    const result = await view.render(contextFor(hash.name));
    if (token !== renderToken) {
      if (result && typeof result.cleanup === 'function') result.cleanup();
      return;
    }
    const node = result && result.node ? result.node : result;
    if (result && typeof result.cleanup === 'function') cleanup = result.cleanup;
    clear(root);
    if (node) root.append(node);
    else root.append(el('p', { class: 'hint', text: '该视图没有输出内容。' }));
  } catch (error) {
    if (token !== renderToken) return;
    clear(root);
    root.append(
      errorBox(panelError(error), () => {
        if (error instanceof ApiError && error.status === 404) navigate('history');
        else renderRoute();
      }),
    );
  }
}

export async function boot() {
  const root = document.getElementById('cascade-app');
  if (!root) return;
  notifyHost = installPanelBridge();
  installTitleTooltips();
  restoreContext();
  applyNavContext();

  getBootstrap()
    .then((payload) => {
      const version = document.getElementById('app-version');
      if (version) {
        version.textContent = [payload.version ? '版本 ' + payload.version : '', payload.channel ? '通道 ' + payload.channel : '']
          .filter(Boolean)
          .join(' · ');
      }
    })
    .catch(() => { /* Views own the load error and its retry. */ });

  const needsDefault = !location.hash || location.hash === '#' || location.hash === '#/';
  if (needsDefault) {
    // 用 replaceState 落默认路由，不触发 hashchange，避免首屏渲染两次
    try {
      history.replaceState(null, '', '#/history');
    } catch {
      location.hash = '#/history';
    }
  }
  window.addEventListener('hashchange', () => {
    // 锚点跳转（例如跳到主内容 #main）不改视图，只有 #/route 才算路由
    if (!String(location.hash ?? '').startsWith('#/')) return;
    notice('');
    renderRoute();
  });
  await renderRoute();
}

const hasDom =
  typeof globalThis === 'object' &&
  globalThis.document &&
  typeof globalThis.document.getElementById === 'function' &&
  Boolean(globalThis.document.getElementById('cascade-app'));

if (hasDom) {
  boot().catch((error) => {
    const box = document.getElementById('cascade-app');
    if (!box) return;
    box.textContent = '';
    box.append(errorBox(panelError(error), () => location.reload()));
  });
}
