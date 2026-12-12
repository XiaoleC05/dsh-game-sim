#!/usr/bin/env node
/**
 * 验收脚本：离线通道下跑通「建任务 → 级联 → 报告 → 追问 → 分叉 → 小样本评测」。
 * 任何一步不符合预期就以非零码退出，供 CI 直接调用。
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from '../../src/cascade/store.js';
import { createEngine } from '../../src/cascade/engine.js';
import { createGateway } from '../../src/cascade/gateway/index.js';
import { createSimPort } from '../../src/cascade/gateway/ports.js';
import { buildTask } from '../../src/cascade/task.js';
import { createEvalHarness } from '../../src/cascade/eval/harness.js';
import { toAnnotations } from '../../src/cascade/eval/cases.js';
import { answerTraceQuestion } from '../../src/cascade/panel/answer.js';

const NL = String.fromCharCode(10);
const checks = [];

function check(name, condition, detail) {
  checks.push({ name, ok: Boolean(condition), detail });
  if (!condition) throw new Error('验收失败：' + name + (detail ? ' —— ' + detail : ''));
}

function line(text) {
  process.stdout.write(String(text) + NL);
}

async function main() {
  const workspace = await mkdtemp(join(tmpdir(), 'cascade-accept-'));
  try {
    const store = createStore({ workspace });
    await store.ensure();
    const gateway = createGateway({
      port: createSimPort({ annotations: toAnnotations(), skillOn: true }),
      nodeTimeoutMs: 5_000,
    });
    const engine = createEngine({ store, gateway });

    // 场景一：全部通过 → 早停
    const passing = buildTask({
      question: '单体订单系统要不要拆微服务？给迁移路径。',
      constraints: ['迁移期不能停机'],
      scenarioId: 'architecture',
      skillId: 'arch-review',
      queue: [{ modelId: 'a' }, { modelId: 'b' }, { modelId: 'c' }, { modelId: 'd' }],
      limits: { tokenLimit: 60_000, nodeTimeoutMs: 5_000, maxRerun: 1, blind: true },
    });
    check('任务校验通过', passing.ok, passing.message);
    const taskA = await store.createTask(passing.task);
    const { latest: early } = await engine.run(taskA);
    check('全 PASS 在 MN-1 早停', early.earlyStop === true);
    check('MN 记 skipped 且可见', early.nodes.find((run) => run.nodeId === 'M4')?.status === 'skipped');
    check('最终方案来自 MN-1', early.final.source.startsWith('M3'));
    check('早停节省率有值', typeof early.metrics.savedTokenRate === 'number');
    const events = await store.readEvents(taskA.id, early.roundId, 0);
    check('事件序号递增', events.every((event, index) => event.seq === index + 1));
    check('事件覆盖早停', events.some((event) => event.type === 'pipeline.earlyStop'));

    // 场景二：有异议 → 裁决 + 闭环
    const disagree = buildTask({
      question: '核心支付链路大促当天 30% 超时，第一小时怎么处置？',
      constraints: ['不能回滚到上一个版本'],
      scenarioId: 'crisis',
      skillId: 'crisis-playbook',
      queue: [{ modelId: 'a' }, { modelId: 'b' }, { modelId: 'c' }, { modelId: 'd' }],
      limits: { tokenLimit: 60_000, nodeTimeoutMs: 5_000, maxRerun: 1, blind: true },
    });
    check('危机场景任务校验通过', disagree.ok, disagree.message);
    const taskB = await store.createTask(disagree.task);
    const { latest: judged } = await engine.run(taskB);
    check('出现异议时进入 MN', judged.judgeEntered === true);
    check('终稿来源为 MN 定稿', judged.final.source.startsWith('M4'));
    check('闭环率可计算', judged.evidence.closure.total > 0 && judged.evidence.closure.rate === 1);
    const report = await engine.report(taskB, judged.roundId, { scenarioName: '危机应对', skillName: '危机应对速评' });
    check('报告含异议处理表', report.includes('异议'));
    check('报告写入磁盘', (await readFile(join(store.roundDir(taskB.id, judged.roundId), 'report.md'), 'utf8')) === report);

    // 追问只引用已落盘记录
    const asked = answerTraceQuestion(judged, '这局闭环率是多少');
    check('追问能回答指标', Boolean(asked) && asked.text.includes('闭环率'));

    // 分叉：原轨迹保留
    const forked = await engine.fork(taskB, { roundId: judged.roundId, fromNode: 'M2', patch: { constraints: ['新增约束：先保支付成功率'] } });
    check('分叉产生新轨迹', forked.roundId !== judged.roundId);
    check('原轨迹仍可读', Boolean(await store.readSnapshot(taskB.id, judged.roundId)));

    // 小样本评测：三组 + 消融
    const harness = createEvalHarness({ workspace: join(workspace, 'eval'), config: { channel: 'sim' } });
    const result = await harness.run({ caseIds: ['arch-01', 'debt-01'], groups: ['A', 'B', 'C'], ablation: true });
    check('评测三组齐全', result.groups.length === 3);
    check('评测消融已跑', result.ablation !== null);
    check('评测报告已生成', result.report.includes('定量对照评测报告'));
    check('A 组闭环率不适用', result.groups.find((group) => group.id === 'A').summary.closureRate === null);

    line('验收通过 ' + checks.length + ' 项');
    for (const item of checks) line('  ✓ ' + item.name);
    return 0;
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    for (const item of checks) line((item.ok ? '  ✓ ' : '  ✗ ') + item.name);
    process.stderr.write((error && error.message ? error.message : String(error)) + NL);
    process.exitCode = 1;
  });
