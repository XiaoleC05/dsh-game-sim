import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHostPort } from '../src/adapter/hostPort.js';
import { createEngine } from '../src/engine/index.js';
import { createScenario } from '../src/kernel/index.js';
import { ERRORS } from '../src/shared/constants.js';

const BASE = 1700000000000;

async function makeEnv() {
  const dir = await mkdtemp(join(tmpdir(), 'gamesim-llm-'));
  const clock = { value: BASE };
  const host = createHostPort({ workspace: dir, now: () => clock.value, log: () => {} });
  return { dir, host, clock, engine: createEngine(host), cleanup: () => rm(dir, { recursive: true, force: true }) };
}

const lastStrategy = (agent) => agent.strategies[agent.strategies.length - 1];
// 轮次在事件信封上，不在 payload 里；漏带 round 会让「按轮过滤」变成空数组而假通过。
const intentsOf = (events) =>
  events.filter((event) => event.type === 'agent.intent').map((event) => ({ ...event.payload, round: event.round }));

test('正常流式：全轮走 llm，延迟与通道落进事件和 CSV', async () => {
  const env = await makeEnv();
  try {
    const intent = async ({ agent }) => {
      env.clock.value += 120;
      return { ok: true, strategy: lastStrategy(agent), confidence: 0.8 };
    };
    const result = await env.engine.run(createScenario('governance', {}, 5), { seed: 5, runId: 'llm-ok', channel: 'llm', intent });
    assert.equal(result.channel, 'llm');
    assert.equal(result.degradedIntents, 0);
    assert.equal(result.degradedRounds.length, 0);
    assert.equal(result.avgLatencyMs, 120);
    assert.equal(result.maxLatencyMs, 120);
    const payloads = intentsOf(await env.host.artifacts.readEvents('llm-ok'));
    assert.ok(payloads.every((item) => item.engine === 'llm' && item.channel === 'llm'));
    assert.ok(payloads.every((item) => item.degraded === false && item.latencyMs === 120));
    const csv = await readFile(join(env.dir, '.game-sim', 'llm-ok', 'summary.csv'), 'utf8');
    const rows = csv.trim().split(String.fromCharCode(10)).slice(1);
    assert.ok(rows.every((row) => row.split(',')[3] === 'llm' && row.split(',')[10] === '120'));
  } finally {
    await env.cleanup();
  }
});

test('单次 8s 硬超时：不阻塞整局，首轮回落均匀分布、之后沿用上一轮', async () => {
  const env = await makeEnv();
  try {
    const intent = () => new Promise(() => {});
    const result = await env.engine.run(createScenario('governance', {}, 5), {
      seed: 5,
      runId: 'llm-timeout',
      channel: 'llm',
      intent,
      llmTimeoutMs: 20,
      maxRounds: 3,
    });
    assert.equal(result.rounds, 3);
    assert.ok(result.degradedIntents >= 4);
    assert.deepEqual(result.degradedRounds, [1, 2, 3]);
    const payloads = intentsOf(await env.host.artifacts.readEvents('llm-timeout'));
    const first = payloads.filter((item) => item.round === 1);
    assert.ok(first.every((item) => item.degradedReason === ERRORS.LLM_TIMEOUT));
    assert.ok(first.every((item) => item.fallback === 'uniform'));
    const later = payloads.filter((item) => item.round === 2);
    assert.ok(later.every((item) => item.fallback === 'previous'));
  } finally {
    await env.cleanup();
  }
});

test('修不回来的 JSON 只降级，不抛错也不重试', async () => {
  const env = await makeEnv();
  try {
    let calls = 0;
    const intent = async () => {
      calls += 1;
      return { ok: false, reason: ERRORS.LLM_BAD_JSON };
    };
    const result = await env.engine.run(createScenario('architecture', {}, 9), {
      seed: 9,
      runId: 'llm-badjson',
      channel: 'llm',
      intent,
      maxRounds: 2,
    });
    assert.equal(calls, result.degradedIntents);
    assert.equal(result.degradedIntents, 5 * result.rounds);
    const payloads = intentsOf(await env.host.artifacts.readEvents('llm-badjson'));
    assert.ok(payloads.every((item) => item.degraded === true && item.degradedReason === ERRORS.LLM_BAD_JSON));
    const csv = await readFile(join(env.dir, '.game-sim', 'llm-badjson', 'summary.csv'), 'utf8');
    const rows = csv.trim().split(String.fromCharCode(10)).slice(1);
    assert.ok(rows.every((row) => row.split(',')[8] === '1'));
  } finally {
    await env.cleanup();
  }
});

test('全局 75s 熔断：超时后剩余轮次整局切回 solver', async () => {
  const env = await makeEnv();
  try {
    let calls = 0;
    const intent = async ({ agent }) => {
      calls += 1;
      env.clock.value += 40000;
      return { ok: true, strategy: lastStrategy(agent) };
    };
    const result = await env.engine.run(createScenario('governance', {}, 5), { seed: 5, runId: 'llm-breaker', channel: 'llm', intent, maxRounds: 4 });
    assert.equal(result.breakerAtRound, 1);
    assert.ok(calls <= 3, '熔断后不应继续调模型，实际调用 ' + calls);
    assert.ok(result.elapsedMs > 75000);
    const payloads = intentsOf(await env.host.artifacts.readEvents('llm-breaker'));
    const tripped = payloads.filter((item) => item.degradedReason === ERRORS.LLM_BREAKER);
    assert.ok(tripped.length > 0);
    assert.ok(tripped.every((item) => item.engine === 'solver' && item.degraded === true));
    const late = payloads.filter((item) => item.round > 1);
    assert.ok(late.every((item) => item.engine === 'solver' && item.degradedReason === ERRORS.LLM_BREAKER));
  } finally {
    await env.cleanup();
  }
});

test('mixed 混排：一半角色走 llm，一半走 solver，同一局的 trace 能看出分野', async () => {
  const env = await makeEnv();
  try {
    const intent = async ({ agent }) => ({ ok: true, strategy: lastStrategy(agent) });
    const result = await env.engine.run(createScenario('governance', {}, 5), { seed: 5, runId: 'llm-mixed', channel: 'mixed', intent });
    assert.equal(result.channel, 'mixed');
    assert.equal(result.degradedIntents, 0);
    const payloads = intentsOf(await env.host.artifacts.readEvents('llm-mixed'));
    for (const round of [1, 2, 3]) {
      const inRound = payloads.filter((item) => item.round === round);
      assert.equal(inRound.filter((item) => item.engine === 'llm').length, 2);
      assert.equal(inRound.filter((item) => item.engine === 'solver').length, 2);
    }
  } finally {
    await env.cleanup();
  }
});

test('solver 通道保持原样：零延迟、零降级、无模型调用', async () => {
  const env = await makeEnv();
  try {
    let calls = 0;
    const intent = async () => {
      calls += 1;
      return { ok: true, strategy: '0' };
    };
    const result = await env.engine.run(createScenario('governance', {}, 5), { seed: 5, runId: 'solver-plain', channel: 'solver', intent });
    assert.equal(calls, 0);
    assert.equal(result.channel, 'solver');
    assert.equal(result.degradedIntents, 0);
    assert.equal(result.avgLatencyMs, 0);
    const payloads = intentsOf(await env.host.artifacts.readEvents('solver-plain'));
    assert.ok(payloads.every((item) => item.engine === 'solver' && item.latencyMs === 0));
  } finally {
    await env.cleanup();
  }
});
