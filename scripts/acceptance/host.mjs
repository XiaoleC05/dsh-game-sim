// M5 真机验收（进程内）：两条入口（/sim 命令 与 gamesim_run 工具）在无网络、无 Key 时
// 都要跑出完整产物；面板要能被 HTTP/SSE 读到；卸载后工作区 .game-sim 必须原封不动。
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHostPlugin, PANEL_ROUTE } from '../../src/adapter/dshHost.js';

const results = [];
const ok = (name, detail) => { results.push({ name, pass: true, detail }); console.log('PASS ' + name + (detail ? ' — ' + detail : '')); };
const bad = (name, detail) => { results.push({ name, pass: false, detail }); console.log('FAIL ' + name + ' — ' + detail); };
const check = (name, condition, detail) => (condition ? ok(name, detail) : bad(name, detail));

async function httpJson(url, timeoutMs = 5000) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  return { status: response.status, body: await response.json() };
}

async function sseRounds(url, want = 3, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const rounds = [];
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { accept: 'text/event-stream' } });
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (rounds.length < want) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split(String.fromCharCode(10, 10));
      buffer = parts.pop() ?? '';
      for (const part of parts) {
        if (!part.startsWith('event: round')) continue;
        const data = part.split(String.fromCharCode(10)).find((line) => line.startsWith('data: '));
        if (data) rounds.push(JSON.parse(data.slice(6)));
      }
    }
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  return rounds;
}

function makeCtx(webServer) {
  const commands = new Map();
  const tools = new Map();
  const ctx = {
    logger: { info() {}, warn() {} },
    get(name) {
      if (name === 'commands') return { register(d) { commands.set(d.name, d); return () => commands.delete(d.name); }, list: () => [...commands.values()] };
      if (name === 'tools') return { register(d) { tools.set(d.name, d); return () => tools.delete(d.name); } };
      if (name === 'webServer') return webServer;
      return undefined;
    },
    inject(names, fn) { fn({ ...ctx, webServer }); },
    effect(fn) { return fn(); },
  };
  return { ctx, commands, tools };
}

function makeWebServer() {
  const routes = new Map();
  const server = createServer((req, res) => {
    const handler = routes.get(req.url);
    if (!handler) { res.writeHead(404); res.end('no route'); return; }
    handler(req, res);
  });
  return {
    routes,
    register({ path, handler }) { routes.set(path, handler); return () => routes.delete(path); },
    listen: () => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve('http://127.0.0.1:' + server.address().port))),
    close: () => new Promise((resolve) => server.close(() => resolve(true))),
  };
}

const workspace = await mkdtemp(join(tmpdir(), 'gamesim-accept-'));
const web = makeWebServer();
const hostUrl = await web.listen();
const { ctx, commands, tools } = makeCtx(web);
const plugin = createHostPlugin(ctx, { workspace, panelPort: 0 });
const dispose = await plugin.activate();
const panelUrl = String(plugin.panelUrl ?? '').replace(/\/+$/, '');

try {
  check('插件激活后启动本地面板', typeof panelUrl === 'string' && panelUrl.startsWith('http://127.0.0.1:'), panelUrl ?? 'null');
  const health = await httpJson(panelUrl + '/api/health');
  check('面板健康检查可用，通道回落 solver（无 Key）', health.body.ok === true && health.body.llm.engine === 'solver', JSON.stringify(health.body.llm));
  const routed = await httpJson(hostUrl + PANEL_ROUTE);
  check('宿主路由 /gamesim/panel-url 返回面板地址', String(routed.body.url ?? '').replace(/\/+$/, '') === panelUrl, routed.body.url ?? 'null');

  const answer = await commands.get('sim').handler({ agent: null, rawInput: '推演一次公共品治理 seed 11，4 轮' });
  check('/sim 命令入口跑通', answer.kind === 'success' && /governance/.test(answer.text), (answer.text || '').split(String.fromCharCode(10))[1] ?? answer.text);
  const runA = /推演完成：(.+)/.exec(answer.text)?.[1]?.trim();

  const toolAnswer = await tools.get('gamesim_run').execute({ text: '供应商议价 seed 4' }, { agent: null });
  check('gamesim_run 工具入口跑通', /procurement/.test(toolAnswer.text), toolAnswer.text.split(String.fromCharCode(10))[1]);
  const runB = /推演完成：(.+)/.exec(toolAnswer.text)?.[1]?.trim();

  for (const [label, runId] of [['A', runA], ['B', runB]]) {
    const dir = join(workspace, '.game-sim', runId);
    const report = await readFile(join(dir, 'report.md'), 'utf8');
    const csv = await readFile(join(dir, 'summary.csv'), 'utf8');
    const trace = JSON.parse(await readFile(join(dir, 'trace.json'), 'utf8'));
    const lines = (await readFile(join(dir, 'trace.jsonl'), 'utf8')).trim().split(String.fromCharCode(10));
    check('产物齐全 ' + label, /## 每轮摘要/.test(report) && csv.startsWith('runId,round,roleId') && trace.events.length === lines.length && (await stat(join(dir, 'trace.jsonl'))).size > 200,
      runId + ' · ' + lines.length + ' 事件');
  }

  const created = await fetch(panelUrl + '/api/runs', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ scenarioId: 'architecture', seed: 3, channel: 'llm' }),
  });
  const createdBody = await created.json();
  check('面板 POST /api/runs 在无 Key 时降级并留 note', created.status === 202 && createdBody.channel === 'solver' && typeof createdBody.note === 'string', created.status + ' ' + JSON.stringify(createdBody));
  const rounds = await sseRounds(panelUrl + '/api/runs/' + createdBody.runId + '/stream', 3);
  check('SSE 实时推送逐轮事件', rounds.length >= 3 && rounds[0].round === 1, rounds.length + ' 帧');
} finally {
  await dispose();
  await new Promise((resolve) => setTimeout(resolve, 250));
  const closed = await fetch(panelUrl + '/api/health').then(() => false, () => true);
  check('卸载后面板停止监听', closed === true, panelUrl);
  const runs = await stat(join(workspace, '.game-sim'));
  check('卸载后工作区 .game-sim 保留', runs.isDirectory(), join(workspace, '.game-sim'));
  await web.close();
  await rm(workspace, { recursive: true, force: true });
}

const failed = results.filter((item) => !item.pass);
console.log('');
console.log('合计 ' + (results.length - failed.length) + '/' + results.length + ' 通过');
if (failed.length > 0) process.exitCode = 1;
