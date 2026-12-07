/**
 * 确定性随机：全部由种子派生，分流使用，保证同 seed 逐字节可复现。
 * 纯函数模块，不读时钟、不读环境。
 */

/** FNV-1a 32 位哈希，把 (seed, 用途, 附加片段) 折叠成一个种子。 */
export function hash32(seed, ...parts) {
  let h = (0x811c9dc5 ^ (Number(seed) >>> 0)) >>> 0;
  for (const part of parts) {
    const text = String(part);
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    h ^= 0x2f;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** mulberry32：32 位状态、可复现、够快。 */
export function makeRng(seed) {
  let a = Number(seed) >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pickInt(rng, maxExclusive) {
  return Math.floor(rng() * maxExclusive) % maxExclusive;
}

export function shuffle(list, rng) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = pickInt(rng, i + 1);
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

/** 按分布抽一个策略 id；分布缺项或全零时退化为均匀。 */
export function pickWeighted(distribution, rng) {
  const entries = Object.entries(distribution).filter(([, w]) => Number.isFinite(w) && w > 0);
  if (entries.length === 0) return undefined;
  const total = entries.reduce((sum, [, w]) => sum + w, 0);
  let point = rng() * total;
  for (const [key, weight] of entries) {
    point -= weight;
    if (point <= 0) return key;
  }
  return entries[entries.length - 1][0];
}
