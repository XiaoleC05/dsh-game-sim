// dsh-game-sim — DSH 插件入口（宿主半）。
// 只做转交：真正的接线在 src/adapter/dshHost.js，方便单测用假 ctx 覆盖。
import { createHostPlugin, PLUGIN_NAME, VERSION } from './src/adapter/dshHost.js';

export const name = PLUGIN_NAME;
export const inject = [];
export { VERSION };

/**
 * Cordis 插件入口。
 * @param {object} ctx Cordis 上下文
 * @param {object} [config] Loader 行配置（workspace / channel / panel / model / maxRounds）
 */
export function apply(ctx, config) {
  if (ctx === null || typeof ctx !== 'object') return undefined;
  const plugin = createHostPlugin(ctx, config ?? {});
  let dispose = null;
  const ready = plugin.activate().then((fn) => {
    dispose = fn;
    return fn;
  });
  ready.catch((error) => {
    try {
      ctx.logger?.warn?.({ event: 'gamesim.activate.failed', message: String(error && error.message ? error.message : error) });
    } catch {
      // 日志不可用就算了
    }
  });
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => {
      try {
        dispose?.();
      } catch {
        // 卸载清理失败忽略
      }
    }, 'gamesim teardown');
  }
  return undefined;
}
