/**
 * Token 口径与多协议：实测 usage 优先、Anthropic 原生解析、评测队列跨厂商发现。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { estimateTokens, tokensFromUsage } from '../src/cascade/gateway/clean.js';
import { createGateway } from '../src/cascade/gateway/client.js';
import { createRelayPort, createAnthropicPort, pickPort } from '../src/cascade/gateway/ports.js';
import { pickCrossVendorQueue, DEFAULT_POOL } from '../src/cascade/pool.js';
import { createEvalHarness } from '../src/cascade/eval/harness.js';
import { tokenBasis, buildReport } from '../src/cascade/compose.js';

const GOOD = JSON.stringify({ status: 'PASS', issues: [], body: '可以' });

/** 假 fetch：把若干行当成 SSE 流逐行吐出。 */
function sseFetch(lines, { ok = true, status = 200, requests = [] } = {}) {
  return async (url, init) => {
    requests.push({ url, init });
    return {
      ok,
      status,
      body: ok
        ? (async function* () {
            for (const line of lines) yield new TextEncoder().encode(line + '\n');
          })()
        : null,
      text: async () => lines.join('\n'),
      json: async () => JSON.parse(lines.join('')),
    };
  };
}

async function collect(port, model = 'p/m') {
  const out = { text: '', usage: null };
  for await (const chunk of port.stream({ model, messages: [{ role: 'user', content: '问' }] })) {
    if (typeof chunk.delta === 'string') out.text += chunk.delta;
    if (chunk.usage) out.usage = chunk.usage;
  }
  return out;
}

// ---- usage 归一 ----

test('usage: OpenAI / Anthropic / 驼峰三种字段都能归一，认不出返回 null', () => {
  assert.deepEqual(tokensFromUsage({ prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }), { input: 100, output: 20, total: 120 });
  assert.deepEqual(tokensFromUsage({ input_tokens: 7, output_tokens: 3 }), { input: 7, output: 3, total: 10 });
  assert.deepEqual(tokensFromUsage({ inputTokens: 5, outputTokens: 5, totalTokens: 10 }), { input: 5, output: 5, total: 10 });
  // 只给 total 也认，input/output 记 0。
  assert.deepEqual(tokensFromUsage({ total_tokens: 42 }), { input: 0, output: 0, total: 42 });
  assert.equal(tokensFromUsage(null), null);
  assert.equal(tokensFromUsage({}), null);
  assert.equal(tokensFromUsage({ prompt_tokens: 0, completion_tokens: 0 }), null);
  assert.equal(tokensFromUsage({ foo: 'bar' }), null);
});

// ---- relay 实测 usage ----

test('relay: 开启 include_usage，末 chunk 的 usage 被采集并优先于估算', async () => {
  const requests = [];
  const half = Math.ceil(GOOD.length / 2);
  const fetchImpl = sseFetch([
    'data: ' + JSON.stringify({ choices: [{ delta: { content: GOOD.slice(0, half) } }] }),
    'data: ' + JSON.stringify({ choices: [{ delta: { content: GOOD.slice(half) } }] }),
    'data: ' + JSON.stringify({ choices: [], usage: { prompt_tokens: 321, completion_tokens: 45, total_tokens: 366 } }),
    'data: [DONE]',
  ], { requests });
  const port = createRelayPort({ baseUrl: 'http://relay.test/v1', apiKey: 'k', fetchImpl });
  const gateway = createGateway({ port, nodeTimeoutMs: 3_000 });
  const result = await gateway.call({ nodeId: 'M1', modelId: 'p/m', messages: [{ role: 'user', content: '问' }] });

  assert.equal(result.ok, true);
  assert.equal(result.tokenSource, 'usage');
  assert.deepEqual(result.tokens, { input: 321, output: 45, total: 366 });
  const body = JSON.parse(requests[0].init.body);
  assert.deepEqual(body.stream_options, { include_usage: true }, '必须显式要 usage，否则流式响应不带');
});

test('relay: 服务端不给 usage 时回落估算并标明口径', async () => {
  const fetchImpl = sseFetch(['data: ' + JSON.stringify({ choices: [{ delta: { content: GOOD } }] }), 'data: [DONE]']);
  const port = createRelayPort({ baseUrl: 'http://relay.test/v1', apiKey: 'k', fetchImpl });
  const gateway = createGateway({ port, nodeTimeoutMs: 3_000 });
  const result = await gateway.call({ nodeId: 'M1', modelId: 'p/m', messages: [{ role: 'user', content: '问' }] });
  assert.equal(result.ok, true);
  assert.equal(result.tokenSource, 'estimate');
  assert.ok(result.tokens.total > 0);
});

// ---- Anthropic 原生 ----

test('anthropic: 解析 content_block_delta 文本，合并 message_start 与 message_delta 的 usage', async () => {
  const requests = [];
  const half = Math.ceil(GOOD.length / 2);
  const fetchImpl = sseFetch([
    'event: message_start',
    'data: ' + JSON.stringify({ type: 'message_start', message: { usage: { input_tokens: 88, output_tokens: 1 } } }),
    'event: content_block_delta',
    'data: ' + JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: GOOD.slice(0, half) } }),
    'event: content_block_delta',
    'data: ' + JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: GOOD.slice(half) } }),
    'event: message_delta',
    'data: ' + JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 17 } }),
    'event: message_stop',
    'data: ' + JSON.stringify({ type: 'message_stop' }),
  ], { requests });
  const port = createAnthropicPort({ apiKey: 'sk-test', fetchImpl });
  assert.equal(port.available, true);
  const out = await collect(port, 'anthropic/claude-opus-5-5');
  assert.equal(out.text, GOOD);
  assert.deepEqual(out.usage, { input_tokens: 88, output_tokens: 17 });

  const init = requests[0].init;
  assert.equal(requests[0].url, 'https://api.anthropic.com/v1/messages');
  assert.equal(init.headers['x-api-key'], 'sk-test');
  assert.equal(init.headers['anthropic-version'], '2023-06-01');
  const body = JSON.parse(init.body);
  assert.equal(body.model, 'claude-opus-5-5', 'provider 前缀要剥掉');
  assert.equal(body.stream, true);

  const gateway = createGateway({ port, nodeTimeoutMs: 3_000 });
  const result = await gateway.call({ nodeId: 'M1', modelId: 'anthropic/claude-opus-5-5', messages: [{ role: 'user', content: '问' }] });
  assert.equal(result.ok, true);
  assert.equal(result.tokenSource, 'usage');
  assert.deepEqual(result.tokens, { input: 88, output: 17, total: 105 });
});

test('anthropic: 自定义 baseUrl 生效，HTTP 429 带 status 交给网关退避', async () => {
  const port = createAnthropicPort({
    baseUrl: 'http://anthropic.test/',
    apiKey: 'k',
    fetchImpl: sseFetch(['too many requests'], { ok: false, status: 429 }),
  });
  await assert.rejects(
    () => collect(port),
    (error) => {
      assert.equal(error.status, 429);
      return true;
    },
  );
  const requests = [];
  const okPort = createAnthropicPort({ baseUrl: 'http://anthropic.test/', apiKey: 'k', fetchImpl: sseFetch(['data: ' + JSON.stringify({ type: 'message_stop' })], { requests }) });
  await collect(okPort);
  assert.equal(requests[0].url, 'http://anthropic.test/v1/messages', '末尾斜杠不能拼出双斜杠');
});

test('anthropic: 流内 error 事件按限流归类；未配 Key 时不可用', async () => {
  const port = createAnthropicPort({
    apiKey: 'k',
    fetchImpl: sseFetch(['data: ' + JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: 'slow down' } })]),
  });
  await assert.rejects(() => collect(port), (error) => {
    assert.equal(error.status, 429);
    return true;
  });
  assert.equal(createAnthropicPort({ apiKey: '' }).available, false);
});

test('ports: Anthropic 有 Key 时被选中，显式真实通道缺 Key 拒绝回落', () => {
  const picked = pickPort({ config: { channel: 'auto', anthropicApiKey: 'k' }, env: {} });
  assert.equal(picked.mode, 'anthropic');
  const forced = pickPort({ config: { channel: 'anthropic', anthropicApiKey: 'k' }, env: {} });
  assert.equal(forced.mode, 'anthropic');
  const missing = pickPort({ config: { channel: 'anthropic' }, env: {} });
  assert.equal(missing.mode, 'unavailable');
  assert.equal(missing.port, null);
  assert.equal(missing.code, 'CHANNEL_UNAVAILABLE');
  assert.match(missing.reason, /不回落/);
  // 中转站优先级高于 Anthropic。
  const both = pickPort({ config: { channel: 'auto', relayBaseUrl: 'http://r/v1', relayApiKey: 'k', anthropicApiKey: 'k' }, env: {} });
  assert.equal(both.mode, 'relay');
});

// ---- 评测队列发现 ----

test('pool: 跨厂商挑队列，先每家轮一个，不重复且长度合法', () => {
  const pool = [
    { modelId: 'a/m1', vendor: 'a' },
    { modelId: 'a/m2', vendor: 'a' },
    { modelId: 'b/m1', vendor: 'b' },
    { modelId: 'c/m1', vendor: 'c' },
  ];
  const queue = pickCrossVendorQueue(pool, 4);
  assert.equal(queue.length, 4);
  assert.deepEqual(queue.map((node) => node.modelId), ['a/m1', 'b/m1', 'c/m1', 'a/m2']);
  assert.equal(new Set(queue.map((node) => node.modelId)).size, 4);
  assert.deepEqual(queue.map((node) => node.role), ['proposer', 'reviewer', 'reviewer', 'judge']);
  // 池子不够跨厂商时按顺序补齐，长度仍合法。
  const thin = pickCrossVendorQueue([{ modelId: 'a/m1', vendor: 'a' }, { modelId: 'a/m2', vendor: 'a' }, { modelId: 'a/m3', vendor: 'a' }], 4);
  assert.equal(thin.length, 3);
  assert.equal(pickCrossVendorQueue([], 4).length, 0);
});

test('eval: 队列取自传入的池并标 queueSource=host，不传池才回落兜底表', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-eval-pool-'));
  const pool = [
    { modelId: 'x/one', vendor: 'x' },
    { modelId: 'y/two', vendor: 'y' },
    { modelId: 'z/three', vendor: 'z' },
    { modelId: 'w/four', vendor: 'w' },
  ];
  const harness = createEvalHarness({ workspace, pool, config: { channel: 'sim' } });
  assert.equal(harness.queueSource, 'host');
  assert.deepEqual(harness.queue.map((node) => node.modelId), ['x/one', 'y/two', 'z/three', 'w/four']);

  const fallback = createEvalHarness({ workspace, config: { channel: 'sim' } });
  assert.equal(fallback.queueSource, 'default');
  assert.deepEqual(fallback.queue.map((node) => node.modelId), pickCrossVendorQueue(DEFAULT_POOL, 4).map((node) => node.modelId));

  const result = await harness.run({ caseIds: ['arch-01'], groups: ['A'], ablation: false });
  assert.equal(result.config.queueSource, 'host');
  assert.equal(result.config.channel, 'sim');
});

// ---- 口径标注 ----

test('report: Token 口径写进报告，实测/估算/混合分得清', () => {
  const usageNodes = [{ status: 'pass', tokenSource: 'usage' }, { status: 'disagree', tokenSource: 'usage' }];
  const estimateNodes = [{ status: 'pass', tokenSource: 'estimate' }];
  const mixed = [{ status: 'pass', tokenSource: 'usage' }, { status: 'pass', tokenSource: 'estimate' }];
  assert.equal(tokenBasis(usageNodes).kind, 'usage');
  assert.equal(tokenBasis(estimateNodes).kind, 'estimate');
  assert.equal(tokenBasis(mixed).kind, 'mixed');
  assert.equal(tokenBasis([]).kind, 'none');
  // 跳过与失败节点不算进口径分母。
  assert.equal(tokenBasis([{ status: 'skipped' }, { status: 'failed' }]).kind, 'none');

  const round = {
    roundId: 'r1', nodes: estimateNodes, metrics: {}, budget: { usedTokens: 10, limit: 100 },
    final: { body: '正文', source: 'M1' }, evidence: { issues: [] }, diffs: {},
  };
  const task = { id: 't', title: '标题', question: '问题', constraints: [], queue: [{ nodeId: 'M1' }] };
  const text = buildReport(round, task, {});
  assert.match(text, /Token 口径：全部节点按字符估算/);
  assert.ok(estimateTokens('中文四个字的句子') > 0);
});
