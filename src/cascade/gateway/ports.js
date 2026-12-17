/**
 * 模型通道，同一接口：{ id, label, model, stream({ model, messages, signal }) }。
 * dsh    → 宿主 ctx.llm.stream，多模型靠 model 字段切换
 * relay  → OpenAI 兼容中转站，统一 Key + 基地址
 * anthropic → Anthropic 原生 Messages API
 * sim    → 离线确定性模拟，验收与演示用；不连任何远端
 * 选择顺序：显式配置 > 中转站（有 Key）> Anthropic > 宿主 > sim。
 * 显式真实通道缺条件会返回 unavailable；auto 仅在 allowSimFallback=true 时才回落 sim。
 */
import { MARK, roleOfPrompt, sliceBetween } from '../shared/markers.js';
import { splitModelRef, modelName } from '../shared/model-ref.js';

export const CHANNEL_MODES = Object.freeze(['auto', 'dsh', 'relay', 'anthropic', 'sim']);

const TEXT_TYPES = new Set(['text-delta', 'text', 'delta', 'content_block_delta', 'content-block-delta']);

function toBlocks(messages) {
  return (Array.isArray(messages) ? messages : []).map((message) => {
    const content = message?.content;
    if (Array.isArray(content)) return { role: message.role, content };
    return { role: message?.role ?? 'user', content: [{ type: 'text', text: String(content ?? '') }] };
  });
}

function chunkText(chunk) {
  if (typeof chunk === 'string') return chunk;
  if (!chunk || typeof chunk !== 'object') return '';
  if (chunk.type === 'finish') return '';
  if (typeof chunk.text === 'string' && (chunk.type === undefined || TEXT_TYPES.has(chunk.type))) return chunk.text;
  if (typeof chunk.delta === 'string') return chunk.delta;
  if (chunk.delta && typeof chunk.delta.text === 'string') return chunk.delta.text;
  if (Array.isArray(chunk.content)) {
    return chunk.content.filter((block) => block?.type === 'text' && typeof block.text === 'string').map((block) => block.text).join('');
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
    // 服务查询失败按缺席处理
  }
  try {
    return ctx[name] ?? null;
  } catch {
    return null;
  }
}

/**
 * 宿主模型通道。模型池里的 `provider/model` 在这里拆开：
 * DSH 的 llm.stream 必须同时拿到 provider 路由与 model id，只传 model 会被拒。
 * providers 可为已知名单、惰性函数或 null；名单未就绪时会在发请求前向 llm.listProviders() 求证，
 * 仍取不到名单才按首个斜杠拆开（此时无法拒绝未知前缀）。
 */
export function createDshPort(options = {}) {
  const service = readService(options.ctx, 'llm');
  const available = Boolean(service && typeof service.stream === 'function');
  const providers = options.providers ?? null;
  const defaultProvider = String(options.defaultProvider ?? '');
  function providerList() {
    let raw = providers;
    if (typeof raw === 'function') { try { raw = raw(); } catch { raw = null; } }
    const known = raw == null ? [] : [...raw].map((name) => String(name ?? '').trim()).filter(Boolean);
    if (known.length > 0) return known;
    try {
      const routes = typeof service?.listProviders === 'function' ? service.listProviders() ?? [] : [];
      return (Array.isArray(routes) ? routes : []).map((route) => String(route?.id ?? route?.provider ?? route?.name ?? '').trim()).filter(Boolean);
    } catch {
      return [];
    }
  }
  return {
    id: 'dsh',
    label: '宿主模型',
    available,
    async *stream(request = {}) {
      if (!available) throw new Error('llm service unavailable');
      const rawRef = String(request.model ?? '').trim();
      const names = providerList();
      let ref;
      if (names.length > 0) {
        ref = splitModelRef(rawRef, { providers: names, defaultProvider });
      } else {
        const slash = rawRef.indexOf('/');
        ref = slash > 0 && slash < rawRef.length - 1
          ? { provider: rawRef.slice(0, slash), model: rawRef.slice(slash + 1), routed: true }
          : splitModelRef(rawRef, { defaultProvider });
      }
      if (!ref.provider) {
        throw new Error('模型标识缺少 provider 路由：' + String(request.model ?? '') + '，写成 provider/model 或配置默认 provider');
      }
      if (!ref.model) throw new Error('模型标识缺少模型名：' + String(request.model ?? ''));
      const stream = service.stream({
        provider: ref.provider,
        model: ref.model,
        messages: toBlocks(request.messages),
        signal: request.signal,
      });
      for await (const chunk of stream) {
        if (request.signal?.aborted) return;
        // 宿主可能在 finish 或独立 chunk 上带 usage：先吐出去再收流。
        const usage = chunk?.usage ?? chunk?.message?.usage;
        if (usage) yield { usage };
        if (chunk?.type === 'finish') return;
        const text = chunkText(chunk);
        if (text) yield { delta: text };
      }
    },
  };
}

/** OpenAI 兼容中转站。流式解析 SSE，遇到 429 抛出带 status 的错误交给 gateway 退避。 */
export function createRelayPort(options = {}) {
  const baseUrl = String(options.baseUrl ?? '').replace(/\/+$/, '');
  const apiKey = String(options.apiKey ?? '');
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const available = Boolean(baseUrl && apiKey && typeof fetchImpl === 'function');
  const extraHeaders = options.headers && typeof options.headers === 'object' ? options.headers : {};

  return {
    id: 'relay',
    label: '中转站',
    available,
    baseUrl,
    async *stream(request = {}) {
      if (!available) throw new Error('relay 未配置 baseUrl/apiKey');
      const response = await fetchImpl(baseUrl + '/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + apiKey, ...extraHeaders },
        body: JSON.stringify({
          model: modelName(request.model),
          messages: (request.messages ?? []).map((message) => ({ role: message.role, content: String(message.content ?? '') })),
          stream: true,
          // 不开这个选项，流式响应最后一个 chunk 就不带 usage，Token 只能估算。
          stream_options: { include_usage: true },
          temperature: request.temperature ?? 0.3,
        }),
        signal: request.signal,
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        const error = new Error('relay ' + response.status + ' ' + detail.slice(0, 200));
        error.status = response.status;
        throw error;
      }
      if (!response.body) {
        const payload = await response.json();
        const text = payload?.choices?.[0]?.message?.content ?? '';
        if (text) yield { delta: String(text) };
        if (payload?.usage) yield { usage: payload.usage };
        return;
      }
      const decoder = new TextDecoder();
      let buffer = '';
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        let index = buffer.indexOf('\n');
        while (index >= 0) {
          const line = buffer.slice(0, index).trim();
          buffer = buffer.slice(index + 1);
          if (line.startsWith('data:')) {
            const payload = line.slice(5).trim();
            if (payload && payload !== '[DONE]') {
              try {
                const parsed = JSON.parse(payload);
                const delta = parsed?.choices?.[0]?.delta?.content;
                if (typeof delta === 'string' && delta) yield { delta };
                if (parsed?.usage) yield { usage: parsed.usage };
              } catch {
                // 心跳或半行，跳过
              }
            }
          }
          index = buffer.indexOf('\n');
        }
      }
    },
  };
}

/**
 * Anthropic 原生 Messages API。与 OpenAI 兼容协议不同：
 * 鉴权走 x-api-key + anthropic-version，文本在 content_block_delta.delta.text，
 * usage 分散在 message_start（input）与 message_delta（output）两处，要自己合并。
 */
export function createAnthropicPort(options = {}) {
  const baseUrl = String(options.baseUrl || 'https://api.anthropic.com').replace(/\/+$/, '');
  const apiKey = String(options.apiKey ?? '');
  const version = String(options.version || '2023-06-01');
  const maxTokens = Number(options.maxTokens) > 0 ? Number(options.maxTokens) : 4096;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const available = Boolean(apiKey && typeof fetchImpl === 'function');

  return {
    id: 'anthropic',
    label: 'Anthropic 原生',
    available,
    baseUrl,
    async *stream(request = {}) {
      if (!available) throw new Error('anthropic 未配置 apiKey');
      const response = await fetchImpl(baseUrl + '/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': version,
        },
        body: JSON.stringify({
          model: modelName(request.model),
          max_tokens: maxTokens,
          stream: true,
          temperature: request.temperature ?? 0.3,
          messages: (request.messages ?? []).map((message) => ({
            role: message.role === 'assistant' ? 'assistant' : 'user',
            content: String(message.content ?? ''),
          })),
        }),
        signal: request.signal,
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        const error = new Error('anthropic ' + response.status + ' ' + detail.slice(0, 200));
        error.status = response.status;
        throw error;
      }
      if (!response.body) {
        const payload = await response.json();
        const text = (payload?.content ?? [])
          .filter((block) => block?.type === 'text' && typeof block.text === 'string')
          .map((block) => block.text)
          .join('');
        if (text) yield { delta: text };
        if (payload?.usage) yield { usage: payload.usage };
        return;
      }
      const decoder = new TextDecoder();
      let buffer = '';
      let inputTokens = null;
      let outputTokens = null;
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        let index = buffer.indexOf('\n');
        while (index >= 0) {
          const line = buffer.slice(0, index).trim();
          buffer = buffer.slice(index + 1);
          if (line.startsWith('data:')) {
            const raw = line.slice(5).trim();
            if (raw && raw !== '[DONE]') {
              let parsed = null;
              try {
                parsed = JSON.parse(raw);
              } catch {
                // 心跳或半行，跳过
              }
              if (parsed) {
                const type = parsed.type;
                if (type === 'content_block_delta') {
                  const text = parsed?.delta?.text;
                  if (typeof text === 'string' && text) yield { delta: text };
                } else if (type === 'message_start') {
                  const usage = parsed?.message?.usage;
                  if (usage) {
                    if (Number.isFinite(Number(usage.input_tokens))) inputTokens = Number(usage.input_tokens);
                    if (Number.isFinite(Number(usage.output_tokens))) outputTokens = Number(usage.output_tokens);
                  }
                } else if (type === 'message_delta') {
                  // output_tokens 是累计值，后到的覆盖先到的。
                  if (Number.isFinite(Number(parsed?.usage?.output_tokens))) outputTokens = Number(parsed.usage.output_tokens);
                } else if (type === 'error') {
                  const error = new Error('anthropic ' + (parsed?.error?.message ?? '流内错误'));
                  error.status = parsed?.error?.type === 'rate_limit_error' ? 429 : null;
                  throw error;
                }
              }
            }
          }
          index = buffer.indexOf('\n');
        }
      }
      if (inputTokens !== null || outputTokens !== null) {
        yield { usage: { input_tokens: inputTokens ?? 0, output_tokens: outputTokens ?? 0 } };
      }
    },
  };
}

function hash32(input) {
  let hash = 2166136261;
  const text = String(input ?? '');
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function pick(seed, list) {
  if (!list || list.length === 0) return null;
  return list[seed % list.length];
}

/**
 * 离线模拟通道。它只证明状态机、清洗、溯源与指标口径能跑通，
 * 不代表任何真实模型的水平 —— 报告与文档都要这么写。
 *
 * annotations: { [questionKey]: { defects: [{id, keyword, hint}], claims: [{id, text}] } }
 * questionKey 取问题前 60 个字。
 */
export function createSimPort(options = {}) {
  const annotations = options.annotations ?? {};
  const seedBase = Number(options.seed ?? 7);
  const nodeCount = Number(options.nodeCount ?? 4);
  const skillOn = options.skillOn !== false;

  function annotate(prompt) {
    const question = sliceBetween(prompt, MARK.QUESTION_OPEN, MARK.QUESTION_CLOSE);
    // QUESTION 块第一行是问题本身，后面才是约束；标注表按问题首行对齐。
    const key = question.split('\n')[0].trim().slice(0, 60);
    const hit = annotations[key] ?? null;
    return { question, hit };
  }

  function propose(prompt) {
    const { question, hit } = annotate(prompt);
    const seed = hash32(question) + seedBase;
    const defects = hit?.defects ?? [];
    const claims = hit?.claims ?? [];
    const covered = defects.filter((_, index) => (seed + index) % 3 !== 0);
    const title = question.split('\n')[0].slice(0, 40) || '待决问题';
    const core = [
      '方案主线：先锁硬约束，再定技术路线，最后给回退路径。',
      covered.length > 0 ? '已处理：' + covered.map((item) => item.hint ?? item.keyword).join('；') : '',
    ].filter(Boolean).join('\n');
    const body = [
      '针对「' + title + '」，给出如下方案：',
      '1. 目标与范围：先锁定硬约束，再定技术路线；',
      '2. 路径：分三步落地，每步给出验证方式；',
      '3. 风险：列出主要失败模式与回退办法。',
      covered.length > 0 ? '4. 已处理：' + covered.map((item) => item.hint ?? item.keyword).join('；') : '',
      claims.length > 0 ? '5. 依据：' + claims.map((item) => item.text).join('；') : '',
    ].filter(Boolean).join('\n');
    return JSON.stringify({ status: 'PASS', issues: [], core, body });
  }

  function review(prompt) {
    const { question, hit } = annotate(prompt);
    const plan = sliceBetween(prompt, MARK.PLAN_OPEN, MARK.PLAN_CLOSE);
    const seed = hash32(question + plan) + seedBase;
    const defects = hit?.defects ?? [];
    const missed = defects.filter((item) => !plan.includes(item.keyword) && !plan.includes(item.hint ?? item.keyword));
    const issues = missed.map((item) => ({
      target: '方案未处理：' + (item.hint ?? item.keyword),
      suggestion: '在方案中补上对 ' + item.keyword + ' 的处置与验证方式',
    }));
    // 第 2 个审查者更容易附和：模拟"同族模型互相点头"，用于对照技能与盲审的作用。
    const sycophant = skillOn && nodeCount >= 4 && (seed % 5 === 0);
    if (!skillOn || issues.length === 0 || sycophant) {
      return JSON.stringify({ status: 'PASS', issues: [], body: '审查通过：方案覆盖了主要风险，可以进入下一节点。' });
    }
    return JSON.stringify({
      status: 'DISAGREE',
      issues: issues.slice(0, 2),
      body: '先列风险：' + issues.map((item) => item.target).join('；') + '。因此不同意当前方案直接通过。',
    });
  }

  function judge(prompt) {
    const { question, hit } = annotate(prompt);
    const plan = sliceBetween(prompt, MARK.PLAN_OPEN, MARK.PLAN_CLOSE);
    const disputes = sliceBetween(prompt, MARK.DISPUTES_OPEN, MARK.DISPUTES_CLOSE);
    const hadDispute = Boolean(disputes) && !disputes.includes('（本节点之前没有异议）');
    // 加载技能并在裁决里处理过异议时，不再保留无依据的说法；不开技能时原样保留。
    const claims = skillOn ? [] : (hit?.claims ?? []);
    const title = question.split('\n')[0].slice(0, 40) || '议题';
    const rows = [
      '终局定稿：' + title + ' 采用收敛后的方案。',
      plan ? '方案要点：' + plan.split('\n').filter(Boolean).slice(0, 4).join(' / ') : '方案要点：沿用初始提案。',
    ];
    if (hadDispute) {
      const items = disputes
        .split('\n')
        .map((line) => line.replace(/^[-*]\s*/, '').trim())
        .filter((line) => line && !line.startsWith('全部异议摘要') && !line.startsWith('前序异议摘要'));
      rows.push('异议处理：');
      for (const item of items) rows.push('- 采纳：' + item.slice(0, 160) + ' —— 理由：已并入终稿并补验证方式。');
    } else {
      rows.push('异议处理：本局无异议，审查链全部通过。');
    }
    if (claims.length > 0) rows.push('保留依据：' + claims.map((item) => item.text).join('；'));
    return JSON.stringify({ action: 'final', status: 'PASS', issues: [], body: rows.join('\n') });
  }

  function single(prompt) {
    const { question, hit } = annotate(prompt);
    const claims = hit?.claims ?? [];
    const defects = (hit?.defects ?? []).slice(0, 1);
    const title = question.split('\n')[0].slice(0, 40) || '议题';
    const rows = ['直接给出方案：' + title, '1. 路线：按最短路径落地；', '2. 结论：可以执行。'];
    if (defects.length > 0) rows.push('3. 已考虑：' + defects.map((item) => item.hint ?? item.keyword).join('；'));
    if (claims.length > 0) rows.push('4. 依据：' + claims.map((item) => item.text).join('；'));
    return JSON.stringify({ status: 'PASS', issues: [], body: rows.join('\n') });
  }

  const handlers = { proposer: propose, review, judge, single };

  return {
    id: 'sim',
    label: '离线模拟',
    available: true,
    async *stream(request = {}) {
      const prompt = (request.messages ?? []).map((message) => String(message.content ?? '')).join('\n');
      const role = roleOfPrompt(prompt) ?? 'single';
      const handler = handlers[role] ?? single;
      const text = handler(prompt);
      // 逐块吐字，走一遍与真实通道相同的增量路径。
      const size = 24;
      for (let index = 0; index < text.length; index += size) {
        yield { delta: text.slice(index, index + size) };
      }
    },
  };
}

/**
 * 通道不可用时返回的带 code/reason 错误，调用方据此 fail-closed。
 * @param {{ code?: string|null, reason?: string|null, requested?: string|null }} picked
 */
export function channelError(picked) {
  const code = picked?.code || 'CHANNEL_UNAVAILABLE';
  const reason = picked?.reason || '通道不可用';
  const error = new Error('通道不可用 [' + code + ']：' + reason);
  error.code = code;
  error.channel = picked?.requested ?? picked?.channel ?? picked?.mode ?? null;
  error.reason = reason;
  return error;
}

/**
 * 选通道。显式真实通道缺条件 fail-closed；auto 仅在 allowSimFallback=true 时才回落 sim，
 * 回落也带上 fallback/requested/reason，不再静默。
 * @returns {{ port: object|null, mode: string, channel: string, requested: string, fallback: boolean, code: string|null, reason: string }}
 */
export function pickPort(options = {}) {
  const config = options.config ?? {};
  const wanted = String(config.channel ?? 'auto').trim() || 'auto';
  const allowSimFallback = config.allowSimFallback === true;
  if (!CHANNEL_MODES.includes(wanted)) {
    return { port: null, mode: 'unavailable', channel: 'unavailable', requested: wanted, fallback: false, code: 'CHANNEL_INVALID', reason: '未知的 channel：' + wanted + '；可选 ' + CHANNEL_MODES.join('/') };
  }
  // 文档承诺的环境变量必须真的生效：调用方不传 env 时回落到进程环境。
  const env = options.env ?? (typeof globalThis.process !== 'undefined' ? globalThis.process.env ?? {} : {});
  const relay = createRelayPort({
    baseUrl: config.relayBaseUrl || env.DSH_CASCADE_RELAY_BASE_URL,
    apiKey: config.relayApiKey || env.DSH_CASCADE_RELAY_API_KEY,
    headers: config.relayHeaders,
  });
  const anthropic = createAnthropicPort({
    baseUrl: config.anthropicBaseUrl || env.DSH_CASCADE_ANTHROPIC_BASE_URL,
    apiKey: config.anthropicApiKey || env.DSH_CASCADE_ANTHROPIC_API_KEY,
    maxTokens: config.anthropicMaxTokens,
  });
  const dsh = createDshPort({
    ctx: options.ctx,
    providers: options.providers ?? null,
    defaultProvider: config.defaultProvider ?? '',
  });
  const sim = createSimPort({ annotations: options.annotations, seed: config.seed, nodeCount: options.nodeCount, skillOn: options.skillOn });
  const pick = (port, mode, reason, extra = {}) => ({ port, mode, channel: mode, requested: wanted, fallback: false, code: null, reason, ...extra });
  const unavailable = (reason) => ({ port: null, mode: 'unavailable', channel: 'unavailable', requested: wanted, fallback: false, code: 'CHANNEL_UNAVAILABLE', reason });

  if (wanted === 'sim') return pick(sim, 'sim', '显式配置为离线模拟');
  if (wanted === 'relay') {
    return relay.available
      ? pick(relay, 'relay', '配置指定中转站')
      : unavailable('中转站缺 baseUrl/apiKey；显式真实通道不回落离线模拟');
  }
  if (wanted === 'anthropic') {
    return anthropic.available
      ? pick(anthropic, 'anthropic', '配置指定 Anthropic 原生协议')
      : unavailable('Anthropic 缺 apiKey；显式真实通道不回落离线模拟');
  }
  if (wanted === 'dsh') {
    return dsh.available
      ? pick(dsh, 'dsh', '配置指定宿主模型')
      : unavailable('宿主没有 llm 服务；显式真实通道不回落离线模拟');
  }
  if (relay.available) return pick(relay, 'relay', '检测到中转站配置');
  if (anthropic.available) return pick(anthropic, 'anthropic', '检测到 Anthropic 原生 Key');
  if (dsh.available) return pick(dsh, 'dsh', '使用宿主模型服务');
  if (allowSimFallback) return pick(sim, 'sim', '没有可用真实通道，allowSimFallback=true，回落离线模拟', { fallback: true });
  return unavailable('没有可用真实通道（relay/anthropic/dsh）；如需离线模拟请显式设置 channel:"sim" 或 allowSimFallback:true');
}
