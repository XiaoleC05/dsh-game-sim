import { test } from 'node:test';
import assert from 'node:assert/strict';

import { modelRef, splitModelRef, modelName, modelRoute, modelKey } from '../src/cascade/shared/model-ref.js';
import { DEFAULT_POOL, LINEUP_PRESETS, discoverPool, vendorOf, listPool } from '../src/cascade/pool.js';
import { createDshPort } from '../src/cascade/gateway/ports.js';

test('model-ref: provider/model 往返与拆分', () => {
  assert.equal(modelRef('claude-code', 'claude-opus-5-5'), 'claude-code/claude-opus-5-5');
  assert.equal(modelRef('', 'deepseek-flash'), 'deepseek-flash');
  assert.equal(modelRef('codex', ''), 'codex');

  const providers = ['claude-code', 'codex', 'deepseek-account'];
  assert.deepEqual(splitModelRef('claude-code/claude-opus-5-5', { providers }), {
    provider: 'claude-code',
    model: 'claude-opus-5-5',
    routed: true,
  });
  // 斜杠前缀不是已知路由时，整串都是模型名，不能猜。
  assert.deepEqual(splitModelRef('deepseek-ai/DeepSeek-V4.1-Flash', { providers }), {
    provider: '',
    model: 'deepseek-ai/DeepSeek-V4.1-Flash',
    routed: false,
  });
  // 不传名单时一律不拆，代价是必须配默认 provider。
  assert.equal(splitModelRef('codex/gpt-6.1-sol').routed, false);
  assert.deepEqual(splitModelRef('gpt-6.1-sol', { defaultProvider: 'codex' }), {
    provider: 'codex',
    model: 'gpt-6.1-sol',
    routed: false,
  });
  assert.deepEqual(splitModelRef('', { defaultProvider: 'codex' }), { provider: 'codex', model: '', routed: false });
});

test('model-ref: 展示与判重', () => {
  assert.equal(modelName('codex/gpt-6.1-sol'), 'gpt-6.1-sol');
  assert.equal(modelName('gpt-6.1-sol'), 'gpt-6.1-sol');
  assert.equal(modelName('deepseek-ai/DeepSeek-V4.1-Flash'), 'DeepSeek-V4.1-Flash');
  assert.equal(modelRoute('codex/gpt-6.1-sol'), 'codex');
  assert.equal(modelRoute('gpt-6.1-sol'), '');
  assert.equal(modelKey(' codex/gpt-6.1-sol '), 'codex/gpt-6.1-sol');
});

test('pool: 兜底池全是 provider/model 形式且厂商不单一', () => {
  const vendors = new Set();
  for (const item of DEFAULT_POOL) {
    const ref = splitModelRef(item.modelId, { providers: DEFAULT_POOL.map((row) => row.modelId.split('/')[0]) });
    assert.equal(ref.routed, true, item.modelId + ' 必须带 provider 路由');
    assert.ok(ref.model.length > 0, item.modelId + ' 模型名不能为空');
    vendors.add(item.vendor);
  }
  assert.ok(vendors.size >= 4, '兜底池至少要跨四家厂商，否则同族附和无从对照');
});

test('pool: 搭配预设引用的模型都在池里且互不重复', () => {
  const known = new Set(DEFAULT_POOL.map((item) => item.modelId));
  for (const preset of LINEUP_PRESETS) {
    assert.ok(preset.models.length >= 3 && preset.models.length <= 5, preset.id + ' 长度应为 3–5');
    assert.equal(new Set(preset.models).size, preset.models.length, preset.id + ' 内部不能重复');
    for (const modelId of preset.models) {
      assert.ok(known.has(modelId), preset.id + ' 引用了池外模型 ' + modelId);
    }
  }
});

test('pool: vendorOf 认池里的厂商，也认路由前缀', () => {
  assert.equal(vendorOf('codex/gpt-6.1-sol'), 'openai');
  assert.equal(vendorOf('some-route/some-model'), 'some-route');
  assert.equal(vendorOf('bare-model'), 'unknown');
});

test('pool: discoverPool 读宿主路由与模型，跳过坏的', async () => {
  const llm = {
    listProviders: () => [{ id: 'codex' }, { id: 'claude-code' }, { id: '' }, { name: 'grok-build' }],
    listModels: async (provider) => {
      if (provider === 'codex') return [{ id: 'gpt-6.1-sol', name: 'GPT 6.1 Sol' }, { id: 'gpt-6.2-astra' }];
      if (provider === 'claude-code') throw new Error('provider 挂了');
      return [{ id: 'grok-4.7', name: 'Grok 4.7' }];
    },
  };
  const rows = await discoverPool(llm);
  assert.deepEqual(rows.map((row) => row.modelId), ['codex/gpt-6.1-sol', 'codex/gpt-6.2-astra', 'grok-build/grok-4.7']);
  assert.equal(rows[0].label, 'GPT 6.1 Sol');
  assert.equal(rows[1].label, 'gpt-6.2-astra', '没有 name 时用 id 兜底');
  assert.equal(rows[0].vendor, 'codex');

  const limited = await discoverPool(llm, { max: 1 });
  assert.equal(limited.length, 1);
  const filtered = await discoverPool(llm, { include: ({ provider }) => provider === 'grok-build' });
  assert.deepEqual(filtered.map((row) => row.modelId), ['grok-build/grok-4.7']);
});

test('pool: discoverPool 对缺席或抛错的服务返回空数组', async () => {
  assert.deepEqual(await discoverPool(null), []);
  assert.deepEqual(await discoverPool({}), []);
  assert.deepEqual(await discoverPool({ listProviders: () => { throw new Error('没有 llm'); }, listModels: async () => [] }), []);
});

test('pool: listPool 合并自定义模型并按标识去重', () => {
  const rows = listPool([{ modelId: DEFAULT_POOL[0].modelId, label: '重复' }, { modelId: 'my-route/my-model', label: '自家模型' }, {}]);
  assert.equal(rows.length, DEFAULT_POOL.length + 1);
  assert.equal(rows.at(-1).modelId, 'my-route/my-model');
  assert.equal(rows.at(-1).vendor, 'custom');
});

function fakeLlm(ctxProviders, received) {
  return {
    get: () => ctxProviders.service,
    listProviders: () => [],
    listModels: async () => [],
  };
  void received;
}

test('dsh 通道：把 provider/model 拆开交给宿主，不再只传 model', async () => {
  const calls = [];
  const service = {
    async *stream(request) {
      calls.push({ provider: request.provider, model: request.model });
      yield { type: 'text-delta', text: '{"status":"PASS"' };
      yield { delta: ',"issues":[],"body":"ok"}' };
      yield { type: 'finish' };
    },
  };
  const ctx = { get: (name) => (name === 'llm' ? service : null) };
  const port = createDshPort({ ctx, providers: ['codex', 'claude-code'] });
  assert.equal(port.available, true);

  const chunks = [];
  for await (const chunk of port.stream({ model: 'claude-code/claude-opus-5-5', messages: [{ role: 'user', content: 'hi' }] })) {
    chunks.push(chunk.delta);
  }
  assert.deepEqual(calls, [{ provider: 'claude-code', model: 'claude-opus-5-5' }]);
  assert.equal(chunks.join(''), '{"status":"PASS","issues":[],"body":"ok"}');
});

test('dsh 通道：缺少 provider 路由时拒绝发请求，而不是发一个坏请求', async () => {
  let called = 0;
  const service = {
    async *stream() {
      called += 1;
      yield { type: 'finish' };
    },
  };
  const port = createDshPort({ ctx: { get: () => service }, providers: ['codex'] });
  await assert.rejects(async () => {
    for await (const _chunk of port.stream({ model: 'no-such-route/model-x' })) void _chunk;
  }, /缺少 provider 路由/);
  assert.equal(called, 0, '不该把没有路由的请求发出去');

  // 配了默认 provider 就能发。
  const withDefault = createDshPort({ ctx: { get: () => service }, providers: ['codex'], defaultProvider: 'codex' });
  for await (const _chunk of withDefault.stream({ model: 'gpt-6.1-sol' })) void _chunk;
  assert.equal(called, 1);
});

test('dsh 通道：provider 名单未就绪时向服务求证，仍未知才按首个斜杠拆分', async () => {
  const calls = [];
  let routes = [];
  const service = {
    listProviders: () => routes,
    async *stream(request) {
      calls.push({ provider: request.provider, model: request.model });
      yield { delta: 'ok' };
      yield { type: 'finish' };
    },
  };
  const port = createDshPort({ ctx: { get: () => service }, providers: () => [] });
  routes = [{ id: 'codex' }];
  for await (const _chunk of port.stream({ model: 'codex/gpt-6.1-sol', messages: [] })) void _chunk;
  assert.deepEqual(calls.at(-1), { provider: 'codex', model: 'gpt-6.1-sol' });

  routes = [];
  for await (const _chunk of port.stream({ model: 'late-route/model-x', messages: [] })) void _chunk;
  assert.deepEqual(calls.at(-1), { provider: 'late-route', model: 'model-x' }, '名单取不到时不能把整串模型名交给默认 provider');
  const bare = createDshPort({ ctx: { get: () => service }, providers: () => [] });
  await assert.rejects(async () => { for await (const _chunk of bare.stream({ model: 'gpt-6.1-sol' })) void _chunk; }, /缺少 provider 路由/);
});

test('dsh 通道：没有 llm 服务时 available=false', () => {
  const port = createDshPort({ ctx: { get: () => null } });
  assert.equal(port.available, false);
  void fakeLlm;
});
