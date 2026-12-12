# dsh-game-sim

[![CI](https://github.com/XiaoleC05/dsh-game-sim/actions/workflows/ci.yml/badge.svg)](https://github.com/XiaoleC05/dsh-game-sim/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

一句话描述日常生活或软件工程里的多方分歧，就得到一场博弈推演：每轮谁选了什么、拿了多少分，结束后有报告、CSV 与全量轨迹。**没有 API Key 也能跑完**。

## 多模型协同推演（M6）

同一个插件里另有一条级联线：一个模型提方案，几个模型按预设 Review Skill 串联审查，链末裁决。全 PASS 在链末前一位早停；任一异议进入裁决；可从已完成节点分叉重跑。规格与接口见 [docs/CASCADE.md](docs/CASCADE.md)。

```bash
node bin/cascade.js run --question "单体订单系统要不要拆微服务？" --scenario architecture
node bin/cascade.js panel                            # http://127.0.0.1:57510/panel/
node bin/cascade.js eval --cases arch-01,debt-01     # 三组对照 + 全量上下文消融
node scripts/acceptance/cascade.mjs                   # 20 项离线验收
```

实测输出（离线 sim 通道）：

```
节点    M1:pass M2:pass M3:pass M4:skipped
走向    MN-1 早停，M4 未执行
指标    通过率 100.0% · 异议率 0.0% · 闭环率 不适用 · 节省率 3.0%
Token   1254/120000
```

DSH 里的入口：侧边栏「协同推演」页签、`/cascade <一句话>` 命令、`cascade_run` / `cascade_list` / `cascade_report` / `cascade_ask` / `cascade_eval` 五个工具。

## 现在能用（M5：内核 + 引擎 + 离线 CLI + 本地面板 + 模型通道 + DSH 宿主接入）

```bash
node --version                          # 需要 Node ≥ 22
node --test "test/**/*.test.js"         # 257 个单元/集成测试
node scripts/acceptance/converge.mjs    # 12 骨架 × 20 组 = 240 局收敛验收
node scripts/acceptance/artifacts.mjs   # 产物、锚点、崩溃恢复、确定性（49 项）
node scripts/acceptance/panel.mjs       # 面板 HTTP/SSE、自由描述开局与 g=0.6 跃迁（16 项）
node scripts/acceptance/llm-latency.mjs # 模型通道延迟/降级/熔断/混排（11 项，本机 SSE 桩，无需 Key）
node scripts/acceptance/host.mjs        # 同源面板 + 双入口 + 自动骨架 + SSE/游标 + 卸载（15 项）
node scripts/acceptance/live.mjs http://127.0.0.1:<端口>   # 打一台真机在跑的 DSH（10 项）
node bin/gamesim.js run --text "室友 AA 水电费怎么分" --seed 42   # 一句话自动判定骨架
node bin/gamesim.js run --scenario auto:release --seed 42
node bin/gamesim.js run --scenario arch --seed 42
node bin/gamesim.js run --scenario gov --channel mixed   # 没有 Key 会自动回退 solver
node bin/gamesim.js panel               # 起本地面板
```

实测输出（Node v22.19.0）：

```
# tests 257
# pass 257
# fail 0
```

```
验收判据：收敛率 100.0%，纳什达成率 100.0%，硬上限命中 0 次
合计 49/49 通过
```

```
面板验收：16 项，通过 16 项
  ok  g=0.6 抬高贡献（相对注入前）：0 → 400
```

```
模型通道验收：11 项，通过 11 项
  ok  AC3：4 角色 8 轮 ≤ 90s：实测 1523 ms，按每轮 508 ms 推算 8 轮 4061 ms
  ok  全局熔断在 75s 预算内触发并切回 solver：第 3 轮起熔断，总耗时 3324 ms
```

```
runId   2026-12-07T15-02-29-010Z-architecture-6f22
场景    architecture（seed 42）
结果    收敛 · epsilon · 3 轮 · 首次均衡第 1 轮
锚点    22 个，校验 通过
报告    .game-sim/2026-12-07T15-02-29-010Z-architecture-6f22/report.md
轨迹    .game-sim/2026-12-07T15-02-29-010Z-architecture-6f22/trace.json
汇总    .game-sim/2026-12-07T15-02-29-010Z-architecture-6f22/summary.csv
```

## 面板（M3）

```bash
node bin/gamesim.js panel          # 或 npm run panel
# 输出：面板已启动：http://127.0.0.1:57410/
```

- 只监听 `127.0.0.1`，端口从 57410 起顺延，起不来直接报错而不是换 host；
- 界面是原生 ES Module + DOM + SVG，没有框架、没有构建步骤，改完刷新即可；
- 一屏六块：开场表单、历史列表、逐轮表、收敛折线、终局收益条、单步回放；
- 收敛折线同时标出每轮 `maxGain` 与 `firstEquilibriumRound` 竖线——求解器常在第 1 轮就到纳什，三条折线不是卡死；
- 逐轮表点行、`←/→` 或按钮都能单步回放，右侧列出该轮各方策略、收益、效用、增益；
- 干预按钮（暂停 / 继续 / 注入补贴 / 设定目标）在运行中的局可点，已结束的局禁用并写明原因；
- 演示按钮以 `subsidy=0` 开局，第 1 轮结束注入 `g=0.6`，第 2 轮贡献从 0 抬到 100，`firstEquilibriumRound` 同步改记第 2 轮（换了博弈就重新计数）；
- 「降级」徽章是虚线灰显占位，M4 接 LLM 通道后才填真实降级数与延迟，现在恒为 0。

## 模型通道（M4）

不开 Key 也能用，只是走确定性求解器；想接模型只需环境变量，不写任何配置文件：

```bash
export GAMESIM_LLM_API_KEY=...        # 只在环境变量里，不进报告、不进 trace
export GAMESIM_LLM_BASE_URL=https://api.deepseek.com/v1
export GAMESIM_LLM_MODEL=deepseek-chat
node bin/gamesim.js run --scenario arch --channel llm
```

DSH 里装了带 `ctx.llm` 的宿主时，`route()` 会优先走宿主端口，无需环境变量。

| 项 | 规则 |
|---|---|
| 单次超时 | `AbortController` 硬 8s，到点即弃，不做阻塞式重试 |
| 全局熔断 | 整局耗时超 75s，剩余轮次全部切回 solver，`terminate` 里记 `breakerAtRound` |
| 坏 JSON | 只做本地修复（去围栏/单引号/尾逗号/裸键/散文），修不回来就降级，绝不再发一次请求 |
| 降级兜底 | 第 2 轮起沿用该角色上一轮策略；首轮回落均匀分布（按种子确定挑一个） |
| 落点 | `agent.intent` 事件、`summary.csv` 的 `engine/channel/degraded/latencyMs`、`trace.result.degradedRounds[]`、面板徽标与报告都写同一份事实 |
| 混排 | `--channel mixed`：偶数位角色走模型、奇数位走求解器，同一局 trace 里两种来源并存 |

## DSH 宿主集成（M5）

包同时是 DSH bundle：`package.json` 里 `dsh.bundle.patch` 指向 `cordis.patch.yml`，`dsh.client.platform = web` 声明浏览器半。

```bash
# 从绝对路径安装（DSH 侧完成 pnpm link + bundle 选入）
# 工具调用：plugin_manager { action: 'install_bundle', target: 'D:\05_Code\dsh-game-sim' }
# 返回 application: restart-required —— 重启 DSH 后生效
```

重启后宿主侧有四个入口，都不需要 API Key、不联网：

| 入口 | 形态 | 作用 |
|---|---|---|
| `/sim <一句话>` | 命令 | 解析场景/seed/轮次/通道 → 跑一局 → 回报告路径 |
| `gamesim.*` | 命令 | `gamesim.list` 列记录、`gamesim.show <runId>` 读报告 |
| `gamesim_run` / `gamesim_list` / `gamesim_show` / `gamesim_intervene` | 工具 | 模型自己调，参数 schema 闭合 |
| 侧边栏「博弈推演」 | 浏览器页签 | 取宿主 `/gamesim/panel-url`，内嵌本地面板（HTTP + SSE） |

接线细节：

- `/sim` 注册前先问 `ctx.commands.list()`，名字已被占用就让位并记一条 info，不抢不抛错。
- 有 `ctx.jobs` 就把整局放进 `jobs.start({ kind: 'gamesim' })`，逐轮「第 N 轮最大增益」写进作业进度环；没有作业服务就同步跑，行为一致（`test/host.dshHost.test.js` 两个分支都覆盖）。
- 有 `ctx.llm.stream` 就注入成 `LlmPort`（`src/adapter/dshLlm.js` 只做内容块转换与 chunk 归一化），`channel: llm|mixed` 即可用，无需环境变量 Key；没有 llm 服务则按 M4 规则回落 `solver`。
- 面板同源挂载：宿主用 `webServer.register({ kind: 'prefix', path: '/gamesim' })` 把 `createPanelHandler()` 挂上去，页面在 `/gamesim/panel`、接口在 `/gamesim/api/*`，**正常路径下不起任何独立端口**；`/gamesim/panel-url` 只用来告诉浏览器壳去哪个相对路径。
- 独立端口只作兜底：`apply` 时 `ctx.get('webServer')` 往往还没就绪，所以先挂同源；`standaloneGraceMs`（默认 1500ms）内没挂上才 `createPanelServer`。这个竞态曾经真机复现过——同源与 57412 同时存在，`df11364` 修掉。
- 一份 handler 两处用：`bin/gamesim.js panel` 仍走 `createPanelServer`（监听 + 端口顺延），DSH 里走 `createPanelHandler`（无监听）。`basePath` 把 `/gamesim` 前缀剥掉，路由逻辑只有一份。
- 直播有两条通道：SSE `/gamesim/api/runs/:id/stream`，以及增量游标 `/gamesim/api/runs/:id/events?after=<seq>`（只回拉新事件，SSE 被中间层缓冲时兜底）。
- 配色跟随主题：`src/panel/index.html` 用 `var(--dsw-alias-bg-base, #f6f7f9)` 这类写法，在 DSH 里自动读主题 token，独立网页回落到默认色。
- `client.js` 零 `node:*`、零 `src/adapter/` 静态依赖，只 `fetch('/gamesim/panel-url')` 后 iframe 同源路径。
- 卸载插件不碰 `<工作区>/.game-sim/`：产物由运行时的 HostPort 写入，与插件生命周期无关。

宿主验收（本机 Node v22.19.0，无网络、无 Key）：

```
PASS 面板走同源挂载，不起额外端口 — mounted=true panelUrl=null
PASS 地址路由返回同源路径 — {"url":"/gamesim/panel","sameOrigin":true,"standalone":null,"version":"0.5.0"}
PASS 同源面板页面 200 且有入口脚本
PASS 同源接口可用且通道回落 solver — {"engine":"solver","via":"none","model":"deepseek-chat"}
PASS /sim 命令入口跑通 — 场景 governance · 收敛 · epsilon · 3 轮 · 首次均衡第 1 轮
PASS gamesim_run 工具入口跑通 — 场景 procurement · 收敛 · epsilon · 3 轮 · 首次均衡第 1 轮
PASS 同源 SSE 逐轮推送 — 3 帧
PASS 增量游标只拉新事件 — first=26 second=0
PASS 卸载后路由消失 — status=404
合计 14/14 通过
```

## 两种用法

**一、一句话自由描述**（主路径）：`parseSlots` 先按关键词把描述落到某个骨架，命中不了就落到通用对齐骨架。

```bash
node bin/gamesim.js run --text "联调环境谁先起"
node bin/gamesim.js run --text "这个版本抢首发还是押后"
```

| 域 | 骨架 | 策略 | 争什么 |
|---|---|---|---|
| 日常生活 | `auto:aa-cost` 费用分摊 | 牵头 / 跟着分摊 / 装死 | 谁出钱，还是散伙 |
| 日常生活 | `auto:queue` 排队与占位 | 提前占 / 按点去 / 晚点去 | 位置与挤在一起的代价 |
| 日常生活 | `auto:weekend` 周末安排 | 主张宅 / 主张出门 / 等大家定 | 能不能落到同一个安排 |
| 软件工程 | `auto:review` 评审对齐 | 直接过 / 提意见 / 拦下 | 改动合不合得进去 |
| 软件工程 | `auto:release` 发布窗口 | 抢首发 / 按计划 / 押后发 | 谁先发，回滚谁扛 |
| 软件工程 | `auto:integration` 联调分摊 | 先起环境 / 一起接 / 等现成的 | 谁先动，最后谁兜底 |
| 通用 | `auto:align` 方案分歧 | 方案 A / 方案 B / 等大家定 | 两边能不能达成一致 |

三个收益内核（`split-cost` / `race` / `coordination`）支撑以上骨架，数学见 [docs/DESIGN.md](docs/DESIGN.md)。

**二、精算模板**：需要固定口径与可对账数字时用这几个。

| 模板 | 帮你决定什么 | 策略空间 |
|---|---|---|
| 架构选型 | 团队最终停在哪种架构组合，分裂要付多少协调成本 | 单体 / 模块化单体 / 微服务 |
| 采购议价 | 合同停在哪个报价档与交期档，分歧有多大 | 报价 3 档 × 交期 3 档 |
| 公共品治理 | 代表会不会凑出公共品，一次配套补贴能否扳动均衡 | 贡献 0 / 25 / 50 / 100 |
| 合租共处（日常生活） | 公共区域会维持到什么程度，谁长期多干、谁长期搭便车 | 主动承担 / 分摊 / 能躲就躲 |
| 交付与技术债（软件工程） | 这轮迭代谁赶工、谁还债，债务最后压到谁头上 | 还技术债 / 按序交付 / 硬编码赶工 |

## 产物

每次推演落在 `<工作区>/.game-sim/<runId>/`：

| 文件 | 用途 |
|---|---|
| `trace.jsonl` | 唯一真源，每个标准事件一行，追加写 |
| `trace.json` | 结束时的折叠快照，缺失或损坏时由 jsonl 重建 |
| `report.md` | 结论、逐轮摘要、终局各方、场景明细；关键数字带 `[r#/roleId/field]` 锚点 |
| `summary.csv` | 一轮一角色一行，字段与 trace 对齐 |

产物脱插件可读：

```bash
node scripts/acceptance/inspect-trace.mjs <runId>
```

这个脚本只用 node 内置模块，不 import 本仓库任何代码。

## 目录

```
index.js           DSH 宿主插件入口（转交 src/adapter/dshHost.js）
client.js          浏览器壳：侧边栏页签 + 动态取面板地址（约 60 行）
cordis.patch.yml   bundle patch：插入 id=gamesim 的一行
locale/            中英标题与描述；icon.svg 插件图标
src/kernel/        纯函数内核，零 I/O、零 SDK
  scenarios/       通用骨架（games/authored）+ 五个精算模板
src/engine/        编排：事件流、轮次推进、报告、回放、干预控制器
src/adapter/       宿主侧：HostPort、产物存储、面板服务、nl（槽位解析）、dshLlm、dshHost
src/panel/         原生 DOM 面板：app / store / dom / api / views / charts
bin/gamesim.js     离线 CLI：run / list / show / replay / panel
scripts/acceptance/收敛、产物、面板、模型通道、宿主接入、独立读取器
test/              167 个测试
```

分层方向单向：`kernel ← engine ← adapter ← bin`；`src/panel/` 只经 HTTP 与 adapter 通信，不 import 任何一层。两条都由 `test/repo.deps.guard.test.js` 静态扫描守住。

## 边界

- 内核不读时钟、不取真随机、不碰文件系统；时间与随机全部由 `HostPort` 注入，同场景同 seed 的事件流除时间戳与墙钟计时字段（`elapsedMs`/`avgLatencyMs`）外逐字节一致，验收脚本按此口径比对。
- 引擎不接触 `node:*`，也不 import `adapter`；换宿主实现不影响编排逻辑。
- 求解器一局在毫秒级跑完，所以「运行中」的干预在面板上基本点不到；要看干预效果用演示档或 CLI 的 `replay`。
- 采购议价的报价/交期是离散档位，`D` 只区分两种 regime，落点不会连续移动。
- 治理场景默认 `g=0` 落到全员 0 贡献的低均衡，这是模型设定，不是 bug。
- 浏览器页签的渲染只能在真机 DSH 里看：`client.js` 的静态契约（零 `node:*`、零 `src/adapter/`、挂 `sidebar.right.pane.tab`、取 `/gamesim/panel-url`）由测试守住，但页签实际长什么样本会话无法截图核验。
- 插件安装后 `application: restart-required`，宿主侧命令/工具/页签要重启 DSH 才出现在运行中的会话里；`scripts/acceptance/host.mjs` 用真实 webServer 与面板在进程内先把两条入口跑通，作为重启前的证据。