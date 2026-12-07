import test from 'node:test';
import assert from 'node:assert/strict';
import { detectRoute, repairJson, coerceStrategy, createLlmChannel, buildPrompt } from '../src/adapter/llm.js';
import { ERRORS } from '../src/shared/constants.js';
import { createScenario } from '../src/kernel/index.js';

const scenario = createScenario('governance', {}, 5);
const agent = scenario.agents[0];

test('没有 Key 也没有 host 端口时老实回 solver', () => {
  const route = detectRoute({ env: {} });
  assert.equal(route.engine, 'solver');
  assert.equal(route.via, 'none');
  assert.equal(detectRoute({ env: { GAMESIM_LLM_API_KEY: 'k' } }).via, 'http');
  assert.equal(detectRoute({ host: { llm: { stream: () => {} } }, env: {} }).via, 'host');
});

test('本地 JSON 修复：围栏、散文、单引号、尾逗号、裸键', () => {
  assert.deepEqual(repairJson('{"strategy":"0"}'), { strategy: '0' });
  assert.deepEqual(repairJson('```json\n{"strategy":"25"}\n```'), { strategy: '25' });
  assert.deepEqual(repairJson('好的，我的选择是 {"strategy": "50",} 谢谢'), { strategy: '50' });
  assert.deepEqual(repairJson("{'strategy':'100'}"), { strategy: '100' });
  assert.deepEqual(repairJson('{strategy:"0",confidence:0.6}'), { strategy: '0', confidence: 0.6 });
  assert.equal(repairJson('完全不是 JSON'), null);
  assert.equal(repairJson('{"strategy":"0"'), null);
});

test('策略必须命中场景列表', () => {
  assert.equal(coerceStrategy({ strategy: '25' }, agent.strategies), '25');
  assert.equal(coerceStrategy({ strategy: ' 25 ' }, agent.strategies), '25');
  assert.equal(coerceStrategy({ strategy: '999' }, agent.strategies), null);
  assert.equal(coerceStrategy(null, agent.strategies), null);
});

test('提示词把场景、角色与候选策略都写进去', () => {
  const prompt = buildPrompt({ scenario, agent, round: 2, lastStrategies: { [agent.id]: '25' } });
  assert.match(prompt.system, /JSON/);
  assert.match(prompt.user, new RegExp(scenario.name));
  assert.match(prompt.user, new RegExp(agent.strategies[0]));
});

test('走 host.llm 流式正常返回策略', async () => {
  const host = {
    llm: {
      async *stream() {
        yield { delta: '{"strategy":"50",' };
        yield { delta: '"confidence":0.8}' };
      },
    },
  };
  const llm = createLlmChannel({ host, env: {} });
  assert.equal(llm.route.via, 'host');
  const answer = await llm.ask({ scenario, agent, round: 1, lastStrategies: {} });
  assert.equal(answer.ok, true);
  assert.equal(answer.strategy, '50');
  assert.equal(answer.confidence, 0.8);
});

test('走 OpenAI 兼容 HTTP，SSE 分片可拼接', async () => {
  const calls = [];
  const chunk = (content) => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + String.fromCharCode(10);
  const body = [chunk('{"strategy":'), chunk('"100"}'), 'data: [DONE]' + String.fromCharCode(10)].join('');
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    const stream = (async function* () {
      for (const part of body.match(/[\s\S]{1,12}/g)) yield new TextEncoder().encode(part);
    })();
    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  const llm = createLlmChannel({ env: { GAMESIM_LLM_API_KEY: 'k', GAMESIM_LLM_BASE_URL: 'http://127.0.0.1:1/v1' }, fetchImpl });
  const answer = await llm.ask({ scenario, agent, round: 1, lastStrategies: {} });
  assert.equal(answer.ok, true, answer.reason ?? '');
  assert.equal(answer.strategy, '100');
  assert.match(calls[0].url, /chat\/completions$/);
  assert.match(calls[0].init.headers.authorization, /^Bearer /);
});
test('超时只回原因，不做阻塞式重试', async () => {
  let attempts = 0;
  const fetchImpl = () => {
    attempts += 1;
    return new Promise(() => {});
  };
  const llm = createLlmChannel({ env: { GAMESIM_LLM_API_KEY: 'k' }, fetchImpl, timeoutMs: 30 });
  const started = Date.now();
  const answer = await llm.ask({ scenario, agent, round: 1, lastStrategies: {} });
  assert.equal(answer.ok, false);
  assert.equal(answer.reason, ERRORS.LLM_TIMEOUT);
  assert.equal(attempts, 1);
  assert.ok(Date.now() - started < 2000);
});

test('坏 JSON 走本地修复，修不回来就明确报错', async () => {
  const bad = createLlmChannel({
    env: { GAMESIM_LLM_API_KEY: 'k' },
    fetchImpl: async () => new Response('data: {"choices":[{"delta":{"content":"我选 25"}}]}' + String.fromCharCode(10), {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
    }),
  });
  const answer = await bad.ask({ scenario, agent, round: 1, lastStrategies: {} });
  assert.equal(answer.ok, false);
  assert.equal(answer.reason, ERRORS.LLM_BAD_JSON);
});

test('没有通道时 ask 直接说明不可用', async () => {
  const llm = createLlmChannel({ env: {} });
  const answer = await llm.ask({ scenario, agent, round: 1, lastStrategies: {} });
  assert.equal(answer.ok, false);
  assert.equal(answer.reason, ERRORS.LLM_UNAVAILABLE);
});