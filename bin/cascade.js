#!/usr/bin/env node
/**
 * 独立运行入口：不装进 DSH 也能起面板、跑推演、跑评测。
 * 与宿主插件共用同一套 store / engine / 面板 handler。
 */
import { parseArgs } from 'node:util';
import { createServer } from 'node:http';
import { createStore } from '../src/cascade/store.js';
import { createEngine } from '../src/cascade/engine.js';
import { createGateway, pickPort, channelError } from '../src/cascade/gateway/index.js';
import { createCascadeHandler } from '../src/cascade/panel/api.js';
import { buildTask } from '../src/cascade/task.js';
import { getScenario, SCENARIO_IDS } from '../src/cascade/scenarios.js';
import { SKILLS } from '../src/cascade/skills.js';
import { LIMITS } from '../src/cascade/shared/constants.js';
import { createEvalHarness } from '../src/cascade/eval/harness.js';
import { toAnnotations } from '../src/cascade/eval/cases.js';
import { buildReport } from '../src/cascade/compose.js';
import { DEFAULT_POOL } from '../src/cascade/pool.js';

const NL = String.fromCharCode(10);
const DEFAULT_MODELS = DEFAULT_POOL.slice(0, 4).map((item) => item.modelId);

function usage() {
  return [
    '用法：',
    '  cascade run   --question "问题" [--scenario architecture] [--skill arch-review] [--models a,b,c,d]',
    '                [--channel auto|dsh|relay|anthropic|sim] [--allow-sim-fallback] [--token-limit 60000] [--workspace DIR]',
    '  cascade list  [--workspace DIR]',
    '  cascade show  --task <taskId> [--round <roundId>] [--workspace DIR]',
    '  cascade eval  [--cases arch-01,debt-02] [--groups A,B,C] [--no-ablation] [--workspace DIR]',
    '  cascade panel [--port 57510] [--workspace DIR]',
  ].join(NL);
}

function log(line) {
  process.stdout.write(String(line) + NL);
}

async function main(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      question: { type: 'string' },
      scenario: { type: 'string' },
      skill: { type: 'string' },
      models: { type: 'string' },
      channel: { type: 'string' },
      'allow-sim-fallback': { type: 'boolean' },
      'token-limit': { type: 'string' },
      workspace: { type: 'string' },
      task: { type: 'string' },
      round: { type: 'string' },
      cases: { type: 'string' },
      groups: { type: 'string' },
      'no-ablation': { type: 'boolean' },
      port: { type: 'string' },
    },
  });
  const command = positionals[0];
  const workspace = values.workspace ?? process.cwd();
  const store = createStore({ workspace });
  const channelConfig = { channel: values.channel ?? 'auto', allowSimFallback: values['allow-sim-fallback'] === true };
  let runtime = null;
  const runtimeOf = () => {
    if (runtime) return runtime;
    const picked = pickPort({
      config: channelConfig,
      annotations: toAnnotations(),
      nodeCount: 4,
      skillOn: true,
    });
    if (!picked.port) throw channelError(picked);
    const gateway = createGateway({ port: picked.port, nodeTimeoutMs: LIMITS.NODE_TIMEOUT_MS });
    const engine = createEngine({
      store, gateway,
      channel: { channel: picked.mode, requested: picked.requested, fallback: picked.fallback, reason: picked.reason, code: picked.code },
    });
    runtime = { picked, gateway, engine };
    return runtime;
  };

  if (command === 'run') {
    const question = String(values.question ?? '').trim();
    if (!question) throw new Error('run 需要 --question');
    const scenarioId = values.scenario ?? 'architecture';
    const scenario = getScenario(scenarioId);
    if (!scenario) throw new Error('未知场景：' + scenarioId + '，可选 ' + SCENARIO_IDS.join(' / '));
    const skillId = values.skill ?? scenario.skillId;
    if (!SKILLS[skillId]) throw new Error('未知技能：' + skillId + '，可选 ' + Object.keys(SKILLS).join(' / '));
    const models = values.models ? values.models.split(',').map((item) => item.trim()).filter(Boolean) : DEFAULT_MODELS;
    const built = buildTask({
      question,
      constraints: scenario.sampleConstraints,
      scenarioId,
      skillId,
      queue: models.map((modelId) => ({ modelId, fallbackModelId: null })),
      limits: {
        tokenLimit: Number(values['token-limit']) || LIMITS.DEFAULT_TOKEN_LIMIT,
        nodeTimeoutMs: LIMITS.NODE_TIMEOUT_MS,
        maxRerun: LIMITS.MAX_RERUN,
        blind: true,
      },
    });
    if (!built.ok) throw new Error(built.message);
    const { picked, engine } = runtimeOf();
    const task = await store.createTask(built.task);
    log('通道    ' + picked.mode + (picked.fallback ? '（回落）' : '') + (picked.reason ? '（' + picked.reason + '）' : ''));
    const { latest } = await engine.run(task);
    log('任务    ' + task.id);
    log('轨迹    ' + latest.roundId);
    log('节点    ' + latest.nodes.map((run) => run.nodeId + ':' + run.status).join(' '));
    log(
      '走向    ' +
        (latest.earlyStop ? 'MN-1 早停，' + (latest.skipped ?? []).join('、') + ' 未执行' : latest.judgeEntered ? '进入 MN 裁决' : '未进入裁决'),
    );
    const pct = (value) => (value === null || value === undefined ? '不适用' : (value * 100).toFixed(1) + '%');
    log(
      '指标    通过率 ' +
        pct(latest.metrics?.passRate) +
        ' · 异议率 ' +
        pct(latest.metrics?.disagreeRate) +
        ' · 闭环率 ' +
        pct(latest.metrics?.closureRate) +
        ' · 节省率 ' +
        pct(latest.metrics?.savedTokenRate),
    );
    log('Token   ' + (latest.budget?.usedTokens ?? 0) + '/' + (latest.budget?.limit ?? 0) + (latest.budget?.truncated ? '（已截断）' : ''));
    log('');
    log(latest.final?.body ?? '');
    const report = await engine.report(task, latest.roundId, {
      scenarioName: scenario.name,
      skillName: SKILLS[skillId].name,
      channel: picked.mode,
      channelRequested: picked.requested,
      channelFallback: picked.fallback,
      channelReason: picked.reason,
    });
    log('');
    log('报告    ' + task.id + '/' + latest.roundId + '/report.md（' + report.length + ' 字符）');
    return 0;
  }

  if (command === 'list') {
    const tasks = await store.listTasks();
    if (tasks.length === 0) log('还没有任务（' + store.root + '）');
    for (const task of tasks) log([task.id, task.status, task.scenarioId, task.title].join('  '));
    return 0;
  }

  if (command === 'show') {
    if (!values.task) throw new Error('show 需要 --task');
    const task = await store.readTask(values.task);
    if (!task) throw new Error('找不到任务：' + values.task);
    const roundId = values.round ?? task.latestRoundId;
    if (!roundId) throw new Error('该任务还没有轨迹');
    const snapshot = await store.readSnapshot(task.id, roundId);
    if (!snapshot) throw new Error('读不到轨迹快照：' + roundId);
    const existing = await store.readReport(task.id, roundId);
    log(
      existing ??
        buildReport(snapshot, task, {
          scenarioName: getScenario(task.scenarioId)?.name,
          skillName: SKILLS[task.skillId]?.name,
        }),
    );
    return 0;
  }

  if (command === 'eval') {
    const harness = createEvalHarness({ workspace, config: channelConfig });
    const result = await harness.run({
      caseIds: values.cases ? values.cases.split(',').map((item) => item.trim()).filter(Boolean) : undefined,
      groups: values.groups ? values.groups.split(',').map((item) => item.trim().toUpperCase()).filter(Boolean) : undefined,
      ablation: values['no-ablation'] !== true,
    });
    log(result.report);
    log('结果目录 ' + result.reportPath.replace(/report\.md$/, ''));
    return 0;
  }

  if (command === 'panel') {
    const { picked, engine } = runtimeOf();
    const handler = createCascadeHandler({
      store, engine, channel: picked.mode, basePath: '',
      channelReason: picked.reason, channelFallback: picked.fallback, channelRequested: picked.requested,
    });
    const start = Number(values.port) || 57510;
    const server = createServer((req, res) => handler.handle(req, res));
    const port = await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(start, '127.0.0.1', () => resolve(server.address().port));
    });
    log('面板已启动：http://127.0.0.1:' + port + '/panel/');
    log('通道    ' + picked.mode);
    log('工作区  ' + store.root);
    log('按 Ctrl+C 结束');
    await new Promise(() => {});
    return 0;
  }

  log(usage());
  return command ? 1 : 0;
}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    process.stderr.write((error && error.message ? error.message : String(error)) + NL);
    process.exitCode = 1;
  });
