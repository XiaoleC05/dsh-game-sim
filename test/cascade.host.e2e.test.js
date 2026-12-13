/**
 * 真实宿主接线的端到端验证：把插件装进 DSH 自己的 Cordis + WebServer 里，再用 HTTP 打一遍。
 * 单元测试里的假 webServer 证明不了「handler 会被当成函数调用」这类契约，这一层才能。
 * 需要本机有 DSH 源码检出；找不到就跳过，不影响 CI。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const CANDIDATES = [
  process.env.DSH_CHECKOUT,
  'D:/01_DevTools/deepseek-harness',
  'C:/Users/71408/.dsh/dsh-runtimes/dsh-primary-runtime',
].filter(Boolean);

function locate() {
  for (const root of CANDIDATES) {
    const cordis = join(root, 'vendor', 'cordis', 'lib', 'index.js');
    const webserver = join(root, 'packages', 'host', 'webserver', 'lib', 'index.js');
    if (existsSync(cordis) && existsSync(webserver)) return { cordis, webserver };
  }
  return null;
}

const found = locate();
const skip = found === null ? '本机没有 DSH 源码检出，跳过真实宿主验证' : false;

test('真实宿主：插件路由装进 DSH 的 WebServer 后全部 200', { skip }, async () => {
  const { Context } = await import(pathToFileURL(found.cordis).href);
  const { WebServer } = await import(pathToFileURL(found.webserver).href);
  const { createCascadeHostPlugin } = await import(new URL('../src/cascade/host.js', import.meta.url).href);

  const app = new Context();
  const warnings = [];
  app.logger = { warn: (error) => warnings.push(String(error?.message ?? error)), info: () => {}, error: () => {} };
  const fiber = await app.plugin(WebServer, { port: 0, host: '127.0.0.1' });
  const webServer = app.get('webServer');
  assert.ok(webServer, 'WebServer 服务应就绪');
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-e2e-'));
  const host = createCascadeHostPlugin(app, { workspace, channel: 'sim', route: true, panel: false });
  const dispose = await host.activate();
  try {
    const base = 'http://127.0.0.1:' + webServer.port;
    const expectations = [
      ['/cascade/panel-url', 'application/json'],
      ['/cascade/panel/', 'text/html'],
      ['/cascade/panel/app.js', 'text/javascript'],
      ['/cascade/panel/styles.css', 'text/css'],
      ['/cascade/api/bootstrap', 'application/json'],
    ];
    for (const [path, contentType] of expectations) {
      const response = await fetch(base + path);
      // 400 是 webserver 对「handler 抛异常」的兜底，503 是 auth 没放行，两者都意味着页签空白。
      assert.equal(response.status, 200, path + ' 应返回 200，实际 ' + response.status);
      assert.match(String(response.headers.get('content-type')), new RegExp(contentType), path + ' 的 content-type 不对');
      assert.ok((await response.text()).length > 0, path + ' 不该是空响应');
    }

    const payload = await (await fetch(base + '/cascade/panel-url')).json();
    assert.equal(payload.url, '/cascade/panel/');
    assert.equal(payload.sameOrigin, true);

    // ctx.inject 回调与直接查询会各调一次 mountPanel，重复注册会让 webserver 报 duplicate route。
    assert.deepEqual(warnings.filter((item) => item.includes('duplicate')), [], '不该出现重复注册警告');
  } finally {
    await dispose();
    // 只 stop() 关不掉监听端口，必须让 WebServer 插件所在的 fiber 卸载。
    await fiber.dispose();
  }
});
