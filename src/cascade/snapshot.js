/**
 * 事件流折叠成快照。trace.jsonl 是唯一真源，snapshot.json 只是折叠缓存：
 * 缓存丢了或写坏了就从这里重建，全程不请求模型。
 * 信封从 replay.jsonl 的原始响应重新解析，拿回未被截断的正文。
 */
import { EVENT, NODE_ROLE, NODE_STATUS } from './shared/constants.js';
import { composeFinal } from './compose.js';
import { buildEvidence, buildTree } from './evidence.js';
import { buildDiffs } from './diff.js';
import { computeMetrics, estimateSkippedTokens } from './metrics.js';
import { corePlanOf, summarizeDisputes } from './router.js';
import { estimateTokens, parseEnvelope } from './gateway/index.js';

const DONE_STATUS = [NODE_STATUS.PASS, NODE_STATUS.DISAGREE];

function emptyTokens() {
  return { input: 0, output: 0, total: 0 };
}

/** 节点状态口径与引擎一致：审查者看信封，其余成功即 PASS。 */
function statusOf(envelope, role) {
  if (role === NODE_ROLE.REVIEWER) {
    return envelope?.status === 'DISAGREE' ? NODE_STATUS.DISAGREE : NODE_STATUS.PASS;
  }
  return NODE_STATUS.PASS;
}

/**
 * @param {{events: object[], replays?: object[], task?: object|null, roundId: string, parentIndex?: number}} input
 * @returns {object|null} 折叠出的快照；没有 round.start 时返回 null
 */
export function foldSnapshot(input = {}) {
  const events = [...(input.events ?? [])].sort((a, b) => Number(a?.seq ?? 0) - Number(b?.seq ?? 0));
  const start = events.find((row) => row?.type === EVENT.ROUND_START);
  if (!start) return null;

  const meta = start.payload ?? {};
  const task = input.task ?? null;
  const queue = Array.isArray(meta.queue) && meta.queue.length > 0 ? meta.queue : (task?.queue ?? []);
  const queueByNode = new Map(queue.map((node) => [node.nodeId, node]));
  const replayByNode = new Map();
  for (const row of input.replays ?? []) if (row?.nodeId) replayByNode.set(row.nodeId, row);

  const byNode = new Map();
  const seqOrder = [];
  const blindNotices = new Map();

  function ensure(nodeId, hint = {}) {
    if (byNode.has(nodeId)) return byNode.get(nodeId);
    const queued = queueByNode.get(nodeId) ?? {};
    const run = {
      nodeId,
      role: hint.role ?? queued.role ?? NODE_ROLE.REVIEWER,
      modelId: hint.modelId ?? queued.modelId ?? '',
      usedModelId: null,
      status: NODE_STATUS.PENDING,
      prompt: '',
      raw: '',
      cleaned: '',
      envelope: null,
      tokens: emptyTokens(),
      latencyMs: 0,
      attempts: [],
      failure: null,
      order: Number.isFinite(Number(hint.order)) ? Number(hint.order) : seqOrder.length,
    };
    byNode.set(nodeId, run);
    seqOrder.push(nodeId);
    return run;
  }

  const state = {
    roundId: input.roundId ?? start.roundId ?? '',
    taskId: task?.id ?? start.payload?.taskId ?? '',
    kind: meta.kind ?? 'r1',
    index: Number(input.parentIndex ?? 0) + (meta.kind === 'rerun' ? 1 : 0) || 1,
    parentRoundId: meta.parentRoundId ?? null,
    forkFromNode: meta.forkFromNode ?? null,
    forkChanges: meta.forkChanges ?? [],
    forkReuse: meta.forkReuse ?? null,
    earlyStop: false,
    judgeEntered: false,
    skipped: [],
    rerunRequested: false,
    rerunCount: 0,
    truncated: false,
    status: 'running',
    error: null,
    createdAt: start.ts ? new Date(start.ts).toISOString() : null,
    rebuilt: true,
  };

  for (const row of events) {
    const payload = row?.payload ?? {};
    switch (row?.type) {
      case EVENT.NODE_START: {
        const run = ensure(payload.nodeId, payload);
        run.status = NODE_STATUS.RUNNING;
        run.role = payload.role ?? run.role;
        run.modelId = payload.modelId ?? run.modelId;
        run.order = Number.isFinite(Number(payload.order)) ? Number(payload.order) : run.order;
        break;
      }
      case EVENT.NODE_RETRY: {
        if (typeof payload.notice === 'string' && payload.notice.startsWith('盲审替换：')) {
          blindNotices.set(payload.nodeId, payload.notice.slice('盲审替换：'.length).split('、'));
        }
        break;
      }
      case EVENT.NODE_ENVELOPE: {
        const run = ensure(payload.nodeId, payload);
        run.status = payload.status ?? statusOf({ status: payload.envelopeStatus }, run.role);
        run.envelope = {
          status: payload.envelopeStatus ?? null,
          issues: payload.issues ?? [],
          body: payload.body ?? '',
        };
        run.tokens = payload.tokens ?? emptyTokens();
        run.latencyMs = Number(payload.latencyMs ?? 0);
        break;
      }
      case EVENT.NODE_FAILED: {
        const run = ensure(payload.nodeId, payload);
        run.status = NODE_STATUS.FAILED;
        run.failure = payload.failure ?? { code: 'UNKNOWN', message: '节点失败' };
        run.attempts = payload.attempts ?? [];
        break;
      }
      case EVENT.NODE_SKIPPED: {
        const run = ensure(payload.nodeId, payload);
        run.status = NODE_STATUS.SKIPPED;
        run.skipReason = payload.reason ?? null;
        if (!state.skipped.includes(payload.nodeId)) state.skipped.push(payload.nodeId);
        break;
      }
      case EVENT.EARLY_STOP:
        state.earlyStop = true;
        if (payload.skipped && !state.skipped.includes(payload.skipped)) state.skipped.push(payload.skipped);
        break;
      case EVENT.JUDGE_ENTER:
        state.judgeEntered = true;
        break;
      case EVENT.RERUN:
        state.rerunRequested = true;
        state.rerunCount = Number(payload.rerunCount ?? state.rerunCount + 1);
        break;
      case EVENT.BUDGET_TRUNCATED:
        state.truncated = true;
        break;
      case EVENT.COMPOSE:
        state.earlyStop = Boolean(payload.earlyStop ?? state.earlyStop);
        state.judgeEntered = Boolean(payload.judgeEntered ?? state.judgeEntered);
        state.truncated = Boolean(payload.truncated ?? state.truncated);
        break;
      case EVENT.ROUND_END:
        state.status = payload.status ?? state.status;
        state.earlyStop = Boolean(payload.earlyStop ?? state.earlyStop);
        state.judgeEntered = Boolean(payload.judgeEntered ?? state.judgeEntered);
        state.truncated = Boolean(payload.truncated ?? state.truncated);
        state.rerunRequested = Boolean(payload.rerunRequested ?? state.rerunRequested);
        state.updatedAt = row.ts ? new Date(row.ts).toISOString() : state.updatedAt;
        break;
      default:
        break;
    }
  }

  // replay 里有完整提示与原始响应：重新解析信封，拿回事件里被截断的正文。
  for (const [nodeId, run] of byNode) {
    const replay = replayByNode.get(nodeId);
    if (!replay) {
      if (blindNotices.has(nodeId)) run.blindNotice = blindNotices.get(nodeId);
      continue;
    }
    run.prompt = replay.prompt ?? run.prompt;
    run.raw = replay.raw ?? run.raw;
    run.modelId = replay.requestedModelId ?? run.modelId;
    run.usedModelId = replay.usedModelId ?? run.modelId;
    run.viaFallback = Boolean(replay.usedModelId && replay.requestedModelId && replay.usedModelId !== replay.requestedModelId);
    run.attempts = replay.attempts ?? run.attempts;
    run.tokens = replay.tokens ?? run.tokens;
    run.latencyMs = Number(replay.latencyMs ?? run.latencyMs);
    if (replay.ok === false) {
      run.status = NODE_STATUS.FAILED;
    } else if (run.status !== NODE_STATUS.SKIPPED) {
      const parsed = parseEnvelope(replay.raw ?? '');
      run.cleaned = parsed.cleaned ?? replay.cleaned ?? '';
      if (parsed.ok) {
        run.envelope = parsed.envelope;
        run.status = statusOf(parsed.envelope, run.role);
      } else if (!run.envelope) {
        run.cleaned = run.cleaned || (replay.cleaned ?? '');
      }
    }
    if (blindNotices.has(nodeId)) run.blindNotice = blindNotices.get(nodeId);
  }

  const nodes = [...byNode.values()].sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0));
  state.nodes = nodes;

  const usedTokens = nodes.reduce((sum, run) => sum + Number(run.tokens?.total ?? 0), 0);
  const limit = Number(meta.limits?.tokenLimit ?? task?.limits?.tokenLimit ?? 0) || 0;
  state.budget = { usedTokens, limit, truncated: state.truncated, savedTokens: 0, exceeded: limit > 0 && usedTokens >= limit };

  // 合成与指标走与在线路径同一批纯函数，重建结果才不会和跑出来的不一致。
  const effectiveTask = task ?? { id: state.taskId, question: '', constraints: [], queue };
  state.final = composeFinal(state, effectiveTask);
  state.evidence = buildEvidence(nodes, state.final.body ?? '');
  if (state.earlyStop) {
    const proposer = nodes.find((run) => run.role === NODE_ROLE.PROPOSER);
    const reviewers = nodes.filter((run) => run.role === NODE_ROLE.REVIEWER);
    state.budget.savedTokens = estimateSkippedTokens(
      effectiveTask,
      corePlanOf(proposer),
      summarizeDisputes(reviewers),
      estimateTokens,
    );
  }
  state.tree = buildTree(nodes, state.evidence);
  state.diffs = buildDiffs(state);
  state.metrics = computeMetrics(state);
  return state;
}
