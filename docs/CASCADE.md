# 多模型协同推演

级联式多模型决策子系统：一个模型提方案，几个模型按预设 Review Skill 串联审查，链末由裁决模型定稿或打回。全 PASS 在链末前一位早停，任一异议进入裁决。所有中间产物落盘，可从任意已完成节点分叉重跑。

## 怎么跑

三种入口，同一套代码：

```powershell
# 1. 独立跑一局
node bin/cascade.js run --question "单体订单系统要不要拆微服务？" --scenario architecture

# 2. 起面板（默认 http://127.0.0.1:57510/panel/）
node bin/cascade.js panel

# 3. 跑定量评测
node bin/cascade.js eval --cases arch-01,debt-02 --groups A,B,C
```

装在 DSH 里时，插件入口会同时注册两套东西：

| 入口 | 位置 |
|---|---|
| 面板 | `/cascade/panel/`，地址由 `/cascade/panel-url` 给出 |
| 命令 | `/cascade <一句话>`、`/cascade.list`、`/cascade.show <taskId>` |
| 工具 | `cascade_run`、`cascade_list`、`cascade_report`、`cascade_ask`、`cascade_eval` |
| 侧边栏页签 | 「协同推演」，iframe 内嵌上述面板 |

`cordis.patch.yml` 的 `cascade` 段关掉就只留博弈推演：`cascade: false`。

## 级联规则

队列 3–5 个模型，第一位提案，末位裁决，中间全部审查。

| 情况 | 走向 |
|---|---|
| 审查全部 PASS | 在 MN-1 早停，MN 记 `skipped`（保留在序列里，标注"未执行"） |
| 任一 DISAGREE | 继续收集异议，链末进入 MN |
| MN 给 `action: rerun` | 整链重跑一次，第二轮强制定稿（`maxRerun` 默认 1） |
| 某节点失败 | 流水线 `paused`，`retry` 只重跑失败节点及其后续，复用已完成节点 |
| 累计 Token 超警戒线 | 不再启动后续节点，已完成节点进入合成，报告标注预算截断 |

上下文按节点裁剪：M2 只收原始问题与核心方案；Mk 追加前序异议摘要；MN 收全部异议。送审文本一律称"待审方案"，不带前序 model_id。

分叉从任意已完成节点出发，可改问题、约束、技能与队列，生成新轨迹并保留原轨迹。

## 数据落盘

```
<工作区>/.cascade/
  audit.jsonl                         审计：建任务、起流水线、导出报告、分叉
  tasks/<taskId>/
    task.json                         任务定义与状态
    rounds/<roundId>/
      trace.jsonl                     事件流，seq 自增，SSE 按 seq 续接
      replay.jsonl                    每轮完整提示与原始响应，回放与指标都从这重算
      snapshot.json                   轨迹快照：节点、溯源树、差异、指标
      report.md                       Markdown 决策报告
```

`roundId` 形如 `r1`、`r2`（重跑）、`r1-fork-M2`（分叉）。JSON 全部原子写（临时文件 + rename），路径参数拒绝 `..` 与绝对路径。

评测结果单独落在 `.cascade/eval/runs/<runId>/`，含 `result.json`、`detail.json`、`report.md`。

## HTTP 接口

面板与外部脚本共用，全部返回 `{ ok, ... }`。

| 方法与路径 | 用途 |
|---|---|
| `GET /cascade/api/bootstrap` | 场景、技能、模型池、搭配预设、指标口径 |
| `GET /cascade/api/tasks` | 任务列表（按空间与读权限过滤） |
| `POST /cascade/api/tasks` | 建任务 |
| `GET /cascade/api/tasks/:id` | 任务详情与全部轨迹 |
| `POST /cascade/api/tasks/:id/run` | 起流水线（后台跑，202） |
| `GET /cascade/api/tasks/:id/rounds/:roundId/stream?after=N` | SSE：先补历史事件，再增量推送，`round.end` 后推 `done` |
| `POST /cascade/api/tasks/:id/rounds/:roundId/retry` | 重试失败节点 |
| `GET /cascade/api/tasks/:id/rounds/:roundId/diff?from=&to=` | 相邻 / 首尾 / 任意两节点差异 |
| `GET /cascade/api/tasks/:id/rounds/:roundId/report` | Markdown 报告 |
| `POST /cascade/api/tasks/:id/rounds/:roundId/ask` | 轨迹追问（只引用落盘记录，不请求模型） |
| `POST /cascade/api/tasks/:id/fork` | 从节点分叉 |
| `GET /cascade/api/audit` | 最近 200 条审计 |

鉴权：本地模拟走 `x-cascade-user`；接母平台时用 `createTokenVerifier().register(fn)` 挂真令牌校验，返回 `{ userId, name }` 即放行。公共空间的他人任务只读，私有空间他人 403。

## 四项指标

| 指标 | 口径 |
|---|---|
| 审查通过率 | 成功返回信封且 `status=PASS` 的审查节点 ÷ 成功返回信封的审查节点 |
| 异议率 | 同上，分子换成 `status=DISAGREE` |
| 分歧闭环率 | 终稿给出采纳或驳回理由的异议数 ÷ 本局全部 DISAGREE 异议数；无异议记不适用 |
| 早停 Token 节省率 | 被跳过的 MN 估算 Token ÷（实际消耗 + 该估算），仅早停任务计算 |

失败节点不进分母。比率无分母时返回 `null`，界面显示"不适用"而不是 0%。

## 评测方法

16 个用例覆盖四个场景，每例预埋 2–3 个缺陷与 1–2 条无依据说法。三组对照加一组消融，同队列、同警戒线：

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

离线 `sim` 通道跑出来的数值只证明流程与口径可跑，不代表真实模型能力；换真实模型后必须重跑并在报告中注明通道。

## 与任务书的对应

| 任务书 | 本实现 | 原因 |
|---|---|---|
| Go 1.23 + Gin REST/SSE | Node 22 纯 ESM，挂宿主 `/cascade` 前缀 + SSE | 与 DSH 插件同进程，省一次进程边界 |
| React 18 + Vite + ECharts | 零构建原生 JS 面板 + 手写 SVG | 插件不引入打包链，宿主直接服务静态文件 |
| PostgreSQL 16 | JSON / JSONL 文件 | 单机插件场景，无需外部服务 |
| Redis 断点续接 | 内存态 + `trace.jsonl` 按 `seq` 续接 | 事件序号天然幂等，重启后能接着推 |
| 中转站 | 三通道同接口：`dsh` / `relay` / `sim` | 换通道不改业务代码 |

`sim` 是离线确定性模拟，用于验收与评测跑通；它不是真实模型，输出由用例标注驱动。

## 已知限制

- 面板页面的浏览器渲染只在真机 DSH 里做视觉核验，本仓库测试守住的是接口契约与静态资源可达性。
- 断点续接只覆盖"节点已完成、进程重启后重跑剩余节点"；不支持在模型调用中途打断续跑。
- 评测的 16 个用例规模偏小，只够证明管线可跑与口径成立，不足以下统计结论。
- 中转站通道按 OpenAI 兼容协议实现，其他协议需要新加 port。
