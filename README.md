# dsh-game-sim

[![CI](https://github.com/XiaoleC05/dsh-game-sim/actions/workflows/ci.yml/badge.svg)](https://github.com/XiaoleC05/dsh-game-sim/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

在 DSH 工作区里跑一场多方博弈推演：每一轮谁选了什么、拿了多少分，结束后有报告、CSV 与全量轨迹。**没有 API Key 也能跑完**。

## 现在能用（M4：内核 + 引擎 + 离线 CLI + 本地面板 + 模型通道）

```bash
node --version                          # 需要 Node ≥ 22
node --test "test/**/*.test.js"         # 126 个单元/集成测试
node scripts/acceptance/converge.mjs    # 3 场景 × 20 组 = 60 局收敛验收
node scripts/acceptance/artifacts.mjs   # 产物、锚点、崩溃恢复、确定性（25 项）
node scripts/acceptance/panel.mjs       # 面板 HTTP/SSE 与 g=0.6 跃迁（14 项）
node scripts/acceptance/llm-latency.mjs # 模型通道延迟/降级/熔断/混排（11 项，本机 SSE 桩，无需 Key）
node bin/gamesim.js run --scenario arch --seed 42
node bin/gamesim.js run --scenario gov --channel mixed   # 没有 Key 会自动回退 solver
node bin/gamesim.js panel               # 起本地面板
```

实测输出（Node v22.19.0）：

```
# tests 126
# pass 126
# fail 0
```

```
验收判据：收敛率 100.0%，纳什达成率 100.0%，硬上限命中 0 次
合计 25/25 通过
```

```
面板验收：14 项，通过 14 项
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

## 三个内置场景

| 场景 | 帮你决定什么 | 策略空间 |
|---|---|---|
| 架构选型 | 团队最终停在哪种架构组合，分裂要付多少协调成本 | 单体 / 模块化单体 / 微服务 |
| 采购议价 | 合同停在哪个报价档与交期档，分歧有多大 | 报价 3 档 × 交期 3 档 |
| 公共品治理 | 代表会不会凑出公共品，一次配套补贴能否扳动均衡 | 贡献 0 / 25 / 50 / 100 |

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
src/kernel/        纯函数内核，零 I/O、零 SDK
  scenarios/       三个场景：能力矩阵 / 合同合成 / 门槛公共品
src/engine/        编排：事件流、轮次推进、报告、回放、干预控制器
src/adapter/       宿主侧：HostPort、产物存储、本地面板服务（panelServer）
src/panel/         原生 DOM 面板：app / store / dom / api / views / charts
bin/gamesim.js     离线 CLI：run / list / show / replay / panel
scripts/acceptance/收敛、产物、面板、独立读取器
test/              126 个测试
```

分层方向单向：`kernel ← engine ← adapter ← bin`；`src/panel/` 只经 HTTP 与 adapter 通信，不 import 任何一层。两条都由 `test/repo.deps.guard.test.js` 静态扫描守住。

## 边界

- 内核不读时钟、不取真随机、不碰文件系统；时间与随机全部由 `HostPort` 注入，同场景同 seed 的事件流除时间戳与墙钟计时字段（`elapsedMs`/`avgLatencyMs`）外逐字节一致，验收脚本按此口径比对。
- 引擎不接触 `node:*`，也不 import `adapter`；换宿主实现不影响编排逻辑。
- 求解器一局在毫秒级跑完，所以「运行中」的干预在面板上基本点不到；要看干预效果用演示档或 CLI 的 `replay`。
- 采购议价的报价/交期是离散档位，`D` 只区分两种 regime，落点不会连续移动。
- 治理场景默认 `g=0` 落到全员 0 贡献的低均衡，这是模型设定，不是 bug。
- 未落地：M5 `/sim` 命令、`ctx.tools` 工具面与 DSH 侧边栏挂载。