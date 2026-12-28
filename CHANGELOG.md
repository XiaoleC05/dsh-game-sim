# 变更日志

遵循 [Conventional Commits](https://www.conventionalcommits.org/) 与 [SemVer](https://semver.org/lang/zh-CN/)。`feat` → minor，`fix` → patch，`!` 或 `BREAKING CHANGE` → major。

## 未发布

- 多模型协作页支持键盘切换页签、重试打开控制台，并在协作失败时保留表单和上一次结果。模型目录暂不可用时仍可使用已加载的模型。

- 内嵌推演控制台跟随宿主明暗主题，支持键盘打开图表提示和关闭删除确认。删除失败会保留原任务和重试入口。

## 0.12.0 — 2026-12-28

- **支持范围**：`engines.dsh` 从 `^0.3.0-rc.5` 升级到 `^0.4.0-rc.1`，插件版本升至 `0.12.0`（高于 0.11.2）；仍在使用 DSH 0.3.x 的请留在 `0.11.2`。
- **Cordis 关联服务键**：客户端可选子作用域注入与查找由 `remote.models` 改为 `remote:models`，属性访问 `ctx.remote.models.catalog()` 保持不变（#39）。
- **工作区解析**：`resolveWorkspace` 移除 DSH 0.4.0 已不存在的 `agent.workspace.path`、`agent.workspacePath`、`session.cwd`、`agent.cwd` 兜底，保留显式 `workspace` → `workingDirectory.get(session)` → `session.header.cwd` → `workingDirectory.defaultDirectory` → 进程 cwd 的解析顺序，并补充旧字段不再生效的回归测试（#41）。
- **文档与验证**：README、CONTRIBUTING、ROADMAP 同步当前版本 `0.12.0`、DSH `0.4.0-rc.1` 基线与 `game-sim-v0.12.0` / `local-dsh-game-sim-0.12.0.tgz` 安装示例，清理旧 monorepo 克隆与贡献入口；host manifest 测试期望更新为 `0.12.0` 与 `^0.4.0-rc.1`。在安装的 DSH 0.4.0-rc.1 运行时上以真实 cordis + dsh-host-webserver 验证宿主路由与引导接口、命令/工具注册、会话工作区落盘及客户端 `remote:models` 注入；未创建 tag/Release/tgz。

## 0.11.2 — 2026-12-26

- 纠正误对齐 DSH 0.4.0-alpha.2 的改动：工作树恢复到 DSH 0.3.0-rc.5 基线的 rc.5 原实现，版本由误用的 0.4.0-alpha.2 回到 0.11.x 序列的 0.11.2（高于 0.11.1），`engines.dsh` 改为 `^0.3.0-rc.5`。
- 客户端与宿主恢复 rc.5 服务写法：注入键为 `remote.models` 点号形式，`ctx.remote.models.catalog()` 属性访问不变，不再包含 alpha.2 的 `remote:models` 冒号迁移；`client.js` 与 `src/cascade/host.js` 回到 rc.5 实现。
- `resolveWorkspace` 恢复 rc.5 原实现：显式 `workspace` 优先，并保留旧 agent/session 字段兜底与 `workingDirectory` 解析；相关宿主与客户端测试同步恢复。
- README、CONTRIBUTING、ROADMAP 同步当前版本 0.11.2、DSH `0.3.0-rc.5` 基线与 `game-sim-v0.11.2` / `local-dsh-game-sim-0.11.2.tgz` 安装示例，移除 0.4.0-alpha.2 目标与 SemVer 降级说明。host manifest 测试期望更新为版本 0.11.2 与 `engines.dsh: ^0.3.0-rc.5`。

## 0.11.1 — 2026-12-18

- 控制台面板的浏览器 title 提示框（技能标准徽章、可见性徽章、节点编号提示、时间戳、Token 占比和连接状态）改用与 DSH 原生风格一致的悬浮 Tooltip，带延迟、定位翻转和滚动/Escape 关闭。

## 0.11.0 — 2026-12-17

- **多模型协作中心**：主导航升级为同题对比、智能分工、接力复核、协同推演、模型评测、历史六个入口。前三个入口直接经 `ctx.connection.rpc.call('/harness-settings', ...)` 调用 Harness owner RPC（overview / load / collaborate），模型合并 `load` 与 `ctx.remote.models.catalog()`，原生引擎模型只取 catalog；目标会话只来自 `overview.tasks`，校验 2–4 个模型与 prompt，取消时 abort signal，错误码映射中文。后三个入口通过 iframe hash（`#/setup`、`#/eval`、`#/history`）复用原 Cascade 面板；Cascade 后端、存储、历史与内部详情路由不变。（#9）
- 品牌显示改为「多模型协作」；保留包名、bundle id 与 `panelId: cascade` 兼容；standalone 显示侧栏自入口、Workbench 激活时隐藏的原行为不变。
- 可选提供 `collaborationNavigation.open(view)` 与 `dshWorkbenchSummaries` 摘要。
- **真实通道严格模式与调用来源**：`pickPort` 对显式 `relay` / `anthropic` / `dsh` 缺条件返回 `CHANNEL_UNAVAILABLE`，未知 `channel` 返回 `CHANNEL_INVALID`；`auto` 默认严格，只有显式 `allowSimFallback: true` 才回落 `sim` 并记录 `fallback` / `reason`。每次运行前重新解析通道（宿主 `llm` 迟到可恢复），provider 名单未就绪时向宿主求证而不是传空白名单。通道、回落标记与原因写入快照、`round.start` 事件、节点回放、报告、命令/工具结果与 eval 结果；`judge-fix` 记录请求/实际模型、尝试、`viaFallback` 与失败；eval 先预检所有组，真实通道不可用不创建 run、不继续评分。CLI 离线请显式 `--channel sim` 或 `--allow-sim-fallback`；README 与 CONFIG 同步。（#76）
- **工作区与兼容修复**：命令/工具/评测通过 DSH `workingDirectory.get(session)` 或 `session.header.cwd` 解析会话工作区，面板使用 `workingDirectory.defaultDirectory`；显式 `workspace` 优先；相对 `storageRoot` 基于工作区解析；`standaloneGraceMs` 透传；`/cascade-list` 与 `/cascade-show` 改为宿主允许的命令名；客户端根 `inject` 只保留 `slots`，connection/remote/models 放入可选子作用域，缺服务时仍保留 Cascade iframe；评测工具文案改为实际用例数。（#61）
- 多模型协作模型目录接入可选远程模型注入，修复远程模型迟到时目录为空的问题。（#25/#26）

## 0.10.0 — 2026-12-16

适配 DSH `0.3.0-rc.3` 的插件契约。仍在使用 DSH 0.2.x 的请留在 0.9.1。

### 变更

- **工具输出契约**：DSH 0.3 的 `ctx.tools.register` 要求工具声明 `output { schema, render }`，`execute` 返回规范 JSON 值。六个 `cascade_*` 工具补齐声明，`render` 继续把摘要与报告作为文本块交给模型，程序调用方从规范值读 `{ text, value }`。0.9.1 在 0.3 上六个工具全部注册失败，只留下 `cascade.tool.failed` 警告，模型看不到工具。（#36）
- **取消信号**：`cascade_run` 工具接收 `exec.signal`，`/cascade` 命令接收宿主 `signal`，中止时同步到运行登记处，任务与轨迹落 `cancelled`；面板中止行为不变。（#36）
- **支持范围**：`engines.dsh` 从 `>=0.2.2-rc.5` 收紧到 `^0.3.0-rc.3`；命令、WebServer、宿主 llm 通道与 web client 声明经核对无需改动。（#36）

## 0.9.1 — 2026-12-16

- 任务详情每轮读取一次快照。已结束的轨迹仍可恢复，并按创建时间返回。关联 #34。
- GitHub Release 提供一份 DSH 安装包。包内保留运行文件、许可证和使用文档。运行时版本直接读取包清单。关联 #35。

## 0.9.0 — 2026-12-15

把文档承诺但代码没兑现的部分补齐，并修掉三个静默失效的真缺陷。

### 新增

- **分叉真复用**：从已完成节点分叉时复用分叉点之前的产物，不重新请求模型；复用的 Token 记在 `budget.reusedTokens`。改了问题/约束/技能会让前序提示词失效，此时整链重跑并在 `forkReuse.reason` 说明原因。分叉表单补上逐节点换模型与警戒线编辑，并实时提示会不会整链重跑。（#20）
- **快照自愈**：`snapshot.json` 缺失或损坏时，已结束的轨迹从 `trace.jsonl` + `replay.jsonl` 折叠重建，信封从原始响应重新解析拿回未截断正文。新增 `src/cascade/snapshot.js`。（#20）
- **回放接口**：`GET /api/tasks/:id/rounds/:roundId/replay` 返回每节点完整提示、原始响应、清洗后文本与尝试记录。面板回放视图新增按需加载卡片，逐节点折叠展开。（#20）
- **首局实时**：`POST /run` 立刻返回 `roundId`，不必等快照落盘即可订阅。（#22）
- **事件驱动 SSE**：新增 `src/cascade/runs.js` 运行登记处，活跃轨迹由进程内推送，不再每 150ms 读文件；`engine.observe()` 支持构造后挂观察者。（#22）
- **逐字增量**：`delta` 事件带 nodeId 推送模型输出，面板按节点累积显示。（#22）
- **运行中止**：`POST /api/tasks/:id/cancel` 与 `cascade_cancel` 工具；轨迹落 `cancelled`，已完成节点保留。面板中止走二次确认。（#22）
- **重跑跟随**：裁决打回时父轮在 `done` 之前发 `spawned`，面板自动切到子轮。（#22）
- **实测 Token**：relay 开启 `stream_options.include_usage`，dsh 从 finish chunk 取 usage；新增 `tokensFromUsage` 归一各家字段。节点带 `tokenSource`，报告与指标页明写实测/估算/混合。（#24）
- **Anthropic 原生通道**：`x-api-key` + `anthropic-version`，文本取 `content_block_delta`，usage 从 `message_start` 与 `message_delta` 合并，流内 `error` 按限流归类。（#24）
- **评测队列运行时发现**：新增 `pickCrossVendorQueue`，跨厂商挑选；`result.config.queueSource` 注明 `host` / `default` / `explicit`。（#24）
- **真令牌校验接通**：宿主提供 `auth`/`session` 服务即自动注册，或配置 `verifyToken` 函数；新增 `requireAuth`。（#26）
- **任务生命周期**：`DELETE /api/tasks/:id`、`PATCH /api/tasks/:id`（改 `title`/`space`/`sharedWith`），所有者限定并留审计（记改动前后）。（#26）
- **控制面板六维改造**：健康度首屏、防抖搜索、筛选与搜索词保存、删除强确认（原样输入任务 id）、空间横幅与徽章、共享名单管理、新鲜度戳、错误原因与建议动作映射 + 请求标识、页面不可见暂停轮询。组件收口到 `dom.js`，新增 `views/sharing.js`。（#28）
- **评测发起与进度**：面板补「开始评测」入口与进度条；`harness.run` 接受 `onProgress`，新增 `GET /api/eval/progress`。（#28）
- **用例扩容**：16 → 32（每场景 8 例），原有 16 例逐字保留以维持可比性。（#30）
- **统计效力段**：报告新增「## 5 统计效力」，写明用例规模与「不足以下统计结论」的界限；`sim` 通道在对照表之前给出醒目警告。（#30）
- **文档**：新增 `docs/API.md`、`docs/CONFIG.md`、`CONTRIBUTING.md`、`CODE_OF_CONDUCT.md`、`ROADMAP.md`、`CHANGELOG.md`；README 按七维重写。（#32）

### 修复

- **评测检出率与抑制率从来没算出来过**：`aggregateGroup` 从 `row` 顶层取 `detectionRate`/`suppressionRate`，而数据在 `row.score` 里，导致两项永远 `null`、报告整列「不适用」，`notApplicable` 计数还因 `undefined !== null` 报 0。改为从 `score` 取。修复后 A 组检出 33.3%/抑制 0%，C 组 100%/100%。（#30）
- **评测页读错契约层级**：视图读顶层 `payload.groups`，而接口返回 `payload.result.groups`、指标在 `group.summary`、`ablation` 是对象而非数组——三组对照与消融在面板上从来没显示出来过。按真实契约重写。（#28）
- **环境变量通道配置从未生效**：README 承诺的 `DSH_CASCADE_RELAY_*` 没有任何调用方传 `env`；且 config 默认空字符串会用 `??` 挡住环境变量。改为 `pickPort` 回落进程环境并用 `||`。（#30）
- **原子写 EPERM**：Windows 上 `rename` 撞到并发读句柄会让整局失败。改为退避重试并清理临时文件。（#22）
- **任务状态滞后**：原来在 `round.end` 之后才落盘，面板收到 `done` 去读任务会看到「运行中」。改为发 `round.end` 前先落盘。（#22）
- **快照重建覆盖最终快照**：中途折叠出的半成品写回去会盖掉引擎随后落的最终快照。重建只处理已结束的轨迹。（#22）
- **共享组件 `replaceChildren` 传数组**：真实 DOM 会抛。改为展开，并全仓审计同类调用。（#28）
- **非法路径参数回 500**：`store.assertId` 的错误带上 `status 400`。（#20）
- **版本号不一致**：`host.js` 的 `VERSION` 与 `package.json` 对齐到 0.9.0，并加测试钉住。（#32）
- 评测用例行补 `taskId`，下钻可跳轨迹；`roundSummary` 补 `rerunRequested`、`forkReuse`、`rebuilt`、`tokenBasis`。（#22 #24 #28）

### 变更

- 通道选择顺序：显式配置 > `relay` > `anthropic` > `dsh` > `sim`。
- `cordis.patch.yml` 新增 `anthropicBaseUrl`、`anthropicApiKey`、`requireAuth`。
- 注册真校验器或 `requireAuth: true` 后，`x-cascade-user` 自报身份一律 401。未配置鉴权时保持原本机行为。
- 文档同步：产物路径补 `rounds/` 层、`roundId` 改为实际格式、测试数与用例数更新、已修掉的限制从「已知限制」移除。

### 测试

191 项（190 过、1 跳过、0 失败）。跳过的是需要本机 DSH 源码检出的真实宿主端到端用例。离线验收 20 项全过。

新增测试文件：`cascade.recovery.test.js`、`cascade.realtime.test.js`、`cascade.usage.test.js`、`cascade.auth.lifecycle.test.js`、`cascade.eval.integrity.test.js`、`docs.consistency.test.js`。

## 0.8.0 — 2026-12-12

**BREAKING CHANGE**：移除博弈推演整套代码，插件只保留多模型协同推演。`/sim` 命令、`gamesim_*` 工具、`/gamesim` 面板路由、`./kernel` 导出全部移除。删除 `src/adapter`、`src/engine`、`src/kernel`（含 6 组场景）、`src/panel`、`src/shared` 五层与 `bin/gamesim.js`、19 个博弈推演测试、7 个验收脚本、`docs/DESIGN.md`。（#16）

## 0.7.1 — 2026-12-12

修正 CI 上的测试桩：挂起桩的定时器留在事件循环里，避免进程提前退出。（#9）

## 0.7.0 — 2026-12-12

多模型协同推演子系统首个可用版本：领域契约与 Review Skill 库、四场景、模型池与任务存储（#8）；多模型网关与容错（#9）；级联状态机与上下文路由器（#10）；分歧溯源树、闭环校验、方案合成、三类差异与四项指标（#11）；同源控制台八视图（#12）；16 个评测用例与三组对照加消融（#13）；DSH 宿主接线、独立入口、侧边栏页签与离线验收（#14）；宿主 provider 路由与运行时模型发现（#15）。
