/**
 * 任务工厂：把面板表单或工具入参规范化成 Task。
 * 校验集中在这里，引擎只接收已合法的任务。
 */
import { ERRORS, LIMITS, SPACE, TASK_STATUS, NODE_ROLE } from './shared/constants.js';
import { isKnownScenarioId, SCENARIOS } from './scenarios.js';
import { isKnownSkillId } from './skills.js';
import { DEFAULT_POOL, normalizeQueue, validateQueue } from './pool.js';
import { newTaskId } from './store.js';

function text(value, limit = 8000) {
  return String(value ?? '').trim().slice(0, limit);
}

function textList(value, limit = 24) {
  if (!Array.isArray(value)) return [];
  return value.map((item) => text(item, 400)).filter(Boolean).slice(0, limit);
}

function clampNumber(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

function normalizeOverride(value) {
  if (!value || typeof value !== 'object') return null;
  const patch = {
    instruction: text(value.instruction, 4000) || undefined,
    dimensions: textList(value.dimensions, 12),
    prompt: text(value.prompt, 4000) || undefined,
  };
  const thresholds = value.thresholds && typeof value.thresholds === 'object' ? value.thresholds : null;
  if (thresholds) {
    const minRisks = Number(thresholds.minRisks);
    const maxRisks = Number(thresholds.maxRisks);
    const disagreeWhen = text(thresholds.disagreeWhen, 400);
    patch.thresholds = {
      ...(Number.isFinite(minRisks) && minRisks >= 1 ? { minRisks: Math.min(4, Math.round(minRisks)) } : {}),
      ...(Number.isFinite(maxRisks) && maxRisks >= 1 ? { maxRisks: Math.min(4, Math.round(maxRisks)) } : {}),
      ...(disagreeWhen ? { disagreeWhen } : {}),
    };
  }
  const empty = !patch.instruction && !patch.prompt && patch.dimensions.length === 0 && !patch.thresholds;
  return empty ? null : patch;
}

/**
 * @param {object} input
 * @returns {{ ok: true, task: object } | { ok: false, message: string }}
 */
export function buildTask(input = {}, options = {}) {
  const question = text(input.question, 8000);
  if (!question) return { ok: false, message: '问题不能为空' };
  const scenarioId = text(input.scenarioId, 60) || 'architecture';
  if (!isKnownScenarioId(scenarioId)) return { ok: false, message: ERRORS.UNKNOWN_SCENARIO + '：' + scenarioId };
  const scenario = SCENARIOS[scenarioId];
  const skillId = text(input.skillId, 60) || scenario.skillId;
  if (!isKnownSkillId(skillId)) return { ok: false, message: ERRORS.UNKNOWN_SKILL + '：' + skillId };

  const defaultLength = scenario.defaultQueueLength;
  const queueInput = Array.isArray(input.queue) && input.queue.length > 0
    ? input.queue
    : Array.from({ length: defaultLength }, (_, index) => ({
        // 默认队列取池里不同模型，避免拼出重复 model_id 的非法队列。
        modelId: DEFAULT_POOL[index % DEFAULT_POOL.length].modelId,
        fallbackModelId: null,
      }));
  const queue = normalizeQueue(queueInput);
  const verdict = validateQueue(queue, { allowSingle: Boolean(options.allowSingle) });
  if (!verdict.ok) return { ok: false, message: verdict.message };

  const owner = input.owner ?? options.owner ?? { id: 'local', name: '本机用户' };
  const now = options.now ?? new Date();
  const limits = {
    nodeTimeoutMs: clampNumber(input?.limits?.nodeTimeoutMs, LIMITS.NODE_TIMEOUT_MS, 5_000, 300_000),
    tokenLimit: clampNumber(input?.limits?.tokenLimit, LIMITS.DEFAULT_TOKEN_LIMIT, 100, 10_000_000),
    maxRerun: clampNumber(input?.limits?.maxRerun, LIMITS.MAX_RERUN, 0, 3),
    blind: input?.limits?.blind === false ? false : true,
    // 评测专用开关：skillEnabled=false 走无技能串联，fullContext=true 走全量上下文消融。
    skillEnabled: input?.limits?.skillEnabled === false ? false : true,
    fullContext: input?.limits?.fullContext === true,
  };

  const task = {
    id: String(input.id ?? newTaskId(now)),
    title: text(input.title, 200) || question.slice(0, 60),
    question,
    constraints: textList(input.constraints),
    scenarioId,
    skillId,
    skillOverride: normalizeOverride(input.skillOverride),
    queue,
    space: input.space === SPACE.PUBLIC ? SPACE.PUBLIC : SPACE.PRIVATE,
    sharedWith: textList(input.sharedWith, 20),
    owner: { id: String(owner.id ?? 'local'), name: String(owner.name ?? '本机用户') },
    limits,
    status: TASK_STATUS.DRAFT,
    latestRoundId: null,
    roundIds: [],
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
  return { ok: true, task };
}

/**
 * 任务生命周期补丁：只允许改标题、空间与共享名单。
 * 问题/约束/队列/技能要改走分叉，原轨迹必须保留。
 * @returns {{ok: true, patch: object} | {ok: false, message: string}}
 */
export function normalizeTaskPatch(input = {}) {
  const patch = {};
  if (typeof input.title === 'string' && input.title.trim()) patch.title = text(input.title, 200);
  if (input.space !== undefined) {
    if (input.space !== SPACE.PRIVATE && input.space !== SPACE.PUBLIC) {
      return { ok: false, message: '空间只能是 private 或 public' };
    }
    patch.space = input.space;
  }
  if (input.sharedWith !== undefined) {
    if (!Array.isArray(input.sharedWith)) return { ok: false, message: 'sharedWith 必须是字符串数组' };
    patch.sharedWith = textList(input.sharedWith, 20).map((item) => item.slice(0, 40));
  }
  if (Object.keys(patch).length === 0) return { ok: false, message: '没有可改的字段：title / space / sharedWith' };
  return { ok: true, patch };
}

/** 面板回显用的任务摘要：不含提示原文，避免列表接口过重。 */
export function summarizeTask(task) {
  if (!task) return null;
  const length = Array.isArray(task.queue) ? task.queue.length : 0;
  return {
    id: task.id,
    title: task.title,
    scenarioId: task.scenarioId,
    skillId: task.skillId,
    space: task.space,
    sharedWith: Array.isArray(task.sharedWith) ? task.sharedWith : [],
    owner: task.owner,
    status: task.status,
    queueLength: length,
    models: (task.queue ?? []).map((node) => node.modelId),
    latestRoundId: task.latestRoundId ?? null,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    limits: task.limits,
  };
}

/** 队列角色分布：面板画状态图和报告表头都用它。 */
export function queueRoles(task) {
  return (task?.queue ?? []).map((node, index) => ({
    nodeId: node.nodeId ?? 'M' + (index + 1),
    role: node.role ?? NODE_ROLE.REVIEWER,
    modelId: node.modelId,
  }));
}
