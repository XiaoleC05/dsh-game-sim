# AGENTS.md

本文件是当前仓库唯一手写的 AI 协作说明（保持 ≤100 行 / <4 KiB）。

## 1. 仓库边界与目录约定

- 仓库用途与范围：`dsh-game-sim` 是 DeepSeek Harness 插件兼独立 CLI——多模型级联审查流水线（首位提案、中间审查、末位裁决，全 PASS 早停，异议逐条闭环），产物落盘可回放、可分叉重跑。非目标：不做真实模型水平评测结论，不引打包链与数据库。
- 关键目录与入口：`index.js`（插件入口）、`client.js`（协作中心浏览器入口）、`bin/cascade.js`（CLI：run/list/show/eval/panel）、`src/cascade/`（引擎、网关、面板、评测）、`test/`（node:test 套件）、`docs/`（规格与配置文档）。
- 敏感/禁止随意改动的路径：`.github/workflows/*` 及门禁规则（未经用户明确批准严禁修改）。

## 2. 真实本地验证命令

```text
npm test                  # 221 项单元/集成/视图级测试
npm run accept:cascade    # 20 项离线验收（sim 通道，不联网）
npm run cascade:eval -- --cases arch-01,debt-01 --channel sim   # 评测抽样
```

## 3. 交付证据要求

- 每次改动交付必须**实际运行**对应的构建、测试或检查命令，并在结果中如实汇报：执行命令、退出码、关键结果。
- 无法运行或未实测的项目必须明确标为「未验证」并说明原因，**严禁伪造或臆测验证结果**。

## 4. GitHub About 元数据与 PR 规范

- 新建或维护仓库时，保持 GitHub About 的 `description`、`homepage`、`topics` 与仓库实际用途一致，并用 `gh repo view OWNER/REPO --json description,homepageUrl,repositoryTopics,visibility` 读回核对。
- 公开仓库必须在根目录提供 `LICENSE`（从模板建公开库时须在首 PR 补齐）。
- PR 描述简明写清三项：改动内容、验证命令与结果、影响范围与未验证项（不依赖网页模板强校验）。

## 5. CI 失败排障 SOP 与禁改门禁铁律

1. 定位失败任务：`gh pr checks --required` 或 `gh run list --branch <branch> --limit 5`（跨目录加 `-R OWNER/REPO`），取得 `RUN_ID` 与 `JOB_ID`。
2. 定向拉取失败日志：`gh run view <RUN_ID> --job <JOB_ID> --log-failed`（仅取首个可行动报错附近约 80 行）。若运行未结束、输出为空、出现 `UNKNOWN STEP`、超 25 job 日志缺失或仅 annotation 报错，改用 `gh run view <RUN_ID> --json status,conclusion,jobs` 与网页 Checks 页面核查。
3. 尽量先在本地复现同一失败命令 → 修复代码 → 本地重跑通过 → 推送重跑 CI → 汇报命令、退出码、结果与未验证项。
4. **硬停止规则**：未经用户明确批准，**严禁**修改 `.github/workflows/*`、放宽或删除门禁检查、删除或跳过测试断言、或添加 linter 禁用注释来换取 CI 通过；怀疑门禁规则自身有误时，立即停止并附上日志与根因证据交由用户决定。
