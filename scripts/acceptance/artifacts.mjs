// M2 产物验收：跑通五场景，检查文件、锚点、CSV、崩溃恢复与确定性。
import { mkdtemp, readFile, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHostPort } from '../../src/adapter/hostPort.js';
import { createEngine } from '../../src/engine/index.js';
import { createScenario } from '../../src/kernel/index.js';
import { CSV_HEADER, verifyAnchors } from '../../src/engine/report.js';

const results = [];
const fail = (scenario, message) => results.push({ scenario, ok: false, message });
const pass = (scenario, message) => results.push({ scenario, ok: true, message });

const dir = await mkdtemp(join(tmpdir(), 'gamesim-artifacts-'));
const host = createHostPort({ workspace: dir, log: () => {} });
const engine = createEngine(host);

for (const id of ['architecture', 'procurement', 'governance', 'everyday', 'devteam', 'auto:aa-cost']) {
  const scenario = createScenario(id, {}, 42);
  const runId = 'acc-' + id.replace(/[^A-Za-z0-9._-]+/g, '-');
  const summary = await engine.run(scenario, { seed: 42, runId });
  const runDir = host.artifacts.dirFor(runId);
  const files = ['trace.json', 'trace.jsonl', 'report.md', 'summary.csv'];
  for (const name of files) {
    try {
      const text = await readFile(join(runDir, name), 'utf8');
      if (!text.trim()) throw new Error('空文件');
      pass(id, name + ' ' + text.length + ' 字节');
    } catch (error) {
      fail(id, name + ' 缺失：' + error.message);
    }
  }
  const trace = await host.artifacts.readTrace(runId);
  const report = await host.artifacts.readReport(runId);
  const csv = await host.artifacts.readCsv(runId);
  const anchors = verifyAnchors(report, trace);
  if (anchors.ok) pass(id, '锚点 ' + anchors.found + ' 个全部可反查');
  else fail(id, '锚点校验失败：' + anchors.failures.join('；'));
  const lines = csv.trim().split(String.fromCharCode(10));
  if (lines[0] === CSV_HEADER && lines.length === 1 + trace.rounds.length * scenario.agents.length) {
    pass(id, 'CSV 表头与行数正确（' + (lines.length - 1) + ' 行）');
  } else {
    fail(id, 'CSV 结构不符');
  }
  if (summary.converged) pass(id, '收敛于 ' + summary.reason + '，' + summary.rounds + ' 轮');
  else fail(id, '未收敛：' + summary.reason);
  // 崩溃恢复：删掉快照，必须能从 jsonl 重建
  await unlink(join(runDir, 'trace.json'));
  const rebuilt = await host.artifacts.readTrace(runId);
  if (rebuilt && rebuilt.rebuilt && rebuilt.rounds.length === trace.rounds.length) {
    pass(id, 'trace.json 删除后由 jsonl 重建 ' + rebuilt.rounds.length + ' 轮');
  } else {
    fail(id, '重建失败');
  }
}

// 确定性：同场景同 seed 两次事件流一致。排除时间戳与墙钟计时（elapsedMs/avgLatencyMs 等是测量值，不是行为）。
const TIMING_KEYS = new Set(['elapsedMs', 'avgLatencyMs', 'maxLatencyMs', 'latencyMs']);
const dropTiming = (value) => {
  if (Array.isArray(value)) return value.map(dropTiming);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) if (!TIMING_KEYS.has(key)) out[key] = dropTiming(item);
    return out;
  }
  return value;
};
const strip = (events) =>
  JSON.stringify(dropTiming(events.map(({ ts, ...rest }) => rest))).split('det-b').join('det-a');
const a = createEngine(createHostPort({ workspace: dir, log: () => {} }));
const b = createEngine(createHostPort({ workspace: dir, log: () => {} }));
await a.run(createScenario('procurement', {}, 42), { seed: 42, runId: 'det-a' });
await b.run(createScenario('procurement', {}, 42), { seed: 42, runId: 'det-b' });
const eventsA = (await host.artifacts.readEvents('det-a')).map((event) => ({ ...event, runId: 'x' }));
const eventsB = (await host.artifacts.readEvents('det-b')).map((event) => ({ ...event, runId: 'x' }));
if (strip(eventsA) === strip(eventsB)) pass('确定性', '两次事件流一致（' + eventsA.length + ' 条）');
else fail('确定性', '两次事件流不一致');

await rm(dir, { recursive: true, force: true });

const bad = results.filter((item) => !item.ok);
for (const item of results) process.stdout.write((item.ok ? '  ok  ' : ' FAIL ') + item.scenario + ' · ' + item.message + String.fromCharCode(10));
process.stdout.write(String.fromCharCode(10) + '合计 ' + (results.length - bad.length) + '/' + results.length + ' 通过' + String.fromCharCode(10));
if (bad.length > 0) process.exitCode = 1;