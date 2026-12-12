import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const fakeReact = {
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  useEffect: () => {},
};

async function loadModule() {
  const loaded = [];
  globalThis.window = { __ModuleLoader__: { load: (mod) => loaded.push(mod) } };
  const href = pathToFileURL(join(process.cwd(), 'client.js')).href + '?v=' + Date.now();
  await import(href);
  delete globalThis.window;
  assert.equal(loaded.length, 1, 'client.js 必须调用一次 __ModuleLoader__.load');
  return loaded[0];
}

function applyModule(mod) {
  const slotNames = [];
  const registrations = [];
  const slots = {
    inject(name, factory) {
      slotNames.push(name);
      const result = factory();
      // main 槽用 generator 注册，其它用普通返回值
      if (result !== null && result !== undefined && typeof result.next === 'function') {
        for (const item of result) registrations.push(item);
      } else if (result !== undefined) {
        registrations.push(result);
      }
    },
    register(options, component) {
      return { options, component };
    },
  };
  const plugin = mod.factory((name) => {
    if (name === 'react') return fakeReact;
    throw new Error('意外的 require：' + name);
  });
  plugin.apply({ slots });
  return { plugin, slotNames, registrations };
}

test('模块 id 等于包名，浏览器按 id 才能解析', async () => {
  const mod = await loadModule();
  const pkg = JSON.parse(await (await import('node:fs/promises')).readFile(join(process.cwd(), 'package.json'), 'utf8'));
  assert.equal(mod.id, pkg.name, 'id 必须是 ' + pkg.name);
  assert.equal(typeof mod.factory, 'function');
});

test('apply 为两个页签各注册一对 sidebar.panellist 与 main', async () => {
  const mod = await loadModule();
  const { plugin, slotNames, registrations } = applyModule(mod);
  assert.deepEqual(slotNames, ['sidebar.panellist', 'main', 'sidebar.panellist', 'main']);
  assert.equal(plugin.inject[0], 'slots');
  const list = registrations.find((item) => item.options.name === 'sidebar.panellist');
  const main = registrations.find((item) => item.options.name === 'main');
  assert.ok(list, '缺少 sidebar.panellist 注册');
  assert.ok(main, '缺少 main 注册');
  assert.equal(list.options.id, 'gamesim');
  assert.equal(main.options.key, 'gamesim');
  const ids = registrations.filter((item) => item.options.name === 'sidebar.panellist').map((item) => item.options.id);
  assert.deepEqual(ids, ['gamesim', 'cascade'], '两个页签 id 与内容槽 key 一一对应');
  const cascadeIcon = registrations.filter((item) => item.options.name === 'sidebar.panellist')[1].component({});
  assert.equal(cascadeIcon.type, 'svg');
  assert.equal(typeof list.component, 'function');
  assert.equal(typeof main.component, 'function');
});

test('图标渲染成 svg，且 label 是可调用函数返回中文名', async () => {
  const mod = await loadModule();
  const { registrations } = applyModule(mod);
  const list = registrations.find((item) => item.options.name === 'sidebar.panellist');
  const icon = list.component({});
  assert.equal(icon.type, 'svg');
  assert.ok(icon.props.width > 0 && icon.props.height > 0);
  assert.equal(typeof list.options.label, 'function');
  assert.match(list.options.label(), /博弈推演/);
});

test('slots 缺失时不抛错（宿主没装 slots 服务也不能崩）', async () => {
  const mod = await loadModule();
  const plugin = mod.factory(() => fakeReact);
  assert.doesNotThrow(() => plugin.apply({ slots: undefined }));
  assert.doesNotThrow(() => plugin.apply({}));
});
