import { ERRORS } from '../shared/constants.js';

const ACTIONS = new Set(['pause', 'resume', 'setGoal', 'injectEvent']);

/** 干预动作归一化：形状不对直接拒绝，不做猜测。 */
export function normalizeAction(action) {
  if (!action || typeof action !== 'object') throw new Error(ERRORS.RUN_NOT_FOUND + '：干预动作必须是对象');
  if (!ACTIONS.has(action.type)) throw new Error('未知干预类型：' + String(action.type));
  if (action.type === 'setGoal') {
    if (!action.roleId || typeof action.roleId !== 'string') throw new Error('setGoal 需要 roleId');
    if (typeof action.goal !== 'string' || !action.goal.trim()) throw new Error('setGoal 需要非空 goal');
    return { type: 'setGoal', roleId: action.roleId, goal: action.goal.trim() };
  }
  if (action.type === 'injectEvent') {
    if (typeof action.path !== 'string' || !action.path) throw new Error('injectEvent 需要 path');
    if (!action.path.split('.').every((part) => part && !part.startsWith('__'))) {
      throw new Error('injectEvent 的 path 含非法片段');
    }
    return { type: 'injectEvent', path: action.path, value: action.value };
  }
  return { type: action.type };
}

/**
 * 单局控制器：暂停/恢复用 gate 阻塞，注入类动作在轮次边界落地。
 * 引擎在每个轮次边界调用 drain()，拿到本轮要应用的动作用于生成 diff。
 */
export function createRunController(runId) {
  let status = 'running';
  let waiters = [];
  const queue = [];

  const wake = () => {
    const pending = waiters;
    waiters = [];
    for (const resolve of pending) resolve();
  };

  return {
    runId,
    get status() {
      return status;
    },
    get pending() {
      return queue.length;
    },
    submit(action) {
      const normalized = normalizeAction(action);
      if (normalized.type === 'pause') {
        status = 'paused';
        return { ok: true, immediate: true, type: normalized.type };
      }
      if (normalized.type === 'resume') {
        status = 'running';
        wake();
        return { ok: true, immediate: true, type: normalized.type };
      }
      queue.push(normalized);
      return { ok: true, immediate: false, type: normalized.type };
    },
    async gate() {
      while (status === 'paused') {
        await new Promise((resolve) => waiters.push(resolve));
      }
    },
    drain() {
      return queue.splice(0, queue.length);
    },
    finish() {
      status = 'terminated';
      wake();
    },
  };
}

/** 把 path 上的值取出来（用于 diff 的 before）。 */
export function readPath(target, path) {
  return path.split('.').reduce((node, key) => (node == null ? undefined : node[key]), target);
}

/** 不可变地写 path，返回新对象；数组与其他分支都深拷贝，避免污染原场景。 */
export function writePath(target, path, value) {
  const keys = path.split('.');
  const clone = (node) => (Array.isArray(node) ? node.slice() : node && typeof node === 'object' ? { ...node } : node);
  const rootNode = clone(target);
  let cursor = rootNode;
  for (let i = 0; i < keys.length - 1; i++) {
    const key = keys[i];
    cursor[key] = clone(cursor[key] ?? {});
    cursor = cursor[key];
  }
  cursor[keys[keys.length - 1]] = value;
  return rootNode;
}
