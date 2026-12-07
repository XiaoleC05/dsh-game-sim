import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHostPort } from '../src/adapter/hostPort.js';
import { createEngine } from '../src/engine/index.js';
import { createScenario } from '../src/kernel/index.js';

const FIXED_NOW = 1700000000000;

async function makeHost() {
  const dir = await mkdtemp(join(tmpdir(), 'gamesim-run-'));
  const host = createHostPort({ workspace: dir, now: () => FIXED_NOW, log: () => {} });
  return { dir, host, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

test('一局跑完后三个产物齐全', async () => {
  const env = await makeHost();
  try {
    const engine = createEngine(env.host);
    const result = await engine.run(createScenario('architecture', {}, 42), { seed: 42, runId: 'run-artifacts' });
    assert.equal(result.converged, true);
    assert.ok(result.reportPath.endsWith('report.md'));
    assert.ok(result.tracePath.endsWith('trace.json'));
    assert.ok(result.csvPath.endsWith('summary.csv'));
    const events = await env.host.artifacts.readEvents('run-artifacts');
    assert.ok(events.length > 10);
  } finally {
    await env.cleanup();
  }
});

test('事件顺序：run.start 在最前，terminate 在最后，中间每轮 start→intent→settle→end', async () => {
  const env = await makeHost();
  try {
    const engine = createEngine(env.host);
    await engine.run(createScenario('governance', {}, 7), { seed: 7, runId: 'run-order' });
    const events = await env.host.artifacts.readEvents('run-order');
    assert.equal(events[0].type, 'run.start');
    assert.equal(events[events.length - 1].type, 'terminate');
    const rounds = events.filter((e) => e.type === 'round.start').map((e) => e.round);
    assert.deepEqual(rounds, [1, 2, 3]);
    for (const round of rounds) {
      const inRound = events.filter((e) => e.round === round && e.type !== 'terminate').map((e) => e.type);
      assert.equal(inRound[0], 'round.start');
      assert.equal(inRound[inRound.length - 1], 'round.end');
      assert.equal(inRound.filter((t) => t === 'agent.intent').length, 4);
      assert.equal(inRound.filter((t) => t === 'settle').length, 1);
    }
  } finally {
    await env.cleanup();
  }
});

test('同场景同 seed 的事件流逐字节一致', async () => {
  const a = await makeHost();
  const b = await makeHost();
  try {
    await createEngine(a.host).run(createScenario('procurement', {}, 11), { seed: 11, runId: 'same' });
    await createEngine(b.host).run(createScenario('procurement', {}, 11), { seed: 11, runId: 'same' });
    const left = await a.host.artifacts.readEvents('same');
    const right = await b.host.artifacts.readEvents('same');
    assert.equal(JSON.stringify(left), JSON.stringify(right));
  } finally {
    await a.cleanup();
    await b.cleanup();
  }
});

test('每轮结算字段与内核一致，maxGain 到 0 表示均衡', async () => {
  const env = await makeHost();
  try {
    const engine = createEngine(env.host);
    const summary = await engine.run(createScenario('architecture', {}, 3), { seed: 3, runId: 'run-settle' });
    const trace = await env.host.artifacts.readTrace('run-settle');
    assert.equal(summary.reason, 'epsilon');
    assert.ok(summary.firstEquilibriumRound >= 1 && summary.firstEquilibriumRound <= summary.rounds);
    const last = trace.rounds[trace.rounds.length - 1];
    assert.equal(last.maxGain, 0);
    for (const record of trace.rounds) {
      assert.equal(Object.keys(record.payoffs).length, 5);
      assert.ok(record.maxGain >= 0, '增益不该为负：第 ' + record.round + ' 轮');
    }
    assert.ok(trace.rounds.some((r) => r.round < last.round), '首轮未均衡时应能看到轮次推进');
  } finally {
    await env.cleanup();
  }
});

test('engine.list 能列出已完成的局', async () => {
  const env = await makeHost();
  try {
    const engine = createEngine(env.host);
    await engine.run(createScenario('governance', {}, 1), { seed: 1, runId: 'listed' });
    const list = engine.list();
    assert.equal(list.length, 1);
    assert.equal(list[0].runId, 'listed');
  } finally {
    await env.cleanup();
  }
});