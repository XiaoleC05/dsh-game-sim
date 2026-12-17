import { test } from 'node:test';
import assert from 'node:assert/strict';

import { preclean, stripThinking, stripFences, estimateTokens } from '../src/cascade/gateway/clean.js';
import { parseEnvelope } from '../src/cascade/gateway/envelope.js';
import { createGateway, classifyError } from '../src/cascade/gateway/client.js';
import { createBudget } from '../src/cascade/gateway/budget.js';
import { createSimPort, createRelayPort, createDshPort, pickPort } from '../src/cascade/gateway/ports.js';
import { LIMITS, VERDICT } from '../src/cascade/shared/constants.js';

/** 可控 port：按脚本逐次给出响应或抛错。 */
function scriptedPort(script) {
  let index = 0;
  return {
    id: 'scripted',
    label: '脚本通道',
    async *stream() {
      const step = script[Math.min(index, script.length - 1)];
      index += 1;
      if (typeof step === 'function') {
        const value = await step();
        yield { delta: value };
        return;
      }
      if (step instanceof Error) throw step;
      if (step && typeof step === 'object' && step.error) {
        const error = new Error(step.error.message ?? 'error');
        if (step.error.status) error.status = step.error.status;
        throw error;
      }
      if (step && typeof step === 'object' && step.hang) {
        // 挂住足够久让调用方超时；定时器要留在事件循环里，否则 CI 上进程会提前退出。
        await new Promise((resolve) => {
          setTimeout(resolve, 400);
        });
        return;
      }
      yield { delta: String(step) };
    },
  };
}

const GOOD = JSON.stringify({ status: 'PASS', issues: [], body: '可以' });

test('clean: 删除 think 片段与围栏，未闭合标签整段丢弃', () => {
  assert.equal(stripThinking('前<think>想半天</think>后'), '前后');
  assert.equal(stripThinking('正常<think>没闭合'), '正常');
  assert.equal(stripThinking('<analysis>a</analysis>x'), 'x');
  const fenced = stripFences('说明\n```json\n{"a":1}\n```\n尾部');
  assert.equal(fenced.fenced, true);
  assert.equal(fenced.text, '{"a":1}');
  const plain = stripFences('没有围栏');
  assert.equal(plain.fenced, false);
  assert.equal(plain.text, '没有围栏');
  const cleaned = preclean('<think>x</think>\n```json\n{"status":"PASS"}\n```');
  // 先摘围栏再删思考片段：think 在围栏外，被围栏裁掉了，因此只有一步。
  assert.deepEqual(cleaned.steps, ['fence:strip']);
  assert.equal(cleaned.text, '{"status":"PASS"}');
});

test('clean: Token 估算对中文与英文都给正数', () => {
  assert.equal(estimateTokens(''), 0);
  assert.ok(estimateTokens('中文一句') > 0);
  assert.ok(estimateTokens('hello world') > 0);
});

test('envelope: JSON 直出与嵌入 JSON 都能解析', () => {
  const direct = parseEnvelope('{"status":"DISAGREE","issues":[{"target":"缺容量评估","suggestion":"补压测"}],"body":"不同意"}');
  assert.equal(direct.ok, true);
  assert.equal(direct.envelope.status, VERDICT.DISAGREE);
  assert.equal(direct.envelope.issues.length, 1);
  assert.equal(direct.envelope.issues[0].target, '缺容量评估');
  assert.equal(direct.strategy, 'json');

  const embedded = parseEnvelope('先说两句\n{"status":"PASS","issues":[],"body":"行"}\n结束');
  assert.equal(embedded.ok, true);
  assert.equal(embedded.strategy, 'json-embedded');
  assert.equal(embedded.envelope.body, '行');
});

test('envelope: core 字段只在 JSON 里可取，动作字段被归一', () => {
  const parsed = parseEnvelope(JSON.stringify({ status: 'PASS', issues: [], core: '核心方案', body: '全文', action: 'rerun' }));
  assert.equal(parsed.envelope.core, '核心方案');
  assert.equal(parsed.envelope.action, 'rerun');
});

test('envelope: 显式标记兜底，正文随便出现 PASS 不算数', () => {
  const markers = parseEnvelope('status: DISAGREE\nissues:\n- 缺少回滚路径\nbody: 需要补充');
  assert.equal(markers.ok, true);
  assert.equal(markers.envelope.status, VERDICT.DISAGREE);
  assert.equal(markers.envelope.issues.length, 1);

  const noisy = parseEnvelope('我觉得这个方案 PASS 的可能性很大，但作者没说清风险。');
  assert.equal(noisy.ok, false);
  assert.equal(noisy.reason, 'no-envelope');
});

test('envelope: 空文本与非法 status 都判为失败', () => {
  assert.equal(parseEnvelope('').ok, false);
  assert.equal(parseEnvelope('   ').ok, false);
  assert.equal(parseEnvelope('{"status":"MAYBE","body":"x"}').ok, false);
  assert.equal(parseEnvelope('{"body":"没有 status"}').ok, false);
});

test('envelope: issues 支持字符串数组并去重', () => {
  const parsed = parseEnvelope(JSON.stringify({ status: 'DISAGREE', issues: ['缺压测', '缺压测', '缺回滚'], body: 'x' }));
  assert.equal(parsed.envelope.issues.length, 2);
  assert.equal(parsed.envelope.issues[0].target, '缺压测');
});

test('budget: 记账与警戒线', () => {
  const budget = createBudget({ limit: 100 });
  assert.equal(budget.canStart(), true);
  budget.charge('M1', 60);
  assert.equal(budget.remaining, 40);
  assert.equal(budget.canStart(), true);
  budget.charge('M2', 50);
  assert.equal(budget.exceeded, true);
  assert.equal(budget.canStart(), false);
  const snapshot = budget.snapshot();
  assert.equal(snapshot.usedTokens, 110);
  assert.equal(snapshot.perNode.length, 2);
});

test('gateway: 一次成功调用返回信封、Token 与耗时', async () => {
  const gateway = createGateway({ port: scriptedPort([GOOD]), nodeTimeoutMs: 2_000 });
  const result = await gateway.call({ nodeId: 'M1', modelId: 'm', messages: [{ role: 'user', content: '问题' }] });
  assert.equal(result.ok, true);
  assert.equal(result.envelope.status, VERDICT.PASS);
  assert.equal(result.usedModelId, 'm');
  assert.ok(result.tokens.total > 0);
  assert.equal(result.attempts.length, 1);
  assert.equal(result.failure, null);
});

test('gateway: 429 在时限内指数退避后成功，不切备选', async () => {
  const port = scriptedPort([{ error: { status: 429, message: 'rate limit' } }, GOOD]);
  const gateway = createGateway({ port, nodeTimeoutMs: 3_000, rateLimitBackoffMs: [10, 20] });
  const result = await gateway.call({ nodeId: 'M2', modelId: 'm', messages: [{ role: 'user', content: 'q' }] });
  assert.equal(result.ok, true);
  assert.equal(result.attempts.length, 2);
  assert.equal(result.attempts[0].httpStatus, 429);
  assert.equal(result.viaFallback, undefined);
});

test('gateway: 主模型失败切备选模型，备选成功即返回', async () => {
  const port = scriptedPort([{ error: { status: 500, message: 'boom' } }, GOOD]);
  const gateway = createGateway({ port, nodeTimeoutMs: 2_000 });
  const result = await gateway.call({ nodeId: 'M3', modelId: 'primary', fallbackModelId: 'backup', messages: [{ role: 'user', content: 'q' }] });
  assert.equal(result.ok, true);
  assert.equal(result.usedModelId, 'backup');
  assert.equal(result.viaFallback, true);
  assert.equal(result.attempts.length, 2);
});

test('gateway: 格式失败进入重试，重试仍不合格则标记失败而不是 PASS', async () => {
  const port = scriptedPort(['这不是信封', '也不是信封']);
  const gateway = createGateway({ port, nodeTimeoutMs: 2_000, maxFormatRetry: 1 });
  const result = await gateway.call({ nodeId: 'M2', modelId: 'm', messages: [{ role: 'user', content: 'q' }] });
  assert.equal(result.ok, false);
  assert.equal(result.envelope, null);
  assert.equal(result.failure.code, 'FORMAT');
  assert.equal(result.attempts.length, 2);
});

test('gateway: 首次格式失败但重试合格时算成功', async () => {
  const port = scriptedPort(['坏输出', GOOD]);
  const gateway = createGateway({ port, nodeTimeoutMs: 2_000, maxFormatRetry: 1 });
  const result = await gateway.call({ nodeId: 'M2', modelId: 'm', messages: [{ role: 'user', content: 'q' }] });
  assert.equal(result.ok, true);
  assert.equal(result.attempts.length, 2);
});

test('gateway: 超时与主备同时失败都返回失败，failure 有码', async () => {
  const port = scriptedPort([{ hang: true }, { error: { status: 503, message: 'down' } }]);
  const gateway = createGateway({ port, nodeTimeoutMs: 150 });
  const result = await gateway.call({ nodeId: 'M2', modelId: 'a', fallbackModelId: 'b', messages: [{ role: 'user', content: 'q' }] });
  assert.equal(result.ok, false);
  assert.equal(result.failure.code, 'PROVIDER_ERROR');
  assert.ok(result.attempts.length >= 2);
});

test('gateway: classifyError 区分限流与超时', () => {
  assert.equal(classifyError({ status: 429 }).code, 'RATE_LIMIT');
  assert.equal(classifyError(Object.assign(new Error('TIMEOUT'), { code: 'TIMEOUT' })).code, 'TIMEOUT');
  assert.equal(classifyError(new Error('boom')).code, 'PROVIDER_ERROR');
});

test('ports: 离线模拟按角色吐合法信封', async () => {
  const question = '要不要拆微服务';
  const annotations = {
    [question.slice(0, 60)]: {
      defects: [{ id: 'd1', keyword: '压测', hint: '缺少容量压测' }],
      claims: [{ id: 'c1', text: '可省 70% 成本' }],
    },
  };
  const port = createSimPort({ annotations });
  const collect = async (messages) => {
    const rows = [];
    for await (const chunk of port.stream({ messages })) rows.push(chunk.delta);
    return rows.join('');
  };
  const proposer = await collect([{ role: 'user', content: '[[ROLE:PROPOSER]]\n[[QUESTION]]\n' + question + '\n[[/QUESTION]]' }]);
  const parsedProposer = parseEnvelope(proposer);
  assert.equal(parsedProposer.ok, true);
  assert.equal(parsedProposer.envelope.status, VERDICT.PASS);
  assert.ok(parsedProposer.envelope.body.includes('方案'));

  const judge = await collect([
    { role: 'user', content: '[[ROLE:JUDGE]]\n[[QUESTION]]\n' + question + '\n[[/QUESTION]]\n[[PLAN]]\n核心\n[[/PLAN]]\n[[DISPUTES]]\n- [M2] 缺少容量压测\n[[/DISPUTES]]' },
  ]);
  const parsedJudge = parseEnvelope(judge);
  assert.equal(parsedJudge.ok, true);
  assert.ok(parsedJudge.envelope.body.includes('采纳'));
});

test('ports: 真实通道缺失默认严格，只有显式 sim 或 auto+allowSimFallback 才用模拟', () => {
  const relay = createRelayPort({ baseUrl: '', apiKey: '' });
  assert.equal(relay.available, false);
  const picked = pickPort({ config: { channel: 'auto' }, env: {} });
  assert.equal(picked.mode, 'unavailable');
  assert.equal(picked.port, null);
  assert.equal(picked.code, 'CHANNEL_UNAVAILABLE');
  assert.match(picked.reason, /没有可用真实通道/);
  const forced = pickPort({ config: { channel: 'relay', relayBaseUrl: '', relayApiKey: '' }, env: {} });
  assert.equal(forced.mode, 'unavailable');
  assert.equal(forced.port, null);
  assert.equal(forced.code, 'CHANNEL_UNAVAILABLE');
  const forcedFallback = pickPort({ config: { channel: 'relay', relayBaseUrl: '', relayApiKey: '', allowSimFallback: true }, env: {} });
  assert.equal(forcedFallback.mode, 'unavailable', '显式真实通道不接受 allowSimFallback');
  const explicitSim = pickPort({ config: { channel: 'sim' }, env: {} });
  assert.equal(explicitSim.mode, 'sim');
  assert.ok(explicitSim.port);
  assert.equal(explicitSim.fallback, false);
  const autoFallback = pickPort({ config: { channel: 'auto', allowSimFallback: true }, env: {} });
  assert.equal(autoFallback.mode, 'sim');
  assert.equal(autoFallback.fallback, true);
  assert.match(autoFallback.reason, /allowSimFallback/);
  assert.ok(autoFallback.port);
  const invalid = pickPort({ config: { channel: 'mystery' }, env: {} });
  assert.equal(invalid.mode, 'unavailable');
  assert.equal(invalid.code, 'CHANNEL_INVALID');
  assert.equal(invalid.requested, 'mystery');
});

test('ports: 中转站有配置时被选中，宿主 llm 可用时也能选中', () => {
  const withRelay = pickPort({ config: { channel: 'auto', relayBaseUrl: 'http://127.0.0.1:9', relayApiKey: 'k' } });
  assert.equal(withRelay.mode, 'relay');
  const fakeCtx = { get: (name) => (name === 'llm' ? { stream: async function* () {} } : null) };
  const withDsh = pickPort({ ctx: fakeCtx, config: { channel: 'auto' } });
  assert.equal(withDsh.mode, 'dsh');
  const missingDsh = pickPort({ ctx: null, config: { channel: 'dsh' }, env: {} });
  assert.equal(missingDsh.mode, 'unavailable');
  assert.equal(missingDsh.code, 'CHANNEL_UNAVAILABLE');
  const dshPort = createDshPort({ ctx: {} });
  assert.equal(dshPort.available, false);
});

test('ports: 中转站 fetch 打桩可解析 SSE 增量并向上抛 429', async () => {
  const encoder = new TextEncoder();
  const fetchImpl = async () => ({
    ok: true,
    body: (async function* () {
      yield encoder.encode('data: {"choices":[{"delta":{"content":"你"}}]}\n\n');
      yield encoder.encode('data: {"choices":[{"delta":{"content":"好"}}]}\n\n');
      yield encoder.encode('data: [DONE]\n\n');
    })(),
  });
  const port = createRelayPort({ baseUrl: 'http://x', apiKey: 'k', fetchImpl });
  const rows = [];
  for await (const chunk of port.stream({ model: 'm', messages: [] })) rows.push(chunk.delta);
  assert.equal(rows.join(''), '你好');

  const failing = createRelayPort({
    baseUrl: 'http://x',
    apiKey: 'k',
    fetchImpl: async () => ({ ok: false, status: 429, text: async () => 'slow down' }),
  });
  await assert.rejects(
    async () => {
      for await (const _ of failing.stream({ model: 'm', messages: [] })) {
        // 不会走到
      }
    },
    (error) => error.status === 429,
  );
});

test('gateway: 默认节点时限是 60 秒', () => {
  const gateway = createGateway({ port: scriptedPort([GOOD]) });
  assert.equal(gateway.nodeTimeoutMs, LIMITS.NODE_TIMEOUT_MS);
  assert.equal(LIMITS.NODE_TIMEOUT_MS, 60_000);
});
