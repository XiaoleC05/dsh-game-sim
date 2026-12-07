// 把 DSH 的 ctx.llm.stream 包装成项目内的 LlmPort（{ stream(options) } 异步迭代）。
// 只做两件事：把纯文本消息转成 DSH 的内容块格式；把 chunk 归一化成 { delta }。
// 通道不可用时 available=false，createLlmChannel 会据此回落 solver。

const TEXT_TYPES = new Set(['text-delta', 'text', 'delta', 'content_block_delta', 'content-block-delta']);

function toBlocks(messages) {
  return (Array.isArray(messages) ? messages : []).map((message) => {
    const content = message?.content;
    if (Array.isArray(content)) return { role: message.role, content };
    return { role: message?.role ?? 'user', content: [{ type: 'text', text: String(content ?? '') }] };
  });
}

/** 从一个 DSH chunk 里抽出文本增量；没有文本就返回空串。 */
export function chunkText(chunk) {
  if (typeof chunk === 'string') return chunk;
  if (!chunk || typeof chunk !== 'object') return '';
  if (chunk.type === 'finish') return '';
  if (typeof chunk.text === 'string' && (chunk.type === undefined || TEXT_TYPES.has(chunk.type))) return chunk.text;
  if (typeof chunk.delta === 'string') return chunk.delta;
  if (chunk.delta && typeof chunk.delta.text === 'string') return chunk.delta.text;
  if (Array.isArray(chunk.content)) {
    return chunk.content
      .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text)
      .join('');
  }
  return '';
}

function readService(ctx, name) {
  if (!ctx) return null;
  try {
    if (typeof ctx.get === 'function') {
      const value = ctx.get(name);
      if (value) return value;
    }
  } catch {
    // 取服务失败按不可用处理
  }
  try {
    return ctx[name] ?? null;
  } catch {
    return null;
  }
}

/**
 * @param {{ ctx: object, model?: string }} options
 * @returns {{ available: boolean, model: string, stream: (options: object) => AsyncIterable<{ delta: string }> }}
 */
export function createDshLlm(options = {}) {
  const service = readService(options.ctx, 'llm');
  const model = options.model ?? 'deepseek-v4-flash';
  const available = Boolean(service && typeof service.stream === 'function');
  return {
    available,
    model,
    async *stream(request = {}) {
      if (!available) throw new Error('llm service unavailable');
      const stream = service.stream({
        model: request.model ?? model,
        messages: toBlocks(request.messages),
        signal: request.signal,
      });
      for await (const chunk of stream) {
        if (request.signal && request.signal.aborted) return;
        if (chunk && chunk.type === 'finish') return;
        const text = chunkText(chunk);
        if (text) yield { delta: text };
      }
    },
  };
}
