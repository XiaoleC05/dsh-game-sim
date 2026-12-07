import { ERRORS } from '../shared/constants.js';
import { createRunController } from './control.js';
import { runSimulation } from './run.js';
import { foldEvents } from './events.js';
import { buildReport, buildSummaryCsv, verifyAnchors } from './report.js';
import { replay } from './replay.js';

/**
 * 引擎工厂：把 HostPort 注入进来，持有 runId -> 控制器 的注册表。
 * intervene 靠这张表找到正在跑的局，不需要全局单例。
 */
export function createEngine(host) {
  const controllers = new Map();
  const finished = new Map();

  const engine = {
    async run(scenario, options = {}) {
      const runId = options.runId ?? host.nextRunId(scenario);
      const controller = options.controller ?? createRunController(runId);
      controllers.set(runId, controller);
      const events = [];
      try {
        const summary = await runSimulation(scenario, {
          host,
          runId,
          controller,
          seed: options.seed ?? 1,
          maxRounds: options.maxRounds,
          order: options.order,
          source: options.source ?? options.channel ?? 'solver',
          channel: options.channel ?? 'solver',
          intent: options.intent,
          llmTimeoutMs: options.llmTimeoutMs,
          breakerMs: options.breakerMs,
          onEvent: (event) => {
            events.push(event);
            if (options.onEvent) options.onEvent(event);
          },
        });
        const trace = { schemaVersion: 1, ...foldEvents(events) };
        const tracePath = await host.artifacts.writeSnapshot(runId, trace);
        const report = buildReport({ scenario, trace });
        const reportPath = await host.artifacts.writeReport(runId, report);
        const csvPath = await host.artifacts.writeCsv(runId, buildSummaryCsv({ scenario, trace }));
        const entry = { summary, trace, report, paths: { tracePath, reportPath, csvPath } };
        finished.set(runId, entry);
        return { ...summary, ...entry.paths, anchorCheck: verifyAnchors(report, trace) };
      } finally {
        controllers.delete(runId);
        controller.finish();
      }
    },

    intervene(runId, action) {
      const controller = controllers.get(runId);
      if (!controller) return { ok: false, message: ERRORS.RUN_NOT_FOUND + '：' + runId };
      try {
        return controller.submit(action);
      } catch (error) {
        return { ok: false, message: error.message };
      }
    },

    list() {
      return [...finished.entries()].map(([runId, entry]) => ({
        runId,
        scenarioId: entry.summary.scenarioId,
        rounds: entry.summary.rounds,
        converged: entry.summary.converged,
        reason: entry.summary.reason,
      }));
    },

    async replay(runId, cursor) {
      const cached = finished.get(runId);
      const trace = cached ? cached.trace : await host.artifacts.readTrace(runId);
      if (!trace) return { ok: false, message: ERRORS.RUN_NOT_FOUND + '：' + runId };
      return replay(trace, cursor);
    },

    async verifyReport(runId) {
      const cached = finished.get(runId);
      const trace = cached ? cached.trace : await host.artifacts.readTrace(runId);
      if (!trace) return { ok: false, found: 0, failures: ['找不到该局的 trace'] };
      const report = cached ? cached.report : await host.artifacts.readReport(runId);
      return verifyAnchors(report, trace);
    },
  };
  return engine;
}

export { replay } from './replay.js';
export { buildReport, buildSummaryCsv, verifyAnchors, anchor } from './report.js';
export { foldEvents } from './events.js';
export { createRunController, normalizeAction } from './control.js';
