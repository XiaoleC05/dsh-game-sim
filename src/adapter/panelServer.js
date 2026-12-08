import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ERRORS, EVENT } from '../shared/constants.js';
import { createScenario, SCENARIO_IDS, isKnownScenarioId, AUTO_OPTIONS } from '../kernel/scenarios/index.js';
import { parseSlots } from './nl.js';
import { createLlmChannel } from './llm.js';

export const DEFAULT_PORT = 57410;
export const MAX_PORT = 57470;
const PANEL_DIR = fileURLToPath(new URL('../panel/', import.meta.url));
const POLL_MS = 120;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1_000_000) throw new Error('请求体过大');
    chunks.push(chunk);
  }
  if (size === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/**
 * 取出无监听器的请求入口，供 DSH 宿主把面板挂到自己的 web server（前缀 basePath）。
 * 独立运行仍走 createPanelServer：同一个 handler，只是多套一层 listen。
 */
export function createPanelHandler(options) {
  return createPanelServer({ ...options, port: 0 }).handle;
}

/** 端口从 start 起顺延，直到 listen 成功；全部占用则报错而不是静默换 host。 */
async function listenOnFreePort(server, start, max) {
  if (start <= 0) {
    await new Promise((resolveListen, rejectListen) => {
      server.once('error', rejectListen);
      server.once('listening', resolveListen);
      server.listen(0, '127.0.0.1');
    });
    return server.address().port;
  }
  for (let port = start; port <= max; port++) {
    const ok = await new Promise((resolveListen, rejectListen) => {
      const onError = (error) => {
        server.off('listening', onListening);
        if (error.code === 'EADDRINUSE') resolveListen(false);
        else rejectListen(error);
      };
      const onListening = () => {
        server.off('error', onError);
        resolveListen(true);
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, '127.0.0.1');
    });
    if (ok) return server.address()?.port ?? port;
  }
  throw new Error('端口 ' + start + '–' + max + ' 全部被占用');
}

/**
 * 本地面板服务：只绑 127.0.0.1。
 * 静态资源 + 历史补齐 + 轮询 trace.jsonl 的实时 SSE，不引入额外依赖。
 */
export function createPanelServer(options) {
  const host = options.host;
  const engine = options.engine;
  const panelDir = options.panelDir ?? PANEL_DIR;
  const llm = options.llm ?? createLlmChannel({ host, env: options.env ?? (typeof process === 'undefined' ? {} : process.env) });
  const startPort = options.port ?? DEFAULT_PORT;
  const maxPort = options.maxPort ?? MAX_PORT;
  let server = null;
  let boundPort = null;

  const runDir = (runId) => host.artifacts.dirFor(runId);
  const exists = async (path) => readFile(path).then(() => true).catch(() => false);

  // 同源挂载时面板在 /gamesim/panel，独立运行时在 /；两种前缀都在这里归一。
  const basePath = typeof options.basePath === 'string' ? options.basePath.replace(/\/+$/, '') : '';

  function routeOf(req) {
    const url = new URL(req.url, 'http://127.0.0.1');
    let path = url.pathname;
    if (basePath && (path === basePath || path.startsWith(basePath + '/'))) path = path.slice(basePath.length) || '/';
    return { url, path };
  }

  /** 静态资源：'/' 与 '/panel' 出 index.html，'/panel/**' 与 '/assets/**' 出文件。 */
  function staticRelative(path) {
    if (path === '/' || path === '/panel' || path === '/panel/') return 'index.html';
    const match = /^\/(?:panel|assets)\/(.+)$/.exec(path);
    return match ? match[1] : null;
  }

  async function handleStatic(req, res, url, relative) {
    const rootDir = resolve(panelDir);
    const target = resolve(join(rootDir, normalize(relative)));
    if (target !== rootDir && !target.startsWith(rootDir + sep)) {
      sendJson(res, 404, { ok: false, message: '资源不存在' });
      return;
    }
    try {
      const text = await readFile(target);
      res.writeHead(200, { 'content-type': MIME[extname(target)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(text);
    } catch {
      sendJson(res, 404, { ok: false, message: '资源不存在' });
    }
  }

  async function listRuns() {
    const onDisk = await host.artifacts.listRuns();
    const rows = [];
    for (const item of onDisk) {
      let snapshot = null;
      try {
        snapshot = JSON.parse(await readFile(join(runDir(item.runId), 'trace.json'), 'utf8'));
      } catch {
        snapshot = null;
      }
      rows.push({
        runId: item.runId,
        updatedAt: item.updatedAt,
        status: snapshot ? 'done' : 'running',
        scenarioId: snapshot?.meta?.scenarioId ?? null,
        rounds: snapshot?.result?.rounds ?? null,
        converged: snapshot?.result?.converged ?? null,
        reason: snapshot?.result?.reason ?? null,
        firstEquilibriumRound: snapshot?.result?.firstEquilibriumRound ?? null,
      });
    }
    return rows;
  }

  async function handleRunDetail(res, runId) {
    let trace = null;
    try {
      trace = await host.artifacts.readTrace(runId);
    } catch {
      trace = null;
    }
    if (!trace) {
      sendJson(res, 404, { ok: false, message: ERRORS.RUN_NOT_FOUND + '：' + runId });
      return;
    }
    const done = await exists(join(runDir(runId), 'trace.json'));
    sendJson(res, 200, {
      ok: true,
      runId,
      status: done ? 'done' : 'running',
      source: trace.rebuilt ? 'rebuilt' : 'snapshot',
      meta: trace.meta,
      result: trace.result,
      rounds: trace.rounds,
      interventions: trace.interventions,
      errors: trace.errors,
    });
  }

  /** 先补齐历史，再轮询新行 —— 客户端不需要区分「回放」与「直播」。 */
  async function handleStream(req, res, runId) {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write(': connected' + String.fromCharCode(10, 10));
    res.flushHeaders?.();
    const send = (event, data) => {
      if (!res.writableEnded) res.write('event: ' + event + String.fromCharCode(10) + 'data: ' + JSON.stringify(data) + String.fromCharCode(10, 10));
    };
    let processed = 0;
    const intervenedRounds = new Set();
    let roundIntents = [];
    let closed = false;
    let timer = null;
    const stop = () => {
      closed = true;
      if (timer) clearInterval(timer);
    };
    req.on('close', stop);

    const pump = async () => {
      let text = null;
      try {
        text = await readFile(join(runDir(runId), 'trace.jsonl'), 'utf8');
      } catch {
        return false;
      }
      const lines = text.split(String.fromCharCode(10)).filter((line) => line.trim());
      for (; processed < lines.length; processed++) {
        let event;
        try {
          event = JSON.parse(lines[processed]);
        } catch {
          break;
        }
        if (event.type === 'run.start') {
          send('meta', { runId, scenarioId: event.payload.scenarioId, scenarioName: event.payload.scenarioName, seed: event.payload.seed, agents: event.payload.agents, params: event.payload.params });
        } else if (event.type === 'round.start') {
          roundIntents = [];
        } else if (event.type === 'agent.intent') {
          roundIntents.push({
            roleId: event.payload.roleId,
            engine: event.payload.engine ?? event.payload.source ?? 'solver',
            channel: event.payload.channel ?? 'solver',
            degraded: Boolean(event.payload.degraded),
            degradedReason: event.payload.degradedReason ?? null,
            latencyMs: Number(event.payload.latencyMs ?? 0),
          });
        } else if (event.type === 'settle') {
          const degradedCount = roundIntents.filter((item) => item.degraded).length;
          send('round', {
            round: event.round,
            strategies: event.payload.strategies,
            payoffs: event.payload.payoffs,
            utilities: event.payload.utilities,
            gains: event.payload.gains,
            maxGain: event.payload.maxGain,
            intervened: intervenedRounds.has(event.round),
            degraded: degradedCount > 0,
            degradedCount,
            latencyMs: roundIntents.reduce((sum, item) => sum + item.latencyMs, 0),
            engines: [...new Set(roundIntents.map((item) => item.engine))],
            intents: roundIntents,
          });
        } else if (event.type === 'intervene') {
          intervenedRounds.add(event.round);
          send('intervene', { round: event.round, ...event.payload });
        } else if (event.type === 'terminate') {
          send('done', event.payload);
          stop();
          res.end();
          return true;
        }
      }
      return false;
    };

    let misses = 0;
    const finished = await pump();
    if (finished || closed) return;
    timer = setInterval(() => {
      if (closed) return;
      pump()
        .then((done) => {
          if (done) return;
          if (misses++ < 25) return;
          send('error', { message: '该局没有可读的轨迹：' + runId });
          stop();
          res.end();
        })
        .catch(() => stop());
    }, POLL_MS);
    timer.unref?.();
  }

  async function handle(req, res) {
    const { url, path } = routeOf(req);
    const relative = staticRelative(path);

    if (req.method === 'GET' && relative !== null) {
      await handleStatic(req, res, url, relative);
      return;
    }
    if (req.method === 'GET' && path === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === 'GET' && path === '/api/health') {
      sendJson(res, 200, { ok: true, port: boundPort, llm: { engine: llm.route.engine, via: llm.via, model: llm.model } });
      return;
    }
    if (req.method === 'GET' && path === '/api/scenarios') {
      sendJson(res, 200, { ok: true, ids: SCENARIO_IDS, auto: AUTO_OPTIONS, default: 'auto:align' });
      return;
    }
    if (req.method === 'GET' && path === '/api/runs') {
      sendJson(res, 200, { ok: true, runs: await listRuns() });
      return;
    }
    if (req.method === 'POST' && path === '/api/runs') {
      try {
        const body = await readJsonBody(req);
        // 没选场景就给一句话，由离线解析器决定骨架。
        const text = typeof body.text === 'string' ? body.text.trim() : '';
        const scenarioId = body.scenarioId || (text ? parseSlots(text).scenarioId : '');
        if (!isKnownScenarioId(scenarioId)) {
          sendJson(res, 400, { ok: false, message: '未知场景：' + String(scenarioId || body.scenarioId) });
          return;
        }
        const seed = Number(body.seed ?? 1);
        const demo = body.demoInjection === 'g06';
        if (demo && scenarioId !== 'governance') {
          sendJson(res, 400, { ok: false, message: '演示注入只用于 governance 场景' });
          return;
        }
        const wanted = body.channel ?? 'solver';
        if (!['solver', 'llm', 'mixed'].includes(wanted)) {
          sendJson(res, 400, { ok: false, message: '未知通道：' + String(wanted) });
          return;
        }
        const channel = wanted !== 'solver' && llm.route.engine === 'solver' ? 'solver' : wanted;
        const params = demo ? { ...(body.params ?? {}), subsidy: 0 } : body.params ?? {};
        const scenario = createScenario(scenarioId, params, seed);
        const runId = host.nextRunId(scenario);
        // 演示档：先以 subsidy=0 开局，第 1 轮结束排队注入 0.6，第 2 轮起生效。
        let injected = false;
        engine
          .run(scenario, {
            seed,
            runId,
            channel,
            intent: channel === 'solver' ? undefined : (payload) => llm.ask(payload),
            maxRounds: body.rounds ? Number(body.rounds) : undefined,
            onEvent: (event) => {
              if (injected || !demo) return;
              if (event.type === EVENT.ROUND_END && event.round === 1) {
                injected = true;
                engine.intervene(runId, { type: 'injectEvent', path: 'payoff.data.subsidy', value: 0.6 });
              }
            },
          })
          .catch((error) => host.log('运行失败：' + error.message));
        sendJson(res, 202, { ok: true, runId, demo, channel, note: channel === wanted ? undefined : '无可用模型通道，已回退 solver' });
      } catch (error) {
        sendJson(res, 400, { ok: false, message: error.message });
      }
      return;
    }

    const cursor = path.match(/^\/api\/runs\/([^/]+)\/events$/);
    if (req.method === 'GET' && cursor) {
      const runId = decodeURIComponent(cursor[1]);
      const after = Number(url.searchParams.get('after') ?? 0) || 0;
      try {
        const text = await readFile(join(runDir(runId), 'trace.jsonl'), 'utf8');
        const lines = text.split(String.fromCharCode(10)).filter((line) => line.trim());
        const events = [];
        let next = after;
        for (const line of lines) {
          let event = null;
          try {
            event = JSON.parse(line);
          } catch {
            continue;
          }
          if (Number(event.seq) <= after) continue;
          next = Number(event.seq);
          if (events.length < 500) events.push(event);
        }
        const done = await exists(join(runDir(runId), 'trace.json'));
        sendJson(res, 200, { ok: true, runId, events, next: events.length > 0 ? next : after, done });
      } catch {
        sendJson(res, 404, { ok: false, message: ERRORS.RUN_NOT_FOUND + '：' + runId });
      }
      return;
    }

    const detail = path.match(/^\/api\/runs\/([^/]+)$/);
    if (req.method === 'GET' && detail) {
      await handleRunDetail(res, decodeURIComponent(detail[1]));
      return;
    }
    const stream = path.match(/^\/api\/runs\/([^/]+)\/stream$/);
    if (req.method === 'GET' && stream) {
      await handleStream(req, res, decodeURIComponent(stream[1]));
      return;
    }
    const control = path.match(/^\/api\/runs\/([^/]+)\/intervene$/);
    if (req.method === 'POST' && control) {
      const runId = decodeURIComponent(control[1]);
      try {
        const action = await readJsonBody(req);
        const result = engine.intervene(runId, action);
        if (result.ok) {
          sendJson(res, 200, result);
          return;
        }
        const known = await exists(join(runDir(runId), 'trace.jsonl'));
        sendJson(res, known ? 409 : 404, {
          ok: false,
          message: known ? ERRORS.RUN_TERMINATED : ERRORS.RUN_NOT_FOUND + '：' + runId,
        });
      } catch (error) {
        sendJson(res, 400, { ok: false, message: error.message });
      }
      return;
    }
    sendJson(res, 404, { ok: false, message: '未知接口：' + path });
  }

  return {
    /** 无监听器的请求入口：宿主可以把它挂到自己的 web server 上。 */
    handle(req, res) {
      return handle(req, res).catch((error) => {
        if (!res.headersSent) sendJson(res, 500, { ok: false, message: error.message });
        else res.end();
      });
    },
    get port() {
      return boundPort;
    },
    get url() {
      return boundPort ? 'http://127.0.0.1:' + boundPort + '/' : null;
    },
    async start() {
      if (server) return this.url;
      server = createServer((req, res) => {
        handle(req, res).catch((error) => {
          if (!res.headersSent) sendJson(res, 500, { ok: false, message: error.message });
          else res.end();
        });
      });
      boundPort = await listenOnFreePort(server, startPort, maxPort);
      return this.url;
    },
    async stop() {
      if (!server) return;
      const closing = server;
      server = null;
      boundPort = null;
      closing.closeAllConnections?.();
      await new Promise((done) => closing.close(() => done()));
    },
  };
}