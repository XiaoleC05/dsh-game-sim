# HTTP 接口

面板与外部脚本共用同一套接口，全部返回 `{ ok, ... }`，错误带 `status` 与 `requestId`。

## 基址

装进 DSH 时挂在宿主 web server 的 `/cascade` 前缀下；独立运行时基址为空。面板内部一律用相对路径 `./../api`，不假设站点根。

| 运行方式 | 基址 | 示例 |
|---|---|---|
| DSH 插件 | `/cascade` | `http://<host>/cascade/api/bootstrap` |
| 独立 CLI | 空 | `http://127.0.0.1:57510/api/bootstrap` |

## 静态与元信息

| 方法与路径 | 用途 | 响应 |
|---|---|---|
| `GET /panel/` | 面板首页 | HTML |
| `GET /panel/<file>`、`GET /assets/<file>` | 面板静态资源 | 按扩展名给 MIME；越界路径 404 |
| `GET /favicon.ico` | 图标占位 | 204 |
| `GET /panel-url` | 面板地址 | `{ ok, url, sameOrigin }` |
| `GET /api/bootstrap` | 场景、技能、模型池、搭配预设、指标口径、通道与版本 | `{ ok, version, channel, channelLabel, channelReason, channelFallback, channelRequested, spaces, scenarios, skills, pool, poolSource, presets, defaultPreset, roles, metricNotes }` |

`/panel-url` 与 `/api/bootstrap` 不需要会话。其余接口都要先解析会话。

## 任务

| 方法与路径 | 用途 | 权限 | 响应 |
|---|---|---|---|
| `GET /api/tasks?space=` | 任务列表 | 按读权限过滤 | `{ ok, tasks: [...] }`，每项含 `canWrite` |
| `POST /api/tasks` | 建任务 | 任何会话 | 201 `{ ok, task }`；校验失败 400 |
| `GET /api/tasks/:id` | 任务详情与全部轨迹 | 读 | `{ ok, task, rounds }`；他人私有 403 |
| `PATCH /api/tasks/:id` | 改 `title` / `space` / `sharedWith` | 所有者 | `{ ok, task }`；非所有者 403，非法值 400 |
| `DELETE /api/tasks/:id` | 删除任务及全部轨迹 | 所有者 | `{ ok, taskId, deleted }`；正在跑 409 |

`PUT` 与 `PATCH` 等价。改问题、约束、队列、技能不走这里，走分叉，原轨迹保留。

任务详情按创建时间返回轨迹。已结束的轨迹在快照缺失或损坏时会从落盘记录恢复。还未生成快照的运行暂不出现在列表。

## 运行与轨迹

| 方法与路径 | 用途 | 权限 | 响应 |
|---|---|---|---|
| `POST /api/tasks/:id/run` | 起流水线 | 所有者 | 202 `{ ok, taskId, roundId }`；重复启动 409 |
| `POST /api/tasks/:id/cancel` | 中止正在跑的一局 | 所有者 | 202 `{ ok, taskId, roundId }`；没在跑 409 |
| `GET /api/tasks/:id/rounds/:roundId` | 单条轨迹摘要 | 读 | `{ ok, round }` |
| `GET /api/tasks/:id/rounds/:roundId/stream?after=N` | SSE 事件流 | 读 | 见下 |
| `POST /api/tasks/:id/rounds/:roundId/retry` | 只重跑失败节点及其后续 | 所有者 | `{ ok, round }`；无失败节点 400 |
| `GET /api/tasks/:id/rounds/:roundId/diff?from=&to=` | 差异对比 | 读 | 不带参数返回三类差异；带参数返回任意两节点交叉差异 |
| `GET /api/tasks/:id/rounds/:roundId/report` | Markdown 决策报告 | 读 | `{ ok, markdown, filename }` |
| `GET /api/tasks/:id/rounds/:roundId/replay` | 每节点完整提示与原始响应 | 读 | `{ ok, roundId, channel, channelRequested, channelFallback, channelReason, replay: [...] }` |
| `POST /api/tasks/:id/rounds/:roundId/ask` | 轨迹追问 | 读 | `{ ok, answer, citations }`；只引用落盘记录，不请求模型 |
| `POST /api/tasks/:id/fork` | 从节点分叉 | 所有者 | 201 `{ ok, round }`，`round.forkReuse` 说明复用了哪些节点 |

`POST /run` 立刻返回 `roundId`，不需要等快照落盘。`POST /fork` 的 body：`{ roundId, fromNode?, patch? }`，`patch` 可含 `question` / `title` / `constraints` / `skillId` / `skillOverride` / `queue` / `limits`。

## SSE 事件

`GET .../stream?after=N` 先按 `seq` 补发历史事件，再增量推送。活跃轨迹由进程内事件驱动；本进程没有活跃运行时退回按 `seq` 轮询。

| 事件名 | 载荷 | 说明 |
|---|---|---|
| `trace` | 一条事件记录 `{ seq, ts, taskId, roundId, type, payload }` | 状态机事件 |
| `delta` | `{ nodeId, role, modelId, text }` | 模型逐字增量 |
| `spawned` | `{ roundId, kind }` | 裁决打回，子轮轨迹号；在 `done` 之前发 |
| `cancelled` | `{ taskId, roundId, at }` | 已发出中止信号 |
| `done` | 轨迹摘要 | 本轮结束，随后关闭连接 |
| `error` | `{ message }` | 该轨迹长时间无可读事件 |

`type` 取值：`round.start`、`node.start`、`node.retry`、`node.envelope`、`node.failed`、`node.skipped`、`pipeline.earlyStop`、`pipeline.judge`、`pipeline.rerun`、`budget.truncated`、`compose.start`、`compose.done`、`round.spawned`、`round.end`、`round.forked`。

## 评测与审计

| 方法与路径 | 用途 | 响应 |
|---|---|---|
| `POST /api/eval/run` | 发起评测 | 202 `{ ok, running }`；已有评测在跑 409 |
| `GET /api/eval/progress` | 评测进度 | `{ ok, running, completed, total, current, startedAt, runId }` |
| `GET /api/eval/results` | 最近一次结果 | `{ ok, running, result }`；无结果时 `result: null` |
| `GET /api/eval/runs` | 历史运行 id 列表 | `{ ok, runs: [...] }` |
| `GET /api/audit` | 最近 200 条审计 | `{ ok, rows: [...] }` |

`POST /api/eval/run` 的 body：`{ caseIds?: string[], groups?: ('A'|'B'|'C')[], ablation?: boolean }`。

`result` 的形状：`{ runId, startedAt, finishedAt, config, groups, ablation, cases, reportPath, report }`。分组指标在 `groups[].summary`，消融是 `ablation.baseline` 与 `ablation.variant` 两个对象，不是数组。

审计动作：`task.created`、`task.updated`、`task.deleted`、`pipeline.started`、`pipeline.failed`、`pipeline.cancelled`、`round.forked`、`report.exported`、`eval.started`、`eval.failed`。

## 鉴权

会话按以下顺序解析：

1. 请求头 `x-cascade-token`，或 `authorization: Bearer <token>`，交给已注册的校验器。校验通过得到 `{ id, name, external: true }`。
2. 未注册任何校验器且 `requireAuth` 为 false 时，接受 `x-cascade-user: <id>` 作为本机模拟身份。
3. 都没有时为本机用户 `local`。

**一旦注册了真校验器，或 `requireAuth: true`，第 2、3 步一律 401**——自报身份头不再被接受，否则换个头就能冒充任务所有者。

权限口径：

| 动作 | 要求 |
|---|---|
| 读任务与轨迹 | 所有者；或公共空间；或在 `sharedWith` 名单内 |
| 启动、重试、分叉、中止 | 所有者 |
| 改空间、改共享名单、删除 | 所有者 |
| 导出报告 | 与读权限相同 |

前端按 `canWrite` 隐藏写操作入口，后端在每个写接口独立鉴权，两者都不依赖对方。

## 错误

错误响应形如 `{ ok: false, message, requestId }`，并带 `x-request-id` 响应头。

| status | 含义 |
|---|---|
| 400 | 参数不合法，含路径参数写错 |
| 401 | 需要有效令牌 |
| 403 | 无权读或无权写 |
| 404 | 任务或轨迹不存在 |
| 409 | 状态冲突：正在跑、已有评测在跑 |
| 500 | 服务端异常 |
