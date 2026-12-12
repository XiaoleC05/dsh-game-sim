/**
 * 级联推演跨层契约。运行时零开销，只做形状说明。
 *
 * @typedef {'proposer'|'reviewer'|'judge'} NodeRole
 * @typedef {'idle'|'pending'|'running'|'pass'|'disagree'|'skipped'|'failed'} NodeStatus
 * @typedef {'draft'|'running'|'paused'|'done'|'failed'} TaskStatus
 * @typedef {'private'|'public'} Space
 *
 * @typedef {Object} QueueNode 队列里的一格
 * @property {string} nodeId    M1、M2…；由位置生成，用户改顺序时重排
 * @property {string} modelId   主模型
 * @property {string} [fallbackModelId] 备选模型，占唯一性名额
 * @property {NodeRole} role
 *
 * @typedef {Object} SkillReview Review Skill 实体
 * @property {string} id
 * @property {string} name
 * @property {string} scenarioId        绑定的演示场景
 * @property {string} description
 * @property {string[]} standards       三条硬性标准
 * @property {string[]} dimensions      审查维度
 * @property {{ minRisks: number, maxRisks: number, disagreeWhen: string }} thresholds
 * @property {string} instruction       送进审查节点的技能正文（可被任务覆盖）
 * @property {number} defaultQueueLength
 * @property {string} sampleQuestion
 * @property {string[]} sampleConstraints
 *
 * @typedef {Object} SkillOverride 任务级覆盖，预设原文保持不变
 * @property {string} [instruction]
 * @property {string[]} [dimensions]
 * @property {{ minRisks?: number, maxRisks?: number, disagreeWhen?: string }} [thresholds]
 * @property {string} [prompt]
 *
 * @typedef {Object} EvidenceIssue 一条异议
 * @property {string} id
 * @property {string} nodeId          提出它的节点
 * @property {string} target          针对的方案要点
 * @property {string} suggestion      修改建议
 * @property {'accepted'|'rejected'|'open'} decision
 * @property {string} [reason]        采纳或驳回理由
 * @property {string} [answerSpan]    终稿里回应它的片段
 * @property {number} [fixPass]       第几次补写才回应的
 *
 * @typedef {Object} Envelope 内部 JSON 信封
 * @property {'PASS'|'DISAGREE'} status
 * @property {{ target: string, suggestion: string }[]} issues
 * @property {string} body            自然语言正文
 * @property {'rerun'|'final'} [action] 仅 MN 使用
 *
 * @typedef {Object} NodeRun 一个节点的一次执行记录
 * @property {string} nodeId
 * @property {NodeRole} role
 * @property {string} modelId
 * @property {string} [usedModelId]   实际出结果的模型（备选时为备选）
 * @property {NodeStatus} status
 * @property {string} prompt          实际发送的完整提示
 * @property {string} raw             模型原始响应
 * @property {string} cleaned         清洗去 think 与围栏后的文本
 * @property {Envelope|null} envelope
 * @property {{ input: number, output: number, total: number }} tokens
 * @property {number} latencyMs
 * @property {{ attempt: number, modelId: string, httpStatus: number|null, error: string|null, ms: number }[]} attempts
 * @property {string} [failure]
 *
 * @typedef {Object} RoundRun 一条轨迹
 * @property {string} roundId
 * @property {string} taskId
 * @property {number} index            第几轮整链（1 或 2）
 * @property {string|null} parentRoundId
 * @property {string|null} forkFromNode
 * @property {{ path: string, before: *, after: * }[]} forkChanges
 * @property {NodeRun[]} nodes
 * @property {boolean} earlyStop
 * @property {boolean} judgeEntered
 * @property {string[]} skipped
 * @property {{ usedTokens: number, limit: number, truncated: boolean, savedTokens: number }} budget
 * @property {{ body: string, source: string, judgeNodeId: string|null }} final
 * @property {{ issues: EvidenceIssue[], closure: { responded: number, total: number, rate: number|null }, fixPasses: number }} evidence
 * @property {Object} diffs
 * @property {Object} metrics
 * @property {string} createdAt
 * @property {string} status
 *
 * @typedef {Object} Task 评审任务
 * @property {string} id
 * @property {string} title
 * @property {string} question
 * @property {string[]} constraints
 * @property {string} scenarioId
 * @property {string} skillId
 * @property {SkillOverride|null} skillOverride
 * @property {QueueNode[]} queue
 * @property {Space} space
 * @property {{ id: string, name: string }} owner
 * @property {{ nodeTimeoutMs: number, tokenLimit: number, maxRerun: number, blind: boolean }} limits
 * @property {TaskStatus} status
 * @property {string|null} latestRoundId
 * @property {string[]} roundIds
 * @property {string} createdAt
 * @property {string} updatedAt
 */

export const CONTRACTS = Object.freeze({ version: 2 });
