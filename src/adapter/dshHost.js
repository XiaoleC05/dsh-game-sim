// DSH 宿主接线：命令（/sim + gamesim.*）、模型工具（4 个）、后台作业进度环、llm 注入。
// 每个可选项都先探测再注册；服务缺席时降级而不是抛错，插件永远不会把宿主搞挂。
import { parseSlots, describeSlots } from './nl.js';
import { createHostPort } from './hostPort.js';
import { createEngine } from '../engine/index.js';
import { createLlmChannel } from './llm.js';
import { createDshLlm } from './dshLlm.js';
import { createPanelServer, createPanelHandler } from './panelServer.js';
import { createScenario, SCENARIO_IDS, isKnownScenarioId, AUTO_OPTIONS } from '../kernel/index.js';

export const PLUGIN_NAME = 'gamesim';
export const VERSION = '0.5.0';
export const MOUNT_PATH = '/gamesim';
export const PANEL_ROUTE = '/gamesim/panel-url';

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

function loggerOf(ctx) {
  const log = ctx?.logger;
  return {
    info: (payload) => { try { log?.info?.(payload); } catch { /* 日志失败不影响业务 */ } },
    warn: (payload) => { try { log?.warn?.(payload); } catch { /* 同上 */ } },
  };
}

/** 工作区解析顺序：代理自带路径 → 配置 → 进程 cwd；只取第一条非空字符串。 */
export function resolveWorkspace(agent, config = {}) {
  const candidates = [
    agent?.workspace?.path,
    agent?.workspacePath,
    agent?.session?.cwd,
    agent?.cwd,
    config.workspace,
    typeof process !== 'undefined' ? process.cwd() : '.',
  ];
  for (const value of candidates) if (typeof value === 'string' && value.trim().length > 0) return value;
  return '.';
}

/** 相对时间与 runId 都交给 HostPort，这里只做一行摘要。 */
function summarize(result) {
  const lines = [
    '推演完成：' + result.runId,
    '场景 ' + result.scenarioId + ' · ' + (result.converged ? '收敛' : '未收敛') + ' · ' + result.reason + ' · ' + result.rounds + ' 轮 · 首次均衡第 ' + result.firstEquilibriumRound + ' 轮',
    '通道 ' + result.channel + ' · 降级 ' + result.degradedIntents + ' 次 · 耗时 ' + result.elapsedMs + ' ms',
    '报告 ' + result.reportPath,
    '轨迹 ' + result.tracePath,
    '汇总 ' + result.csvPath,
  ];
  return lines.join(String.fromCharCode(10));
}

/**
 * 插件主体：注册宿主能力并暴露给命令/工具共用的一次推演入口。
 * @param {object} ctx Cordis 上下文
 * @param {{ workspace?: string, channel?: string, panel?: boolean, maxRounds?: number }} [config]
 */
export function createHostPlugin(ctx, config = {}) {
  const log = loggerOf(ctx);
  const disposers = [];
  const engines = new Map();
  const dshLlm = createDshLlm({ ctx, model: config.model });
  let panelUrl = null;
  let panelServer = null;
  let panelMounted = false;

  function engineFor(workspace) {
    const key = String(workspace ?? '.');
    if (engines.has(key)) return engines.get(key);
    const hostPortOptions = { workspace: key };
    if (dshLlm.available) hostPortOptions.llm = dshLlm;
    const hostPort = createHostPort(hostPortOptions);
    const engine = createEngine(hostPort);
    const entry = { hostPort, engine, llm: createLlmChannel({ host: hostPort, env: typeof process === 'undefined' ? {} : process.env }) };
    engines.set(key, entry);
    return entry;
  }

  /** 命令与工具共用：解析槽位 → 跑一局 → 返回可读文本。 */
  async function runOnce({ agent, text, overrides = {}, onProgress }) {
    const slots = parseSlots(text, { maxRounds: config.maxRounds });
    const scenarioId = overrides.scenarioId ?? slots.scenarioId;
    if (!isKnownScenarioId(scenarioId)) throw new Error('未知场景：' + scenarioId);
    const workspace = resolveWorkspace(agent, config);
    const entry = engineFor(workspace);
    const seed = overrides.seed ?? slots.seed ?? 1;
    const wanted = overrides.channel ?? slots.channel ?? config.channel ?? 'solver';
    const usable = entry.llm.route.engine === 'llm';
    const channel = wanted === 'solver' || !usable ? 'solver' : wanted;
    const scenario = createScenario(scenarioId, {}, seed);
    onProgress?.('场景 ' + scenario.name + '（' + scenarioId + '） · ' + describeSlots(slots));
    const result = await entry.engine.run(scenario, {
      seed,
      channel,
      intent: channel === 'solver' ? undefined : (payload) => entry.llm.ask(payload),
      maxRounds: overrides.rounds ?? slots.rounds ?? undefined,
      onEvent: (event) => {
        if (event.type === 'settle') onProgress?.('第 ' + event.round + ' 轮最大增益 ' + Number(event.payload.maxGain).toFixed(4));
      },
    });
    return { result, slots, workspace, channel };
  }

  /** 有 ctx.jobs 就用后台作业跑，进度写进作业输出；没有就同步跑（同一份 task 只跑一次）。 */
  async function withJob({ agent, label, task, onText = () => {} }) {
    const progress = (line) => {
      try {
        onText(line);
      } catch {
        // 进度回调失败不影响推演
      }
    };
    const jobs = readService(ctx, 'jobs');
    if (jobs && typeof jobs.start === 'function') {
      let settle = null;
      const settled = new Promise((resolve, reject) => {
        settle = { resolve, reject };
      });
      try {
        const handle = jobs.start({
          owner: agent,
          kind: 'gamesim',
          label: String(label).slice(0, 120),
          run: (job) => {
            const emit = (line) => {
              progress(line);
              try { job.updateProgress?.(String(line).slice(0, 160)); } catch { /* 进度失败忽略 */ }
              try { job.append?.(String(line) + String.fromCharCode(10)); } catch { /* 输出失败忽略 */ }
            };
            const done = task(emit).then(
              (value) => {
                settle.resolve(value);
                return { status: 'completed', detail: String(value?.result?.runId ?? value ?? '') };
              },
              (error) => {
                settle.reject(error);
                return { status: 'failed', detail: String(error && error.message ? error.message : error) };
              },
            );
            return { cancel: () => undefined, done };
          },
        });
        if (handle) return { jobId: handle.id ?? null, value: await settled };
      } catch (error) {
        log.warn({ event: 'gamesim.jobs.unavailable', message: String(error && error.message ? error.message : error) });
      }
    }
    return { jobId: null, value: await task(progress) };
  }
  // ---- 命令 ----
  function commandConflict(name, agent) {
    const service = readService(ctx, 'commands');
    if (!service || typeof service.list !== 'function') return false;
    try {
      const list = service.list(agent);
      return Array.isArray(list) && list.some((item) => (item?.name ?? item?.definition?.name) === name);
    } catch {
      return false;
    }
  }

  function registerCommand(definition) {
    const service = readService(ctx, 'commands');
    if (!service || typeof service.register !== 'function') return false;
    try {
      const dispose = service.register(definition);
      if (typeof dispose === 'function') disposers.push(dispose);
      return true;
    } catch (error) {
      log.warn({ event: 'gamesim.command.failed', name: definition.name, message: String(error && error.message ? error.message : error) });
      return false;
    }
  }

  function registerCommands() {
    if (!commandConflict('sim')) {
      registerCommand({
        name: 'sim',
        description: '用一句话开一局博弈推演（离线，无需 API Key）',
        input: { hint: '<一句话，例如：帮我推演一次微服务还是单体架构选型>' },
        handler: async ({ agent, rawInput }) => {
          const text = String(rawInput ?? '').trim();
          if (!text) return { kind: 'error', text: '用法：/sim <一句话>；例如 /sim 推演一次供应商议价，seed 7' };
          try {
            const { value } = await withJob({
              agent,
              label: '/sim ' + text,
              task: (onProgress) => runOnce({ agent, text, onProgress }),
            });
            return { kind: 'success', text: summarize(value.result) };
          } catch (error) {
            return { kind: 'error', text: '推演失败：' + String(error && error.message ? error.message : error) };
          }
        },
      });
    } else {
      log.info({ event: 'gamesim.command.skipped', name: 'sim', reason: 'already-registered' });
    }
    registerCommand({
      name: 'gamesim.list',
      description: '列出当前工作区的推演记录',
      handler: async ({ agent }) => {
        const entry = engineFor(resolveWorkspace(agent, config));
        const runs = await entry.hostPort.artifacts.listRuns();
        return { kind: 'success', text: runs.length === 0 ? '还没有推演记录（' + entry.hostPort.root + '）' : runs.map((item) => item.runId).join(String.fromCharCode(10)) };
      },
    });
    registerCommand({
      name: 'gamesim.show',
      description: '查看某一局的报告',
      input: { hint: '<runId>' },
      handler: async ({ agent, rawInput }) => {
        const runId = String(rawInput ?? '').trim();
        if (!runId) return { kind: 'error', text: '用法：/gamesim.show <runId>' };
        const entry = engineFor(resolveWorkspace(agent, config));
        try {
          const text = await entry.hostPort.artifacts.readReport(runId);
          return { kind: 'success', text };
        } catch (error) {
          return { kind: 'error', text: '读不到这一局：' + String(error && error.message ? error.message : error) };
        }
      },
    });
  }

  // ---- 模型工具 ----
  function registerTools() {
    const tools = readService(ctx, 'tools');
    if (!tools || typeof tools.register !== 'function') {
      log.info({ event: 'gamesim.tools.skipped', reason: 'no-tools-service' });
      return;
    }
    const definitions = [
      {
        name: 'gamesim_run',
        description: '用一句话开一局多角色博弈推演，返回 runId、收敛情况与产物路径。离线可用，无需 API Key。',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            text: { type: 'string', description: '一句话描述：场景（架构选型/采购议价/公共品治理）+ 可选 seed 与轮次' },
            scenarioId: {
          type: 'string',
          description:
            '显式指定场景，覆盖文本推断。内置：' +
            SCENARIO_IDS.join('/') +
            '；通用骨架：' +
            AUTO_OPTIONS.map((item) => item.id).join('/'),
        },
            seed: { type: 'integer', minimum: 1, description: '随机种子' },
            rounds: { type: 'integer', minimum: 3, maximum: 24, description: '最大轮次' },
            channel: { type: 'string', enum: ['solver', 'llm', 'mixed'], description: '求解器 / 模型 / 混排' },
          },
          required: ['text'],
        },
        execute: async (input, context) => {
          const agent = context?.agent ?? null;
          const { value } = await withJob({ agent, label: 'gamesim_run', task: () => runOnce({ agent, text: String(input?.text ?? ''), overrides: input ?? {} }) });
          return { text: summarize(value.result), value: { runId: value.result.runId, reportPath: value.result.reportPath } };
        },
      },
      {
        name: 'gamesim_list',
        description: '列出当前工作区已有的推演记录（runId 列表）。',
        parameters: { type: 'object', additionalProperties: false, properties: {}, required: [] },
        execute: async (input, context) => {
          const entry = engineFor(resolveWorkspace(context?.agent ?? null, config));
          const runs = await entry.hostPort.artifacts.listRuns();
          return { text: runs.length === 0 ? '没有推演记录' : runs.map((item) => item.runId).join(String.fromCharCode(10)), value: runs.map((item) => item.runId) };
        },
      },
      {
        name: 'gamesim_show',
        description: '读取某一局的 report.md 全文。',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: { runId: { type: 'string', description: '推演记录 id' } },
          required: ['runId'],
        },
        execute: async (input, context) => {
          const entry = engineFor(resolveWorkspace(context?.agent ?? null, config));
          const text = await entry.hostPort.artifacts.readReport(String(input?.runId ?? ''));
          return { text, value: { runId: input?.runId ?? null } };
        },
      },
      {
        name: 'gamesim_intervene',
        description: '对运行中的一局施加干预（setGoal / injectEvent / pause / resume）。',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            runId: { type: 'string' },
            type: { type: 'string', enum: ['setGoal', 'injectEvent', 'pause', 'resume'] },
            path: { type: 'string', description: 'injectEvent 的目标路径，例如 payoff.data.subsidy' },
            value: { description: 'setGoal 的文本或 injectEvent 的数值' },
          },
          required: ['runId', 'type'],
        },
        execute: async (input, context) => {
          const entry = engineFor(resolveWorkspace(context?.agent ?? null, config));
          const outcome = await entry.engine.intervene(String(input?.runId ?? ''), {
            type: input.type,
            path: input.path,
            value: input.value,
          });
          return { text: JSON.stringify(outcome), value: outcome };
        },
      },
    ];
    for (const definition of definitions) {
      try {
        const dispose = tools.register(definition);
        if (typeof dispose === 'function') disposers.push(dispose);
      } catch (error) {
        log.warn({ event: 'gamesim.tool.failed', name: definition.name, message: String(error && error.message ? error.message : error) });
      }
    }
  }

  // ---- 面板：优先同源挂到宿主的 web server，退而独立监听 ----
  function mountPanel(webServer) {
    if (!webServer || typeof webServer.register !== 'function') return false;
    const entry = engineFor(resolveWorkspace(null, config));
    const handler = createPanelHandler({
      host: entry.hostPort,
      engine: entry.engine,
      llm: entry.llm,
      basePath: MOUNT_PATH,
    });
    try {
      const dispose = webServer.register({ kind: 'prefix', path: MOUNT_PATH, handler });
      if (typeof dispose === 'function') disposers.push(dispose);
    } catch (error) {
      log.warn({ event: 'gamesim.panel.mount-failed', message: String(error && error.message ? error.message : error) });
      return false;
    }
    try {
      const dispose = webServer.register({
        kind: 'exact',
        path: PANEL_ROUTE,
        handler: (req, res) => {
          const body = JSON.stringify({
            url: MOUNT_PATH + '/panel/',
            sameOrigin: true,
            standalone: panelUrl,
            version: VERSION,
          });
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
          res.end(body);
        },
      });
      if (typeof dispose === 'function') disposers.push(dispose);
    } catch (error) {
      log.warn({ event: 'gamesim.panel.route-failed', message: String(error && error.message ? error.message : error) });
    }
    panelMounted = true;
    log.info({ event: 'gamesim.panel.mounted', path: MOUNT_PATH + '/panel' });
    return true;
  }

  /** 没有宿主 web server 时（独立嵌入、老版本宿主）才自己开端口。 */
  async function startStandalonePanel() {
    if (config.panel === false || panelMounted || panelUrl) return;
    try {
      const entry = engineFor(resolveWorkspace(null, config));
      panelServer = createPanelServer({ host: entry.hostPort, engine: entry.engine, llm: entry.llm, port: config.panelPort });
      panelUrl = await panelServer.start();
      log.info({ event: 'gamesim.panel.standalone', url: panelUrl });
    } catch (error) {
      log.warn({ event: 'gamesim.panel.failed', message: String(error && error.message ? error.message : error) });
    }
  }

  /**
   * 挂载面板。宿主服务是异步激活的：刚 apply 时 ctx.get('webServer') 往往还没有，
   * 所以这里不抢跑独立端口，而是等一个宽限期；期内挂上同源路由就不再监听了。
   */
  /** 只读诊断：宿主实际组装进浏览器的客户端模块表，用来定位「页签不出现」。 */
  function registerModulesRoute(webServer) {
    if (!webServer || typeof webServer.register !== 'function') return;
    try {
      const dispose = webServer.register({
        kind: 'exact',
        path: MOUNT_PATH + '/api/modules',
        handler: (req, res) => {
          const registry = readService(ctx, 'clientModules');
          const graph = registry && typeof registry.graph === 'function' ? registry.graph() : null;
          const raw = graph && Array.isArray(graph.entries) ? graph.entries : [];
          const modules = raw.map((item) => (typeof item === 'string' ? item : item && item.id ? item.id : String(item)));
          const loader = readService(ctx, 'loader');
          let loaded = [];
          try {
            if (loader && typeof loader.entries === 'function') {
              loaded = [...loader.entries()].map((entry) => entry?.options?.name ?? entry?.name ?? null).filter(Boolean);
            }
          } catch {
            loaded = [];
          }
          const body = JSON.stringify({
            ok: true,
            comboUrl: graph && graph.url ? graph.url : null,
            rev: graph && graph.rev ? graph.rev : null,
            modules,
            hasGamesim: modules.includes('@local/dsh-game-sim') || modules.includes('dsh-game-sim'),
            loaded,
          }, null, 1);
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
          res.end(body);
        },
      });
      if (typeof dispose === 'function') disposers.push(dispose);
    } catch (error) {
      log.warn({ event: 'gamesim.modules-route-failed', message: String(error && error.message ? error.message : error) });
    }
  }

  function registerPanel() {
    if (config.route === false) return;
    if (typeof ctx.inject === 'function') {
      try {
        ctx.inject(['webServer'], (child) => {
          const webServer = child?.webServer ?? (typeof child?.get === 'function' ? child.get('webServer') : undefined);
          registerModulesRoute(webServer);
          mountPanel(webServer);
        });
      } catch {
        // 注入不可用则退回一次性查询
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
    dshLlm,
    get panelUrl() {
      return panelUrl;
    },
    get mounted() {
      return panelMounted;
    },
    engineFor,
    runOnce,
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
          panelServer?.stop?.();
        } catch {
          // 面板停止失败忽略
        }
      };
    },
  };
}