/**
 * 跨层契约的类型说明。运行时零开销（只做导入时的形状自检），不产生代码。
 *
 * @typedef {Object} SimEvent 标准事件信封，trace.jsonl 的一行就是它
 * @property {number} seq        从 1 递增，全局唯一
 * @property {number} ts         毫秒时间戳，由 HostPort.now 提供
 * @property {string} runId
 * @property {number} round      所属轮次，run.start 为 0
 * @property {string} type       EVENT 常量之一
 * @property {Object} payload    按 type 各自的字段
 *
 * @typedef {Object} HostPort 引擎唯一可用的外部能力
 * @property {() => number} now                    取时间戳
 * @property {(line: string) => void} log          人类可读日志
 * @property {ArtifactPort} artifacts              产物读写
 * @property {LlmPort} [llm]                       模型通道，M4 使用
 *
 * @typedef {Object} ArtifactPort
 * @property {(runId: string, event: SimEvent) => Promise<void>} appendEvent   追加一行到 trace.jsonl
 * @property {(runId: string, trace: Object) => Promise<string>} writeSnapshot  原子写 trace.json
 * @property {(runId: string, text: string) => Promise<string>} writeReport
 * @property {(runId: string, text: string) => Promise<string>} writeCsv
 * @property {(runId: string) => Promise<Object|null>} readTrace               缺失或损坏时自动重建
 *
 * @typedef {Object} LlmPort
 * @property {(options: Object) => AsyncIterable<Object>} stream
 *
 * @typedef {Object} SimState 引擎侧的可序列化状态
 * @property {number} round
 * @property {Record<string, string>} strategies
 * @property {Record<string, number>} payoffs
 * @property {Record<string, number>} utilities
 * @property {number|null} firstEquilibriumRound
 * @property {boolean} terminated
 *
 * @typedef {Object} InterventionAction
 * @property {'pause'|'resume'|'setGoal'|'injectEvent'} type
 * @property {string} [roleId]
 * @property {string} [goal]
 * @property {string} [path]    injectEvent 的字段路径，如 payoff.data.subsidy
 * @property {*} [value]
 *
 * @typedef {Object} InterventionDiff
 * @property {string} type
 * @property {number} round     生效轮次
 * @property {{path: string, before: *, after: *}[]} changes
 * @property {string} note      人类可读说明，含"本通道不生效"这类实情
 */

export const CONTRACTS = Object.freeze({ version: 1 });
