/**
 * 回放：按 timeline 顺序点亮节点，重放状态机；不重新请求任何模型。
 * 同时提供 Markdown 报告下载。
 */
import {
  ROLE_LABEL,
  STATUS_LABEL,
  badge,
  button,
  card,
  downloadText,
  el,
  emptyState,
  errorBox,
  loading,
  msText,
  selectControl,
  table,
  timeText,
  tokenText,
} from '../dom.js';
import { renderPipeline, renderLegend } from '../charts/pipeline.js';

const KIND_LABEL = { r1: '首轮', rerun: '重跑', fork: '分叉' };
const SPEEDS = [
  { value: '600', label: '慢速（0.6 秒/步）' },
  { value: '350', label: '常速（0.35 秒/步）' },
  { value: '160', label: '快速（0.16 秒/步）' },
];

function buildSteps(timeline) {
  const steps = [];
  for (const row of timeline) {
    const label = row.roleLabel ?? ROLE_LABEL[row.role] ?? '节点';
    steps.push({
      nodeId: row.nodeId,
      phase: 'start',
      text: row.nodeId + '（' + label + '）开始请求 ' + (row.modelId ?? ''),
    });
    if (row.status === 'skipped') {
      steps.push({ nodeId: row.nodeId, phase: 'end', status: 'skipped', text: row.nodeId + ' 未执行：早停跳过' });
    } else if (row.status === 'failed') {
      steps.push({ nodeId: row.nodeId, phase: 'end', status: 'failed', text: row.nodeId + ' 失败：' + (row.failure ?? '节点失败') });
    } else {
      steps.push({
        nodeId: row.nodeId,
        phase: 'end',
        status: row.status,
        text:
          row.nodeId +
          ' 返回 ' +
          (STATUS_LABEL[row.status] ?? row.status) +
          '，耗时 ' +
          msText(row.latencyMs) +
          '，Token ' +
          tokenText(row.tokens),
      });
    }
  }
  return steps;
}

function statesAt(timeline, steps, cursor) {
  const rows = timeline.map((row) => ({
    nodeId: row.nodeId,
    role: row.role,
    roleLabel: row.roleLabel ?? ROLE_LABEL[row.role],
    modelId: row.modelId,
    status: 'idle',
    tokens: 0,
    latencyMs: 0,
  }));
  const byId = new Map(rows.map((row) => [row.nodeId, row]));
  let current = '';
  for (let index = 0; index < cursor && index < steps.length; index++) {
    const step = steps[index];
    const node = byId.get(step.nodeId);
    if (!node) continue;
    if (step.phase === 'start') {
      node.status = 'running';
      current = step.nodeId;
    } else {
      node.status = step.status;
      const source = timeline.find((row) => row.nodeId === step.nodeId);
      node.tokens = Number(source?.tokens ?? 0);
      node.latencyMs = Number(source?.latencyMs ?? 0);
      current = '';
    }
  }
  return { rows, current };
}

/** 一个节点的真实提示与原始响应。默认折叠，展开才看长文。 */
function replayEntry(row) {
  const model = row.usedModelId ?? row.requestedModelId ?? '未记录';
  const attempts = Array.isArray(row.attempts) ? row.attempts : [];
  return el(
    'details',
    { class: 'entry' },
    el(
      'summary',
      {},
      el('span', { class: 'mono', text: row.nodeId }),
      badge(ROLE_LABEL[row.role] ?? row.role ?? '节点', 'info'),
      row.ok ? badge('成功', 'ok') : badge('失败', 'bad'),
      row.viaFallback ? badge('走了备选模型', 'warn') : null,
      el('span', { class: 'hint', text: model + ' · ' + msText(row.latencyMs) + ' · Token ' + tokenText(row.tokens?.total) }),
    ),
    el(
      'div',
      { class: 'entry-body' },
      el('span', { class: 'field-label', text: '送进模型的完整提示' }),
      el('pre', { class: 'plain', text: row.prompt || '（空）' }),
      el('span', { class: 'field-label', text: '模型原始响应（清洗前）' }),
      el('pre', { class: 'plain', text: row.raw || '（空）' }),
      row.cleaned && row.cleaned !== row.raw
        ? [
            el('span', { class: 'field-label', text: '预清洗后文本' }),
            el('pre', { class: 'plain', text: row.cleaned }),
          ]
        : null,
      attempts.length > 0
        ? [
            el('span', { class: 'field-label', text: '尝试记录（' + attempts.length + ' 次）' }),
            table(
              ['#', '模型', 'HTTP', '耗时', '错误'],
              attempts.map((item) => [
                String(item.attempt ?? '—'),
                String(item.modelId ?? '—'),
                String(item.httpStatus ?? '—'),
                msText(item.ms),
                item.error ? String(item.error) : '—',
              ]),
            ),
          ]
        : null,
    ),
  );
}

export async function render(ctx) {
  const taskId = ctx.state.taskId;
  if (!taskId) {
    return {
      node: emptyState(
        '还没有选中任务',
        '回放要先有一条轨迹。',
        button('去历史', () => ctx.navigate('history'), { variant: 'btn-primary' }),
      ),
    };
  }

  let detail;
  try {
    detail = await ctx.get('/tasks/' + encodeURIComponent(taskId));
  } catch (error) {
    return { node: errorBox(error.message, () => ctx.navigate('replay/' + encodeURIComponent(taskId))) };
  }
  if (!detail.ok) return { node: errorBox(detail.message ?? '任务读取失败') };

  const task = detail.task ?? {};
  const rounds = Array.isArray(detail.rounds) ? detail.rounds : [];
  if (rounds.length === 0) {
    return {
      node: emptyState(
        '这条任务还没有轨迹',
        '跑完一轮后才有可回放的状态机。',
        button('去运行', () => ctx.navigate('live/' + encodeURIComponent(taskId)), { variant: 'btn-primary' }),
      ),
    };
  }

  let roundId = ctx.state.roundId || task.latestRoundId || rounds[rounds.length - 1].roundId;
  if (!rounds.some((item) => item.roundId === roundId)) roundId = rounds[rounds.length - 1].roundId;
  const round = rounds.find((item) => item.roundId === roundId);
  const timeline = Array.isArray(round.timeline) ? round.timeline : [];
  const steps = buildSteps(timeline);

  const stageRegion = el('div', { class: 'stack' });
  const logRegion = el('ol', { class: 'event-log', 'aria-label': '回放步骤' });
  const progress = el('p', { class: 'hint', role: 'status' });
  const reportRegion = el('div', { class: 'stack' });

  const state = { cursor: 0, timer: null, speed: 350 };

  function paint() {
    const snapshot = statesAt(timeline, steps, state.cursor);
    stageRegion.replaceChildren(renderPipeline(snapshot.rows, { current: snapshot.current }), renderLegend());
    if (steps.length === 0) {
      logRegion.replaceChildren(el('li', {}, el('span', { class: 'event-text', text: '该轨迹没有节点数据，无法回放。' })));
      progress.textContent = '没有可播放的步骤';
      return;
    }
    logRegion.replaceChildren(
      ...steps.map((step, index) =>
        el(
          'li',
          {
            dataset: { kind: index < state.cursor ? (step.status === 'failed' ? 'bad' : step.phase === 'end' ? 'ok' : '') : '' },
          },
          el('span', { class: 'event-seq', text: '#' + (index + 1) }),
          el('span', { class: 'event-type', text: step.phase === 'start' ? 'node.start' : 'node.end' }),
          el('span', { class: 'event-text', text: step.text + (index < state.cursor ? '' : '（未播放）') }),
        ),
      ),
    );
    const active = logRegion.children[Math.max(0, state.cursor - 1)];
    if (active) active.setAttribute('data-active', 'true');
    progress.textContent =
      '第 ' + Math.min(state.cursor, steps.length) + ' / ' + steps.length + ' 步' + (state.cursor >= steps.length ? '（回放结束）' : '');
  }

  function stop() {
    if (state.timer) clearInterval(state.timer);
    state.timer = null;
    playBtn.textContent = '播放';
  }

  function play() {
    if (state.cursor >= steps.length) state.cursor = 0;
    if (state.timer) {
      stop();
      return;
    }
    playBtn.textContent = '暂停';
    state.timer = setInterval(() => {
      state.cursor += 1;
      paint();
      if (state.cursor >= steps.length) stop();
    }, state.speed);
  }

  const playBtn = button('播放', () => play(), { variant: 'btn-primary' });
  const speedSelect = selectControl(
    SPEEDS,
    String(state.speed),
    (value) => {
      state.speed = Number(value) || 350;
      if (state.timer) {
        stop();
        play();
      }
    },
    { 'aria-label': '回放速度' },
  );

  const controls = el(
    'div',
    { class: 'row tight' },
    playBtn,
    button('下一步', () => {
      stop();
      state.cursor = Math.min(steps.length, state.cursor + 1);
      paint();
    }, { variant: 'btn-small' }),
    button('上一步', () => {
      stop();
      state.cursor = Math.max(0, state.cursor - 1);
      paint();
    }, { variant: 'btn-small' }),
    button('重置', () => {
      stop();
      state.cursor = 0;
      paint();
    }, { variant: 'btn-small' }),
    speedSelect,
  );

  async function downloadReport() {
    reportRegion.replaceChildren(el('p', { class: 'hint', text: '正在生成报告…' }));
    try {
      const payload = await ctx.get(
        '/tasks/' + encodeURIComponent(taskId) + '/rounds/' + encodeURIComponent(roundId) + '/report',
      );
      if (!payload.ok) throw new Error(payload.message ?? '报告生成失败');
      downloadText(payload.filename ?? roundId + '.md', payload.markdown ?? '');
      reportRegion.replaceChildren(
        el('p', { class: 'hint', text: '已下载：' + (payload.filename ?? roundId + '.md') + '（' + String(payload.markdown ?? '').length + ' 字符）' }),
      );
    } catch (error) {
      reportRegion.replaceChildren(errorBox(error.message, () => downloadReport()));
    }
  }

  // 回放缓存按需加载：不点就不发请求，失败只降级这张卡片。
  const replayDataRegion = el('div', { class: 'stack' }, el('p', { class: 'hint', text: '点上面的按钮读取该轨迹落盘的完整提示与原始响应。' }));
  async function loadReplayData() {
    replayDataRegion.replaceChildren(loading('正在读取回放缓存…'));
    try {
      const payload = await ctx.get(
        '/tasks/' + encodeURIComponent(taskId) + '/rounds/' + encodeURIComponent(roundId) + '/replay',
      );
      if (!payload.ok) throw new Error(payload.message ?? '回放缓存读取失败');
      const rows = Array.isArray(payload.replay) ? payload.replay : [];
      if (rows.length === 0) {
        replayDataRegion.replaceChildren(el('p', { class: 'hint', text: '这条轨迹没有回放记录：节点未执行，或缓存文件缺失。' }));
        return;
      }
      replayDataRegion.replaceChildren(...rows.map(replayEntry));
    } catch (error) {
      replayDataRegion.replaceChildren(errorBox(error.message, () => loadReplayData()));
    }
  }

  const roundTable = table(
    ['轨迹', '类型', '状态', '早停', '裁决', '节点数', '创建时间', ''],
    rounds.map((item) => [
      el('span', { class: 'mono', text: item.roundId }),
      KIND_LABEL[item.kind] ?? item.kind ?? '—',
      item.status === 'done' ? badge('已完成', 'ok') : badge(String(item.status ?? '未知'), 'warn'),
      item.earlyStop ? badge('早停', 'warn') : badge('未早停', ''),
      item.judgeEntered ? badge('进入裁决', 'info') : badge('未进入', ''),
      String(item.nodes?.length ?? item.timeline?.length ?? 0),
      timeText(item.createdAt),
      button('回放这条', () => {
        ctx.setContext({ taskId, roundId: item.roundId, nodeId: '' });
        ctx.navigate('replay/' + encodeURIComponent(taskId) + '/' + encodeURIComponent(item.roundId));
      }, { variant: 'btn-small' }),
    ]),
    { caption: '该任务的全部轨迹' },
  );

  paint();

  return {
    node: el(
      'div',
      { class: 'stack' },
      round.rebuilt
        ? el(
            'div',
            { class: 'banner banner-warn', role: 'status' },
            el('p', { class: 'banner-text', text: '快照缓存缺失或损坏，本条轨迹已由 trace.jsonl + replay.jsonl 重建，未重新请求模型。' }),
          )
        : null,
      round.forkReuse?.reason
        ? el('div', { class: 'banner banner-ok', role: 'status' }, el('p', { class: 'banner-text', text: '分叉复用：' + round.forkReuse.reason }))
        : null,
      card(
        task.title || '回放',
        {
          subtitle: '回放只按已落盘的 timeline 重放状态，不重新请求模型。',
          actions: [badge(KIND_LABEL[round.kind] ?? round.kind ?? '轨迹', 'info')],
        },
        el(
          'div',
          { class: 'row' },
          selectControl(
            rounds.map((item) => ({
              value: item.roundId,
              label: (KIND_LABEL[item.kind] ?? item.kind ?? '轨迹') + ' · ' + item.roundId.slice(-12),
            })),
            roundId,
            (value) => {
              ctx.setContext({ taskId, roundId: value, nodeId: '' });
              ctx.navigate('replay/' + encodeURIComponent(taskId) + '/' + encodeURIComponent(value));
            },
            { 'aria-label': '选择轨迹' },
          ),
          el('span', { class: 'hint', text: '共 ' + steps.length + ' 步' }),
        ),
      ),
      card(
        '状态机回放',
        { subtitle: '按 timeline 顺序点亮节点：先出现请求，再落到最终状态。' },
        controls,
        progress,
        stageRegion,
        el('div', { class: 'stack' }, el('span', { class: 'field-label', text: '步骤' }), logRegion),
      ),
      card(
        '真实提示与原始响应',
        {
          subtitle: '读 replay.jsonl：当时真正送进模型的提示、拿回来的原始文本、每次尝试。不重新请求模型。',
          actions: [button('载入回放缓存', () => loadReplayData(), { variant: 'btn-small' })],
        },
        replayDataRegion,
      ),
      card(
        'Markdown 报告',
        { subtitle: '报告由轨迹快照生成，含最终方案、异议处理表、差异要点与指标口径。' },
        el('div', { class: 'row' }, button('下载报告（.md）', () => downloadReport(), { variant: 'btn-primary' })),
        reportRegion,
      ),
      card('全部轨迹', { subtitle: 'r1 是首轮，rerun 是整链重跑，fork 是人工分叉。', flush: true }, roundTable),
    ),
    cleanup: () => {
      stop();
    },
  };
}
