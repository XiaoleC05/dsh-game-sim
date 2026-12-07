import { EVENT } from '../shared/constants.js';

export const EVENT_TYPES = Object.freeze([
  EVENT.RUN_START,
  EVENT.ROUND_START,
  EVENT.AGENT_INTENT,
  EVENT.SETTLE,
  EVENT.ROUND_END,
  EVENT.INTERVENE,
  EVENT.TERMINATE,
  EVENT.ERROR,
]);

/** 事件信封：所有字段必填（round 允许 0），保证 trace 每行自解释。 */
export function createEvent({ seq, ts, runId, round, type, payload }) {
  if (!EVENT_TYPES.includes(type)) throw new Error('未知事件类型：' + String(type));
  return { seq, ts, runId, round, type, payload: payload ?? {} };
}

/** 折叠用：把事件流压成按轮次分组的结构，readTrace 重建与回放共用。 */
export function foldEvents(events) {
  const meta = { runId: null, scenarioId: null, seed: null, startedAt: null, endedAt: null, params: {} };
  const byRound = new Map();
  const interventions = [];
  const errors = [];
  let result = null;

  for (const event of events) {
    switch (event.type) {
      case EVENT.RUN_START:
        meta.runId = event.runId;
        Object.assign(meta, {
          scenarioId: event.payload.scenarioId,
          seed: event.payload.seed,
          startedAt: event.ts,
          params: event.payload.params ?? {},
          agents: event.payload.agents ?? [],
        });
        break;
      case EVENT.ROUND_START: {
        byRound.set(event.round, {
          round: event.round,
          strategies: {},
          payoffs: null,
          utilities: null,
          gains: null,
          maxGain: null,
          signature: null,
          intents: [],
          intervened: false,
          degraded: false,
          degradedCount: 0,
          latencyMs: 0,
          engines: [],
        });
        break;
      }
      case EVENT.AGENT_INTENT: {
        const record = byRound.get(event.round);
        if (record) {
          record.strategies[event.payload.roleId] = event.payload.strategy;
          record.intents.push(event.payload);
          if (event.payload.degraded) {
            record.degraded = true;
            record.degradedCount += 1;
          }
          record.latencyMs += Number(event.payload.latencyMs ?? 0);
          const engineName = event.payload.engine ?? event.payload.source ?? 'solver';
          if (!record.engines.includes(engineName)) record.engines.push(engineName);
        }
        break;
      }
      case EVENT.SETTLE: {
        const record = byRound.get(event.round);
        if (record) {
          record.payoffs = event.payload.payoffs;
          record.utilities = event.payload.utilities;
          record.gains = event.payload.gains;
          record.maxGain = event.payload.maxGain;
          record.signature = event.payload.signature;
        }
        break;
      }
      case EVENT.INTERVENE: {
        interventions.push({ round: event.round, ...event.payload });
        const record = byRound.get(event.round);
        if (record) record.intervened = true;
        break;
      }
      case EVENT.TERMINATE:
        result = event.payload;
        meta.endedAt = event.ts;
        break;
      case EVENT.ERROR:
        errors.push({ round: event.round, ...event.payload });
        break;
      default:
        break;
    }
  }

  return {
    meta,
    rounds: [...byRound.values()].sort((a, b) => a.round - b.round),
    interventions,
    errors,
    result,
    events,
  };
}
