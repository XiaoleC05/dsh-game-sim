/**
 * 输出预清洗。推理模型会把思考过程写进正文，或者在 JSON 外面套一层 Markdown 围栏。
 * 顺序固定：先摘围栏里的内容，再删思考片段，最后才交给信封解析。
 * 清洗只做文本处理，不做任何业务判断。
 */

const THINK_PAIRS = [
  [/<think\b[^>]*>[\s\S]*?<\/think>/gi, ''],
  [/<reasoning\b[^>]*>[\s\S]*?<\/reasoning>/gi, ''],
  [/<thought\b[^>]*>[\s\S]*?<\/thought>/gi, ''],
  [/<analysis\b[^>]*>[\s\S]*?<\/analysis>/gi, ''],
];

const THINK_OPENERS = /<(think|reasoning|thought|analysis)\b[^>]*>/i;

/** 去掉思考标签。未闭合的开标签视为模型被截断，从标签处整段丢弃。 */
export function stripThinking(input) {
  let text = String(input ?? '');
  for (const [pattern, replacement] of THINK_PAIRS) text = text.replace(pattern, replacement);
  const opener = THINK_OPENERS.exec(text);
  if (opener) text = text.slice(0, opener.index);
  return text;
}

/** 有围栏就取围栏内的内容；多个围栏时取第一个非空块。 */
export function stripFences(input) {
  const text = String(input ?? '');
  const blocks = [...text.matchAll(/```([A-Za-z0-9_+-]*)\n([\s\S]*?)```/g)];
  if (blocks.length === 0) return { text, fenced: false, language: null };
  const withJson = blocks.find((block) => /json/i.test(block[1])) ?? blocks[0];
  const inner = withJson[2].trim();
  if (!inner) return { text, fenced: false, language: null };
  return { text: inner, fenced: true, language: withJson[1] || null };
}

/**
 * 预清洗入口。
 * @param {string} raw 模型原始响应
 * @returns {{ text: string, steps: string[] }}
 */
export function preclean(raw) {
  const steps = [];
  const source = String(raw ?? '');
  let current = source.replace(/\r\n/g, '\n');
  const fenced = stripFences(current);
  if (fenced.fenced) {
    steps.push('fence:strip');
    current = fenced.text;
  }
  const withoutThinking = stripThinking(current);
  if (withoutThinking !== current) {
    steps.push('think:strip');
    current = withoutThinking;
  }
  return { text: current.trim(), steps };
}

/** 粗略 Token 估算：中文按 1.6 字符/Token，英文按 4 字符/Token；只用于预算与图表。 */
export function estimateTokens(input) {
  const text = String(input ?? '');
  if (!text) return 0;
  let cjk = 0;
  let other = 0;
  for (const char of text) {
    if (/[\u3400-\u9fff\uf900-\ufaff]/.test(char)) cjk += 1;
    else other += 1;
  }
  return Math.max(1, Math.round(cjk / 1.6 + other / 4));
}

/**
 * 把各家 usage 归一成 {input,output,total}。
 * OpenAI 用 prompt_tokens/completion_tokens，Anthropic 用 input_tokens/output_tokens。
 * 认不出或全为 0 时返回 null，调用方据此回落估算并标 tokenSource。
 */
export function tokensFromUsage(usage) {
  if (!usage || typeof usage !== 'object') return null;
  const pick = (...values) => {
    for (const value of values) {
      const number = Number(value);
      if (Number.isFinite(number)) return number;
    }
    return null;
  };
  const input = pick(usage.prompt_tokens, usage.input_tokens, usage.inputTokens);
  const output = pick(usage.completion_tokens, usage.output_tokens, usage.outputTokens);
  const total = pick(usage.total_tokens, usage.totalTokens);
  if (input === null && output === null && total === null) return null;
  const inputValue = Math.max(0, Math.round(input ?? 0));
  const outputValue = Math.max(0, Math.round(output ?? 0));
  const totalValue = Math.max(0, Math.round(total ?? inputValue + outputValue));
  if (totalValue <= 0) return null;
  return { input: inputValue, output: outputValue, total: totalValue };
}
