import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const KERNEL_DIR = new URL('../src/kernel/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (name.endsWith('.js')) out.push(full);
  }
  return out;
}

const files = walk(KERNEL_DIR);

test('kernel 不引用任何 I/O 或宿主模块', () => {
  const forbidden = /from ['"](node:fs|node:http|node:https|node:os|node:path|node:child_process|@deepseek-ai)/;
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    assert.equal(forbidden.test(text), false, file + ' 引入了禁止模块');
  }
});

test('kernel 不读时钟、不取真随机', () => {
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    assert.equal(/Date\.now\(|new Date\(|Math\.random\(/.test(text), false, file + ' 含非确定性调用');
  }
});

test('kernel 顶层导出不含异步函数', () => {
  const index = readFileSync(join(KERNEL_DIR, 'index.js'), 'utf8');
  assert.equal(/export async/.test(index), false);
});
