import test from 'node:test';
import assert from 'node:assert/strict';
import { createDshLlm, chunkText } from '../src/adapter/dshLlm.js';

function fakeCtx(chunks) {
  const seen = [];
  return {
    seen,
    get(name) {
      if (name !== 'llm') return undefined;
      return {
        async *stream(options) {
          seen.push(options);
          for (const chunk of chunks) yield chunk;
        },
      };
    },
  };
}

test('chunk 归一化覆盖常见形态', () => {
  assert.equal(chunkText('abc'), 'abc');
  assert.equal(chunkText({ type: 'text-delta', text: 'x' }), 'x');
  assert.equal(chunkText({ delta: 'y' }), 'y');
  assert.equal(chunkText({ delta: { text: 'z' } }), 'z');
  assert.equal(chunkText({ content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] }), 'ab');
  assert.equal(chunkText({ type: 'finish' }), '');
  assert.equal(chunkText(null), '');
});

test('没有 llm 服务时 available=false 且流会报错', async () => {
  const llm = createDshLlm({ ctx: { get: () => undefined } });
  assert.equal(llm.available, false);
  await assert.rejects(async () => {
    for await (const _ of llm.stream({ messages: [] })) void _;
  });
});

test('有服务时把纯文本消息转成内容块，并在 finish 处收尾', async () => {
  const ctx = fakeCtx([
    { type: 'text-delta', text: '{"strategy":' },
    { type: 'text-delta', text: '"100"}' },
    { type: 'finish' },
    { type: 'text-delta', text: '不该出现' },
  ]);
  const llm = createDshLlm({ ctx, model: 'm1' });
  assert.equal(llm.available, true);
  const parts = [];
  for await (const chunk of llm.stream({ messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'hi' }] })) parts.push(chunk.delta);
  assert.deepEqual(parts, ['{"strategy":', '"100"}']);
  assert.equal(ctx.seen[0].model, 'm1');
  assert.deepEqual(ctx.seen[0].messages[0], { role: 'system', content: [{ type: 'text', text: 'sys' }] });
});

test('信号已中止时立即停止消费', async () => {
  const controller = new AbortController();
  const ctx = fakeCtx([{ type: 'text-delta', text: 'a' }, { type: 'text-delta', text: 'b' }]);
  const llm = createDshLlm({ ctx });
  controller.abort();
  const parts = [];
  for await (const chunk of llm.stream({ messages: [], signal: controller.signal })) parts.push(chunk.delta);
  assert.deepEqual(parts, []);
});
