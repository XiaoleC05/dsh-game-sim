/**
 * 节点调用治理：60 秒时限、429 指数退避、备选模型、格式失败重试。
 * 这里只负责"拿到一个合法信封"，不判断该节点的业务含义。
 * 任何失败都不会返回 PASS —— 失败就是 failure。
 */
import { ERRORS, LIMITS } from '../shared/constants.js';
import { parseEnvelope } from './envelope.js';
import { estimateTokens, tokensFromUsage } from './clean.js';

/** 把错误归一成 { code, message, httpStatus, retryable }。 */
export function classifyError(error) {
  const message = String(error?.message ?? error ?? '');
  const status = Number(error?.status ?? error?.statusCode ?? 0) || null;
  const code = String(error?.code ?? '');
  if (status === 429 || /429|rate.?limit|too many requests/i.test(message)) {
    return { code: 'RATE_LIMIT', message: ERRORS.NODE_RATE_LIMITED, httpStatus: 429, retryable: true };
  }
  if (code === 'TIMEOUT' || /timeout|timed out|aborted/i.test(message)) {
    return { code: 'TIMEOUT', message: ERRORS.NODE_TIMEOUT, httpStatus: null, retryable: false };
  }
  return { code: 'PROVIDER_ERROR', message: message.slice(0, 400) || '模型调用失败', httpStatus: status, retryable: false };
}

function sleep(ms, signal) {
  if (!Number.isFinite(ms) || ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (signal) {
      const onAbort = () => {
        clearTimeout(timer);
        resolve();
      };
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

/**
 * @param {object} options
 * @param {{ id: string, label: string, stream: (input: object) => AsyncIterable<{ delta: string }> }} options.port
 * @param {number} [options.nodeTimeoutMs]
 * @param {number[]} [options.rateLimitBackoffMs]
 * @param {number} [options.maxFormatRetry]
 * @param {() => number} [options.clock]
 */
export function createGateway(options = {}) {
  const port = options.port;
  if (!port || typeof port.stream !== 'function') throw new Error('gateway 需要一个 port');
  const nodeTimeoutMs = Number(options.nodeTimeoutMs) > 0 ? Number(options.nodeTimeoutMs) : LIMITS.NODE_TIMEOUT_MS;
  const backoff = Array.isArray(options.rateLimitBackoffMs) && options.rateLimitBackoffMs.length > 0
    ? options.rateLimitBackoffMs
    : LIMITS.DEFAULT_RATE_LIMIT_BACKOFF_MS;
  const maxFormatRetry = Number.isFinite(Number(options.maxFormatRetry)) ? Math.max(0, Number(options.maxFormatRetry)) : 1;
  const clock = typeof options.clock === 'function' ? options.clock : () => Date.now();

  async function drain(stream, deadline, signal, onDelta) {
    const chunks = [];
    let usage = null;
    const deadlineSignal = AbortSignal.timeout(Math.max(1, deadline - clock()));
    const composed = signal ? AbortSignal.any([signal, deadlineSignal]) : deadlineSignal;
    const iterator = stream[Symbol.asyncIterator]();
    try {
      while (true) {
        const next = await Promise.race([
          iterator.next(),
          new Promise((_, reject) => {
            composed.addEventListener('abort', () => reject(Object.assign(new Error('TIMEOUT'), { code: 'TIMEOUT' })), { once: true });
          }),
        ]);
        if (next.done) break;
        // 通道除了吐字还可能吐 usage；后到的覆盖先到的（Anthropic 的 output 是累计值）。
        if (next.value?.usage) usage = next.value.usage;
        const delta = typeof next.value === 'string' ? next.value : next.value?.delta;
        if (typeof delta === 'string' && delta) {
          chunks.push(delta);
          if (onDelta) {
            try {
              onDelta(delta);
            } catch {
              // 下游回调失败不影响取文本
            }
          }
        }
      }
    } finally {
      try {
        await iterator.return?.();
      } catch {
        // 关闭失败忽略
      }
    }
    return { text: chunks.join(''), usage };
  }

  /** 实测 usage 优先，拿不到才估算；口径随结果一起上报，报告与面板要标出来。 */
  function accounting(usage, promptText, outputText) {
    const real = tokensFromUsage(usage);
    if (real) return { tokens: real, tokenSource: 'usage' };
    const input = estimateTokens(promptText);
    const output = estimateTokens(outputText);
    return { tokens: { input, output, total: input + output }, tokenSource: 'estimate' };
  }

  /**
   * 单模型尝试：在同一时限内处理格式失败重试与 429 退避。
   * @returns {Promise<{ok: boolean, text?: string, parsed?: object, failure?: object, attempts: object[]}>}
   */
  async function attemptModel({ modelId, messages, deadline, signal, onDelta, label }) {
    const attempts = [];
    let formatRetry = 0;
    let backoffIndex = 0;
    while (clock() < deadline) {
      const startedAt = clock();
      try {
        const drained = await drain(port.stream({ model: modelId, messages, signal }), deadline, signal, onDelta);
        const text = drained.text;
        const parsed = parseEnvelope(text);
        const elapsed = clock() - startedAt;
        attempts.push({ attempt: attempts.length + 1, modelId, httpStatus: 200, error: null, ms: elapsed, label });
        if (parsed.ok) return { ok: true, text, parsed, attempts, usage: drained.usage };
        if (formatRetry < maxFormatRetry) {
          formatRetry += 1;
          continue;
        }
        return {
          ok: false,
          text,
          parsed,
          attempts,
          usage: drained.usage,
          failure: { code: 'FORMAT', message: ERRORS.NODE_FORMAT, httpStatus: 200, retryable: false },
        };
      } catch (error) {
        const elapsed = clock() - startedAt;
        const info = classifyError(error);
        attempts.push({ attempt: attempts.length + 1, modelId, httpStatus: info.httpStatus, error: info.message, ms: elapsed, label });
        if (info.code === 'RATE_LIMIT' && clock() < deadline) {
          const wait = backoff[Math.min(backoffIndex, backoff.length - 1)];
          backoffIndex += 1;
          await sleep(wait, signal);
          continue;
        }
        return { ok: false, attempts, failure: info };
      }
    }
    return { ok: false, attempts, failure: { code: 'TIMEOUT', message: ERRORS.NODE_TIMEOUT, httpStatus: null, retryable: false } };
  }

  return {
    port,
    nodeTimeoutMs,
    label: port.label ?? port.id ?? 'unknown',

    /**
     * 跑一个节点：主模型 60 秒 → 备选模型各自 60 秒。
     * @param {{nodeId: string, modelId: string, fallbackModelId?: string|null, messages: object[], signal?: AbortSignal, onDelta?: (delta: string) => void}} input
     */
    async call(input) {
      const startedAt = clock();
      const attempts = [];
      const promptText = input.messages?.map((message) => message.content).join('\n') ?? '';

      const primary = await attemptModel({
        modelId: input.modelId,
        messages: input.messages,
        deadline: startedAt + nodeTimeoutMs,
        signal: input.signal,
        onDelta: input.onDelta,
        label: 'primary',
      });
      attempts.push(...primary.attempts);
      if (primary.ok) {
        const billed = accounting(primary.usage, promptText, primary.text);
        return {
          ok: true,
          raw: primary.text,
          cleaned: primary.parsed.cleaned,
          envelope: primary.parsed.envelope,
          strategy: primary.parsed.strategy,
          usedModelId: input.modelId,
          tokens: billed.tokens,
          tokenSource: billed.tokenSource,
          latencyMs: clock() - startedAt,
          attempts,
          failure: null,
        };
      }

      if (input.fallbackModelId) {
        const fallbackStart = clock();
        const fallback = await attemptModel({
          modelId: input.fallbackModelId,
          messages: input.messages,
          deadline: fallbackStart + nodeTimeoutMs,
          signal: input.signal,
          onDelta: input.onDelta,
          label: 'fallback',
        });
        attempts.push(...fallback.attempts);
        if (fallback.ok) {
          const billed = accounting(fallback.usage, promptText, fallback.text);
          return {
            ok: true,
            raw: fallback.text,
            cleaned: fallback.parsed.cleaned,
            envelope: fallback.parsed.envelope,
            strategy: fallback.parsed.strategy,
            usedModelId: input.fallbackModelId,
            tokens: billed.tokens,
            tokenSource: billed.tokenSource,
            latencyMs: clock() - startedAt,
            attempts,
            failure: null,
            viaFallback: true,
          };
        }
        const raw = fallback.text ?? primary.text ?? '';
        const billed = accounting(fallback.usage ?? primary.usage, promptText, raw);
        return {
          ok: false,
          raw,
          cleaned: '',
          envelope: null,
          usedModelId: input.fallbackModelId,
          tokens: billed.tokens,
          tokenSource: billed.tokenSource,
          latencyMs: clock() - startedAt,
          attempts,
          failure: fallback.failure,
          viaFallback: true,
        };
      }

      const billed = accounting(primary.usage, promptText, primary.text ?? '');
      return {
        ok: false,
        raw: primary.text ?? '',
        cleaned: primary.parsed?.cleaned ?? '',
        envelope: null,
        usedModelId: input.modelId,
        tokens: billed.tokens,
        tokenSource: billed.tokenSource,
        latencyMs: clock() - startedAt,
        attempts,
        failure: primary.failure,
      };
    },
  };
}
