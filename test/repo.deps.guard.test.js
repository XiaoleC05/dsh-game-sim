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
const inLayer = (file, layer) => file.split(String.fromCharCode(92)).join('/').includes('/src/' + layer + '/');
const text = (file) => readFileSync(file, 'utf8');

test('src 下至少覆盖了三层模块', () => {
  assert.ok(files.some((f) => inLayer(f, 'kernel')));
  assert.ok(files.some((f) => inLayer(f, 'engine')));
  assert.ok(files.some((f) => inLayer(f, 'adapter')));
});

test('engine 层不接触 node:*，也不 import adapter', () => {
  for (const file of files.filter((f) => inLayer(f, 'engine'))) {
    const source = text(file);
    assert.equal(/from ['\"]node:/.test(source), false, file + ' 引入了 node:*');
    assert.equal(/from ['\"]\.\.\/adapter/.test(source), false, file + ' 引用了 adapter');
    assert.equal(/from ['\"]\.\.\/panel/.test(source), false, file + ' 引用了 panel');
  }
});

test('kernel 层不引用 engine、adapter、node:*', () => {
  for (const file of files.filter((f) => inLayer(f, 'kernel'))) {
    const source = text(file);
    assert.equal(/from ['\"]node:/.test(source), false, file + ' 引入了 node:*');
    assert.equal(/from ['\"]\.\.\/(engine|adapter)/.test(source), false, file + ' 引用了上层模块');
  }
});

test('adapter 层不反向依赖 bin 或 panel', () => {
  for (const file of files.filter((f) => inLayer(f, 'adapter'))) {
    const source = text(file);
    assert.equal(/from ['\"]\.\.\/\.\.\/bin/.test(source), false, file + ' 引用了 bin');
    assert.equal(/from ['\"]\.\.\/panel/.test(source), false, file + ' 引用了 panel');
  }
});

test('engine 层不读时钟与真随机', () => {
  for (const file of files.filter((f) => inLayer(f, 'engine'))) {
    const source = text(file).replace(/\/\/.*$/gm, '');
    assert.equal(/new Date\(|Math\.random\(/.test(source), false, file + ' 含非确定性调用（时间应由 host.now 提供）');
  }
});

test('panel 静态模块不引用 node:*、adapter 或 engine', () => {
  for (const file of files.filter((f) => inLayer(f, 'panel'))) {
    const source = text(file);
    assert.equal(/from ['"]node:/.test(source), false, file + ' 引入了 node:*');
    assert.equal(/from ['"][^'"]*adapter/.test(source), false, file + ' 引用了 adapter');
    assert.equal(/from ['"][^'"]*engine/.test(source), false, file + ' 引用了 engine');
  }
});
