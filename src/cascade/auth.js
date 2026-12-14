/**
 * 轻量权限与任务空间管理。
 * 母平台统一令牌校验留成可替换钩子：verifier(token) → { userId, name } | null。
 * 没接母平台时走本地模拟鉴权（请求头 x-cascade-user），四个场景与评测照常跑。
 */
import { ERRORS, SPACE } from './shared/constants.js';

export const LOCAL_USER = Object.freeze({ id: 'local', name: '本机用户', local: true });

/** 母平台令牌校验约定：返回值必须是 { userId, name }，不认识就返回 null。 */
export function createTokenVerifier(options = {}) {
  const registrar = [];
  const verifier = {
    register(fn) {
      if (typeof fn !== 'function') return () => {};
      registrar.push(fn);
      return () => {
        const index = registrar.indexOf(fn);
        if (index >= 0) registrar.splice(index, 1);
      };
    },
    /** @param {string} token */
    async verify(token) {
      const text = String(token ?? '').trim();
      if (!text) return null;
      for (const fn of registrar) {
        try {
          const hit = await fn(text);
          if (hit && hit.userId) return { userId: String(hit.userId), name: String(hit.name ?? hit.userId), external: true };
        } catch {
          // 单个校验器抛错不影响其他校验器，也不放行
        }
      }
      return null;
    },
    get size() {
      return registrar.length;
    },
  };
  if (typeof options.verifier === 'function') verifier.register(options.verifier);
  return verifier;
}

function headerValue(headers, name) {
  if (!headers || typeof headers !== 'object') return null;
  const direct = headers[name];
  if (typeof direct === 'string') return direct;
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) {
      const value = headers[key];
      return Array.isArray(value) ? value[0] : typeof value === 'string' ? value : null;
    }
  }
  return null;
}

/**
 * 把一次 HTTP 请求解析成会话。
 * 未接鉴权时没有令牌就是本地用户；一旦注册了真校验器或显式 requireAuth，
 * 自报身份头一律不再放行——否则换个头就能冒充任务所有者。
 * @param {{ headers?: object }} req
 */
export async function resolveSession(req, options = {}) {
  const verifier = options.verifier;
  const token = headerValue(req?.headers, 'x-cascade-token') ?? headerValue(req?.headers, 'authorization')?.replace(/^Bearer\s+/i, '');
  if (token && verifier) {
    const hit = await verifier.verify(token);
    if (!hit) return { ok: false, status: 401, message: '令牌无效或已失效' };
    return { ok: true, session: { id: hit.userId, name: hit.name, external: true } };
  }
  const strict = Boolean(options.requireAuth) || (verifier && Number(verifier.size) > 0);
  if (strict) {
    return {
      ok: false,
      status: 401,
      message: token ? '令牌无效或已失效' : '需要有效令牌：本实例已开启鉴权，不接受自报身份',
    };
  }
  const named = headerValue(req?.headers, 'x-cascade-user');
  if (named) return { ok: true, session: { id: String(named).slice(0, 40), name: String(named).slice(0, 40), local: true } };
  return { ok: true, session: { ...LOCAL_USER } };
}

/** 任务所有者之外的访问者一律只读。 */
export function isOwner(session, task) {
  return Boolean(session && task && task.owner && session.id === task.owner.id);
}

export function canRead(session, task) {
  if (!session || !task) return false;
  if (isOwner(session, task)) return true;
  if (task.space === SPACE.PUBLIC) return true;
  const shared = Array.isArray(task.sharedWith) ? task.sharedWith : [];
  return shared.includes(session.id);
}

export function canWrite(session, task) {
  return isOwner(session, task);
}

export function canExport(session, task) {
  // 公共空间的报告任何可读者都能导出；私有空间仍限所有者与授权者。
  return canRead(session, task);
}

/**
 * 读前检查，抛错带上状态码，便于面板直接回 403/404。
 */
export function assertRead(session, task) {
  if (!task) {
    const error = new Error(ERRORS.UNKNOWN_TASK);
    error.status = 404;
    throw error;
  }
  if (!canRead(session, task)) {
    const error = new Error(ERRORS.FORBIDDEN_SPACE);
    error.status = 403;
    throw error;
  }
}

export function assertWrite(session, task) {
  assertRead(session, task);
  if (!canWrite(session, task)) {
    const error = new Error('只有任务所有者可以修改');
    error.status = 403;
    throw error;
  }
}

/** 删除任务、改空间、改共享名单：比写更重，同样只给所有者，且错误文案要说清动作。 */
export function assertManage(session, task, action = '管理该任务') {
  assertRead(session, task);
  if (!canWrite(session, task)) {
    const error = new Error('只有任务所有者可以' + action);
    error.status = 403;
    throw error;
  }
}

/** 审计留痕：任务创建、空间变更、流水线启动、人工分叉、报告导出都要落一条。 */
export async function auditEvent(store, action, payload = {}) {
  if (!store || typeof store.audit !== 'function') return null;
  try {
    return await store.audit({ action, ...payload });
  } catch {
    return null;
  }
}
