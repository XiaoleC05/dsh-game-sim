import { SCHEMA_VERSION, DEFAULT_COOPERATION, LIMITS } from '../../shared/constants.js';

/** 三种出招：还技术债 / 按序交付 / 硬编码赶工。 */
export const STRATEGIES = ['refactor', 'ship', 'hack'];
export const STRATEGY_LABELS = { refactor: '还技术债', ship: '按序交付', hack: '硬编码赶工' };

/** 交付收益与债务增量：赶工立刻拿分，把风险推给全队。 */
export const DELIVERY = { refactor: 0.3, ship: 1, hack: 1.6 };
export const DEBT_DELTA = { refactor: -0.4, ship: 0.1, hack: 0.9 };

/** 私人账本：交付对个人考核的权重、对缺陷与返工的敏感度。 */
export const ROLE_LEDGER = {
  backend: { speedValue: 1.2, quality: 0.6 },
  frontend: { speedValue: 1.15, quality: 0.55 },
  qa: { speedValue: 0.7, quality: 1.15 },
  ops: { speedValue: 0.8, quality: 1 },
  pm: { speedValue: 1.3, quality: 0.5 },
};

const ROLE_META = {
  backend: { role: '后端', goal: '接口先跑通，别在细节上拖住联调' },
  frontend: { role: '前端', goal: '页面先能演示，样式和边界后面再补' },
  qa: { role: '测试', goal: '别在最忙的时候把带病版本放出去' },
  ops: { role: '运维', goal: '发版可控，出事能回滚' },
  pm: { role: '项目经理', goal: '里程碑不能滑，先上线再补课' },
};

export const ROLE_POOL = {
  3: ['backend', 'frontend', 'qa'],
  4: ['backend', 'frontend', 'qa', 'ops'],
  5: ['backend', 'frontend', 'qa', 'ops', 'pm'],
};

const DEFAULTS = { teamSize: 4, debt: 0.4, deadline: 0.5, reviewStrict: 0.4 };

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** 造一个交付与技术债场景；同参数必得同场景。 */
export function createDevteam(overrides = {}) {
  const params = { ...DEFAULTS, ...overrides };
  const teamSize = clamp(Math.round(params.teamSize), 3, 5);
  const agents = ROLE_POOL[teamSize].map((id) => ({
    id,
    role: ROLE_META[id].role,
    goal: ROLE_META[id].goal,
    private: { ...ROLE_LEDGER[id] },
    strategies: STRATEGIES.slice(),
    cooperation: DEFAULT_COOPERATION,
  }));
  return {
    schemaVersion: SCHEMA_VERSION,
    id: 'devteam',
    name: '交付与技术债',
    question: '它预测这轮迭代里谁会赶工、谁会还债，以及债务最后压到谁头上。',
    agents,
    rounds: { min: 3, max: 12 },
    payoff: {
      type: 'debt-weakest-link',
      data: {
        debt: clamp(params.debt, 0, 1),
        deadline: clamp(params.deadline, 0, 1),
        reviewStrict: clamp(params.reviewStrict, 0, 1),
      },
    },
    observation: { publicHistory: true, includePrivate: false },
    termination: { maxRounds: 12, stableWindow: 3, epsilon: LIMITS.DEFAULT_EPSILON },
    params: { ...params, teamSize },
    outputs: ['report.md', 'summary.csv', 'trace.json'],
  };
}

/** 交付分按个人权重给，缺陷由全队债务决定，还债给信用，赶工吃评审摩擦。 */
export function settleDevteam(scenario, profile) {
  const { debt, deadline, reviewStrict } = scenario.payoff.data;
  const agents = scenario.agents;
  const deltas = agents.map((agent) => DEBT_DELTA[profile[agent.id]] ?? DEBT_DELTA.ship);
  const totalDebt = Math.max(0, debt + deltas.reduce((a, b) => a + b, 0) / agents.length);
  const payoffs = {};
  agents.forEach((agent) => {
    const own = profile[agent.id];
    const ledger = agent.private;
    const delivery = 100 * ledger.speedValue * (DELIVERY[own] ?? DELIVERY.ship) * (0.6 + 0.8 * deadline);
    const defect = 100 * ledger.quality * 0.6 * totalDebt;
    const credit = own === 'refactor' ? 100 * 0.25 * ledger.quality * Math.min(1, totalDebt) : 0;
    const blame = own === 'hack' ? 100 * reviewStrict * 0.35 : 0;
    payoffs[agent.id] = delivery - defect + credit - blame;
  });
  return payoffs;
}

/** 报告用的聚合指标。 */
export function devteamSnapshot(scenario, profile) {
  const { debt, deadline } = scenario.payoff.data;
  const agents = scenario.agents;
  const deltas = agents.map((agent) => DEBT_DELTA[profile[agent.id]] ?? DEBT_DELTA.ship);
  const totalDebt = Math.max(0, debt + deltas.reduce((a, b) => a + b, 0) / agents.length);
  const counts = {};
  for (const agent of agents) {
    const key = profile[agent.id];
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return {
    debt: Number(totalDebt.toFixed(3)),
    deadline,
    counts,
    rows: agents.map((agent) => ({ id: agent.id, role: agent.role, strategy: profile[agent.id] })),
  };
}
