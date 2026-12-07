import { appendFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { foldEvents } from '../engine/events.js';

let tmpCounter = 0;

/** 原子写：先写同目录临时文件再 rename，避免半截文件被读到。 */
async function atomicWrite(filePath, text) {
  const tmp = filePath + '.tmp-' + process.pid + '-' + ++tmpCounter;
  await writeFile(tmp, text, 'utf8');
  try {
    await rename(tmp, filePath);
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
  return filePath;
}

async function ensureDir(dir) {
  await mkdir(dir, { recursive: true });
  return dir;
}

/**
 * 产物端口：trace.jsonl 为唯一真源，trace.json 是结束时的折叠快照。
 * readTrace 在快照缺失或损坏时自动从 jsonl 重建，崩溃恢复与回放共用同一条路径。
 */
export function createArtifacts({ root }) {
  const dirFor = (runId) => {
    if (!/^[A-Za-z0-9._-]+$/.test(runId)) throw new Error('runId 含非法字符：' + runId);
    return join(root, runId);
  };
  return {
    root,
    dirFor,
    async appendEvent(runId, event) {
      const dir = await ensureDir(dirFor(runId));
      await appendFile(join(dir, 'trace.jsonl'), JSON.stringify(event) + String.fromCharCode(10), 'utf8');
    },
    async writeSnapshot(runId, trace) {
      const dir = await ensureDir(dirFor(runId));
      return atomicWrite(join(dir, 'trace.json'), JSON.stringify(trace, null, 2));
    },
    async writeReport(runId, text) {
      const dir = await ensureDir(dirFor(runId));
      return atomicWrite(join(dir, 'report.md'), text);
    },
    async writeCsv(runId, text) {
      const dir = await ensureDir(dirFor(runId));
      return atomicWrite(join(dir, 'summary.csv'), text);
    },
    async readEvents(runId) {
      const raw = await readFile(join(dirFor(runId), 'trace.jsonl'), 'utf8');
      const events = [];
      for (const line of raw.split(String.fromCharCode(10))) {
        if (!line.trim()) continue;
        events.push(JSON.parse(line));
      }
      return events;
    },
    async readTrace(runId) {
      const dir = dirFor(runId);
      try {
        const raw = await readFile(join(dir, 'trace.json'), 'utf8');
        const parsed = JSON.parse(raw);
        if (!parsed || !Array.isArray(parsed.rounds) || !parsed.meta) throw new Error('快照结构不完整');
        return parsed;
      } catch {
        try {
          const events = await this.readEvents(runId);
          if (events.length === 0) return null;
          return { schemaVersion: 1, rebuilt: true, ...foldEvents(events) };
        } catch {
          return null;
        }
      }
    },
    async readReport(runId) {
      return readFile(join(dirFor(runId), 'report.md'), 'utf8');
    },
    async readCsv(runId) {
      return readFile(join(dirFor(runId), 'summary.csv'), 'utf8');
    },
    async listRuns() {
      try {
        const entries = await readdir(root, { withFileTypes: true });
        const runs = [];
        for (const entry of entries) {
          if (!entry.isDirectory()) continue;
          const info = await stat(join(root, entry.name, 'trace.jsonl')).catch(() => null);
          if (!info) continue;
          runs.push({ runId: entry.name, updatedAt: info.mtimeMs });
        }
        return runs.sort((a, b) => b.updatedAt - a.updatedAt);
      } catch {
        return [];
      }
    },
  };
}
