#!/usr/bin/env node
// 模型通道验收：本机 SSE 桩服务 + 真实 fetch 路径，量延迟、降级、熔断与混排。
// 全程离线，不需要任何 Key；退出码非 0 即验收失败。
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHostPort } from '../../src/adapter/hostPort.js';
import { createEngine } from '../../src/engine/index.js';
import { createLlmChannel } from '../../src/adapter/llm.js';
import { createScenario } from '../../src/kernel/index.js';
import { ERRORS } from '../../src/shared/constants.js';

const NL = String.fromCharCode(10);
const rows = [];
const check = (name, ok, detail = '') => {
  rows.push({ name, ok });
  console.log((ok ? '  ok  ' : ' FAIL ') + name + (detail ? '：' + detail : ''));
};

// 可编程的模型桩：mode 决定回什么，delay 决定多久回。
const control = { mode: 'ok', delay: 120, calls: 0 };
const stub = createServer((req, res) => {
  control.calls += 1;
  if (control.mode === 'hang') return;
  const text = control.mode === 'ok' ? '{"strategy":"100","confidence":0.8}' : '我选 100 吧';
  const send = () => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: text } }] }) + NL + NL);
    res.write('data: [DONE]' + NL + NL);
    res.end();
  };
  if (control.delay > 0) setTimeout(send, control.delay);
  else send();
});
await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve));
const baseUrl = 'http://127.0.0.1:' + stub.address().port + '/v1';

const workdir = await mkdtemp(join(tmpdir(), 'gamesim-llm-accept-'));
const host = createHostPort({ workspace: workdir, log: () => {} });
const engine = createEngine(host);
const env = { GAMESIM_LLM_API_KEY: 'stub-key', GAMESIM_LLM_BASE_URL: baseUrl, GAMESIM_LLM_MODEL: 'stub-model' };
const llm = createLlmChannel({ host, env });

try {
  check('无 Key 时 route 落回 solver', createLlmChannel({ env: {} }).route.engine === 'solver');
  check('有 Key 时 route 走 http', llm.route.engine === 'llm' && llm.route.via === 'http', llm.model);

  control.mode = 'ok';
  control.delay = 120;
  control.calls = 0;
  const scenario = createScenario('governance', {}, 7);
  const normal = await engine.run(scenario, {
    seed: 7,
    runId: 'acc-llm-ok',
    channel: 'llm',
    intent: (payload) => llm.ask(payload),
    maxRounds: 8,
  });
  const perRound = normal.elapsedMs / Math.max(1, normal.rounds);
  check('真实 HTTP 路径跑通且无降级', normal.degradedIntents === 0 && normal.rounds >= 3, normal.rounds + ' 轮 / 调用 ' + control.calls + ' 次');
  check('AC3：4 角色 8 轮 ≤ 90s', normal.elapsedMs <= 90000 && perRound * 8 <= 90000, '实测 ' + normal.elapsedMs + ' ms，按每轮 ' + Math.round(perRound) + ' ms 推算 8 轮 ' + Math.round(perRound * 8) + ' ms');
  check('延迟确实被记录', normal.avgLatencyMs >= 100 && normal.maxLatencyMs >= 100, 'avg ' + normal.avgLatencyMs + ' / max ' + normal.maxLatencyMs + ' ms');

  control.mode = 'garbage';
  control.delay = 10;
  const bad = await engine.run(scenario, { seed: 7, runId: 'acc-llm-bad', channel: 'llm', intent: (payload) => llm.ask(payload), maxRounds: 3 });
  check('坏 JSON 全量降级且不中断', bad.degradedIntents === 4 * bad.rounds, '降级 ' + bad.degradedIntents + ' 次');
  check('降级原因写进结果', (await host.artifacts.readEvents('acc-llm-bad')).some((event) => event.type === 'agent.intent' && event.payload.degradedReason === ERRORS.LLM_BAD_JSON));

  control.mode = 'hang';
  control.delay = 0;
  const slow = createLlmChannel({ host, env, timeoutMs: 250 });
  const timeoutRun = await engine.run(scenario, { seed: 7, runId: 'acc-llm-timeout', channel: 'llm', intent: (payload) => slow.ask(payload), maxRounds: 2 });
  check('单次超时硬截断，整局仍跑完', timeoutRun.rounds === 2 && timeoutRun.degradedIntents === 4 * 2, timeoutRun.elapsedMs + ' ms');

  control.mode = 'ok';
  control.delay = 400;
  const breaker = await engine.run(scenario, { seed: 7, runId: 'acc-llm-breaker', channel: 'llm', intent: (payload) => llm.ask(payload), maxRounds: 8, breakerMs: 3000 });
  check('全局熔断在 75s 预算内触发并切回 solver', breaker.breakerAtRound !== null && breaker.elapsedMs <= 90000, '第 ' + breaker.breakerAtRound + ' 轮起熔断，总耗时 ' + breaker.elapsedMs + ' ms');

  control.mode = 'ok';
  control.delay = 5;
  const mixed = await engine.run(scenario, { seed: 7, runId: 'acc-llm-mixed', channel: 'mixed', intent: (payload) => llm.ask(payload), maxRounds: 3 });
  const mixedEvents = (await host.artifacts.readEvents('acc-llm-mixed')).filter((event) => event.type === 'agent.intent');
  const llmCount = mixedEvents.filter((event) => event.payload.engine === 'llm').length;
  const solverCount = mixedEvents.filter((event) => event.payload.engine === 'solver').length;
  check('混排同局内 llm 与 solver 并存', mixed.channel === 'mixed' && llmCount > 0 && solverCount > 0, llmCount + ' 次 llm / ' + solverCount + ' 次 solver');

  const csv = await host.artifacts.readCsv('acc-llm-mixed');
  const lines = csv.trim().split(NL);
  check(
    'CSV 逐行记录 engine/channel',
    lines[0].includes('engine,channel') && lines.some((line) => line.includes(',llm,llm,')) && lines.some((line) => line.includes(',solver,solver,')),
    lines[0],
  );
} finally {
  await new Promise((resolve) => stub.close(resolve));
  await rm(workdir, { recursive: true, force: true });
}

const failed = rows.filter((row) => !row.ok);
console.log('');
console.log('模型通道验收：' + rows.length + ' 项，通过 ' + (rows.length - failed.length) + ' 项');
if (failed.length > 0) {
  console.log('失败：' + failed.map((row) => row.name).join('、'));
  process.exit(1);
}
