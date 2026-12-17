import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { SKILLS, SKILL_IDS, resolveSkill, describeSkill, isKnownSkillId } from '../src/cascade/skills.js';
import { SCENARIOS, SCENARIO_IDS, getScenario, scenarioDefaults } from '../src/cascade/scenarios.js';
import {
  DEFAULT_POOL,
  LINEUP_PRESETS,
  normalizeQueue,
  queueFromPreset,
  roleAt,
  validateQueue,
} from '../src/cascade/pool.js';
import { buildTask, summarizeTask, queueRoles } from '../src/cascade/task.js';
import { createStore, newRoundId } from '../src/cascade/store.js';
import {
  canRead,
  canWrite,
  createTokenVerifier,
  isOwner,
  resolveSession,
  auditEvent,
} from '../src/cascade/auth.js';
import { LIMITS, SPACE, NODE_ROLE } from '../src/cascade/shared/constants.js';

async function tempDir(label) {
  return mkdtemp(join(tmpdir(), 'cascade-' + label + '-'));
}

test('skills: 四套预设技能都在，且三条标准齐全', () => {
  assert.deepEqual(SKILL_IDS, ['arch-review', 'debt-refactor', 'product-feasibility', 'crisis-playbook']);
  for (const id of SKILL_IDS) {
    const skill = SKILLS[id];
    assert.equal(skill.standards.length, 3, id + ' 应有三条硬性标准');
    assert.ok(skill.standards.some((line) => line.includes('约束完备性')));
    assert.ok(skill.standards.some((line) => line.includes('逻辑与事实可靠性')));
    assert.ok(skill.standards.some((line) => line.includes('风险与边界覆盖')));
    assert.equal(skill.thresholds.minRisks, LIMITS.MIN_RISKS);
    assert.equal(skill.thresholds.maxRisks, LIMITS.MAX_RISKS);
    assert.ok(skill.dimensions.length >= 3);
    assert.ok(skill.instruction.includes('先列出'));
    assert.equal(isKnownSkillId(id), true);
  }
  assert.equal(isKnownSkillId('nope'), false);
});

test('skills: 覆盖只作用于任务副本，预设原文不变', () => {
  const before = SKILLS['arch-review'];
  const copy = resolveSkill('arch-review', {
    instruction: '自定义指令',
    dimensions: ['自定义维度'],
    thresholds: { maxRisks: 3, disagreeWhen: '自定义条件' },
    prompt: '默认提示被覆盖',
  });
  assert.equal(copy.instruction, '自定义指令');
  assert.deepEqual(copy.dimensions, ['自定义维度']);
  assert.equal(copy.thresholds.maxRisks, 3);
  assert.equal(copy.thresholds.minRisks, LIMITS.MIN_RISKS);
  assert.equal(copy.thresholds.disagreeWhen, '自定义条件');
  assert.equal(copy.prompt, '默认提示被覆盖');
  assert.equal(copy.customized, true);
  assert.notEqual(before.instruction, copy.instruction);
  assert.equal(before.dimensions.length >= 3, true);
  assert.equal(resolveSkill('missing'), null);
});

test('skills: minRisks 大于 maxRisks 时自动收敛，描述串带三条标准', () => {
  const copy = resolveSkill('debt-refactor', { thresholds: { minRisks: 3, maxRisks: 1 } });
  assert.equal(copy.thresholds.minRisks, 3);
  assert.equal(copy.thresholds.maxRisks, 3);
  const text = describeSkill(copy);
  assert.ok(text.includes('约束完备性'));
  assert.ok(text.includes('不少于 3 条且不多于 3 条'));
});

test('scenarios: 四个演示场景各自绑定技能与默认队列长度', () => {
  assert.deepEqual(SCENARIO_IDS, ['architecture', 'tech-debt', 'product', 'crisis']);
  for (const id of SCENARIO_IDS) {
    const scenario = getScenario(id);
    assert.ok(scenario);
    assert.ok(isKnownSkillId(scenario.skillId), scenario.skillId + ' 应绑定已知技能');
    assert.ok(scenario.defaultQueueLength >= LIMITS.MIN_QUEUE && scenario.defaultQueueLength <= LIMITS.MAX_QUEUE);
    assert.ok(scenario.sampleQuestion.length > 10);
    assert.ok(scenario.sampleConstraints.length > 0);
    const defaults = scenarioDefaults(id);
    assert.equal(defaults.skillId, scenario.skillId);
    assert.equal(defaults.queueLength, scenario.defaultQueueLength);
    assert.equal(defaults.skillIds.length, SKILL_IDS.length);
  }
  assert.equal(getScenario('nope'), null);
  assert.equal(SCENARIOS.architecture.name, '软件架构选型');
});

test('pool: 角色由位置决定，首格提案、末格裁决、中间审查', () => {
  assert.equal(roleAt(0, 3), NODE_ROLE.PROPOSER);
  assert.equal(roleAt(1, 3), NODE_ROLE.REVIEWER);
  assert.equal(roleAt(2, 3), NODE_ROLE.JUDGE);
  const queue = normalizeQueue([{ modelId: 'a' }, { modelId: 'b' }, { modelId: 'c' }]);
  assert.deepEqual(queue.map((node) => node.nodeId), ['M1', 'M2', 'M3']);
  assert.deepEqual(queue.map((node) => node.role), ['proposer', 'reviewer', 'judge']);
});

test('pool: 队列校验拒绝过短、过长、重复 model_id 与备选重复', () => {
  assert.equal(validateQueue([{ modelId: 'a' }, { modelId: 'b' }]).ok, false);
  assert.equal(validateQueue([{ modelId: 'a' }, { modelId: 'b' }, { modelId: 'c' }, { modelId: 'd' }, { modelId: 'e' }, { modelId: 'f' }]).ok, false);
  const duplicate = validateQueue([{ modelId: 'a' }, { modelId: 'a' }, { modelId: 'c' }]);
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.code, 'QUEUE_DUPLICATE');
  const fallbackClash = validateQueue([
    { modelId: 'a', fallbackModelId: 'z' },
    { modelId: 'z' },
    { modelId: 'c' },
  ]);
  assert.equal(fallbackClash.ok, false, '备选模型也要计入唯一性');
  assert.equal(validateQueue([{ modelId: 'a' }, { modelId: '' }, { modelId: 'c' }]).code, 'QUEUE_EMPTY_MODEL');
  assert.equal(validateQueue([{ modelId: 'a' }, { modelId: 'b' }, { modelId: 'c' }]).ok, true);
  assert.equal(validateQueue([{ modelId: 'a' }], { allowSingle: true }).ok, true);
});

test('pool: 四套搭配预设都能生成合法队列', () => {
  assert.equal(LINEUP_PRESETS.length, 4);
  for (const preset of LINEUP_PRESETS) {
    const queue = queueFromPreset(preset.id);
    assert.ok(queue.length >= LIMITS.MIN_QUEUE && queue.length <= LIMITS.MAX_QUEUE, preset.id);
    assert.equal(validateQueue(queue).ok, true, preset.id + ' 生成后应合法');
  }
  assert.ok(DEFAULT_POOL.length >= 4);
});

test('task: 构建任务时拒绝空问题与未知场景/技能', () => {
  assert.equal(buildTask({ question: '' }).ok, false);
  assert.equal(buildTask({ question: 'x', scenarioId: 'nope' }).ok, false);
  assert.equal(buildTask({ question: 'x', scenarioId: 'architecture', skillId: 'nope' }).ok, false);
  const bad = buildTask({ question: 'x', scenarioId: 'architecture', queue: [{ modelId: 'a' }] });
  assert.equal(bad.ok, false);
  assert.equal(bad.message, '队列至少 3 个节点');
});

test('task: 默认值与限额被夹到合法区间', () => {
  const built = buildTask({
    question: '要不要拆微服务',
    scenarioId: 'architecture',
    constraints: ['不停机', ''],
    limits: { nodeTimeoutMs: 1, tokenLimit: 5, maxRerun: 9 },
    owner: { id: 'u1', name: '陈' },
  });
  assert.equal(built.ok, true);
  const task = built.task;
  assert.equal(task.limits.nodeTimeoutMs, 5_000);
  assert.equal(task.limits.tokenLimit, 100);
  assert.equal(task.limits.maxRerun, 3);
  assert.deepEqual(task.constraints, ['不停机']);
  assert.equal(task.queue.length, SCENARIOS.architecture.defaultQueueLength);
  assert.equal(task.owner.id, 'u1');
  const summary = summarizeTask(task);
  assert.equal(summary.queueLength, task.queue.length);
  assert.equal(queueRoles(task).length, task.queue.length);
});

test('store: 任务、事件序号、快照、报告、回放与审计都能落地', async () => {
  const workspace = await tempDir('store');
  const store = createStore({ workspace });
  await store.ensure();
  const built = buildTask({ question: '迁移方案', scenarioId: 'architecture' });
  const task = await store.createTask(built.task);

  assert.equal((await store.readTask(task.id)).question, '迁移方案');
  await store.updateTask(task.id, { status: 'running' });
  assert.equal((await store.readTask(task.id)).status, 'running');

  const roundId = newRoundId(task.id, 'r1');
  const first = await store.appendEvent(task.id, roundId, { type: 'round.start', payload: {} });
  const second = await store.appendEvent(task.id, roundId, { type: 'node.start', payload: { nodeId: 'M1' } });
  assert.equal(first.seq, 1);
  assert.equal(second.seq, 2);
  const events = await store.readEvents(task.id, roundId, 1);
  assert.equal(events.length, 1);
  assert.equal(events[0].payload.nodeId, 'M1');

  await store.writeSnapshot(task.id, roundId, { roundId, index: 1, status: 'done' });
  assert.equal((await store.readSnapshot(task.id, roundId)).status, 'done');
  await store.writeReport(task.id, roundId, '# 报告');
  assert.equal(await store.readReport(task.id, roundId), '# 报告');
  await store.appendReplay(task.id, roundId, { nodeId: 'M1', prompt: 'p', raw: 'r' });
  assert.equal((await store.readReplay(task.id, roundId)).length, 1);
  await store.audit({ action: 'task.created', taskId: task.id });
  assert.equal((await store.readAudit()).slice(-1)[0].action, 'task.created');

  const listed = await store.listTasks();
  assert.equal(listed.length, 1);
  assert.equal((await store.listRounds(task.id)).length, 1);
  const onDisk = await readFile(join(store.taskDir(task.id), 'task.json'), 'utf8');
  assert.ok(onDisk.includes('迁移方案'));
});

test('store: 相对 root 相对工作区解析，绝对 root 保持原样', async () => {
  const workspace = await tempDir('store-root');
  const relative = createStore({ workspace, root: 'trails' });
  assert.equal(relative.root, join(workspace, 'trails'));
  const absolute = await tempDir('store-abs');
  const explicit = createStore({ workspace, root: absolute });
  assert.equal(explicit.root, absolute);
});

test('store: 路径注入被拒绝', async () => {
  const workspace = await tempDir('guard');
  const store = createStore({ workspace });
  await assert.rejects(() => store.readTask('../../etc/passwd'), /不合法/);
  await assert.rejects(() => store.writeSnapshot('task-ok', '../x', {}), /不合法/);
});

test('auth: 私有空间只有所有者可读，公共空间可读但只读', () => {
  const owner = { id: 'u1', name: '甲' };
  const other = { id: 'u2', name: '乙' };
  const privateTask = { owner, space: SPACE.PRIVATE, sharedWith: [] };
  const publicTask = { owner, space: SPACE.PUBLIC, sharedWith: [] };
  const sharedTask = { owner, space: SPACE.PRIVATE, sharedWith: ['u2'] };
  assert.equal(isOwner(owner, privateTask), true);
  assert.equal(isOwner(other, privateTask), false);
  assert.equal(canRead(owner, privateTask), true);
  assert.equal(canRead(other, privateTask), false);
  assert.equal(canWrite(other, privateTask), false);
  assert.equal(canRead(other, publicTask), true);
  assert.equal(canWrite(other, publicTask), false);
  assert.equal(canRead(other, sharedTask), true);
});

test('auth: 本地模拟鉴权与母平台令牌校验钩子', async () => {
  const verifier = createTokenVerifier();
  const off = verifier.register((token) => (token === 'good' ? { userId: 'pm-1', name: '母平台用户' } : null));
  assert.deepEqual(await resolveSession({ headers: {} }), { ok: true, session: { id: 'local', name: '本机用户', local: true } });
  assert.equal((await resolveSession({ headers: { 'x-cascade-token': 'good' } }, { verifier })).session.id, 'pm-1');
  assert.equal((await resolveSession({ headers: { 'x-cascade-token': 'bad' } }, { verifier })).status, 401);
  assert.equal((await resolveSession({ headers: { authorization: 'Bearer good' } }, { verifier })).session.id, 'pm-1');
  off();
  assert.equal(verifier.size, 0);
});

test('auth: 审计写不进存储时不抛错', async () => {
  const result = await auditEvent(null, 'task.created');
  assert.equal(result, null);
  const store = createStore({ workspace: await tempDir('audit') });
  await store.ensure();
  const row = await auditEvent(store, 'task.created', { taskId: 't1' });
  assert.equal(row.action, 'task.created');
});

test('store: 同一个文件并发写不会串行错乱', async () => {
  const workspace = await tempDir('race');
  const store = createStore({ workspace });
  await store.ensure();
  const built = buildTask({ question: '并发', scenarioId: 'product' });
  const task = await store.createTask(built.task);
  await Promise.all(
    Array.from({ length: 20 }, (_, index) => store.updateTask(task.id, { title: '标题 ' + index })),
  );
  const final = await store.readTask(task.id);
  assert.equal(typeof final.title, 'string');
  const info = await stat(join(store.taskDir(task.id), 'task.json'));
  assert.ok(info.size > 0);
});
