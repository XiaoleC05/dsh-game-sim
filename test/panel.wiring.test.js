import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const BASE = fileURLToPath(new URL('../src/panel/', import.meta.url));
const MODULES = [
  'app.js',
  'api.js',
  'dom.js',
  'store.js',
  'views/setup.js',
  'views/history.js',
  'views/live.js',
  'views/replay.js',
  'charts/convergence.js',
  'charts/payoffBars.js',
];

function exportsOf(text) {
  const names = new Set();
  for (const match of text.matchAll(/export\s+(?:async\s+)?(?:function|const|let|class)\s+([A-Za-z_$][\w$]*)/g)) names.add(match[1]);
  for (const match of text.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const part of match[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop();
      if (name) names.add(name.trim());
    }
  }
  return names;
}

function importsOf(text) {
  const found = [];
  for (const match of text.matchAll(/import\s+(?:\*\s+as\s+[\w$]+|\{([^}]*)\})\s+from\s+'([^']+)'/g)) {
    const specifier = match[2];
    if (!specifier.startsWith('./') && !specifier.startsWith('../')) continue;
    const names = (match[1] ?? '')
      .split(',')
      .map((part) => part.trim().split(/\s+as\s+/)[0].trim())
      .filter(Boolean);
    found.push({ specifier, names });
  }
  return found;
}

test('面板模块的相对导入都能解析到真实导出', async () => {
  for (const module of MODULES) {
    const file = join(BASE, module);
    const text = await readFile(file, 'utf8');
    for (const dependency of importsOf(text)) {
      const target = resolve(dirname(file), dependency.specifier);
      const targetText = await readFile(target, 'utf8').catch(() => {
        throw new Error(module + ' 导入了不存在的模块 ' + dependency.specifier);
      });
      const exported = exportsOf(targetText);
      for (const name of dependency.names) {
        assert.ok(exported.has(name), module + ' 从 ' + dependency.specifier + ' 导入的 ' + name + ' 没有导出');
      }
    }
  }
});

test('index.html 挂载的脚本路径存在', async () => {
  const html = await readFile(join(BASE, 'index.html'), 'utf8');
  // 同源挂载路径没有结尾斜杠，入口必须是自算基址的动态 import。
  assert.match(html, /new URL\('app\.js', base\)/, 'index.html 必须自算基址再 import 入口');
  assert.doesNotMatch(html, /src="\.\/app\.js"/, '相对 src 在 /gamesim/panel 下会解析错');
  const relative = 'app.js';
  const text = await readFile(join(BASE, relative), 'utf8');
  assert.match(text, /renderSetup/);
});

test('面板模块不导入 adapter 与 kernel 内部实现', async () => {
  for (const module of MODULES) {
    const text = await readFile(join(BASE, module), 'utf8');
    assert.ok(!/from '\.[^']*(adapter|kernel|engine)\//.test(text), module + ' 越层导入');
  }
});