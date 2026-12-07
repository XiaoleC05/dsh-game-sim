// 真机探针：打一台正在运行的 DSH，验证面板是否真的同源挂载、SSE 是否真的出帧。
// 用法：node scripts/acceptance/live.mjs http://127.0.0.1:63026
const base = (process.argv[2] ?? 'http://127.0.0.1:5').replace(/\/+$/, '');
const results = [];
const ok = (name, detail) => { results.push(true); console.log('PASS ' + name + (detail ? ' — ' + detail : '')); };
const bad = (name, detail) => { results.push(false); console.log('FAIL ' + name + ' — ' + detail); };
const check = (name, condition, detail) => (condition ? ok(name, detail) : bad(name, detail));
const NL = String.fromCharCode(10);

const get = async (path, timeoutMs = 5000) => {
  const response = await fetch(base + path, { signal: AbortSignal.timeout(timeoutMs) });
  return { status: response.status, text: await response.text() };
};

try {
  const address = JSON.parse((await get('/gamesim/panel-url')).text);
  check('地址路由是同源新契约', address.sameOrigin === true && address.url === '/gamesim/panel', JSON.stringify(address));
} catch (error) {
  bad('地址路由可达', String(error && error.message ? error.message : error));
}

const page = await get('/gamesim/panel');
check('同源面板页面 200', page.status === 200 && /博弈推演 · 面板/.test(page.text), 'status=' + page.status + ' bytes=' + page.text.length);
check('页面引用了相对入口脚本', /src="\.\/app\.js"/.test(page.text));
const script = await get('/gamesim/panel/app.js');
check('面板脚本经真实 web server 可达', script.status === 200 && /renderSetup/.test(script.text), 'bytes=' + script.text.length);
const themed = await get('/gamesim/panel');
check('样式已接主题 token', /--dsw-alias-bg-base/.test(themed.text));

const health = JSON.parse((await get('/gamesim/api/health')).text);
check('接口同源可用', health.ok === true, JSON.stringify(health.llm));

const created = await fetch(base + '/gamesim/api/runs', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ scenarioId: 'governance', seed: 11, rounds: 3 }),
  signal: AbortSignal.timeout(5000),
});
const createdBody = await created.json();
check('POST 开一局', created.status === 202 && typeof createdBody.runId === 'string', createdBody.runId ?? JSON.stringify(createdBody));
const runId = createdBody.runId;

if (runId) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  const rounds = [];
  try {
    const response = await fetch(base + '/gamesim/api/runs/' + encodeURIComponent(runId) + '/stream', {
      signal: controller.signal,
      headers: { accept: 'text/event-stream' },
    });
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (rounds.length < 3) {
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
  check('真实 web server 上 SSE 出帧（不被缓冲）', rounds.length >= 1, rounds.length + ' 帧，首帧 round=' + (rounds[0]?.round ?? '-'));

  const cursor = JSON.parse((await get('/gamesim/api/runs/' + encodeURIComponent(runId) + '/events?after=0')).text);
  check('增量游标可用', cursor.ok === true && cursor.events.length > 3, 'events=' + cursor.events.length + ' done=' + cursor.done);
}

let leftovers = [];
for (let port = 57410; port <= 57470; port++) {
  try {
    await fetch('http://127.0.0.1:' + port + '/api/health', { signal: AbortSignal.timeout(120) });
    leftovers.push(port);
  } catch {
    // 连不上才是期望结果
  }
}
check('没有残留的独立面板端口', leftovers.length === 0, leftovers.length === 0 ? '57410–57470 全空' : leftovers.join(','));

const passed = results.filter(Boolean).length;
console.log('');
console.log('合计 ' + passed + '/' + results.length + ' 通过');
if (passed !== results.length) process.exitCode = 1;
