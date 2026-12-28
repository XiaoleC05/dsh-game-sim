import { panelError } from '../dom.js';
/**
 * 新建任务：场景 → 技能 → 队列 → 空间与 Token 警戒线。
 * 场景只提供默认值；技能覆盖只写进本任务副本，预设原文不动。
 */
import {
  badge,
  button,
  card,
  checkLine,
  el,
  errorBox,
  field,
  inputControl,
  selectControl,
  textareaControl,
} from '../dom.js';

const ROLE_CN = { proposer: '提案', reviewer: '审查', judge: '裁决' };
const MIN_QUEUE = 3;
const MAX_QUEUE = 5;
const DEFAULT_TOKEN_LIMIT = 120000;

function roleAt(index, length) {
  if (index === 0) return 'proposer';
  if (index === length - 1) return 'judge';
  return 'reviewer';
}

function normalizeQueue(rows) {
  const length = rows.length;
  return rows.map((row, index) => ({
    nodeId: 'M' + (index + 1),
    role: roleAt(index, length),
    modelId: row.modelId ?? '',
    fallbackModelId: row.fallbackModelId ?? '',
  }));
}

export async function render(ctx) {
  let bootstrap;
  try {
    bootstrap = await ctx.getBootstrap();
  } catch (error) {
    return {
      node: card('新建任务', {}, errorBox(panelError(error), () => ctx.navigate('setup'))),
    };
  }

  const scenarios = bootstrap.scenarios ?? [];
  const skills = bootstrap.skills ?? [];
  const pool = bootstrap.pool ?? [];
  const presets = bootstrap.presets ?? [];
  const spaces = bootstrap.spaces ?? ['private', 'public'];

  const skillOf = (id) => skills.find((item) => item.id === id) ?? skills[0] ?? null;
  const scenarioOf = (id) => scenarios.find((item) => item.id === id) ?? scenarios[0] ?? null;
  const poolOptions = () => pool.map((item) => ({ value: item.modelId, label: item.label + '（' + item.modelId + '）' }));
  const modelLabel = (modelId) => pool.find((item) => item.modelId === modelId)?.label ?? modelId ?? '未绑定';

  /** 按长度凑一支不重复的模型队列，重复的 model_id 会让后端拒绝启动。 */
  function buildQueue(length, preferred = []) {
    const picked = [];
    const seen = new Set();
    const candidates = [...preferred, ...pool.map((item) => item.modelId)];
    for (let index = 0; index < length; index++) {
      let candidate = candidates.find((modelId) => modelId && !seen.has(modelId));
      if (!candidate) candidate = pool[index % Math.max(1, pool.length)]?.modelId ?? '';
      if (candidate) seen.add(candidate);
      picked.push({ modelId: candidate ?? '', fallbackModelId: '' });
    }
    return normalizeQueue(picked);
  }

  function overrideFromSkill(skillId) {
    const skill = skillOf(skillId);
    return {
      enabled: false,
      dimensions: [...(skill?.dimensions ?? [])],
      minRisks: Number(skill?.thresholds?.minRisks ?? 1),
      maxRisks: Number(skill?.thresholds?.maxRisks ?? 2),
      disagreeWhen: String(skill?.thresholds?.disagreeWhen ?? ''),
      instruction: String(skill?.instruction ?? ''),
    };
  }

  const defaultPreset = presets.find((item) => item.id === bootstrap.defaultPreset) ?? presets[0] ?? null;
  const firstScenario = scenarioOf(scenarios[0]?.id);

  const form = {
    scenarioId: firstScenario?.id ?? 'architecture',
    skillId: firstScenario?.skillId ?? skills[0]?.id ?? '',
    question: String(firstScenario?.sampleQuestion ?? ''),
    title: '',
    constraints: [...(firstScenario?.sampleConstraints ?? [])],
    queue: buildQueue(
      Number(firstScenario?.defaultQueueLength ?? MIN_QUEUE),
      (defaultPreset?.queue ?? []).map((item) => item.modelId),
    ),
    space: spaces.includes('private') ? 'private' : spaces[0] ?? 'private',
    tokenLimit: DEFAULT_TOKEN_LIMIT,
    blind: true,
    maxRerun: 1,
    fullContext: false,
    override: overrideFromSkill(firstScenario?.skillId ?? skills[0]?.id ?? ''),
  };

  const root = el('div', { class: 'stack' });
  const constraintsRegion = el('div', { class: 'stack' });
  const overrideRegion = el('div', { class: 'stack' });
  const queueRegion = el('div', { class: 'stack' });
  const verdictRegion = el('div', { class: 'stack', role: 'status', 'aria-live': 'polite' });
  const submitBtn = button('创建任务', () => submit(), { variant: 'btn-primary' });

  function problems() {
    const rows = [];
    if (!form.question.trim()) rows.push('议题不能为空：写清要推演的那个问题。');
    const length = form.queue.length;
    if (length < MIN_QUEUE) rows.push('队列至少 ' + MIN_QUEUE + ' 个节点，当前 ' + length + ' 个。');
    if (length > MAX_QUEUE) rows.push('队列最多 ' + MAX_QUEUE + ' 个节点，当前 ' + length + ' 个。');
    const seen = new Map();
    form.queue.forEach((row, index) => {
      const label = row.nodeId ?? 'M' + (index + 1);
      if (!row.modelId) rows.push(label + ' 没有绑定模型。');
      for (const slot of [row.modelId, row.fallbackModelId].filter(Boolean)) {
        if (seen.has(slot)) rows.push('模型重复：' + slot + ' 已在 ' + seen.get(slot) + ' 出现，备选模型也计入校验。');
        else seen.set(slot, label);
      }
    });
    if (form.override?.enabled && Number(form.override.minRisks) > Number(form.override.maxRisks)) {
      rows.push('风险条数下限不能大于上限。');
    }
    if (!Number.isFinite(Number(form.tokenLimit)) || Number(form.tokenLimit) < 100) {
      rows.push('Token 警戒线至少 100。');
    }
    return [...new Set(rows)];
  }

  function validate() {
    const rows = problems();
    submitBtn.disabled = rows.length > 0;
    verdictRegion.replaceChildren(
      rows.length === 0
        ? el(
            'p',
            { class: 'hint' },
            badge('可创建', 'ok'),
            ' 队列 ' + form.queue.length + ' 个节点，模型无重复，可以启动新一轮。',
          )
        : el(
            'div',
            { class: 'banner banner-warn' },
            el('p', { class: 'banner-text' }, el('strong', { text: '先修这些：' }), rows.join(' ')),
          ),
    );
    return rows;
  }

  function paintConstraints() {
    const rows = form.constraints.map((value, index) =>
      el(
        'div',
        { class: 'field-row' },
        inputControl({
          value,
          placeholder: '硬约束，例如：迁移期不能停机',
          'aria-label': '第 ' + (index + 1) + ' 条约束',
          onInput: (next) => {
            form.constraints[index] = next;
            validate();
          },
        }),
        button(
          '删除',
          () => {
            form.constraints.splice(index, 1);
            paintConstraints();
            validate();
          },
          { variant: 'btn-small btn-quiet' },
        ),
      ),
    );
    rows.push(
      button(
        '添加约束',
        () => {
          form.constraints.push('');
          paintConstraints();
          validate();
        },
        { variant: 'btn-small' },
      ),
    );
    constraintsRegion.replaceChildren(...rows);
  }

  function paintOverride() {
    const override = form.override;
    const skill = skillOf(form.skillId);
    const nodes = [];

    nodes.push(
      checkLine(
        '覆盖本任务的技能副本（预设原文不改，只改本任务副本）',
        override.enabled,
        (checked) => {
          form.override.enabled = checked;
          paintOverride();
          validate();
        },
      ),
    );

    if (!override.enabled) {
      nodes.push(
        el(
          'p',
          { class: 'hint' },
          '当前使用预设原文。勾选后可改维度、风险条数、DISAGREE 条件与审查提示；改动只进入任务副本，' +
            '报告里会标注「本任务覆盖了预设技能的部分内容」。',
        ),
      );
      nodes.push(
        el(
          'div',
          { class: 'row tight' },
          el('span', { class: 'hint', text: '三项硬性标准（只读）：' }),
          (skill?.standards ?? []).map((line) => badge(line.slice(0, 12), '', line)),
        ),
      );
      overrideRegion.replaceChildren(el('fieldset', { class: 'fieldset' }, el('legend', { text: '技能覆盖' }), ...nodes));
      return;
    }

    const dimensionRows = override.dimensions.map((value, index) =>
      el(
        'div',
        { class: 'field-row' },
        inputControl({
          value,
          'aria-label': '审查维度 ' + (index + 1),
          onInput: (next) => {
            form.override.dimensions[index] = next;
          },
        }),
        button(
          '删除',
          () => {
            form.override.dimensions.splice(index, 1);
            paintOverride();
          },
          { variant: 'btn-small btn-quiet' },
        ),
      ),
    );

    nodes.push(
      el(
        'div',
        { class: 'stack' },
        el('span', { class: 'field-label', text: '审查维度' }),
        ...dimensionRows,
        button(
          '添加维度',
          () => {
            form.override.dimensions.push('');
            paintOverride();
          },
          { variant: 'btn-small' },
        ),
      ),
      el(
        'div',
        { class: 'row' },
        field(
          '风险条数下限',
          inputControl({
            type: 'number',
            min: 1,
            max: 4,
            value: override.minRisks,
            onInput: (next) => {
              form.override.minRisks = Number(next) || 1;
              validate();
            },
          }),
        ),
        field(
          '风险条数上限',
          inputControl({
            type: 'number',
            min: 1,
            max: 4,
            value: override.maxRisks,
            onInput: (next) => {
              form.override.maxRisks = Number(next) || 1;
              validate();
            },
          }),
        ),
      ),
      field(
        '记为 DISAGREE 的条件',
        textareaControl({
          value: override.disagreeWhen,
          rows: 2,
          onInput: (next) => {
            form.override.disagreeWhen = next;
          },
        }),
      ),
      field(
        '审查提示（只改本任务副本）',
        textareaControl({
          value: override.instruction,
          rows: 6,
          onInput: (next) => {
            form.override.instruction = next;
          },
        }),
        '预设技能的提示原文保存在 skills.js，这里的修改只写进当前任务。',
      ),
      el(
        'div',
        { class: 'row tight' },
        button(
          '重置为预设原文',
          () => {
            form.override = overrideFromSkill(form.skillId);
            form.override.enabled = true;
            paintOverride();
            validate();
          },
          { variant: 'btn-small' },
        ),
        el('span', { class: 'hint', text: skill ? '当前技能：' + skill.name : '' }),
      ),
    );

    overrideRegion.replaceChildren(el('fieldset', { class: 'fieldset' }, el('legend', { text: '技能覆盖' }), ...nodes));
  }

  function paintQueue() {
    const nodes = [];

    nodes.push(
      el(
        'div',
        { class: 'row' },
        field(
          '按搭配预设一键套用',
          selectControl(
            (presets.length ? presets : [{ id: '', name: '没有可用预设' }]).map((preset) => ({
              value: preset.id,
              label: preset.name + (preset.queue ? '（' + preset.queue.length + ' 个节点）' : ''),
            })),
            presets.find((item) => item.id === bootstrap.defaultPreset)?.id ?? presets[0]?.id ?? '',
            (value) => {
              const preset = presets.find((item) => item.id === value);
              if (!preset) return;
              form.queue = normalizeQueue(
                (preset.queue ?? []).map((row) => ({ modelId: row.modelId, fallbackModelId: row.fallbackModelId ?? '' })),
              );
              paintQueue();
              validate();
            },
            { 'aria-label': '搭配预设' },
          ),
        ),
        el('span', { class: 'hint', text: '套用后仍可逐节点换模型、调顺序。' }),
      ),
    );

    const header = el(
      'div',
      { class: 'row tight', 'aria-hidden': 'true' },
      el('span', { class: 'hint nowrap', style: { minWidth: '52px' }, text: '节点' }),
      el('span', { class: 'hint nowrap', style: { minWidth: '42px' }, text: '角色' }),
      el('span', { class: 'hint', style: { flex: '1 1 200px' }, text: '主模型 / 备选模型' }),
      el('span', { class: 'hint nowrap', style: { minWidth: '120px' }, text: '顺序' }),
    );
    nodes.push(header);

    form.queue.forEach((row, index) => {
      nodes.push(
        el(
          'div',
          { class: 'row tight', dataset: { index: String(index) } },
          el('span', { class: 'badge badge-info nowrap', text: row.nodeId, title: '节点编号由队列位置决定' }),
          el('span', { class: 'hint nowrap', style: { minWidth: '42px' }, text: ROLE_CN[row.role] ?? row.role }),
          el(
            'div',
            { class: 'row tight', style: { flex: '1 1 320px' } },
            selectControl(
              poolOptions(),
              row.modelId,
              (value) => {
                form.queue[index].modelId = value;
                validate();
              },
              { 'aria-label': row.nodeId + ' 主模型' },
            ),
            selectControl(
              [{ value: '', label: '不使用备选' }, ...poolOptions()],
              row.fallbackModelId ?? '',
              (value) => {
                form.queue[index].fallbackModelId = value;
                validate();
              },
              { 'aria-label': row.nodeId + ' 备选模型' },
            ),
          ),
          el(
            'div',
            { class: 'row tight' },
            button(
              '上移',
              () => move(index, -1),
              { variant: 'btn-small', disabled: index === 0 },
            ),
            button(
              '下移',
              () => move(index, 1),
              { variant: 'btn-small', disabled: index === form.queue.length - 1 },
            ),
            button(
              '删除',
              () => {
                if (form.queue.length <= MIN_QUEUE) return;
                form.queue.splice(index, 1);
                form.queue = normalizeQueue(form.queue);
                paintQueue();
                validate();
              },
              { variant: 'btn-small btn-quiet', disabled: form.queue.length <= MIN_QUEUE },
            ),
          ),
        ),
      );
    });

    nodes.push(
      el(
        'div',
        { class: 'row tight' },
        button(
          '添加节点',
          () => {
            if (form.queue.length >= MAX_QUEUE) return;
            form.queue.push({ modelId: '', fallbackModelId: '' });
            form.queue = normalizeQueue(form.queue);
            paintQueue();
            validate();
          },
          { variant: 'btn-small', disabled: form.queue.length >= MAX_QUEUE },
        ),
        el('span', {
          class: 'hint',
          text: '长度 ' + form.queue.length + ' / 3–5；编号与角色按位置自动重排（首格提案、末格裁决）。',
        }),
      ),
    );

    queueRegion.replaceChildren(...nodes);
  }

  function move(index, delta) {
    const target = index + delta;
    if (target < 0 || target >= form.queue.length) return;
    const rows = [...form.queue];
    const [row] = rows.splice(index, 1);
    rows.splice(target, 0, row);
    form.queue = normalizeQueue(rows);
    paintQueue();
    validate();
  }

  async function submit() {
    const rows = validate();
    if (rows.length > 0) return;
    submitBtn.disabled = true;
    submitBtn.textContent = '创建中…';
    try {
      const payload = {
        title: form.title.trim(),
        question: form.question.trim(),
        constraints: form.constraints.map((item) => item.trim()).filter(Boolean),
        scenarioId: form.scenarioId,
        skillId: form.skillId,
        space: form.space,
        queue: form.queue.map((row) => ({ modelId: row.modelId, fallbackModelId: row.fallbackModelId || null })),
        limits: {
          tokenLimit: Number(form.tokenLimit) || DEFAULT_TOKEN_LIMIT,
          blind: form.blind !== false,
          maxRerun: Number(form.maxRerun),
          fullContext: Boolean(form.fullContext),
        },
      };
      if (form.override.enabled) {
        payload.skillOverride = {
          dimensions: form.override.dimensions.map((item) => item.trim()).filter(Boolean),
          thresholds: {
            minRisks: Number(form.override.minRisks),
            maxRisks: Number(form.override.maxRisks),
            disagreeWhen: form.override.disagreeWhen.trim(),
          },
          instruction: form.override.instruction,
        };
      }
      const result = await ctx.post('/tasks', payload);
      if (!result.ok) throw new Error('创建失败');
      ctx.notice('任务已创建：' + (result.task?.title ?? ''), 'ok');
      ctx.setContext({ taskId: result.task.id, roundId: '', nodeId: '' });
      ctx.navigate('live/' + encodeURIComponent(result.task.id));
    } catch (error) {
      verdictRegion.replaceChildren(errorBox(panelError(error), () => submit()));
      submitBtn.disabled = false;
      submitBtn.textContent = '创建任务';
    }
  }

  const scenarioSelect = selectControl(
    scenarios.map((scenario) => ({ value: scenario.id, label: scenario.name })),
    form.scenarioId,
    (value) => {
      const scenario = scenarioOf(value);
      if (!scenario) return;
      form.scenarioId = scenario.id;
      form.skillId = scenario.skillId;
      form.question = String(scenario.sampleQuestion ?? '');
      form.constraints = [...(scenario.sampleConstraints ?? [])];
      form.override = overrideFromSkill(form.skillId);
      form.queue = buildQueue(
        Number(scenario.defaultQueueLength ?? MIN_QUEUE),
        (defaultPreset?.queue ?? []).map((item) => item.modelId),
      );
      scenarioSummary.textContent = scenario.summary ?? '';
      skillSelect.value = form.skillId;
      questionBox.value = form.question;
      paintConstraints();
      paintOverride();
      paintQueue();
      validate();
    },
    { 'aria-label': '推演场景' },
  );

  const startScenario = scenarioOf(form.scenarioId);
  const scenarioSummary = el('p', { class: 'hint', text: startScenario?.summary ?? '' });

  const skillSelect = selectControl(
    skills.map((skill) => ({ value: skill.id, label: skill.name })),
    form.skillId,
    (value) => {
      form.skillId = value;
      form.override = overrideFromSkill(value);
      paintOverride();
      validate();
    },
    { 'aria-label': 'Review Skill' },
  );

  const questionBox = textareaControl({
    value: form.question,
    rows: 4,
    placeholder: '要推演的那个问题，越具体越好',
    onInput: (value) => {
      form.question = value;
      validate();
    },
  });

  const titleBox = inputControl({
    value: form.title,
    placeholder: '留空则取议题前 60 字',
    onInput: (value) => {
      form.title = value;
    },
  });

  const spaceChoice = el(
    'div',
    { class: 'row tight', role: 'radiogroup', 'aria-label': '讨论空间' },
    (spaces.length ? spaces : ['private', 'public']).map((space) => {
      const value = String(space);
      const radio = el('input', { type: 'radio', name: 'cascade-space', value });
      radio.checked = form.space === value;
      radio.addEventListener('change', () => {
        form.space = value;
      });
      return el(
        'label',
        { class: 'checkline' },
        radio,
        el('span', { text: value === 'private' ? '私有（只有自己能读）' : '公共（同 workspace 可读）' }),
      );
    }),
  );

  const tokenBox = inputControl({
    type: 'number',
    min: 100,
    step: 1000,
    value: form.tokenLimit,
    onInput: (value) => {
      form.tokenLimit = Number(value) || DEFAULT_TOKEN_LIMIT;
      validate();
    },
  });

  // 低频参数默认折叠：首屏只留高频字段，避免界面过载。
  const advancedRegion = el(
    'details',
    { class: 'entry' },
    el('summary', {}, '高级运行参数（盲审 / 重跑上限 / 上下文传递）'),
    el(
      'div',
      { class: 'entry-body' },
      checkLine('盲审：送审材料不出现前序模型名与厂商，统一称「待审方案」', form.blind, (checked) => {
        form.blind = checked;
      }),
      el('p', { class: 'hint', text: '关掉盲审会让审查者知道前序是谁，同族模型更容易互相点头。' }),
      field(
        '裁决打回后的整链重跑上限',
        selectControl(
          [0, 1, 2, 3].map((value) => ({ value: String(value), label: value + ' 次' })),
          String(form.maxRerun),
          (value) => {
            form.maxRerun = Number(value);
          },
          { 'aria-label': '整链重跑上限' },
        ),
        '默认 1 次。第二轮强制定稿；调高会成倍增加 Token 消耗。',
      ),
      checkLine('全量上下文：把前序节点完整正文都附上，而不是只给异议摘要', form.fullContext, (checked) => {
        form.fullContext = checked;
      }),
      el('p', { class: 'hint', text: '这是评测里的消融开关。开着会显著增加输入 Token，一般任务不建议开。' }),
    ),
  );

  paintConstraints();
  paintOverride();
  paintQueue();
  validate();

  root.append(
    card(
      '1 选场景与议题',
      { subtitle: '场景决定默认技能、队列长度与示例问题；全部可以改。' },
      el('div', { class: 'grid-2' }, field('推演场景', scenarioSelect), field('Review Skill', skillSelect)),
      scenarioSummary,
      field('议题', questionBox, '问题要带上约束；审查节点只按这套技能的标准判定。'),
      field('任务标题（可选）', titleBox),
      el(
        'div',
        { class: 'stack' },
        el('span', { class: 'field-label', text: '硬约束' }),
        constraintsRegion,
        el('span', { class: 'hint', text: '约束会进入每个节点的提示；空行不会提交。' }),
      ),
    ),
    card('2 技能覆盖', { subtitle: '三项硬性标准固定不动，其余可按任务调整。' }, overrideRegion),
    card(
      '3 队列编排',
      { subtitle: '位置决定角色：首格提案、中间审查、末格裁决；长度必须 3–5。' },
      queueRegion,
    ),
    card(
      '4 运行参数',
      { subtitle: '空间决定谁能看到；Token 警戒线到顶后不再启动新节点。' },
      field('讨论空间', spaceChoice, '选公共意味着任何能访问本面板的人都能读到这个任务与报告；写操作仍限所有者。'),
      field('Token 警戒线', tokenBox, '默认 120000。超线时已完成节点进入合成，面板会标「预算截断」。'),
      advancedRegion,
      el('div', { class: 'row' }, submitBtn, el('span', { class: 'hint', text: '创建后跳到运行页，按「启动流水线」开始。' })),
      verdictRegion,
    ),
  );

  return { node: root };
}
