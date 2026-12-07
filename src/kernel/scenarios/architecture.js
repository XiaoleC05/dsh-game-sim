import { SCHEMA_VERSION, DEFAULT_COOPERATION, LIMITS } from '../../shared/constants.js';

/** 五个评价维度，顺序即权重向量顺序。 */
export const DIMS = ['delivery', 'ops', 'security', 'scalability', 'cognition'];

/** 基础能力矩阵：策略 × 维度，取值 0..1，越高越好。 */
export const CAPABILITY = {
  mono: [0.9, 0.85, 0.45, 0.25, 0.85],
  modular: [0.7, 0.7, 0.6, 0.6, 0.65],
  micro: [0.35, 0.3, 0.65, 0.95, 0.3],
};

/** 跨架构兼容摩擦：两种主张并存的协调成本，0 表示无摩擦。 */
export const INCOMPAT = {
  mono: { mono: 0, modular: 0.1, micro: 0.3 },
  modular: { mono: 0.1, modular: 0, micro: 0.12 },
  micro: { mono: 0.3, modular: 0.12, micro: 0 },
};

/** 角色基础权重，行和为 1。 */
export const ROLE_WEIGHTS = {
  architect: [0.2, 0.15, 0.15, 0.35, 0.15],
  backend: [0.3, 0.15, 0.1, 0.25, 0.2],
  ops: [0.1, 0.4, 0.15, 0.2, 0.15],
  security: [0.05, 0.1, 0.55, 0.15, 0.15],
  product: [0.45, 0.1, 0.05, 0.2, 0.2],
};

const ROLE_META = {
  architect: { role: '架构师', goal: '在扩展性与交付节奏之间取得长期可维护的结构' },
  backend: { role: '后端', goal: '少改接口、少踩联调坑，尽快把功能交付出去' },
  ops: { role: '运维', goal: '部署简单、故障可定位、值班不出事' },
  security: { role: '安全', goal: '缩小攻击面，满足合规与审计要求' },
  product: { role: '产品', goal: '按期上线，别让技术选择拖慢需求节奏' },
};

/** 3–5 人时的角色裁剪表；默认 5 人全量。 */
export const ROLE_POOL = {
  3: ['architect', 'backend', 'ops'],
  4: ['architect', 'backend', 'ops', 'security'],
  5: ['architect', 'backend', 'ops', 'security', 'product'],
};

export const STRATEGIES = ['mono', 'modular', 'micro'];

export const STRATEGY_LABELS = { mono: '单体', modular: '模块化单体', micro: '微服务' };

const DEFAULTS = {
  deadline: 0.5,
  opsMaturity: 0.4,
  securityReq: 0.5,
  legacy: 0.4,
  teamSize: 5,
  friction: 40,
};

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** 按参数调制后的能力矩阵（复制，不改常量）。 */
export function effectiveCapability(params, teamSize) {
  const { deadline, opsMaturity, securityReq, legacy } = params;
  const cap = {};
  for (const key of STRATEGIES) cap[key] = CAPABILITY[key].slice();
  cap.micro[1] += 0.4 * (opsMaturity - 0.4);
  cap.modular[1] += 0.1 * (opsMaturity - 0.4);
  cap.mono[1] += 0.05 * (0.4 - opsMaturity);
  cap.mono[2] -= 0.1 * (securityReq - 0.5);
  cap.micro[2] += 0.1 * (securityReq - 0.5);
  cap.modular[0] -= 0.2 * legacy;
  cap.micro[0] -= 0.35 * legacy;
  cap.micro[1] -= 0.2 * legacy;
  cap.mono[3] -= 0.15 * legacy;
  cap.micro[1] -= 0.1 * (5 - teamSize) / 2;
  void deadline;
  return cap;
}

/** 按参数重归一后的角色权重。 */
export function effectiveWeights(params) {
  const scale = [
    1 + 0.6 * (params.deadline - 0.5),
    1 + 0.5 * (0.4 - params.opsMaturity),
    1 + 0.8 * (params.securityReq - 0.5),
    1,
    1,
  ];
  const out = {};
  for (const role of Object.keys(ROLE_WEIGHTS)) {
    const raw = ROLE_WEIGHTS[role].map((w, i) => w * scale[i]);
    const total = raw.reduce((a, b) => a + b, 0);
    out[role] = raw.map((w) => Number((w / total).toFixed(6)));
  }
  return out;
}

/** 造一个架构选型场景；同参数必得同场景。 */
export function createArchitecture(overrides = {}) {
  const params = { ...DEFAULTS, ...overrides };
  const teamSize = clamp(Math.round(params.teamSize), 3, 5);
  const roles = ROLE_POOL[teamSize];
  const capability = effectiveCapability(params, teamSize);
  const weights = effectiveWeights(params);
  const agents = roles.map((id) => ({
    id,
    role: ROLE_META[id].role,
    goal: ROLE_META[id].goal,
    private: { weights: weights[id] },
    strategies: STRATEGIES.slice(),
    cooperation: DEFAULT_COOPERATION,
  }));
  return {
    schemaVersion: SCHEMA_VERSION,
    id: 'architecture',
    name: '架构选型',
    question: '它帮你决定团队最终会停在哪种架构组合，以及意见分裂要付多少协调成本。',
    agents,
    rounds: { min: 3, max: 12 },
    payoff: {
      type: 'capability-weights',
      data: {
        dims: DIMS,
        capability,
        incompat: INCOMPAT,
        lambda: params.friction,
      },
    },
    observation: { publicHistory: true, includePrivate: false },
    termination: { maxRounds: 12, stableWindow: 3, epsilon: LIMITS.DEFAULT_EPSILON },
    params: { ...params, teamSize },
    outputs: ['report.md', 'summary.csv', 'trace.json'],
  };
}

/** π_i = 100·Σ w_i,d · v(σ_i,d) − λ·mean_j incompat(σ_i,σ_j)。 */
export function settleArchitecture(scenario, profile) {
  const { capability, incompat, lambda } = scenario.payoff.data;
  const payoffs = {};
  for (const agent of scenario.agents) {
    const own = profile[agent.id];
    const vector = capability[own];
    let base = 0;
    for (let i = 0; i < DIMS.length; i++) base += agent.private.weights[i] * vector[i];
    let friction = 0;
    let count = 0;
    for (const other of scenario.agents) {
      if (other.id === agent.id) continue;
      friction += incompat[own][profile[other.id]];
      count++;
    }
    payoffs[agent.id] = 100 * base - lambda * (count ? friction / count : 0);
  }
  return payoffs;
}
