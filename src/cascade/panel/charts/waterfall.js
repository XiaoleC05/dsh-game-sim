/**
 * 节点耗时瀑布图：每行一个节点，长度按耗时占比缩放。
 * 未执行节点也占一行，长度为零并标注，避免读者误以为它很快。
 */
import { ROLE_LABEL, STATUS_LABEL, msText } from '../dom.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const WIDTH = 760;
const LABEL_W = 104;
const VALUE_W = 96;
const ROW_H = 30;
const BAR_H = 16;
const TOP = 12;

function svgEl(tag, attrs = {}, children = []) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const key of Object.keys(attrs)) {
    const value = attrs[key];
    if (value === null || value === undefined) continue;
    node.setAttribute(key, String(value));
  }
  for (const child of [].concat(children)) if (child) node.append(child);
  return node;
}

function barClass(status) {
  if (status === 'pass') return '#23824f';
  if (status === 'disagree') return '#b07a12';
  if (status === 'failed') return '#b3261e';
  if (status === 'running') return '#2f6df6';
  return '#8b96a5';
}

export function renderWaterfall(rows, options = {}) {
  const list = Array.isArray(rows) ? rows.filter(Boolean) : [];
  const wrap = document.createElement('div');
  if (list.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.textContent = '没有耗时数据：该轨迹还没有执行任何节点。';
    wrap.append(empty);
    return wrap;
  }

  const maxMs = list.reduce((max, row) => Math.max(max, Number(row.latencyMs ?? 0)), 0);
  const plotW = WIDTH - LABEL_W - VALUE_W;
  const height = TOP * 2 + list.length * ROW_H;
  const svg = svgEl('svg', {
    viewBox: '0 0 ' + WIDTH + ' ' + height,
    class: 'pipeline-svg',
    role: 'img',
    'aria-label': '节点耗时瀑布图：' + list.map((row) => row.nodeId + ' ' + msText(row.latencyMs)).join('；'),
  });

  list.forEach((row, index) => {
    const y = TOP + index * ROW_H;
    const latency = Number(row.latencyMs ?? 0);
    const ratio = maxMs > 0 ? Math.max(latency > 0 ? 0.01 : 0, latency / maxMs) : 0;
    const barW = Math.max(0, ratio * plotW);
    const group = svgEl('g');
    const label = row.nodeId + ' ' + (row.roleLabel ?? ROLE_LABEL[row.role] ?? '');
    group.append(
      svgEl('title', {}, [
        document.createTextNode(
          label + '：' + msText(latency) + '，占全链 ' + ((Number(row.msShare ?? 0)) * 100).toFixed(1) + '%，状态 ' + (STATUS_LABEL[row.status] ?? row.status ?? '未知'),
        ),
      ]),
    );
    group.append(
      svgEl('text', { x: LABEL_W - 10, y: y + BAR_H, 'text-anchor': 'end', class: 'pipe-role' }, [document.createTextNode(label)]),
    );
    group.append(svgEl('rect', { x: LABEL_W, y, width: plotW, height: BAR_H, rx: 4, fill: 'var(--surface-3)' }));
    if (barW > 0) {
      group.append(svgEl('rect', { x: LABEL_W, y, width: barW, height: BAR_H, rx: 4, fill: barClass(row.status) }));
    }
    const note = latency > 0 ? msText(latency) + ' · ' + ((Number(row.msShare ?? 0)) * 100).toFixed(0) + '%' : STATUS_LABEL[row.status] ?? '未执行';
    group.append(
      svgEl('text', { x: LABEL_W + plotW + 8, y: y + BAR_H, class: 'pipe-role' }, [document.createTextNode(note)]),
    );
    svg.append(group);
  });

  wrap.append(svg);
  if (options.caption) {
    const caption = document.createElement('p');
    caption.className = 'hint';
    caption.textContent = options.caption;
    wrap.append(caption);
  }
  return wrap;
}
