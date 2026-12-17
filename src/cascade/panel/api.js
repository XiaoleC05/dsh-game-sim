/**
 * 控制台 HTTP 接口。挂到宿主 web server 的 /cascade 前缀，也可以独立 listen。
 * 所有响应都是 { ok, ... }；错误带 status，面板据此展示 401/403/404/409。
 */
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ERRORS, SPACE, TASK_STATUS } from '../shared/constants.js';
import { SKILLS, resolveSkill } from '../skills.js';
import { SCENARIOS } from '../scenarios.js';
import { DEFAULT_POOL, LINEUP_PRESETS, listPool, queueFromPreset, describeQueue } from '../pool.js';
import { buildTask, summarizeTask } from '../task.js';
import { assertRead, assertManage, auditEvent, canWrite, resolveSession } from '../auth.js';
import { crossDiff } from '../diff.js';
import { buildReport, tokenBasis } from '../compose.js';
import { newRoundId } from '../store.js';
import { createRunRegistry } from '../runs.js';
import { normalizeTaskPatch } from '../task.js';
import { clusterTimeline } from './timeline.js';
import * as evalModule from '../eval/harness.js';

const PANEL_DIR = fileURLToPath(new URL('./', import.meta.url));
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
    if (size > 2_000_000) throw new Error('请求体过大');
    chunks.push(chunk);
  }
  if (size === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/**
 * @param {object} options
 * @param {object} options.store
 * @param {object} options.engine
 * @param {string|Function} [options.channel] 当前通道标识，展示用；可传函数惰性读取
 * @param {object} [options.verifier] 母平台令牌校验器
 * @param {string} [options.basePath]
 */
export function createCascadeHandler(options = {}) {
  const store = options.store;
  const engine = options.engine;
  if (!store || !engine) throw new Error('控制台需要 store 与 engine');
  const basePath = typeof options.basePath === 'string' ? options.basePath.replace(/\/+$/, '') : '';
  const verifier = options.verifier ?? null;
  const requireAuth = Boolean(options.requireAuth);
  const channel = options.channel ?? 'sim';
  const readOption = (value, fallback) => (typeof value === 'function' ? value() : (value ?? fallback));
  const channelNow = () => readOption(options.channel, typeof channel === 'string' ? channel : 'sim');
  const channelMetaNow = () => ({
    channel: channelNow(),
    channelFallback: Boolean(readOption(options.channelFallback, false)),
    channelReason: readOption(options.channelReason, null),
    channelRequested: readOption(options.channelRequested, channelNow()),
  });
  async function prepareRunContext() {
    if (typeof options.beforeRun === 'function') await options.beforeRun();
  }
  const panelDir = options.panelDir ?? PANEL_DIR;
  const pollMs = Number(options.pollMs) > 0 ? Number(options.pollMs) : 150;
  // 活跃轨迹走进程内推送；没在跑的轨迹才退回按 seq 轮询补发。
  const runs = options.runs ?? createRunRegistry();
  const unobserve = typeof engine.observe === 'function' ? engine.observe(runs.broadcast) : null;
  let harnessInstance = null;
  let evalRunning = false;
  let evalProgress = null;

  /** 评测器惰性创建：不跑评测就不碰 eval 模块的落盘目录。 */
  function harnessOf() {
    if (harnessInstance) return harnessInstance;
    if (typeof options.evalHarness === 'object' && options.evalHarness !== null) {
      harnessInstance = options.evalHarness;
      return harnessInstance;
    }
    const { createEvalHarness } = options.evalModules ?? evalModule;
    const extra = options.evalOptions ?? {};
    harnessInstance = createEvalHarness({
      workspace: store.workspace,
      ...extra,
      config: { channel: channelNow(), ...(extra.config ?? {}) },
    });
    return harnessInstance;
  }

  function routeOf(req) {
    const url = new URL(req.url, 'http://127.0.0.1');
    let path = url.pathname;
    if (basePath && (path === basePath || path.startsWith(basePath + '/'))) path = path.slice(basePath.length) || '/';
    return { url, path };
  }

  function staticRelative(path) {
    if (path === '/' || path === '/panel' || path === '/panel/') return 'index.html';
    const match = /^\/(?:panel|assets)\/(.+)$/.exec(path);
    return match ? match[1] : null;
  }

  async function readTaskOrThrow(taskId) {
    const task = await store.readTask(taskId);
    if (!task) {
      const error = new Error(ERRORS.UNKNOWN_TASK + '：' + taskId);
      error.status = 404;
      throw error;
    }
    return task;
  }

  async function bootstrap() {
    // 池与通道状态是异步发现出来的，允许传函数惰性取，免得首屏读到一个空池。
    const read = (value, fallback) => (typeof value === 'function' ? value() : (value ?? fallback));
    const currentChannel = channelNow();
    return {
      ok: true,
      version: options.version ?? null,
      channel: currentChannel,
      channelLabel: read(options.channelLabel, currentChannel),
      channelReason: read(options.channelReason, null),
      channelFallback: Boolean(read(options.channelFallback, false)),
      channelRequested: read(options.channelRequested, currentChannel),
      spaces: Object.values(SPACE),
      scenarios: Object.values(SCENARIOS).map((scenario) => ({
        id: scenario.id,
        name: scenario.name,
        summary: scenario.summary,
        skillId: scenario.skillId,
        defaultQueueLength: scenario.defaultQueueLength,
        sampleQuestion: scenario.sampleQuestion,
        sampleConstraints: scenario.sampleConstraints,
      })),
      skills: Object.values(SKILLS).map((skill) => ({
        id: skill.id,
        name: skill.name,
        description: skill.description,
        standards: skill.standards,
        dimensions: skill.dimensions,
        thresholds: skill.thresholds,
        defaultQueueLength: skill.defaultQueueLength,
        scenarioId: skill.scenarioId,
      })),
      pool: listPool([...(read(options.pool, []) ?? []), ...(options.extraModels ?? [])]),
      poolSource: read(options.poolSource, 'default'),
      presets: LINEUP_PRESETS.map((preset) => ({ ...preset, queue: describeQueue(queueFromPreset(preset.id)) })),
      defaultPreset: LINEUP_PRESETS[0].id,
      roles: ['proposer', 'reviewer', 'judge'],
      metricNotes: {
        passRate: '成功返回信封且 status=PASS 的审查节点数 ÷ 成功返回信封的审查节点数',
        disagreeRate: '成功返回信封且 status=DISAGREE 的审查节点数 ÷ 同一分母',
        closureRate: '终稿给出采纳或驳回理由的异议数 ÷ 本局全部 DISAGREE 异议数',
        savedTokenRate: '被跳过的 MN 估算 Token ÷（实际消耗 Token + 该估算 Token），仅早停任务',
      },
    };
  }

  async function listTasks(session, url) {
    const space = url.searchParams.get('space');
    const rows = await store.listTasks(space ? { space } : {});
    const visible = rows.filter((task) => {
      try {
        assertRead(session, task);
        return true;
      } catch {
        return false;
      }
    });
    // 带上 canWrite：前端据此隐藏写操作入口，后端仍在每个写接口独立鉴权。
    return { ok: true, tasks: visible.map((task) => ({ ...summarizeTask(task), canWrite: canWrite(session, task) })) };
  }

  async function createTask(session, body) {
    const built = buildTask({ ...body, owner: { id: session.id, name: session.name } });
    if (!built.ok) return { ok: false, status: 400, message: built.message };
    const task = await store.createTask(built.task);
    await auditEvent(store, 'task.created', { taskId: task.id, space: task.space, owner: session.id });
    return { ok: true, status: 201, task: summarizeTask(task) };
  }

  /** 删除任务：不可逆，所有者限定，正在跑的不许删。 */
  async function deleteTask(session, taskId) {
    const task = await readTaskOrThrow(taskId);
    assertManage(session, task, '删除该任务');
    if (engine.isRunning(taskId) || runs.isRunning(taskId)) {
      return { ok: false, status: 409, message: '该任务正在跑，先中止或等它结束再删' };
    }
    await store.removeTask(taskId);
    await auditEvent(store, 'task.deleted', { taskId, space: task.space, by: session.id, rounds: (task.roundIds ?? []).length });
    return { ok: true, status: 200, taskId, deleted: true };
  }

  /** 改标题 / 空间 / 共享名单。问题与队列要改走分叉，原轨迹保留。 */
  async function patchTask(session, taskId, body) {
    const task = await readTaskOrThrow(taskId);
    assertManage(session, task, '修改该任务的空间或共享名单');
    const normalized = normalizeTaskPatch(body ?? {});
    if (!normalized.ok) return { ok: false, status: 400, message: normalized.message };
    const patch = normalized.patch;
    const before = { title: task.title, space: task.space, sharedWith: task.sharedWith ?? [] };
    const updated = await store.updateTask(taskId, patch);
    await auditEvent(store, 'task.updated', {
      taskId,
      by: session.id,
      before,
      after: { title: updated.title, space: updated.space, sharedWith: updated.sharedWith ?? [] },
    });
    return { ok: true, status: 200, task: summarizeTask(updated) };
  }

  function roundSummary(snapshot) {
    if (!snapshot) return null;
    return {
      roundId: snapshot.roundId,
      index: snapshot.index,
      kind: snapshot.kind,
      parentRoundId: snapshot.parentRoundId,
      forkFromNode: snapshot.forkFromNode,
      forkChanges: snapshot.forkChanges,
      forkReuse: snapshot.forkReuse ?? null,
      rebuilt: Boolean(snapshot.rebuilt),
      status: snapshot.status,
      earlyStop: snapshot.earlyStop,
      judgeEntered: snapshot.judgeEntered,
      rerunRequested: Boolean(snapshot.rerunRequested),
      skipped: snapshot.skipped,
      createdAt: snapshot.createdAt,
      nodes: (snapshot.nodes ?? []).map((run) => ({
        nodeId: run.nodeId,
        role: run.role,
        status: run.status,
        modelId: run.modelId,
        usedModelId: run.usedModelId,
        latencyMs: run.latencyMs,
        tokens: run.tokens,
        failure: run.failure,
        envelopeStatus: run.envelope?.status ?? null,
        issues: run.envelope?.issues ?? [],
        body: String(run.envelope?.body ?? run.cleaned ?? '').slice(0, 4000),
        skipReason: run.skipReason ?? null,
      })),
      final: snapshot.final,
      evidence: snapshot.evidence,
      tree: snapshot.tree,
      diffs: snapshot.diffs,
      metrics: snapshot.metrics,
      budget: snapshot.budget,
      tokenBasis: tokenBasis(snapshot.nodes),
      timeline: clusterTimeline(snapshot),
    };
  }

  async function taskDetail(session, taskId) {
    const task = await readTaskOrThrow(taskId);
    assertRead(session, task);
    const rounds = await store.listRounds(taskId, { includeSnapshots: true });
    return {
      ok: true,
      task: {
        ...task,
        canWrite: canWrite(session, task),
        skill: resolveSkill(task.skillId, task.skillOverride),
      },
      rounds: rounds.map(({ snapshot }) => roundSummary(snapshot)).filter(Boolean),
    };
  }

  async function startRun(session, taskId, body) {
    const task = await readTaskOrThrow(taskId);
    assertRead(session, task);
    if (!canWrite(session, task)) return { ok: false, status: 403, message: '只有任务所有者可以启动流水线' };
    if (engine.isRunning(taskId) || runs.isRunning(taskId)) return { ok: false, status: 409, message: ERRORS.TASK_RUNNING };
    if (task.queue.length < 3) return { ok: false, status: 400, message: ERRORS.QUEUE_TOO_SHORT };
    try { await prepareRunContext(); }
    catch (error) { return { ok: false, status: 400, message: error.message, code: error.code ?? 'CHANNEL_UNAVAILABLE' }; }
    // 轨迹号先编好再启动：面板拿到就能立刻订阅，不用等整局跑完快照落盘。
    const roundId = newRoundId(taskId, 'r1');
    const handle = runs.begin(taskId, roundId);
    await auditEvent(store, 'pipeline.started', { taskId, roundId, by: session.id });
    engine
      .run(task, { roundId, signal: handle.signal, onDelta: handle.onDelta })
      .catch(async (error) => {
        await auditEvent(store, 'pipeline.failed', { taskId, message: error?.message ?? String(error) });
      })
      .finally(() => handle.end());
    return { ok: true, status: 202, taskId, roundId, note: '流水线已启动，跟随 SSE 查看进度' };
  }

  /** 中止正在跑的一局：已完成节点保留，当前节点落 cancelled。 */
  async function cancelRun(session, taskId) {
    const task = await readTaskOrThrow(taskId);
    assertRead(session, task);
    if (!canWrite(session, task)) return { ok: false, status: 403, message: '只有任务所有者可以中止' };
    const current = runs.current(taskId);
    if (!current) return { ok: false, status: 409, message: '该任务当前没有在跑的流水线' };
    runs.cancel(taskId);
    await auditEvent(store, 'pipeline.cancelled', { taskId, roundId: current.roundId, by: session.id });
    return { ok: true, status: 202, taskId, roundId: current.roundId, note: '已发出中止信号，当前节点收尾后轨迹落 cancelled' };
  }

  async function retryRound(session, taskId, roundId) {
    const task = await readTaskOrThrow(taskId);
    assertRead(session, task);
    if (!canWrite(session, task)) return { ok: false, status: 403, message: '只有任务所有者可以重试' };
    try {
      await prepareRunContext();
      const result = await engine.retry(task, roundId);
      return { ok: true, status: 200, round: roundSummary(result) };
    } catch (error) {
      return { ok: false, status: 400, message: error.message };
    }
  }

  async function fork(session, taskId, body) {
    const task = await readTaskOrThrow(taskId);
    assertRead(session, task);
    if (!canWrite(session, task)) return { ok: false, status: 403, message: '只有任务所有者可以分叉' };
    if (!body?.roundId) return { ok: false, status: 400, message: '缺少来源轨迹 roundId' };
    try {
      await prepareRunContext();
      const result = await engine.fork(task, {
        roundId: body.roundId,
        fromNode: body.fromNode ?? null,
        patch: body.patch ?? {},
      });
      await auditEvent(store, 'round.forked', { taskId, from: body.roundId, roundId: result.roundId, fromNode: body.fromNode ?? null });
      return { ok: true, status: 201, round: roundSummary(result) };
    } catch (error) {
      return { ok: false, status: 400, message: error.message };
    }
  }

  async function diffOf(session, taskId, roundId, url) {
    const task = await readTaskOrThrow(taskId);
    assertRead(session, task);
    const snapshot = await store.readSnapshot(taskId, roundId);
    if (!snapshot) return { ok: false, status: 404, message: ERRORS.UNKNOWN_ROUND };
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    if (!from || !to) return { ok: true, diffs: snapshot.diffs };
    const cross = crossDiff(snapshot, from, to);
    if (!cross) return { ok: false, status: 400, message: '节点编号不存在：' + from + ' / ' + to };
    return { ok: true, cross };
  }

  async function reportOf(session, taskId, roundId) {
    const task = await readTaskOrThrow(taskId);
    assertRead(session, task);
    const snapshot = await store.readSnapshot(taskId, roundId);
    if (!snapshot) return { ok: false, status: 404, message: ERRORS.UNKNOWN_ROUND };
    const channelMeta = channelMetaNow();
    const text = buildReport(snapshot, task, {
      scenarioName: SCENARIOS[task.scenarioId]?.name,
      skillName: SKILLS[task.skillId]?.name,
      channel: snapshot.channel ?? channelMeta.channel,
      channelRequested: snapshot.channelRequested ?? channelMeta.channelRequested,
      channelFallback: snapshot.channelFallback ?? channelMeta.channelFallback,
      channelReason: snapshot.channelReason ?? channelMeta.channelReason,
      generatedAt: new Date().toISOString(),
      replayPath: roundId + '/replay.jsonl',
    });
    await auditEvent(store, 'report.exported', { taskId, roundId, by: session.id });
    return { ok: true, status: 200, markdown: text, filename: roundId + '.md' };
  }

  /** 回放数据：每节点当时真正送进去的提示与拿回来的原始响应，只读落盘文件。 */
  async function replayOf(session, taskId, roundId) {
    const task = await readTaskOrThrow(taskId);
    assertRead(session, task);
    const rows = await store.readReplay(taskId, roundId);
    const snapshot = await store.readSnapshot(taskId, roundId);
    if (rows.length === 0 && !snapshot) return { ok: false, status: 404, message: ERRORS.UNKNOWN_ROUND };
    const channelMeta = channelMetaNow();
    return {
      ok: true,
      status: 200,
      roundId,
      channel: snapshot?.channel ?? channelMeta.channel,
      channelRequested: snapshot?.channelRequested ?? channelMeta.channelRequested,
      channelFallback: snapshot?.channelFallback ?? channelMeta.channelFallback,
      channelReason: snapshot?.channelReason ?? channelMeta.channelReason,
      replay: rows.map((row) => ({
        nodeId: row.nodeId,
        role: row.role ?? null,
        requestedModelId: row.requestedModelId ?? null,
        usedModelId: row.usedModelId ?? null,
        viaFallback: Boolean(row.usedModelId && row.requestedModelId && row.usedModelId !== row.requestedModelId),
        prompt: row.prompt ?? '',
        raw: row.raw ?? '',
        cleaned: row.cleaned ?? '',
        strategy: row.strategy ?? null,
        attempts: row.attempts ?? [],
        tokens: row.tokens ?? null,
        latencyMs: row.latencyMs ?? 0,
        ok: row.ok !== false,
        at: row.at ?? row.ts ?? null,
      })),
    };
  }

  /** 轨迹追问：只引用已落盘的信封、溯源树和报告，不请求模型。 */
  async function ask(session, taskId, roundId, body) {
    const task = await readTaskOrThrow(taskId);
    assertRead(session, task);
    const snapshot = await store.readSnapshot(taskId, roundId);
    if (!snapshot) return { ok: false, status: 404, message: ERRORS.UNKNOWN_ROUND };
    const question = String(body?.question ?? '').trim();
    if (!question) return { ok: false, status: 400, message: '问题不能为空' };
    const { answerTraceQuestion } = await import('./answer.js');
    const answer = answerTraceQuestion(snapshot, question);
    if (!answer) {
      return {
        ok: true,
        status: 200,
        answer: '本局记录里找不到能回答这个问题的内容。可以问某条异议为何被采纳或驳回，或某个节点为何给出 PASS / DISAGREE。',
        citations: [],
      };
    }
    return { ok: true, status: 200, answer: answer.text, citations: answer.citations };
  }

  async function streamEvents(req, res, taskId, roundId) {
    const task = await store.readTask(taskId);
    if (!task) {
      sendJson(res, 404, { ok: false, message: ERRORS.UNKNOWN_TASK });
      return;
    }
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write(': connected\n\n');
    res.flushHeaders?.();
    const send = (event, data) => {
      if (!res.writableEnded) res.write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n');
    };
    let cursor = Number(new URL(req.url, 'http://x').searchParams.get('after') ?? 0) || 0;
    let closed = false;
    let finished = false;
    let timer = null;
    let unsubscribe = null;

    const stopPolling = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    const stop = () => {
      closed = true;
      stopPolling();
      if (unsubscribe) unsubscribe();
      unsubscribe = null;
    };
    req.on('close', stop);

    const finish = async (spawnedRoundId) => {
      if (finished) return;
      finished = true;
      const snapshot = await store.readSnapshot(taskId, roundId);
      // 先告诉面板下一条轨迹去哪订阅，再发 done：客户端收到 done 就会断开。
      if (spawnedRoundId) send('spawned', { roundId: spawnedRoundId, kind: 'rerun' });
      send('done', roundSummary(snapshot));
      stop();
      if (!res.writableEnded) res.end();
    };

    const accept = (event) => {
      const seq = Number(event?.seq) || 0;
      if (seq <= cursor) return false;
      cursor = seq;
      send('trace', event);
      return true;
    };

    const pump = async () => {
      const events = await store.readEvents(taskId, roundId, cursor);
      for (const event of events) {
        accept(event);
        if (event.type === 'round.end') {
          await finish(event.payload?.spawnedRoundId ?? null);
          return true;
        }
      }
      return false;
    };

    const pushActive = () => runs.isRunning(taskId) && runs.current(taskId)?.roundId === roundId;

    // 先补历史，再挂推送，挂完再补一次：堵住订阅建立前那一瞬落盘的事件。
    if (await pump().catch(() => false)) return;
    if (closed) return;
    unsubscribe = runs.subscribe(taskId, roundId, (channel, payload) => {
      if (closed || finished) return;
      if (channel === 'delta') {
        send('delta', payload);
        return;
      }
      if (channel === 'cancelled') {
        send('cancelled', payload);
        return;
      }
      if (channel !== 'trace' || !accept(payload)) return;
      if (payload.type === 'round.end') void finish(payload.payload?.spawnedRoundId ?? null);
    });
    if (await pump().catch(() => false)) return;
    if (closed || finished) return;

    let misses = 0;
    const tick = () => {
      if (closed || finished) return;
      if (pushActive()) {
        stopPolling();
        return;
      }
      pump()
        .then((done) => {
          if (done || closed || finished) return;
          if (misses++ < 40) return;
          send('error', { message: '该轨迹还没有可读事件：' + roundId });
          stop();
          if (!res.writableEnded) res.end();
        })
        .catch(() => stop());
    };
    if (!pushActive()) {
      timer = setInterval(tick, pollMs);
      timer.unref?.();
    }
  }

  async function handleStatic(res, relative) {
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

  async function route(req, res) {
    const { url, path } = routeOf(req);
    const relative = staticRelative(path);

    if (req.method === 'GET' && relative !== null) return handleStatic(res, relative);
    if (req.method === 'GET' && path === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return undefined;
    }
    if (req.method === 'GET' && path === '/panel-url') {
      sendJson(res, 200, { url: (basePath || '') + '/panel/', sameOrigin: true });
      return undefined;
    }
    if (req.method === 'GET' && path === '/api/bootstrap') {
      sendJson(res, 200, await bootstrap());
      return undefined;
    }

    // 事件流不带会话校验之外的处理：先解析会话再决定。
    const sessionResult = await resolveSession(req, { verifier, requireAuth });
    if (!sessionResult.ok) {
      sendJson(res, 401, { ok: false, message: sessionResult.message });
      return undefined;
    }
    const session = sessionResult.session;

    if (req.method === 'GET' && path === '/api/tasks') {
      sendJson(res, 200, await listTasks(session, url));
      return undefined;
    }
    if (req.method === 'POST' && path === '/api/tasks') {
      const outcome = await createTask(session, await readJsonBody(req));
      sendJson(res, outcome.status ?? 200, outcome);
      return undefined;
    }

    const detail = path.match(/^\/api\/tasks\/([^/]+)$/);
    if (req.method === 'GET' && detail) {
      sendJson(res, 200, await taskDetail(session, decodeURIComponent(detail[1])));
      return undefined;
    }
    if (req.method === 'DELETE' && detail) {
      const outcome = await deleteTask(session, decodeURIComponent(detail[1]));
      sendJson(res, outcome.status ?? 200, outcome);
      return undefined;
    }
    if ((req.method === 'PATCH' || req.method === 'PUT') && detail) {
      const outcome = await patchTask(session, decodeURIComponent(detail[1]), await readJsonBody(req));
      sendJson(res, outcome.status ?? 200, outcome);
      return undefined;
    }

    const run = path.match(/^\/api\/tasks\/([^/]+)\/run$/);
    if (req.method === 'POST' && run) {
      const outcome = await startRun(session, decodeURIComponent(run[1]), await readJsonBody(req));
      sendJson(res, outcome.status ?? 200, outcome);
      return undefined;
    }

    const cancelRoute = path.match(/^\/api\/tasks\/([^/]+)\/cancel$/);
    if (req.method === 'POST' && cancelRoute) {
      const outcome = await cancelRun(session, decodeURIComponent(cancelRoute[1]));
      sendJson(res, outcome.status ?? 200, outcome);
      return undefined;
    }

    const roundRoute = path.match(/^\/api\/tasks\/([^/]+)\/rounds\/([^/]+)$/);
    if (req.method === 'GET' && roundRoute) {
      const taskId = decodeURIComponent(roundRoute[1]);
      const roundId = decodeURIComponent(roundRoute[2]);
      const task = await readTaskOrThrow(taskId);
      assertRead(session, task);
      const snapshot = await store.readSnapshot(taskId, roundId);
      if (!snapshot) {
        sendJson(res, 404, { ok: false, message: ERRORS.UNKNOWN_ROUND });
        return undefined;
      }
      sendJson(res, 200, { ok: true, round: roundSummary(snapshot) });
      return undefined;
    }

    const streamRoute = path.match(/^\/api\/tasks\/([^/]+)\/rounds\/([^/]+)\/stream$/);
    if (req.method === 'GET' && streamRoute) {
      await streamEvents(req, res, decodeURIComponent(streamRoute[1]), decodeURIComponent(streamRoute[2]));
      return undefined;
    }

    const retryRoute = path.match(/^\/api\/tasks\/([^/]+)\/rounds\/([^/]+)\/retry$/);
    if (req.method === 'POST' && retryRoute) {
      const outcome = await retryRound(session, decodeURIComponent(retryRoute[1]), decodeURIComponent(retryRoute[2]));
      sendJson(res, outcome.status ?? 200, outcome);
      return undefined;
    }

    const diffRoute = path.match(/^\/api\/tasks\/([^/]+)\/rounds\/([^/]+)\/diff$/);
    if (req.method === 'GET' && diffRoute) {
      const outcome = await diffOf(session, decodeURIComponent(diffRoute[1]), decodeURIComponent(diffRoute[2]), url);
      sendJson(res, outcome.status ?? 200, outcome);
      return undefined;
    }

    const reportRoute = path.match(/^\/api\/tasks\/([^/]+)\/rounds\/([^/]+)\/report$/);
    if (req.method === 'GET' && reportRoute) {
      const outcome = await reportOf(session, decodeURIComponent(reportRoute[1]), decodeURIComponent(reportRoute[2]));
      sendJson(res, outcome.status ?? 200, outcome);
      return undefined;
    }

    const replayRoute = path.match(/^\/api\/tasks\/([^/]+)\/rounds\/([^/]+)\/replay$/);
    if (req.method === 'GET' && replayRoute) {
      const outcome = await replayOf(session, decodeURIComponent(replayRoute[1]), decodeURIComponent(replayRoute[2]));
      sendJson(res, outcome.status ?? 200, outcome);
      return undefined;
    }

    const askRoute = path.match(/^\/api\/tasks\/([^/]+)\/rounds\/([^/]+)\/ask$/);
    if (req.method === 'POST' && askRoute) {
      const outcome = await ask(session, decodeURIComponent(askRoute[1]), decodeURIComponent(askRoute[2]), await readJsonBody(req));
      sendJson(res, outcome.status ?? 200, outcome);
      return undefined;
    }

    const forkRoute = path.match(/^\/api\/tasks\/([^/]+)\/fork$/);
    if (req.method === 'POST' && forkRoute) {
      const outcome = await fork(session, decodeURIComponent(forkRoute[1]), await readJsonBody(req));
      sendJson(res, outcome.status ?? 200, outcome);
      return undefined;
    }

    if (req.method === 'GET' && path === '/api/audit') {
      sendJson(res, 200, { ok: true, rows: await store.readAudit(200) });
      return undefined;
    }

    if (req.method === 'GET' && path === '/api/eval/results') {
      try {
        const latest = await harnessOf().latest();
        sendJson(res, 200, latest ? { ok: true, running: evalRunning, result: latest } : { ok: true, running: evalRunning, result: null });
      } catch (error) {
        sendJson(res, 503, { ok: false, message: '评测模块不可用：' + error.message });
      }
      return undefined;
    }

    if (req.method === 'GET' && path === '/api/eval/progress') {
      sendJson(res, 200, {
        ok: true,
        running: evalRunning,
        completed: evalProgress?.completed ?? 0,
        total: evalProgress?.total ?? 0,
        current: evalProgress?.current ?? null,
        startedAt: evalProgress?.startedAt ?? null,
        runId: evalProgress?.runId ?? null,
      });
      return undefined;
    }

    if (req.method === 'GET' && path === '/api/eval/runs') {
      sendJson(res, 200, { ok: true, runs: await harnessOf().listRuns() });
      return undefined;
    }

    if (req.method === 'POST' && path === '/api/eval/run') {
      if (evalRunning) {
        sendJson(res, 409, { ok: false, message: '已有评测在跑，等它结束' });
        return undefined;
      }
      const body = await readJsonBody(req);
      try { await prepareRunContext(); }
      catch (error) { sendJson(res, 400, { ok: false, message: error.message, code: error.code ?? 'CHANNEL_UNAVAILABLE' }); return undefined; }
      const harness = harnessOf();
      evalRunning = true;
      evalProgress = { completed: 0, total: 0, current: null, startedAt: Date.now(), runId: null };
      await auditEvent(store, 'eval.started', { caseIds: body?.caseIds ?? null, groups: body?.groups ?? null });
      harness
        .run({
          caseIds: Array.isArray(body?.caseIds) && body.caseIds.length > 0 ? body.caseIds : undefined,
          groups: Array.isArray(body?.groups) && body.groups.length > 0 ? body.groups : undefined,
          ablation: body?.ablation !== false,
          onProgress: (info) => {
            evalProgress = {
              completed: Number(info?.completed ?? 0),
              total: Number(info?.total ?? 0),
              current: { group: info?.group ?? null, caseId: info?.caseId ?? null, channel: info?.channel ?? null },
              startedAt: evalProgress?.startedAt ?? Date.now(),
              runId: info?.runId ?? null,
            };
          },
        })
        .catch(async (error) => {
          await auditEvent(store, 'eval.failed', { message: error?.message ?? String(error) });
        })
        .finally(() => {
          evalRunning = false;
        });
      sendJson(res, 202, { ok: true, running: true, note: '评测已启动，轮询 /api/eval/progress 看进度' });
      return undefined;
    }

    sendJson(res, 404, { ok: false, message: '未知接口：' + path });
    return undefined;
  }

  return {
    handle(req, res) {
      return route(req, res).catch((error) => {
        // 请求标识随错误一起回，面板显示出来，排查时能对上服务端日志。
        const requestId = 'req-' + Math.random().toString(36).slice(2, 10);
        if (!res.headersSent) {
          res.setHeader?.('x-request-id', requestId);
          sendJson(res, error.status ?? 500, { ok: false, message: error.message, requestId });
        } else res.end();
      });
    },
    /** 任务状态口径给测试用，避免两处各写一份。 */
    statuses: TASK_STATUS,
    models: DEFAULT_POOL,
    /** 运行登记处：宿主与 CLI 共用同一份，取消与订阅才不会各管各的。 */
    runs,
    dispose() {
      if (unobserve) unobserve();
    },
  };
}
