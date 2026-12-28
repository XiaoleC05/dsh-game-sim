# dsh-game-sim

一个模型提方案，几个模型按预设标准串联审查，链末裁决。全 PASS 提前收工，出现异议就逐条采纳或驳回。**没有 API Key 也能跑完全程。**

[![repo-check](https://github.com/XiaoleC05/dsh-game-sim/actions/workflows/repo-check.yml/badge.svg)](https://github.com/XiaoleC05/dsh-game-sim/actions/workflows/repo-check.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node >= 22](https://img.shields.io/badge/node-%3E%3D22-339933)

> 兼容 DSH 0.4.0-rc.1 · 当前版本 0.12.0 · 源码 [XiaoleC05/dsh-game-sim](https://github.com/XiaoleC05/dsh-game-sim) · [变更日志](CHANGELOG.md) · [MIT 许可](LICENSE)

[快速开始](#快速开始) · [装进 DSH](#装进-dsh) · [能做什么](#能做什么) · [接真实模型](#接真实模型) · [项目结构](#项目结构) · [文档](#文档) · [协议](#协议)

DSH 插件，也能独立跑。解决的是「单个模型说的方案，没人复核就直接用了」——把审查做成流水线，把异议、理由和 Token 花销全部留痕，事后能回放、能追问、能从任意节点分叉重跑。

```
节点    M1:pass M2:pass M3:pass M4:skipped
走向    MN-1 早停，M4 未执行
指标    通过率 100.0% · 异议率 0.0% · 闭环率 不适用 · 节省率 3.0%
Token   1254/120000
```

> 上面是离线 `sim` 通道的实测输出。`sim` 是确定性模拟，数字只证明管线与口径能跑通，**不代表任何真实模型水平**。

![Cascade 控制台预览](docs/assets/preview.png)

## 快速开始

前置要求：Node ≥ 22。不需要数据库、不需要 Redis、不需要 API Key、不需要构建步骤。

```bash
git clone https://github.com/XiaoleC05/dsh-game-sim.git
cd dsh-game-sim
node bin/cascade.js run --question "单体订单系统要不要拆微服务？" --scenario architecture --channel sim
```

跑完会打印轨迹摘要与最终方案，产物落在 `./.cascade/`。想看界面：

```bash
node bin/cascade.js panel --channel sim   # http://127.0.0.1:57510/panel/
```

验证安装：

```bash
npm test                         # 221 项单元/集成/视图级测试
npm run accept:cascade           # 20 项离线验收，不联网
```

## 装进 DSH

目标基线为 DSH `0.4.0-rc.1`（`engines.dsh: ^0.4.0-rc.1`），需要 DSH `0.4.0-rc.1` 或更高的 `0.4.x`；仍在使用 DSH `0.3.x` 的请留在插件的 `0.11.2`，DSH `0.2.x` 请继续用 `0.9.1`。

唯一安装源是独立仓库 GitHub Releases：tag `game-sim-v0.12.0`，资产 `local-dsh-game-sim-0.12.0.tgz`（显示名与 panel id 兼容历史命名）。在 [GitHub Releases](https://github.com/XiaoleC05/dsh-game-sim/releases) 找到该 tag 下载资产，在下载目录执行安装命令。

```powershell
dsh plugin add ./local-dsh-game-sim-0.12.0.tgz
```

Workbench 受管的 `game-sim` 可在工作台插件管理中检查更新：0.12.0 高于 0.11.2，在 0.12.0 Release 发布后更新器会将其识别为可用更新；实际替换及旧版本是否保留以目标宿主实机结果为准，升级前请备份自定义配置和任务数据。也可在 DSH 插件管理页添加安装包的绝对路径，开发时用源码目录的绝对路径。安装结果为 `applied` 时立即生效，为 `restart-required` 时按提示重启。

升级前备份自定义配置和任务数据。安装时如返回 `already-installed`，在同一 profile 中移除旧包后再添加新版。

插件激活后有四个入口，显式选择 `channel: sim` 即可离线使用，无需 API Key；默认是严格模式，要求真实通道可用。

| 入口 | 形态 | 作用 |
|---|---|---|
| `/cascade <一句话>` | 命令 | 起一局，回轨迹与终稿 |
| `/cascade-list`、`/cascade-show <taskId>` | 命令 | 列任务、读报告 |
| `cascade_run` / `cascade_list` / `cascade_report` / `cascade_ask` / `cascade_eval` / `cascade_cancel` | 工具 | 模型自己调，参数 schema 闭合 |
| 侧边栏「多模型协作」 | 浏览器页签 | 六个入口；协作走 Harness RPC，协同推演/模型评测/历史内嵌 `/cascade/panel/` |

## 多模型协作

侧边栏「多模型协作」（`panelId` 仍为 `cascade`）有六个入口：

| 入口 | 实现 | 行为 |
|---|---|---|
| 同题对比 | client.js React + Harness RPC | 同一个问题发给每个选中模型，各自独立作答，按勾选顺序返回结果 |
| 智能分工 | 同上 | 每行一个任务（最多 16 行），按 `[代码]`/`[文档]`/`[审查]`/`[通用]` 或关键词判定类型；优先分给声明该类型（`prefer`）的模型，其次未限定类型的模型，再按（已分任务数 + 1）× 近期平均耗时均衡分配；不会自主规划或拆解任务 |
| 接力复核 | 同上 | 按勾选顺序串行；后一个模型看到原始任务与上一棒结果，并被要求复核修订；某棒未完成即停止 |
| 协同推演 | iframe | 内嵌 `/cascade/panel/`，初始 hash `#/setup` |
| 模型评测 | iframe | 内嵌 `/cascade/panel/`，初始 hash `#/eval` |
| 历史 | iframe | 内嵌 `/cascade/panel/`，初始 hash `#/history` |

前三个入口只经 `ctx.connection.rpc.call('/harness-settings', method, data, signal)` 调 Harness owner RPC：

- `overview.tasks` 是目标会话的唯一来源，不会隐式使用当前聊天。
- 模型由 `load` 的 engines 与 `ctx.remote.models.catalog()` 的 groups 按 `provider/model` 去重合并；原生引擎模型只取 catalog，外部引擎合并两边。
- 提交前校验 2–4 个不重复模型、非空 prompt（≤12000 字）与分工 ≤16 行；`routes` 保持勾选顺序，只有分工附带 `prefer`。
- 运行中可取消，取消时 abort 传给 RPC 的 signal；错误码映射中文；提交期间禁用重复提交；切换页签或离开页面会 abort。
- 插件客户端根 `inject` 只声明 `['slots']`；`connection`、`remote`、`remote:models` 通过可选 `ctx.inject` 子作用域接入。缺少这些服务时协作页显示未连接提示，Cascade iframe 仍可用；manifest 的 `dsh.client.inject` 同步加载 connection 与 API remotes 客户端包。

iframe 入口用 hash 定位控制台内部视图，面板原有八个视图、只读/共享与内部详情路由都保留，进入后仍可在 iframe 里切换。Workbench 激活时（`__DSH_WORKBENCH_ACTIVE__`）隐藏侧栏自入口，standalone 安装保留原入口。

可选协作服务：`ctx.provide('collaborationNavigation', { open(view) })` 接受 `compare`、`assign`、`relay`、`setup`、`eval`、`history`，必要时先 `layout.selectPanel('cascade')`；宿主提供 `dshWorkbenchSummaries` 时注册 `collaboration` 摘要（扁平字段：`headline`、`view`、`totalRuns`、`busyRuns`、`lastStatus`、`updatedAt`）。

工作区解析：显式 `workspace` 配置优先；留空时会话命令、工具与评测取 DSH `workingDirectory.get(session)`，再回退 `session.header.cwd`；面板入口没有会话，使用 `workingDirectory.defaultDirectory`（最后回退进程 cwd）。相对 `storageRoot` 基于解析后的工作区，绝对路径原样使用。

## 能做什么

**一句话起一局**：`/cascade 单体订单系统要不要拆微服务？半年内交付`。队列 3–5 个模型，首位提案、中间审查、末位裁决。

**全票通过就提前收工**：审查全 PASS 时在 MN-1 早停，MN 记 `skipped` 但保留在轨迹里，省下的 Token 单独算给你看。

**有异议就逐条处理**：任一 DISAGREE 进入链末裁决，终稿必须写清每条异议采纳还是驳回、理由是什么。没回应的会自动补写一次。

**跑挂了不用从头来**：单节点失败会暂停，重试只重跑失败节点及其后续。也能从任意已完成节点分叉——只改队列或警戒线时，分叉点之前的产物直接复用，不重新烧 Token。

**防互相点头**：送审文本匿名（不带前序模型名与厂商），审查必须先列 1–2 条风险再给结论，上下文按节点裁剪而不是全量转发。

**事后能查**：每局落 `trace.jsonl`（事件流）、`replay.jsonl`（完整提示与原始响应）、`snapshot.json`、九节决策报告。追问「这条异议为什么被驳回」只读落盘记录，不重新请求模型。

**定量对照**：32 个用例、三组对照（单模型直出 / 无技能串联 / 预设技能+盲审）加一组全量上下文消融，算检出率、幻觉抑制率、闭环率、早停节省率。

```bash
npm run cascade:eval -- --cases arch-01,debt-01 --channel sim
```

## 接真实模型

真实通道按配置顺序选：`relay`（OpenAI 兼容中转站）→ `anthropic`（原生 Messages API）→ `dsh`（宿主 provider 路由）。显式真实通道缺条件或 `auto` 没有真实通道时默认报 `CHANNEL_UNAVAILABLE`，不静默回落；只有显式 `channel: sim`，或 `auto` 配 `allowSimFallback: true`，才使用离线模拟。每次运行前都会重新解析通道，并把通道、回落标记与原因写入快照、报告、命令/工具结果与 eval 记录。

```bash
export DSH_CASCADE_RELAY_BASE_URL=https://api.example.com/v1
export DSH_CASCADE_RELAY_API_KEY=sk-...
```

Key 只从配置或环境变量读，不进轨迹、不进报告。队列里写 `provider/model`，例如 `claude-code/claude-opus-5-5`；只写裸模型名时用 `defaultProvider` 补路由。模型池启动时问宿主要，3 秒拿不到用兜底表。

常用配置：

| 键 | 默认 | 作用 |
|---|---|---|
| `channel` | `auto` | `auto` / `dsh` / `relay` / `anthropic` / `sim`；默认严格，显式 `sim` 仍可用 |
| `allowSimFallback` | `false` | 仅允许 `auto` 无真实通道时回落 `sim`，并记录 fallback 原因 |
| `workspace` | 会话/默认工作区 | 产物落盘位置；显式配置优先，留空按会话工作区解析 |
| `storageRoot` | `.cascade` | 轨迹根目录；相对工作区，绝对路径原样 |
| `standaloneGraceMs` | `1500` | 等宿主注入 webServer 后才起独立端口 |
| `tokenLimit` | `60000` | Token 警戒线，超线不再启动新节点 |
| `nodeTimeoutMs` | `60000` | 单节点等待上限 |
| `requireAuth` | `false` | `true` 时拒绝自报身份，必须带有效令牌 |
| `panel` / `route` | `true` | 关掉页面或宿主路由 |

完整配置项、环境变量、限额与 CLI 参数见 [docs/CONFIG.md](docs/CONFIG.md)。

## 控制面板

八个视图：新建任务、历史、运行看板、轨迹详情、差异对比、指标、回放、评测。零构建原生 JS + 手写 SVG，不引打包链。从多模型协作中心进入时初始 hash 为 `#/setup`、`#/eval` 或 `#/history`；其余视图在面板内切换。

- 首屏先给健康度汇总，明细下沉；搜索防抖，筛选与搜索词刷新后保留
- 运行看板实时推送节点事件与模型逐字增量，可中止（二次确认）
- 删除任务要原样输入任务 id；改公共空间前提示影响范围
- 私有/公共醒目标识，共享名单可增删；写操作只对所有者出现
- 各视图标数据更新时间；401/403/404/409 翻译成原因与建议动作，带请求标识
- 页面不可见时暂停轮询

## 项目结构

```
index.js               插件入口，转交 src/cascade/host.js
client.js              多模型协作中心：六个入口、Harness RPC 表单与 Cascade iframe 宿主
bin/cascade.js         独立 CLI：run / list / show / eval / panel
src/cascade/
  shared/              常量、类型、提示标记、模型标识
  gateway/             四条通道、预清洗、信封解析、超时退避、备选模型、Token 预算
  engine.js            级联状态机：早停、裁决、重跑、分叉、上下文裁剪
  runs.js              运行登记处：事件广播、逐字增量、中止信号
  snapshot.js          事件流折叠重建快照
  router.js            节点提示组装与盲审校验
  evidence.js          溯源树、异议判定、补写
  compose.js diff.js metrics.js   终稿合成、三类差异、四项指标
  pool.js              模型池、队列校验、跨厂商挑选、模型发现
  task.js store.js auth.js        任务构建、原子落盘、权限与审计
  panel/               同源控制台：api / 八个视图 / 共享组件 / 三张手绘 SVG
  eval/                32 个用例、三组对照、全量上下文消融
  host.js              DSH 接线：命令、工具、路由、降级
docs/                  规格、接口、配置
scripts/acceptance/    离线验收
test/                  单元、集成、视图级与依赖守卫
```

分层方向单向：`shared ← gateway / router / engine ← panel / host`。浏览器侧模块不引 `node:*`，`engine` 的时钟可注入、不用真随机。由 `test/repo.deps.guard.test.js` 静态扫描守住。

## 文档

| 文档 | 内容 |
|---|---|
| [docs/CASCADE.md](docs/CASCADE.md) | 级联规则、状态机、落盘、指标口径、评测方法、已知限制 |
| [docs/API.md](docs/API.md) | HTTP 接口全表、SSE 事件、鉴权与错误码 |
| [docs/CONFIG.md](docs/CONFIG.md) | 配置项、环境变量、通道选择、限额、CLI、落盘位置 |
| [CONTRIBUTING.md](CONTRIBUTING.md) | 开发环境、测试、提交与 PR 规范 |
| [ROADMAP.md](ROADMAP.md) | 已完成、待补、需要外部条件才能做的事 |
| [CHANGELOG.md](CHANGELOG.md) | 版本变更 |

## 项目状态

当前版本为 0.12.0，目标基线为 DSH `0.4.0-rc.1` 的插件契约（`engines.dsh: ^0.4.0-rc.1`）。仓库测试通过；已在安装的 DSH 0.4.0-rc.1 运行时上用真实 cordis + dsh-host-webserver 完成宿主接线冒烟（面板路由与引导接口 200、命令与工具注册、工作区落盘），未在桌面 GUI 中做端到端交互验证。

限制见 [docs/CASCADE.md](docs/CASCADE.md)。

- 仓库里所有评测数字都来自离线 `sim` 通道。真实模型重跑需要你自己的 API Key 或宿主 llm 服务，本仓库不附带任何实测模型结果。
- 32 个用例只够证明管线与口径成立，不足以下统计结论。
- 浏览器页签的实际长相只能在真机 DSH 里看；仓库测试守住的是接口契约与静态资源可达性。
- 断点续接覆盖「节点已完成、进程重启后重跑剩余节点」，不支持模型调用中途打断续跑。

## 贡献

贡献流程和协作规则见 [CONTRIBUTING.md](CONTRIBUTING.md) 与 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。源码与问题跟踪在 [XiaoleC05/dsh-game-sim](https://github.com/XiaoleC05/dsh-game-sim)。

## 协议

[MIT](LICENSE)。
