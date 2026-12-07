import { EVENT, ERRORS } from '../shared/constants.js';
import { validateScenario } from '../kernel/validate.js';
import { bestResponse } from '../kernel/bestResponse.js';
import { stepRole, finalizeRound } from '../kernel/step.js';
import { evaluateTermination } from '../kernel/terminate.js';
import { hash32, makeRng, shuffle } from '../kernel/rng.js';
import { createEvent } from './events.js';
import { readPath, writePath } from './control.js';
import { withDeadline, fallbackIntent, oneHot, LLM_TIMEOUT_MS, LLM_BREAKER_MS } from './intents.js';

/**
 * 跑一局：逐轮、逐角色推进，每个标准事件立即落 trace.jsonl。
 * 只用 HostPort，不碰 node:*，也不 import adapter；LLM 通过 options.intent 注入。
 * channel: solver | llm | mixed；mixed 时按角色顺序奇偶分配（偶数位走 LLM）。
 */
export async function runSimulation(scenario, options) {
  const host = options.host;
  const runId = options.runId;
  const seed = options.seed ?? 1;
  const controller = options.controller;
  const onEvent = options.onEvent;
  const channel = options.channel ?? 'solver';
  const intent = options.intent ?? null;
  const llmTimeoutMs = options.llmTimeoutMs ?? LLM_TIMEOUT_MS;
  const breakerMs = options.breakerMs ?? LLM_BREAKER_MS;
  const source = options.source ?? channel;

  const validation = validateScenario(scenario);
  if (!validation.ok) throw new Error(ERRORS.SCENARIO_INVALID + '：' + validation.errors.join('；'));

  let seq = 0;
  const emit = async (type, payload, round) => {
    const event = createEvent({ seq: ++seq, ts: host.now(), runId, round, type, payload });
    await host.artifacts.appendEvent(runId, event);
    if (onEvent) onEvent(event);
    return event;
  };

  await emit(
    EVENT.RUN_START,
    {
      scenarioId: scenario.id,
      scenarioName: scenario.name,
      seed,
      channel,
      params: scenario.params,
      agents: scenario.agents.map((a) => ({ id: a.id, role: a.role, cooperation: a.cooperation })),
      algorithm: channel === 'solver' ? 'round-robin-best-response' : 'round-robin-best-response+llm',
    },
    0,
  );

  const initRng = makeRng(hash32(seed, 'init'));
  const profile = {};
  for (const agent of scenario.agents) {
    profile[agent.id] = agent.strategies[Math.floor(initRng() * agent.strategies.length) % agent.strategies.length];
  }

  let active = scenario;
  let state = { round: 0, lastStrategies: { ...profile }, history: [] };
  const records = [];
  const interventions = [];
  const intentLog = [];
  let firstEquilibriumRound = null;
  // 注入会改变博弈本身，此前的均衡不再代表当前博弈，从本轮重新计数。
  let equilibriumSince = 1;
  let reason = 'maxRounds';
  let converged = false;
  const runStartedAt = host.now();
  let breakerAtRound = null;
  const maxRounds = options.maxRounds ?? active.termination.maxRounds;

  const wantsLlm = (index) => Boolean(intent) && (channel === 'llm' || (channel === 'mixed' && index % 2 === 0));

  /** 单次取意图：全局熔断 → 硬超时 → 结构性校验，任何一环失败都只降级，不阻塞整局。 */
  async function askLlm(agent, round) {
    const started = host.now();
    if (breakerAtRound !== null || host.now() - runStartedAt > breakerMs) {
      if (breakerAtRound === null) breakerAtRound = round;
      return { engine: 'solver', degraded: true, degradedReason: ERRORS.LLM_BREAKER, latencyMs: 0 };
    }
    const outcome = await withDeadline(
      Promise.resolve().then(() =>
        intent({ scenario: active, agent, round, lastStrategies: { ...profile }, history: records.map((record) => record.signature), seed }),
      ),
      llmTimeoutMs,
    );
    const latencyMs = Math.max(0, host.now() - started);
    if (outcome.timeout) return { engine: 'llm', degraded: true, degradedReason: ERRORS.LLM_TIMEOUT, latencyMs };
    if (outcome.error) {
      const reasonText = outcome.error?.name === 'AbortError' ? ERRORS.LLM_TIMEOUT : (outcome.error?.reason ?? ERRORS.LLM_ERROR);
      return { engine: 'llm', degraded: true, degradedReason: reasonText, latencyMs };
    }
    const value = outcome.value;
    if (!value || value.ok === false) {
      return { engine: 'llm', degraded: true, degradedReason: value?.reason ?? ERRORS.LLM_BAD_JSON, latencyMs };
    }
    if (!agent.strategies.includes(value.strategy)) {
      return { engine: 'llm', degraded: true, degradedReason: ERRORS.LLM_OUT_OF_RANGE, latencyMs };
    }
    return {
      engine: 'llm',
      degraded: false,
      degradedReason: null,
      latencyMs,
      strategy: value.strategy,
      distribution: value.distribution ?? oneHot(agent, value.strategy),
    };
  }

  for (let round = 1; round <= maxRounds; round++) {
    await controller.gate();
    const actions = controller.drain();
    await emit(EVENT.ROUND_START, { order: [] }, round);

    for (const action of actions) {
      const diff = { type: action.type, round, changes: [], note: '' };
      if (action.type === 'injectEvent') {
        const before = readPath(active, action.path);
        active = writePath(active, action.path, action.value);
        diff.changes.push({ path: action.path, before, after: action.value });
        diff.note = '从本轮起生效';
        if (before !== action.value) {
          equilibriumSince = round;
          firstEquilibriumRound = null;
        }
      } else if (action.type === 'setGoal') {
        const agent = active.agents.find((a) => a.id === action.roleId);
        if (agent) diff.changes.push({ path: 'agents.' + action.roleId + '.goal', before: agent.goal, after: action.goal });
        diff.note = source === 'solver' ? '当前为确定性求解器通道，目标已记录但不改变出招；切到 LLM 通道后生效' : '已并入下一轮提示';
      }
      interventions.push(diff);
      await emit(EVENT.INTERVENE, diff, round);
    }

    const order =
      options.order === 'random'
        ? shuffle(active.agents.map((a) => a.id), makeRng(hash32(seed, 'order', round)))
        : active.agents.map((a) => a.id);

    let roundDegraded = false;
    for (const [index, roleId] of order.entries()) {
      const agent = active.agents.find((a) => a.id === roleId);
      const viaLlm = wantsLlm(index);
      const response = bestResponse(active, { lastStrategies: profile }, roleId, seed);
      let chosen = { strategy: response.strategy, distribution: response.distribution, expectedUtility: response.expectedUtility };
      let engineTag = 'solver';
      let degraded = false;
      let degradedReason = null;
      let latencyMs = 0;
      let fallback = null;

      if (viaLlm) {
        const answer = await askLlm(agent, round);
        engineTag = answer.engine;
        latencyMs = answer.latencyMs;
        degraded = answer.degraded;
        degradedReason = answer.degradedReason ?? null;
        if (degraded) {
          const parked = fallbackIntent(agent, round, profile, seed);
          fallback = parked.fallback;
          chosen = { strategy: parked.strategy, distribution: parked.distribution, expectedUtility: response.expectedUtility };
          roundDegraded = true;
        } else {
          chosen = { strategy: answer.strategy, distribution: answer.distribution, expectedUtility: response.expectedUtility };
        }
      }

      profile[roleId] = chosen.strategy;
      state = stepRole(active, state, roleId, chosen.strategy);
      intentLog.push({ round, roleId, engine: engineTag, channel: viaLlm ? 'llm' : 'solver', degraded, degradedReason, latencyMs });
      await emit(
        EVENT.AGENT_INTENT,
        {
          roleId,
          strategy: chosen.strategy,
          distribution: chosen.distribution,
          expectedUtility: Number((chosen.expectedUtility ?? 0).toFixed(6)),
          source: engineTag,
          engine: engineTag,
          channel: viaLlm ? 'llm' : 'solver',
          degraded,
          degradedReason,
          latencyMs,
          fallback,
        },
        round,
      );
    }

    const result = finalizeRound(active, { round, lastStrategies: { ...profile }, history: [] }, profile, { seed });
    await emit(
      EVENT.SETTLE,
      {
        payoffs: result.payoffs,
        utilities: result.utilities,
        gains: result.gains,
        maxGain: result.maxGain,
        signature: result.signature,
        strategies: result.strategies,
      },
      round,
    );

    const record = {
      round,
      strategies: { ...profile },
      payoffs: result.payoffs,
      utilities: result.utilities,
      gains: result.gains,
      maxGain: result.maxGain,
      signature: result.signature,
      intervened: actions.length > 0,
      degraded: roundDegraded,
    };
    records.push(record);
    if (firstEquilibriumRound === null && round >= equilibriumSince && result.maxGain < active.termination.epsilon) {
      firstEquilibriumRound = round;
    }
    state = { round, lastStrategies: { ...profile }, history: records.map((r) => r.signature) };

    const verdict = evaluateTermination(active, records);
    await emit(EVENT.ROUND_END, { round, maxGain: result.maxGain, verdict }, round);

    if (verdict.done) {
      reason = verdict.reason;
      converged = verdict.reason === 'epsilon' || verdict.reason === 'stable';
      break;
    }
    reason = verdict.reason ?? 'maxRounds';
  }

  if (controller.status !== 'terminated') controller.finish();
  const last = records[records.length - 1];
  const degradedLog = intentLog.filter((item) => item.degraded);
  // 只统计真正发出去的模型调用，solver 的 0 延迟不参与平均，否则混排下均值会被稀释一半。
  const latencies = intentLog.filter((item) => item.channel === 'llm').map((item) => item.latencyMs).filter((value) => Number.isFinite(value));
  const summary = {
    runId,
    scenarioId: active.id,
    channel,
    converged,
    reason,
    rounds: records.length,
    epsilon: last ? last.maxGain : Number.POSITIVE_INFINITY,
    firstEquilibriumRound,
    minRounds: active.rounds.min,
    degradedRounds: [...new Set(degradedLog.map((item) => item.round))],
    degradedIntents: degradedLog.length,
    breakerAtRound,
    elapsedMs: Math.max(0, host.now() - runStartedAt),
    avgLatencyMs: latencies.length > 0 ? Number((latencies.reduce((sum, value) => sum + value, 0) / latencies.length).toFixed(1)) : 0,
    maxLatencyMs: latencies.length > 0 ? Math.max(...latencies) : 0,
  };
  await emit(EVENT.TERMINATE, summary, records.length);
  return summary;
}
