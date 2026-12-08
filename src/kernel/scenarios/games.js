import { SCHEMA_VERSION, DEFAULT_COOPERATION, LIMITS } from '../../shared/constants.js';

// 通用骨架：不预设具体故事，只给「谁在争什么」的三种数学结构。
// life 与 dev 共用同一套收益内核，差别只在角色、策略名与参数。

export const DOMAIN_LABELS = { life: '日常生活', dev: '软件工程', general: '通用' };

export const KIND_LABELS = {
  'split-cost': '分摊成本',
  race: '抢同一份资源',
  coordination: '对齐同一套做法',
};

/** 角色文案 + 私人权重，骨架里直接引用。 */
export const SKELETONS = [
  {
    key: 'align',
    domain: 'general',
    name: '方案分歧',
    question: '一群人在两个方案之间能不能达成一致，还是各按各的来。',
    keywords: ['选哪个', '要不要', '怎么定', '分歧', '投票', '定不下来', '意见不统一'],
    strategies: ['a', 'b', 'wait'],
    strategyLabels: { a: '方案 A', b: '方案 B', wait: '等大家定' },
    kind: 'coordination',
    data: { matchBonus: 20, mismatchShare: 0.55, rework: 0.15, waitShare: 0.55 },
    roles: [
      { id: 'first', role: '先表态的人', goal: '先把方向定下来，别再拖', private: { a: 1, b: 0.5 } },
      { id: 'second', role: '唱反调的', goal: '证明另一个方案更稳', private: { a: 0.45, b: 1 } },
      { id: 'third', role: '中间派', goal: '跟多数人走，别背锅', private: { a: 0.8, b: 0.8 } },
    ],
  },
  {
    key: 'aa-cost',
    domain: 'life',
    name: '费用分摊',
    question: '这顿饭/这次拼单最后谁出钱，还是散伙。',
    keywords: ['AA', 'aa', '分摊', '拼单', '凑单', '水电', '团购', '谁出钱', '买单', '轮流请'],
    strategies: ['lead', 'join', 'dodge'],
    strategyLabels: { lead: '牵头', join: '跟着分摊', dodge: '装死' },
    kind: 'split-cost',
    data: { totalCost: 0.9, leadCredit: 12, freeRideShare: 0.4 },
    roles: [
      { id: 'organizer', role: '组局的人', goal: '想把事办成，但也别让自己一个人掏', private: { cost: 0.07, shame: 0.12, share: 1 } },
      { id: 'follower', role: '老实人', goal: '该摊多少摊多少，别被当冤大头', private: { cost: 0.1, shame: 0.22, share: 1 } },
      { id: 'shrewd', role: '精明人', goal: '能蹭就蹭，被点名再说', private: { cost: 0.12, shame: 0.08, share: 1 } },
    ],
  },
  {
    key: 'queue',
    domain: 'life',
    name: '排队与占位',
    question: '谁会提前去占位，挤在一起时谁吃亏。',
    keywords: ['排队', '占座', '抢票', '早到', '先到先得', '插队', '号', '窗口'],
    strategies: ['early', 'ontime', 'late'],
    strategyLabels: { early: '提前占', ontime: '按点去', late: '晚点去' },
    kind: 'race',
    data: { congestion: 25, ontimeShare: 0.45, lateShare: 0.2 },
    roles: [
      { id: 'eager', role: '早到的人', goal: '时间不值钱，位置一定要拿到', private: { prize: 1, cost: 0.1, risk: 0.04 } },
      { id: 'worker', role: '上班族', goal: '请假成本高，能不早就别早', private: { prize: 0.9, cost: 0.4, risk: 0.1 } },
      { id: 'student', role: '学生党', goal: '时间相对灵活，别白跑一趟', private: { prize: 0.75, cost: 0.22, risk: 0.07 } },
    ],
  },
  {
    key: 'weekend',
    domain: 'life',
    name: '周末安排',
    question: '一群人能不能落到同一个安排上，还是各玩各的。',
    keywords: ['周末', '去哪吃', '聚会', '行程', '安排', '约', '群聊', '意见不合'],
    strategies: ['home', 'out', 'wait'],
    strategyLabels: { home: '主张宅', out: '主张出门', wait: '等大家定' },
    kind: 'coordination',
    data: { matchBonus: 20, mismatchShare: 0.5, rework: 0.15, waitShare: 0.6 },
    roles: [
      { id: 'homie', role: '想宅的', goal: '别折腾，在家最省事', private: { home: 1, out: 0.5 } },
      { id: 'explorer', role: '想出去的', goal: '周末不出门等于没休息', private: { home: 0.45, out: 1 } },
      { id: 'follower', role: '随大流的', goal: '跟多数人走，别落单', private: { home: 0.8, out: 0.8 } },
    ],
  },
  {
    key: 'review',
    domain: 'dev',
    name: '评审对齐',
    question: '这份改动会不会合进去，卡在谁手上。',
    keywords: ['评审', 'code review', 'review', '合并', '合入', 'PR', '提测', '驳回'],
    strategies: ['approve', 'comment', 'block'],
    strategyLabels: { approve: '直接过', comment: '提意见', block: '拦下' },
    kind: 'coordination',
    data: { matchBonus: 20, mismatchShare: 0.5, rework: 0.2, waitShare: 0.55 },
    roles: [
      { id: 'author', role: '改动作者', goal: '这版能合进去，别再来一轮', private: { approve: 1, block: 0.3, comment: 0.6 } },
      { id: 'reviewer', role: '评审人', goal: '别放过明显问题，也别卡流程', private: { approve: 0.6, block: 0.9, comment: 0.9 } },
      { id: 'owner', role: '模块负责人', goal: '这块地别出事，责任别落我头上', private: { approve: 0.55, block: 0.85, comment: 0.8 } },
    ],
  },
  {
    key: 'release',
    domain: 'dev',
    name: '发布窗口',
    question: '谁会抢着先发，挤在同一窗口时谁承担回滚。',
    keywords: ['发布', '上线', '发版', '发版窗口', '窗口', '抢占', '首发', '先发', '押后', '回滚', '灰度', '周四', '周五'],
    strategies: ['early', 'ontime', 'late'],
    strategyLabels: { early: '抢首发', ontime: '按计划', late: '押后发' },
    kind: 'race',
    data: { congestion: 30, ontimeShare: 0.5, lateShare: 0.15 },
    roles: [
      { id: 'feature', role: '功能团队', goal: '这版必须发出去，指标压着', private: { prize: 1, cost: 0.12, risk: 0.06 } },
      { id: 'platform', role: '平台团队', goal: '别和别人的变更撞车', private: { prize: 0.85, cost: 0.3, risk: 0.14 } },
      { id: 'sre', role: '值班', goal: '出事少一点，回滚别落我头上', private: { prize: 0.6, cost: 0.35, risk: 0.25 } },
    ],
  },
  {
    key: 'integration',
    domain: 'dev',
    name: '联调分摊',
    question: '谁先起联调环境、谁在等现成的，最后谁被迫兜底。',
    keywords: ['联调', '接口对接', '环境', 'mock', '谁先起', '兜底', '上下游', '依赖'],
    strategies: ['lead', 'join', 'dodge'],
    strategyLabels: { lead: '先起环境', join: '一起接', dodge: '等现成的' },
    kind: 'split-cost',
    data: { totalCost: 1, leadCredit: 14, freeRideShare: 0.35 },
    roles: [
      { id: 'upstream', role: '上游', goal: '我出接口，别被反复改需求', private: { cost: 0.09, shame: 0.12, share: 1 } },
      { id: 'downstream', role: '下游', goal: '等环境能用就接，别空转', private: { cost: 0.13, shame: 0.2, share: 1 } },
      { id: 'tester', role: '测试', goal: '要有能跑的环境，不然没法验', private: { cost: 0.11, shame: 0.3, share: 1 } },
    ],
  },
];

export const SKELETON_KEYS = SKELETONS.map((item) => item.key);

export function findSkeleton(key) {
  return SKELETONS.find((item) => item.key === key);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** 按骨架造场景：id 统一 auto:<key>，参数可覆盖 data。 */
export function createGame(key, overrides = {}) {
  const skeleton = findSkeleton(key);
  if (!skeleton) throw new Error('未知骨架：' + String(key));
  const data = { ...skeleton.data };
  for (const [name, value] of Object.entries(overrides)) {
    if (typeof value === 'number' && Number.isFinite(value)) data[name] = clamp(value, 0, 5);
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    id: 'auto:' + skeleton.key,
    name: skeleton.name,
    question: skeleton.question,
    agents: skeleton.roles.map((role) => ({
      id: role.id,
      role: role.role,
      goal: role.goal,
      private: { ...role.private },
      strategies: skeleton.strategies.slice(),
      cooperation: DEFAULT_COOPERATION,
    })),
    rounds: { min: 3, max: 12 },
    payoff: { type: skeleton.kind, data },
    observation: { publicHistory: true, includePrivate: false },
    termination: { maxRounds: 12, stableWindow: 3, epsilon: LIMITS.DEFAULT_EPSILON },
    params: { skeleton: skeleton.key, domain: skeleton.domain, ...data },
    outputs: ['report.md', 'summary.csv', 'trace.json'],
  };
}

/** 分摊成本：有人牵头才有产出，装死的蹭得到但付社交成本。 */
function settleSplitCost(scenario, profile, skeleton) {
  const { totalCost, leadCredit, freeRideShare } = scenario.payoff.data;
  const labels = skeleton.strategyLabels;
  void labels;
  const agents = scenario.agents;
  const participants = agents.filter((agent) => profile[agent.id] !== 'dodge').length;
  const value = participants > 0 ? 100 : 0;
  const share = participants > 0 ? value / participants : 0;
  const payoffs = {};
  for (const agent of agents) {
    const own = profile[agent.id];
    if (own === 'dodge') {
      payoffs[agent.id] =
        freeRideShare * share - 100 * agent.private.shame * (participants > 0 ? 1 : 0);
    } else {
      const cost = 100 * agent.private.cost * (totalCost / Math.max(1, participants));
      payoffs[agent.id] = share - cost + (own === 'lead' ? leadCredit : 0);
    }
  }
  return payoffs;
}

/** 抢资源：先到者拿大头，挤的人越多每人越亏。 */
function settleRace(scenario, profile) {
  const { congestion, ontimeShare, lateShare } = scenario.payoff.data;
  const agents = scenario.agents;
  const early = agents.filter((agent) => profile[agent.id] === 'early').length;
  const payoffs = {};
  for (const agent of agents) {
    const own = profile[agent.id];
    const prize = 100 * agent.private.prize;
    if (own === 'early') {
      payoffs[agent.id] = prize - 100 * agent.private.cost - congestion * Math.max(0, early - 1) - 100 * agent.private.risk * Math.max(0, early - 1);
    } else if (own === 'ontime') {
      payoffs[agent.id] = prize * ontimeShare;
    } else {
      payoffs[agent.id] = prize * lateShare;
    }
  }
  return payoffs;
}

/** 对齐做法：跟多数派走有协调收益，偏离要付返工成本。 */
function settleCoordination(scenario, profile) {
  const { matchBonus, mismatchShare, rework, waitShare } = scenario.payoff.data;
  const agents = scenario.agents;
  const votes = {};
  for (const agent of agents) {
    const own = profile[agent.id];
    if (own !== 'wait') votes[own] = (votes[own] ?? 0) + 1;
  }
  const camps = Object.entries(votes).sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
  const majority = camps.length > 0 && (camps.length === 1 || camps[0][1] > camps[1][1]) ? camps[0][0] : null;
  const payoffs = {};
  for (const agent of agents) {
    const own = profile[agent.id];
    const fit = own === 'wait' ? Math.max(agent.private.home ?? 0, agent.private.out ?? 0, agent.private.approve ?? 0, agent.private.comment ?? 0, agent.private.block ?? 0) : (agent.private[own] ?? 0.5);
    if (own === 'wait') {
      payoffs[agent.id] = 100 * fit * waitShare;
    } else if (majority === null) {
      payoffs[agent.id] = 100 * fit * 0.8;
    } else if (majority === own) {
      payoffs[agent.id] = 100 * fit + matchBonus;
    } else {
      payoffs[agent.id] = 100 * fit * mismatchShare - 100 * rework;
    }
  }
  return payoffs;
}

/** 按 payoff.type 分发到通用内核。 */
export function settleGame(scenario, profile) {
  const skeleton = findSkeleton(scenario.params?.skeleton ?? '');
  if (!skeleton) throw new Error('骨架丢失：' + String(scenario.params?.skeleton));
  if (scenario.payoff.type === 'split-cost') return settleSplitCost(scenario, profile, skeleton);
  if (scenario.payoff.type === 'race') return settleRace(scenario, profile);
  if (scenario.payoff.type === 'coordination') return settleCoordination(scenario, profile);
  throw new Error('未知通用内核：' + String(scenario.payoff.type));
}

/** 报告用的聚合指标。 */
export function gameSnapshot(scenario, profile) {
  const skeleton = findSkeleton(scenario.params?.skeleton ?? '');
  const counts = {};
  for (const agent of scenario.agents) {
    const key = profile[agent.id];
    counts[key] = (counts[key] ?? 0) + 1;
  }
  const summary = {};
  if (scenario.payoff.type === 'split-cost') {
    const participants = scenario.agents.filter((agent) => profile[agent.id] !== 'dodge').length;
    summary.参与人数 = participants;
    summary.人均成本 = participants > 0 ? Number((scenario.payoff.data.totalCost / participants).toFixed(3)) : 0;
  } else if (scenario.payoff.type === 'race') {
    summary.挤在同一窗口 = scenario.agents.filter((agent) => profile[agent.id] === 'early').length;
  } else {
    const votes = Object.entries(counts).filter(([key]) => key !== 'wait');
    votes.sort((a, b) => b[1] - a[1]);
    summary.多数派 = votes.length > 0 ? votes[0][0] : '未形成';
    summary.观望人数 = counts.wait ?? 0;
  }
  return {
    domain: skeleton.domain,
    domainLabel: DOMAIN_LABELS[skeleton.domain],
    kind: scenario.payoff.type,
    kindLabel: KIND_LABELS[scenario.payoff.type],
    counts,
    summary,
    rows: scenario.agents.map((agent) => ({
      id: agent.id,
      role: agent.role,
      strategy: profile[agent.id],
      label: skeleton.strategyLabels[profile[agent.id]] ?? profile[agent.id],
    })),
  };
}