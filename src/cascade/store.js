/**
 * 任务与轨迹的持久化。PostgreSQL/Redis 在插件里被文件系统替代：
 * - 任务与轨迹快照 → .cascade/tasks/<taskId>/
 * - 逐事件日志 → rounds/<roundId>/trace.jsonl（SSE 按 seq 续接等于断点恢复）
 * - 回放缓存 → rounds/<roundId>/replay.jsonl（完整提示 + 原始响应）
 * 写入一律临时文件 + rename，避免面板读到半行。
 */
import { mkdir, readFile, readdir, rename, rm, stat, writeFile, appendFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { SCHEMA_VERSION } from './shared/constants.js';
import { foldSnapshot } from './snapshot.js';

const ID_PATTERN = /^[A-Za-z0-9._-]{1,120}$/;

function assertId(value, label) {
  const text = String(value ?? '');
  if (!ID_PATTERN.test(text) || text === '.' || text === '..') {
    // 带上 400：路径参数写错是客户端问题，不该在面板上显示成服务端 500。
    const error = new Error(label + ' 不合法：' + text.slice(0, 40));
    error.status = 400;
    throw error;
  }
  return text;
}

export function timestampId(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, '-');
}

function shortRandom() {
  return randomUUID().replace(/-/g, '').slice(0, 6);
}

export function newTaskId(date = new Date()) {
  return 'task-' + timestampId(date) + '-' + shortRandom();
}

/** 轨迹 id 带轮次序号：r1 是首轮整链，r2 是重跑，f<节点> 是分叉。 */
export function newRoundId(taskId, kind = 'r1', date = new Date()) {
  return assertId(taskId) + '-' + String(kind).replace(/[^A-Za-z0-9]/g, '') + '-' + shortRandom();
}

async function readJson(path, fallback = null) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return fallback;
  }
}

/** 原子写：同目录临时文件再 rename，读侧永远看到完整 JSON。 */
async function writeJsonAtomic(path, value) {
  await mkdir(dirname(path), { recursive: true });
  const tmp = path + '.' + shortRandom() + '.tmp';
  await writeFile(tmp, JSON.stringify(value, null, 2), 'utf8');
  // Windows 上目标被并发读句柄短暂占用时 rename 会 EPERM/EBUSY，退避重试而不是整局失败。
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(tmp, path);
      return;
    } catch (error) {
      const code = String(error?.code ?? '');
      if (attempt >= 6 || !['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes(code)) {
        await rm(tmp, { force: true }).catch(() => {});
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 10 * (attempt + 1)));
    }
  }
}

async function appendJsonLine(path, value) {
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, JSON.stringify(value) + '\n', 'utf8');
}

async function readJsonLines(path) {
  try {
    const text = await readFile(path, 'utf8');
    const rows = [];
    for (const line of text.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        rows.push(JSON.parse(trimmed));
      } catch {
        // 半行只可能来自写中断，跳过；后续行仍可解析
      }
    }
    return rows;
  } catch {
    return [];
  }
}

/**
 * @param {{ workspace?: string, root?: string, clock?: () => Date }} [options]
 */
export function createStore(options = {}) {
  const workspace = resolve(options.workspace ?? process.cwd());
  // 默认落工作区内的 .cascade；显式 root 相对工作区解析，绝对路径按原样。
  const root = options.root === undefined ? resolve(join(workspace, '.cascade')) : resolve(workspace, options.root);
  const clock = typeof options.clock === 'function' ? options.clock : () => new Date();
  const locks = new Map();
  const seqCache = new Map();

  const taskDir = (taskId) => join(root, 'tasks', assertId(taskId, 'taskId'));
  const roundDir = (taskId, roundId) => join(taskDir(taskId), 'rounds', assertId(roundId, 'roundId'));

  /** 同一个文件的读改写串行排队：面板保存和引擎推进可能同时发生。 */
  function withLock(key, task) {
    const previous = locks.get(key) ?? Promise.resolve();
    const next = previous.then(task, task);
    locks.set(key, next.catch(() => {}));
    return next;
  }

  const store = {
    workspace,
    root,

    taskDir,
    roundDir,

    async ensure() {
      await mkdir(join(root, 'tasks'), { recursive: true });
      return root;
    },

    // ---- 任务 ----
    async createTask(task) {
      const id = assertId(task.id ?? newTaskId(clock()), 'taskId');
      const now = clock().toISOString();
      const record = {
        schemaVersion: SCHEMA_VERSION,
        roundIds: [],
        latestRoundId: null,
        ...task,
        id,
        createdAt: task.createdAt ?? now,
        updatedAt: now,
      };
      await writeJsonAtomic(join(taskDir(id), 'task.json'), record);
      return record;
    },

    async readTask(taskId) {
      return readJson(join(taskDir(taskId), 'task.json'), null);
    },

    async saveTask(task) {
      const path = join(taskDir(task.id), 'task.json');
      return withLock(path, async () => {
        const current = await readJson(path, null);
        const record = { ...(current ?? {}), ...task, updatedAt: clock().toISOString() };
        await writeJsonAtomic(path, record);
        return record;
      });
    },

    async updateTask(taskId, patch) {
      const path = join(taskDir(taskId), 'task.json');
      return withLock(path, async () => {
        const current = await readJson(path, null);
        if (!current) return null;
        const record = { ...current, ...patch, id: current.id, updatedAt: clock().toISOString() };
        await writeJsonAtomic(path, record);
        return record;
      });
    },

    async listTasks(filter = {}) {
      let dirents = [];
      try {
        dirents = await readdir(join(root, 'tasks'), { withFileTypes: true });
      } catch {
        return [];
      }
      const rows = [];
      for (const dirent of dirents) {
        if (!dirent.isDirectory()) continue;
        const record = await readJson(join(root, 'tasks', dirent.name, 'task.json'), null);
        if (!record) continue;
        if (filter.space && record.space !== filter.space) continue;
        if (filter.status && record.status !== filter.status) continue;
        if (filter.ownerId && record.owner?.id !== filter.ownerId) continue;
        rows.push(record);
      }
      return rows.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    },

    async existsTask(taskId) {
      try {
        const info = await stat(join(taskDir(taskId), 'task.json'));
        return info.isFile();
      } catch {
        return false;
      }
    },

    // ---- 轨迹事件 ----
    async appendEvent(taskId, roundId, event) {
      const path = join(roundDir(taskId, roundId), 'trace.jsonl');
      return withLock(path, async () => {
        if (!seqCache.has(path)) seqCache.set(path, (await readJsonLines(path)).length);
        const seq = seqCache.get(path) + 1;
        seqCache.set(path, seq);
        const record = { seq, ts: clock().getTime(), taskId, roundId, ...event };
        await appendJsonLine(path, record);
        return record;
      });
    },

    async readEvents(taskId, roundId, afterSeq = 0) {
      const rows = await readJsonLines(join(roundDir(taskId, roundId), 'trace.jsonl'));
      return rows.filter((row) => Number(row.seq) > Number(afterSeq));
    },

    async writeSnapshot(taskId, roundId, snapshot) {
      await writeJsonAtomic(join(roundDir(taskId, roundId), 'snapshot.json'), snapshot);
      return join(roundDir(taskId, roundId), 'snapshot.json');
    },

    /** 缓存缺失或写坏时从事件流重建；重建结果写回，下次直接命中。 */
    async readSnapshot(taskId, roundId) {
      const path = join(roundDir(taskId, roundId), 'snapshot.json');
      const cached = await readJson(path, null);
      // 只按「读不出对象」判损坏：字段精简但能解析的快照仍是有效缓存。
      if (cached && typeof cached === 'object' && !Array.isArray(cached)) return cached;
      return store.rebuildSnapshot(taskId, roundId);
    },

    /**
     * 折叠 trace.jsonl + replay.jsonl 重建快照。不请求模型。
     * 事件流为空或没有 round.start 时返回 null —— 这轮确实没跑过。
     */
    async rebuildSnapshot(taskId, roundId) {
      const dir = roundDir(taskId, roundId);
      const events = await readJsonLines(join(dir, 'trace.jsonl'));
      if (events.length === 0) return null;
      // 还在跑的轨迹不折叠：半成品快照写回去会盖掉引擎随后落的最终快照。
      if (!events.some((row) => row?.type === 'round.end')) return null;
      const replays = await readJsonLines(join(dir, 'replay.jsonl'));
      const task = await readJson(join(taskDir(taskId), 'task.json'), null);
      const start = events.find((row) => row?.type === 'round.start');
      const parentId = start?.payload?.parentRoundId;
      let parentIndex = 0;
      if (parentId) {
        // 只读父缓存，不递归重建：父轨迹坏了不该拖垮子轨迹。
        const parent = await readJson(join(roundDir(taskId, parentId), 'snapshot.json'), null);
        parentIndex = Number(parent?.index ?? 0) || 0;
      }
      const snapshot = foldSnapshot({ events, replays, task, roundId, parentIndex });
      if (snapshot) await writeJsonAtomic(join(dir, 'snapshot.json'), snapshot);
      return snapshot;
    },

    async writeReport(taskId, roundId, text) {
      const path = join(roundDir(taskId, roundId), 'report.md');
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, text, 'utf8');
      return path;
    },

    async readReport(taskId, roundId) {
      try {
        return await readFile(join(roundDir(taskId, roundId), 'report.md'), 'utf8');
      } catch {
        return null;
      }
    },

    /** 回放缓存：每一轮送入模型的完整提示与原始响应。图表与指标都从这里重算。 */
    async appendReplay(taskId, roundId, record) {
      await appendJsonLine(join(roundDir(taskId, roundId), 'replay.jsonl'), { ts: clock().toISOString(), ...record });
    },

    async readReplay(taskId, roundId) {
      return readJsonLines(join(roundDir(taskId, roundId), 'replay.jsonl'));
    },

    async listRounds(taskId, { includeSnapshots = false } = {}) {
      let dir;
      let dirents;
      try {
        dir = join(taskDir(taskId), 'rounds');
        dirents = await readdir(dir, { withFileTypes: true });
      } catch {
        return [];
      }
      const rows = [];
      for (const dirent of dirents) {
        if (!dirent.isDirectory()) continue;
        // 仅在需要完整快照时尝试重建。
        const snapshot = includeSnapshots
          ? await store.readSnapshot(taskId, dirent.name)
          : await readJson(join(dir, dirent.name, 'snapshot.json'), null);
        const row = {
          roundId: dirent.name,
          status: snapshot?.status ?? 'running',
          index: snapshot?.index ?? null,
          earlyStop: snapshot?.earlyStop ?? null,
          updatedAt: snapshot?.createdAt ?? null,
        };
        if (includeSnapshots) row.snapshot = snapshot;
        rows.push(row);
      }
      return rows.sort((a, b) => String(a.updatedAt).localeCompare(String(b.updatedAt)));
    },

    // ---- 审计留痕 ----
    async audit(record) {
      const row = { ts: clock().toISOString(), ...record };
      await appendJsonLine(join(root, 'audit.jsonl'), row);
      return row;
    },

    async readAudit(limit = 200) {
      const rows = await readJsonLines(join(root, 'audit.jsonl'));
      return rows.slice(-Math.max(1, limit));
    },

    async removeRound(taskId, roundId) {
      await rm(roundDir(taskId, roundId), { recursive: true, force: true });
    },

    /** 删除整个任务及其全部轨迹。调用方必须先过所有者校验并留审计。 */
    async removeTask(taskId) {
      const dir = taskDir(taskId);
      seqCache.delete(join(dir, 'trace.jsonl'));
      await rm(dir, { recursive: true, force: true });
    },
  };

  return store;
}
