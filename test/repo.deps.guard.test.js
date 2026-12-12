import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SRC = new URL('../src/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (name.endsWith('.js')) out.push(full);
  }
  return out;
}

const files = walk(SRC);
const slashed = (file) => file.split(String.fromCharCode(92)).join('/');
const under = (file, path) => slashed(file).includes('/src/' + path);
const text = (file) => readFileSync(file, 'utf8');

test('src 下只有协同推演一套代码', () => {
  const layers = new Set(files.map((file) => slashed(file).replace(/.*\/src\//, '').split('/')[0]));
  assert.deepEqual([...layers], ['cascade'], 'src 顶层应只剩 cascade');
});

test('cascade 的六个部分都在', () => {
  for (const path of [
    'cascade/shared',
    'cascade/gateway',
    'cascade/panel',
    'cascade/eval',
    'cascade/engine.js',
    'cascade/host.js',
  ]) {
    assert.ok(files.some((file) => under(file, path)), '缺少 ' + path);
  }
});

test('shared 层不反向依赖任何上层', () => {
  for (const file of files.filter((f) => under(f, 'cascade/shared'))) {
    const source = text(file);
    assert.equal(/from ['"]\.\.\/(gateway|panel|eval|engine|host)/.test(source), false, slashed(file) + ' 引用了上层');
  }
});

test('gateway 不依赖面板、引擎与宿主接线', () => {
  for (const file of files.filter((f) => under(f, 'cascade/gateway'))) {
    const source = text(file);
    assert.equal(/from ['"]\.\.\/(panel|host|engine)/.test(source), false, slashed(file) + ' 引用了上层');
    assert.equal(/from ['"]node:/.test(source), false, slashed(file) + ' 引入了 node:*');
  }
});

test('engine 可注入时钟，不直接依赖面板', () => {
  const source = text(join(SRC, 'cascade', 'engine.js'));
  assert.equal(/from ['"]\.\/panel/.test(source), false, 'engine 不该引用 panel');
  assert.ok(/options\.now/.test(source) || /options\.clock/.test(source), 'engine 的时钟必须可注入');
  assert.equal(/Math\.random\(/.test(source), false, 'engine 不该用真随机');
});

test('面板静态模块不引入 node:*', () => {
  const staticFiles = files.filter((file) => under(file, 'cascade/panel'))
    .filter((file) => !/\/(api|timeline|answer)\.js$/.test(slashed(file)));
  assert.ok(staticFiles.length >= 10, '面板静态模块数量异常：' + staticFiles.length);
  for (const file of staticFiles) {
    assert.equal(/from ['"]node:/.test(text(file)), false, slashed(file) + ' 引入了 node:*');
  }
});

test('仓库里不残留已删除模块的引用', () => {
  const stale = ['src/kernel', 'src/engine/', 'src/adapter', 'src/panel/', 'src/shared/', 'bin/gamesim', 'gamesim.js'];
  for (const file of files) {
    const source = text(file);
    for (const needle of stale) {
      assert.equal(source.includes(needle), false, slashed(file) + ' 仍引用 ' + needle);
    }
  }
});
