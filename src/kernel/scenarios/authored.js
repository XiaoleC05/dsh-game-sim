import { DOMAIN_LABELS, SKELETONS, findSkeleton, createGame } from './games.js';

// 通用入口：一段描述 → 骨架 → 可推演的场景。纯函数，无 I/O。

export const AUTO_PREFIX = 'auto:';

export const AUTO_OPTIONS = SKELETONS.map((item) => ({
  id: AUTO_PREFIX + item.key,
  key: item.key,
  domain: item.domain,
  domainLabel: DOMAIN_LABELS[item.domain],
  name: item.name,
  question: item.question,
  strategies: item.strategyLabels,
}));

export function isAutoId(id) {
  return typeof id === 'string' && id.startsWith(AUTO_PREFIX);
}

export function autoKeyOf(id) {
  return isAutoId(id) ? id.slice(AUTO_PREFIX.length) : String(id);
}

export function isKnownAutoId(id) {
  return isAutoId(id) && Boolean(findSkeleton(autoKeyOf(id)));
}

export function createAuthored(id, params = {}) {
  return createGame(autoKeyOf(id), params);
}

/** 一句话里哪个骨架命中的关键词最多；平票取定义顺序靠前者。 */
export function matchSkeleton(text) {
  const lower = String(text ?? '').toLowerCase();
  let best = null;
  for (const skeleton of SKELETONS) {
    const hits = skeleton.keywords.filter((word) => lower.includes(String(word).toLowerCase()));
    if (hits.length === 0) continue;
    if (best === null || hits.length > best.hits.length) {
      best = { id: AUTO_PREFIX + skeleton.key, key: skeleton.key, domain: skeleton.domain, name: skeleton.name, hits };
    }
  }
  return best;
}
