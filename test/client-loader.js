import assert from 'node:assert/strict';

export async function loadClientRegistration() {
  const entries = new Map();
  const previous = globalThis.window;
  const cacheKey = '?test=' + Math.random();
  globalThis.window = { __ModuleLoader__: { load(registration) {
    const name = registration.chunk ?? 'client.js';
    assert.match(name, /^client(?:\.[\w.-]+)?\.js$/u);
    assert.equal(registration.id, '@local/dsh-game-sim');
    assert.ok(!entries.has(name), '重复注册 ' + name);
    entries.set(name, registration);
  } } };
  try {
    async function load(name) {
      if (entries.has(name)) return;
      await import(new URL('../' + name + cacheKey, import.meta.url));
      const registered = entries.get(name);
      assert.ok(registered, '缺少注册 ' + name);
      for (const dependency of registered.deps ?? []) {
        assert.match(dependency, /^\.\/client\.[\w.-]+\.js$/u);
        await load(dependency.slice(2));
      }
    }
    await load('client.js');
  } finally {
    globalThis.window = previous;
  }

  function factory(requireExternal) {
    const cache = new Map();
    function materialize(name) {
      if (cache.has(name)) return cache.get(name);
      const module = entries.get(name);
      const value = module.factory((request) => {
        if (!request.startsWith('./')) return requireExternal(request);
        assert.ok(module.deps?.includes(request), name + ' 没有声明依赖 ' + request);
        return materialize(request.slice(2));
      });
      cache.set(name, value);
      return value;
    }
    return materialize('client.js');
  }

  return { ...entries.get('client.js'), factory, chunks: [...entries.values()].filter((mod) => mod.chunk) };
}
