/**
 * 四个演示场景。每个场景绑定一套预设 Review Skill、默认队列长度和示例问题，
 * 复制后可以改。场景只提供默认值，不参与状态机判定。
 */
import { getSkill, SKILLS } from './skills.js';

function scenario(input) {
  const skill = getSkill(input.skillId);
  return Object.freeze({
    ...input,
    skillName: skill ? skill.name : input.skillId,
    defaultQueueLength: input.defaultQueueLength ?? (skill ? skill.defaultQueueLength : 3),
  });
}

export const SCENARIOS = Object.freeze({
  architecture: scenario({
    id: 'architecture',
    name: '软件架构选型',
    skillId: 'arch-review',
    summary: '在容量、成本、团队能力之间取舍，产出可落地的架构路线。',
    sampleQuestion: '单体订单系统要不要拆微服务？给出选型与迁移路径。',
    sampleConstraints: ['迁移期不能停机', '团队没有 K8s 生产经验', '半年内交付'],
  }),
  'tech-debt': scenario({
    id: 'tech-debt',
    name: '技术债务重构评估',
    skillId: 'debt-refactor',
    summary: '给存量系统排重构顺序，量化收益并控制爆炸半径。',
    sampleQuestion: '四年历史的 Go 单体先重构哪一层？给出顺序与理由。',
    sampleConstraints: ['业务需求不能停', '3 名后端', '不改表结构'],
  }),
  product: scenario({
    id: 'product',
    name: '产品需求可行性评审',
    skillId: 'product-feasibility',
    summary: '判断需求值不值得做，明确范围边界与验收口径。',
    sampleQuestion: '给 B 端后台加 AI 报表助手，两个月能否上线？',
    sampleConstraints: ['不引入外部 SaaS', '数据不出内网', '1 名前端'],
  }),
  crisis: scenario({
    id: 'crisis',
    name: '危机应对预案推演',
    skillId: 'crisis-playbook',
    summary: '事故第一小时的处置时序、决策权与对外口径。',
    sampleQuestion: '支付链路大促当天 30% 超时，第一小时怎么处置？',
    sampleConstraints: ['不能回滚版本', '客服 2 人值班', '公告需法务确认'],
  }),
});

export const SCENARIO_IDS = Object.freeze(Object.keys(SCENARIOS));

export function isKnownScenarioId(id) {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(SCENARIOS, id);
}

export function getScenario(id) {
  return isKnownScenarioId(id) ? SCENARIOS[id] : null;
}

/** 场景 → 技能 → 默认队列长度的完整默认集，新建任务时一次取齐。 */
export function scenarioDefaults(id) {
  const item = getScenario(id);
  if (!item) return null;
  const skill = getSkill(item.skillId);
  return {
    scenarioId: item.id,
    scenarioName: item.name,
    skillId: item.skillId,
    skillName: item.skillName,
    queueLength: item.defaultQueueLength,
    question: item.sampleQuestion,
    constraints: [...item.sampleConstraints],
    // 场景只推荐自己那套技能，用户仍可以在新建任务时换任意一套。
    skillIds: Object.keys(SKILLS),
    skill: skill ? skill.id : null,
  };
}
