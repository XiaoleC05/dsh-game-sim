/**
 * 模型池与队列编排。
 * 队列合法性在这里判定：长度 3–5、模型不重复（备选模型也占名额）、角色由位置决定。
 * 引擎不做二次猜测，启动前只调用 validateQueue。
 *
 * 模型标识统一写成 `provider/model`，例如 `claude-code/claude-opus-5-5`。
 * 下面这份清单是本机的默认值，只在宿主查不到模型时兜底；正常路径是
 * discoverPool() 从宿主 llm 服务实时读取。
 */
import { ERRORS, LIMITS, NODE_ROLE } from './shared/constants.js';
import { modelRoute } from './shared/model-ref.js';

/** 兜底模型池：取自本机 DSH 已配的 provider 路由。 */
export const DEFAULT_POOL = Object.freeze([
  { modelId: 'deepseek-account/deepseek-flash', vendor: 'deepseek', label: 'DeepSeek Flash', traits: ['快', '便宜'] },
  { modelId: 'claude-code/claude-opus-5-5', vendor: 'anthropic', label: 'Opus 5.5', traits: ['审计', '长推理'] },
  { modelId: 'claude-code/claude-sonnet-5-5', vendor: 'anthropic', label: 'Sonnet 5.5', traits: ['均衡'] },
  { modelId: 'claude-code/claude-haiku-5-5', vendor: 'anthropic', label: 'Haiku 5.5', traits: ['快'] },
  { modelId: 'codex/gpt-6.2-astra', vendor: 'openai', label: 'GPT 6.2 Astra', traits: ['发散'] },
  { modelId: 'codex/gpt-6.1-sol', vendor: 'openai', label: 'GPT 6.1 Sol', traits: ['稳健'] },
  { modelId: 'grok-build/grok-4.7', vendor: 'xai', label: 'Grok 4.7', traits: ['直给'] },
  { modelId: 'antigravity/gemini-4-hydrogen', vendor: 'google', label: 'Gemini 4 Hydrogen', traits: ['归纳', '大上下文'] },
]);

/** 四套异构搭配预设，用户把预设映射到已配置模型后可以再拖拽改顺序。 */
export const LINEUP_PRESETS = Object.freeze([
  {
    id: 'divergent-reason-inductive',
    name: '发散提案 + 深度审查 + 快速裁决',
    intent: '提案要广，审查要深，裁决要快。',
    models: ['codex/gpt-6.2-astra', 'claude-code/claude-opus-5-5', 'deepseek-account/deepseek-flash'],
  },
  {
    id: 'robust-audit-inductive',
    name: '稳健提案 + 同族审计 + 跨族裁决',
    intent: '提案求稳，让 Opus 找漏洞，最后换个厂做裁判。',
    models: ['claude-code/claude-sonnet-5-5', 'claude-code/claude-opus-5-5', 'codex/gpt-6.1-sol'],
  },
  {
    id: 'short-chain',
    name: '短输出审查链',
    intent: '队列压到 3 个节点，用快模型换时延。',
    models: ['claude-code/claude-haiku-5-5', 'deepseek-account/deepseek-flash', 'grok-build/grok-4.7'],
  },
  {
    id: 'cross-vendor',
    name: '跨厂商交替审查',
    intent: '五个节点跨五家厂商，降低同族附和。',
    models: [
      'codex/gpt-6.1-sol',
      'claude-code/claude-opus-5-5',
      'grok-build/grok-4.7',
      'antigravity/gemini-4-hydrogen',
      'deepseek-account/deepseek-flash',
    ],
  },
]);

/**
 * 从宿主 llm 服务读真实可用的 provider 与模型。
 * 任一步失败都返回空数组，调用方回落 DEFAULT_POOL。
 * @param {{ listProviders?: () => Array<{id?: string}>, listModels?: (provider: string) => Promise<Array<{id?: string, name?: string}>> }} llm
 * @param {{ include?: (item: {provider: string, modelId: string}) => boolean, max?: number }} [options]
 */
export async function discoverPool(llm, options = {}) {
  if (!llm || typeof llm.listProviders !== 'function' || typeof llm.listModels !== 'function') return [];
  let routes = [];
  try {
    routes = llm.listProviders() ?? [];
  } catch {
    return [];
  }
  const max = Number(options.max) > 0 ? Number(options.max) : 64;
  const keep = typeof options.include === 'function' ? options.include : null;
  const rows = [];
  const seen = new Set();
  for (const route of Array.isArray(routes) ? routes : []) {
    const provider = String(route?.id ?? route?.provider ?? route?.name ?? '').trim();
    if (!provider) continue;
    let models = [];
    try {
      models = await llm.listModels(provider);
    } catch {
      continue;
    }
    for (const model of Array.isArray(models) ? models : []) {
      const id = String(model?.id ?? model?.model ?? '').trim();
      if (!id) continue;
      const modelId = provider + '/' + id;
      if (seen.has(modelId)) continue;
      if (keep && !keep({ provider, modelId })) continue;
      seen.add(modelId);
      rows.push({
        modelId,
        vendor: provider,
        label: String(model?.name ?? id).trim() || id,
        traits: [],
      });
      if (rows.length >= max) return rows;
    }
  }
  return rows;
}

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
  if (hit) return hit.vendor;
  // 池里没有时按斜杠前缀猜厂商；这里只影响展示与盲审关键词，不必严格校验路由。
  return modelRoute(modelId) || 'unknown';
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

/**
 * 跨厂商挑 n 个不重复模型：先每家轮一个，再轮第二个。
 * 评测对照组之间要避免同族模型互相点头，所以厂商分散优先于池内顺序。
 * 池子不够时按顺序补齐，保证队列长度始终合法。
 */
export function pickCrossVendorQueue(pool, length = 4) {
  const rows = (Array.isArray(pool) ? pool : []).filter((item) => item?.modelId);
  const wanted = Math.min(LIMITS.MAX_QUEUE, Math.max(LIMITS.MIN_QUEUE, Number(length) || LIMITS.MIN_QUEUE));
  const byVendor = new Map();
  for (const item of rows) {
    const vendor = String(item.vendor || vendorOf(item.modelId, rows));
    if (!byVendor.has(vendor)) byVendor.set(vendor, []);
    byVendor.get(vendor).push(String(item.modelId));
  }
  const picked = [];
  for (let round = 0; picked.length < wanted; round += 1) {
    let added = false;
    for (const list of byVendor.values()) {
      if (picked.length >= wanted) break;
      const candidate = list[round];
      if (candidate && !picked.includes(candidate)) {
        picked.push(candidate);
        added = true;
      }
    }
    if (!added) break;
  }
  for (const item of rows) {
    if (picked.length >= wanted) break;
    if (!picked.includes(item.modelId)) picked.push(item.modelId);
  }
  return normalizeQueue(picked.slice(0, wanted).map((modelId) => ({ modelId, fallbackModelId: null })));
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
