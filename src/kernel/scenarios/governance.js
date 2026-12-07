import { SCHEMA_VERSION, DEFAULT_COOPERATION, LIMITS } from '../../shared/constants.js';
import { hash32, makeRng } from '../rng.js';

export const TIERS = [0, 25, 50, 100];
export const STRATEGIES = TIERS.map(String);

const DEFAULTS = {
  agents: 4,
  endowment: 100,
  mpcr: 0.6,
  subsidy: 0,
  bonus: 60,
  thresholdRatio: 1.0,
  sanction: 25,
};

function clampInt(value, min, max) {
  return Math.min(max, Math.max(min, Math.round(value)));
}

/**
 * 公共品治理：贡献档位 × 阶梯奖金 × 同侪声誉 × 财政配套补贴率。
 * k_i（贡献实现成本系数）由种子派生，同一 seed 必得同一批代表。
 */
export function createGovernance(overrides = {}, seed = 1) {
  const params = { ...DEFAULTS, ...overrides };
  const count = clampInt(params.agents, 4, 6);
  const rng = makeRng(hash32(seed, 'governance-types'));
  const agents = [];
  for (let i = 1; i <= count; i++) {
    const cost = Number((0.9 + 0.2 * rng()).toFixed(6));
    agents.push({
      id: 'rep' + i,
      role: '代表' + i,
      goal: '用最低的个人成本拿到公共品收益，同时别被同伴视为搭便车',
      private: { costFactor: cost },
      strategies: STRATEGIES.slice(),
      cooperation: DEFAULT_COOPERATION,
    });
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    id: 'governance',
    name: '公共品治理',
    question: '它帮你决定这群代表会不会凑出公共品、门槛要多高才有意义，以及一次配套补贴能不能把低贡献均衡扳过来。',
    agents,
    rounds: { min: 3, max: 12 },
    payoff: {
      type: 'threshold-public-good',
      data: {
        tiers: TIERS,
        endowment: params.endowment,
        mpcr: params.mpcr,
        subsidy: params.subsidy,
        bonus: params.bonus,
        threshold: Math.ceil(params.thresholdRatio * 100 * count),
        sanction: params.sanction,
      },
    },
    observation: { publicHistory: true, includePrivate: false },
    termination: { maxRounds: 12, stableWindow: 3, epsilon: LIMITS.DEFAULT_EPSILON },
    params: { ...params, agents: count },
    outputs: ['report.md', 'summary.csv', 'trace.json'],
  };
}

/** π_i = E − k_i·x_i + (m+g)·Σx + B·1[Σx≥θ] − ρ·max(0,(mean_{j≠i} x_j − x_i)/100)。 */
export function settleGovernance(scenario, profile) {
  const { endowment, mpcr, subsidy, bonus, threshold, sanction } = scenario.payoff.data;
  const contributions = scenario.agents.map((a) => Number(profile[a.id]));
  const total = contributions.reduce((a, b) => a + b, 0);
  const bonusPaid = total >= threshold ? bonus : 0;
  const payoffs = {};
  for (let i = 0; i < scenario.agents.length; i++) {
    const agent = scenario.agents[i];
    const own = contributions[i];
    const others = (total - own) / Math.max(1, scenario.agents.length - 1);
    const reputation = sanction * Math.max(0, (others - own) / 100);
    payoffs[agent.id] =
      endowment - agent.private.costFactor * own + (mpcr + subsidy) * total + bonusPaid - reputation;
  }
  return payoffs;
}

/** 报告用的公共品快照。 */
export function governanceSnapshot(scenario, profile) {
  const total = scenario.agents.reduce((sum, a) => sum + Number(profile[a.id]), 0);
  const { threshold, bonus, subsidy, mpcr } = scenario.payoff.data;
  return {
    total,
    threshold,
    thresholdMet: total >= threshold,
    bonus: total >= threshold ? bonus : 0,
    subsidyPaid: Number((subsidy * total).toFixed(1)),
    effectiveReturn: Number((mpcr + subsidy).toFixed(3)),
  };
}
