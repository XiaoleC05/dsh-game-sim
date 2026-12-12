// dsh-game-sim — DSH 插件入口（宿主半）。
// 只做转交：真正的接线在 src/cascade/host.js，方便单测用假 ctx 覆盖。
import { createCascadeHostPlugin, PLUGIN_NAME, VERSION } from './src/cascade/host.js';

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
 * 配置写成 cascade: false 可整体关掉，此时插件只占位不加载任何东西。
 * @param {object} ctx Cordis 上下文
 * @param {object} [config] Loader 行配置
 */
export function apply(ctx, config) {
  if (ctx === null || typeof ctx !== 'object') return undefined;
  const settings = config ?? {};
  const cascadeSettings = settings.cascade === false ? null : settings.cascade && typeof settings.cascade === 'object' ? settings.cascade : {};

  const disposes = [];
  if (cascadeSettings) {
    // 构造期与激活期抛错都不能冒到 Cordis，link 安装下会连累整个 profile。
    try {
      const plugin = createCascadeHostPlugin(ctx, {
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
      });
      plugin.activate().then((fn) => {
        if (typeof fn === 'function') disposes.push(fn);
      }).catch((error) => warn(ctx, 'cascade.activate.failed', error));
    } catch (error) {
      warn(ctx, 'cascade.construct.failed', error);
    }
  }

  if (typeof ctx.effect === 'function') {
    ctx.effect(
      () => () => {
        for (const dispose of disposes.splice(0)) {
          try {
            dispose();
          } catch (error) {
            warn(ctx, 'cascade.teardown.failed', error);
          }
        }
      },
      'cascade teardown',
    );
  }
  return undefined;
}
