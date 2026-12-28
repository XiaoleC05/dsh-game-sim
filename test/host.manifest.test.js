import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

const ROOT = process.cwd();
const read = (relative) => readFile(join(ROOT, relative), 'utf8');

test('client.js 是纯浏览器壳：零 node:*、零 src/ 依赖、仅可选接入宿主 Toast', async () => {
  const source = (await Promise.all(['client.js', 'client.runtime.js', 'client.views.js', 'client.rpc.js', 'client.center.js'].map(read))).join('\n');
  assert.doesNotMatch(source, /from\s+['"]node:/);
  assert.doesNotMatch(source, /from\s+['"][^'"]*src\//);
  assert.doesNotMatch(source, /from\s+['"]@deepseek-ai/);
  assert.deepEqual([...source.matchAll(/require\(['"](@deepseek-ai[^'"]+)['"]\)/g)].map((match) => match[1]), ['@deepseek-ai/dsh-client-ui-primitives']);
});

test('client.js 使用 0.4 冒号关联服务键 remote:models，不再保留旧点号键', async () => {
  const source = (await Promise.all(['client.js', 'client.runtime.js', 'client.views.js', 'client.rpc.js', 'client.center.js'].map(read))).join('\n');
  assert.match(source, /\['remote', 'remote:models'\]/, '可选注入必须使用关联服务键');
  assert.match(source, /service\('remote:models'\)/, '查找应优先使用关联服务键');
  assert.equal(source.includes("'remote.models'"), false, '旧点号关联键已移除');
});

test('client.js 挂到右侧栏单个页签并通过动态地址连面板', async () => {
  const source = (await Promise.all(['client.js', 'client.runtime.js', 'client.views.js', 'client.rpc.js', 'client.center.js'].map(read))).join('\n');
  assert.match(source, /sidebar\.panellist/, '图标槽必须是 sidebar.panellist');
  assert.match(source, /name: 'main'/, '内容槽必须是 main');
  assert.doesNotMatch(source, /sidebar\.right\.pane\.tab/, '旧槽位不存在，不许回退');
  assert.match(source, /slots\.inject/);
  assert.match(source, /slots\.register/);
  assert.match(source, /\/cascade\/panel-url/);
  assert.match(source, /iframe/);
  assert.equal(source.includes('/gamesim/'), false, '博弈推演已移除，不许残留');
  assert.match(source, /\/harness-settings/, '协作入口必须走 Harness owner RPC');
  assert.match(source, /connection\.rpc\.call/, '必须经连接服务调用 RPC');
  assert.equal(/fetch\(\s*['"]\/harness-settings/.test(source), false, '不许用 iframe 或 fetch 直连 Harness RPC');
  assert.match(source, /collaborationNavigation/, '提供 Workbench 导航服务');
  assert.match(source, /dshWorkbenchSummaries/, '可选注册 Workbench 摘要');
});

test('manifest：exports 只有协同推演，dsh 段声明 patch 与 web client', async () => {
  const pkg = JSON.parse(await read('package.json'));
  assert.equal(pkg.name, '@local/dsh-game-sim');
  assert.equal(pkg.exports['.'], './index.js');
  assert.equal(pkg.exports['./client'], './client.js');
  assert.equal(pkg.exports['./cascade'], './src/cascade/host.js');
  assert.equal(pkg.exports['./kernel'], undefined, './kernel 指向已删除的模块');
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml');
  assert.equal(pkg.dsh.client.platform, 'web');
  assert.deepEqual(pkg.dsh.client.inject, [
    '@deepseek-ai/dsh-client-ui-sidebar',
    '@deepseek-ai/dsh-client-ui-layout',
    '@deepseek-ai/dsh-client-connection',
    '@deepseek-ai/dsh-api-remotes',
  ]);
  assert.deepEqual(new Set(pkg.files), new Set([
    'index.js', 'client.js', 'client.*.js', 'cordis.patch.yml', 'bin/cascade.js', 'src/cascade',
    'locale/*.json', 'icon.svg', 'docs/API.md', 'docs/CASCADE.md', 'docs/CONFIG.md', 'CHANGELOG.md',
  ]));
  assert.equal(pkg.version, '0.12.0');
  assert.equal(pkg.engines.dsh, '^0.4.0-rc.1');
  for (const script of Object.keys(pkg.scripts)) {
    assert.equal(/gamesim|accept:(converge|artifacts|panel|llm|host|live)/.test(script), false, '残留脚本 ' + script);
  }
});

test('bundle patch 只插入一行 cascade，命名与包名一致', async () => {
  const patch = await read('cordis.patch.yml');
  assert.match(patch, /- insert:/);
  assert.match(patch, /id: cascade/);
  assert.match(patch, /name: '@local\/dsh-game-sim'/);
  assert.match(patch, /panel: true/);
  assert.equal(/id: gamesim/.test(patch), false, '博弈推演配置应已移除');
});

test('locale 有中英标题与描述，icon 是 SVG', async () => {
  const zh = JSON.parse(await read('locale/zh.json'));
  const en = JSON.parse(await read('locale/en.json'));
  assert.match(zh.meta.title, /多模型协作/);
  assert.match(en.meta.title, /collaboration/i);
  assert.ok(zh.meta.description.length > 20);
  assert.ok(en.meta.title.length > 3);
  assert.ok(en.meta.description.length > 20);
  const icon = await read('icon.svg');
  assert.match(icon, /^<svg /);
  assert.ok((await stat(join(ROOT, 'icon.svg'))).size < 256 * 1024);
});

test('host 入口只做转交，真正的接线在 src/cascade/host.js', async () => {
  const entry = await read('index.js');
  assert.match(entry, /export function apply\(ctx, config\)/);
  assert.match(entry, /createCascadeHostPlugin/);
  assert.match(entry, /ctx\.effect/);
  assert.doesNotMatch(entry, /from\s+['"]@deepseek-ai/);
  assert.equal(/dshHost|gamesim/.test(entry), false, '博弈推演入口应已移除');
});

test('入口两种配置写法都认，都不许读到未定义变量', async () => {
  const mod = await import(new URL('../index.js', import.meta.url).href + '?v=' + Date.now());
  const warnings = [];
  const seen = [];
  const ctx = {
    logger: { warn: (payload) => warnings.push(payload), info: () => {} },
    get: () => undefined,
    effect: () => {},
  };
  // 平铺配置是 patch 现在的写法；嵌套是旧写法；false 表示关闭。三者都不该抛错。
  assert.doesNotThrow(() => mod.apply(ctx, { workspace: 'W', channel: 'sim', panel: false, route: false }));
  assert.doesNotThrow(() => mod.apply(ctx, { cascade: { channel: 'sim', panel: false, route: false } }));
  assert.doesNotThrow(() => mod.apply(ctx, { cascade: false }));
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.deepEqual(warnings.map((item) => item.event), [], '入口不该产生构造或激活警告');
  assert.ok(Array.isArray(seen));
});
