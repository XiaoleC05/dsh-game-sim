/**
 * 运行看板：流水线图 + KPI + SSE 事件流。
 * 事件流断开后可以带 ?after=<最后 seq> 续接；刷新页面按 hash 里的 roundId 恢复。
 */
import { ROLE_LABEL, badge, button, card, clockText, el, emptyState, errorBox, msText, percent, spaceBanner, tokenText } from '../dom.js';
import { renderPipeline, renderLegend } from '../charts/pipeline.js';
import { sharingCard } from './sharing.js';

const KIND_LABEL = { r1: '首轮', rerun: '重跑', fork: '分叉' };

function describeEvent(row) {
  const payload = row?.payload ?? {};
  switch (row?.type) {
    case 'round.start':
      return '本轮开始（' + (KIND_LABEL[payload.kind] ?? payload.kind ?? '首轮') + '）';
    case 'node.start':
      return payload.nodeId + '（' + (ROLE_LABEL[payload.role] ?? payload.role) + '）开始请求 ' + (payload.modelId ?? '');
    case 'node.retry':
      return (payload.nodeId ?? '') + ' 重试' + (payload.notice ? '：' + payload.notice : '');
    case 'node.envelope':
      return (
        payload.nodeId +
        ' 返回 ' +
        (payload.envelopeStatus ?? payload.status ?? '') +
        '，Token ' +
        tokenText(payload.tokens?.total ?? 0) +
        '，耗时 ' +
        msText(payload.latencyMs)
      );
    case 'node.failed':
      return payload.nodeId + ' 失败：' + (payload.failure?.message ?? payload.failure ?? '未知原因');
    case 'node.skipped':
      return payload.nodeId + ' 未执行（早停跳过）';
    case 'pipeline.earlyStop':
      return '审查链全部 PASS，' + (payload.skipped ?? 'MN') + ' 未执行';
    case 'pipeline.judge':
      return '出现 DISAGREE，进入 ' + (payload.nodeId ?? 'MN') + ' 裁决（' + (payload.disputes ?? 0) + ' 条异议）';
    case 'pipeline.rerun':
      return 'MN 打回，整链重跑（第 ' + (payload.rerunCount ?? '') + ' 次）';
    case 'compose.start':
      return '开始合成终稿';
    case 'compose.done':
      return '终稿完成，来源 ' + (payload.finalSource ?? '未记录');
    case 'round.end':
      return '本轮结束：' + (payload.status ?? '');
    case 'budget.truncated':
      return '预算截断，' + (payload.nodeId ?? '') + ' 之后不再启动节点';
    case 'round.forked':
      return '分叉出新轨迹';
    default:
      return row?.type ?? '事件';
  }
}

function kindOf(type) {
  if (type === 'node.failed' || type === 'budget.truncated') return 'bad';
  if (type === 'pipeline.earlyStop' || type === 'pipeline.judge' || type === 'pipeline.rerun') return 'warn';
  if (type === 'compose.done' || type === 'round.end') return 'ok';
  return '';
}

export async function render(ctx) {
  const taskId = ctx.state.taskId;
  if (!taskId) {
    return {
      node: emptyState(
        '还没有选中任务',
        '运行看板需要先有一个任务：从历史里挑一个，或新建一个。',
        button('去历史', () => ctx.navigate('history'), { variant: 'btn-primary' }),
        button('去新建', () => ctx.navigate('setup')),
      ),
    };
  }

  let detail;
  try {
    detail = await ctx.get('/tasks/' + encodeURIComponent(taskId));
  } catch (error) {
    return { node: errorBox(error.message, () => ctx.navigate('live/' + encodeURIComponent(taskId))) };
  }
  if (!detail.ok) return { node: errorBox(detail.message ?? '任务读取失败') };

  const task = detail.task ?? {};
  const rounds = Array.isArray(detail.rounds) ? detail.rounds : [];
  const canWrite = Boolean(task.canWrite);

  const run = {
    taskId,
    roundId: ctx.state.roundId || task.latestRoundId || '',
    nodes: [],
    current: '',
    tokens: 0,
    limit: Number(task.limits?.tokenLimit ?? 0),
    earlyStop: false,
    judgeEntered: false,
    truncated: false,
    finished: false,
    lastSeq: 0,
    eventCount: 0,
    events: [],
    metrics: null,
    deltas: {},
    connection: 'idle',
    lastEventAt: 0,
    cancelArmed: false,
  };

  const roundOf = (roundId) => rounds.find((item) => item.roundId === roundId) ?? null;

  const pipelineRegion = el('div', { class: 'stack' });
  const kpiRegion = el('div', { class: 'kpi-grid' });
  const logRegion = el('ol', { class: 'event-log', 'aria-label': '事件流', 'aria-live': 'off' });
  const statusLine = el('p', { class: 'hint', role: 'status', text: '准备中…' });
  const actionsRegion = el('div', { class: 'row tight' });
  const liveRegion = el('div', { class: 'stack' });
  const connectionBadge = badge('未连接', '');
  let source = null;
  let pollTimer = null;
  let waitTimer = null;
  let onVisibility = null;

  /** 连接状态与数据新鲜度：让用户知道看的是实时值还是停住的旧值。 */
  function paintConnection() {
    const map = {
      idle: ['未连接', ''],
      connecting: ['连接中', 'info'],
      live: ['实时推送', 'ok'],
      paused: ['页面不可见，已暂停', 'warn'],
      closed: ['已断开', 'bad'],
      finished: ['本轮已结束', 'skip'],
    };
    const [label, kind] = map[run.connection] ?? map.idle;
    connectionBadge.textContent = label;
    connectionBadge.className = 'badge' + (kind ? ' badge-' + kind : '');
    connectionBadge.title = run.lastEventAt ? '最后事件：' + clockText(run.lastEventAt) : '还没有收到事件';
  }

  /** 当前节点正在吐的字：只留最近一段，避免长正文把看板撑爆。 */
  function paintLive() {
    const nodeId = run.current;
    const text = nodeId ? String(run.deltas[nodeId] ?? '') : '';
    if (!text) {
      liveRegion.replaceChildren();
      return;
    }
    liveRegion.replaceChildren(
      el('span', { class: 'field-label', text: nodeId + ' 正在推理（实时增量）' }),
      el('pre', { class: 'plain', text: text.slice(-1200) }),
    );
  }

  function closeSource() {
    if (source) {
      source.close();
      source = null;
    }
  }

  function stopTimers() {
    if (pollTimer) clearInterval(pollTimer);
    if (waitTimer) clearInterval(waitTimer);
    pollTimer = null;
    waitTimer = null;
  }

  function seedNodes() {
    const round = roundOf(run.roundId);
    if (round?.timeline?.length) {
      run.nodes = round.timeline.map((row) => ({
        nodeId: row.nodeId,
        role: row.role,
        roleLabel: row.roleLabel,
        modelId: row.modelId,
        status: row.status,
        tokens: Number(row.tokens ?? 0),
        latencyMs: Number(row.latencyMs ?? 0),
        skipReason: row.skipReason,
        failure: row.failure,
      }));
      run.earlyStop = Boolean(round.earlyStop);
      run.judgeEntered = Boolean(round.judgeEntered);
      run.truncated = Boolean(round.budget?.truncated);
      run.tokens = Number(round.budget?.usedTokens ?? 0);
      run.limit = Number(round.budget?.limit ?? run.limit);
      run.metrics = round.metrics ?? null;
      run.finished = String(round.status ?? '') !== 'running' && rowTerminal(run.nodes);
      return;
    }
    run.nodes = (task.queue ?? []).map((item) => ({
      nodeId: item.nodeId,
      role: item.role,
      roleLabel: ROLE_LABEL[item.role],
      modelId: item.modelId,
      status: 'idle',
      tokens: 0,
      latencyMs: 0,
    }));
  }

  function rowTerminal(nodes) {
    return nodes.every((node) => ['pass', 'disagree', 'skipped', 'failed'].includes(node.status));
  }

  function nodeOf(nodeId) {
    let hit = run.nodes.find((node) => node.nodeId === nodeId);
    if (!hit) {
      hit = { nodeId, role: 'reviewer', modelId: '', status: 'pending', tokens: 0, latencyMs: 0 };
      run.nodes.push(hit);
    }
    return hit;
  }

  function recomputeTokens() {
    const sum = run.nodes.reduce((total, node) => total + Number(node.tokens ?? 0), 0);
    if (sum > 0) run.tokens = sum;
  }

  function applyEvent(row) {
    const payload = row?.payload ?? {};
    switch (row?.type) {
      case 'node.start': {
        const node = nodeOf(payload.nodeId);
        node.status = 'running';
        node.modelId = payload.modelId ?? node.modelId;
        run.current = payload.nodeId;
        break;
      }
      case 'node.envelope': {
        const node = nodeOf(payload.nodeId);
        node.status = payload.status ?? node.status;
        node.envelopeStatus = payload.envelopeStatus ?? null;
        node.issueCount = Array.isArray(payload.issues) ? payload.issues.length : 0;
        node.tokens = Number(payload.tokens?.total ?? node.tokens ?? 0);
        node.latencyMs = Number(payload.latencyMs ?? node.latencyMs ?? 0);
        if (payload.strategy === 'fallback' && payload.modelId) node.modelId = payload.modelId;
        run.current = '';
        recomputeTokens();
        break;
      }
      case 'node.failed': {
        const node = nodeOf(payload.nodeId);
        node.status = 'failed';
        node.failure = payload.failure?.message ?? payload.failure ?? '节点失败';
        run.current = '';
        break;
      }
      case 'node.skipped': {
        const node = nodeOf(payload.nodeId);
        node.status = 'skipped';
        node.skipReason = 'earlyStop';
        break;
      }
      case 'pipeline.earlyStop':
        run.earlyStop = true;
        break;
      case 'pipeline.judge':
        run.judgeEntered = true;
        run.current = payload.nodeId ?? run.current;
        break;
      case 'budget.truncated':
        run.truncated = true;
        if (payload.budget?.usedTokens) run.tokens = Number(payload.budget.usedTokens);
        break;
      case 'compose.done':
        run.metrics = payload.metrics ?? null;
        break;
      case 'round.end': {
        run.finished = true;
        run.earlyStop = Boolean(payload.earlyStop ?? run.earlyStop);
        run.judgeEntered = Boolean(payload.judgeEntered ?? run.judgeEntered);
        run.truncated = Boolean(payload.truncated ?? run.truncated);
        break;
      }
      default:
        break;
    }
  }

  function paintPipeline() {
    pipelineRegion.replaceChildren(
      renderPipeline(run.nodes, { current: run.current }),
      renderLegend(),
    );
  }

  function kpi(label, value, foot, small = false) {
    return el(
      'div',
      { class: 'kpi' },
      el('div', { class: 'kpi-label', text: label }),
      el('div', { class: 'kpi-value' + (small ? ' small' : ''), text: value }),
      foot ? el('div', { class: 'kpi-foot', text: foot }) : null,
    );
  }

  function paintKpis() {
    const current = run.nodes.find((node) => node.nodeId === run.current);
    const round = roundOf(run.roundId);
    const statusText = run.finished ? '本轮已结束' : run.current ? '运行中' : run.lastSeq > 0 ? '等待下一个事件' : '尚未开始';
    kpiRegion.replaceChildren(
      kpi('当前节点', current ? current.nodeId + ' ' + (current.roleLabel ?? ROLE_LABEL[current.role] ?? '') : run.finished ? '—' : '等待中', run.current ? '模型 ' + (current?.modelId ?? '') : statusText),
      kpi('累计 Token', tokenText(run.tokens) + ' / ' + tokenText(run.limit), '警戒线到顶后不再启动新节点'),
      kpi('早停', run.earlyStop ? '已早停' : '未早停', run.earlyStop ? '审查链全部 PASS，MN 未执行' : '审查链未全部通过', true),
      kpi('裁决', run.judgeEntered ? '已进入' : '未进入', run.judgeEntered ? '出现 DISAGREE，由 MN 定稿' : '没有异议或已早停', true),
      kpi('预算', run.truncated ? '已截断' : '未截断', run.truncated ? '已完成节点进入合成' : 'Token 未触线', true),
      kpi('轨迹', KIND_LABEL[round?.kind] ?? round?.kind ?? '—', run.roundId.slice(-12)),
    );
  }

  function paintLog() {
    const nearBottom = logRegion.scrollTop + logRegion.clientHeight >= logRegion.scrollHeight - 40;
    logRegion.replaceChildren(
      ...run.events.map((row) =>
        el(
          'li',
          { dataset: { kind: kindOf(row.type) } },
          el('span', { class: 'event-seq', text: '#' + row.seq }),
          el('span', { class: 'event-type', text: row.type }),
          el('span', { class: 'event-text', text: clockText(row.ts) + ' ' + describeEvent(row) }),
        ),
      ),
    );
    if (nearBottom) logRegion.scrollTop = logRegion.scrollHeight;
  }

  function paintActions() {
    const links = el(
      'div',
      { class: 'row tight' },
      run.roundId
        ? button('看轨迹', () => ctx.navigate('trace/' + encodeURIComponent(taskId) + '/' + encodeURIComponent(run.roundId)), {
            variant: 'btn-small',
          })
        : null,
      run.roundId
        ? button('看差异', () => ctx.navigate('diff/' + encodeURIComponent(taskId) + '/' + encodeURIComponent(run.roundId)), {
            variant: 'btn-small',
          })
        : null,
      run.roundId
        ? button('看指标', () => ctx.navigate('metrics/' + encodeURIComponent(taskId) + '/' + encodeURIComponent(run.roundId)), {
            variant: 'btn-small',
          })
        : null,
      run.roundId
        ? button('看回放', () => ctx.navigate('replay/' + encodeURIComponent(taskId) + '/' + encodeURIComponent(run.roundId)), {
            variant: 'btn-small',
          })
        : null,
      button('重连事件流', () => connect(run.lastSeq), { variant: 'btn-small' }),
      button('刷新', () => ctx.navigate('live/' + encodeURIComponent(taskId) + (run.roundId ? '/' + encodeURIComponent(run.roundId) : '')), {
        variant: 'btn-small',
      }),
      // 高危写操作与只读跳转拉开距离：单独一行、红色、二次确认。
      canWrite && run.roundId && !run.finished
        ? button(run.cancelArmed ? '确认中止（再点一次）' : '中止本轮', () => cancelRun(), {
            variant: 'btn-small btn-danger',
            'aria-label': run.cancelArmed ? '确认中止本轮推演' : '中止本轮推演',
          })
        : null,
    );
    actionsRegion.replaceChildren(links);
  }

  function connect(after = 0) {
    closeSource();
    if (!run.roundId) {
      statusLine.textContent = '这条任务还没有轨迹编号：先启动一轮。';
      return;
    }
    const url =
      './../api/tasks/' +
      encodeURIComponent(taskId) +
      '/rounds/' +
      encodeURIComponent(run.roundId) +
      '/stream?after=' +
      Number(after >= 0 ? after : run.lastSeq);
    statusLine.textContent = '正在订阅事件流（after=' + Number(after) + '）…';
    run.connection = 'connecting';
    paintConnection();
    source = new EventSource(url);
    source.addEventListener('open', () => {
      run.connection = 'live';
      paintConnection();
    });
    source.addEventListener('delta', (event) => {
      let row = null;
      try {
        row = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!row?.nodeId || typeof row.text !== 'string') return;
      run.deltas[row.nodeId] = String(run.deltas[row.nodeId] ?? '') + row.text;
      run.lastEventAt = Date.now();
      paintLive();
      paintConnection();
    });
    source.addEventListener('spawned', (event) => {
      let row = null;
      try {
        row = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!row?.roundId) return;
      // 裁决打回：直接跟到子轮，不用回去轮询任务详情。
      run.pendingSpawn = row.roundId;
      statusLine.textContent = '裁决打回，整链重跑：即将切到子轨迹 ' + row.roundId;
    });
    source.addEventListener('cancelled', () => {
      statusLine.textContent = '已发出中止信号，当前节点收尾后本轮落「已中止」。';
    });
    source.addEventListener('trace', (event) => {
      let row = null;
      try {
        row = JSON.parse(event.data);
      } catch {
        return;
      }
      run.lastSeq = Math.max(run.lastSeq, Number(row.seq) || 0);
      run.eventCount += 1;
      run.lastEventAt = Number(row.ts) || Date.now();
      run.connection = 'live';
      run.events.push(row);
      if (run.events.length > 300) run.events = run.events.slice(-300);
      applyEvent(row);
      paintPipeline();
      paintKpis();
      paintLog();
      paintLive();
      paintConnection();
      statusLine.textContent = '已收到 ' + run.eventCount + ' 条事件，最后 seq=' + run.lastSeq + '（' + clockText(run.lastEventAt) + '）';
    });
    source.addEventListener('done', (event) => {
      let round = null;
      try {
        round = JSON.parse(event.data);
      } catch {
        round = null;
      }
      finish(round);
    });
    source.addEventListener('error', (event) => {
      if (event?.data) {
        let payload = {};
        try {
          payload = JSON.parse(event.data);
        } catch {
          payload = {};
        }
        statusLine.textContent = '事件流报错：' + (payload.message ?? '服务端返回错误');
        run.connection = 'closed';
        paintConnection();
        closeSource();
        return;
      }
      if (run.finished) {
        closeSource();
        return;
      }
      // EventSource 自带的 onerror：不静默重试，交给用户点「重连事件流」
      if (source && source.readyState === EventSource.CLOSED) {
        closeSource();
        run.connection = 'closed';
        paintConnection();
        statusLine.textContent = '事件流已断开。点「重连事件流」从 seq=' + run.lastSeq + ' 继续。';
      }
    });
  }

  function finish(round) {
    run.finished = true;
    run.connection = 'finished';
    run.deltas = {};
    paintLive();
    paintConnection();
    closeSource();
    if (run.pendingSpawn) {
      const next = run.pendingSpawn;
      run.pendingSpawn = null;
      ctx.setContext({ taskId, roundId: next });
      ctx.navigate('live/' + encodeURIComponent(taskId) + '/' + encodeURIComponent(next));
      return;
    }
    if (round) {
      if (Array.isArray(round.timeline) && round.timeline.length) {
        run.nodes = round.timeline.map((row) => ({
          nodeId: row.nodeId,
          role: row.role,
          roleLabel: row.roleLabel,
          modelId: row.modelId,
          status: row.status,
          tokens: Number(row.tokens ?? 0),
          latencyMs: Number(row.latencyMs ?? 0),
          skipReason: row.skipReason,
          failure: row.failure,
        }));
      }
      run.earlyStop = Boolean(round.earlyStop);
      run.judgeEntered = Boolean(round.judgeEntered);
      run.truncated = Boolean(round.budget?.truncated);
      run.tokens = Number(round.budget?.usedTokens ?? run.tokens);
      run.limit = Number(round.budget?.limit ?? run.limit);
      run.metrics = round.metrics ?? null;
      run.current = '';
    }
    paintPipeline();
    paintKpis();
    paintActions();
    const metrics = run.metrics ?? {};
    statusLine.textContent =
      '本轮结束：通过率 ' +
      percent(metrics.passRate) +
      '，异议率 ' +
      percent(metrics.disagreeRate) +
      '，闭环率 ' +
      percent(metrics.closureRate) +
      '。可切到「轨迹」看正文与溯源。';
    ctx.notice('本轮已结束', 'ok');
  }

  /** 切到一条新轨迹并立刻订阅。 */
  function adoptRound(roundId) {
    stopTimers();
    run.roundId = roundId;
    run.finished = false;
    run.lastSeq = 0;
    run.eventCount = 0;
    run.events = [];
    run.deltas = {};
    run.tokens = 0;
    run.earlyStop = false;
    run.judgeEntered = false;
    run.truncated = false;
    run.metrics = null;
    run.current = '';
    run.cancelArmed = false;
    ctx.setContext({ taskId, roundId });
    try {
      history.replaceState(null, '', '#/live/' + encodeURIComponent(taskId) + '/' + encodeURIComponent(roundId));
    } catch {
      // 某些宿主禁 replaceState，hash 里的旧值不影响当前视图
    }
    seedNodes();
    paintPipeline();
    paintKpis();
    paintActions();
    paintLive();
    connect(0);
  }

  async function startRun() {
    if (!canWrite) {
      ctx.notice('只有任务所有者可以启动流水线。', 'bad');
      return;
    }
    const known = new Set(rounds.map((item) => item.roundId));
    statusLine.textContent = '正在启动流水线…';
    let result;
    try {
      result = await ctx.post('/tasks/' + encodeURIComponent(taskId) + '/run', {});
    } catch (error) {
      statusLine.textContent = '启动失败：' + error.message;
      return;
    }
    if (!result.ok) {
      statusLine.textContent = '启动失败：' + (result.message ?? '未知原因');
      return;
    }
    // 服务端现在立刻回轨迹号：首局也能实时跟，不用等快照落盘。
    if (result.roundId) {
      adoptRound(result.roundId);
      statusLine.textContent = '流水线已启动，正在实时接收事件…';
      return;
    }
    // 兜底：旧服务端只回 taskId，仍按轮询等第一份快照。
    const startedAt = Date.now();
    statusLine.textContent = '流水线已在后台启动，等待第一份轨迹快照落盘…';
    stopTimers();
    waitTimer = setInterval(() => {
      const seconds = Math.round((Date.now() - startedAt) / 1000);
      statusLine.textContent = '流水线运行中（' + seconds + ' 秒）：等待服务端返回轨迹编号。';
    }, 1000);
    pollTimer = setInterval(async () => {
      let latest;
      try {
        latest = await ctx.get('/tasks/' + encodeURIComponent(taskId));
      } catch {
        return;
      }
      const fresh = (latest.rounds ?? []).find((item) => item.roundId && !known.has(item.roundId));
      if (fresh) adoptRound(fresh.roundId);
    }, 900);
  }

  /** 中止是写操作：第一次点只进入待确认态，再点一次才真发请求。 */
  async function cancelRun() {
    if (!canWrite) {
      ctx.notice('只有任务所有者可以中止流水线。', 'bad');
      return;
    }
    if (!run.cancelArmed) {
      run.cancelArmed = true;
      paintActions();
      statusLine.textContent = '再点一次「确认中止」才会真的停下：已完成节点保留，当前节点作废，Token 不会退回。';
      return;
    }
    run.cancelArmed = false;
    paintActions();
    statusLine.textContent = '正在中止…';
    try {
      const result = await ctx.post('/tasks/' + encodeURIComponent(taskId) + '/cancel', {});
      if (!result.ok) {
        statusLine.textContent = '中止失败：' + (result.message ?? '该任务当前没有在跑的流水线');
        return;
      }
      ctx.notice('已发出中止信号', 'ok');
    } catch (error) {
      statusLine.textContent = '中止失败：' + error.message;
    }
  }

  async function retryRound() {
    if (!run.roundId) {
      ctx.notice('还没有可重试的轨迹。', 'bad');
      return;
    }
    statusLine.textContent = '正在重试失败节点…';
    try {
      const result = await ctx.post(
        '/tasks/' + encodeURIComponent(taskId) + '/rounds/' + encodeURIComponent(run.roundId) + '/retry',
        {},
      );
      if (!result.ok) {
        statusLine.textContent = '重试失败：' + (result.message ?? '该轨迹没有失败节点可重试');
        return;
      }
      const nextRound = result.round?.roundId;
      if (nextRound) {
        ctx.setContext({ taskId, roundId: nextRound });
        ctx.navigate('live/' + encodeURIComponent(taskId) + '/' + encodeURIComponent(nextRound));
        return;
      }
      ctx.notice('重试请求已提交', 'ok');
    } catch (error) {
      statusLine.textContent = '重试失败：' + error.message;
    }
  }

  // ---- 组装 ----
  if (!run.roundId) {
    seedNodes();
    const startCard = card(
      '运行',
      { subtitle: task.title || task.question?.slice(0, 40) || '' },
      emptyState(
        '这条任务还没跑过',
        '启动后引擎按队列逐个节点请求模型，面板会跟着事件流更新；早停还是进入裁决由审查结果决定。',
        button('启动流水线', () => startRun(), { variant: 'btn-primary', disabled: !canWrite }),
      ),
      statusLine,
      el('div', { class: 'stack' }, renderPipeline(run.nodes, {}), renderLegend()),
    );
    return {
      node: el('div', { class: 'stack' }, spaceBanner(task, canWrite), startCard, canWrite ? sharingCard(ctx, task) : null),
      cleanup: () => {
        closeSource();
        stopTimers();
      },
    };
  }

  // 有 roundId 但列表里暂时没有快照（刚启动）：仍先按队列画出节点，事件到达后自然补齐
  seedNodes();

  const round = roundOf(run.roundId);
  const headerCard = card(
    task.title || '运行看板',
    {
      subtitle:
        (KIND_LABEL[round?.kind] ?? round?.kind ?? '轨迹') +
        ' · ' +
        run.roundId +
        (round?.createdAt ? ' · ' + clockText(new Date(round.createdAt).getTime()) : ''),
      actions: [
        canWrite ? button('启动新一轮', () => startRun(), { variant: 'btn-primary' }) : null,
        canWrite && round ? button('重试失败节点', () => retryRound()) : null,
      ].filter(Boolean),
    },
    kpiRegion,
    actionsRegion,
  );

  paintPipeline();
  paintKpis();
  paintActions();
  paintLog();

  const body = el(
    'div',
    { class: 'stack' },
    spaceBanner(task, canWrite),
    headerCard,
    card('节点流水线', { subtitle: '跳过的节点照样画在这里，状态以文字标注，不只看颜色。' }, pipelineRegion),
    card(
      '事件流',
      {
        subtitle: '每行是一条 trace 事件；断开后按最后 seq 续接。',
        actions: [connectionBadge],
        flush: true,
      },
      liveRegion,
      logRegion,
    ),
    el('div', { class: 'stack' }, statusLine),
    canWrite ? sharingCard(ctx, task, () => ctx.notice('可见性已更新，刷新后生效', 'ok')) : null,
  );

  connect(0);
  paintConnection();

  // 页面不可见时断开订阅，回来再按最后 seq 续接：别在后台白烧连接与重绘。
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (run.finished) return;
        closeSource();
        run.connection = 'paused';
        paintConnection();
        return;
      }
      if (run.connection === 'paused' && !run.finished) connect(run.lastSeq);
    };
    document.addEventListener('visibilitychange', onVisibility);
  }

  return {
    node: body,
    cleanup: () => {
      closeSource();
      stopTimers();
      if (onVisibility && typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
      onVisibility = null;
    },
  };
}
