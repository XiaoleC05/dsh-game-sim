import { SCHEMA_VERSION, DEFAULT_COOPERATION, LIMITS } from '../../shared/constants.js';

/** 三档出工：主动承担 / 分摊 / 能躲就躲。数值即贡献度。 */
export const STRATEGIES = ['take', 'share', 'skip'];
export const STRATEGY_LABELS = { take: '主动承担', share: '分摊', skip: '能躲就躲' };
export const EFFORT = { take: 1, share: 0.6, skip: 0.2 };

/** 私人账本：做事的时间成本、对脏乱的容忍度、公平敏感度。 */
export const ROLE_LEDGER = {
  clean: { timeCost: 0.15, tolerance: 0.12, fairness: 0.8 },
  busy: { timeCost: 0.72, tolerance: 0.72, fairness: 0.25 },
  cook: { timeCost: 0.34, tolerance: 0.42, fairness: 0.6 },
  night: { timeCost: 0.52, tolerance: 0.58, fairness: 0.4 },
  study: { timeCost: 0.44, tolerance: 0.5, fairness: 0.5 },
};

const ROLE_META = {
  clean: { role: '爱干净的室友', goal: '公共区域别积灰，愿意自己先动手' },
  busy: { role: '加班党', goal: '下班只想躺，能省的时间一律省' },
  cook: { role: '做饭担当', goal: '饭我做了，洗碗倒垃圾该轮别人' },
  night: { role: '夜猫子', goal: '作息和别人错开，别被拉进早上的摊派' },
  study: { role: '备考党', goal: '复习优先，公共事务按平均出工就够' },
};

/** 3–5 人时的角色裁剪；默认 4 人。 */
export const ROLE_POOL = {
  3: ['clean', 'busy', 'cook'],
  4: ['clean', 'busy', 'cook', 'night'],
  5: ['clean', 'busy', 'cook', 'night', 'study'],
};

const DEFAULTS = { roommates: 4, mess: 0.7, fairnessWeight: 0.6, privateWeight: 0.8 };

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** 造一个合租共处场景；同参数必得同场景（无随机）。 */
export function createEveryday(overrides = {}) {
  const params = { ...DEFAULTS, ...overrides };
  const roommates = clamp(Math.round(params.roommates), 3, 5);
  const agents = ROLE_POOL[roommates].map((id) => ({
    id,
    role: ROLE_META[id].role,
    goal: ROLE_META[id].goal,
    private: { ...ROLE_LEDGER[id] },
    strategies: STRATEGIES.slice(),
    cooperation: DEFAULT_COOPERATION,
  }));
  return {
    schemaVersion: SCHEMA_VERSION,
    id: 'everyday',
    name: '合租共处',
    question: '它告诉你公共区域最后会被维持到什么程度，以及谁在长期多干、谁在长期搭便车。',
    agents,
    rounds: { min: 3, max: 12 },
    payoff: {
      type: 'effort-public-good',
      data: {
        mess: clamp(params.mess, 0, 1),
        fairnessWeight: clamp(params.fairnessWeight, 0, 1),
        privateWeight: clamp(params.privateWeight, 0, 1),
      },
    },
    observation: { publicHistory: true, includePrivate: false },
    termination: { maxRounds: 12, stableWindow: 3, epsilon: LIMITS.DEFAULT_EPSILON },
    params: { ...params, roommates },
    outputs: ['report.md', 'summary.csv', 'trace.json'],
  };
}

/** 公共收益看平均出工，私人收益看对脏乱的容忍度，再扣时间成本与公平情绪。 */
export function settleEveryday(scenario, profile) {
  const { mess, fairnessWeight, privateWeight } = scenario.payoff.data;
  const efforts = scenario.agents.map((agent) => EFFORT[profile[agent.id]] ?? EFFORT.skip);
  const mean = efforts.reduce((a, b) => a + b, 0) / efforts.length;
  const publicBenefit = 100 * mess * mean;
  const payoffs = {};
  scenario.agents.forEach((agent, index) => {
    const ledger = agent.private;
    const effort = efforts[index];
    const privateBenefit = 100 * privateWeight * (1 - ledger.tolerance) * mess * mean;
    const cost = 100 * ledger.timeCost * effort;
    const gap = mean - effort;
    const guilt = gap > 0 ? 100 * fairnessWeight * ledger.fairness * gap : 0;
    // 被当冤大头的怨气是轻微摩擦：权重远低于愧疚，否则没人愿意先动手。
    const resentment = gap < 0 ? 100 * fairnessWeight * ledger.fairness * -gap * 0.2 : 0;
    payoffs[agent.id] = publicBenefit + privateBenefit - cost - guilt - resentment;
  });
  return payoffs;
}

/** 报告用的聚合指标。 */
export function everydaySnapshot(scenario, profile) {
  const efforts = scenario.agents.map((agent) => EFFORT[profile[agent.id]] ?? EFFORT.skip);
  const mean = efforts.reduce((a, b) => a + b, 0) / efforts.length;
  const mess = scenario.payoff.data.mess;
  const counts = {};
  for (const agent of scenario.agents) {
    const key = profile[agent.id];
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return {
    mean: Number(mean.toFixed(3)),
    environment: Number((100 * mess * mean).toFixed(2)),
    counts,
    rows: scenario.agents.map((agent) => ({
      id: agent.id,
      role: agent.role,
      strategy: profile[agent.id],
      effort: EFFORT[profile[agent.id]] ?? EFFORT.skip,
    })),
  };
}