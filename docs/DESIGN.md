# 设计冻结面（v2）

本文件记录 M1 起生效的冻结接口与场景数学。修改任何一条都要同步改单测与验收脚本。

## 依赖方向

```
src/kernel  ←  src/engine  ←  src/adapter  ←  index.js / bin / client.js
纯函数         编排          宿主与 I/O        装配
```

- `kernel` 禁止 `node:fs`、`node:http`、`Date.now()`、`Math.random()`、任何 `ctx.*`（`test/kernel.purity.test.js` 静态扫描）。
- `engine` 只依赖 `kernel` 与 `HostPort` 契约，不 import `adapter`。
- `client.js` 运行在浏览器，只经由本地面板服务与 `src/panel/` 通信，**不得引用 `adapter`**。

## kernel 冻结签名

```js
validateScenario(scenario) -> { ok, errors: string[] }
settle(scenario, roundStrategies, state?) -> { payoffs, utilities, nextState }
bestResponse(scenario, currentState, roleId, seed?, options?) -> { strategy, distribution, expectedUtility, expected }
intentToMixedStrategy(strategies, intent, temperature?) -> Record<string, number>
solve(scenario, opts) -> { rounds[], converged, epsilon, reason, firstEquilibriumRound, finalState }
evaluateTermination(scenario, records) -> { done, reason, deferred }
stepRole(scenario, state, roleId, strategy) -> state
finalizeRound(scenario, state, roundStrategies, options?) -> { payoffs, utilities, gains, maxGain, state, signature, strategies }
```

## 动力学

轮流最优响应：每轮按顺序让每个角色改投自己的最优响应；`rounds.min` 之前只记录 `firstEquilibriumRound`、不提前结束。

终止判定优先级：`epsilon`（ε-纳什）> `stable`（稳定窗口）> `cycle`（环，只与非相邻轮次比对）> `maxRounds`（硬上限）。

## 通用层：一句话 → 骨架 → 三个收益内核

骨架是数据（`src/kernel/scenarios/games.js`），匹配是纯函数（`authored.js`）。命中不了任何关键词时落 `auto:align`，并在槽位里标 `unmatched: true`。

```
split-cost   参与人数 m = #{s ≠ dodge}；有人参与才产出 V=100
             牵头/分摊：V/m − 100·cost_i·(totalCost/m) + [lead]·leadCredit
             装死：    freeRideShare·V/m − 100·shame_i·[m>0]

race         early 人数 k；prize_i = 100·prize_i
             early： prize − 100·cost_i − congestion·(k−1) − 100·risk_i·(k−1)
             ontime：prize·ontimeShare；late：prize·lateShare

coordination 多数派 majority（平票视为未形成）
             同派：100·fit_i + matchBonus；异派：100·fit_i·mismatchShare − 100·rework
             观望：100·fit_i·waitShare
```

runId 里场景 id 会被 slug 成 `[A-Za-z0-9._-]`（`auto:aa-cost` → `auto-aa-cost`），因为产物目录做了字符白名单校验。

## 五场景数学

**架构选型**

```
π_i = 100·Σ_d w_i,d · v(σ_i,d) − λ·mean_j incompat(σ_i,σ_j),  λ=40（可调）
```

参数（默认值）：`deadline 0.5 / opsMaturity 0.4 / securityReq 0.5 / legacy 0.4 / teamSize 5`；`3/4` 人会按裁剪表去角色。

**采购议价**

```
p* = Σ w_i·p_i ，t* = Σ w_i·t_i ，s* = (30−t*)/30
δ  = min(1, 0.5·mean|p_i−p*|/0.225 + 0.5·mean|t_i−t*|/15)
π_i = V_i(p*,t*) − 30·δ² − 6·(0.5·|p_i−p*|/0.45 + 0.5·|t_i−t*|/30)
报告用谈崩风险 q = 0.4·δ²（不进收益，避免"故意掀桌"成为策略）
```

`V_buyer = 118+42D −100p* −60·max(0,(t*−τ)/15) −55·max(0,1−p*) −20·max(0,s*)`，`τ = 30−12D`；
`V_supplier = 100p* −62(1+0.25(1−p*)) −26·max(0,s*) −90R²`，`R = 0.6·max(0,1−p*)+0.45·max(0,s*)`；
`V_logistics = 18 +26·max(0,s*) +10·max(0,−s*) −32·max(0,s*) −26·max(0,s*)²`。

**公共品治理**

```
π_i = E − k_i·x_i + (m+g)·Σx_j + B·1[Σx_j ≥ θ] − ρ·max(0,(mean_{j≠i} x_j − x_i)/100)
E=100, m=0.60, B=60, ρ=25, θ=ratio·100·N, k_i ∈ [0.9,1.1]（由 seed 派生）
```

实测：`g=0` 时全 0 与全 100 都是纳什（双稳态，默认落低均衡）；`g≥0.2` 时从随机起点都到全 100。

审计事件的演示档取 **`g=0.6`**：全 0 状态下单角色加码 100 的净收益是 `(m+g−k_i)·100`，破局条件是 `m+g > max k_i`，即 `1.20 > 1.10` 严格成立。取 `g=0.5` 时恰好 `1.10 = 1.10`，与 `k_i=1.1` 的角色打平，要靠并列取舍才可能跳变——不留这个隐患。

## 宿主接入（M2 起用，已核实 DSH 0.2.2-rc.5）

- 斜杠命令：`ctx.commands.register({ name, description, input, handler })`，注册前用 `ctx.commands.list` 探测同名冲突，命中则只注册 `gamesim.*`。
- 模型工具：`ctx.tools.register(defineTool(...))`，自然语言入口走工具，离线槽位解析同时供命令与工具复用。
- 长任务：`ctx.jobs.start({ kind, label, owner, run })`，逐轮摘要在作业输出环里流式展示。
- LLM：`ctx.llm.stream(GenerateOptions)` 优先，回落环境变量 Key 的 OpenAI 兼容 `fetch`。
- 面板：右栏 tab（`ctx.sidebarRightTabs.register` + `sidebar.right.pane.tab`）+ 原生 DOM 面板，React 只在 `client.js` 里做 ~60 行宿主壳。
- 打包：`package.json` 的 `dsh.bundle.patch` 指向 `cordis.patch.yml`（文件名不变）。

## 评审对齐记录

1. `step` 拆成 `stepRole`（单角色）与 `finalizeRound`（收口）——轮流调度与 LLM 异步出招都靠它。
2. 公共品演示档位取 `g=0.6`，破局判据 `m+g > max k_i`（`1.20 > 1.10`）；`g=0.5` 会与 `k_i=1.1` 打平，单测 `kernel.payoff` 里钉住了这条。

### 合租共处（everyday，`effort-public-good`）

ε ∈ {take 1.0, share 0.6, skip 0.2}，均值 ε̄ 决定公共环境。

```
π_i = 100·mess·ε̄                    公共收益（人人相同）
    + 100·w_private·(1−tol_i)·mess·ε̄   个人对干净的重视
    − 100·cost_i·ε_i                   时间成本
    − 100·w_fair·fair_i·max(0, ε̄−ε_i)   搭便车的愧疚（权重 1.0）
    − 100·w_fair·fair_i·max(0, ε_i−ε̄)·0.2 被当冤大头的怨气（权重 0.2）
```

怨气权重必须远低于愧疚：两者对称时「主动承担」在任何参数下都吃亏，单测钉住「大家都躲时爱干净的人仍更愿动手」。

### 交付与技术债（devteam，`debt-weakest-link`）

| 出招 | 交付分 | 债务增量 |
|---|---|---|
| refactor | 0.30 | −0.40 |
| ship | 1.00 | +0.10 |
| hack | 1.60 | +0.90 |

```
D = max(0, debt + mean_i Δ(s_i))      全队债务，人人分摊缺陷风险
π_i = 100·speed_i·delivery(s_i)·(0.6+0.8·deadline)
    − 100·quality_i·0.6·D
    + 100·0.25·quality_i·min(1,D)·[s_i=refactor]
    − 100·reviewStrict·0.35·[s_i=hack]
```

债务越高，还债的信用收益越大、赶工的边际缺陷越贵，单测钉住「债务 0.9 时还债相对赶工的相对优势高于债务 0.1」。
3. `firstEquilibriumRound` 记录真实收敛轮次，`rounds.min=3` 只影响何时停止，不篡改收敛速度。
## engine 冻结签名（M2 起生效）

```js
createEngine(host) -> { run(scenario, options), intervene(runId, action), list(), replay(runId, cursor), verifyReport(runId) }
runSimulation(scenario, { host, runId, controller, seed, maxRounds, order, source, onEvent }) -> summary
createRunController(runId) -> { submit(action), gate(), drain(), finish(), status, pending }
foldEvents(events) -> { meta, rounds[], interventions[], errors[], result, events }
replay(trace, cursor) -> { ok, cursor, total, strategies, payoffs, utilities, gains, maxGain, intervened }
buildReport({ scenario, trace }) -> markdown
buildSummaryCsv({ scenario, trace }) -> csv
verifyAnchors(reportText, trace) -> { found, failures, ok }
```

### HostPort（引擎唯一可见的外部能力）

```js
{
  now(): number,
  log(line): void,
  artifacts: {
    appendEvent(runId, event): Promise<void>,
    writeSnapshot(runId, trace): Promise<string>,
    writeReport(runId, text): Promise<string>,
    writeCsv(runId, text): Promise<string>,
    readTrace(runId): Promise<trace|null>,
    readReport(runId): Promise<string>,
    readEvents(runId): Promise<event[]>
  },
  llm?: { stream(options): AsyncIterable }
}
```

`writeSnapshot` / `writeReport` / `writeCsv` 在 adapter 里统一做原子写（同目录临时文件 + rename），落盘路径由 adapter 决定，引擎只拿返回值。

### 事件与真源

事件信封：`{ seq, ts, runId, round, type, payload }`，类型固定为 `run.start / round.start / agent.intent / settle / round.end / intervene / terminate / error`。

- `trace.jsonl` 追加写、行即事件，是唯一真源；`trace.json` 是结束时的 `foldEvents` 快照。
- `readTrace` 读快照失败（缺失、半截、结构不符）时自动折叠 jsonl 重建，并带 `rebuilt: true`。
- `rounds.min` 期间不提前终止，但 `firstEquilibriumRound` 照常记录首次 ε-纳什轮次，报告据此区分「真实收敛速度」与「保持展示」。

### 报告锚点

格式 `[r<轮次>/<roleId>/<field>]=<值>`，field ∈ `strategy|payoff|utility|gain`。`verifyAnchors` 用严格白名单正则取值并逐条比对 trace，`<工作区>` 内任何一条对不上即返回失败；CLI 与验收脚本都把它当硬门槛。

### 干预

- 动作：`pause` / `resume` 立即生效；`setGoal` / `injectEvent` 排队到下一轮边界。
- `injectEvent` 只接受点分路径（拒绝 `__` 片段），落地时不可变写场景并产出 `{path, before, after}` diff。
- solver 通道下 `setGoal` 的 diff 会写明「当前通道不读取目标」，不假装生效。
- `injectEvent` 改了收益结构即视作换了博弈：`firstEquilibriumRound` 清零并从该轮重新计数，避免「注入前已均衡」与注入后的走势混在一起。

## M3 面板与 SSE

### 服务边界

- `src/adapter/panelServer.js` 只绑定 `127.0.0.1`，从 `57410` 起逐端口尝试，全被占用则抛错；
- 静态资源只从 `src/panel/` 出，先 `resolve` 再比对前缀，路径穿越返回 404；
- 面板脚本全部是浏览器原生 ES Module，`test/panel.wiring.test.js` 校验相对导入都能落到真实导出，`repo.deps.guard.test.js` 禁止它们 import `node:*`、`adapter`、`engine`。

### HTTP

```
GET  /                        面板页
GET  /assets/*                面板脚本与静态资源
GET  /api/health              端口自检
GET  /api/scenarios           场景 id 列表
GET  /api/runs                运行列表（含 status/scenarioId/rounds/converged）
POST /api/runs                { scenarioId, seed, rounds?, params?, demoInjection? }
GET  /api/runs/:id            meta + result + rounds + interventions
GET  /api/runs/:id/stream     SSE
POST /api/runs/:id/intervene  { type: pause|resume|setGoal|injectEvent, ... }
```

### SSE 时序

不用内存订阅表，直接读盘上的 `trace.jsonl`，因此 CLI 起的局、重启前的局都能接上：

1. 立刻写响应头并 `flushHeaders()`，先发一行注释维持连接；
2. 全量读 `trace.jsonl`，按 `seq` 顺序重放：`run.start → meta`、`settle → round`、`intervene → intervene`、`terminate → done`；
3. 未见 `terminate` 就每 120ms 只解析新增行（记录已处理行号，不重复推）；
4. 见到 `terminate` 发 `done` 并 `res.end()`；25 次轮询仍读不到文件则发 `error` 后关闭；
5. 轮询定时器 `unref()`，客户端断开时清掉，不留悬挂句柄。

`intervened` 按 `intervene` 事件出现的轮次集合标记到对应的 `round` 载荷上，面板不自己猜。

### 演示档 g=0.6

`POST /api/runs` 带 `demoInjection: 'g06'`（仅 governance）时，场景以 `subsidy=0` 开局；引擎 `onEvent` 收到第 1 轮 `round.end` 后调用 `engine.intervene(runId, {type:'injectEvent', path:'payoff.data.subsidy', value:0.6})`，动作在第 2 轮 `drain()` 时落地，生成 diff 并写 `intervene` 事件。验收脚本据此断言贡献从 0 抬到 400，且同种子对照局同期仍为 0。

### M4 占位

顶部的「降级」徽章与 `.pill.degraded` 灰显样式已经就位，值恒为 0。M4 在 `agent.intent` 载荷补 `channel`、`latencyMs`、`degraded` 后，面板把每一轮的降级计数与真实延迟点亮即可，不需要改结构。

## M4 模型通道

### 分层与注入

引擎不认识任何 SDK：`runSimulation(scenario, { channel, intent, llmTimeoutMs, breakerMs })`，`intent` 是 `async ({ scenario, agent, round, lastStrategies, history, seed }) => ({ ok, strategy, distribution? }) | { ok:false, reason }` 的函数式端口。适配器 `src/adapter/llm.js` 实现它（DSH `host.llm.stream` 优先、OpenAI 兼容 HTTP 兜底），所以 `engine` 依旧不 import `adapter`。

### 通道选择

`detectRoute({ host, env })`：有 `host.llm.stream` → `{ engine:'llm', via:'host' }`；有 `GAMESIM_LLM_API_KEY` → `via:'http'`；都没有 → `{ engine:'solver' }`。Key 只从环境变量读，不写文件、不进 trace、不进报告。

### 时间预算

| 层级 | 机制 | 默认值 |
|---|---|---|
| 单次调用 | 适配器 `AbortController` + `Promise.race` | 8000 ms |
| 单次调用兜底 | 引擎 `withDeadline` 再包一层，端口卡死也不拖住整局 | `llmTimeoutMs` |
| 整局 | 超过 `breakerMs` 后剩余轮次全部走 solver，并记 `breakerAtRound` | 75000 ms |

两层超时都故意不 `unref` 定时器：它们是「必须等人」的，提前放空事件循环会让测试与 CLI 直接假完成。

### 降级矩阵

| 情况 | 判定 | 兜底 | 记录 |
|---|---|---|---|
| 超时 | 适配器或引擎超时 | 上一轮策略 / 首轮均匀 | `degradedReason=LLM_TIMEOUT` |
| 网络错、HTTP 非 2xx | 抛错并带 `reason` | 同上 | `LLM_ERROR` |
| JSON 修不回来 | 本地修复失败 | 同上 | `LLM_BAD_JSON`，附 `raw` 前 400 字符 |
| 策略越界 | 不在 `agent.strategies` 里 | 同上 | `LLM_OUT_OF_RANGE` |
| 全局熔断 | 耗时 > `breakerMs` | 后续全部 solver | `LLM_BREAKER` + `breakerAtRound` |
| 无通道 | `route()` 回 solver | 整局 solver | 无降级，`channel=solver` |

兜底只用本地数据，不做任何重试；`fallback` 字段标明是 `previous` 还是 `uniform`。

### 落点

- `agent.intent.payload`：`engine`、`channel`（请求通道）、`degraded`、`degradedReason`、`latencyMs`、`fallback`；
- `foldEvents` 在轮次上汇总 `degraded`、`degradedCount`、`latencyMs`、`engines`；
- `terminate.payload`：`channel`、`degradedRounds[]`、`degradedIntents`、`breakerAtRound`、`elapsedMs`、`avgLatencyMs`、`maxLatencyMs`；
- `summary.csv` 逐行写 `engine,channel,...,degraded,intervened,latencyMs`；
- `report.md` 增「通道与降级」小节与逐轮降级数/延迟列，锚点规则不变；
- 面板：通道徽标、降级计数（>0 才灰显）、平均延迟、逐轮降级/延迟列，`degradedCount>0` 的行标黄。

### 混排

`channel='mixed'` 时按角色顺序奇偶分配：偶数位走 llm、奇数位走 solver，同轮两种来源并存，`engine` 字段逐条标明，便于在同一局里对比。

### 覆盖

- `test/adapter.llm.test.js`：路由、JSON 修复、策略校验、host 流、HTTP SSE 分片、超时、坏 JSON、无通道（9 项）；
- `test/engine.llm.test.js`：正常流式、8s 硬超时、坏 JSON 降级、75s 熔断、mixed 混排、solver 不受影响（6 项）；
- `test/panel.server.test.js`：带通道的面板载荷、无通道时降级说明；
- `scripts/acceptance/llm-latency.mjs`：本机 SSE 桩服务跑真实 fetch 路径，验 AC3 与熔断（11 项）。
## M5 宿主集成

插件同时是 DSH bundle 与 web client：`package.json` 的 `dsh.bundle.patch` 指向仓库根的 `cordis.patch.yml`，`dsh.client` 声明 `platform: web`、`immediately: true`，并 `inject` 侧边栏包 —— 页签所属的 `sidebar.right.pane.tab` 由 `@deepseek-ai/dsh-client-ui-sidebar-right` 提供，不注入就可能在它挂载前解析不到该 slot。

### 入口与冲突让位

`ctx.commands.register()` 在同一 scope 内重名会抛错，所以 `/sim` 先调 `ctx.commands.list(agent)` 查名字：已被别的插件占用就跳过注册并记 `gamesim.command.skipped`，不覆盖、不抛错。`gamesim.list` / `gamesim.show` 带插件前缀，保持无条件注册。

命令 handler 的返回是 `{ kind: 'success' | 'error', text }`：失败也返回文本而不是抛出，否则一整轮对话都会被异常打断。

### 工具面

`ctx.tools.register()` 注册四个工具，参数 schema 全部 `additionalProperties: false` 且 `required` 明确：`gamesim_run`（`text` 必填，`scenarioId`/`seed`/`rounds`/`channel` 可选覆盖文本推断）、`gamesim_list`、`gamesim_show`（`runId`）、`gamesim_intervene`（`runId` + `type`）。工具与命令共用同一条推演路径：`nl.parseSlots` → `engine.run` → 摘要文本。

### 槽位解析（离线）

`src/adapter/nl.js` 是纯函数：五组关键词命中数决定场景（并列时 `ambiguous: true`），正则抽 `seed=N`、`N 轮`、通道词（模型/LLM → `llm`，混排/mixed → `mixed`）。轮次按 `maxRounds`（默认 24）截断。CLI、命令、工具三处入口复用同一份解析，不各写一套。

### 作业进度环

`ctx.jobs.start({ owner, kind: 'gamesim', label, run })` 的 `run(job)` 里跑整局，逐轮把「第 N 轮最大增益」写进 `job.updateProgress` 与 `job.append`。只有一份 task：作业分支与同步分支共享同一个 `task(progress)`，不会因作业不可用而跑两遍（`withJob` 早期的双跑 bug 由 `test/host.dshHost.test.js` 的计数断言守住）。没有 `ctx.jobs` 或 `start` 抛错时，退回同步执行，命令输出不变。

### llm 注入

`src/adapter/dshLlm.js` 把 `ctx.llm.stream` 包装成项目内的 LlmPort：消息从 `{role, content: '文本'}` 转成 `{role, content: [{type:'text', text}]}`，chunk 归一化成 `{ delta }`（识别 `text-delta` / `delta` / `content` 三种形态），`finish` 处收尾，`signal.aborted` 时停止消费。`createLlmChannel({ host })` 看到 `host.llm` 就走 `via: 'host'`，于是没有 `GAMESIM_LLM_API_KEY` 也能用 `channel: llm|mixed`。

### 浏览器壳与面板地址

`client.js` 是 `window.__ModuleLoader__.load({ id, factory })` 形态，React 从模块表 `require('react')` 取，不 import 任何 `@deepseek-ai/*`、不 import `node:*`、不碰 `src/adapter/`（三条都由 `test/host.manifest.test.js` 静态扫描守住）。组件只做一件事：`fetch('/gamesim/panel-url')` 拿宿主动态分配的端口，成功后 `iframe` 嵌入，失败给「先跑一次 /sim」的提示。

宿主侧同路由 `/gamesim/panel-url` 由 `ctx.inject(['webServer'], …)` 注册 —— 一次性 `ctx.get('webServer')` 在 Cordis 异步激活时会静默漏掉服务，插件就永远拿不到地址。

### 验收分工

| 层 | 证据 |
|---|---|
| 单元 | `test/host.dshHost.test.js`（9 项，假 ctx 覆盖命令/工具/作业/路由/llm/卸载）、`test/adapter.nl.test.js`（4）、`test/adapter.dshLlm.test.js`（4）、`test/host.manifest.test.js`（6） |
| 进程内真机 | `scripts/acceptance/host.mjs`（11 项）：真 `node:http` webServer、真面板端口、无 Key 无网络下命令行与工具两条入口各跑一局，产物齐全、SSE 出 3 帧、卸载后面板停听且 `.game-sim` 保留 |
| 安装态 | `plugin_manager install_bundle` → `application: restart-required`；profile `package.json` 出现 `@local/dsh-game-sim: link:…` 并被列入 `dsh.profile.bundles`；`remove_bundle` 后重新 `install_bundle` |
| 未验证 | 浏览器页签的实际渲染，以及重启后 `/sim` 在运行中会话里的表现 —— 本会话不能重启 DSH，也不能截图侧边栏 |
### 同源面板（B 方案，替换独立端口）

面板不再常驻 57410 端口：宿主把同一个请求 handler 挂到 `dsh-host-webserver` 上。

| 路由 | 形态 | 用途 |
|---|---|---|
| `/gamesim` | `kind: 'prefix'` | 面板页面与接口，匹配 `/gamesim/panel`、`/gamesim/api/*` |
| `/gamesim/panel-url` | `kind: 'exact'` | 告诉浏览器壳去 `/gamesim/panel`；exact 先于 prefix 命中 |
| `/gamesim/panel` | prefix 内 | `index.html`，脚本改 `./app.js` 相对引用 |
| `/gamesim/panel/**`、`/gamesim/assets/**` | prefix 内 | 静态资源，路径穿越按 `resolve + startsWith` 拦住 |
| `/gamesim/api/*` | prefix 内 | health / scenarios / runs / POST / intervene / stream / events |

`createPanelServer` 与 `createPanelHandler` 是同一个工厂的两种出口：前者 `start()` 里 `listen`（独立 CLI 用），后者直接返回 `handle(req,res)`（宿主用）。`basePath` 选项在 `routeOf()` 里剥前缀，路由判定只有一份，不会两套漂移。

**为什么用 handler 而不是 `resource(request)`**：`resource` 只放行 GET/HEAD，其余 405；面板要 `POST /api/runs` 与 `POST /intervene`，只能走 Node 原生 handler。

**SSE 与压缩**：`dsh-host-webserver` 的 gzip 中间件明确跳过 SSE，且路由 handler 自己持有 `res`，没有响应缓冲层。为防中间层或反代缓冲，另补一条增量游标 `GET /gamesim/api/runs/:id/events?after=<seq>`：读 `trace.jsonl`，只回 `seq > after` 的事件（单次上限 500），返回 `{ events, next, done }`，前端据此续拉。

**主题**：`src/panel/index.html` 的 8 个变量写成 `var(--dsw-alias-*, 默认色)`（`bg-base` / `bg-layer-1` / `border-l1` / `label-primary` / `label-tertiary` / `brand-primary` / `label-warning` / `label-success`），在 DSH 里跟随主题，在独立网页里回落到原色，不需要两套 CSS。

**降级**：没有 `webServer`（或 `mountPanel` 抛错）时才 `createPanelServer` 起独立端口，`/gamesim/panel-url` 的 `standalone` 字段带回那个地址；浏览器壳先取 `url`，没有才用 `standalone`。