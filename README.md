# dsh-game-sim

一个模型提方案，几个模型按预设标准串联审查，链末裁决。全 PASS 提前收工，出现异议就逐条采纳或驳回。**没有 API Key 也能跑完全程。**

[![CI](https://github.com/XiaoleC05/dsh-game-sim/actions/workflows/ci.yml/badge.svg)](https://github.com/XiaoleC05/dsh-game-sim/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node >= 22](https://img.shields.io/badge/node-%3E%3D22-339933)

DSH 插件，也能独立跑。解决的是「单个模型说的方案，没人复核就直接用了」——把审查做成流水线，把异议、理由和 Token 花销全部留痕，事后能回放、能追问、能从任意节点分叉重跑。

```
节点    M1:pass M2:pass M3:pass M4:skipped
走向    MN-1 早停，M4 未执行
指标    通过率 100.0% · 异议率 0.0% · 闭环率 不适用 · 节省率 3.0%
Token   1254/120000
```

> 上面是离线 `sim` 通道的实测输出。`sim` 是确定性模拟，数字只证明管线与口径能跑通，**不代表任何真实模型水平**。

## 快速开始

前置要求：Node ≥ 22。不需要数据库、不需要 Redis、不需要 API Key、不需要构建步骤。

```bash
git clone https://github.com/XiaoleC05/dsh-game-sim.git
cd dsh-game-sim
node bin/cascade.js run --question "单体订单系统要不要拆微服务？" --scenario architecture
```

跑完会打印轨迹摘要与最终方案，产物落在 `./.cascade/`。想看界面：

```bash
node bin/cascade.js panel        # http://127.0.0.1:57510/panel/
```

验证安装：

```bash
npm test                         # 193 项单元/集成测试
npm run accept:cascade           # 20 项离线验收，不联网
```

## 装进 DSH

需要 DSH `0.3.0-rc.3` 或更高的 `0.3.x`；更早的 `0.2.x` 请继续用插件的 `0.9.1`。

从 [GitHub Releases](https://github.com/XiaoleC05/dsh-game-sim/releases/latest) 下载 Assets 下的 `.tgz`，在下载目录执行安装命令。

```powershell
dsh plugin add ./local-dsh-game-sim-0.10.0.tgz
```

在 DSH 插件管理页也可添加安装包的绝对路径。开发时用源码目录的绝对路径。安装结果为 `applied` 时立即生效，为 `restart-required` 时按提示重启。

升级前备份自定义配置和任务数据。安装时如返回 `already-installed`，在同一 profile 中移除旧包后再添加新版。

插件激活后有四个入口，离线使用无需 API Key。

| 入口 | 形态 | 作用 |
|---|---|---|
| `/cascade <一句话>` | 命令 | 起一局，回轨迹与终稿 |
| `/cascade.list`、`/cascade.show <taskId>` | 命令 | 列任务、读报告 |
| `cascade_run` / `cascade_list` / `cascade_report` / `cascade_ask` / `cascade_eval` / `cascade_cancel` | 工具 | 模型自己调，参数 schema 闭合 |
| 侧边栏「协同推演」 | 浏览器页签 | 内嵌 `/cascade/panel/`，八个视图 |

## 能做什么

**一句话起一局**：`/cascade 单体订单系统要不要拆微服务？半年内交付`。队列 3–5 个模型，首位提案、中间审查、末位裁决。

**全票通过就提前收工**：审查全 PASS 时在 MN-1 早停，MN 记 `skipped` 但保留在轨迹里，省下的 Token 单独算给你看。

**有异议就逐条处理**：任一 DISAGREE 进入链末裁决，终稿必须写清每条异议采纳还是驳回、理由是什么。没回应的会自动补写一次。

**跑挂了不用从头来**：单节点失败会暂停，重试只重跑失败节点及其后续。也能从任意已完成节点分叉——只改队列或警戒线时，分叉点之前的产物直接复用，不重新烧 Token。

**防互相点头**：送审文本匿名（不带前序模型名与厂商），审查必须先列 1–2 条风险再给结论，上下文按节点裁剪而不是全量转发。

**事后能查**：每局落 `trace.jsonl`（事件流）、`replay.jsonl`（完整提示与原始响应）、`snapshot.json`、九节决策报告。追问「这条异议为什么被驳回」只读落盘记录，不重新请求模型。

**定量对照**：32 个用例、三组对照（单模型直出 / 无技能串联 / 预设技能+盲审）加一组全量上下文消融，算检出率、幻觉抑制率、闭环率、早停节省率。

```bash
npm run cascade:eval -- --cases arch-01,debt-01
```

## 接真实模型

三条通道同一接口，按配置顺序选：`relay`（OpenAI 兼容中转站）→ `anthropic`（原生 Messages API）→ `dsh`（宿主 provider 路由）→ `sim`（离线模拟）。

```bash
export DSH_CASCADE_RELAY_BASE_URL=https://api.example.com/v1
export DSH_CASCADE_RELAY_API_KEY=sk-...
```

Key 只从配置或环境变量读，不进轨迹、不进报告。队列里写 `provider/model`，例如 `claude-code/claude-opus-5-5`；只写裸模型名时用 `defaultProvider` 补路由。模型池启动时问宿主要，3 秒拿不到用兜底表。

常用配置：

| 键 | 默认 | 作用 |
|---|---|---|
| `channel` | `auto` | `auto` / `dsh` / `relay` / `anthropic` / `sim` |
| `workspace` | 会话工作区 | 产物落盘位置 |
| `tokenLimit` | `60000` | Token 警戒线，超线不再启动新节点 |
| `nodeTimeoutMs` | `60000` | 单节点等待上限 |
| `requireAuth` | `false` | `true` 时拒绝自报身份，必须带有效令牌 |
| `panel` / `route` | `true` | 关掉页面或宿主路由 |

完整配置项、环境变量、限额与 CLI 参数见 [docs/CONFIG.md](docs/CONFIG.md)。

## 控制面板

八个视图：新建任务、历史、运行看板、轨迹详情、差异对比、指标、回放、评测。零构建原生 JS + 手写 SVG，不引打包链。

- 首屏先给健康度汇总，明细下沉；搜索防抖，筛选与搜索词刷新后保留
- 运行看板实时推送节点事件与模型逐字增量，可中止（二次确认）
- 删除任务要原样输入任务 id；改公共空间前提示影响范围
- 私有/公共醒目标识，共享名单可增删；写操作只对所有者出现
- 各视图标数据更新时间；401/403/404/409 翻译成原因与建议动作，带请求标识
- 页面不可见时暂停轮询

## 项目结构

```
index.js               插件入口，转交 src/cascade/host.js
client.js              浏览器壳：侧边栏页签 + 动态取面板地址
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
| [CONTRIBUTING.md](https://github.com/XiaoleC05/dsh-game-sim/blob/main/CONTRIBUTING.md) | 开发环境、测试、提交与 PR 规范 |
| [ROADMAP.md](https://github.com/XiaoleC05/dsh-game-sim/blob/main/ROADMAP.md) | 已完成、待补、需要外部条件才能做的事 |
| [CHANGELOG.md](CHANGELOG.md) | 版本变更 |

## 项目状态

当前版本为 0.10.0，适配 DSH `0.3.0-rc.3` 的插件工具契约。

限制见 [docs/CASCADE.md](docs/CASCADE.md)。

- 仓库里所有评测数字都来自离线 `sim` 通道。真实模型重跑需要你自己的 API Key 或宿主 llm 服务，本仓库不附带任何实测模型结果。
- 32 个用例只够证明管线与口径成立，不足以下统计结论。
- 浏览器页签的实际长相只能在真机 DSH 里看；仓库测试守住的是接口契约与静态资源可达性。
- 断点续接覆盖「节点已完成、进程重启后重跑剩余节点」，不支持模型调用中途打断续跑。

## 贡献

贡献流程和协作规则见 [CONTRIBUTING.md](https://github.com/XiaoleC05/dsh-game-sim/blob/main/CONTRIBUTING.md) 与 [CODE_OF_CONDUCT.md](https://github.com/XiaoleC05/dsh-game-sim/blob/main/CODE_OF_CONDUCT.md)。

## 协议

[MIT](LICENSE)。
