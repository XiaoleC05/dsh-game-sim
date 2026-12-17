/**
 * 评测执行器：同一评测集、同一队列长度、同一警戒线上跑三组对照与一组消融。
 * 结果落盘到 <root>/runs/<runId>/，可重复、可对照，不覆盖历史。
 */
import { join } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createStore } from '../store.js';
import { createEngine } from '../engine.js';
import { createGateway, pickPort, channelError } from '../gateway/index.js';
import { buildTask } from '../task.js';
import { getScenario } from '../scenarios.js';
import { LIMITS } from '../shared/constants.js';
import { DEFAULT_POOL, pickCrossVendorQueue } from '../pool.js';
import { buildSinglePrompt } from '../router.js';
import { EVAL_CASES, toAnnotations, casesByScenario } from './cases.js';
import { aggregateGroup, buildExperimentReport, scoreCase } from './analyze.js';

export const EVAL_GROUPS = Object.freeze([
  { id: 'A', name: '单模型直出', mode: 'single', skillEnabled: false, blind: false },
  { id: 'B', name: '无 Review Skill 的串联审查', mode: 'cascade', skillEnabled: false, blind: false },
  { id: 'C', name: '预设 Review Skill + 盲审', mode: 'cascade', skillEnabled: true, blind: true },
]);

export const ABLATION_VARIANT = Object.freeze({
  id: 'C-full',
  name: '全量上下文传递',
  mode: 'cascade',
  skillEnabled: true,
  blind: true,
  fullContext: true,
});

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

/**
 * @param {object} options
 * @param {string} options.workspace 工作区
 * @param {object} [options.config] 通道配置（channel / relayBaseUrl / relayApiKey）
 * @param {object} [options.ctx] DSH 上下文，用于宿主 llm 通道
 * @param {object[]} [options.queue] 队列，默认 4 节点
 */
export function createEvalHarness(options = {}) {
  const workspace = options.workspace ?? process.cwd();
  const root = options.root ?? join(workspace, '.cascade', 'eval');
  const store = options.store ?? createStore({ workspace, root });
  const config = options.config ?? { channel: 'auto' };
  // 队列从运行时发现的池里跨厂商挑；池为空才回落兜底表，并在结果里注明口径。
  const discovered = Array.isArray(options.pool) && options.pool.length > 0;
  const pool = discovered ? options.pool : DEFAULT_POOL;
  const queue = options.queue ?? pickCrossVendorQueue(pool, 4);
  const queueSource = options.queue ? 'explicit' : discovered ? 'host' : 'default';
  if (queue.length < LIMITS.MIN_QUEUE || queue.length > LIMITS.MAX_QUEUE) {
    throw new Error('评测队列长度必须在 3–5 之间');
  }
  const limits = {
    nodeTimeoutMs: LIMITS.NODE_TIMEOUT_MS,
    tokenLimit: options.tokenLimit ?? 60_000,
    maxRerun: LIMITS.MAX_RERUN,
  };
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : () => {};

  function portFor(group) {
    const picked = pickPort({
      ctx: options.ctx,
      providers: options.providers ?? null,
      config: { ...config, channel: config.channel ?? 'auto', defaultProvider: config.defaultProvider ?? '' },
      annotations: toAnnotations(),
      nodeCount: queue.length,
      // 不开技能的组：模拟"模型没有约束时会附和"，用来对照技能的作用。
      skillOn: Boolean(group.skillEnabled),
    });
    if (!picked.port) throw channelError(picked);
    return picked;
  }

  async function runSingle(caseDef, group, gateway) {
    const built = buildTask(
      {
        id: 'eval-' + caseDef.id + '-' + group.id + '-' + randomUUID().slice(0, 6),
        question: caseDef.question,
        constraints: caseDef.constraints,
        scenarioId: caseDef.scenarioId,
        queue: [{ modelId: queue[0].modelId }],
        limits: { ...limits, skillEnabled: false, blind: false },
      },
      { allowSingle: true },
    );
    if (!built.ok) throw new Error(built.message);
    const task = await store.createTask(built.task);
    const prompt = buildSinglePrompt({ task });
    const result = await gateway.call({
      nodeId: 'M1',
      modelId: queue[0].modelId,
      messages: [{ role: 'user', content: prompt }],
    });
    const finalBody = result.envelope?.body ?? result.cleaned ?? '';
    return {
      task,
      finalBody,
      reviewBodies: [],
      metrics: {
        passRate: null,
        disagreeRate: null,
        closureRate: null,
        savedTokenRate: null,
        usedTokens: result.tokens?.total ?? 0,
      },
      latencyMs: result.latencyMs ?? 0,
      tokens: result.tokens?.total ?? 0,
      ok: Boolean(result.ok),
      roundId: null,
    };
  }

  async function runCascade(caseDef, group, gateway, picked) {
    const scenario = getScenario(caseDef.scenarioId);
    const built = buildTask({
      id: 'eval-' + caseDef.id + '-' + group.id + '-' + randomUUID().slice(0, 6),
      question: caseDef.question,
      constraints: caseDef.constraints,
      scenarioId: caseDef.scenarioId,
      skillId: scenario.skillId,
      queue,
      limits: {
        ...limits,
        skillEnabled: group.skillEnabled,
        blind: group.blind,
        fullContext: Boolean(group.fullContext),
      },
    });
    if (!built.ok) throw new Error(built.message);
    const task = await store.createTask(built.task);
    const engine = createEngine({
      store, gateway,
      ...(picked ? { channel: { channel: picked.mode, requested: picked.requested, fallback: picked.fallback, reason: picked.reason, code: picked.code } } : {}),
    });
    const { latest } = await engine.run(task);
    const reviewBodies = latest.nodes
      .filter((run) => run.role !== 'proposer')
      .map((run) => run.envelope?.body ?? run.cleaned ?? '');
    return {
      task,
      finalBody: latest.final?.body ?? '',
      reviewBodies,
      metrics: latest.metrics,
      latencyMs: latest.nodes.reduce((sum, run) => sum + Number(run.latencyMs ?? 0), 0),
      tokens: latest.budget?.usedTokens ?? 0,
      ok: latest.status === 'done',
      roundId: latest.roundId,
      earlyStop: latest.earlyStop,
      judgeEntered: latest.judgeEntered,
    };
  }

  async function runGroup(group, cases, runId, report, pickedInput) {
    const picked = pickedInput ?? portFor(group);
    const gateway = createGateway({ port: picked.port, nodeTimeoutMs: limits.nodeTimeoutMs });
    const rows = [];
    for (const caseDef of cases) {
      report({ group: group.id, caseId: caseDef.id, channel: picked.mode, channelFallback: Boolean(picked.fallback), channelReason: picked.reason });
      const outcome = group.mode === 'single'
        ? await runSingle(caseDef, group, gateway)
        : await runCascade(caseDef, group, gateway, picked);
      const score = scoreCase(caseDef, { finalBody: outcome.finalBody, reviewBodies: outcome.reviewBodies });
      rows.push({
        runId,
        groupId: group.id,
        caseId: caseDef.id,
        scenarioId: caseDef.scenarioId,
        channel: picked.mode,
        channelRequested: picked.requested ?? null,
        channelFallback: Boolean(picked.fallback),
        channelReason: picked.reason ?? null,
        ok: outcome.ok,
        taskId: outcome.task?.id ?? null,
        roundId: outcome.roundId,
        latencyMs: outcome.latencyMs,
        tokens: outcome.tokens,
        metrics: outcome.metrics,
        score,
      });
    }
    return { id: group.id, name: group.name, channel: picked.mode, channelRequested: picked.requested ?? null, channelFallback: Boolean(picked.fallback), channelReason: picked.reason ?? null, rows, summary: aggregateGroup(rows) };
  }

  return {
    store,
    root,
    queue,
    queueSource,
    limits,

    /**
     * @param {{caseIds?: string[], groups?: string[], ablation?: boolean, onProgress?: Function}} [input]
     */
    async run(input = {}) {
      const caseIds = Array.isArray(input.caseIds) && input.caseIds.length > 0 ? input.caseIds : EVAL_CASES.map((item) => item.id);
      const cases = EVAL_CASES.filter((item) => caseIds.includes(item.id));
      if (cases.length === 0) throw new Error('没有匹配的评测用例');
      const groupIds = Array.isArray(input.groups) && input.groups.length > 0 ? input.groups : EVAL_GROUPS.map((item) => item.id);
      const wanted = EVAL_GROUPS.filter((item) => groupIds.includes(item.id));
      const runId = 'eval-' + stamp();
      const startedAt = new Date().toISOString();
      // 进度上报：面板要能显示「第几个 / 共几个」，而不是只看到一个转圈。
      const withAblation = input.ablation !== false && wanted.some((group) => group.id === 'C');
      // 严格模式预检：任何组通道不可用都在创建 run 目录与评分前失败。
      const picks = new Map();
      for (const group of wanted) picks.set(group.id, portFor(group));
      if (withAblation) picks.set(ABLATION_VARIANT.id, portFor(ABLATION_VARIANT));
      await mkdir(join(root, 'runs', runId), { recursive: true });
      const total = cases.length * wanted.length + (withAblation ? cases.length : 0);
      const sink = typeof input.onProgress === 'function' ? input.onProgress : onProgress;
      let completed = 0;
      const emitProgress = (info) => {
        completed += 1;
        try {
          sink({ ...info, completed, total, runId });
        } catch {
          // 进度回调失败不影响评测
        }
      };

      const groups = [];
      for (const group of wanted) {
        groups.push(await runGroup(group, cases, runId, emitProgress, picks.get(group.id)));
      }

      let ablation = null;
      if (withAblation) {
        const baseline = groups.find((group) => group.id === 'C');
        const variant = await runGroup(ABLATION_VARIANT, cases, runId, emitProgress, picks.get(ABLATION_VARIANT.id));
        ablation = { baseline, variant };
      }

      const result = {
        runId,
        startedAt,
        finishedAt: new Date().toISOString(),
        config: {
          caseCount: cases.length,
          caseIds: cases.map((item) => item.id),
          queueLength: queue.length,
          queue: queue.map((node) => node.modelId),
          queueSource,
          channel: groups[0]?.channel ?? 'unknown',
          channelRequested: groups[0]?.channelRequested ?? null,
          channelFallback: Boolean(groups[0]?.channelFallback),
          channelReason: groups[0]?.channelReason ?? null,
          allowSimFallback: config.allowSimFallback === true,
          tokenLimit: limits.tokenLimit,
          nodeTimeoutMs: limits.nodeTimeoutMs,
          scenarios: casesByScenario(),
        },
        groups: groups.map((group) => ({ id: group.id, name: group.name, channel: group.channel, channelRequested: group.channelRequested, channelFallback: group.channelFallback, channelReason: group.channelReason, summary: group.summary })),
        ablation: ablation
          ? {
              baseline: { id: ablation.baseline.id, name: '预设技能 + 盲审', channel: ablation.baseline.channel, channelReason: ablation.baseline.channelReason, summary: ablation.baseline.summary },
              variant: { id: ablation.variant.id, name: ABLATION_VARIANT.name, channel: ablation.variant.channel, channelReason: ablation.variant.channelReason, summary: ablation.variant.summary },
            }
          : null,
        cases: groups.flatMap((group) => group.rows),
      };

      const dir = join(root, 'runs', runId);
      await writeFile(join(dir, 'result.json'), JSON.stringify(result, null, 2), 'utf8');
      const report = buildExperimentReport(result);
      await writeFile(join(dir, 'report.md'), report, 'utf8');
      const detail = { ...result, groupRows: groups };
      await writeFile(join(dir, 'detail.json'), JSON.stringify(detail, null, 2), 'utf8');
      return { ...result, reportPath: join(dir, 'report.md'), report };
    },

    /** 读最近一次结果，面板刷新后不重跑。 */
    async latest() {
      try {
        const { readdir, readFile } = await import('node:fs/promises');
        const dirs = (await readdir(join(root, 'runs'), { withFileTypes: true }))
          .filter((item) => item.isDirectory())
          .map((item) => item.name)
          .sort();
        if (dirs.length === 0) return null;
        const dir = join(root, 'runs', dirs[dirs.length - 1]);
        const result = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8'));
        const report = await readFile(join(dir, 'report.md'), 'utf8').catch(() => null);
        return { ...result, reportPath: join(dir, 'report.md'), report };
      } catch {
        return null;
      }
    },

    async listRuns() {
      try {
        const { readdir } = await import('node:fs/promises');
        const dirs = (await readdir(join(root, 'runs'), { withFileTypes: true }))
          .filter((item) => item.isDirectory())
          .map((item) => item.name)
          .sort()
          .reverse();
        return dirs;
      } catch {
        return [];
      }
    },
  };
}
