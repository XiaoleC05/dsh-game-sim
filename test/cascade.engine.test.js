import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createStore } from '../src/cascade/store.js';
import { createEngine, applyPatch } from '../src/cascade/engine.js';
import { createGateway } from '../src/cascade/gateway/index.js';
import { buildTask } from '../src/cascade/task.js';
import { normalizeQueue } from '../src/cascade/pool.js';
import { NODE_STATUS, TASK_STATUS } from '../src/cascade/shared/constants.js';
import { buildReviewerPrompt, buildJudgePrompt, findBlindLeaks, routeTable } from '../src/cascade/router.js';

function envelope(status, body, issues = [], extra = {}) {
  return JSON.stringify({ status, issues, body, ...extra });
}

/** 按调用顺序吐脚本化响应；用完就重复最后一项。 */
function scriptPort(script, hooks = {}) {
  let index = 0;
  return {
    id: 'script',
    label: '脚本通道',
    calls: [],
    async *stream(request = {}) {
      const prompt = (request.messages ?? []).map((message) => message.content).join('\n');
      const step = script[Math.min(index, script.length - 1)];
      index += 1;
      this.calls.push({ model: request.model, prompt });
      if (hooks.before) hooks.before({ index: index - 1, model: request.model, prompt });
      const value = typeof step === 'function' ? step({ index: index - 1, model: request.model, prompt }) : step;
      if (value instanceof Error) throw value;
      yield { delta: String(value) };
    },
  };
}

async function harness(script, options = {}) {
  const workspace = options.workspace ?? (await mkdtemp(join(tmpdir(), 'cascade-engine-')));
  const store = createStore({ workspace });
  await store.ensure();
  const port = options.port ?? scriptPort(script);
  const gateway = createGateway({ port, nodeTimeoutMs: options.nodeTimeoutMs ?? 3_000, maxFormatRetry: options.maxFormatRetry ?? 0 });
  const events = [];
  const engine = createEngine({ store, gateway, onEvent: (event) => events.push(event), ...(options.channel === undefined ? {} : { channel: options.channel }) });
  const built = buildTask({
    question: options.question ?? '单体订单系统要不要拆微服务？',
    scenarioId: options.scenarioId ?? 'architecture',
    constraints: ['迁移期不能停机'],
    queue: options.queue ?? [
      { modelId: 'model-a' },
      { modelId: 'model-b' },
      { modelId: 'model-c' },
      { modelId: 'model-d' },
    ],
    limits: options.limits,
  });
  if (!built.ok) throw new Error(built.message);
  const task = await store.createTask(built.task);
  return { workspace, store, port, gateway, engine, task, events };
}

const PLAN = envelope('PASS', '初始方案正文：先锁约束，再定路线，最后给回退。', [], { core: '核心方案：分三步迁移。' });

test('engine: 审查链全部 PASS → 在 MN-1 早停，MN 保持 skipped 且可见', async () => {
  const h = await harness([
    PLAN,
    envelope('PASS', '同意，方案覆盖完整，可以进入交付阶段。'),
    envelope('PASS', '同意，风险已被覆盖，确认通过。'),
    // 不应被调用
    envelope('PASS', '不该执行'),
  ]);
  const { latest, rounds } = await h.engine.run(h.task);
  assert.equal(rounds.length, 1);
  assert.equal(latest.earlyStop, true);
  assert.equal(latest.judgeEntered, false);
  assert.deepEqual(latest.skipped, ['M4']);
  const judgeRun = latest.nodes.find((run) => run.nodeId === 'M4');
  assert.equal(judgeRun.status, NODE_STATUS.SKIPPED);
  assert.equal(judgeRun.skipReason, 'earlyStop');
  assert.equal(h.port.calls.length, 3, '早停后不再调用 MN');
  // 确认正文只有一句话，不足最小长度，最终方案回落到 M1 核心方案。
  assert.equal(latest.final.source, 'M3 确认通过，正文取 M1 核心方案');
  const saved = await h.store.readTask(h.task.id);
  assert.equal(saved.status, TASK_STATUS.DONE);
  assert.equal(saved.latestRoundId, latest.roundId);
});

test('engine: 任一 DISAGREE → 继续收集异议并在链末进入 MN 定稿', async () => {
  const h = await harness([
    PLAN,
    envelope('DISAGREE', '先列风险：缺少容量压测。不同意直接通过。', [{ target: '缺少容量压测', suggestion: '补压测方案' }]),
    envelope('PASS', '同意，其余风险可控。'),
    envelope('PASS', '异议处理：- 采纳：缺少容量压测 —— 理由：已补压测方案。', [], { action: 'final' }),
  ]);
  const { latest } = await h.engine.run(h.task);
  assert.equal(latest.earlyStop, false);
  assert.equal(latest.judgeEntered, true);
  assert.equal(latest.nodes.find((run) => run.nodeId === 'M4').status, NODE_STATUS.PASS);
  assert.equal(latest.final.source, 'M4 定稿');
  assert.equal(latest.evidence.closure.total, 1);
  assert.equal(latest.evidence.closure.rate, 1);
  assert.equal(latest.metrics.disagreeRate, 0.5);
  assert.equal(latest.metrics.passRate, 0.5);
});

test('engine: MN 打回触发整链重跑一次，第二轮强制定稿', async () => {
  const h = await harness([
    PLAN,
    envelope('DISAGREE', '先列风险：缺少回滚路径。', [{ target: '缺少回滚路径', suggestion: '补回滚' }]),
    envelope('PASS', '同意。'),
    envelope('PASS', '打回重跑。', [], { action: 'rerun' }),
    // 第二轮
    envelope('PASS', '第二轮初始方案。', [], { core: '第二轮核心方案' }),
    envelope('PASS', '第二轮审查通过，方案已含回滚路径。'),
    envelope('PASS', '第二轮确认通过，可以交付。'),
    envelope('PASS', '第二轮不该执行'),
  ]);
  const { latest, rounds } = await h.engine.run(h.task);
  assert.equal(rounds.length, 2);
  assert.equal(rounds[0].rerunRequested, true);
  assert.equal(latest.index, 2);
  assert.equal(latest.parentRoundId, rounds[0].roundId);
  assert.equal(latest.earlyStop, true, '第二轮审查全 PASS 应早停');
  assert.equal(latest.rerunRequested, false);
  const saved = await h.store.readTask(h.task.id);
  assert.deepEqual(saved.roundIds.sort(), rounds.map((round) => round.roundId).sort());
});

test('engine: 失败节点让流水线暂停，retry 复用已完成节点', async () => {
  let failOnce = true;
  const h = await harness([
    PLAN,
    () => {
      if (failOnce) {
        failOnce = false;
        const error = new Error('boom');
        error.status = 500;
        return error;
      }
      return envelope('PASS', '重试后通过，方案覆盖完整。');
    },
    envelope('PASS', '同意，确认通过，可以交付。'),
    envelope('PASS', '不该执行'),
  ]);
  const { latest } = await h.engine.run(h.task);
  assert.equal(latest.status, 'paused');
  assert.equal(latest.nodes.find((run) => run.nodeId === 'M2').status, NODE_STATUS.FAILED);
  const saved = await h.store.readTask(h.task.id);
  assert.equal(saved.status, TASK_STATUS.PAUSED);

  const callsBefore = h.port.calls.length;
  const retried = await h.engine.retry(h.task, latest.roundId);
  assert.equal(retried.status, 'done');
  assert.equal(retried.nodes.find((run) => run.nodeId === 'M2').status, NODE_STATUS.PASS);
  assert.equal(h.port.calls.length - callsBefore, 2, '只重跑失败节点及其后续，不重跑 M1');
});

test('engine: Token 超警戒线时截断，后续节点记 skipped 并标注', async () => {
  const h = await harness(
    [PLAN, envelope('DISAGREE', '缺少压测。', [{ target: '缺少压测', suggestion: '补' }]), envelope('PASS', '同意。'), envelope('PASS', '定稿')],
    { limits: { tokenLimit: 150, nodeTimeoutMs: 3_000, maxRerun: 1, blind: true } },
  );
  const { latest } = await h.engine.run(h.task);
  assert.equal(latest.budget.truncated, true);
  assert.equal(latest.judgeEntered, false);
  assert.ok(latest.skipped.includes('M4'));
  assert.match(latest.final.source, /预算截断/);
  // 截断是正常结束（带标记），不是失败暂停。
  const saved = await h.store.readTask(h.task.id);
  assert.equal(saved.status, TASK_STATUS.DONE);
});

test('engine: 分叉生成新轨迹且原轨迹保留，改动被记录', async () => {
  const h = await harness([
    PLAN,
    envelope('DISAGREE', '缺少压测。', [{ target: '缺少容量压测', suggestion: '补压测' }]),
    envelope('PASS', '同意。'),
    envelope('PASS', '异议处理：- 采纳：缺少容量压测 —— 理由：已补。', [], { action: 'final' }),
    // 分叉那一轮
    PLAN,
    envelope('PASS', '分叉后审查通过，方案已含压测。'),
    envelope('PASS', '分叉后确认通过，可以交付。'),
  ]);
  const first = await h.engine.run(h.task);
  const forked = await h.engine.fork(h.task, {
    roundId: first.latest.roundId,
    fromNode: 'M2',
    patch: { question: '换一个约束：半年内必须交付', constraints: ['半年交付'] },
  });
  assert.notEqual(forked.roundId, first.latest.roundId);
  assert.equal(forked.parentRoundId, first.latest.roundId);
  assert.equal(forked.forkFromNode, 'M2');
  assert.equal(forked.forkChanges.length, 2);
  const original = await h.store.readSnapshot(h.task.id, first.latest.roundId);
  assert.ok(original, '原轨迹必须保留');
  assert.equal(original.final.source, 'M4 定稿');
  assert.equal(forked.patchedTask.question, '换一个约束：半年内必须交付', 'fork 返回打了补丁的任务副本');
  assert.equal(forked.forkChanges.some((change) => change.path === 'question'), true);
});

test('engine: 分叉副本带补丁但不改原任务', async () => {
  const task = { question: '原问题', constraints: ['a'], skillId: 'arch-review', skillOverride: null, queue: normalizeQueue([{ modelId: 'a' }, { modelId: 'b' }, { modelId: 'c' }]), limits: { tokenLimit: 100 } };
  const { task: patched, changes } = applyPatch(task, { question: '新问题', skillId: 'debt-refactor', limits: { tokenLimit: 200 } });
  assert.equal(patched.question, '新问题');
  assert.equal(patched.skillId, 'debt-refactor');
  assert.equal(patched.limits.tokenLimit, 200);
  assert.equal(changes.length, 3);
  assert.equal(task.question, '原问题');
  assert.equal(task.skillId, 'arch-review');
  assert.equal(task.limits.tokenLimit, 100);
});

test('engine: 盲审不给审查节点看前序 model_id，送审文本称「待审方案」', async () => {
  const h = await harness([
    PLAN,
    envelope('DISAGREE', '缺少压测。', [{ target: '缺少压测', suggestion: '补' }]),
    envelope('PASS', '同意。'),
    envelope('PASS', '异议处理：- 采纳：缺少压测 —— 理由：已补。', [], { action: 'final' }),
  ]);
  const { latest } = await h.engine.run(h.task);
  const replays = await h.store.readReplay(h.task.id, latest.roundId);
  const reviewReplays = replays.filter((row) => row.role === 'reviewer' || row.role === 'judge');
  assert.ok(reviewReplays.length >= 2);
  for (const row of reviewReplays) {
    for (const modelId of ['model-a', 'model-b', 'model-c', 'model-d']) {
      assert.equal(row.prompt.includes(modelId), false, row.nodeId + ' 的提示不应出现 ' + modelId);
    }
    assert.ok(row.prompt.includes('待审方案'));
  }
});

test('engine: 上下文路由按节点裁剪，M2 只有问题与核心方案，MN 才看到全部异议', async () => {
  const h = await harness([
    PLAN,
    envelope('DISAGREE', '缺少压测。', [{ target: '缺少容量压测', suggestion: '补压测' }]),
    envelope('DISAGREE', '缺少回滚。', [{ target: '缺少回滚路径', suggestion: '补回滚' }]),
    envelope('PASS', '异议处理：- 采纳：缺少容量压测 —— 理由：已补。- 采纳：缺少回滚路径 —— 理由：已补。', [], { action: 'final' }),
  ]);
  const { latest } = await h.engine.run(h.task);
  const replays = await h.store.readReplay(h.task.id, latest.roundId);
  const byNode = new Map(replays.map((row) => [row.nodeId, row.prompt]));
  assert.ok(byNode.get('M2').includes('[[PLAN]]'));
  assert.equal(byNode.get('M2').includes('缺少回滚'), false, 'M2 不该看到后来的异议');
  assert.ok(byNode.get('M3').includes('缺少容量压测'), 'M3 应看到前序异议摘要');
  assert.ok(byNode.get('M4').includes('缺少容量压测'));
  assert.ok(byNode.get('M4').includes('缺少回滚路径'));
  const table = routeTable(h.task, latest.nodes);
  assert.equal(table[0].materials[0], '原始问题');
  assert.equal(table[1].materials.includes('前序异议摘要'), false);
  assert.equal(table[3].materials.includes('全部异议摘要'), true);
});

test('engine: 事件日志完整且序号递增', async () => {
  const h = await harness([
    PLAN,
    envelope('PASS', '同意，方案覆盖完整。'),
    envelope('PASS', '同意，确认通过。'),
    envelope('PASS', '跳过'),
  ]);
  const { latest } = await h.engine.run(h.task);
  const events = await h.store.readEvents(h.task.id, latest.roundId, 0);
  assert.ok(events.length >= 8);
  const seqs = events.map((event) => event.seq);
  assert.deepEqual(seqs, seqs.map((_, index) => index + 1));
  const types = events.map((event) => event.type);
  assert.ok(types.includes('round.start'));
  assert.ok(types.includes('node.start'));
  assert.ok(types.includes('node.envelope'));
  assert.ok(types.includes('pipeline.earlyStop'));
  assert.ok(types.includes('compose.done'));
  assert.ok(types.includes('round.end'));
});

test('engine: 备选模型接管时节点仍算成功并记录实际模型', async () => {
  const script = [
    PLAN,
    () => {
      const error = new Error('primary down');
      error.status = 503;
      return error;
    },
    envelope('PASS', '备选模型接管，方案覆盖完整。'),
    envelope('PASS', '同意，确认通过。'),
    envelope('PASS', '跳过'),
  ];
  const h = await harness(script, {
    queue: [
      { modelId: 'model-a' },
      { modelId: 'model-b', fallbackModelId: 'model-backup' },
      { modelId: 'model-c' },
      { modelId: 'model-d' },
    ],
  });
  const { latest } = await h.engine.run(h.task);
  const m2 = latest.nodes.find((run) => run.nodeId === 'M2');
  assert.equal(m2.status, NODE_STATUS.PASS);
  assert.equal(m2.usedModelId, 'model-backup');
  assert.equal(m2.viaFallback, true);
});

test('engine: judge-fix 记录请求/实际模型、尝试、备选标记与通道来源', async () => {
  const script = [
    PLAN,
    envelope('DISAGREE', '审查：缺少容量压测。', [{ target: '缺少容量压测', suggestion: '补压测' }]),
    envelope('PASS', '同意，其余风险可控。'),
    envelope('PASS', '定稿：直接上线。', [], { action: 'final' }),
    () => { const error = new Error('fix primary down'); error.status = 503; return error; },
    envelope('PASS', '补写：采纳：缺少容量压测 —— 理由：已补压测方案。'),
  ];
  const h = await harness(script, {
    queue: [{ modelId: 'model-a' }, { modelId: 'model-b' }, { modelId: 'model-c' }, { modelId: 'model-d', fallbackModelId: 'model-backup' }],
    channel: { channel: 'dsh', requested: 'auto', fallback: false, reason: '使用宿主模型服务' },
  });
  const { latest } = await h.engine.run(h.task);
  assert.equal(latest.channel, 'dsh');
  assert.equal(latest.channelRequested, 'auto');
  assert.equal(latest.evidence.fixPasses, 1);
  const replay = await h.store.readReplay(h.task.id, latest.roundId);
  const fix = replay.find((row) => row.role === 'judge-fix');
  assert.ok(fix, '补写必须独立留一条 replay');
  assert.equal(fix.requestedModelId, 'model-d');
  assert.equal(fix.usedModelId, 'model-backup');
  assert.equal(fix.viaFallback, true);
  assert.equal(fix.ok, true);
  assert.equal(fix.attempts.length, 2);
  assert.equal(fix.channel, 'dsh');
  assert.equal(fix.channelReason, '使用宿主模型服务');
  const events = await h.store.readEvents(h.task.id, latest.roundId, 0);
  const start = events.find((event) => event.type === 'round.start');
  assert.equal(start.payload.channel, 'dsh');
  assert.equal(start.payload.channelFallback, false);
  const report = await h.engine.report(h.task, latest.roundId);
  assert.match(report, /通道 dsh/);
  assert.match(report, /通道来源：配置 auto/);
});

test('engine: judge-fix 主备都失败也留下失败记录', async () => {
  const script = [
    PLAN,
    envelope('DISAGREE', '审查：缺少容量压测。', [{ target: '缺少容量压测', suggestion: '补压测' }]),
    envelope('PASS', '同意，其余风险可控。'),
    envelope('PASS', '定稿：直接上线。', [], { action: 'final' }),
    () => { const error = new Error('fix primary down'); error.status = 503; return error; },
    () => { const error = new Error('fix fallback down'); error.status = 503; return error; },
  ];
  const h = await harness(script, {
    queue: [{ modelId: 'model-a' }, { modelId: 'model-b' }, { modelId: 'model-c' }, { modelId: 'model-d', fallbackModelId: 'model-backup' }],
  });
  const { latest } = await h.engine.run(h.task);
  const replay = await h.store.readReplay(h.task.id, latest.roundId);
  const fix = replay.find((row) => row.role === 'judge-fix');
  assert.ok(fix, '失败也不能丢回放记录');
  assert.equal(fix.ok, false);
  assert.equal(fix.requestedModelId, 'model-d');
  assert.equal(fix.usedModelId, 'model-backup');
  assert.equal(fix.viaFallback, true);
  assert.equal(fix.attempts.length, 2);
  assert.ok(fix.failure);
  assert.ok(latest.fixError, '快照保留补写失败摘要');
  assert.equal(latest.evidence.fixPasses ?? 0, 0);
});
test('engine: 并发起同一任务被拒绝', async () => {
  const h = await harness([PLAN, envelope('PASS', '同意。'), envelope('PASS', '同意。'), envelope('PASS', '跳过')]);
  const running = h.engine.run(h.task);
  await assert.rejects(() => h.engine.run(h.task), /正在跑/);
  await running;
});

test('engine: 报告写入磁盘且包含轨迹编号', async () => {
  const h = await harness([PLAN, envelope('PASS', '同意，方案覆盖完整。'), envelope('PASS', '同意，确认通过。'), envelope('PASS', '跳过')]);
  const { latest } = await h.engine.run(h.task);
  const report = await h.engine.report(h.task, latest.roundId, { scenarioName: '软件架构选型' });
  assert.ok(report.includes(latest.roundId));
  const onDisk = await readFile(join(h.store.roundDir(h.task.id, latest.roundId), 'report.md'), 'utf8');
  assert.equal(onDisk, report);
});

test('router: 盲审泄漏检测能抓出模型名与厂商', () => {
  const queue = [{ modelId: 'codex/gpt-6.1-sol' }, { modelId: 'claude-code/claude-opus-5-5' }, { modelId: 'deepseek-account/deepseek-flash' }];
  // 带路由的完整标识、裸模型名、厂商名三种写法都要抓到。
  assert.deepEqual(findBlindLeaks('本轮由 codex/gpt-6.1-sol 提出', queue), ['codex/gpt-6.1-sol', 'gpt-6.1-sol']);
  assert.deepEqual(findBlindLeaks('由 gpt-6.1-sol 先出方案', queue), ['gpt-6.1-sol']);
  assert.deepEqual(findBlindLeaks('使用 openai 的模型', queue), ['openai']);
  assert.deepEqual(findBlindLeaks('完全干净的提示', queue), []);
});

test('router: 审查与裁决提示都要求 JSON 信封且不写模型身份', () => {
  const task = { question: '要不要拆？', constraints: ['不停机'] };
  const skill = { standards: ['a', 'b', 'c'], dimensions: ['x'], thresholds: { minRisks: 1, maxRisks: 2, disagreeWhen: 'w' }, instruction: '先列风险', prompt: null };
  const review = buildReviewerPrompt({ task, skill, corePlan: '核心', priorRuns: [], nodeId: 'M2', position: 1, total: 4 });
  assert.ok(review.includes('[[ROLE:REVIEW]]'));
  assert.ok(review.includes('[[PLAN]]'));
  assert.ok(review.includes('"status"'));
  assert.equal(review.includes('model-'), false);
  const judge = buildJudgePrompt({ task, skill, corePlan: '核心', priorRuns: [], nodeId: 'M4' });
  assert.ok(judge.includes('[[ROLE:JUDGE]]'));
  assert.ok(judge.includes('action'));
});
