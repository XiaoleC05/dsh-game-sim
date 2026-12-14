/**
 * 级联推演的全局常量：状态、角色、事件、限额、用户文案。
 * 所有跨层字符串只从这里取，避免面板、引擎、报告各写一份。
 */

export const SCHEMA_VERSION = 2;

/** 队列角色。M1 提案，中间审查，最后裁决 —— 由在队列里的位置决定，不由配置写死。 */
export const NODE_ROLE = Object.freeze({
  PROPOSER: 'proposer',
  REVIEWER: 'reviewer',
  JUDGE: 'judge',
});

/** 节点状态。skipped 必须可见，不能折叠成"没跑"。 */
export const NODE_STATUS = Object.freeze({
  IDLE: 'idle',
  PENDING: 'pending',
  RUNNING: 'running',
  PASS: 'pass',
  DISAGREE: 'disagree',
  SKIPPED: 'skipped',
  FAILED: 'failed',
});

export const TERMINAL_NODE = Object.freeze([
  NODE_STATUS.PASS,
  NODE_STATUS.DISAGREE,
  NODE_STATUS.SKIPPED,
  NODE_STATUS.FAILED,
]);

/** 信封 status 只认这两个词。格式失败不在这里，它属于解析结果而非业务状态。 */
export const VERDICT = Object.freeze({ PASS: 'PASS', DISAGREE: 'DISAGREE' });

export const TASK_STATUS = Object.freeze({
  DRAFT: 'draft',
  RUNNING: 'running',
  PAUSED: 'paused',
  DONE: 'done',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
});

export const SPACE = Object.freeze({ PRIVATE: 'private', PUBLIC: 'public' });

/** 异议在终稿里的处理结果。open 表示没被回应，要进未闭环清单。 */
export const DECISION = Object.freeze({
  ACCEPTED: 'accepted',
  REJECTED: 'rejected',
  OPEN: 'open',
});

export const EVENT = Object.freeze({
  TASK_CREATED: 'task.created',
  ROUND_START: 'round.start',
  NODE_START: 'node.start',
  NODE_RETRY: 'node.retry',
  NODE_ENVELOPE: 'node.envelope',
  NODE_FAILED: 'node.failed',
  NODE_SKIPPED: 'node.skipped',
  EARLY_STOP: 'pipeline.earlyStop',
  JUDGE_ENTER: 'pipeline.judge',
  RERUN: 'pipeline.rerun',
  COMPOSE: 'compose.start',
  COMPOSED: 'compose.done',
  ROUND_END: 'round.end',
  ROUND_SPAWNED: 'round.spawned',
  BUDGET_TRUNCATED: 'budget.truncated',
  FORKED: 'round.forked',
  ERROR: 'error',
});

export const LIMITS = Object.freeze({
  MIN_QUEUE: 3,
  MAX_QUEUE: 5,
  /** 节点自首次请求起算的等待上限，任务书硬性 60 秒。 */
  NODE_TIMEOUT_MS: 60_000,
  /** 自动整链重跑次数上限；用户分叉不计入。 */
  MAX_RERUN: 1,
  /** 终稿补写缺失异议回应的次数上限。 */
  MAX_FIX_PASS: 1,
  MIN_RISKS: 1,
  MAX_RISKS: 2,
  DEFAULT_TOKEN_LIMIT: 120_000,
  DEFAULT_RATE_LIMIT_BACKOFF_MS: Object.freeze([500, 1_000, 2_000, 4_000]),
  MAX_EVIDENCE_ROWS: 400,
});

export const ERRORS = Object.freeze({
  UNKNOWN_TASK: '找不到该任务',
  UNKNOWN_ROUND: '找不到该轨迹',
  UNKNOWN_SCENARIO: '未知场景',
  UNKNOWN_SKILL: '未知 Review Skill',
  QUEUE_TOO_SHORT: '队列至少 3 个节点',
  QUEUE_TOO_LONG: '队列最多 5 个节点',
  QUEUE_DUPLICATE: '队列里出现重复 model_id（备选模型也计入校验）',
  QUEUE_EMPTY_MODEL: '队列里有节点没绑模型',
  TASK_RUNNING: '该任务正在跑，先等这一轮结束',
  NODE_TIMEOUT: '节点超时（60 秒）',
  NODE_FORMAT: '输出无法解析成信封，已按格式失败处理，不计为 PASS',
  NODE_RATE_LIMITED: '中转站限流，退避后仍失败',
  NODE_CANCELLED: '用户中止了本次推演',
  BUDGET_EXCEEDED: 'Token 已达任务警戒线，后续节点不再启动',
  NO_CHANNEL: '没有可用的模型通道',
  BLIND_LEAK: '送审材料里出现了前序模型标识',
  FORBIDDEN_SPACE: '无权访问该讨论空间',
});

/** 界面与报告共用的中文标签，避免两处各写一套。 */
export const LABELS = Object.freeze({
  earlyStop: '审查链全部 PASS，在 MN-1 早停',
  judgeEntered: '审查链出现 DISAGREE，进入 MN 裁决',
  rerun: 'MN 打回，整链重跑',
  rerunLimit: '已达重跑上限，强制定稿',
  truncated: '预算截断，已完成节点进入合成',
  failed: '节点失败，流水线已暂停',
  noEvidence: '本局没有异议，分歧闭环率不适用',
  notExecuted: '该节点未执行',
});

export const METRIC_KEYS = Object.freeze(['passRate', 'disagreeRate', 'closureRate', 'savedTokenRate']);
