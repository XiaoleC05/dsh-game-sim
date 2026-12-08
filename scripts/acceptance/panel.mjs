#!/usr/bin/env node
// 面板验收：HTTP/SSE 契约 + 干预是否真的改变出招。跑完打印明细，失败退 1。
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHostPort } from '../../src/adapter/hostPort.js';
import { createEngine } from '../../src/engine/index.js';
import { createPanelServer, DEFAULT_PORT } from '../../src/adapter/panelServer.js';

const rows = [];
const check = (name, ok, detail = '') => {
  rows.push({ name, ok, detail });
  console.log((ok ? '  ok  ' : ' FAIL ') + name + (detail ? '：' + detail : ''));
};

const score = (strategies) => Object.values(strategies).reduce((sum, value) => sum + Number(String(value).split('/')[0]), 0);

async function readSse(url, timeoutMs = 8000) {
  const response = await fetch(url);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const events = [];
  let buffer = '';
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index;
    while ((index = buffer.indexOf(String.fromCharCode(10, 10))) >= 0) {
      const chunk = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      const name = /event: (.+)/.exec(chunk);
      const data = /data: (.+)/.exec(chunk);
      if (!name) continue;
      events.push({ event: name[1].trim(), data: data ? JSON.parse(data[1]) : null });
      if (name[1].trim() === 'done') {
        await reader.cancel();
        return events;
      }
    }
  }
  await reader.cancel();
  return events;
}

async function waitDone(base, runId, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const response = await fetch(base + 'api/runs/' + runId);
    if (response.ok) {
      const detail = await response.json();
      if (detail.status === 'done') return detail;
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error('等待运行结束超时：' + runId);
}

const workdir = await mkdtemp(join(tmpdir(), 'gamesim-panel-accept-'));
const host = createHostPort({ workspace: workdir, log: () => {} });
const engine = createEngine(host);
const server = createPanelServer({ host, engine });
const base = await server.start();

try {
  check('只绑 127.0.0.1', /^http:\/\/127\.0\.0\.1:\d+\/$/.test(base), base);
  check('端口从 57410 起顺延', server.port >= DEFAULT_PORT, String(server.port));

  const page = await fetch(base);
  check('面板页可访问', page.status === 200 && (await page.text()).includes('博弈推演'), 'HTTP ' + page.status);

  const asset = await fetch(base + 'assets/app.js');
  check('面板脚本可访问', asset.status === 200, 'HTTP ' + asset.status);

  const escape = await fetch(base + 'assets/../../package.json');
  check('静态路径穿越被挡', escape.status === 404, 'HTTP ' + escape.status);

  const scenarios = await (await fetch(base + 'api/scenarios')).json();
  check('场景接口列出五个经典场景', scenarios.ok && scenarios.ids.length === 5, scenarios.ids.join('/'));
  check('场景接口给出通用骨架清单', Array.isArray(scenarios.auto) && scenarios.auto.length >= 6 && scenarios.auto.every((item) => String(item.id).startsWith('auto:')), String(scenarios.auto?.length));

  const bogus = await fetch(base + 'api/runs', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ scenarioId: 'nope' }),
  });
  check('未知场景被拒', bogus.status === 400, 'HTTP ' + bogus.status);

  const auto = await (await fetch(base + 'api/runs', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: '室友 AA 水电费怎么分', seed: 3, rounds: 4 }),
  })).json();
  const autoDetail = await waitDone(base, auto.runId);
  check('只给一句话也能开一局（自动判定骨架）', autoDetail.status === 'done' && autoDetail.meta.scenarioId === 'auto:aa-cost', autoDetail.meta?.scenarioId);

  const plain = await (await fetch(base + 'api/runs', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ scenarioId: 'governance', seed: 11, rounds: 6 }),
  })).json();
  const plainDetail = await waitDone(base, plain.runId);
  check('普通局跑完并落盘', plainDetail.status === 'done' && plainDetail.rounds.length >= 2, plainDetail.rounds.length + ' 轮');

  const events = await readSse(base + 'api/runs/' + plain.runId + '/stream');
  const kinds = events.map((item) => item.event);
  check('SSE 先给 meta', kinds[0] === 'meta', kinds[0]);
  check('SSE 轮次连续且以 done 收尾', kinds.filter((k) => k === 'round').length === plainDetail.rounds.length && kinds.at(-1) === 'done', kinds.join(','));

  const demo = await (await fetch(base + 'api/runs', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ scenarioId: 'governance', seed: 11, rounds: 6, demoInjection: 'g06' }),
  })).json();
  const demoDetail = await waitDone(base, demo.runId);
  const injectedRound = demoDetail.rounds.find((record) => record.intervened);
  check('注入落在轮次边界并被记录', Boolean(injectedRound) && demoDetail.interventions.length === 1, '第 ' + (injectedRound?.round ?? '?') + ' 轮');

  const before = demoDetail.rounds[injectedRound.round - 2];
  const after = demoDetail.rounds[injectedRound.round - 1];
  const plainSame = plainDetail.rounds[injectedRound.round - 1];
  const moved = score(after.strategies) > score(before.strategies);
  const differs = score(after.strategies) !== score(plainSame.strategies);
  check('g=0.6 抬高贡献（相对注入前）', moved, score(before.strategies) + ' → ' + score(after.strategies));
  check('同种子对照未被凭空改动', differs, '对照局同期 ' + score(plainSame.strategies));

  const late = await fetch(base + 'api/runs/' + demo.runId + '/intervene', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'pause' }),
  });
  check('已结束的局拒绝干预', late.status === 409, 'HTTP ' + late.status);
} finally {
  await server.stop();
  await rm(workdir, { recursive: true, force: true });
}

const failed = rows.filter((row) => !row.ok);
console.log('');
console.log('面板验收：' + rows.length + ' 项，通过 ' + (rows.length - failed.length) + ' 项');
if (failed.length > 0) {
  console.log('失败：' + failed.map((row) => row.name).join('、'));
  process.exit(1);
}