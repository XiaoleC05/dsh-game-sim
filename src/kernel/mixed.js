function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

function normalize(distribution) {
  const total = Object.values(distribution).reduce((a, b) => a + b, 0);
  if (total <= 0) return undefined;
  const out = {};
  for (const [key, value] of Object.entries(distribution)) out[key] = value / total;
  return out;
}

/** 温度只做幂变换后归一：T<1 更集中，T>1 更平均，T=0 取最大值 one-hot。 */
function applyTemperature(distribution, temperature) {
  if (temperature <= 0) {
    const best = Object.entries(distribution).sort((a, b) => b[1] - a[1])[0][0];
    const out = {};
    for (const key of Object.keys(distribution)) out[key] = key === best ? 1 : 0;
    return out;
  }
  const powered = {};
  for (const [key, value] of Object.entries(distribution)) {
    powered[key] = Math.pow(Math.max(value, 1e-12), 1 / temperature);
  }
  return normalize(powered);
}

/**
 * 把 LLM 意图（策略 + 置信度，或直接给分布）折算成合法混合策略。
 * 非法策略名不报错：退化为均匀分布，由调用方标记降级。
 */
export function intentToMixedStrategy(strategies, intent = {}, temperature = 0.7) {
  if (!Array.isArray(strategies) || strategies.length === 0) {
    throw new Error('intentToMixedStrategy 需要非空的策略集合');
  }
  const uniform = {};
  for (const strategy of strategies) uniform[strategy] = 1 / strategies.length;

  const provided = intent?.distribution;
  if (provided && typeof provided === 'object') {
    const filtered = {};
    for (const strategy of strategies) {
      const weight = Number(provided[strategy]);
      if (Number.isFinite(weight) && weight > 0) filtered[strategy] = weight;
    }
    const normalized = normalize(filtered);
    if (normalized) return applyTemperature(normalized, temperature);
  }

  const strategy = intent?.strategy;
  if (strategies.includes(strategy)) {
    const confidence = clamp01(Number.isFinite(intent?.confidence) ? intent.confidence : 0.7);
    const base = {};
    for (const key of strategies) base[key] = (1 - confidence) / strategies.length;
    base[strategy] += confidence;
    return applyTemperature(base, temperature);
  }
  return applyTemperature(uniform, temperature);
}
