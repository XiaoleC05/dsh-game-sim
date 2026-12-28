import { panelError } from '../dom.js';
/**
 * 轨迹详情：节点执行、正文与 issues、溯源树、异议闭环、分叉。
 */
import {
  DECISION_LABEL,
  ROLE_LABEL,
  STATUS_LABEL,
  badge,
  button,
  card,
  el,
  emptyState,
  errorBox,
  field,
  inputControl,
  msText,
  percent,
  selectControl,
  spaceBanner,
  statusBadge,
  table,
  textareaControl,
  timeText,
  tokenText,
} from '../dom.js';

const KIND_LABEL = { r1: '首轮', rerun: '重跑', fork: '分叉' };

function decisionBadge(decision) {
  const kind = decision === 'accepted' ? 'ok' : decision === 'rejected' ? 'info' : 'bad';
  return badge(DECISION_LABEL[decision] ?? String(decision ?? '未知'), kind);
}

export async function render(ctx) {
  const taskId = ctx.state.taskId;
  if (!taskId) {
    return {
      node: emptyState(
        '还没有选中任务',
        '轨迹页需要一个任务编号：从历史里选一个任务，或先跑一轮。',
        button('去历史', () => ctx.navigate('history'), { variant: 'btn-primary' }),
      ),
    };
  }

  let detail;
  try {
    detail = await ctx.get('/tasks/' + encodeURIComponent(taskId));
  } catch (error) {
    return { node: errorBox(panelError(error), () => ctx.navigate('trace/' + encodeURIComponent(taskId))) };
  }
  if (!detail.ok) return { node: errorBox('无法读取数据，请重试') };

  const task = detail.task ?? {};
  const rounds = Array.isArray(detail.rounds) ? detail.rounds : [];
  if (rounds.length === 0) {
    return {
      node: emptyState(
        '这条任务还没有轨迹',
        '运行流水线后，节点正文、异议与溯源都会写进这里。',
        button('去运行', () => ctx.navigate('live/' + encodeURIComponent(taskId)), { variant: 'btn-primary' }),
      ),
    };
  }

  let roundId = ctx.state.roundId || task.latestRoundId || rounds[rounds.length - 1].roundId;
  let round = rounds.find((item) => item.roundId === roundId) ?? rounds[rounds.length - 1];
  roundId = round.roundId;
  let selectedNodeId = ctx.state.nodeId || round.nodes?.[0]?.nodeId || '';

  let bootstrap = null;
  try {
    bootstrap = await ctx.getBootstrap();
  } catch {
    bootstrap = null;
  }
  const skills = bootstrap?.skills ?? [];

  const root = el('div', { class: 'stack' });
  const nodesRegion = el('div', { class: 'stack' });
  const detailRegion = el('div', { class: 'stack' });
  const treeRegion = el('div', { class: 'stack' });
  const evidenceRegion = el('div', { class: 'stack' });
  const forkRegion = el('div', { class: 'stack' });
  const noticeRegion = el('div', { class: 'stack', role: 'status', 'aria-live': 'polite' });

  const forkState = {
    fromNode: selectedNodeId,
    question: task.question ?? '',
    constraints: (task.constraints ?? []).join('\n'),
    skillId: task.skillId ?? '',
    queue: (task.queue ?? []).map((node) => ({ modelId: node.modelId ?? '', fallbackModelId: node.fallbackModelId ?? '' })),
    tokenLimit: Number(task.limits?.tokenLimit ?? 120000),
  };
  const pool = bootstrap?.pool ?? [];

  function nodeOf(nodeId) {
    return (round.nodes ?? []).find((item) => item.nodeId === nodeId) ?? null;
  }

  function paintNodes() {
    const rows = (round.nodes ?? []).map((node) => [
      el('strong', { text: node.nodeId }),
      ROLE_LABEL[node.role] ?? node.role,
      el('span', { class: 'mono', text: node.usedModelId ?? node.modelId ?? '—' }),
      statusBadge(node.status),
      el('span', { class: 'num', text: msText(node.latencyMs) }),
      el('span', { class: 'num', text: tokenText(node.tokens?.total ?? 0) }),
      node.envelopeStatus ? badge(node.envelopeStatus, node.envelopeStatus === 'PASS' ? 'ok' : 'warn') : badge('无信封', 'skip'),
      node.skipReason ? el('span', { class: 'hint', text: '未执行：' + node.skipReason }) : node.failure ? el('span', { class: 'hint bad', text: node.failure }) : '—',
      el(
        'div',
        { class: 'row tight' },
        button(
          selectedNodeId === node.nodeId ? '收起' : '展开',
          () => {
            selectedNodeId = selectedNodeId === node.nodeId ? '' : node.nodeId;
            paintNodes();
            paintDetail();
          },
          { variant: 'btn-small' },
        ),
        button(
          '从该节点分叉',
          () => {
            forkState.fromNode = node.nodeId;
            paintFork();
            noticeRegion.replaceChildren(el('p', { class: 'hint', text: '分叉表单已对准 ' + node.nodeId + '，在下方填写改动后提交。' }));
            forkRegion.scrollIntoView?.({ block: 'nearest' });
          },
          { variant: 'btn-small' },
        ),
      ),
    ]);
    nodesRegion.replaceChildren(
      table(
        ['节点', '角色', '实际模型', '状态', '耗时', 'Token', '信封', '说明', '操作'],
        rows,
        { caption: '节点执行表' },
      ),
    );
  }

  function paintDetail() {
    const node = nodeOf(selectedNodeId);
    if (!node) {
      detailRegion.replaceChildren(el('p', { class: 'hint', text: '点某个节点的「展开」，这里显示它的正文与 issues。' }));
      return;
    }
    const issues = Array.isArray(node.issues) ? node.issues : [];
    const children = [
      el(
        'div',
        { class: 'row tight' },
        badge(node.nodeId, 'info'),
        el('span', { text: ROLE_LABEL[node.role] ?? node.role }),
        statusBadge(node.status),
        node.envelopeStatus ? badge(node.envelopeStatus, node.envelopeStatus === 'PASS' ? 'ok' : 'warn') : null,
        el('span', { class: 'hint mono', text: node.usedModelId ?? node.modelId ?? '' }),
        el('span', { class: 'hint', text: msText(node.latencyMs) + ' · ' + tokenText(node.tokens?.total ?? 0) + ' tok' }),
      ),
      node.skipReason ? el('div', { class: 'banner banner-warn' }, el('p', { class: 'banner-text', text: '未执行原因：' + node.skipReason })) : null,
      node.failure ? el('div', { class: 'banner banner-bad' }, el('p', { class: 'banner-text', text: '失败：' + node.failure })) : null,
      issues.length
        ? el(
            'div',
            { class: 'stack' },
            el('span', { class: 'field-label', text: '本节点的 issues（' + issues.length + ' 条）' }),
            table(
              ['要点', '建议'],
              issues.map((issue) => [issue.target ?? '—', issue.suggestion ?? '—']),
              { caption: node.nodeId + ' 的 issues' },
            ),
          )
        : el('p', { class: 'hint', text: issues.length === 0 && node.status === 'pass' ? '本节点 PASS，没有 issues。' : '没有 issues 记录。' }),
      el('span', { class: 'field-label', text: '正文' }),
      el('div', { class: 'prose', text: node.body || '（正文为空）' }),
    ];
    detailRegion.replaceChildren(...children.filter(Boolean));
  }

  function paintTree() {
    const tree = round.tree ?? {};
    const nodes = round.nodes ?? [];
    const issues = round.evidence?.issues ?? [];

    const rootHead = el(
      'div',
      { class: 'tree-head' },
      badge(tree.root?.nodeId ?? 'M1', 'info'),
      el('span', { text: '初始提案' }),
      tree.root?.status ? statusBadge(tree.root.status) : null,
    );

    const reviewItems = (tree.reviews ?? []).map((review) => {
      const node = nodes.find((item) => item.nodeId === review.nodeId);
      const issueRows = (review.issues ?? []).map((issue) =>
        el(
          'li',
          { class: 'tree-leaf' },
          decisionBadge(issue.decision),
          ' ',
          String(issue.target ?? ''),
          issue.reason ? el('span', { class: 'hint', text: '（' + issue.reason + '）' }) : null,
        ),
      );
      const ul = el('ul', { class: 'tree' }, issueRows);
      return el(
        'li',
        { class: 'tree-node' },
        el(
          'div',
          { class: 'tree-head' },
          badge(review.nodeId, 'info'),
          el('span', { text: ROLE_LABEL[node?.role ?? 'reviewer'] ?? '审查' }),
          statusBadge(review.status),
          review.verdict ? badge(review.verdict, review.verdict === 'PASS' ? 'ok' : 'warn') : badge('无信封', 'skip'),
          el('span', { class: 'hint', text: node ? node.usedModelId ?? node.modelId ?? '' : '' }),
        ),
        (review.issues ?? []).length > 0 ? ul : el('div', { class: 'tree-leaf hint', text: '没有提出异议。' }),
      );
    });

    const judge = tree.judge
      ? el(
          'li',
          { class: 'tree-node' },
          el(
            'div',
            { class: 'tree-head' },
            badge(tree.judge.nodeId ?? 'MN', 'info'),
            el('span', { text: '裁决' }),
            tree.judge.executed ? statusBadge(tree.judge.status) : badge('未执行', 'skip'),
            el('span', { class: 'hint', text: '已处理 ' + (tree.judge.handled ?? 0) + ' 条，未闭环 ' + (tree.judge.open ?? 0) + ' 条' }),
          ),
        )
      : el('li', { class: 'tree-node hint', text: '本局没有进入裁决（早停或预算截断）。' });

    const openCount = issues.filter((issue) => issue.decision === 'open').length;
    treeRegion.replaceChildren(
      el(
        'ul',
        { class: 'tree' },
        el('li', { class: 'tree-node' }, rootHead, el('ul', { class: 'tree' }, reviewItems, judge)),
      ),
      el('p', { class: 'hint', text: '异议共 ' + issues.length + ' 条，未闭环 ' + openCount + ' 条。' }),
    );
  }

  function paintEvidence() {
    const issues = round.evidence?.issues ?? [];
    const closure = round.evidence?.closure ?? {};
    const children = [];

    children.push(
      el(
        'div',
        { class: 'row tight' },
        badge('闭环率 ' + percent(closure.rate), closure.rate === null || closure.rate === undefined ? 'skip' : 'ok'),
        el('span', { class: 'hint', text: '已回应 ' + (closure.responded ?? 0) + ' / ' + (closure.total ?? issues.length) + ' 条' }),
        round.evidence?.fixPasses ? badge('补写 ' + round.evidence.fixPasses + ' 次', 'warn') : null,
        closure.note ? el('span', { class: 'hint', text: closure.note }) : null,
      ),
    );

    if (issues.length === 0) {
      children.push(el('p', { class: 'hint', text: '本局没有 DISAGREE 异议，闭环率不适用。' }));
    } else {
      children.push(
        table(
          ['异议', '提出节点', '模型', '要点', '处理', '理由', '终稿对应片段'],
          issues.map((issue) => [
            el('span', { class: 'mono', text: issue.id }),
            issue.nodeId,
            el('span', { class: 'mono', text: issue.modelId ?? '—' }),
            el('span', { class: 'wrap', text: issue.target ?? '—' }),
            decisionBadge(issue.decision),
            el('span', { class: 'wrap hint', text: issue.reason ?? '—' }),
            el('span', { class: 'wrap hint', text: issue.answerSpan ? '…' + String(issue.answerSpan).slice(0, 160) + '…' : '—' }),
          ]),
          { caption: '异议处理表' },
        ),
      );

      const open = issues.filter((issue) => issue.decision === 'open');
      if (open.length > 0) {
        children.push(
          el(
            'div',
            { class: 'stack' },
            el('span', { class: 'field-label bad', text: '未闭环条目（终稿没有给出采纳或驳回理由）' }),
            open.map((issue) =>
              el(
                'div',
                { class: 'open-issue' },
                el('strong', { text: issue.nodeId + ' · ' + issue.id + '：' }),
                String(issue.target ?? ''),
                el('div', { class: 'hint', text: issue.reason ?? '' }),
              ),
            ),
          ),
        );
      } else {
        children.push(el('div', { class: 'issue-ok', text: '全部异议都在终稿里得到采纳或驳回表态。' }));
      }
    }

    evidenceRegion.replaceChildren(...children.filter(Boolean));
  }

  const reuseHint = el('p', { class: 'hint', role: 'status' });

  /** 提前告诉用户这次分叉会不会重跑整链，别等跑完才发现 token 白花了。 */
  function paintReuseHint() {
    const promptChanged = forkState.question.trim() !== String(task.question ?? '').trim()
      || forkState.constraints.split('\n').map((line) => line.trim()).filter(Boolean).join('|') !== (task.constraints ?? []).join('|')
      || (forkState.skillId && forkState.skillId !== task.skillId);
    if (!forkState.fromNode) {
      reuseHint.textContent = '未指定分叉节点：整链从 M1 重跑。';
      return;
    }
    if (promptChanged) {
      reuseHint.textContent = '改了问题/约束/技能：前序提示词失效，整链从 M1 重跑。';
      return;
    }
    const cut = (round.nodes ?? []).find((node) => node.nodeId === forkState.fromNode);
    const before = (round.nodes ?? []).filter(
      (node) => Number(node.order ?? 0) < Number(cut?.order ?? 0) && ['pass', 'disagree'].includes(node.status),
    );
    reuseHint.textContent = before.length > 0
      ? '将复用 ' + before.map((node) => node.nodeId).join('、') + ' 的已完成产物，只重跑 ' + forkState.fromNode + ' 及之后。'
      : '分叉点之前没有已完成节点，整链重跑。';
  }

  function paintFork() {
    const nodeOptions = [
      { value: '', label: '不指定（从首个节点分叉）' },
      ...(round.nodes ?? []).map((node) => ({
        value: node.nodeId,
        label: node.nodeId + '（' + (ROLE_LABEL[node.role] ?? node.role) + '，' + (STATUS_LABEL[node.status] ?? node.status) + '）',
      })),
    ];
    const modelOptions = pool.map((item) => ({ value: item.modelId, label: item.label + ' · ' + item.modelId }));
    const queueRows = forkState.queue.map((row, index) => {
      const role = index === 0 ? '提案' : index === forkState.queue.length - 1 ? '裁决' : '审查';
      const options = modelOptions.some((option) => option.value === row.modelId)
        ? modelOptions
        : [{ value: row.modelId, label: row.modelId }, ...modelOptions];
      return field(
        'M' + (index + 1) + '（' + role + '）',
        selectControl(options, row.modelId, (value) => {
          forkState.queue[index].modelId = value;
          paintReuseHint();
        }, { 'aria-label': 'M' + (index + 1) + ' 模型' }),
      );
    });
    forkRegion.replaceChildren(
      el(
        'div',
        { class: 'grid-2' },
        field(
          '从哪个节点分叉',
          selectControl(nodeOptions, forkState.fromNode ?? '', (value) => {
            forkState.fromNode = value;
            paintReuseHint();
          }, { 'aria-label': '分叉来源节点' }),
          '分叉会生成新轨迹，原轨迹保留不动。',
        ),
        field(
          '技能',
          selectControl(
            (skills.length ? skills : [{ id: task.skillId, name: task.skillId }]).map((skill) => ({ value: skill.id, label: skill.name })),
            forkState.skillId,
            (value) => {
              forkState.skillId = value;
              paintReuseHint();
            },
            { 'aria-label': '分叉使用的技能' },
          ),
        ),
      ),
      field(
        '问题（改了就写进新任务副本）',
        textareaControl({
          value: forkState.question,
          rows: 3,
          onInput: (value) => {
            forkState.question = value;
            paintReuseHint();
          },
        }),
      ),
      field(
        '约束（一行一条）',
        textareaControl({
          value: forkState.constraints,
          rows: 3,
          onInput: (value) => {
            forkState.constraints = value;
            paintReuseHint();
          },
        }),
      ),
      el('details', { class: 'entry' },
        el('summary', {}, '换模型或改 Token 警戒线（只改这些才能复用前序节点）'),
        el('div', { class: 'entry-body' },
          el('div', { class: 'grid-2' }, queueRows),
          field('Token 警戒线', inputControl({
            value: String(forkState.tokenLimit),
            type: 'number',
            min: '100',
            onInput: (value) => { forkState.tokenLimit = Number(value) || 120000; },
          })),
        ),
      ),
      reuseHint,
      el('div', { class: 'row' }, button('提交分叉', () => submitFork(), { variant: 'btn-primary' })),
    );
    paintReuseHint();
  }

  async function submitFork() {
    const patch = {};
    if (forkState.question.trim() && forkState.question.trim() !== String(task.question ?? '').trim()) {
      patch.question = forkState.question.trim();
    }
    const constraints = forkState.constraints
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    if (JSON.stringify(constraints) !== JSON.stringify(task.constraints ?? [])) patch.constraints = constraints;
    if (forkState.skillId && forkState.skillId !== task.skillId) patch.skillId = forkState.skillId;
    const queue = forkState.queue.map((row) => ({ modelId: row.modelId, fallbackModelId: row.fallbackModelId || null }));
    const originalQueue = (task.queue ?? []).map((node) => ({ modelId: node.modelId, fallbackModelId: node.fallbackModelId ?? null }));
    if (JSON.stringify(queue) !== JSON.stringify(originalQueue)) patch.queue = queue;
    if (Number(forkState.tokenLimit) !== Number(task.limits?.tokenLimit ?? 120000)) patch.limits = { tokenLimit: Number(forkState.tokenLimit) };
    if (Object.keys(patch).length === 0) {
      noticeRegion.replaceChildren(el('p', { class: 'hint', text: '没有改动：改问题、约束、技能、队列或警戒线其中一项再提交。' }));
      return;
    }
    noticeRegion.replaceChildren(el('p', { class: 'hint', text: '正在提交分叉…' }));
    try {
      const result = await ctx.post('/tasks/' + encodeURIComponent(taskId) + '/fork', {
        roundId,
        fromNode: forkState.fromNode || null,
        patch,
      });
      if (!result.ok) throw new Error('分叉失败');
      const nextRound = result.round?.roundId;
      ctx.notice('已生成新轨迹：' + (nextRound ?? ''), 'ok');
      if (nextRound) {
        ctx.setContext({ taskId, roundId: nextRound, nodeId: '' });
        ctx.navigate('live/' + encodeURIComponent(taskId) + '/' + encodeURIComponent(nextRound));
      }
    } catch (error) {
      noticeRegion.replaceChildren(errorBox(panelError(error), () => submitFork()));
    }
  }

  function paintHeader() {
    const header = el(
      'div',
      { class: 'row' },
      field(
        '轨迹',
        selectControl(
          rounds.map((item) => ({
            value: item.roundId,
            label:
              (KIND_LABEL[item.kind] ?? item.kind ?? '轨迹') +
              ' · ' +
              item.roundId.slice(-12) +
              (item.earlyStop ? '（早停）' : '') +
              (item.judgeEntered ? '（进入裁决）' : ''),
          })),
          roundId,
          (value) => {
            ctx.setContext({ taskId, roundId: value, nodeId: '' });
            ctx.navigate('trace/' + encodeURIComponent(taskId) + '/' + encodeURIComponent(value));
          },
          { 'aria-label': '选择轨迹' },
        ),
      ),
      el('div', { class: 'spacer' }),
      badge(KIND_LABEL[round.kind] ?? round.kind ?? '轨迹', 'info'),
      round.earlyStop ? badge('早停', 'warn') : null,
      round.judgeEntered ? badge('进入裁决', 'info') : null,
      round.budget?.truncated ? badge('预算截断', 'bad') : null,
      el('span', { class: 'hint', text: '创建于 ' + timeText(round.createdAt) }),
    );
    return header;
  }

  const failedNodes = (round.nodes ?? []).filter((node) => node.status === 'failed');
  const warnings = el('div', { class: 'stack' });
  warnings.append(spaceBanner(task, Boolean(task.canWrite)));
  if (failedNodes.length > 0) {
    warnings.append(
      el(
        'div',
        { class: 'banner banner-bad' },
        el('p', { class: 'banner-text', text: '有失败节点：' + failedNodes.map((node) => node.nodeId).join('、') + '。面板把它计为失败，不计入 PASS。' }),
      ),
    );
  }
  if (round.budget?.truncated) {
    warnings.append(
      el(
        'div',
        { class: 'banner banner-warn' },
        el('p', { class: 'banner-text', text: '预算截断：Token 用到 ' + tokenText(round.budget.usedTokens) + ' / ' + tokenText(round.budget.limit) + '，后续节点没有启动，已完成节点进入合成。' }),
      ),
    );
  }

  paintNodes();
  paintDetail();
  paintTree();
  paintEvidence();
  paintFork();

  root.append(
    card(
      task.title || '轨迹',
      {
        subtitle:
          '场景 ' + (task.scenarioId ?? '—') + ' · 技能 ' + (task.skillId ?? '—') + ' · 队列 ' + (task.queue?.length ?? 0) + ' 个节点',
        actions: [
          button('看指标', () => ctx.navigate('metrics/' + encodeURIComponent(taskId) + '/' + encodeURIComponent(roundId)), { variant: 'btn-small' }),
          button('看差异', () => ctx.navigate('diff/' + encodeURIComponent(taskId) + '/' + encodeURIComponent(roundId)), { variant: 'btn-small' }),
          button('看回放', () => ctx.navigate('replay/' + encodeURIComponent(taskId) + '/' + encodeURIComponent(roundId)), { variant: 'btn-small' }),
        ],
      },
      paintHeader(),
    ),
    warnings,
    card('节点执行', { subtitle: '点「展开」看正文与 issues；点「从该节点分叉」改条件再跑一支。' }, nodesRegion, detailRegion),
    card('溯源树', { subtitle: '初始提案 → 每条异议 → 采纳或驳回。' }, treeRegion),
    card('异议处理', { subtitle: '未闭环条目单独列出，闭环率只算有明确表态的条目。' }, evidenceRegion),
    card('分叉', { subtitle: '分叉只改任务副本，原轨迹与预设技能都不动。' }, forkRegion, noticeRegion),
  );

  return { node: root };
}
