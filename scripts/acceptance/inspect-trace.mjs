#!/usr/bin/env node
// 独立读取器：只用 node 内置模块，不 import 本仓库任何代码。
// 用途：证明 .game-sim/<runId>/ 的产物在卸载插件后仍然可读、可解释。
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const target = process.argv[2];
if (!target) {
  process.stderr.write('用法：node scripts/acceptance/inspect-trace.mjs <run目录或 runId>' + String.fromCharCode(10));
  process.exit(1);
}

const dir = target.includes('.game-sim') || target.includes('/') || target.includes(String.fromCharCode(92))
  ? target
  : join(process.cwd(), '.game-sim', target);

async function loadSnapshot() {
  try {
    return JSON.parse(await readFile(join(dir, 'trace.json'), 'utf8'));
  } catch {
    return null;
  }
}

async function rebuildFromJsonl() {
  const raw = await readFile(join(dir, 'trace.jsonl'), 'utf8');
  const events = raw.split(String.fromCharCode(10)).filter(Boolean).map((line) => JSON.parse(line));
  const rounds = new Map();
  let result = null;
  for (const event of events) {
    if (event.type === 'round.start') rounds.set(event.round, { round: event.round, strategies: {}, maxGain: null });
    if (event.type === 'agent.intent' && rounds.has(event.round)) rounds.get(event.round).strategies[event.payload.roleId] = event.payload.strategy;
    if (event.type === 'settle' && rounds.has(event.round)) Object.assign(rounds.get(event.round), { maxGain: event.payload.maxGain, payoffs: event.payload.payoffs });
    if (event.type === 'terminate') result = event.payload;
  }
  return { rebuilt: true, rounds: [...rounds.values()], result, eventCount: events.length };
}

const snapshot = (await loadSnapshot()) ?? (await rebuildFromJsonl());
const last = snapshot.rounds[snapshot.rounds.length - 1];
process.stdout.write([
  'run目录    ' + dir,
  '来源       ' + (snapshot.rebuilt ? 'trace.jsonl 重建（快照缺失或损坏）' : 'trace.json 快照'),
  '轮次       ' + snapshot.rounds.length,
  '终止原因   ' + (snapshot.result ? snapshot.result.reason : '（无 terminate 事件）'),
  '首次均衡   ' + (snapshot.result ? String(snapshot.result.firstEquilibriumRound) : '未知') + ' 轮',
  '终局画像   ' + JSON.stringify(last.strategies),
  '终局收益   ' + JSON.stringify(last.payoffs ?? {}),
].join(String.fromCharCode(10)) + String.fromCharCode(10));
