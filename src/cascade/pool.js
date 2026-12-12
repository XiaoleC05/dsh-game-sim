/**
 * 模型池与队列编排。
 * 队列合法性在这里判定：长度 3–5、model_id 唯一（备选模型也占名额）、角色由位置决定。
 * 引擎不做二次猜测，启动前只调用 validateQueue。
 */
import { ERRORS, LIMITS, NODE_ROLE } from './shared/constants.js';

/** 中转站可维护的模型清单；面板新建任务时从这里选，也可以手填模型名。 */
export const DEFAULT_POOL = Object.freeze([
  { modelId: 'deepseek-v4-flash', vendor: 'deepseek', label: 'DeepSeek V4 Flash', traits: ['快', '短输出'] },
  { modelId: 'deepseek-v4', vendor: 'deepseek', label: 'DeepSeek V4', traits: ['长推理'] },
  { modelId: 'gpt-5.1', vendor: 'openai', label: 'GPT-5.1', traits: ['发散'] },
  { modelId: 'gpt-5-mini', vendor: 'openai', label: 'GPT-5 mini', traits: ['快'] },
  { modelId: 'claude-sonnet-4.6', vendor: 'anthropic', label: 'Claude Sonnet 4.6', traits: ['审计', '稳健'] },
  { modelId: 'gemini-3-pro', vendor: 'google', label: 'Gemini 3 Pro', traits: ['归纳'] },
  { modelId: 'qwen3-max', vendor: 'alibaba', label: 'Qwen3 Max', traits: ['中文', '归纳'] },
  { modelId: 'kimi-k2', vendor: 'moonshot', label: 'Kimi K2', traits: ['长文'] },
]);

/** 四套异构搭配预设，用户把预设映射到已配置模型后可以再拖拽改顺序。 */
export const LINEUP_PRESETS = Object.freeze([
  {
    id: 'divergent-reason-inductive',
    name: '发散提案 + 推理审查 + 归纳裁决',
    intent: '提案要广，审查要深，裁决要收。',
    models: ['gpt-5.1', 'deepseek-v4', 'qwen3-max'],
  },
  {
    id: 'robust-audit-inductive',
    name: '稳健提案 + 审计审查 + 归纳裁决',
    intent: '提案求稳，只让审计型模型找漏洞。',
    models: ['claude-sonnet-4.6', 'deepseek-v4', 'qwen3-max'],
  },
  {
    id: 'short-chain',
    name: '短输出审查链',
    intent: '队列压到 3 个节点，用快模型换时延。',
    models: ['deepseek-v4-flash', 'gpt-5-mini', 'qwen3-max'],
  },
  {
    id: 'cross-vendor',
    name: '跨厂商交替审查',
    intent: '五个节点跨四家厂商，降低同族附和。',
    models: ['gpt-5.1', 'claude-sonnet-4.6', 'deepseek-v4', 'gemini-3-pro', 'qwen3-max'],
  },
]);

export function listPool(extra = []) {
  const seen = new Set(DEFAULT_POOL.map((item) => item.modelId));
  const rows = [...DEFAULT_POOL];
  for (const item of Array.isArray(extra) ? extra : []) {
    const modelId = String(item?.modelId ?? item?.model ?? '').trim();
    if (!modelId || seen.has(modelId)) continue;
    seen.add(modelId);
    rows.push({ modelId, vendor: String(item?.vendor ?? 'custom'), label: String(item?.label ?? modelId), traits: [] });
  }
  return rows;
}

export function vendorOf(modelId, pool = DEFAULT_POOL) {
  const hit = pool.find((item) => item.modelId === modelId);
  return hit ? hit.vendor : 'unknown';
}

/** 位置决定角色：首格提案、末格裁决、中间全部审查。 */
export function roleAt(index, length) {
  if (index === 0) return NODE_ROLE.PROPOSER;
  if (index === length - 1) return NODE_ROLE.JUDGE;
  return NODE_ROLE.REVIEWER;
}

/**
 * 规范化队列：补 nodeId 与 role，保留用户给的顺序。
 * @param {Array<{modelId?: string, fallbackModelId?: string}>} input
 */
export function normalizeQueue(input) {
  const rows = Array.isArray(input) ? input : [];
  return rows.map((item, index) => ({
    nodeId: 'M' + (index + 1),
    modelId: String(item?.modelId ?? '').trim(),
    fallbackModelId: String(item?.fallbackModelId ?? '').trim() || null,
    role: roleAt(index, rows.length),
  }));
}

/**
 * 启动前校验。返回 { ok, code, message }，引擎拿到 ok=false 就拒绝启动。
 * 单模型直出（评测第 1 组）走 allowSingle，其余一律 3–5。
 */
export function validateQueue(input, options = {}) {
  const queue = Array.isArray(input) ? input : [];
  if (options.allowSingle && queue.length === 1) {
    const only = queue[0];
    if (!only || !String(only.modelId ?? '').trim()) return { ok: false, code: 'QUEUE_EMPTY_MODEL', message: ERRORS.QUEUE_EMPTY_MODEL };
    return { ok: true, code: null, message: null };
  }
  if (queue.length < LIMITS.MIN_QUEUE) return { ok: false, code: 'QUEUE_TOO_SHORT', message: ERRORS.QUEUE_TOO_SHORT };
  if (queue.length > LIMITS.MAX_QUEUE) return { ok: false, code: 'QUEUE_TOO_LONG', message: ERRORS.QUEUE_TOO_LONG };
  const seen = new Map();
  for (const item of queue) {
    const modelId = String(item?.modelId ?? '').trim();
    if (!modelId) return { ok: false, code: 'QUEUE_EMPTY_MODEL', message: ERRORS.QUEUE_EMPTY_MODEL };
    const slots = [modelId];
    const fallback = String(item?.fallbackModelId ?? '').trim();
    if (fallback) slots.push(fallback);
    for (const slot of slots) {
      if (seen.has(slot)) {
        return {
          ok: false,
          code: 'QUEUE_DUPLICATE',
          message: ERRORS.QUEUE_DUPLICATE + '：' + slot + ' 已在 ' + seen.get(slot) + ' 出现',
        };
      }
      seen.set(slot, String(item?.nodeId ?? '队列项'));
    }
  }
  return { ok: true, code: null, message: null };
}

/** 按搭配预设生成队列；不足 3 个时补默认模型，保证预设永远可用。 */
export function queueFromPreset(presetId, options = {}) {
  const preset = LINEUP_PRESETS.find((item) => item.id === presetId);
  const models = preset ? [...preset.models] : [];
  const length = Math.min(LIMITS.MAX_QUEUE, Math.max(LIMITS.MIN_QUEUE, models.length || LIMITS.MIN_QUEUE));
  while (models.length < length) models.push(DEFAULT_POOL[0].modelId);
  return normalizeQueue(models.slice(0, length).map((modelId) => ({ modelId, fallbackModelId: null })));
}

/** 队列视角的模型清单，面板和报告都用它，免得两处各算一遍。 */
export function describeQueue(queue) {
  return (Array.isArray(queue) ? queue : []).map((item) => ({
    nodeId: item.nodeId,
    role: item.role,
    modelId: item.modelId,
    fallbackModelId: item.fallbackModelId ?? null,
  }));
}
