/**
 * 运行登记处：谁在跑、跑到哪条轨迹、谁能中止、事件推给谁。
 * 引擎只推进状态机；订阅与中止在这里收口，面板与宿主共用一份。
 * 进程内广播只服务活跃轨迹，历史事件仍由 store 按 seq 补发。
 */
import { ERRORS, EVENT } from './shared/constants.js';

function keyOf(taskId, roundId) {
  return JSON.stringify([String(taskId), String(roundId)]);
}

/**
 * @param {{clock?: () => number}} [options]
 */
export function createRunRegistry(options = {}) {
  const clock = typeof options.clock === 'function' ? options.clock : () => Date.now();
  const runs = new Map();
  const listeners = new Map();

  function emitTo(taskId, roundId, channel, payload) {
    const bucket = listeners.get(keyOf(taskId, roundId));
    if (!bucket) return 0;
    let delivered = 0;
    for (const fn of [...bucket]) {
      try {
        fn(channel, payload);
        delivered += 1;
      } catch {
        // 单个订阅者失败不影响其他订阅者，也不影响推演
      }
    }
    return delivered;
  }

  function broadcast(event) {
    if (!event || !event.taskId || !event.roundId) return;
    const entry = runs.get(event.taskId);
    // 重跑会换轨迹号：以 round.start 为准更新当前轨迹，增量才不会推错地方。
    if (entry && event.type === EVENT.ROUND_START) entry.roundId = event.roundId;
    emitTo(event.taskId, event.roundId, 'trace', event);
  }

  function begin(taskId, roundId) {
    if (runs.has(taskId)) throw new Error(ERRORS.TASK_RUNNING);
    const controller = new AbortController();
    const entry = { roundId, controller, startedAt: clock(), cancelled: false };
    runs.set(taskId, entry);
    return {
      signal: controller.signal,
      onEvent: broadcast,
      onDelta: (text, info) => {
        const current = runs.get(taskId);
        if (!current || typeof text !== 'string' || text.length === 0) return;
        emitTo(taskId, current.roundId, 'delta', {
          nodeId: info?.nodeId ?? null,
          role: info?.role ?? null,
          modelId: info?.modelId ?? null,
          text,
        });
      },
      end: () => {
        runs.delete(taskId);
      },
    };
  }

  return {
    begin,
    broadcast,

    isRunning(taskId) {
      return runs.has(taskId);
    },

    /** 当前正在跑的轨迹号；没在跑返回 null。 */
    current(taskId) {
      const entry = runs.get(taskId);
      return entry ? { roundId: entry.roundId, startedAt: entry.startedAt, cancelled: entry.cancelled } : null;
    },

    running() {
      return [...runs.keys()];
    },

    /** 中止：只发信号，收尾由引擎落 cancelled 状态。 */
    cancel(taskId) {
      const entry = runs.get(taskId);
      if (!entry) return false;
      entry.cancelled = true;
      try {
        entry.controller.abort();
      } catch {
        // 已经中止过就算了
      }
      emitTo(taskId, entry.roundId, 'cancelled', { taskId, roundId: entry.roundId, at: clock() });
      return true;
    },

    /**
     * 订阅一条轨迹。返回退订函数。
     * @param {(channel: string, payload: object) => void} fn
     */
    subscribe(taskId, roundId, fn) {
      if (typeof fn !== 'function') return () => {};
      const key = keyOf(taskId, roundId);
      const bucket = listeners.get(key) ?? new Set();
      bucket.add(fn);
      listeners.set(key, bucket);
      return () => {
        const current = listeners.get(key);
        if (!current) return;
        current.delete(fn);
        if (current.size === 0) listeners.delete(key);
      };
    },

    subscriberCount(taskId, roundId) {
      return listeners.get(keyOf(taskId, roundId))?.size ?? 0;
    },
  };
}
