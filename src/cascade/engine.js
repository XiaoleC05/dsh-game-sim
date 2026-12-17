/**
 * 级联审查引擎。
 * 流转规则严格按任务书：
 *   M1 出提案；M2..MN-1 顺序审查；全部 PASS 则在 MN-1 早停且 MN 保持可见的 skipped；
 *   任一 DISAGREE 继续收集后续异议，链末必须进入 MN 定稿；MN 可打回，自动整链重跑上限 1 次；
 *   用户可从已完成节点分叉，新轨迹编号，原轨迹保留。
 * 可重入：failed 节点重试时复用已完成节点，不重跑整链。
 */
import {
  DECISION,
  ERRORS,
  EVENT,
  LABELS,
  LIMITS,
  NODE_ROLE,
  NODE_STATUS,
  TASK_STATUS,
  VERDICT,
} from './shared/constants.js';
import { createBudget, estimateTokens } from './gateway/index.js';
import { newRoundId } from './store.js';
import { BLANK_SKILL, resolveSkill } from './skills.js';
import { computeMetrics, estimateSkippedTokens } from './metrics.js';
import { applyFixPass, buildEvidence, buildTree, openIssues } from './evidence.js';
import { buildDiffs } from './diff.js';
import { buildReport, composeFinal } from './compose.js';
import {
  buildFixPrompt,
  buildJudgePrompt,
  buildProposerPrompt,
  buildReviewerPrompt,
  corePlanOf,
  findBlindLeaks,
  summarizeDisputes,
} from './router.js';
import { describeQueue, validateQueue } from './pool.js';

function cloneTask(task) {
  return JSON.parse(JSON.stringify(task));
}

/** 分叉补丁：只允许改问题、约束、技能、队列与限额。 */
export function applyPatch(task, patch) {
  const base = cloneTask(task);
  const next = cloneTask(task);
  const changes = [];
  if (!patch || typeof patch !== 'object') return { task: next, changes };
  for (const key of ['question', 'title']) {
    if (typeof patch[key] === 'string' && patch[key].trim() && patch[key] !== base[key]) {
      changes.push({ path: key, before: base[key], after: patch[key].trim() });
      next[key] = patch[key].trim();
    }
  }
  if (Array.isArray(patch.constraints)) {
    changes.push({ path: 'constraints', before: base.constraints, after: patch.constraints });
    next.constraints = patch.constraints.map((item) => String(item)).filter(Boolean);
  }
  if (typeof patch.skillId === 'string' && patch.skillId !== base.skillId) {
    changes.push({ path: 'skillId', before: base.skillId, after: patch.skillId });
    next.skillId = patch.skillId;
  }
  if (patch.skillOverride !== undefined) {
    changes.push({ path: 'skillOverride', before: base.skillOverride, after: patch.skillOverride });
    next.skillOverride = patch.skillOverride;
  }
  if (Array.isArray(patch.queue) && patch.queue.length > 0) {
    changes.push({ path: 'queue', before: base.queue, after: patch.queue });
    next.queue = patch.queue;
  }
  if (patch.limits && typeof patch.limits === 'object') {
    changes.push({ path: 'limits', before: base.limits, after: { ...base.limits, ...patch.limits } });
    next.limits = { ...base.limits, ...patch.limits };
  }
  return { task: next, changes };
}

function statusOfEnvelope(envelope, role) {
  if (role === NODE_ROLE.REVIEWER) return envelope?.status === VERDICT.DISAGREE ? NODE_STATUS.DISAGREE : NODE_STATUS.PASS;
  return NODE_STATUS.PASS;
}

/** 改了这些字段，前序节点的提示词就失效了，复用会拿旧材料审新问题。 */
const PROMPT_PATHS = Object.freeze(['question', 'constraints', 'skillId', 'skillOverride']);

/**
 * 决定分叉能复用哪些节点。只有分叉点之前、已完成、且提示词没被补丁改掉的节点才算。
 * @returns {{nodes: object[], reused: string[], reason: string}}
 */
export function planForkReuse(source, fromNode, changes, queue) {
  const nodes = Array.isArray(source?.nodes) ? source.nodes : [];
  if (!fromNode) return { nodes: [], reused: [], reason: '未指定分叉节点，整链重跑' };
  const cut = nodes.find((run) => run.nodeId === fromNode);
  if (!cut) return { nodes: [], reused: [], reason: '分叉节点不在原轨迹里：' + fromNode };
  const invalidated = (changes ?? []).filter((change) => PROMPT_PATHS.includes(change.path)).map((change) => change.path);
  if (invalidated.length > 0) {
    return { nodes: [], reused: [], reason: '补丁改了' + invalidated.join('、') + '，前序提示词已失效，整链重跑' };
  }
  const allowed = new Set((queue ?? []).map((node) => node.nodeId));
  const before = nodes.filter(
    (run) => Number(run.order) < Number(cut.order)
      && [NODE_STATUS.PASS, NODE_STATUS.DISAGREE].includes(run.status)
      && (allowed.size === 0 || allowed.has(run.nodeId)),
  );
  return {
    nodes: before.map((run) => ({ ...run })),
    reused: before.map((run) => run.nodeId),
    reason: before.length > 0
      ? '复用 ' + before.map((run) => run.nodeId).join('、') + ' 的已完成产物，未重新请求模型'
      : '分叉点之前没有可复用的已完成节点',
  };
}

/**
 * @param {{ store: object, gateway: object, now?: () => Date, onEvent?: (event: object) => void, channel?: object|string|(() => object|string) }} options
 */
export function createEngine(options = {}) {
  const store = options.store;
  if (!store) throw new Error('engine 需要 store');
  const gateway = options.gateway;
  if (!gateway) throw new Error('engine 需要 gateway');
  const now = typeof options.now === 'function' ? options.now : () => new Date();
  const onEvent = typeof options.onEvent === 'function' ? options.onEvent : null;
  const estimator = typeof options.estimator === 'function' ? options.estimator : estimateTokens;
  const channelOption = options.channel;
  function readChannelInfo() {
    let value = channelOption;
    try { if (typeof value === 'function') value = value(); } catch { value = null; }
    if (typeof value === 'string') return { channel: value, requested: value, fallback: false, reason: null, code: null };
    if (!value || typeof value !== 'object') return { channel: null, requested: null, fallback: false, reason: null, code: null };
    return {
      channel: value.channel ?? value.mode ?? null,
      requested: value.requested ?? null,
      fallback: Boolean(value.fallback),
      reason: value.reason ?? null,
      code: value.code ?? null,
    };
  }
  const active = new Map();
  const observers = new Set();
  if (onEvent) observers.add(onEvent);

  async function emit(taskId, roundId, type, payload = {}) {
    const record = await store.appendEvent(taskId, roundId, { type, payload });
    for (const fn of [...observers]) {
      try {
        fn(record);
      } catch {
        // 下游观察者失败不影响推演
      }
    }
    return record;
  }

  function skillOf(task) {
    // 评测第 2 组显式关闭技能：只保留输出格式，不加载三条标准与判定阈值。
    if (task.limits?.skillEnabled === false) return BLANK_SKILL;
    return resolveSkill(task.skillId, task.skillOverride);
  }

  /** 早停跳过或预算跳过，统一造一条可显示的节点记录。 */
  function skippedRun(queueNode, role, reason, order) {
    return {
      nodeId: queueNode.nodeId,
      role,
      modelId: queueNode.modelId,
      usedModelId: null,
      status: NODE_STATUS.SKIPPED,
      prompt: '',
      raw: '',
      cleaned: '',
      envelope: null,
      tokens: { input: 0, output: 0, total: 0 },
      tokenSource: null,
      latencyMs: 0,
      attempts: [],
      failure: null,
      skipReason: reason,
      order,
    };
  }

  async function execNode(input) {
    const { task, roundId, queueNode, order, role, prompt, budget, signal, blind, channel, channelRequested, channelFallback, channelReason } = input;
    const startedAt = now().getTime();
    await emit(task.id, roundId, EVENT.NODE_START, {
      nodeId: queueNode.nodeId,
      role,
      modelId: queueNode.modelId,
      fallbackModelId: queueNode.fallbackModelId ?? null,
      order,
    });

    let finalPrompt = prompt;
    let leakNotice = null;
    if (blind && role !== NODE_ROLE.PROPOSER) {
      const leaks = findBlindLeaks(prompt, task.queue, undefined);
      if (leaks.length > 0) {
        leakNotice = leaks;
        for (const leak of leaks) finalPrompt = finalPrompt.split(leak).join('待审方案');
        await emit(task.id, roundId, EVENT.NODE_RETRY, { nodeId: queueNode.nodeId, notice: '盲审替换：' + leaks.join('、') });
      }
    }

    const result = await gateway.call({
      nodeId: queueNode.nodeId,
      modelId: queueNode.modelId,
      fallbackModelId: queueNode.fallbackModelId ?? null,
      messages: [{ role: 'user', content: finalPrompt }],
      signal,
      // 增量带上节点身份，面板才知道这段字是谁在吐。
      onDelta: input.onDelta
        ? (text) => input.onDelta(text, { nodeId: queueNode.nodeId, role, modelId: queueNode.modelId })
        : undefined,
    });

    budget.charge(queueNode.nodeId, result.tokens?.total ?? 0);
    await store.appendReplay(task.id, roundId, {
      nodeId: queueNode.nodeId,
      role,
      requestedModelId: queueNode.modelId,
      usedModelId: result.usedModelId ?? queueNode.modelId,
      temperature: 0.3,
      prompt: finalPrompt,
      raw: result.raw ?? '',
      cleaned: result.cleaned ?? '',
      strategy: result.strategy ?? null,
      attempts: result.attempts ?? [],
      tokens: result.tokens,
      tokenSource: result.tokenSource ?? 'estimate',
      latencyMs: result.latencyMs,
      ok: Boolean(result.ok),
      channel: channel ?? null,
      channelRequested: channelRequested ?? null,
      channelFallback: Boolean(channelFallback),
      channelReason: channelReason ?? null,
      at: now().toISOString(),
    });

    const nodeRun = {
      nodeId: queueNode.nodeId,
      role,
      modelId: queueNode.modelId,
      usedModelId: result.usedModelId ?? queueNode.modelId,
      status: result.ok ? statusOfEnvelope(result.envelope, role) : NODE_STATUS.FAILED,
      prompt: finalPrompt,
      raw: result.raw ?? '',
      cleaned: result.cleaned ?? '',
      envelope: result.envelope ?? null,
      tokens: result.tokens ?? { input: 0, output: 0, total: 0 },
      tokenSource: result.tokenSource ?? 'estimate',
      latencyMs: result.latencyMs ?? now().getTime() - startedAt,
      attempts: result.attempts ?? [],
      failure: result.ok ? null : result.failure ?? { code: 'UNKNOWN', message: '节点失败' },
      order,
      blindNotice: leakNotice,
      viaFallback: Boolean(result.viaFallback),
      channel: channel ?? null,
      channelRequested: channelRequested ?? null,
      channelFallback: Boolean(channelFallback),
      channelReason: channelReason ?? null,
    };

    if (result.ok) {
      await emit(task.id, roundId, EVENT.NODE_ENVELOPE, {
        nodeId: queueNode.nodeId,
        role,
        status: nodeRun.status,
        envelopeStatus: nodeRun.envelope?.status ?? null,
        issues: nodeRun.envelope?.issues ?? [],
        body: String(nodeRun.envelope?.body ?? '').slice(0, 1500),
        tokens: nodeRun.tokens,
        latencyMs: nodeRun.latencyMs,
        strategy: result.strategy ?? null,
      });
    } else {
      await emit(task.id, roundId, EVENT.NODE_FAILED, {
        nodeId: queueNode.nodeId,
        role,
        failure: nodeRun.failure,
        attempts: nodeRun.attempts,
      });
    }
    return nodeRun;
  }

  function budgetSnapshot(budget, reusedTokens = 0) {
    const snapshot = budget.snapshot();
    return { usedTokens: snapshot.usedTokens, limit: snapshot.limit, truncated: false, savedTokens: 0, reusedTokens };
  }

  /**
   * 跑一条轨迹。existing 用于失败重试：复用已完成的节点记录。
   */
  async function execute(input) {
    const task = input.task;
    const queue = task.queue;
    const last = queue.length - 1;
    const skill = skillOf(task);
    if (!skill) throw new Error(ERRORS.UNKNOWN_SKILL + '：' + task.skillId);
    if (queue.length < LIMITS.MIN_QUEUE) throw new Error(ERRORS.QUEUE_TOO_SHORT);

    const existing = input.existing ?? null;
    const kind = input.kind ?? 'r1';
    // roundId 可由调用方预先给定：POST /run 要立刻把它回给面板去订阅。
    const roundId = existing?.roundId ?? input.roundId ?? newRoundId(task.id, kind);
    // retry 复用整条已完成轨迹；fork 只复用分叉点之前的节点，roundId 仍是新的。
    const seed = existing ? existing.nodes : (input.reuseNodes ?? []);
    const nodes = seed.map((run) => ({ ...run }));
    const reusedTokens = (input.reuseNodes ?? []).reduce((sum, run) => sum + Number(run.tokens?.total ?? 0), 0);
    const budget = createBudget({ limit: task.limits?.tokenLimit });
    for (const run of nodes) budget.charge(run.nodeId, run.tokens?.total ?? 0);

    let parentIndex = 0;
    if (input.parentRoundId) {
      const parent = await store.readSnapshot(task.id, input.parentRoundId);
      parentIndex = Number(parent?.index ?? 0) || 0;
    }

    const channelInfo = readChannelInfo();
    const state = {
      roundId,
      taskId: task.id,
      kind,
      channel: channelInfo.channel,
      channelRequested: channelInfo.requested,
      channelFallback: channelInfo.fallback,
      channelReason: channelInfo.reason,
      channelCode: channelInfo.code,
      index: existing?.index ?? (kind === 'rerun' ? parentIndex + 1 : parentIndex || 1),
      parentRoundId: existing?.parentRoundId ?? input.parentRoundId ?? null,
      forkFromNode: existing?.forkFromNode ?? input.forkFromNode ?? null,
      forkChanges: existing?.forkChanges ?? input.forkChanges ?? [],
      forkReuse: existing?.forkReuse ?? input.forkReuse ?? null,
      nodes,
      earlyStop: false,
      judgeEntered: false,
      skipped: [],
      rerunRequested: false,
      rerunCount: Number(existing?.rerunCount ?? input.rerunCount ?? 0),
      budget: budgetSnapshot(budget, reusedTokens),
      final: null,
      evidence: null,
      tree: null,
      diffs: null,
      metrics: null,
      createdAt: existing?.createdAt ?? now().toISOString(),
      status: 'running',
      error: null,
    };

    await emit(task.id, roundId, EVENT.ROUND_START, {
      kind,
      parentRoundId: state.parentRoundId,
      forkFromNode: state.forkFromNode,
      forkChanges: state.forkChanges,
      forkReuse: state.forkReuse,
      queue: describeQueue(queue),
      skill: { id: skill.id, name: skill.name, customized: Boolean(skill.customized) },
      blind: Boolean(task.limits?.blind),
      limits: task.limits,
      channel: state.channel,
      channelRequested: state.channelRequested,
      channelFallback: state.channelFallback,
      channelReason: state.channelReason,
    });

    let paused = false;
    let truncated = false;

    // ---- 阶段 A：M1 与审查链 ----
    for (let order = 0; order < last; order++) {
      const queueNode = queue[order];
      const role = queueNode.role ?? (order === 0 ? NODE_ROLE.PROPOSER : NODE_ROLE.REVIEWER);
      const done = state.nodes.find((run) => run.nodeId === queueNode.nodeId);
      if (done && done.status !== NODE_STATUS.FAILED) continue;
      if (done && done.status === NODE_STATUS.FAILED) {
        const index = state.nodes.indexOf(done);
        state.nodes.splice(index, 1);
      }
      if (!budget.canStart()) {
        truncated = true;
        await emit(task.id, roundId, EVENT.BUDGET_TRUNCATED, { nodeId: queueNode.nodeId, budget: budget.snapshot() });
        break;
      }

      const prompt = role === NODE_ROLE.PROPOSER
        ? buildProposerPrompt({ task, skill })
        : buildReviewerPrompt({
            task,
            skill,
            corePlan: corePlanOf(state.nodes.find((run) => run.role === NODE_ROLE.PROPOSER)),
            priorRuns: state.nodes.filter((run) => run.role === NODE_ROLE.REVIEWER),
            nodeId: queueNode.nodeId,
            position: order,
            total: queue.length,
            fullContext: Boolean(task.limits?.fullContext),
          });

      const run = await execNode({
        task,
        roundId,
        queueNode,
        order,
        role,
        prompt,
        budget,
        signal: input.signal,
        blind: Boolean(task.limits?.blind),
        channel: state.channel,
        channelRequested: state.channelRequested,
        channelFallback: state.channelFallback,
        channelReason: state.channelReason,
        onDelta: input.onDelta,
      });
      state.nodes.push(run);
      if (run.status === NODE_STATUS.FAILED) {
        paused = true;
        break;
      }
    }

    // ---- 阶段 B：早停判定与裁决 ----
    const reviewerIds = queue.slice(1, last).map((node) => node.nodeId);
    const reviewerRuns = () => state.nodes.filter((run) => run.role === NODE_ROLE.REVIEWER);
    const judgeNode = queue[last];
    const judgeRun = () => state.nodes.find((run) => run.nodeId === judgeNode.nodeId);

    if (!paused && !truncated) {
      const finished = reviewerIds.every((id) => {
        const run = state.nodes.find((item) => item.nodeId === id);
        return run && (run.status === NODE_STATUS.PASS || run.status === NODE_STATUS.DISAGREE);
      });
      const allPass = finished && reviewerRuns().every((run) => run.status === NODE_STATUS.PASS);

      if (allPass) {
        state.earlyStop = true;
        state.skipped.push(judgeNode.nodeId);
        if (!judgeRun()) {
          state.nodes.push(skippedRun(judgeNode, NODE_ROLE.JUDGE, 'earlyStop', last));
        }
        await emit(task.id, roundId, EVENT.EARLY_STOP, {
          at: queue[last - 1]?.nodeId ?? null,
          skipped: judgeNode.nodeId,
          reason: LABELS.earlyStop,
        });
        await emit(task.id, roundId, EVENT.NODE_SKIPPED, { nodeId: judgeNode.nodeId, reason: 'earlyStop' });
      } else {
        state.judgeEntered = true;
        await emit(task.id, roundId, EVENT.JUDGE_ENTER, {
          nodeId: judgeNode.nodeId,
          disputes: reviewerRuns().filter((run) => run.status === NODE_STATUS.DISAGREE).length,
        });
        let current = judgeRun();
        if (!current || current.status === NODE_STATUS.FAILED || current.status === NODE_STATUS.SKIPPED) {
          if (current) state.nodes = state.nodes.filter((run) => run.nodeId !== judgeNode.nodeId);
          if (!budget.canStart()) {
            truncated = true;
            await emit(task.id, roundId, EVENT.BUDGET_TRUNCATED, { nodeId: judgeNode.nodeId, budget: budget.snapshot() });
          } else {
            current = await execNode({
              task,
              roundId,
              queueNode: judgeNode,
              order: last,
              role: NODE_ROLE.JUDGE,
              prompt: buildJudgePrompt({
                task,
                skill,
                corePlan: corePlanOf(state.nodes.find((run) => run.role === NODE_ROLE.PROPOSER)),
                priorRuns: reviewerRuns(),
                nodeId: judgeNode.nodeId,
                fullContext: Boolean(task.limits?.fullContext),
              }),
              budget,
              signal: input.signal,
              blind: Boolean(task.limits?.blind),
              channel: state.channel,
              channelRequested: state.channelRequested,
              channelFallback: state.channelFallback,
              channelReason: state.channelReason,
              onDelta: input.onDelta,
            });
            state.nodes.push(current);
            if (current.status === NODE_STATUS.FAILED) paused = true;
          }
        }
        if (!paused && current && current.envelope?.action === 'rerun' && state.rerunCount < (task.limits?.maxRerun ?? LIMITS.MAX_RERUN)) {
          state.rerunRequested = true;
          await emit(task.id, roundId, EVENT.RERUN, { nodeId: judgeNode.nodeId, rerunCount: state.rerunCount + 1 });
        }
      }
    }

    if (truncated) {
      for (let order = 1; order < last; order++) {
        const queueNode = queue[order];
        if (!state.nodes.find((run) => run.nodeId === queueNode.nodeId)) {
          state.nodes.push(skippedRun(queueNode, NODE_ROLE.REVIEWER, 'budget', order));
          state.skipped.push(queueNode.nodeId);
        }
      }
      if (!judgeRun()) {
        state.nodes.push(skippedRun(judgeNode, NODE_ROLE.JUDGE, 'budget', last));
        state.skipped.push(judgeNode.nodeId);
      }
    }

    // ---- 合成 ----
    const cancelled = Boolean(input.signal?.aborted);
    if (cancelled) {
      // 中止不是模型出错：把中止节点的原因改写成用户动作，别报成超时。
      for (const run of state.nodes) {
        if (run.status === NODE_STATUS.FAILED && run.failure?.code !== 'CANCELLED') {
          run.failure = { code: 'CANCELLED', message: ERRORS.NODE_CANCELLED, httpStatus: null, retryable: false };
        }
      }
    }
    state.status = cancelled ? TASK_STATUS.CANCELLED : paused ? 'paused' : 'done';
    state.budget = { ...budget.snapshot(), truncated, savedTokens: 0, reusedTokens };

    if (state.earlyStop) {
      const proposerRun = state.nodes.find((run) => run.role === NODE_ROLE.PROPOSER);
      state.budget.savedTokens = estimateSkippedTokens(
        task,
        corePlanOf(proposerRun),
        summarizeDisputes(reviewerRuns()),
        estimator,
      );
    }

    await emit(task.id, roundId, EVENT.COMPOSE, { earlyStop: state.earlyStop, judgeEntered: state.judgeEntered, truncated });

    state.final = composeFinal(state, task);
    state.evidence = buildEvidence(state.nodes, state.final.body ?? '');

    // 补写：只针对未回应的异议，最多一次，不增加整链重跑次数。
    if (!paused && state.judgeEntered && openIssues(state.evidence).length > 0) {
      const missing = openIssues(state.evidence);
      const fix = await gateway.call({
        nodeId: judgeNode.nodeId + ':fix',
        modelId: judgeNode.modelId,
        fallbackModelId: judgeNode.fallbackModelId ?? null,
        messages: [
          {
            role: 'user',
            content: buildFixPrompt({
              task,
              missing: missing.map((issue) => issue.nodeId + '：' + issue.target),
              finalBody: state.final.body ?? '',
            }),
          },
        ],
        signal: input.signal,
      });
      budget.charge(judgeNode.nodeId + ':fix', fix.tokens?.total ?? 0);
      // 补写也是一次模型调用：无论成功失败都记录实际模型、尝试与通道来源。
      await store.appendReplay(task.id, roundId, {
        nodeId: judgeNode.nodeId + ':fix',
        role: 'judge-fix',
        prompt: '补写缺失异议回应',
        requestedModelId: judgeNode.modelId,
        usedModelId: fix.usedModelId ?? judgeNode.modelId,
        fallbackModelId: judgeNode.fallbackModelId ?? null,
        viaFallback: Boolean(fix.viaFallback),
        attempts: fix.attempts ?? [],
        raw: fix.raw ?? '',
        cleaned: fix.cleaned ?? '',
        ok: Boolean(fix.ok),
        failure: fix.ok ? null : fix.failure ?? { code: 'UNKNOWN', message: '补写失败' },
        tokens: fix.tokens ?? { input: 0, output: 0, total: 0 },
        tokenSource: fix.tokenSource ?? 'estimate',
        channel: state.channel ?? null,
        channelRequested: state.channelRequested ?? null,
        channelFallback: Boolean(state.channelFallback),
        channelReason: state.channelReason ?? null,
        at: now().toISOString(),
      });
      if (fix.ok && fix.cleaned) {
        state.evidence = applyFixPass(state.evidence, fix.cleaned);
        state.final = { ...state.final, body: (state.final.body ?? '') + '\n\n【补写】\n' + String(fix.cleaned).trim() };
        state.fixPasses = (state.evidence.fixPasses ?? 0);
        state.budget = { ...budget.snapshot(), truncated, savedTokens: state.budget.savedTokens, reusedTokens };
      } else {
        state.fixError = fix.failure ?? { code: 'UNKNOWN', message: '补写失败' };
      }
    }

    state.tree = buildTree(state.nodes, state.evidence);
    state.diffs = buildDiffs(state);
    state.metrics = computeMetrics(state);
    state.updatedAt = now().toISOString();

    const snapshotPath = await store.writeSnapshot(task.id, roundId, state);
    await emit(task.id, roundId, EVENT.COMPOSED, {
      metrics: state.metrics,
      closure: state.evidence?.closure ?? null,
      finalSource: state.final?.source ?? null,
      snapshotPath,
    });
    // 重跑子轮预先编好号，父轮结束前就告诉订阅者下一步去哪条轨迹。
    const spawnedRoundId = state.rerunRequested ? (input.rerunRoundId ?? null) : null;
    if (spawnedRoundId) {
      await emit(task.id, roundId, EVENT.ROUND_SPAWNED, { roundId: spawnedRoundId, kind: 'rerun' });
    }
    // 任务状态必须在 round.end 之前落盘：面板收到 done 就会去读任务，晚一步就看到「运行中」。
    const prior = await store.readTask(task.id);
    await store.updateTask(task.id, {
      status: taskStatusOf(state),
      latestRoundId: roundId,
      roundIds: [...new Set([...(prior?.roundIds ?? []), roundId])],
    });
    await emit(task.id, roundId, EVENT.ROUND_END, {
      status: state.status,
      earlyStop: state.earlyStop,
      judgeEntered: state.judgeEntered,
      truncated,
      rerunRequested: state.rerunRequested,
      spawnedRoundId,
    });

    return state;
  }

  /** 写报告：从快照生成，不重新请求模型。 */
  async function writeReportFor(task, roundId, meta = {}) {
    const snapshot = await store.readSnapshot(task.id, roundId);
    if (!snapshot) throw new Error(ERRORS.UNKNOWN_ROUND + '：' + roundId);
    const channelMeta = {
      channel: snapshot.channel ?? meta.channel,
      channelRequested: snapshot.channelRequested ?? meta.channelRequested,
      channelFallback: snapshot.channelFallback ?? meta.channelFallback,
      channelReason: snapshot.channelReason ?? meta.channelReason,
    };
    const text = buildReport(snapshot, task, {
      generatedAt: now().toISOString(),
      replayPath: roundId + '/replay.jsonl',
      ...channelMeta,
      ...meta,
    });
    await store.writeReport(task.id, roundId, text);
    return text;
  }

  /** 轨迹状态 → 任务状态。中止与失败暂停要分开，面板才能给出不同的下一步。 */
  function taskStatusOf(round) {
    if (round.status === TASK_STATUS.DONE) return TASK_STATUS.DONE;
    if (round.status === TASK_STATUS.CANCELLED) return TASK_STATUS.CANCELLED;
    return TASK_STATUS.PAUSED;
  }

  async function runOnce(task, input = {}) {
    if (active.has(task.id)) throw new Error(ERRORS.TASK_RUNNING);
    const kind = input.kind ?? 'r1';
    const roundId = input.roundId ?? newRoundId(task.id, kind);
    const rerunRoundId = newRoundId(task.id, 'rerun');
    const promise = (async () => {
      await store.updateTask(task.id, { status: TASK_STATUS.RUNNING });
      const first = await execute({ task, kind, roundId, rerunRoundId, signal: input.signal, onDelta: input.onDelta });
      const rounds = [first];
      if (first.rerunRequested) {
        const second = await execute({
          task,
          kind: 'rerun',
          roundId: rerunRoundId,
          parentRoundId: first.roundId,
          rerunCount: first.rerunCount + 1,
          signal: input.signal,
          onDelta: input.onDelta,
        });
        rounds.push(second);
      }
      const latest = rounds[rounds.length - 1];
      const roundIds = [...new Set([...(task.roundIds ?? []), ...rounds.map((item) => item.roundId)])];
      await store.updateTask(task.id, {
        status: taskStatusOf(latest),
        latestRoundId: latest.roundId,
        roundIds,
      });
      return { rounds, latest };
    })();
    active.set(task.id, promise);
    try {
      return await promise;
    } finally {
      active.delete(task.id);
    }
  }

  return {
    gateway,
    store,

    /** 起一局。返回首轮与重跑轮（如果有）。 */
    run: runOnce,

    /** 从失败轨迹继续：复用已完成节点，只重跑失败节点及其后续。 */
    async retry(task, roundId, input = {}) {
      const snapshot = await store.readSnapshot(task.id, roundId);
      if (!snapshot) throw new Error(ERRORS.UNKNOWN_ROUND + '：' + roundId);
      const pending = snapshot.nodes.find((run) => run.status === NODE_STATUS.FAILED);
      if (!pending) throw new Error('该轨迹没有失败节点可重试');
      const result = await execute({
        task,
        kind: snapshot.kind ?? 'r1',
        parentRoundId: snapshot.parentRoundId,
        rerunCount: snapshot.rerunCount ?? 0,
        existing: snapshot,
        signal: input.signal,
        onDelta: input.onDelta,
      });
      await store.updateTask(task.id, {
        status: taskStatusOf(result),
        latestRoundId: result.roundId,
        roundIds: [...new Set([...(task.roundIds ?? []), result.roundId])],
      });
      return result;
    },

    /** 从已完成节点分叉：新轨迹编号，原轨迹保留，分叉点之前的产物直接复用。 */
    async fork(task, input = {}) {
      const source = await store.readSnapshot(task.id, input.roundId);
      if (!source) throw new Error(ERRORS.UNKNOWN_ROUND + '：' + input.roundId);
      const { task: patched, changes } = applyPatch(task, input.patch ?? {});
      const verdict = validateQueue(patched.queue);
      if (!verdict.ok) throw new Error(verdict.message);
      const reuse = planForkReuse(source, input.fromNode ?? null, changes, patched.queue);
      const result = await execute({
        task: patched,
        kind: 'fork',
        parentRoundId: input.roundId,
        forkFromNode: input.fromNode ?? null,
        forkChanges: changes,
        forkReuse: { reused: reuse.reused, reason: reuse.reason },
        reuseNodes: reuse.nodes,
        rerunCount: 0,
        signal: input.signal,
        onDelta: input.onDelta,
      });
      await store.appendEvent(task.id, result.roundId, {
        type: EVENT.FORKED,
        payload: { from: input.roundId, fromNode: input.fromNode ?? null, changes, reused: reuse.reused, reason: reuse.reason },
      });
      await store.updateTask(task.id, {
        status: taskStatusOf(result),
        latestRoundId: result.roundId,
        roundIds: [...new Set([...(task.roundIds ?? []), result.roundId])],
      });
      return { ...result, patchedTask: patched };
    },

    async readRound(taskId, roundId) {
      return store.readSnapshot(taskId, roundId);
    },

    async report(task, roundId, meta) {
      return writeReportFor(task, roundId, meta);
    },

    get running() {
      return [...active.keys()];
    },

    isRunning(taskId) {
      return active.has(taskId);
    },

    /** 构造后再挂事件观察者（面板的 SSE 推送用），返回退订函数。 */
    observe(fn) {
      if (typeof fn !== 'function') return () => {};
      observers.add(fn);
      return () => observers.delete(fn);
    },
  };
}

export { DECISION };
