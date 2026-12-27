# 配置

插件配置写在 cordis 插件行里，两种写法都认：全部平铺，或收在 `cascade:` 之下。`cascade: false` 整体关闭。

## 配置项

| 键 | 类型 | 默认值 | 作用 |
|---|---|---|---|
| `workspace` | string | `''` | 落盘工作区。显式配置优先；留空时会话命令/工具/评测用 DSH `workingDirectory.get(session)`，再回退 `session.header.cwd`；无会话的面板入口用 `workingDirectory.defaultDirectory`，最后回退进程 cwd |
| `storageRoot` | string | `''` | 轨迹根目录。相对路径相对解析后的工作区，绝对路径原样使用；留空为 `.cascade` |
| `channel` | string | `'auto'` | `auto` / `dsh` / `relay` / `anthropic` / `sim`。显式真实通道缺条件直接失败；`auto` 默认严格，只有 `sim` 或 `allowSimFallback` 才用模拟 |
| `allowSimFallback` | boolean | `false` | 仅当 `channel` 为 `auto` 且没有可用真实通道时，是否允许回落 `sim`；回落会记录 `fallback: true` 与原因 |
| `defaultProvider` | string | `''` | 队列里只写裸模型名时用它补路由，例如 `codex`。留空则要求写 `provider/model` |
| `relayBaseUrl` | string | `''` | OpenAI 兼容中转站基地址，例如 `https://api.example.com/v1` |
| `relayApiKey` | string | `''` | 中转站统一 Key。只从配置或环境变量读，不进轨迹、不进报告 |
| `anthropicBaseUrl` | string | `''` | Anthropic 原生 Messages API 基地址。留空用 `https://api.anthropic.com` |
| `anthropicApiKey` | string | `''` | Anthropic 原生 Key |
| `tokenLimit` | number | `60000`（patch）/ `120000`（引擎默认） | 任务级 Token 警戒线。超线后不再启动新节点，已完成节点进入合成 |
| `nodeTimeoutMs` | number | `60000` | 单节点等待上限。主模型与备选模型各自计时 |
| `panel` | boolean | `true` | `false` 时只留命令与工具，不起页面 |
| `route` | boolean | `true` | `false` 时不挂宿主路由 |
| `panelPort` | number | `57510` | 独立面板起始端口。占用时递增到 57570 |
| `standaloneGraceMs` | number | `1500` | 等宿主注入的宽限期，超时才起独立端口 |
| `requireAuth` | boolean | `false` | `true` 时必须带有效令牌，拒绝 `x-cascade-user` 自报身份 |
| `verifyToken` | function | 无 | 直接给令牌校验函数 `(token) => { userId, name } \| null`。只能由 JS 配置提供，YAML 写不了 |

显式 `workspace` 覆盖会话工作区，命令、工具与面板统一使用该目录。省略或留空时：会话命令/工具/评测依次取 DSH `workingDirectory.get(session)`（会话目录投影，未记录时回退 `defaultDirectory`）和 `session.header.cwd`；面板没有会话，使用 `workingDirectory.defaultDirectory`，没有该服务时退回进程 cwd。DSH 0.4.0 起 Agent 不再声明 `workspace`、`workspacePath`、`cwd`，Workspace 不再提供 `path`；会话目录以 `workingDirectory` 服务（基于会话目录投影，原始目录来自 `session.header.cwd`）为准，本插件不再读取这些旧字段。

宿主若提供 `auth` 或 `session` 服务（`verifyToken` / `verify` / `resolveToken`，或服务本身是函数），插件会自动注册为校验器。注册成功后自报身份头即失效。

## 环境变量

配置项留空时回落到环境变量。空字符串不会挡住环境变量。

| 变量 | 对应配置 |
|---|---|
| `DSH_CASCADE_RELAY_BASE_URL` | `relayBaseUrl` |
| `DSH_CASCADE_RELAY_API_KEY` | `relayApiKey` |
| `DSH_CASCADE_ANTHROPIC_BASE_URL` | `anthropicBaseUrl` |
| `DSH_CASCADE_ANTHROPIC_API_KEY` | `anthropicApiKey` |

```bash
export DSH_CASCADE_RELAY_BASE_URL=https://api.example.com/v1
export DSH_CASCADE_RELAY_API_KEY=sk-...
```

## 通道选择顺序

`channel` 显式指定真实通道（`relay` / `anthropic` / `dsh`）时只用该通道；缺条件会 fail-closed：`pickPort` 返回 `mode: 'unavailable'`、`port: null`、`code: 'CHANNEL_UNAVAILABLE'` 和原因，宿主/eval 报错，不创建任务或评分结果，也不会回落 `sim`。未知 `channel` 返回 `code: 'CHANNEL_INVALID'`。

`auto` 时按下列顺序取第一个可用的真实通道：

1. `relay`：配了 `relayBaseUrl` + `relayApiKey`
2. `anthropic`：配了 `anthropicApiKey`
3. `dsh`：宿主有 `ctx.llm.stream`
4. 以上都没有时默认报 `CHANNEL_UNAVAILABLE`；只有显式配置 `allowSimFallback: true` 才回落 `sim`，并在结果中写入 `fallback: true` 与原因

`channel: 'sim'` 始终可用，但只能显式选择。`sim` 是离线确定性模拟，输出由用例标注驱动，不连任何远端；它只证明状态机与指标口径能跑通，不代表任何真实模型水平。

每次运行前都会重新解析通道与 provider 名单，宿主 `llm` 服务迟到时可以恢复；通道、配置来源、是否回落与原因会写入快照、`round.start` 事件、节点回放、报告、命令/工具结果与 eval 记录。`judge-fix` 补写调用还会记录请求/实际模型、尝试、`viaFallback` 与失败信息。

CLI 的 `auto` 同样是严格模式；离线运行请显式加 `--channel sim`，或显式加 `--allow-sim-fallback` 允许 `auto` 回落。

独立 CLI 离线示例：`node bin/cascade.js run --question "..." --channel sim`。

## 模型标识

队列里统一写 `provider/model`，例如 `claude-code/claude-opus-5-5`。宿主通道会拆成 `provider` 与 `model` 两个字段——DSH 的 `GenerateOptions.provider` 必填，只传模型名会被拒。缺路由时插件直接报错，不发坏请求。

模型池在启动时问宿主：`llm.listProviders()` + `llm.listModels(provider)`，3 秒拿不到就用兜底表 `DEFAULT_POOL`。

## 队列与限额

| 项 | 值 | 说明 |
|---|---|---|
| 队列长度 | 3–5 | 首位提案、末位裁决、中间全部审查。评测 A 组允许单模型 |
| 模型重复 | 禁止 | 备选模型也占名额 |
| 单节点时限 | 60 秒 | 主模型与备选模型各自 60 秒 |
| 429 退避 | 500 / 1000 / 2000 / 4000 ms | 指数退避，仍在时限内 |
| 格式失败重试 | 1 次 | 解析不出信封时重试，仍失败记 FORMAT，不计为 PASS |
| 整链重跑上限 | 1 次 | 裁决给 `action: rerun` 时触发，第二轮强制定稿。任务级可调 0–3 |
| 终稿补写上限 | 1 次 | 只补未回应的异议，不增加整链重跑次数 |
| 风险条数 | 1–2 条 | 审查必须先列风险再给结论 |
| Token 警戒线 | 120000 | 任务级可调，最小 100 |
| 溯源表行数上限 | 400 | 超出截断 |

## CLI

```
cascade run   --question "问题" [--scenario architecture] [--skill arch-review] [--models a,b,c,d]
              [--channel auto|dsh|relay|anthropic|sim] [--allow-sim-fallback] [--token-limit 60000] [--workspace DIR]
cascade list  [--workspace DIR]
cascade show  --task <taskId> [--round <roundId>] [--workspace DIR]
cascade eval  [--cases arch-01,debt-02] [--groups A,B,C] [--no-ablation] [--channel ...] [--workspace DIR]
cascade panel [--port 57510] [--workspace DIR]
```

## 落盘位置

```
<工作区>/.cascade/
  audit.jsonl
  tasks/<taskId>/
    task.json
    rounds/<roundId>/
      trace.jsonl
      replay.jsonl
      snapshot.json
      report.md
  eval/runs/<runId>/
    result.json
    detail.json
    report.md
```

`roundId` 实际形如 `task-2026-12-15T00-00-00-000Z-a1b2c3-r1-d4e5f6`：任务 id + 轮次类型（`r1` / `rerun` / `fork`）+ 随机后缀。

JSON 全部原子写（临时文件 + rename，Windows 上撞并发读句柄会退避重试）。路径参数拒绝 `..` 与绝对路径。`snapshot.json` 缺失或损坏时，已结束的轨迹会从 `trace.jsonl` + `replay.jsonl` 折叠重建。
