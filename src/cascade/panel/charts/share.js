/**
 * Token 占比图：一条 100% 堆叠条 + 图例。
 * 未执行节点 Token 为 0，不占宽度，但在图例里保留并标注，避免读者以为它被丢掉。
 */
import { ROLE_LABEL, STATUS_LABEL, tokenText } from '../dom.js';

function colorAt(index) {
  const series = ['accent', 'series-alt', 'ok', 'warn', 'skip'];
  return 'var(--' + series[index % series.length] + ')';
}

export function renderShare(rows, options = {}) {
  const list = Array.isArray(rows) ? rows.filter(Boolean) : [];
  const wrap = document.createElement('div');
  wrap.className = 'stack';

  if (list.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.textContent = '没有 Token 数据：该轨迹还没有执行任何节点。';
    wrap.append(empty);
    return wrap;
  }

  const total = list.reduce((sum, row) => sum + Number(row.tokens ?? 0), 0);
  const bar = document.createElement('div');
  bar.className = 'share-bar';
  bar.setAttribute('role', 'img');
  bar.setAttribute(
    'aria-label',
    'Token 占比：' + list.map((row) => row.nodeId + ' ' + tokenText(row.tokens)).join('，') + '，合计 ' + tokenText(total),
  );

  if (total <= 0) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.textContent = '合计 Token 为 0，占比不适用（节点未消耗 Token 或尚未执行）。';
    wrap.append(empty);
  } else {
    list.forEach((row, index) => {
      const tokens = Number(row.tokens ?? 0);
      if (tokens <= 0) return;
      const seg = document.createElement('div');
      seg.className = 'share-seg';
      seg.style.width = (tokens / total) * 100 + '%';
      seg.style.background = colorAt(index);
      const label = row.nodeId + ' ' + tokenText(tokens) + '（' + ((tokens / total) * 100).toFixed(1) + '%）';
      seg.setAttribute('data-tooltip', label);
      seg.setAttribute('aria-label', label);
      seg.tabIndex = 0;
      bar.append(seg);
    });
    wrap.append(bar);
  }

  const legend = document.createElement('div');
  legend.className = 'share-legend';
  list.forEach((row, index) => {
    const tokens = Number(row.tokens ?? 0);
    const share = total > 0 ? ((tokens / total) * 100).toFixed(1) + '%' : '不适用';
    const line = document.createElement('div');
    line.className = 'share-legend-row';
    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    swatch.style.background = colorAt(index);
    const text = document.createElement('span');
    text.textContent =
      row.nodeId +
      ' ' +
      (row.roleLabel ?? ROLE_LABEL[row.role] ?? '') +
      ' · ' +
      tokenText(tokens) +
      ' tok · ' +
      share +
      (row.status === 'skipped' ? '（' + (STATUS_LABEL.skipped ?? '未执行') + '）' : '');
    line.append(swatch, text);
    legend.append(line);
  });
  wrap.append(legend);

  if (options.caption) {
    const caption = document.createElement('p');
    caption.className = 'hint';
    caption.textContent = options.caption;
    wrap.append(caption);
  }
  return wrap;
}
