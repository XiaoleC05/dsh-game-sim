# dsh-game-sim

[![CI](https://github.com/XiaoleC05/dsh-game-sim/actions/workflows/ci.yml/badge.svg)](https://github.com/XiaoleC05/dsh-game-sim/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

DSH 插件：一个模型提方案，几个模型按预设标准串联审查，链末裁决。全 PASS 在链末前一位早停，出现异议就进入裁决，可从任意已完成节点分叉重跑。**没有 API Key 也能跑完**。

规格、状态机与接口定义见 [docs/CASCADE.md](docs/CASCADE.md)。

## 装与用

```bash
node --version                          # 需要 Node ≥ 22
node --test "test/**/*.test.js"         # 127 个单元/集成测试
node scripts/acceptance/cascade.mjs     # 20 项离线验收，不联网
npm run cascade -- --question "单体订单系统要不要拆微服务？" --scenario architecture
npm run cascade:panel                   # http://127.0.0.1:57510/panel/
npm run cascade:eval -- --cases arch-01,debt-01
```

装进 DSH（开发目录已 `link` 进 profile，改完重启 DSH 即可）：

```
plugin_manager { action: 'install_bundle', target: 'D:\05_Code\dsh-game-sim' }
# 返回 application: restart-required
```

重启后有四个入口，都不需要 API Key：

| 入口 | 形态 | 作用 |
|---|---|---|
| `/cascade <一句话>` | 命令 | 起一局，回轨迹与终稿 |
| `/cascade.list`、`/cascade.show` | 命令 | 列任务、读报告 |
| `cascade_run` / `cascade_list` / `cascade_report` / `cascade_ask` / `cascade_eval` | 工具 | 模型自己调，参数 schema 闭合 |
| 侧边栏「协同推演」 | 浏览器页签 | 内嵌 `/cascade/panel/`，八个视图 |

## 模型通道

三条通道同一接口，按配置顺序选：

| 通道 | 触发条件 | 说明 |
|---|---|---|
| `relay` | 配了 `relayBaseUrl` + `relayApiKey` | OpenAI 兼容中转站，统一 Key |
| `dsh` | 宿主有 `ctx.llm` | 走 DSH 的 provider 路由，同一账号可切不同厂商 |
| `sim` | 以上都没有 | 离线确定性模拟，只证明状态机与指标口径能跑通 |

队列里写 `provider/model`，例如 `claude-code/claude-opus-5-5`。宿主通道会把它拆成 `provider` 与 `model` 两个字段——DSH 的 `GenerateOptions.provider` 是必填的，只传模型名会被拒。缺路由时插件直接报错，不会发一个坏请求。

模型池在启动时问宿主：`llm.listProviders()` + `llm.listModels(provider)`，3 秒拿不到就用兜底表 `DEFAULT_POOL`。队列里只写裸模型名时，用 `defaultProvider` 补路由。

```bash
export DSH_CASCADE_RELAY_BASE_URL=https://api.example.com/v1
export DSH_CASCADE_RELAY_API_KEY=...     # 只在环境变量里，不进轨迹、不进报告
```

## 跑一局会发生什么

1. M1 按问题与约束出核心方案。
2. M2 到 MN-1 串联审查，每轮只拿到问题和核心方案，加前序异议摘要；送审文本匿名，不带前序模型身份。
3. 全 PASS 则在 MN-1 早停，MN 记 `skipped` 并保留在轨迹里；出现 DISAGREE 则在 MN 定稿。
4. MN 判定为打回时整链重跑一次，第二轮强制定稿。
5. 单个节点失败会暂停，可只重跑失败节点及其后续；也可从任意已完成节点分叉出新轨迹，原轨迹不动。

实测输出（离线 sim 通道）：

```
节点    M1:pass M2:pass M3:pass M4:skipped
走向    MN-1 早停，M4 未执行
指标    通过率 100.0% · 异议率 0.0% · 闭环率 不适用 · 节省率 3.0%
Token   1254/120000
```

## 产物

每次推演落在 `<工作区>/.cascade/tasks/<taskId>/`：

| 文件 | 用途 |
|---|---|
| `trace.jsonl` | 唯一真源，每个事件一行，按 `seq` 续接 |
| `snapshot.json` | 折叠快照，缺失或损坏时由 jsonl 重建 |
| `<roundId>/report.md` | 九节决策报告，异议与理由、终稿、指标口径 |
| `<roundId>/replay.jsonl` | 回放数据 |
| `audit.jsonl` | 创建、启动、导出、评测都留痕 |

回放与追问都只读这些落盘文件，不重新请求模型。

## 目录

```
index.js                  插件入口：转交 src/cascade/host.js，构造期与激活期异常都不外抛
client.js                 浏览器壳：侧边栏页签 + 动态取面板地址
cordis.patch.yml          bundle patch：插入 id=cascade 的一行
locale/                   中英标题与描述；icon.svg 插件图标
src/cascade/
  shared/                 常量、类型、提示标记、模型标识
  gateway/                三通道、预清洗、信封解析、超时退避、备选模型、Token 预算
  engine.js               级联状态机：早停、裁决、重跑、分叉、上下文裁剪
  router.js               节点提示组装与盲审校验
  evidence.js             溯源树、异议判定、补写
  compose.js diff.js metrics.js   终稿合成、三类差异、四项指标
  pool.js                 模型池与队列校验，模型发现
  task.js store.js auth.js        任务构建、原子落盘、权限与审计
  panel/                  同源控制台：api / 八个视图 / 三张手绘 SVG
  eval/                   16 个用例、三组对照、全量上下文消融
  host.js                 DSH 接线：命令、工具、路由、降级
bin/cascade.js            独立 CLI：run / list / show / eval / panel
scripts/acceptance/       离线验收
```

分层方向单向：`shared ← gateway / router / engine ← panel / host`。浏览器侧模块不引 `node:*`，`engine` 的时钟可注入、不用真随机。由 `test/repo.deps.guard.test.js` 静态扫描守住。

## 边界

- 离线 `sim` 通道的数字由用例标注驱动，不代表任何真实模型水平；换真实通道要重跑，并在报告里注明通道。
- 新任务首轮无法从 `seq` 1 实时流式：`POST /run` 只回 `taskId`，`roundId` 要等快照落盘才出现在 `/api/tasks/:id`，面板此间显示计时等待。已有轨迹的订阅是实时的。
- 评测 16 个用例规模偏小，只够证明管线与指标口径成立，不足以下统计结论。
- 浏览器页签的实际长相只能在真机 DSH 里看；`client.js` 的静态契约（零 `node:*`、挂 `sidebar.panellist`、取 `/cascade/panel-url`）由测试守住。
- 插件安装后要重启 DSH，命令、工具、页签才出现在运行中的会话里。
