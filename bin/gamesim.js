#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { readFile } from 'node:fs/promises';
import { createHostPort } from '../src/adapter/hostPort.js';
import { createEngine } from '../src/engine/index.js';
import { createPanelServer } from '../src/adapter/panelServer.js';
import { createLlmChannel } from '../src/adapter/llm.js';
import { createScenario, SCENARIO_IDS, isKnownScenarioId } from '../src/kernel/index.js';
import { parseSlots } from '../src/adapter/nl.js';

const ALIASES = {
  architecture: 'architecture',
  arch: 'architecture',
  procurement: 'procurement',
  proc: 'procurement',
  governance: 'governance',
  gov: 'governance',
  everyday: 'everyday',
  ev: 'everyday',
  devteam: 'devteam',
  dev: 'devteam',
};

function usage() {
  return [
    '用法：',
    '  gamesim run   --scenario <arch|proc|gov> [--seed 42] [--rounds 12] [--channel solver|llm|mixed] [--workspace DIR]',
    '  gamesim list  [--workspace DIR]',
    '  gamesim show  --run <runId> [--workspace DIR]',
    '  gamesim replay --run <runId> --at <round> [--workspace DIR]',
    '  gamesim panel [--port 57410] [--workspace DIR]',
  ].join(String.fromCharCode(10));
}

async function main(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      scenario: { type: 'string' },
      seed: { type: 'string' },
      rounds: { type: 'string' },
      workspace: { type: 'string' },
      run: { type: 'string' },
      at: { type: 'string' },
      port: { type: 'string' },
      channel: { type: 'string' },
      text: { type: 'string' },
      model: { type: 'string' },
    },
  });
  const command = positionals[0];
  const env = { ...process.env };
  if (values.model) env.GAMESIM_LLM_MODEL = values.model;
  const host = createHostPort({ workspace: values.workspace ?? process.cwd() });
  const llm = createLlmChannel({ host, env });
  const engine = createEngine(host);

  if (command === 'run') {
    // --text 走通用层：一句话判定骨架；--scenario 支持 auto:xxx 与别名。
    const id = values.text ? parseSlots(values.text).scenarioId : (ALIASES[values.scenario] ?? values.scenario ?? 'architecture');
    if (!isKnownScenarioId(id)) throw new Error('未知场景：' + String(values.scenario) + '，可选 ' + SCENARIO_IDS.join(' / ') + ' 或 auto:<骨架>');
    const seed = Number(values.seed ?? 1);
    const wanted = values.channel ?? 'solver';
    if (!['solver', 'llm', 'mixed'].includes(wanted)) throw new Error('未知通道：' + wanted + '，可选 solver / llm / mixed');
    const channel = wanted !== 'solver' && llm.route.engine === 'solver' ? 'solver' : wanted;
    if (channel !== wanted) host.log('提示    没有可用的模型通道（既无 DSH llm 端口，也无 GAMESIM_LLM_API_KEY），已回退 solver');
    const scenario = createScenario(id, {}, seed);
    const result = await engine.run(scenario, {
      seed,
      channel,
      intent: channel === 'solver' ? undefined : (payload) => llm.ask(payload),
      maxRounds: values.rounds ? Number(values.rounds) : undefined,
    });
    host.log('runId   ' + result.runId);
    host.log('场景    ' + scenario.name + '（' + id + ' · seed ' + seed + '）');
    host.log('结果    ' + (result.converged ? '收敛' : '未收敛') + ' · ' + result.reason + ' · ' + result.rounds + ' 轮 · 首次均衡第 ' + result.firstEquilibriumRound + ' 轮');
    host.log('通道    ' + result.channel + (llm.route.engine === 'llm' ? '（' + llm.via + ' · ' + llm.model + '）' : '（未配置模型通道）'));
    host.log('降级    ' + result.degradedIntents + ' 次' + (result.degradedRounds.length ? '，涉及第 ' + result.degradedRounds.join('、') + ' 轮' : '') + (result.breakerAtRound ? '；第 ' + result.breakerAtRound + ' 轮起熔断切回 solver' : ''));
    host.log('耗时    ' + result.elapsedMs + ' ms，平均单次 ' + result.avgLatencyMs + ' ms');
    host.log('锚点    ' + result.anchorCheck.found + ' 个，校验 ' + (result.anchorCheck.ok ? '通过' : '失败'));
    host.log('报告    ' + result.reportPath);
    host.log('轨迹    ' + result.tracePath);
    host.log('汇总    ' + result.csvPath);
    return result.anchorCheck.ok ? 0 : 2;
  }

  if (command === 'list') {
    const runs = await host.artifacts.listRuns();
    if (runs.length === 0) host.log('还没有任何推演记录（' + host.root + '）');
    for (const item of runs) host.log(item.runId);
    return 0;
  }

  if (command === 'show') {
    if (!values.run) throw new Error('show 需要 --run');
    const text = await host.artifacts.readReport(values.run);
    host.log(text);
    return 0;
  }

  if (command === 'panel') {
    const server = createPanelServer({ host, engine, port: values.port ? Number(values.port) : undefined });
    const url = await server.start();
    host.log('面板已启动：' + url);
    host.log('工作区：' + host.root);
    host.log('按 Ctrl+C 结束');
    await new Promise(() => {});
    return 0;
  }

  if (command === 'replay') {
    if (!values.run) throw new Error('replay 需要 --run');
    const result = await engine.replay(values.run, values.at ? Number(values.at) : undefined);
    host.log(JSON.stringify(result, null, 2));
    return result.ok ? 0 : 1;
  }

  host.log(usage());
  return command ? 1 : 0;
}

main(process.argv.slice(2))
  .then((code) => { process.exitCode = code; })
  .catch((error) => {
    process.stderr.write((error && error.message ? error.message : String(error)) + String.fromCharCode(10));
    process.exitCode = 1;
  });