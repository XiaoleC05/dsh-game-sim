/**
 * 模型标识：`provider/model` 一行字符串表达一条真实路由。
 *
 * 为什么不拆成两个字段：队列项、轨迹、面板、报告里到处都在传 modelId，
 * 拆字段要动全部数据结构与已落盘任务。放在一个字符串里，只有真正发请求的
 * 那一层（dsh 通道）需要拆开它。
 *
 * 歧义处理：provider 路由名不含 `/`，但模型 id 可能含（例如
 * `deepseek-ai/DeepSeek-V4.1-Flash`）。因此只有在斜杠前缀确实是已知 provider
 * 时才当路由拆，否则整串都是模型名。
 */

/** 拼成 `provider/model`；没有 provider 时原样返回模型名。 */
export function modelRef(provider, model) {
  const name = String(model ?? '').trim();
  const route = String(provider ?? '').trim();
  if (!route) return name;
  if (!name) return route;
  return route + '/' + name;
}

/**
 * 拆出 provider 与模型名。
 * @param {string} ref 可能是 `provider/model`，也可能只是模型名
 * @param {{ providers?: Iterable<string>, defaultProvider?: string }} [options]
 * @returns {{ provider: string, model: string, routed: boolean }}
 */
export function splitModelRef(ref, options = {}) {
  const text = String(ref ?? '').trim();
  const route = String(options.defaultProvider ?? '').trim();
  if (!text) return { provider: route, model: '', routed: false };
  const slash = text.indexOf('/');
  if (slash <= 0 || slash === text.length - 1) return { provider: route, model: text, routed: false };
  const head = text.slice(0, slash);
  const known = options.providers;
  const isRoute = known
    ? [...known].some((name) => String(name) === head)
    : false;
  if (!isRoute) return { provider: route, model: text, routed: false };
  return { provider: head, model: text.slice(slash + 1), routed: true };
}

/** 判重用的键：路由存在时区分大小写敏感的原串，避免 `a/b` 与 `a/B` 互顶。 */
export function modelKey(ref) {
  return String(ref ?? '').trim();
}

/** 展示用名字：去掉 provider 前缀，留模型名。 */
export function modelName(ref) {
  const text = String(ref ?? '').trim();
  const slash = text.indexOf('/');
  return slash > 0 && slash < text.length - 1 ? text.slice(slash + 1) : text;
}

/** 展示用路由名：没有前缀时给空串，界面据此决定要不要显示。 */
export function modelRoute(ref) {
  const text = String(ref ?? '').trim();
  const slash = text.indexOf('/');
  return slash > 0 && slash < text.length - 1 ? text.slice(0, slash) : '';
}
