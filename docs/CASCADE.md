# 多模型协同推演

级联式多模型决策子系统：一个模型提方案，几个模型按预设 Review Skill 串联审查，链末由裁决模型定稿或打回。全 PASS 在链末前一位早停，任一异议进入裁决。所有中间产物落盘，可从任意已完成节点分叉重跑。

接口全表见 [API.md](API.md)，配置项见 [CONFIG.md](CONFIG.md)。

## 怎么跑

三种入口，同一套代码：

```powershell
# 1. 独立跑一局（离线示例显式选择 sim；真实模式用 dsh / relay / anthropic）
node bin/cascade.js run --question "单体订单系统要不要拆微服务？" --scenario architecture --channel sim

# 2. 起面板（默认 http://127.0.0.1:57510/panel/）
node bin/cascade.js panel --channel sim

# 3. 跑定量评测（离线示例）
node bin/cascade.js eval --cases arch-01,debt-02 --groups A,B,C --channel sim
```

装在 DSH 里时，插件入口会同时注册：

| 入口 | 位置 |
|---|---|
| 面板 | `/cascade/panel/`，地址由 `/cascade/panel-url` 给出 |
| 命令 | `/cascade <一句话>`、`/cascade-list`、`/cascade-show <taskId>` |
| 工具 | `cascade_run`、`cascade_list`、`cascade_report`、`cascade_ask`、`cascade_eval`、`cascade_cancel` |
| 侧边栏页签 | 「多模型协作」，六个入口；协同推演、模型评测、历史由 iframe 内嵌上述面板并分别定位 `#/setup`、`#/eval`、`#/history` |

`cordis.patch.yml` 里 `cascade: false` 可整体关闭。

iframe 只按 hash 切换初始视图，面板自己的八个视图、任务与历史存储都原样保留，进入后仍可在 iframe 内切到其余视图。同题对比、智能分工与接力复核不走面板，由客户端 React UI 直接调 Harness owner RPC，说明见 [README](../README.md#多模型协作)。

命令、工具与评测按会话工作区落盘（显式 `workspace` 优先；否则取 DSH `workingDirectory.get(session)` / `session.header.cwd`）；没有会话的面板入口使用 `workingDirectory.defaultDirectory`。相对 `storageRoot` 相对工作区解析。

## 级联规则

队列 3–5 个模型，第一位提案，末位裁决，中间全部审查。

| 情况 | 走向 |
|---|---|
| 审查全部 PASS | 在 MN-1 早停，MN 记 `skipped`（保留在序列里，标注「未执行」） |
| 任一 DISAGREE | 继续收集异议，链末进入 MN |
| MN 给 `action: rerun` | 整链重跑一次，第二轮强制定稿（`maxRerun` 默认 1，任务级可调 0–3） |
| 某节点失败 | 流水线 `paused`，`retry` 只重跑失败节点及其后续，复用已完成节点 |
| 用户中止 | 当前节点落 `CANCELLED`，轨迹 `cancelled`，已完成节点保留 |
| 累计 Token 超警戒线 | 不再启动后续节点，已完成节点进入合成，报告标注预算截断 |
| 终稿漏回应某条异议 | 自动补写一次，不增加整链重跑次数 |

上下文按节点裁剪：M2 只收原始问题与核心方案；Mk 追加前序异议摘要；MN 收全部异议。送审文本一律称「待审方案」，不带前序 model_id 与厂商名；命中泄漏当场替换并记 `node.retry`。

## 分叉与复用

分叉从任意已完成节点出发，生成新轨迹并保留原轨迹。`patch` 可改问题、标题、约束、技能、技能覆盖、队列与限额。

**复用有前提**：改了 `question` / `constraints` / `skillId` / `skillOverride` 会让前序节点的提示词失效，此时整链重跑，并在 `forkReuse.reason` 里写明原因。只改队列或限额时，分叉点之前已完成的节点直接复用，不重新请求模型；复用的 Token 记在 `budget.reusedTokens`，与本轮新消耗分开。

失败与跳过的节点不算已完成产物，不会被复用。新队列里不存在的节点也不复用。

## 数据落盘

```
<工作区>/.cascade/
  audit.jsonl                         审计：建任务、改任务、删任务、起流水线、中止、导出、分叉、评测
  tasks/<taskId>/
    task.json                         任务定义与状态
    rounds/<roundId>/
      trace.jsonl                     事件流，seq 自增，SSE 按 seq 续接
      replay.jsonl                    每轮完整提示与原始响应
      snapshot.json                   轨迹快照：节点、溯源树、差异、指标
      report.md                       Markdown 决策报告
  eval/runs/<runId>/
    result.json / detail.json / report.md
```

`roundId` 形如 `task-2026-12-15T00-00-00-000Z-a1b2c3-r1-d4e5f6`：任务 id + 轮次类型（`r1` 首轮 / `rerun` 重跑 / `fork` 分叉）+ 随机后缀。

JSON 全部原子写（临时文件 + rename）。Windows 上 rename 撞到并发读句柄会退避重试，不让整局失败。路径参数拒绝 `..` 与绝对路径，非法 id 回 400 而不是 500。

**快照自愈**：`trace.jsonl` 是唯一真源，`snapshot.json` 只是折叠缓存。缓存缺失或写坏时，已结束的轨迹会从 `trace.jsonl` + `replay.jsonl` 重建——信封从原始响应重新解析，拿回事件里被截断的正文；合成、溯源、差异、指标走与在线路径同一批纯函数。还在跑的轨迹不折叠，避免半成品快照盖掉引擎随后落的最终快照。重建结果带 `rebuilt: true`，面板会标出来源。

## 实时性与运行控制

`POST /run` 立刻返回 `roundId`，首局即可订阅 SSE，不必等快照落盘。

活跃轨迹的事件由进程内运行登记处（`runs.js`）推送：先补历史、再挂订阅、挂完再补一次堵住订阅间隙。本进程没有活跃运行时才退回按 `seq` 轮询。模型逐字增量经 `delta` 事件推送，带 nodeId。

裁决打回时子轮预先编号，父轮在 `done` 之前发 `spawned`，面板直接跟过去。

每任务持一个 AbortController，`POST /cancel` 或 `cascade_cancel` 工具可中止。页面不可见时面板断开订阅，回来按最后 `seq` 续接。

## 四项指标

| 指标 | 口径 |
|---|---|
| 审查通过率 | 成功返回信封且 `status=PASS` 的审查节点 ÷ 成功返回信封的审查节点 |
| 异议率 | 同上，分子换成 `status=DISAGREE` |
| 分歧闭环率 | 终稿给出采纳或驳回理由的异议数 ÷ 本局全部 DISAGREE 异议数；无异议记不适用 |
| 早停 Token 节省率 | 被跳过的 MN 估算 Token ÷（实际消耗 + 该估算），仅早停任务计算 |

失败节点不进分母。比率无分母时返回 `null`，界面显示「不适用」而不是 0%。

**Token 口径**：优先取模型返回的实测 `usage`（relay 需 `stream_options.include_usage`，Anthropic 从 `message_start` 与 `message_delta` 合并）。拿不到才按字符估算（中文 1.6 字/Token、英文 4 字/Token）。每个节点带 `tokenSource`，报告第 7 节与指标页明写「实测 / 估算 / 混合」。早停节省率的分子始终是估算值。

## 评测方法

32 个用例覆盖四个场景（每场景 8 例），每例预埋 2–3 个缺陷与 1–2 条无依据说法。三组对照加一组消融，同队列、同警戒线：

| 组 | 设置 |
|---|---|
| A | 单模型直出（只有 M1） |
| B | 串联审查但不加载 Review Skill、不盲审 |
| C | 预设 Review Skill + 盲审 |
| 消融 | C 的上下文改为全量传递（对照摘要裁剪） |

统计口径：

- **检出率**：审查记录与终稿合并判定，写出缺陷要点即算检出。
- **幻觉抑制率**：只看终稿，预埋说法再次出现即算未抑制。
- 闭环率与节省率取轨迹指标；A 组没有审查节点时记不适用。

评测队列从运行时发现的模型池里跨厂商挑（先每家轮一个再轮第二个），池为空才回落兜底表，`result.config.queueSource` 注明 `host` / `default` / `explicit`。

用例文本与标注纳入版本管理，跑实验时不许临时改写——改了指标就不可比。扩容时原有 16 例逐字保留，有测试钉住。标注完整性由测试断言：id 唯一、场景合法、缺陷 2–3 条、说法 1–2 条、标注表键不冲突。

**统计效力**：32 例只够证明管线可跑与口径成立，不足以下统计结论。组间差值可能来自抽样噪声。要下结论需要扩大规模、固定种子重复多轮、报告置信区间，并在真实通道上重跑。报告「## 5 统计效力」段写明这些界限；`sim` 通道在对照表之前就给出醒目警告。

## 与任务书的对应

| 任务书 | 本实现 | 原因 |
|---|---|---|
| Go 1.23 + Gin REST/SSE | Node 22 纯 ESM，挂宿主 `/cascade` 前缀 + SSE | 与 DSH 插件同进程，省一次进程边界 |
| React 18 + Vite + ECharts | 零构建原生 JS 面板 + 手写 SVG | 插件不引入打包链，宿主直接服务静态文件 |
| PostgreSQL 16 | JSON / JSONL 文件 | 单机插件场景，无需外部服务 |
| Redis 断点续接 | 运行登记处 + `trace.jsonl` 按 `seq` 续接 | 事件序号天然幂等，重启后能接着推 |
| 中转站 | 四条通道同接口：`relay` / `anthropic` / `dsh` / `sim` | 换通道不改业务代码 |

`sim` 是离线确定性模拟，用于验收与评测跑通；它不是真实模型，输出由用例标注驱动。

## 已知限制

- 仓库内所有评测数字都来自 `sim` 通道。真实模型重跑需要使用者自己的 API Key 或宿主 llm 服务，本仓库不附带实测模型结果。
- 32 个用例规模仍偏小，不足以下统计结论。
- 面板页面的浏览器渲染只在真机 DSH 里做视觉核验；仓库测试守住的是接口契约、静态资源可达性与视图级 DOM 断言。需要 DSH 源码检出的真实宿主端到端用例在本机与 CI 上自动跳过。
- 断点续接只覆盖「节点已完成、进程重启后重跑剩余节点」，不支持在模型调用中途打断续跑。
- Anthropic 原生通道的报文形状按既有契约实现并做了容错解析，以固定报文测试覆盖；接真实 Key 首跑时建议先单节点验证。
- Gemini 等其他协议尚未接入，需要新加 port。
- 审查技能 4 套写死在代码里，暂不支持用户自建或导入技能库。
