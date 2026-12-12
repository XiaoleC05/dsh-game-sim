/**
 * 评测：三组对照 + 消融。
 * 评测接口可能还没实现，此时只显示「未就绪」，页面不崩。
 */
import { badge, button, card, el, msText, percent, tokenText } from '../dom.js';
import { renderWaterfall } from '../charts/waterfall.js';

const GROUP_HEADERS = ['组别', '检出率', '抑制率', '闭环率', '节省率', '平均耗时', 'Token'];

function firstArray(payload, keys) {
  for (const key of keys) {
    if (Array.isArray(payload?.[key])) return payload[key];
  }
  return [];
}

function nameOf(row) {
  return row?.name ?? row?.label ?? row?.title ?? row?.id ?? '未命名';
}

function metricOf(row, keys) {
  for (const key of keys) {
    if (row?.[key] !== undefined) return row[key];
  }
  return null;
}

export async function render(ctx) {
  const root = el('div', { class: 'stack' });
  const region = el('div', { class: 'stack' });

  let payload = null;
  let failure = null;
  try {
    payload = await ctx.get('/eval/results');
    if (!payload.ok) failure = payload.message ?? '评测接口返回 ok=false';
  } catch (error) {
    failure = error.message;
  }

  if (failure) {
    root.append(
      card(
        '评测',
        { subtitle: '对照三组与消融结果都从这里读。' },
        el(
          'div',
          { class: 'empty' },
          el('p', { class: 'empty-title', text: '评测接口未就绪' }),
          el('p', {
            class: 'empty-hint',
            text: 'GET ./../api/eval/results 当前不可用（' + String(failure) + '）。评测结果落盘后刷新本页即可看到三组对照与消融表。',
          }),
          el(
            'div',
            { class: 'empty-actions' },
            button('重试', () => ctx.navigate('eval'), { variant: 'btn-primary' }),
            button('去历史', () => ctx.navigate('history')),
          ),
        ),
      ),
    );
    return { node: root };
  }

  const groups = firstArray(payload, ['groups', 'sets', 'rows', 'results']);
  const ablation = firstArray(payload, ['ablation', 'ablations', 'ablationResults', 'variants']);

  const rows = groups.map((row) => [
    el(
      'div',
      {},
      el('strong', { text: nameOf(row) }),
      row.note ? el('div', { class: 'hint', text: String(row.note) }) : null,
    ),
    percent(metricOf(row, ['detectionRate', 'detectRate', 'detection'])),
    percent(metricOf(row, ['suppressionRate', 'suppressRate', 'sycophancyRate'])),
    percent(metricOf(row, ['closureRate', 'closure', 'fixedRate'])),
    percent(metricOf(row, ['savedTokenRate', 'savedRate'])),
    msText(metricOf(row, ['avgLatencyMs', 'latencyMs', 'durationMs']) ?? 0),
    tokenText(metricOf(row, ['tokens', 'usedTokens', 'tokenTotal']) ?? 0),
  ]);

  region.append(
    card(
      '三组对照',
      {
        subtitle: '单模型直出 / 同族多模型 / 跨厂商多模型；比率为 null 时显示「不适用」。',
        actions: [badge(groups.length + ' 组', 'info')],
      },
      groups.length === 0
        ? el('p', { class: 'hint', text: '接口已就绪，但没有返回分组数据。字段请用 groups 或 rows。' })
        : el(
            'div',
            { class: 'table-wrap' },
            el(
              'table',
              { class: 'table' },
              el('caption', { class: 'visually-hidden', text: '三组对照' }),
              el('thead', {}, el('tr', {}, GROUP_HEADERS.map((label) => el('th', { scope: 'col', text: label })))),
              el(
                'tbody',
                {},
                rows.map((cells) =>
                  el('tr', {}, cells.map((cell) => (cell && cell.nodeType ? el('td', {}, cell) : el('td', { text: cell })))),
                ),
              ),
            ),
          ),
    ),
  );

  if (groups.length > 0) {
    region.append(
      card(
        '组间耗时对照',
        { subtitle: '按平均耗时横向比较，方便看多模型链路的时间代价。' },
        renderWaterfall(
          groups.map((row) => ({
            nodeId: String(nameOf(row)).slice(0, 10),
            role: '',
            roleLabel: '',
            latencyMs: Number(metricOf(row, ['avgLatencyMs', 'latencyMs', 'durationMs']) ?? 0),
            tokens: Number(metricOf(row, ['tokens', 'usedTokens', 'tokenTotal']) ?? 0),
            status: 'pass',
          })),
        ),
      ),
    );
  }

  region.append(
    card(
      '消融结果',
      { subtitle: '去掉某项机制后的指标变化；字段用 ablation 或 variants。' },
      ablation.length === 0
        ? el('p', { class: 'hint', text: '没有消融数据（接口未返回 ablation 字段）。' })
        : el(
            'div',
            { class: 'table-wrap' },
            el(
              'table',
              { class: 'table' },
              el('caption', { class: 'visually-hidden', text: '消融结果' }),
              el(
                'thead',
                {},
                el('tr', {}, ['变体', '检出率', '抑制率', '闭环率', '节省率', '说明'].map((label) => el('th', { scope: 'col', text: label }))),
              ),
              el(
                'tbody',
                {},
                ablation.map((row) =>
                  el(
                    'tr',
                    {},
                    el('td', {}, el('strong', { text: nameOf(row) })),
                    el('td', { text: percent(metricOf(row, ['detectionRate', 'detectRate'])) }),
                    el('td', { text: percent(metricOf(row, ['suppressionRate', 'suppressRate'])) }),
                    el('td', { text: percent(metricOf(row, ['closureRate', 'closure'])) }),
                    el('td', { text: percent(metricOf(row, ['savedTokenRate', 'savedRate'])) }),
                    el('td', { class: 'wrap hint', text: String(row.note ?? row.description ?? '—') }),
                  ),
                ),
              ),
            ),
          ),
    ),
  );

  region.append(
    card(
      '原始响应',
      { subtitle: '接口字段还在演进，这里给出原始 JSON 便于对齐。' },
      el('details', { class: 'entry' }, el('summary', {}, '展开 JSON'), el('div', { class: 'entry-body' }, el('pre', { class: 'plain', text: JSON.stringify(payload, null, 2).slice(0, 20000) }))),
    ),
  );

  root.append(
    card('评测', {
      subtitle: '三组对照与消融结果；页面只读接口，不触发新的模型请求。',
      actions: [button('刷新', () => ctx.navigate('eval'), { variant: 'btn-small' })],
    }),
    region,
  );

  return { node: root };
}
