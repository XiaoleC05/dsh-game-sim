// B 方案验收：面板不再开独立端口，而是以 /gamesim 前缀挂到宿主 web server。
// 五件事：同源页面 200、接口同源可达、SSE 逐轮、增量游标、卸载后路由消失且产物保留。
import { readFile, rm, stat } from 'node:fs/promises';
import { mkdtemp } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHostPlugin, PANEL_ROUTE, MOUNT_PATH } from '../../src/adapter/dshHost.js';

const results = [];
const ok = (name, detail) => { results.push({ name, pass: true }); console.log('PASS ' + name + (detail ? ' — ' + detail : '')); };
const bad = (name, detail) => { results.push({ name, pass: false }); console.log('FAIL ' + name + ' — ' + detail); };
const check = (name, condition, detail) => (condition ? ok(name, detail) : bad(name, detail));

const NL = String.fromCharCode(10);

/** 模拟 dsh-host-webserver：exact 优先，其次最长前缀。 */
function makeWebServer() {
  const exact = new Map();
  const prefixes = new Map();
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname;
    const hit = exact.get(path);
    if (hit) { hit(req, res); return; }
    let best = null;
    for (const [prefix, handler] of prefixes) {
      if (path !== prefix && !path.startsWith(prefix + '/')) continue;
      if (!best || prefix.length > best.prefix.length) best = { prefix, handler };
    }
    if (best) { best.handler(req, res); return; }
    res.writeHead(404); res.end('no route');
  });
  return {
    register({ kind, path, handler }) {
      const table = kind === 'exact' ? exact : prefixes;
      table.set(path, handler);
      return () => table.delete(path);
    },
    listen: () => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve('http://127.0.0.1:' + server.address().port))),
    close: () => new Promise((resolve) => server.close(() => resolve(true))),
  };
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
      const parts = buffer.split(NL + NL);
      buffer = parts.pop() ?? '';
      for (const part of parts) {
        if (!part.startsWith('event: round')) continue;
        const data = part.split(NL).find((line) => line.startsWith('data: '));
        if (data) rounds.push(JSON.parse(data.slice(6)));
      }
    }
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  return rounds;
}

const workspace = await mkdtemp(join(tmpdir(), 'gamesim-accept-'));
const web = makeWebServer();
const hostUrl = await web.listen();
const { ctx, commands, tools } = makeCtx(web);
const plugin = createHostPlugin(ctx, { workspace });
const dispose = await plugin.activate();

try {
  check('面板走同源挂载，不起额外端口', plugin.mounted === true && plugin.panelUrl === null,
    'mounted=' + plugin.mounted + ' panelUrl=' + String(plugin.panelUrl));

  const address = await fetch(hostUrl + PANEL_ROUTE).then((r) => r.json());
  check('地址路由返回同源路径', address.sameOrigin === true && address.url === MOUNT_PATH + '/panel/', JSON.stringify(address));

  const page = await fetch(hostUrl + MOUNT_PATH + '/panel/');
  const html = await page.text();
  // 同源挂载没有结尾斜杠，入口必须自算基址；相对 src 在这里会 404。
  check(
    '同源面板页面 200 且有入口脚本',
    page.status === 200 && /博弈推演 · 面板/.test(html) && /new URL\('app\.js', base\)/.test(html) && !/src="\.\/app\.js"/.test(html),
  );

  const script = await fetch(hostUrl + MOUNT_PATH + '/panel/app.js');
  check('面板脚本按前缀可达', script.status === 200 && /renderSetup/.test(await script.text()));

  const health = await fetch(hostUrl + MOUNT_PATH + '/api/health').then((r) => r.json());
  check('同源接口可用且通道回落 solver', health.ok === true && health.llm.engine === 'solver', JSON.stringify(health.llm));

  const answer = await commands.get('sim').handler({ agent: null, rawInput: '推演一次公共品治理 seed 11，4 轮' });
  check('/sim 命令入口跑通', answer.kind === 'success' && /governance/.test(answer.text), (answer.text || '').split(NL)[1] ?? answer.text);
  const runA = /推演完成：(.+)/.exec(answer.text)?.[1]?.trim();

  const autoAnswer = await commands.get('sim').handler({ agent: null, rawInput: '室友 AA 水电费怎么分 seed 5' });
  check('一句话落到自动骨架', /auto:aa-cost/.test(autoAnswer.text), (autoAnswer.text || '').split(NL)[1] ?? autoAnswer.text);

  const toolAnswer = await tools.get('gamesim_run').execute({ text: '供应商议价 seed 4' }, { agent: null });
  check('gamesim_run 工具入口跑通', /procurement/.test(toolAnswer.text), toolAnswer.text.split(NL)[1]);
  const runB = /推演完成：(.+)/.exec(toolAnswer.text)?.[1]?.trim();

  for (const [label, runId] of [['A', runA], ['B', runB]]) {
    const dir = join(workspace, '.game-sim', runId);
    const report = await readFile(join(dir, 'report.md'), 'utf8');
    const csv = await readFile(join(dir, 'summary.csv'), 'utf8');
    const trace = JSON.parse(await readFile(join(dir, 'trace.json'), 'utf8'));
    const lines = (await readFile(join(dir, 'trace.jsonl'), 'utf8')).trim().split(NL);
    check('产物齐全 ' + label,
      /## 每轮摘要/.test(report) && csv.startsWith('runId,round,roleId') && trace.events.length === lines.length && (await stat(join(dir, 'trace.jsonl'))).size > 200,
      runId + ' · ' + lines.length + ' 事件');
  }

  const created = await fetch(hostUrl + MOUNT_PATH + '/api/runs', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ scenarioId: 'architecture', seed: 3, channel: 'llm' }),
  });
  const createdBody = await created.json();
  check('同源 POST /api/runs 在无 Key 时降级并留 note',
    created.status === 202 && createdBody.channel === 'solver' && typeof createdBody.note === 'string',
    created.status + ' ' + JSON.stringify(createdBody));

  const rounds = await sseRounds(hostUrl + MOUNT_PATH + '/api/runs/' + createdBody.runId + '/stream', 3);
  check('同源 SSE 逐轮推送', rounds.length >= 3 && rounds[0].round === 1, rounds.length + ' 帧');

  const first = await fetch(hostUrl + MOUNT_PATH + '/api/runs/' + createdBody.runId + '/events?after=0').then((r) => r.json());
  const second = await fetch(hostUrl + MOUNT_PATH + '/api/runs/' + createdBody.runId + '/events?after=' + first.next).then((r) => r.json());
  check('增量游标只拉新事件',
    first.ok === true && first.events.length > 5 && second.events.length === 0 && first.done === true,
    'first=' + first.events.length + ' second=' + second.events.length);
} finally {
  await dispose();
  await new Promise((resolve) => setTimeout(resolve, 150));
  const gone = await fetch(hostUrl + MOUNT_PATH + '/api/health').then((r) => r.status, () => 0);
  check('卸载后路由消失', gone === 404, 'status=' + gone);
  const kept = await stat(join(workspace, '.game-sim'));
  check('卸载后工作区 .game-sim 保留', kept.isDirectory(), join(workspace, '.game-sim'));
  await web.close();
  await rm(workspace, { recursive: true, force: true });
}

const failed = results.filter((item) => !item.pass);
console.log('');
console.log('合计 ' + (results.length - failed.length) + '/' + results.length + ' 通过');
if (failed.length > 0) process.exitCode = 1;