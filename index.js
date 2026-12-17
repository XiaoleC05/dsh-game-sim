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
 * 读出协同推演配置。
 * 两种写法都认：全部平铺在 plugin config 里，或者收在 cascade: 之下。
 * cascade: false 表示整体关闭。
 * @param {object} settings 插件行配置
 * @returns {object|null} 配置对象，关闭时为 null
 */
function cascadeConfig(settings) {
  const nested = settings.cascade;
  if (nested === false) return null;
  if (nested !== null && typeof nested === 'object') return nested;
  const { cascade: _ignored, ...flat } = settings;
  return flat;
}

/**
 * Cordis 插件入口。
 * 配置写成 cascade: false 可整体关掉，此时插件只占位不加载任何东西。
 * @param {object} ctx Cordis 上下文
 * @param {object} [config] Loader 行配置
 */
export function apply(ctx, config) {
  if (ctx === null || typeof ctx !== 'object') return undefined;
  const cascadeSettings = cascadeConfig(config ?? {});

  const disposes = [];
  if (cascadeSettings) {
    // 构造期与激活期抛错都不能冒到 Cordis，link 安装下会连累整个 profile。
    try {
      const plugin = createCascadeHostPlugin(ctx, {
        workspace: cascadeSettings.workspace || '',
        channel: cascadeSettings.channel ?? 'auto',
        allowSimFallback: cascadeSettings.allowSimFallback === true,
        defaultProvider: cascadeSettings.defaultProvider || '',
        relayBaseUrl: cascadeSettings.relayBaseUrl,
        relayApiKey: cascadeSettings.relayApiKey,
        anthropicBaseUrl: cascadeSettings.anthropicBaseUrl,
        anthropicApiKey: cascadeSettings.anthropicApiKey,
        tokenLimit: cascadeSettings.tokenLimit,
        nodeTimeoutMs: cascadeSettings.nodeTimeoutMs,
        panel: cascadeSettings.panel,
        requireAuth: cascadeSettings.requireAuth,
        verifyToken: cascadeSettings.verifyToken,
        panelPort: cascadeSettings.panelPort,
        standaloneGraceMs: cascadeSettings.standaloneGraceMs,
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
