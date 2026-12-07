import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHostPort } from '../src/adapter/hostPort.js';
import { createEngine } from '../src/engine/index.js';
import { createScenario } from '../src/kernel/index.js';

async function makeEnv() {
  const dir = await mkdtemp(join(tmpdir(), 'gamesim-store-'));
  const host = createHostPort({ workspace: dir, now: () => 1700000000000, log: () => {} });
  return { dir, host, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

test('appendEvent 每次追加一行，顺序稳定', async () => {
  const env = await makeEnv();
  try {
    await env.host.artifacts.appendEvent('r1', { seq: 1, type: 'run.start' });
    await env.host.artifacts.appendEvent('r2', { seq: 2, type: 'round.start' });
    const events = await env.host.artifacts.readEvents('r1');
    assert.equal(events.length, 1);
    assert.equal(events[0].type, 'run.start');
  } finally {
    await env.cleanup();
  }
});

test('writeSnapshot 是原子写，目录里不留临时文件', async () => {
  const env = await makeEnv();
  try {
    const engine = createEngine(env.host);
    await engine.run(createScenario('architecture', {}, 5), { seed: 5, runId: 'atomic' });
    const files = await readdir(env.host.artifacts.dirFor('atomic'));
    assert.equal(files.some((name) => name.includes('.tmp-')), false);
    assert.ok(files.includes('trace.json'));
    assert.ok(files.includes('trace.jsonl'));
  } finally {
    await env.cleanup();
  }
});

test('trace.json 损坏时自动从 jsonl 重建', async () => {
  const env = await makeEnv();
  try {
    const engine = createEngine(env.host);
    await engine.run(createScenario('procurement', {}, 9), { seed: 9, runId: 'rebuild' });
    const original = await env.host.artifacts.readTrace('rebuild');
    const snapshotPath = join(env.host.artifacts.dirFor('rebuild'), 'trace.json');
    await writeFile(snapshotPath, '{ 这不是 JSON', 'utf8');
    const rebuilt = await env.host.artifacts.readTrace('rebuild');
    assert.equal(rebuilt.rebuilt, true);
    assert.equal(rebuilt.rounds.length, original.rounds.length);
    assert.deepEqual(rebuilt.rounds[0].strategies, original.rounds[0].strategies);
    assert.equal(rebuilt.result.reason, original.result.reason);
  } finally {
    await env.cleanup();
  }
});

test('trace.json 被删掉也能从 jsonl 重建', async () => {
  const env = await makeEnv();
  try {
    const engine = createEngine(env.host);
    await engine.run(createScenario('governance', {}, 13), { seed: 13, runId: 'missing' });
    const original = await env.host.artifacts.readTrace('missing');
    await rm(join(env.host.artifacts.dirFor('missing'), 'trace.json'));
    const rebuilt = await env.host.artifacts.readTrace('missing');
    assert.equal(rebuilt.rebuilt, true);
    assert.deepEqual(rebuilt.rounds.map((r) => r.round), original.rounds.map((r) => r.round));
  } finally {
    await env.cleanup();
  }
});

test('完全没有该局时报 null 而不是抛异常', async () => {
  const env = await makeEnv();
  try {
    assert.equal(await env.host.artifacts.readTrace('nope'), null);
  } finally {
    await env.cleanup();
  }
});
