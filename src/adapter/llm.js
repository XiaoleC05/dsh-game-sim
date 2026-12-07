import { ERRORS } from '../shared/constants.js';

export const DEFAULT_MODEL = 'deepseek-chat';
export const DEFAULT_BASE_URL = 'https://api.deepseek.com/v1';
export const DEFAULT_TIMEOUT_MS = 8000;

const NL = String.fromCharCode(10);
const FENCE = String.fromCharCode(96, 96, 96);
const QUOTE = String.fromCharCode(34);

/** 通道选择：有 DSH 的 llm 端口或环境变量里的 Key 才走模型，否则老实回 solver。 */
export function detectRoute({ host, env = {} } = {}) {
  const model = env.GAMESIM_LLM_MODEL || DEFAULT_MODEL;
  const baseUrl = (env.GAMESIM_LLM_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
  if (host && host.llm && typeof host.llm.stream === 'function') {
    return { engine: 'llm', via: 'host', model, baseUrl };
  }
  if (env.GAMESIM_LLM_API_KEY) return { engine: 'llm', via: 'http', model, baseUrl };
  return { engine: 'solver', via: 'none', model, baseUrl };
}

export function buildPrompt({ scenario, agent, round, lastStrategies }) {
  const peers = scenario.agents.map((item) => item.id + '=' + (lastStrategies?.[item.id] ?? '未定')).join('，');
  const shape = '{' + QUOTE + 'strategy' + QUOTE + ':' + QUOTE + '<列表里的一个>' + QUOTE + ',' + QUOTE + 'confidence' + QUOTE + ':0.0-1.0}';
  const system = [
    '你在多角色博弈推演里扮演一个决策角色，只做一件事：给出本轮策略。',
    '只输出一行 JSON，形如 ' + shape + '，不要解释、不要代码块。',
  ].join(NL);
  const user = [
    '场景：' + scenario.name + '（' + scenario.id + '）',
    '你的角色：' + agent.role + '（' + agent.id + '）',
    '可选策略：' + agent.strategies.join(' | '),
    '上一轮各方：' + peers,
    '当前轮次：第 ' + round + ' 轮',
    '只回 JSON。',
  ].join(NL);
  return { system, user };
}

/** 本地 JSON 修复：去围栏、取第一个配平对象、补引号、去尾逗号。绝不为此再发一次模型请求。 */
export function repairJson(text) {
  if (typeof text !== 'string') return null;
  let body = text.trim();
  const fence = body.indexOf(FENCE);
  if (fence >= 0) {
    const after = body.indexOf(FENCE, fence + FENCE.length);
    if (after > fence) body = body.slice(fence + FENCE.length, after);
  }
  const start = body.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let end = -1;
  for (let index = start; index < body.length; index++) {
    if (body[index] === '{') depth++;
    else if (body[index] === '}') {
      depth--;
      if (depth === 0) { end = index; break; }
    }
  }
  if (end < 0) return null;
  let candidate = body.slice(start, end + 1);
  candidate = candidate.replace(/,\s*([}\]])/g, '$1');
  candidate = candidate.replace(/'([^']*)'/g, QUOTE + '$1' + QUOTE);
  candidate = candidate.replace(/([{,]\s*)([A-Za-z_][\w-]*)\s*:/g, '$1' + QUOTE + '$2' + QUOTE + ':');
  try {
    return JSON.parse(candidate);
  } catch {
    return null;
  }
}

/** 从模型输出里抽策略：严格命中列表，否则交由引擎按越界降级。 */
export function coerceStrategy(payload, strategies) {
  if (!payload || typeof payload !== 'object') return null;
  const raw = payload.strategy ?? payload.choice ?? payload.action;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (strategies.includes(trimmed)) return trimmed;
  return strategies.find((item) => item.trim().toLowerCase() === trimmed.toLowerCase()) ?? null;
}

async function readStreamText(body, onText) {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    let index;
    while ((index = buffer.indexOf(NL)) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return;
      try {
        const parsed = JSON.parse(data);
        const delta = parsed.choices?.[0]?.delta?.content ?? parsed.choices?.[0]?.text ?? '';
        if (delta) onText(delta);
      } catch {
        // 半截分片，等下一行
      }
    }
  }
}

/**
 * 模型通道适配器：DSH llm 端口优先，OpenAI 兼容 HTTP 兜底。
 * 单次调用受 AbortController 硬超时约束，失败只返回原因，绝不做阻塞式重试。
 */
export function createLlmChannel(options = {}) {
  const host = options.host ?? null;
  const env = options.env ?? {};
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const route = detectRoute({ host, env });
  const endpoint = route.baseUrl + '/chat/completions';

  async function callHost(prompt, signal) {
    const stream = host.llm.stream({
      model: route.model,
      signal,
      messages: [
        { role: 'system', content: prompt.system },
        { role: 'user', content: prompt.user },
      ],
    });
    let text = '';
    for await (const chunk of stream) {
      if (signal.aborted) break;
      if (typeof chunk === 'string') text += chunk;
      else if (chunk && typeof chunk.text === 'string') text += chunk.text;
      else if (chunk && typeof chunk.delta === 'string') text += chunk.delta;
    }
    return text;
  }

  async function callHttp(prompt, signal) {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      signal,
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + env.GAMESIM_LLM_API_KEY,
      },
      body: JSON.stringify({
        model: route.model,
        stream: true,
        temperature: 0.4,
        messages: [
          { role: 'system', content: prompt.system },
          { role: 'user', content: prompt.user },
        ],
      }),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw Object.assign(new Error('HTTP ' + response.status + ' ' + detail.slice(0, 200)), { reason: ERRORS.LLM_ERROR });
    }
    const type = response.headers.get('content-type') ?? '';
    if (type.includes('application/json')) {
      const payload = await response.json();
      return payload.choices?.[0]?.message?.content ?? '';
    }
    let text = '';
    await readStreamText(response.body, (delta) => {
      text += delta;
    });
    return text;
  }

  return {
    route,
    get engine() { return route.engine; },
    get model() { return route.model; },
    get via() { return route.via; },
    /** 一次问答：超时、网络错、坏 JSON 都只回 { ok:false, reason }。 */
    async ask({ scenario, agent, round, lastStrategies }) {
      if (route.engine !== 'llm') return { ok: false, reason: ERRORS.LLM_UNAVAILABLE };
      const prompt = buildPrompt({ scenario, agent, round, lastStrategies });
      const controller = new AbortController();
      let timer = null;
      const timeout = new Promise((resolve) => {
        timer = setTimeout(() => {
          controller.abort();
          resolve({ timeout: true });
        }, timeoutMs);
        // 故意不 unref：这条定时器是「必须等人」的，循环不能被它提前放空。
      });
      try {
        const work = (route.via === 'host' ? callHost(prompt, controller.signal) : callHttp(prompt, controller.signal)).then(
          (text) => ({ text }),
          (error) => ({ error }),
        );
        const outcome = await Promise.race([work, timeout]);
        if (outcome.timeout) return { ok: false, reason: ERRORS.LLM_TIMEOUT };
        if (outcome.error) {
          const reason = outcome.error?.name === 'AbortError' ? ERRORS.LLM_TIMEOUT : (outcome.error?.reason ?? ERRORS.LLM_ERROR);
          return { ok: false, reason };
        }
        const raw = String(outcome.text ?? '').slice(0, 400);
        const parsed = repairJson(outcome.text);
        if (!parsed) return { ok: false, reason: ERRORS.LLM_BAD_JSON, raw };
        const strategy = coerceStrategy(parsed, agent.strategies);
        if (!strategy) return { ok: false, reason: ERRORS.LLM_OUT_OF_RANGE, raw };
        const confidence = typeof parsed.confidence === 'number' ? parsed.confidence : null;
        return { ok: true, strategy, confidence, model: route.model, raw };
      } finally {
        if (timer) clearTimeout(timer);
      }
    },
  };
}
