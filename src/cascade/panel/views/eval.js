import { panelError } from '../dom.js';
/**
 * 评测：三组对照 + 一组消融，按接口真实契约渲染。
 * 结果在 payload.result 里，指标在 group.summary 里，ablation 是 {baseline, variant} 对象。
 * 可发起评测并看进度；页面不可见时暂停轮询。
 */
import {
  badge,
  bindVisibility,
  button,
  card,
  checkLine,
  downloadText,
  el,
  emptyState,
  errorBox,
  freshnessStamp,
  loading,
  msText,
  percent,
  selectControl,
  table,
  timeText,
  tokenText,
} from '../dom.js';
import { renderWaterfall } from '../charts/waterfall.js';

const GROUP_LABEL = { A: '单模型直出', B: '无技能串联审查', C: '预设技能 + 盲审' };
const CHANNEL_LABEL = { sim: '离线模拟', dsh: '宿主模型', relay: '中转站', anthropic: 'Anthropic 原生' };
const QUEUE_SOURCE_LABEL = { host: '宿主运行时发现', default: '兜底模型表', explicit: '显式指定' };

function delta(base, variant) {
  if (base === null || base === undefined || variant === null || variant === undefined) return '不适用';
  const diff = Number(variant) - Number(base);
  if (!Number.isFinite(diff)) return '不适用';
  return (diff >= 0 ? '+' : '') + (diff * 100).toFixed(1) + ' 个百分点';
}

function summaryRow(name, summary, note) {
  return [
    el('div', {}, el('strong', { text: name }), note ? el('div', { class: 'hint', text: note }) : null),
    percent(summary?.detectionRate),
    percent(summary?.suppressionRate),
    percent(summary?.closureRate),
    percent(summary?.savedTokenRate),
    summary?.avgLatencyMs === null || summary?.avgLatencyMs === undefined ? '不适用' : msText(summary.avgLatencyMs),
    summary?.avgTokens === null || summary?.avgTokens === undefined ? '不适用' : tokenText(summary.avgTokens),
  ];
}

const HEADERS = ['组别', '检出率', '幻觉抑制率', '闭环率', '早停节省率', '平均耗时', '平均 Token'];

export async function render(ctx) {
  const root = el('div', { class: 'stack' });
  const resultRegion = el('div', { class: 'stack' });
  const progressRegion = el('div', { class: 'stack' });
  const freshness = freshnessStamp('结果读取于');
  const state = { running: false, pollTimer: null, unbind: () => {}, selection: { groups: ['A', 'B', 'C'], ablation: true, caseId: '' } };

  function stopPolling() {
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = null;
  }

  async function paintProgress() {
    let progress = null;
    try {
      progress = await ctx.get('/eval/progress');
    } catch {
      progressRegion.replaceChildren(el('p', { class: 'hint', text: '进度接口读不到，评测可能仍在跑。' }));
      return;
    }
    state.running = Boolean(progress?.running);
    if (!state.running) {
      stopPolling();
      progressRegion.replaceChildren(
        el('p', { class: 'hint', text: progress?.total > 0 ? '上一次评测已完成 ' + progress.completed + ' / ' + progress.total + ' 项。' : '当前没有评测在跑。' }),
      );
      if (progress?.total > 0) await loadResult();
      return;
    }
    const total = Number(progress.total ?? 0);
    const completed = Number(progress.completed ?? 0);
    const ratio = total > 0 ? Math.min(1, completed / total) : 0;
    progressRegion.replaceChildren(
      el('p', { class: 'hint', role: 'status', text: '评测进行中：' + completed + ' / ' + total + ' 项' + (progress.current ? '，当前 ' + progress.current.group + ' 组 · ' + progress.current.caseId + '（' + (CHANNEL_LABEL[progress.current.channel] ?? progress.current.channel) + '）' : '') }),
      el('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(total), 'aria-valuenow': String(completed) },
        el('div', { class: 'progress-bar', style: { width: (ratio * 100).toFixed(1) + '%' } })),
    );
  }

  function startPolling() {
    stopPolling();
    state.pollTimer = setInterval(paintProgress, 1_000);
    state.pollTimer.unref?.();
  }

  async function loadResult() {
    resultRegion.replaceChildren(loading('正在读取评测结果…'));
    let payload = null;
    try {
      payload = await ctx.get('/eval/results');
    } catch (error) {
      resultRegion.replaceChildren(errorBox(panelError(error), () => loadResult()));
      return;
    }
    if (!payload?.ok) {
      resultRegion.replaceChildren(errorBox('无法读取数据，请重试', () => loadResult()));
      return;
    }
    freshness.mark();
    const result = payload.result ?? null;
    if (!result) {
      resultRegion.replaceChildren(
        emptyState(
          '还没有评测结果',
          '选组别与用例后点「开始评测」。离线模拟通道不需要 API Key，但数字只证明管线与口径可跑。',
        ),
      );
      return;
    }

    const config = result.config ?? {};
    const groups = Array.isArray(result.groups) ? result.groups : [];
    const ablation = result.ablation ?? null;
    const cases = Array.isArray(result.cases) ? result.cases : [];
    const isSim = String(config.channel ?? '') === 'sim';

    const children = [];

    if (isSim) {
      children.push(
        el('div', { class: 'banner banner-warn', role: 'status' },
          el('p', { class: 'banner-text' },
            el('strong', { text: '离线模拟通道：' }),
            '这些数字由用例标注驱动，只证明管线与指标口径能跑通，不代表任何真实模型水平。换真实通道后必须重跑。')),
      );
    }

    children.push(
      card(
        '本次运行',
        {
          subtitle: '运行 ' + (result.runId ?? '—') + ' · ' + timeText(result.startedAt) + ' → ' + timeText(result.finishedAt),
          actions: [
            badge(CHANNEL_LABEL[config.channel] ?? config.channel ?? '未知通道', isSim ? 'warn' : 'ok'),
            badge('队列来源：' + (QUEUE_SOURCE_LABEL[config.queueSource] ?? config.queueSource ?? '未记录'), config.queueSource === 'host' ? 'ok' : 'info'),
            result.report ? button('下载报告（.md）', () => downloadText((result.runId ?? 'eval') + '.md', result.report), { variant: 'btn-small' }) : null,
          ].filter(Boolean),
        },
        table(
          ['项', '值'],
          [
            ['用例数', String(config.caseCount ?? cases.length)],
            ['队列长度', String(config.queueLength ?? '—')],
            ['队列', (config.queue ?? []).join(' → ') || '—'],
            ['Token 警戒线', tokenText(config.tokenLimit ?? 0)],
            ['单节点时限', msText(config.nodeTimeoutMs ?? 0)],
          ],
        ),
      ),
    );

    children.push(
      card(
        '三组对照',
        { subtitle: '同队列、同警戒线。比率为 null 时显示「不适用」，不当成 0%。', actions: [badge(groups.length + ' 组', 'info')] },
        groups.length === 0
          ? el('p', { class: 'hint', text: '本次运行没有分组数据。' })
          : table(HEADERS, groups.map((group) => summaryRow(group.id + ' · ' + (group.name ?? GROUP_LABEL[group.id] ?? ''), group.summary, '通道 ' + (CHANNEL_LABEL[group.channel] ?? group.channel ?? '—') + ' · ' + (group.summary?.count ?? 0) + ' 个用例')), { caption: '三组对照' }),
      ),
    );

    if (ablation?.baseline && ablation?.variant) {
      const base = ablation.baseline.summary ?? {};
      const variant = ablation.variant.summary ?? {};
      children.push(
        card(
          '消融：摘要裁剪 vs 全量上下文',
          { subtitle: '其余设置完全相同，只改上下文传递方式。差值为正表示全量上下文更高。' },
          table(
            ['指标', 'C 摘要裁剪', 'C-full 全量上下文', '差值'],
            [
              ['检出率', percent(base.detectionRate), percent(variant.detectionRate), delta(base.detectionRate, variant.detectionRate)],
              ['幻觉抑制率', percent(base.suppressionRate), percent(variant.suppressionRate), delta(base.suppressionRate, variant.suppressionRate)],
              ['闭环率', percent(base.closureRate), percent(variant.closureRate), delta(base.closureRate, variant.closureRate)],
              ['早停节省率', percent(base.savedTokenRate), percent(variant.savedTokenRate), delta(base.savedTokenRate, variant.savedTokenRate)],
              ['平均 Token', tokenText(base.avgTokens ?? 0), tokenText(variant.avgTokens ?? 0), '—'],
            ],
          ),
        ),
      );
    }

    if (groups.length > 0) {
      children.push(
        card(
          '组间耗时对照',
          { subtitle: '按平均耗时横向比较，看多模型链路的时间代价。' },
          renderWaterfall(groups.map((group) => ({
            nodeId: String(group.id ?? '').slice(0, 10),
            role: '',
            roleLabel: group.name ?? GROUP_LABEL[group.id] ?? '',
            latencyMs: Number(group.summary?.avgLatencyMs ?? 0),
            tokens: Number(group.summary?.avgTokens ?? 0),
            status: 'pass',
          }))),
        ),
      );
    }

    if (cases.length > 0) {
      const byGroup = new Map();
      for (const row of cases) {
        if (!byGroup.has(row.groupId)) byGroup.set(row.groupId, []);
        byGroup.get(row.groupId).push(row);
      }
      children.push(
        card(
          '用例下钻',
          { subtitle: '展开看每个用例命中与漏掉的预埋缺陷、以及终稿里是否仍残留无依据说法。' },
          el('div', { class: 'stack' },
            [...byGroup.entries()].map(([groupId, rows]) =>
              el('details', { class: 'entry' },
                el('summary', {}, groupId + ' 组 · ' + (GROUP_LABEL[groupId] ?? '') + '（' + rows.length + ' 个用例）'),
                el('div', { class: 'entry-body' },
                  rows.map((row) => {
                    const score = row.score ?? {};
                    return el('details', { class: 'entry' },
                      el('summary', {},
                        el('span', { class: 'mono', text: row.caseId }),
                        badge('检出 ' + (score.defectHit ?? 0) + '/' + (score.defectTotal ?? 0), (score.defectHit ?? 0) === (score.defectTotal ?? 0) ? 'ok' : 'warn'),
                        badge('抑制 ' + (score.claimSuppressed ?? 0) + '/' + (score.claimTotal ?? 0), (score.claimSuppressed ?? 0) === (score.claimTotal ?? 0) ? 'ok' : 'bad'),
                        row.ok ? null : badge('未跑完', 'bad'),
                        el('span', { class: 'hint', text: msText(row.latencyMs) + ' · Token ' + tokenText(row.tokens) }),
                      ),
                      el('div', { class: 'entry-body' },
                        el('span', { class: 'field-label', text: '命中的缺陷' }),
                        el('pre', { class: 'plain', text: (score.hitDefects ?? []).join('\n') || '（无）' }),
                        el('span', { class: 'field-label', text: '漏掉的缺陷' }),
                        el('pre', { class: 'plain', text: (score.missedDefects ?? []).join('\n') || '（无）' }),
                        el('span', { class: 'field-label', text: '终稿仍残留的无依据说法' }),
                        el('pre', { class: 'plain', text: (score.leakedClaims ?? []).join('\n') || '（无）' }),
                        row.taskId && row.roundId ? button('看这条轨迹', () => ctx.navigate('trace/' + encodeURIComponent(row.taskId) + '/' + encodeURIComponent(row.roundId)), { variant: 'btn-small' }) : null,
                      ),
                    );
                  }),
                ),
              ),
            ),
          ),
        ),
      );
    }

    children.push(
      card(
        '原始结果',
        { subtitle: '接口字段仍在演进，这里给出原始 JSON 便于对齐。' },
        el('details', { class: 'entry' }, el('summary', {}, '展开 JSON'), el('div', { class: 'entry-body' }, el('pre', { class: 'plain', text: JSON.stringify(result, null, 2).slice(0, 20000) }))),
      ),
    );

    resultRegion.replaceChildren(...children);
  }

  // ---- 发起评测 ----
  const groupChecks = ['A', 'B', 'C'].map((id) =>
    checkLine(id + ' · ' + GROUP_LABEL[id], state.selection.groups.includes(id), (checked) => {
      state.selection.groups = checked
        ? [...new Set([...state.selection.groups, id])]
        : state.selection.groups.filter((item) => item !== id);
      runBtn.disabled = state.selection.groups.length === 0;
    }),
  );
  const ablationCheck = checkLine('跑消融（C 组改全量上下文再跑一遍）', true, (checked) => {
    state.selection.ablation = checked;
  });
  const caseSelect = selectControl([{ value: '', label: '全部用例' }], '', (value) => {
    state.selection.caseId = value;
  }, { 'aria-label': '选择用例' });

  async function startEval() {
    runBtn.disabled = true;
    progressRegion.replaceChildren(loading('正在启动评测…'));
    try {
      const result = await ctx.post('/eval/run', {
        groups: state.selection.groups,
        ablation: state.selection.ablation,
        caseIds: state.selection.caseId ? [state.selection.caseId] : undefined,
      });
      if (!result.ok) throw new Error('评测启动失败');
      ctx.notice('评测已启动', 'ok');
      state.running = true;
      await paintProgress();
      startPolling();
    } catch (error) {
      runBtn.disabled = false;
      progressRegion.replaceChildren(errorBox(panelError(error), () => startEval()));
    }
  }

  const runBtn = button('开始评测', () => startEval(), { variant: 'btn-primary' });

  // 用例下拉从 bootstrap 之外单独取：结果里的 caseIds 就是可用集合。
  try {
    const previous = await ctx.get('/eval/results');
    const ids = previous?.result?.config?.caseIds ?? [];
    if (ids.length > 0) {
      caseSelect.replaceChildren(...[{ value: '', label: '全部用例（' + ids.length + ' 个）' }, ...ids.map((id) => ({ value: id, label: id }))]
        .map((option) => el('option', { value: option.value, text: option.label })));
    }
  } catch {
    // 没有历史结果就只留「全部用例」
  }

  root.append(
    card(
      '评测',
      {
        subtitle: '三组对照 + 一组消融。页面只读落盘结果，不会重新请求模型。',
        actions: [freshness.node, button('刷新', () => loadResult(), { variant: 'btn-small' })],
      },
      el('div', { class: 'stack' },
        el('span', { class: 'field-label', text: '组别' }),
        el('div', { class: 'row tight' }, groupChecks),
        ablationCheck,
        el('div', { class: 'row' }, caseSelect, runBtn),
        el('p', { class: 'hint', text: '离线模拟通道无需 API Key；接了宿主模型或中转站时会用真实模型跑，耗时与费用都会显著上升。' }),
      ),
      progressRegion,
    ),
    resultRegion,
  );

  await loadResult();
  await paintProgress();
  if (state.running) startPolling();

  state.unbind = bindVisibility({
    onHide: stopPolling,
    onShow: () => {
      if (state.running) startPolling();
    },
  });

  return {
    node: root,
    cleanup: () => {
      stopPolling();
      state.unbind();
    },
  };
}
