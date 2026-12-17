/**
 * 文档与代码一致性。过时的示例比没有示例更伤信任——这里把关键数字与接口表钉住。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { VERSION } from '../src/cascade/host.js';
import { EVAL_CASES } from '../src/cascade/eval/cases.js';

const ROOT = process.cwd();
const read = (relative) => readFile(join(ROOT, relative), 'utf8');

test('docs: 插件 VERSION 与 package.json 版本一致', async () => {
  const pkg = JSON.parse(await read('package.json'));
  assert.equal(VERSION, pkg.version, 'host.js 的 VERSION 必须与 package.json 一致');
  const readme = await read('README.md');
  assert.ok(readme.includes(pkg.version), 'README 的项目状态应写明当前版本');
});

test('docs: README 写的用例数与测试数与代码一致', async () => {
  const readme = await read('README.md');
  assert.ok(readme.includes(EVAL_CASES.length + ' 个用例'), 'README 用例数应为 ' + EVAL_CASES.length);

  const files = (await readdir(join(ROOT, 'test'))).filter((name) => name.endsWith('.test.js'));
  let count = 0;
  for (const name of files) {
    const source = await read('test/' + name);
    count += [...source.matchAll(/^test\(/gm)].length;
  }
  assert.ok(readme.includes(count + ' 项'), 'README 测试数应为 ' + count);
  const contributing = await read('CONTRIBUTING.md');
  assert.ok(contributing.includes(count + ' 项'), 'CONTRIBUTING 测试数应为 ' + count);
});

/** 把 api.js 里的路由判据抽成可读路径，参数统一成 :param。 */
function routesOf(source) {
  const routes = new Set();
  for (const match of source.matchAll(/path === '([^']+)'/g)) routes.add(match[1]);
  for (const match of source.matchAll(/path\.match\(\/\^(.+?)\$\/\)/g)) {
    routes.add(match[1].replace(/\\\//g, '/').replace(/\(\[\^\/\]\+\)/g, ':param'));
  }
  return [...routes].filter((path) => path.startsWith('/api/') || path === '/panel-url');
}

test('docs: API.md 覆盖 api.js 里的每一个接口', async () => {
  const api = await read('src/cascade/panel/api.js');
  const doc = (await read('docs/API.md')).replace(/:id|:roundId/g, ':param');
  const routes = routesOf(api);
  assert.ok(routes.length >= 19, '抽出的路由数量异常：' + routes.length);
  const missing = routes.filter((path) => !doc.includes(path));
  assert.deepEqual(missing, [], 'API.md 缺少这些接口：' + missing.join('、'));
});

test('docs: CONFIG.md 与 index.js 透传的配置项双向一致', async () => {
  const index = await read('index.js');
  const config = await read('docs/CONFIG.md');
  const keys = [...index.matchAll(/^\s{8}([a-zA-Z]+): cascadeSettings\./gm)].map((match) => match[1]);
  assert.ok(keys.length >= 12, '抽出的配置项数量异常：' + keys.length);
  const missing = keys.filter((key) => !config.includes('`' + key + '`'));
  assert.deepEqual(missing, [], 'CONFIG.md 缺少这些配置项：' + missing.join('、'));
  const table = config.slice(0, config.indexOf('## 环境变量'));
  const documented = [...table.matchAll(/^\| `([a-zA-Z]+)` \|/gm)].map((match) => match[1]);
  assert.ok(documented.length >= 14, 'CONFIG.md 配置表数量异常：' + documented.length);
  const notForwarded = documented.filter((key) => !keys.includes(key));
  assert.deepEqual(notForwarded, [], 'index.js 没有透传这些已文档化配置项：' + notForwarded.join('、'));
});

test('docs: README 的随包文档链接完整，仓库文档就位', async () => {
  const readme = await read('README.md');
  const links = new Set([...readme.matchAll(/\]\(([^):#]+\.md)\)/g)].map((match) => match[1]));
  for (const file of ['docs/CASCADE.md', 'docs/API.md', 'docs/CONFIG.md', 'CHANGELOG.md']) {
    assert.ok(links.has(file), 'README 缺少随包文档链接：' + file);
  }
  for (const link of links) {
    const text = await read(link).catch(() => null);
    assert.ok(text !== null, 'README 链接的文档不存在：' + link);
  }
  for (const file of ['CONTRIBUTING.md', 'CODE_OF_CONDUCT.md', 'ROADMAP.md', 'CHANGELOG.md', 'docs/API.md', 'docs/CONFIG.md']) {
    assert.ok((await read(file)).length > 200, file + ' 内容过短或缺失');
  }
});

test('docs: 已修掉的限制不再出现在已知限制里', async () => {
  const cascade = await read('docs/CASCADE.md');
  const limits = cascade.slice(cascade.indexOf('## 已知限制'));
  assert.ok(limits.length > 100, '应保留已知限制段');
  // 这几条已在 0.9.0 修掉，不该继续声明。
  assert.doesNotMatch(limits, /16 个用例/);
  assert.doesNotMatch(limits, /无法从 `seq` 1 实时流式/);
  assert.doesNotMatch(limits, /不支持在模型调用中途打断续跑.*不支持中止/);
  assert.match(limits, /sim/);
  assert.match(limits, /真实模型重跑/);
  const readme = await read('README.md');
  assert.doesNotMatch(readme, /127 个/);
  assert.doesNotMatch(readme, /16 个用例/);
});

test('docs: 产物路径与 roundId 格式与 store 实际行为一致', async () => {
  const store = await read('src/cascade/store.js');
  const cascade = await read('docs/CASCADE.md');
  const config = await read('docs/CONFIG.md');
  // store 的 roundDir 是 tasks/<id>/rounds/<roundId>
  assert.match(store, /'rounds'/);
  for (const doc of [cascade, config]) {
    assert.match(doc, /rounds\/<roundId>/, '落盘路径必须带 rounds 层');
    assert.match(doc, /task-.*-r1-/, 'roundId 格式要写实际形状');
  }
  assert.doesNotMatch(cascade, /形如 `r1`、`r2`/);
});
test('docs: README 写明六个协作入口、iframe hash 与可选服务', async () => {
  const readme = await read('README.md');
  for (const label of ['同题对比', '智能分工', '接力复核', '协同推演', '模型评测', '历史']) {
    assert.ok(readme.includes(label), 'README 缺少协作入口：' + label);
  }
  for (const hash of ['#/setup', '#/eval', '#/history']) {
    assert.ok(readme.includes(hash), 'README 缺少 iframe 定位：' + hash);
  }
  assert.match(readme, /overview\.tasks/);
  assert.match(readme, /collaborationNavigation/);
  assert.match(readme, /dshWorkbenchSummaries/);
  const cascade = await read('docs/CASCADE.md');
  assert.match(cascade, /多模型协作/);
  assert.match(cascade, /#\/setup/);
  assert.match(readme, /cascade-list/);
  assert.match(readme, /cascade-show/);
  assert.match(cascade, /cascade-list/);
  assert.match(cascade, /cascade-show/);
  assert.equal(readme.includes('cascade.list'), false, '命令名不能含点');
  assert.equal(cascade.includes('cascade.list'), false, '命令名不能含点');
});
