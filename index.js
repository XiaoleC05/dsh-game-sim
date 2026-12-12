// dsh-game-sim — DSH 插件入口（宿主半）。
// 只做转交：真正的接线在 src/adapter/dshHost.js 与 src/cascade/host.js，方便单测用假 ctx 覆盖。
import { createHostPlugin, PLUGIN_NAME, VERSION } from './src/adapter/dshHost.js';
import { createCascadeHostPlugin } from './src/cascade/host.js';

export const name = PLUGIN_NAME;
export const inject = [];
export { VERSION };

function warn(ctx, event, error) {
  try {
    ctx.logger?.warn?.({ event, message: String(error && error.message ? error.message : error) });
  } catch {
    // 日志不可用就算了
  }
}

/**
 * Cordis 插件入口。
 * 博弈推演与协同推演各一套接线；cascade 配 false 就只装博弈推演。
 * @param {object} ctx Cordis 上下文
 * @param {object} [config] Loader 行配置
 */
export function apply(ctx, config) {
  if (ctx === null || typeof ctx !== 'object') return undefined;
  const settings = config ?? {};
  const cascadeSettings = settings.cascade === false ? null : settings.cascade && typeof settings.cascade === 'object' ? settings.cascade : {};
  const plugins = [createHostPlugin(ctx, settings)];
  if (cascadeSettings) {
    // 构造期抛错不能冒到 Cordis，否则整个 profile 的插件组合都会挂掉。
    try {
      plugins.push(
        createCascadeHostPlugin(ctx, {
          workspace: cascadeSettings.workspace || settings.workspace,
          channel: cascadeSettings.channel ?? 'auto',
          defaultProvider: cascadeSettings.defaultProvider || '',
          relayBaseUrl: cascadeSettings.relayBaseUrl,
          relayApiKey: cascadeSettings.relayApiKey,
          tokenLimit: cascadeSettings.tokenLimit,
          nodeTimeoutMs: cascadeSettings.nodeTimeoutMs,
          panel: cascadeSettings.panel,
          panelPort: cascadeSettings.panelPort,
          route: cascadeSettings.route,
          storageRoot: cascadeSettings.storageRoot,
        }),
      );
    } catch (error) {
      warn(ctx, 'cascade.construct.failed', error);
    }
  }

  const disposes = [];
  for (const plugin of plugins) {
    const ready = plugin.activate().then((fn) => {
      if (typeof fn === 'function') disposes.push(fn);
      return fn;
    });
    ready.catch((error) => warn(ctx, 'gamesim.activate.failed', error));
  }

  if (typeof ctx.effect === 'function') {
    ctx.effect(
      () => () => {
        for (const dispose of disposes.splice(0)) {
          try {
            dispose();
          } catch (error) {
            warn(ctx, 'gamesim.teardown.failed', error);
          }
        }
      },
      'gamesim teardown',
    );
  }
  return undefined;
}
