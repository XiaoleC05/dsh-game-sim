# 贡献指南

本仓库是 DSH 插件，纯 Node 22 ESM，无构建步骤、无外部服务依赖。当前兼容基线为 DSH `0.3.0-rc.5`（`engines.dsh: ^0.3.0-rc.5`），需要 Node.js >= 22。

## 开发环境

```bash
node --version          # 需要 >= 22
git clone https://github.com/XiaoleC05/dsh-workbench.git
cd dsh-workbench/packages/game-sim
npm test                # 220 项单元/集成/视图级测试
npm run accept:cascade  # 20 项离线验收，不联网
```

没有 `npm install` 步骤：运行时零依赖，测试用 Node 内置 `node:test`。

常用入口：

```bash
npm run cascade -- --question "单体订单系统要不要拆微服务？" --scenario architecture --channel sim
npm run cascade:panel -- --channel sim   # http://127.0.0.1:57510/panel/
npm run cascade:eval -- --cases arch-01,debt-01 --channel sim
```

## 分层约束

方向单向：`shared ← gateway / router / engine ← panel / host`。

- `shared` 不反向依赖任何上层
- `gateway` 不依赖 panel / host / engine，且不引 `node:*`
- `engine` 不依赖 panel，时钟可注入，不用 `Math.random`
- 面板静态模块不引 `node:*`（`api.js` / `timeline.js` / `answer.js` 除外，它们跑在服务端）
- 不残留已删除模块的引用

这些由 `test/repo.deps.guard.test.js` 静态扫描守住，改分层会让它失败。

## 改代码的规矩

- **指标口径只有一份**：四项比率在 `metrics.js`，评测打分在 `eval/analyze.js`，报告与面板都从这里取，不要在视图里另算一遍。
- **跨层字符串只从 `shared/constants.js` 取**：状态、事件名、限额、中文标签。
- **落盘一律原子写**：走 `store.js` 的 `writeJsonAtomic`，不要直接 `writeFile` 覆盖 JSON。
- **失败不算 PASS**：网关任何失败都返回 `failure`，不要为了让链路走完而伪造通过。
- **评测用例与标注冻结**：`eval/cases.js` 里已有用例的文本与标注不许改，改了指标就不可比。要扩容就追加，并保证标注表键（问题前 60 字）不冲突。
- **不伪造实测结果**：`sim` 通道的数字必须在报告与面板里标明是模拟。没有真实通道就不要产出声称来自真实模型的数值。

## 测试要求

改动必须带测试。按改动类型选：

| 改动 | 测试位置 |
|---|---|
| 状态机、分叉、重试 | `test/cascade.engine.test.js`、`test/cascade.recovery.test.js` |
| 通道、清洗、信封、预算 | `test/cascade.gateway.test.js`、`test/cascade.usage.test.js` |
| 实时推送、中止 | `test/cascade.realtime.test.js` |
| 鉴权、任务生命周期 | `test/cascade.auth.lifecycle.test.js` |
| 评测集与打分 | `test/cascade.eval.test.js`、`test/cascade.eval.integrity.test.js` |
| 面板视图 | `test/cascade.panel.ui.test.js`（DOM 桩）、`test/cascade.panel.test.js`（HTTP 契约） |
| 宿主接线 | `test/cascade.host.test.js`、`test/cascade.host.e2e.test.js` |

时序敏感的测试不要用固定 `sleep` 等条件，用闸门或事件等待——固定 sleep 在 CI 负载下会 flaky。

视图级测试用 `test/cascade.panel.ui.test.js` 里的 DOM 桩。桩需要反映真实 DOM 行为（`nodeType`、`disabled` 属性、字符串子节点转文本节点），否则断言不到东西。

## 提交与 PR

一个模块一个 issue、一个分支、一个原子提交、一个 PR。

- 分支名：`<type>/<issue>-<slug>`，type 取 `feat` / `fix` / `refactor` / `test` / `docs` / `chore`
- 提交信息：Conventional Commits，`<type>(<module>): <摘要> (#<issue>)`，正文写清症状、根因、改法与验证，末尾 `Closes #<issue>`
- 破坏性变更用 `!` 或 `BREAKING CHANGE:`  footer，并在正文列出被移除的入口
- PR 正文带 `Closes #<issue>`、改了什么、验证证据（测试数与验收结果）
- CI 绿了再合并，squash 合并并删分支

提交前跑：

```bash
npm test && npm run accept:cascade
```

## 文档同步

接口、命令、配置项、目录结构、用例数、测试数变了就同步改文档：

- `README.md`：定位、上手、功能、配置简表、状态与边界
- `docs/API.md`：HTTP 接口全表与 SSE 事件
- `docs/CONFIG.md`：配置项、环境变量、限额、CLI、落盘位置
- `docs/CASCADE.md`：级联规则、指标口径、评测方法、已知限制
- `CHANGELOG.md`：版本变更

过时的示例比没有示例更伤信任。`test/docs.consistency.test.js` 会钉住版本号、用例数与接口表覆盖。

## 打包

在通过 CI 的默认分支上运行 `npm pack --dry-run` 检查文件清单，再运行 `npm pack` 生成安装包。每个 Release 上传一份对应版本的 `.tgz`。贡献指南、行为准则和路线图由仓库提供。

## 报问题

开 issue 时请带：复现命令、实际输出、期望输出、通道（`sim` / `dsh` / `relay` / `anthropic`）、Node 版本。涉及轨迹的问题请附 `.cascade/tasks/<taskId>/rounds/<roundId>/trace.jsonl` 的相关片段——注意先删掉里面的敏感内容。
