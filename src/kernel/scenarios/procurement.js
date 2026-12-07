import { SCHEMA_VERSION, DEFAULT_COOPERATION, LIMITS } from '../../shared/constants.js';

export const PRICE_TIERS = [0.8, 1.0, 1.25];
export const LEAD_TIERS = [15, 30, 45];

/** 策略 id 形如 "1.00/30"，可读且可直接落进 trace。 */
export function strategyId(price, lead) {
  return price.toFixed(2) + '/' + lead;
}

export const STRATEGIES = PRICE_TIERS.flatMap((p) => LEAD_TIERS.map((t) => strategyId(p, t)));

export const LEVERS = Object.fromEntries(
  PRICE_TIERS.flatMap((p) => LEAD_TIERS.map((t) => [strategyId(p, t), { price: p, lead: t }])),
);

const ROLE_META = {
  buyer: { role: '采购', goal: '用最低的总成本拿到能按期交付的货', weight: 0.4 },
  supplier: { role: '供应商', goal: '守住毛利，别接做不到的交期', weight: 0.3 },
  logistics: { role: '物流', goal: '运力别爆仓，加急单要有溢价' },
};

const DEFAULTS = {
  deadline: 0.5,
  tau: 30,
  friction: 30,
  concession: 6,
  breakdown: 0.4,
  extraSuppliers: 0,
};

function clamp01(v) {
  return Math.min(1, Math.max(0, v));
}

/** 供应商可按多供应商扩展，采购/物流权重固定，供应商总权重在多个供应商间均分。 */
export function roleWeights(agentCount) {
  const suppliers = Math.max(1, agentCount - 2);
  const weights = { buyer: 0.4, logistics: 0.3 };
  for (let i = 1; i <= suppliers; i++) weights['supplier' + (i === 1 ? '' : String(i))] = 0.3 / suppliers;
  return weights;
}

export function createProcurement(overrides = {}) {
  const params = { ...DEFAULTS, ...overrides };
  const supplierCount = Math.max(0, Math.round(params.extraSuppliers));
  const ids = ['buyer', 'supplier', 'logistics'];
  for (let i = 2; i <= supplierCount + 1; i++) ids.splice(ids.length - 1, 0, 'supplier' + i);
  const weights = roleWeights(ids.length);
  const agents = ids.map((id) => {
    const meta = ROLE_META[id.startsWith('supplier') ? 'supplier' : id];
    return {
      id,
      role: meta.role + (id.startsWith('supplier') && id !== 'supplier' ? id.slice(8) : ''),
      goal: meta.goal,
      private: { bargainWeight: weights[id] },
      strategies: STRATEGIES.slice(),
      cooperation: DEFAULT_COOPERATION,
    };
  });
  return {
    schemaVersion: SCHEMA_VERSION,
    id: 'procurement',
    name: '采购议价',
    question: '它帮你决定在给定谈判力量与交付压力下，合同最终停在哪个报价档与交期档，以及谈崩风险有多大。',
    agents,
    rounds: { min: 3, max: 12 },
    payoff: {
      type: 'compromise',
      data: {
        priceTiers: PRICE_TIERS,
        leadTiers: LEAD_TIERS,
        levers: LEVERS,
        weights,
        tau: params.tau,
        friction: params.friction,
        concession: params.concession,
        breakdown: params.breakdown,
      },
    },
    observation: { publicHistory: true, includePrivate: false },
    termination: { maxRounds: 12, stableWindow: 3, epsilon: LIMITS.DEFAULT_EPSILON },
    params: { ...params, extraSuppliers: supplierCount },
    outputs: ['report.md', 'summary.csv', 'trace.json'],
  };
}

/**
 * 合同由各方立场按谈判力量加权合成，收益 = 合同价值 − 执行摩擦 − 让步成本。
 * 谈崩风险只作为报告指标，不进收益（避免"故意掀桌"成为策略）。
 */
export function settleProcurement(scenario, profile) {
  const { weights, tau, friction, concession, breakdown } = scenario.payoff.data;
  let price = 0;
  let lead = 0;
  for (const agent of scenario.agents) {
    const lever = LEVERS[profile[agent.id]];
    price += weights[agent.id] * lever.price;
    lead += weights[agent.id] * lever.lead;
  }
  const speed = (30 - lead) / 30;
  const tolerance = tau - 12 * scenario.params.deadline;
  let devPrice = 0;
  let devLead = 0;
  for (const agent of scenario.agents) {
    const lever = LEVERS[profile[agent.id]];
    devPrice += Math.abs(lever.price - price);
    devLead += Math.abs(lever.lead - lead);
  }
  devPrice /= scenario.agents.length;
  devLead /= scenario.agents.length;
  const dispersion = clamp01(0.5 * (devPrice / 0.225) + 0.5 * (devLead / 15));
  const breach = 0.6 * Math.max(0, 1 - price) + 0.45 * Math.max(0, speed);
  const value = {
    buyer:
      118 +
      42 * scenario.params.deadline -
      100 * price -
      60 * Math.max(0, (lead - tolerance) / 15) -
      55 * Math.max(0, 1 - price) -
      20 * Math.max(0, speed),
    supplier:
      100 * price - 62 * (1 + 0.25 * (1 - price)) - 26 * Math.max(0, speed) - 90 * breach * breach,
    logistics:
      18 +
      26 * Math.max(0, speed) +
      10 * Math.max(0, -speed) -
      32 * Math.max(0, speed) -
      26 * Math.pow(Math.max(0, speed), 2),
  };
  const payoffs = {};
  for (const agent of scenario.agents) {
    const base = agent.id.startsWith('supplier') ? value.supplier : value[agent.id];
    const lever = LEVERS[profile[agent.id]];
    const distance =
      0.5 * Math.abs(lever.price - price) / 0.45 + 0.5 * Math.abs(lever.lead - lead) / 30;
    payoffs[agent.id] = base - friction * dispersion * dispersion - concession * distance;
  }
  return payoffs;
}

/** 报告用的合同快照：成交价档、交期、分歧度、谈崩风险。 */
export function contractSnapshot(scenario, profile) {
  const { weights, breakdown } = scenario.payoff.data;
  let price = 0;
  let lead = 0;
  let devPrice = 0;
  let devLead = 0;
  for (const agent of scenario.agents) {
    const lever = LEVERS[profile[agent.id]];
    price += weights[agent.id] * lever.price;
    lead += weights[agent.id] * lever.lead;
  }
  for (const agent of scenario.agents) {
    const lever = LEVERS[profile[agent.id]];
    devPrice += Math.abs(lever.price - price);
    devLead += Math.abs(lever.lead - lead);
  }
  const dispersion = clamp01(
    0.5 * (devPrice / scenario.agents.length / 0.225) + 0.5 * (devLead / scenario.agents.length / 15),
  );
  return {
    price: Number(price.toFixed(3)),
    lead: Number(lead.toFixed(1)),
    dispersion: Number(dispersion.toFixed(3)),
    breakdownRisk: Number((breakdown * dispersion * dispersion).toFixed(3)),
  };
}
