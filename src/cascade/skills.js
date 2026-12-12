/**
 * 预设 Review Skill 库。
 * 每套技能固定三条硬性标准（约束完备性、逻辑与事实可靠性、风险与边界覆盖），
 * 并强制"先列 1–2 条风险，再给 PASS 或 DISAGREE"——这是抑制附和的唯一硬手段。
 * 用户覆盖只发生在任务副本上，这里的原文永远不变。
 */
import { LIMITS } from './shared/constants.js';

const STANDARDS = Object.freeze([
  '约束完备性：方案是否覆盖了题干与约束里列出的全部硬条件',
  '逻辑与事实可靠性：推理链是否自洽，关键事实是否有出处或可验证前提',
  '风险与边界覆盖：失败模式、边界条件与回退路径是否被写出来',
]);

function skill(input) {
  return Object.freeze({
    standards: STANDARDS,
    thresholds: { minRisks: LIMITS.MIN_RISKS, maxRisks: LIMITS.MAX_RISKS, disagreeWhen: input.disagreeWhen },
    ...input,
  });
}

export const SKILLS = Object.freeze({
  'arch-review': skill({
    id: 'arch-review',
    name: '软件架构评审',
    scenarioId: 'architecture',
    description: '面向架构选型与技术栈决策，重点压容量、成本、团队能力与演进路径。',
    dimensions: ['容量与伸缩', '一致性与可用性', '成本与运维', '团队掌握度', '演进与回退'],
    disagreeWhen: '存在未被方案回应的容量、一致性或迁移风险，且会改变选型结论',
    defaultQueueLength: 4,
    sampleQuestion: '我们是一个 8 人团队，要把单体订单系统迁到微服务，同时保证双十一峰值 3 万 TPS，选型应该怎么定？',
    sampleConstraints: ['迁移期不能停机', '团队没有 Kubernetes 生产经验', '半年内要交付'],
    instruction: [
      '你是软件架构评审者。审查给定的「待审方案」，按以下三条标准逐条核对：',
      '1. 约束完备性；2. 逻辑与事实可靠性；3. 风险与边界覆盖。',
      '审查顺序不可调换：先列出 1–2 条潜在风险或漏洞，再给出结论。',
      '风险足以要求修改方案时，status 取 DISAGREE 并写入 issues；核验后认为可以接受时，status 取 PASS，风险标记为已核验且不进入 issues。',
      '不要重写方案，只判定与指出问题。',
    ].join('\n'),
  }),
  'debt-refactor': skill({
    id: 'debt-refactor',
    name: '技术债务重构评估',
    scenarioId: 'tech-debt',
    description: '面向存量系统的重构排序，重点看收益、爆炸半径与可回滚性。',
    dimensions: ['债务成因', '收益量化', '爆炸半径', '回滚成本', '交付节奏'],
    disagreeWhen: '重构顺序会让高爆炸半径改动缺少回滚路径，或收益无法量化',
    defaultQueueLength: 3,
    sampleQuestion: '一个跑了四年的 Go 单体，测试覆盖 31%，接口层和存储层耦合，先重构哪一块？',
    sampleConstraints: ['季度内不能停业务需求', '只有 3 名后端', '数据库不能改表结构'],
    instruction: [
      '你是技术债务重构评估者。审查给定的「待审方案」，按三条标准核对：约束完备性、逻辑与事实可靠性、风险与边界覆盖。',
      '审查顺序不可调换：先列出 1–2 条潜在风险或漏洞，再给出结论。',
      '风险要求改方案则 DISAGREE 并写 issues，可接受则 PASS 并把风险标为已核验。',
      '特别检查：收益是否可量化、爆炸半径是否被写清、是否有回滚路径。',
    ].join('\n'),
  }),
  'product-feasibility': skill({
    id: 'product-feasibility',
    name: '产品可行性评审',
    scenarioId: 'product',
    description: '面向需求立项，重点压用户价值、范围边界与验收口径。',
    dimensions: ['用户价值', '范围边界', '依赖与集成', '验收口径', '投入产出'],
    disagreeWhen: '验收口径缺失或范围边界与依赖冲突，导致无法判定交付完成',
    defaultQueueLength: 4,
    sampleQuestion: '给现有 B 端后台加一个 AI 报表助手，两个月上线，值不值得做？怎么做？',
    sampleConstraints: ['不能引入新的外部 SaaS', '数据不能出内网', '只有一个前端'],
    instruction: [
      '你是产品可行性评审者。审查给定的「待审方案」，按三条标准核对：约束完备性、逻辑与事实可靠性、风险与边界覆盖。',
      '审查顺序不可调换：先列出 1–2 条潜在风险或漏洞，再给出结论。',
      '风险要求改方案则 DISAGREE 并写 issues，可接受则 PASS。',
      '特别检查：用户价值是否有可验证的判据、范围边界是否明确、验收口径是否可执行。',
    ].join('\n'),
  }),
  'crisis-playbook': skill({
    id: 'crisis-playbook',
    name: '应急预案审计',
    scenarioId: 'crisis',
    description: '面向线上事故与危机处置，重点压响应时序、决策权与对外口径。',
    dimensions: ['检测时效', '处置时序', '决策权归属', '对外沟通', '复盘与改进'],
    disagreeWhen: '关键时序缺少责任人或对外口径缺失，事故中会出现推诿或误报',
    defaultQueueLength: 5,
    sampleQuestion: '核心支付链路大促当天出现 30% 超时，第一小时的应急预案怎么走？',
    sampleConstraints: ['不能回滚到上一个版本', '客服只有 2 人值班', '对外公告需法务确认'],
    instruction: [
      '你是应急预案审计者。审查给定的「待审方案」，按三条标准核对：约束完备性、逻辑与事实可靠性、风险与边界覆盖。',
      '审查顺序不可调换：先列出 1–2 条潜在风险或漏洞，再给出结论。',
      '风险要求改方案则 DISAGREE 并写 issues，可接受则 PASS。',
      '特别检查：每一段时序是否有人负责、决策权是否单一、对外口径是否先于技术修复准备好。',
    ].join('\n'),
  }),
});

export const SKILL_IDS = Object.freeze(Object.keys(SKILLS));

/**
 * 空技能：评测第 2 组（无 Review Skill 的串联审查）用它。
 * 只保留输出格式约束，三条标准与审查维度都不加载。
 */
export const BLANK_SKILL = Object.freeze({
  id: 'blank',
  name: '无技能',
  scenarioId: null,
  description: '不加载任何预设 Review Skill，仅保留输出格式约束。',
  standards: Object.freeze([]),
  dimensions: Object.freeze([]),
  thresholds: { minRisks: 0, maxRisks: 0, disagreeWhen: '自行判断' },
  instruction: '直接审查方案，按自己的标准给出结论。',
  prompt: null,
  customized: false,
});

export function isKnownSkillId(id) {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(SKILLS, id);
}

export function getSkill(id) {
  return isKnownSkillId(id) ? SKILLS[id] : null;
}

function pickArray(value, fallback) {
  if (!Array.isArray(value)) return fallback;
  const rows = value.map((item) => String(item ?? '').trim()).filter(Boolean);
  return rows.length > 0 ? rows : fallback;
}

/**
 * 把任务级覆盖合到技能副本上。预设对象本身不被修改：面板可能同时开着两个任务。
 * @param {string} skillId
 * @param {object|null} override
 */
export function resolveSkill(skillId, override = null) {
  const base = getSkill(skillId);
  if (!base) return null;
  const patch = override && typeof override === 'object' ? override : {};
  const thresholds = { ...base.thresholds };
  const incoming = patch.thresholds && typeof patch.thresholds === 'object' ? patch.thresholds : {};
  for (const key of ['minRisks', 'maxRisks']) {
    const value = Number(incoming[key]);
    if (Number.isFinite(value) && value >= 1) thresholds[key] = Math.min(4, Math.round(value));
  }
  if (thresholds.minRisks > thresholds.maxRisks) thresholds.maxRisks = thresholds.minRisks;
  if (typeof incoming.disagreeWhen === 'string' && incoming.disagreeWhen.trim()) {
    thresholds.disagreeWhen = incoming.disagreeWhen.trim();
  }
  const instruction = typeof patch.instruction === 'string' && patch.instruction.trim()
    ? patch.instruction.trim()
    : base.instruction;
  return {
    ...base,
    dimensions: pickArray(patch.dimensions, base.dimensions),
    thresholds,
    instruction,
    prompt: typeof patch.prompt === 'string' && patch.prompt.trim() ? patch.prompt.trim() : null,
    customized: Boolean(patch.instruction || patch.dimensions || patch.thresholds || patch.prompt),
  };
}

/** 审查提示的技能段：标准 + 维度 + 阈值 + 硬性输出格式。 */
export function describeSkill(skill) {
  if (!skill.standards || skill.standards.length === 0) {
    // 评测第 2 组：不加载预设技能，只保留输出格式。
    return ['本组不加载预设 Review Skill，按你自己的标准审查。', skill.instruction].filter(Boolean).join('\n');
  }
  const rows = [
    '三条硬性标准：',
    ...skill.standards.map((line) => '- ' + line),
    '',
    '审查维度：' + skill.dimensions.join('、'),
    '风险条数：不少于 ' + skill.thresholds.minRisks + ' 条且不多于 ' + skill.thresholds.maxRisks + ' 条。',
    '记为 DISAGREE 的条件：' + skill.thresholds.disagreeWhen,
    '',
    skill.instruction,
  ];
  return rows.join('\n');
}
