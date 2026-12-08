// 离线自然语言入口：把一句话拆成场景 / 种子 / 轮次 / 通道四个槽位，纯函数、零 I/O。
// 通用骨架（auto:）优先：命中数超过经典场景时走自动建模，否则落回经典枚举。
// 关键词命中数决定场景；显式参数（seed=7、5 轮、用模型）优先于默认值。

import { matchSkeleton } from '../kernel/scenarios/authored.js';

const SCENARIOS = [
  {
    id: 'architecture',
    keywords: ['架构', '选型', '微服务', '单体', '模块化', '技术栈', '服务拆分', 'architecture', 'arch', 'microservice', 'monolith'],
  },
  {
    id: 'procurement',
    keywords: ['采购', '供应商', '议价', '报价', '招标', '砍价', 'procurement', 'procure', 'vendor', 'supplier', 'bid'],
  },
  {
    id: 'governance',
    keywords: ['治理', '公共品', '公共物品', '补贴', '搭便车', '贡献', 'community', 'governance', 'public good', 'subsidy', 'free ride'],
  },
  {
    id: 'everyday',
    keywords: ['合租', '室友', '家务', '打扫', '倒垃圾', '做饭', '洗碗', '公共区域', '邻里', '同居', 'everyday', 'roommate', 'chores', 'household', 'flatmate'],
  },
  {
    id: 'devteam',
    keywords: ['技术债', '还债', '交付', '上线', '发版', '赶工', '联调', '代码评审', '排期', '迭代', 'devteam', 'tech debt', 'deadline', 'release', 'refactor'],
  },
];

export const SCENARIO_IDS = SCENARIOS.map((item) => item.id);

const CHANNEL_RULES = [
  { channel: 'llm', patterns: [/用模型/, /问模型/, /llm/i, /\bgpt\b/i, /深度求索/, /deepseek/i] },
  { channel: 'mixed', patterns: [/混排/, /mixed/i, /一半模型/, /人机混/] },
];

/** 统计每个场景的关键词命中，返回排序后的候选。 */
export function scoreScenarios(text) {
  const lower = String(text ?? '').toLowerCase();
  return SCENARIOS.map((scenario) => ({
    id: scenario.id,
    hits: scenario.keywords.filter((word) => lower.includes(word.toLowerCase())),
  }))
    .filter((item) => item.hits.length > 0)
    .sort((a, b) => b.hits.length - a.hits.length);
}

function firstInt(text, patterns) {
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match) {
      const value = Number.parseInt(match[1], 10);
      if (Number.isFinite(value) && value > 0) return value;
    }
  }
  return null;
}

function detectChannel(text) {
  for (const rule of CHANNEL_RULES) {
    if (rule.patterns.some((pattern) => pattern.test(text))) return rule.channel;
  }
  return 'solver';
}

/**
 * 把一句话解析成推演参数。
 * @param {string} text 用户原话
 * @param {{ defaultScenario?: string, maxRounds?: number }} [options]
 * @returns {{ scenarioId: string, seed: number | null, rounds: number | null, channel: string, goal: string, matched: string[], ambiguous: boolean }}
 */
export function parseSlots(text, options = {}) {
  const raw = String(text ?? '').trim();
  const lower = raw.toLowerCase();
  const ranked = scoreScenarios(raw);
  const auto = matchSkeleton(raw);
  const classicHits = ranked.length > 0 ? ranked[0].hits.length : 0;
  const useAuto = auto !== null && auto.hits.length > classicHits;
  const scenarioId = useAuto ? auto.id : ranked.length > 0 ? ranked[0].id : (options.defaultScenario ?? 'auto:align');
  const ambiguous = !useAuto && ranked.length > 1 && ranked[0].hits.length === ranked[1].hits.length;
  const seed = firstInt(lower, [/seed\s*[=:：]?\s*(\d+)/, /种子\s*[=:：]?\s*(\d+)/, /#\s*(\d+)/]);
  const rounds = firstInt(lower, [/(\d+)\s*轮/, /rounds?\s*[=:：]?\s*(\d+)/]);
  const channel = detectChannel(raw);
  const cap = options.maxRounds ?? 24;
  const unmatched = !useAuto && ranked.length === 0;
  return {
    scenarioId,
    seed,
    rounds: rounds === null ? null : Math.min(rounds, cap),
    channel,
    goal: raw.length > 200 ? raw.slice(0, 200) : raw,
    matched: useAuto ? auto.hits : ranked.length > 0 ? ranked[0].hits : [],
    ambiguous,
    unmatched,
  };
}

/** 给 CLI / 面板用的一行摘要：谁被识别成了什么。 */
export function describeSlots(slots) {
  const parts = ['场景=' + slots.scenarioId];
  if (slots.seed !== null) parts.push('seed=' + slots.seed);
  if (slots.rounds !== null) parts.push('轮次=' + slots.rounds);
  parts.push('通道=' + slots.channel);
  if (slots.matched.length > 0) parts.push('关键词=' + slots.matched.join('/'));
  if (slots.unmatched) parts.push('未识别结构，按通用对齐兜底');
  return parts.join(' · ');
}