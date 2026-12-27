/**
 * DSH 宿主接线：/cascade 同源路由与 SSE、命令、模型工具、后台作业进度。
 * 每个可选项先探测再注册；服务缺席时降级不抛错，插件不会把宿主搞挂。
 */
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import manifest from '../../package.json' with { type: 'json' };
import { createStore, newRoundId } from './store.js';
import { createEngine } from './engine.js';
import { createGateway, pickPort, channelError } from './gateway/index.js';
import { DEFAULT_POOL, discoverPool } from './pool.js';
import { createCascadeHandler } from './panel/api.js';
import { createRunRegistry } from './runs.js';
import { createTokenVerifier } from './auth.js';
import { buildReport } from './compose.js';
import { SCENARIOS, getScenario } from './scenarios.js';
import { SKILLS } from './skills.js';
import { buildTask, summarizeTask } from './task.js';
import { LIMITS, NODE_STATUS, TASK_STATUS } from './shared/constants.js';
import { createEvalHarness } from './eval/harness.js';
import { createSimPort } from './gateway/ports.js';
import { EVAL_CASES, toAnnotations } from './eval/cases.js';
import { answerTraceQuestion } from './panel/answer.js';

export const PLUGIN_NAME = 'cascade';
export const MOUNT_PATH = '/cascade';
export const PANEL_ROUTE = '/cascade/panel-url';
export const VERSION = manifest.version;
/** 模型发现最多等这么久，超时就先用兜底池启动，不让面板卡住。 */
const POOL_DISCOVERY_WAIT_MS = 3_000;

/**
 * DSH 0.3 的工具输出契约：execute 返回规范 JSON，render 投影成模型可见文本。
 * 规范值保留 { text, value } 形状，程序调用方仍从 value 读结构化结果。
 */
const TEXT_OUTPUT = Object.freeze({
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      text: { type: 'string' },
      value: {},
    },
    required: ['text', 'value'],
  },
  render: (_args, result) => [{ type: 'text', text: result.text }],
});

/** 通道的中文名，面板和报告共用一份。 */
export const CHANNEL_LABEL = Object.freeze({
  dsh: '宿主模型',
  relay: '中转站',
  anthropic: 'Anthropic 原生',
  sim: '离线模拟',
});

function readService(ctx, name) {
  if (!ctx) return null;
  try {
    if (typeof ctx.get === 'function') {
      const value = ctx.get(name);
      if (value !== undefined && value !== null) return value;
    }
  } catch {
    // 服务查询失败按缺席处理
  }
  try {
    return ctx[name] ?? null;
  } catch {
    return null;
  }
}

/**
 * 接真令牌校验：宿主提供 auth/session 服务就自动注册，配置里也可直接给校验函数。
 * 注册成功后 resolveSession 会拒绝自报身份头，冒充路径随之关闭。
 */
function registerAuthVerifier(verifier, ctx, config) {
  const service = readService(ctx, 'auth') ?? readService(ctx, 'session');
  const fn = typeof service === 'function'
    ? service
    : (service?.verifyToken ?? service?.verify ?? service?.resolveToken ?? null);
  if (typeof fn === 'function') {
    verifier.register(async (token) => {
      const hit = await fn(token);
      const userId = hit?.userId ?? hit?.id ?? hit?.sub;
      if (!userId) return null;
      return { userId: String(userId), name: String(hit?.name ?? hit?.displayName ?? userId) };
    });
  }
  if (typeof config.verifyToken === 'function') verifier.register(config.verifyToken);
  return verifier.size;
}

function loggerOf(ctx) {
  const log = ctx?.logger;
  return {
    info: (payload) => { try { log?.info?.(payload); } catch { /* 日志失败不影响业务 */ } },
    warn: (payload) => { try { log?.warn?.(payload); } catch { /* 同上 */ } },
  };
}

/**
 * 解析落盘工作区：显式配置 workspace 优先；会话调用优先 DSH workingDirectory.get(session)（会话目录投影，
 * 未记录时回退 defaultDirectory），再取 session.header.cwd；面板没有会话时用 workingDirectory.defaultDirectory，
 * 最后才回退进程 cwd。DSH 0.4.0 起 Agent 不再声明 workspace/workspacePath/cwd，Workspace 也不再提供 path，
 * 因此不再读取这些旧字段，会话目录只认 workingDirectory 服务与 session.header.cwd。
 * @param {object|null} agent 宿主 Agent（可为 null）
 * @param {{ workspace?: string }} [config] 插件配置
 * @param {{ get?: (session: object) => string, defaultDirectory?: string }|null} [workingDirectory] DSH workingDirectory 服务
 */
export function resolveWorkspace(agent, config = {}, workingDirectory = null) {
  const configured = typeof config?.workspace === 'string' ? config.workspace.trim() : '';
  if (configured.length > 0) return configured;
  const session = agent?.session;
  if (session && workingDirectory && typeof workingDirectory.get === 'function') {
    try {
      const value = workingDirectory.get(session);
      if (typeof value === 'string' && value.trim().length > 0) return value;
    } catch {
      // 服务读失败时继续用 session.header.cwd 兜底
    }
  }
  const candidates = [
    session?.header?.cwd,
    typeof workingDirectory?.defaultDirectory === 'string' ? workingDirectory.defaultDirectory : undefined,
    typeof process !== 'undefined' ? process.cwd() : '.',
  ];
  for (const value of candidates) if (typeof value === 'string' && value.trim().length > 0) return value;
  return '.';
}

function ownerOf(agent) {
  const id = String(agent?.session?.id ?? agent?.sessionId ?? 'local');
  return { id: id.slice(0, 40), name: String(agent?.session?.title ?? '本机用户').slice(0, 40) };
}

function statusSummary(round) {
  const nodes = (round.nodes ?? []).map((run) => run.nodeId + ':' + run.status).join(' ');
  const channel = round.channel ?? '未记录';
  return [
    '轨迹 ' + round.roundId + ' · ' + (round.status === 'done' ? '完成' : round.status),
    '通道 ' + channel + (round.channelFallback ? '（回落）' : '') + (round.channelReason ? ' · ' + round.channelReason : ''),
    '节点 ' + nodes,
    round.earlyStop ? '在 MN-1 早停，' + (round.skipped ?? []).join('、') + ' 未执行' : round.judgeEntered ? '进入 MN 裁决' : '未进入裁决',
    '指标 通过率 ' + fmt(round.metrics?.passRate) + ' · 异议率 ' + fmt(round.metrics?.disagreeRate) + ' · 闭环率 ' + fmt(round.metrics?.closureRate) + ' · 节省率 ' + fmt(round.metrics?.savedTokenRate),
    'Token ' + (round.budget?.usedTokens ?? 0) + '/' + (round.budget?.limit ?? 0) + (round.budget?.truncated ? '（已截断）' : ''),
    '最终方案来源 ' + (round.final?.source ?? '未记录'),
  ].join('\n');
}

function fmt(value) {
  return value === null || value === undefined ? '不适用' : (value * 100).toFixed(1) + '%';
}

/**
 * @param {object} ctx Cordis 上下文
 * @param {{ workspace?: string, channel?: string, allowSimFallback?: boolean, relayBaseUrl?: string, relayApiKey?: string, tokenLimit?: number, nodeTimeoutMs?: number, route?: boolean, panel?: boolean, panelPort?: number }} [config]
 */
export function createCascadeHostPlugin(ctx, config = {}) {
  const log = loggerOf(ctx);
  const workspaceFor = (agent) => resolveWorkspace(agent, config, readService(ctx, 'workingDirectory'));
  const disposers = [];
  const contexts = new Map();
  const verifier = createTokenVerifier();
  const authCount = registerAuthVerifier(verifier, ctx, config);
  if (authCount > 0) log.info({ event: 'cascade.auth.registered', verifiers: authCount });
  let panelUrl = null;
  let panelServer = null;
  let panelMounted = false;

  function channelConfig() {
    return {
      channel: config.channel ?? 'auto',
      allowSimFallback: config.allowSimFallback === true,
      relayBaseUrl: config.relayBaseUrl,
      relayApiKey: config.relayApiKey,
      anthropicBaseUrl: config.anthropicBaseUrl,
      anthropicApiKey: config.anthropicApiKey,
      defaultProvider: config.defaultProvider ?? '',
    };
  }

  function pickPortFor(entry) {
    return pickPort({
      ctx,
      // 名单未就绪时传惰性函数而不是空数组：DSH 端口会在发请求前向 llm.listProviders() 求证。
      providers: () => (entry.providerNames.length > 0 ? entry.providerNames : null),
      config: channelConfig(),
      annotations: toAnnotations(),
      nodeCount: 4,
      skillOn: true,
    });
  }

  function applyPicked(entry, picked) {
    entry.port = picked.port ?? null;
    entry.mode = picked.mode;
    entry.channel = picked.channel ?? picked.mode;
    entry.reason = picked.reason ?? null;
    entry.fallback = Boolean(picked.fallback);
    entry.requested = picked.requested ?? null;
    entry.code = picked.code ?? null;
  }

  function channelInfo(entry) {
    return {
      channel: entry.mode,
      requested: entry.requested,
      fallback: Boolean(entry.fallback),
      reason: entry.reason ?? null,
      code: entry.code ?? null,
    };
  }

  function channelFailure(entry) {
    return channelError({ code: entry.code, reason: entry.reason, requested: entry.requested });
  }

  /** 每次 run 前重新解析通道：llm 服务迟到时可以从 unavailable 恢复。 */
  async function prepareEntryForRun(entry) {
    if (entry.poolSource === 'default' || entry.providerNames.length === 0) {
      await ensurePool(entry);
      if (entry.poolSource === 'default' || entry.providerNames.length === 0) {
        const retry = discoverModels(entry).catch((error) => {
          log?.warn?.('cascade 模型发现失败：' + (error?.message ?? error));
        });
        entry.ready = retry;
        await Promise.race([retry, new Promise((resolve) => setTimeout(resolve, POOL_DISCOVERY_WAIT_MS))]);
      }
    }
    applyPicked(entry, pickPortFor(entry));
    if (entry.gateway) entry.gateway.label = CHANNEL_LABEL[entry.mode] ?? entry.mode;
    if (!entry.port) throw channelFailure(entry);
    return entry;
  }

  /** 一个工作区一套 store/engine/gateway；面板与工具共用，通道在每次 run 前刷新。 */
  function contextFor(workspace) {
    const key = String(workspace ?? '.');
    if (contexts.has(key)) return contexts.get(key);
    const store = createStore({ workspace: key, root: config.storageRoot || undefined });
    const providerNames = [];
    const entry = {
      store,
      gateway: null,
      engine: null,
      runs: createRunRegistry(),
      mode: 'unavailable',
      channel: 'unavailable',
      reason: null,
      fallback: false,
      requested: null,
      code: 'CHANNEL_UNAVAILABLE',
      port: null,
      providerNames,
      pool: [...DEFAULT_POOL],
      poolSource: 'default',
      ready: null,
    };
    applyPicked(entry, pickPortFor(entry));
    entry.gateway = createGateway({
      // 端口动态解析：contextFor 首次创建时可能还没有真实通道，之后每次 run 前会刷新 entry.port。
      port: {
        get id() { return entry.mode; },
        get label() { return CHANNEL_LABEL[entry.mode] ?? entry.mode; },
        async *stream(request = {}) {
          if (!entry.port) throw channelFailure(entry);
          yield* entry.port.stream(request);
        },
      },
      nodeTimeoutMs: config.nodeTimeoutMs ?? LIMITS.NODE_TIMEOUT_MS,
    });
    entry.engine = createEngine({ store, gateway: entry.gateway, channel: () => channelInfo(entry) });
    entry.ready = discoverModels(entry).catch((error) => {
      log?.warn?.('cascade 模型发现失败，沿用兜底池：' + (error?.message ?? error));
    });
    entry.refreshChannel = () => prepareEntryForRun(entry);
    contexts.set(key, entry);
    return entry;
  }

  /**
   * 问宿主要真实可用的 provider 与模型，用它替换兜底池。
   * 宿主没有 llm 服务、或只拿到离线模拟通道时跳过。
   */
  async function discoverModels(entry) {
    const llm = readService(ctx, 'llm');
    if (!llm) return;
    let routes = [];
    try {
      routes = typeof llm.listProviders === 'function' ? llm.listProviders() ?? [] : [];
    } catch {
      return;
    }
    for (const route of Array.isArray(routes) ? routes : []) {
      const name = String(route?.id ?? route?.provider ?? route?.name ?? '').trim();
      if (name && !entry.providerNames.includes(name)) entry.providerNames.push(name);
    }
    const found = await discoverPool(llm);
    if (found.length === 0) return;
    entry.pool = found;
    entry.poolSource = 'host';
  }

  /** 等模型发现落定；超时也放行，用当前池启动。 */
  async function ensurePool(entry) {
    if (!entry.ready) return entry;
    await Promise.race([entry.ready, new Promise((resolve) => setTimeout(resolve, POOL_DISCOVERY_WAIT_MS))]);
    return entry;
  }

  /** 按场景长度从池里挑不重复的模型做默认队列。 */
  function defaultModels(entry, length) {
    const wanted = Math.max(1, Number(length) || 3);
    const pool = Array.isArray(entry.pool) && entry.pool.length > 0 ? entry.pool : DEFAULT_POOL;
    const picked = [];
    for (const item of pool) {
      if (picked.length >= wanted) break;
      const modelId = String(item?.modelId ?? '').trim();
      if (!modelId || picked.includes(modelId)) continue;
      picked.push(modelId);
    }
    while (picked.length < wanted) picked.push(pool[picked.length % pool.length].modelId);
    return picked;
  }

  /** 工具里跑一局：默认取场景默认技能与队列，允许显式覆盖。 */
  async function runOne(input, agent, signal) {
    const workspace = workspaceFor(agent);
    const entry = await ensurePool(contextFor(workspace));
    await prepareEntryForRun(entry);
    const scenarioId = String(input?.scenarioId ?? 'architecture');
    const scenario = getScenario(scenarioId);
    if (!scenario) throw new Error('未知场景：' + scenarioId);
    const skillId = String(input?.skillId ?? scenario.skillId);
    if (!SKILLS[skillId]) throw new Error('未知技能：' + skillId);
    const models = Array.isArray(input?.models) && input.models.length > 0
      ? input.models
      : defaultModels(entry, scenario.defaultQueueLength);
    const built = buildTask({
      question: String(input?.question ?? '').trim() || scenario.sampleQuestion,
      constraints: Array.isArray(input?.constraints) ? input.constraints : scenario.sampleConstraints,
      scenarioId,
      skillId,
      queue: models.map((modelId) => ({ modelId: String(modelId), fallbackModelId: null })),
      space: input?.space === 'public' ? 'public' : 'private',
      owner: ownerOf(agent),
      limits: {
        tokenLimit: Number(input?.tokenLimit) || config.tokenLimit || LIMITS.DEFAULT_TOKEN_LIMIT,
        nodeTimeoutMs: config.nodeTimeoutMs ?? LIMITS.NODE_TIMEOUT_MS,
        maxRerun: LIMITS.MAX_RERUN,
        blind: true,
      },
    });
    if (!built.ok) throw new Error(built.message);
    const task = await entry.store.createTask(built.task);
    // 命令与工具起的局也登记：面板同样能实时看到、也能中止。
    const roundId = newRoundId(task.id, 'r1');
    const handle = entry.runs.begin(task.id, roundId);
    // 宿主取消工具/命令时，同步到运行登记处，面板与落盘状态一致。
    let releaseAbort = null;
    if (signal && typeof signal.addEventListener === 'function') {
      const cancel = () => entry.runs.cancel(task.id);
      if (signal.aborted) cancel();
      else {
        signal.addEventListener('abort', cancel, { once: true });
        releaseAbort = () => signal.removeEventListener('abort', cancel);
      }
    }
    try {
      const { latest } = await entry.engine.run(task, { roundId, signal: handle.signal, onDelta: handle.onDelta });
      return { task, round: latest, entry };
    } finally {
      releaseAbort?.();
      handle.end();
    }
  }

  // ---- 命令 ----
  function registerCommand(definition) {
    const service = readService(ctx, 'commands');
    if (!service || typeof service.register !== 'function') return false;
    try {
      const dispose = service.register(definition);
      if (typeof dispose === 'function') disposers.push(dispose);
      return true;
    } catch (error) {
      log.warn({ event: 'cascade.command.failed', name: definition.name, message: String(error?.message ?? error) });
      return false;
    }
  }

  function registerCommands() {
    registerCommand({
      name: 'cascade',
      description: '用一句话起一次多模型级联推演，返回轨迹与最终方案摘要',
      input: { hint: '<一句话问题，例如：单体订单系统要不要拆微服务？半年内交付>' },
      handler: async ({ agent, rawInput, signal }) => {
        const question = String(rawInput ?? '').trim();
        if (!question) {
          return { kind: 'error', text: '用法：/cascade <问题>；例如 /cascade 单体订单系统要不要拆微服务？' };
        }
        try {
          const { task, round } = await runOne({ question }, agent, signal);
          const report = buildReport(round, task, {
            scenarioName: SCENARIOS[task.scenarioId]?.name,
            skillName: SKILLS[task.skillId]?.name,
            generatedAt: new Date().toISOString(),
            replayPath: round.roundId + '/replay.jsonl',
          });
          await contextFor(workspaceFor(agent)).store.writeReport(task.id, round.roundId, report);
          return {
            kind: 'success',
            text: ['任务 ' + task.id, statusSummary(round), '', round.final?.body ?? ''].join('\n'),
          };
        } catch (error) {
          return { kind: 'error', text: '推演失败：' + String(error?.message ?? error) };
        }
      },
    });

    registerCommand({
      name: 'cascade-list',
      description: '列出当前工作区的级联推演任务',
      handler: async ({ agent }) => {
        const entry = contextFor(workspaceFor(agent));
        const tasks = await entry.store.listTasks();
        if (tasks.length === 0) return { kind: 'success', text: '还没有任务（' + entry.store.root + '）' };
        return {
          kind: 'success',
          text: tasks
            .map((task) => [task.id, task.status, task.scenarioId, task.title].join('  '))
            .join('\n'),
        };
      },
    });

    registerCommand({
      name: 'cascade-show',
      description: '查看某个任务最近一条轨迹的报告',
      input: { hint: '<taskId>' },
      handler: async ({ agent, rawInput }) => {
        const taskId = String(rawInput ?? '').trim();
        if (!taskId) return { kind: 'error', text: '用法：/cascade-show <taskId>' };
        const entry = contextFor(workspaceFor(agent));
        const task = await entry.store.readTask(taskId);
        if (!task) return { kind: 'error', text: '找不到该任务：' + taskId };
        const roundId = task.latestRoundId;
        if (!roundId) return { kind: 'error', text: '该任务还没有轨迹' };
        const existing = await entry.store.readReport(taskId, roundId);
        if (existing) return { kind: 'success', text: existing };
        const snapshot = await entry.store.readSnapshot(taskId, roundId);
        if (!snapshot) return { kind: 'error', text: '读不到轨迹快照' };
        const text = buildReport(snapshot, task, {
          scenarioName: SCENARIOS[task.scenarioId]?.name,
          skillName: SKILLS[task.skillId]?.name,
          generatedAt: new Date().toISOString(),
        });
        await entry.store.writeReport(taskId, roundId, text);
        return { kind: 'success', text };
      },
    });
  }

  // ---- 模型工具 ----
  function registerTools() {
    const tools = readService(ctx, 'tools');
    if (!tools || typeof tools.register !== 'function') {
      log.info({ event: 'cascade.tools.skipped', reason: 'no-tools-service' });
      return;
    }
    const definitions = [
      {
        name: 'cascade_run',
        description:
          '起一次多模型级联推演：M1 提案、M2..MN-1 串联审查、MN 裁决。全 PASS 在 MN-1 早停；任一 DISAGREE 进入 MN 定稿。返回轨迹与最终方案。',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            question: { type: 'string', description: '自然语言决策问题' },
            scenarioId: { type: 'string', enum: Object.keys(SCENARIOS), description: '演示场景' },
            skillId: { type: 'string', enum: Object.keys(SKILLS), description: '预设 Review Skill' },
            constraints: { type: 'array', items: { type: 'string' }, description: '硬约束' },
            models: { type: 'array', items: { type: 'string' }, description: '3–5 个模型，按队列顺序' },
            space: { type: 'string', enum: ['private', 'public'], description: '讨论空间' },
            tokenLimit: { type: 'integer', minimum: 100, description: 'Token 警戒线' },
          },
          required: ['question'],
        },
        output: TEXT_OUTPUT,
        execute: async (input, context) => {
          const { task, round } = await runOne(input, context?.agent ?? null, context?.signal);
          return {
            text: ['任务 ' + task.id, statusSummary(round), '', round.final?.body ?? ''].join('\n'),
            value: {
              taskId: task.id, roundId: round.roundId, metrics: round.metrics, final: round.final?.body ?? '',
              channel: round.channel ?? null, channelRequested: round.channelRequested ?? null,
              channelFallback: Boolean(round.channelFallback), channelReason: round.channelReason ?? null,
            },
          };
        },
      },
      {
        name: 'cascade_cancel',
        description: '中止某个任务正在跑的流水线。已完成的节点保留，当前节点收尾后轨迹落 cancelled；不删任何落盘记录。',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: { taskId: { type: 'string', description: '要中止的任务 id' } },
          required: ['taskId'],
        },
        output: TEXT_OUTPUT,
        execute: async (input, context) => {
          const entry = contextFor(workspaceFor(context?.agent ?? null));
          const taskId = String(input?.taskId ?? '');
          const current = entry.runs.current(taskId);
          if (!current) return { text: '该任务当前没有在跑的流水线：' + taskId, value: { cancelled: false } };
          entry.runs.cancel(taskId);
          await entry.store.audit({ action: 'pipeline.cancelled', taskId, roundId: current.roundId, by: 'tool' });
          return {
            text: '已发出中止信号：任务 ' + taskId + '，轨迹 ' + current.roundId,
            value: { cancelled: true, taskId, roundId: current.roundId },
          };
        },
      },
      {
        name: 'cascade_list',
        description: '列出当前工作区的级联推演任务。',
        parameters: { type: 'object', additionalProperties: false, properties: {}, required: [] },
        output: TEXT_OUTPUT,
        execute: async (input, context) => {
          const entry = contextFor(workspaceFor(context?.agent ?? null));
          const tasks = await entry.store.listTasks();
          return {
            text: tasks.length === 0 ? '还没有任务' : tasks.map((task) => task.id + '  ' + task.status + '  ' + task.title).join('\n'),
            value: tasks.map(summarizeTask),
          };
        },
      },
      {
        name: 'cascade_report',
        description: '读取某个任务某条轨迹的 Markdown 决策报告；不传 roundId 取最近一条。',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: { taskId: { type: 'string' }, roundId: { type: 'string' } },
          required: ['taskId'],
        },
        output: TEXT_OUTPUT,
        execute: async (input, context) => {
          const entry = contextFor(workspaceFor(context?.agent ?? null));
          const task = await entry.store.readTask(String(input?.taskId ?? ''));
          if (!task) return { text: '找不到该任务', value: null };
          const roundId = String(input?.roundId ?? task.latestRoundId ?? '');
          if (!roundId) return { text: '该任务还没有轨迹', value: null };
          const snapshot = await entry.store.readSnapshot(task.id, roundId);
          if (!snapshot) return { text: '读不到轨迹快照', value: null };
          const text = await entry.engine.report(task, roundId, {
            scenarioName: SCENARIOS[task.scenarioId]?.name,
            skillName: SKILLS[task.skillId]?.name,
          });
          return { text, value: { taskId: task.id, roundId } };
        },
      },
      {
        name: 'cascade_ask',
        description: '对某条轨迹提问：为什么某条异议被采纳或驳回、某个节点为何 PASS / DISAGREE、某项指标怎么算。只引用已落盘记录，不请求模型。',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            taskId: { type: 'string' },
            roundId: { type: 'string' },
            question: { type: 'string' },
          },
          required: ['taskId', 'question'],
        },
        output: TEXT_OUTPUT,
        execute: async (input, context) => {
          const entry = contextFor(workspaceFor(context?.agent ?? null));
          const task = await entry.store.readTask(String(input?.taskId ?? ''));
          if (!task) return { text: '找不到该任务', value: null };
          const roundId = String(input?.roundId ?? task.latestRoundId ?? '');
          const snapshot = await entry.store.readSnapshot(task.id, roundId);
          if (!snapshot) return { text: '读不到轨迹快照', value: null };
          const answer = answerTraceQuestion(snapshot, String(input?.question ?? ''));
          return {
            text: answer ? answer.text : '本局记录里找不到能回答这个问题的内容。',
            value: answer ? { answer: answer.text, citations: answer.citations } : null,
          };
        },
      },
      {
        name: 'cascade_eval',
        description: '跑定量对照评测：单模型直出 / 无技能串联 / 预设技能加盲审，加全量上下文消融，输出四项比率。',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            caseIds: { type: 'array', items: { type: 'string' }, description: '用例 id，留空跑全部 ' + EVAL_CASES.length + ' 个' },
            groups: { type: 'array', items: { type: 'string', enum: ['A', 'B', 'C'] }, description: '组别，默认三组' },
            ablation: { type: 'boolean', description: '是否跑消融，默认 true' },
          },
          required: [],
        },
        output: TEXT_OUTPUT,
        execute: async (input, context) => {
          const workspace = workspaceFor(context?.agent ?? null);
          // 评测开始前同样重新解析真实通道；不可用就 fail-closed，不能继续评分。
          const entry = await ensurePool(contextFor(workspace));
          await prepareEntryForRun(entry);
          const harness = createEvalHarness({
            workspace,
            config: channelConfig(),
            ctx,
            providers: () => (entry.providerNames.length > 0 ? entry.providerNames : null),
            pool: entry.pool,
          });
          const result = await harness.run({
            caseIds: Array.isArray(input?.caseIds) ? input.caseIds : undefined,
            groups: Array.isArray(input?.groups) ? input.groups : undefined,
            ablation: input?.ablation !== false,
          });
          return {
            text: result.report,
            value: {
              runId: result.runId, groups: result.groups, reportPath: result.reportPath,
              channel: result.config?.channel ?? null, channelFallback: Boolean(result.config?.channelFallback),
              channelReason: result.config?.channelReason ?? null,
            },
          };
        },
      },
    ];
    for (const definition of definitions) {
      try {
        const dispose = tools.register(definition);
        if (typeof dispose === 'function') disposers.push(dispose);
      } catch (error) {
        log.warn({ event: 'cascade.tool.failed', name: definition.name, message: String(error?.message ?? error) });
      }
    }
  }

  // ---- 面板 ----
  function mountPanel(webServer) {
    // ctx.inject 的回调与下面那次直接查询都会走到这里，重复注册会让 webserver 报
    // duplicate prefix route，先挂上的那份才是有效的，直接认领。
    if (panelMounted) return true;
    if (!webServer || typeof webServer.register !== 'function') return false;
    const entry = contextFor(workspaceFor(null));
    const api = createCascadeHandler({
      store: entry.store,
      engine: entry.engine,
      runs: entry.runs,
      channel: () => entry.mode,
      channelLabel: () => CHANNEL_LABEL[entry.mode] ?? entry.mode,
      channelReason: () => entry.reason,
      channelFallback: () => entry.fallback,
      channelRequested: () => entry.requested,
      beforeRun: () => prepareEntryForRun(entry),
      pool: () => entry.pool,
      poolSource: () => entry.poolSource,
      evalOptions: {
        ctx,
        providers: () => (entry.providerNames.length > 0 ? entry.providerNames : null),
        get pool() { return entry.pool; },
        config: channelConfig(),
      },
      verifier,
      requireAuth: config.requireAuth,
      basePath: MOUNT_PATH,
      version: VERSION,
    });
    // DSH 的 webserver 直接执行 handler(req, res, peer)，传 {handle} 对象会当场抛
    // TypeError 并被兜底成 400 空响应，页签里就是一片空白。这里必须给裸函数。
    const handler = (req, res) => api.handle(req, res);
    try {
      // 桌面版走 dsh-app:// 自定义协议，请求不带认证 peer；DSH 自己的客户端资源路由也
      // 声明 anonymous，否则 WebRoute 默认 required 会让每次请求被 503 拒掉，iframe 空白。
      const dispose = webServer.register({ kind: 'prefix', path: MOUNT_PATH, auth: 'anonymous', handler });
      if (typeof dispose === 'function') disposers.push(dispose);
    } catch (error) {
      log.warn({ event: 'cascade.panel.mount-failed', message: String(error?.message ?? error) });
      return false;
    }
    try {
      const dispose = webServer.register({
        kind: 'exact',
        path: PANEL_ROUTE,
        auth: 'anonymous',
        handler: (req, res) => {
          const body = JSON.stringify({ url: MOUNT_PATH + '/panel/', sameOrigin: true, standalone: panelUrl, version: VERSION, channel: entry.mode });
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
          res.end(body);
        },
      });
      if (typeof dispose === 'function') disposers.push(dispose);
    } catch (error) {
      log.warn({ event: 'cascade.panel.route-failed', message: String(error?.message ?? error) });
    }
    panelMounted = true;
    log.info({ event: 'cascade.panel.mounted', path: MOUNT_PATH + '/panel' });
    return true;
  }

  /** 没有宿主 web server 时自己开端口，供独立运行兜底。 */
  async function startStandalonePanel() {
    if (config.panel === false || panelMounted || panelUrl) return;
    try {
      const entry = contextFor(workspaceFor(null));
      const handler = createCascadeHandler({
        store: entry.store,
        engine: entry.engine,
        runs: entry.runs,
        channel: () => entry.mode,
        channelLabel: () => CHANNEL_LABEL[entry.mode] ?? entry.mode,
        channelReason: () => entry.reason,
        channelFallback: () => entry.fallback,
        channelRequested: () => entry.requested,
        beforeRun: () => prepareEntryForRun(entry),
        pool: () => entry.pool,
        poolSource: () => entry.poolSource,
        evalOptions: {
          ctx,
          providers: () => (entry.providerNames.length > 0 ? entry.providerNames : null),
          get pool() { return entry.pool; },
          config: channelConfig(),
        },
        verifier,
        requireAuth: config.requireAuth,
        basePath: '',
        version: VERSION,
      });
      const server = createServer((req, res) => handler.handle(req, res));
      const port = await new Promise((resolve, reject) => {
        const start = Number(config.panelPort) || 57510;
        const onError = (error) => {
          if (error.code === 'EADDRINUSE' && start < 57570) {
            server.listen(start + 1, '127.0.0.1');
            return;
          }
          reject(error);
        };
        server.on('error', onError);
        server.listen(start, '127.0.0.1', () => resolve(server.address().port));
      });
      panelServer = { server, port };
      panelUrl = 'http://127.0.0.1:' + port + '/panel/';
      log.info({ event: 'cascade.panel.standalone', url: panelUrl });
    } catch (error) {
      log.warn({ event: 'cascade.panel.failed', message: String(error?.message ?? error) });
    }
  }

  function registerPanel() {
    if (config.route === false) return;
    if (typeof ctx?.inject === 'function') {
      try {
        ctx.inject(['webServer'], (child) => {
          const webServer = child?.webServer ?? (typeof child?.get === 'function' ? child.get('webServer') : undefined);
          mountPanel(webServer);
        });
      } catch {
        // 注入不可用退回一次性查询
      }
    }
    if (!panelMounted) mountPanel(readService(ctx, 'webServer'));
    if (panelMounted) return;
    const grace = Number(config.standaloneGraceMs ?? 1500);
    const timer = setTimeout(() => {
      void startStandalonePanel();
    }, Number.isFinite(grace) && grace >= 0 ? grace : 1500);
    timer.unref?.();
    disposers.push(() => clearTimeout(timer));
  }

  return {
    version: VERSION,
    verifier,
    get panelUrl() {
      return panelUrl;
    },
    get mounted() {
      return panelMounted;
    },
    contextFor,
    runOne,
    async activate() {
      registerCommands();
      registerTools();
      registerPanel();
      return () => {
        for (const dispose of disposers.splice(0)) {
          try {
            if (typeof dispose === 'function') dispose();
          } catch {
            // 卸载失败不影响其余清理
          }
        }
        try {
          panelServer?.server?.closeAllConnections?.();
          panelServer?.server?.close?.();
        } catch {
          // 面板停止失败忽略
        }
      };
    },
    /** 测试用：直接拿离线模拟通道的端口。 */
    simPort() {
      return createSimPort({ annotations: toAnnotations(), skillOn: true });
    },
    statuses: { NODE_STATUS, TASK_STATUS },
    mountPath: MOUNT_PATH,
    storageRoot: resolve(workspaceFor(null), config.storageRoot || '.cascade'),
  };
}
