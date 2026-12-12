/**
 * 节点流水线图：手绘 SVG，一个节点一块，跳过的节点照样画出来。
 * 顶层不碰 document，导入时无副作用。
 */
import { ROLE_LABEL, STATUS_LABEL, tokenText, msText } from '../dom.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const BOX_W = 172;
const BOX_H = 108;
const GAP = 30;
const PAD = 10;

function svgEl(tag, attrs = {}, children = []) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const key of Object.keys(attrs)) {
    const value = attrs[key];
    if (value === null || value === undefined) continue;
    node.setAttribute(key, String(value));
  }
  for (const child of [].concat(children)) {
    if (child) node.append(child);
  }
  return node;
}

function clip(text, max) {
  const source = String(text ?? '');
  return source.length > max ? source.slice(0, max - 1) + '…' : source;
}

function roleOf(node) {
  return node.roleLabel ?? ROLE_LABEL[node.role] ?? node.role ?? '节点';
}

function stateOf(node) {
  if (node.status === 'skipped') return '未执行（早停跳过）';
  return STATUS_LABEL[node.status] ?? String(node.status ?? '未知');
}

function detailOf(node) {
  const bits = [];
  if (Number(node.tokens) > 0) bits.push(tokenText(node.tokens) + ' tok');
  if (Number(node.latencyMs) > 0) bits.push(msText(node.latencyMs));
  return bits.join(' · ');
}

/**
 * @param {Array<object>} nodes 节点数组，元素至少含 nodeId/role/status
 * @param {{current?: string, caption?: string}} options
 */
export function renderPipeline(nodes, options = {}) {
  const rows = Array.isArray(nodes) ? nodes.filter(Boolean) : [];
  if (rows.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.textContent = '还没有可画的节点：先启动一轮流水线。';
    return empty;
  }
  const width = PAD * 2 + rows.length * BOX_W + Math.max(0, rows.length - 1) * GAP;
  const height = PAD * 2 + BOX_H + 14;
  const summary = rows.map((node) => node.nodeId + ' ' + roleOf(node) + ' ' + stateOf(node)).join('；');

  const svg = svgEl('svg', {
    class: 'pipeline-svg',
    viewBox: '0 0 ' + width + ' ' + height,
    role: 'img',
    'aria-label': '流水线：' + summary,
  });

  rows.forEach((node, index) => {
    const x = PAD + index * (BOX_W + GAP);
    const y = PAD;
    const status = String(node.status ?? 'idle');
    const group = svgEl('g', { class: 'pipe-group', 'data-node-id': node.nodeId });

    group.append(
      svgEl('title', {}, [
        document.createTextNode(
          node.nodeId +
            ' ' +
            roleOf(node) +
            '，模型 ' +
            (node.usedModelId ?? node.modelId ?? '未绑定') +
            '，状态 ' +
            stateOf(node) +
            (node.skipReason ? '，原因：' + node.skipReason : '') +
            (node.failure ? '，失败：' + (node.failure.message ?? node.failure) : ''),
        ),
      ]),
    );

    group.append(svgEl('rect', { x, y, width: BOX_W, height: BOX_H, rx: 10, class: 'pipe-box ' + status }));

    if (options.current && options.current === node.nodeId) {
      group.append(svgEl('rect', {
        x: x - 3,
        y: y - 3,
        width: BOX_W + 6,
        height: BOX_H + 6,
        rx: 13,
        fill: 'none',
        stroke: 'var(--accent)',
        'stroke-width': 2,
        'stroke-dasharray': '5 4',
      }));
    }

    group.append(svgEl('text', { x: x + 12, y: y + 26, class: 'pipe-id' }, [document.createTextNode(node.nodeId ?? 'M?')]));
    group.append(
      svgEl('text', { x: x + BOX_W - 12, y: y + 26, class: 'pipe-role', 'text-anchor': 'end' }, [
        document.createTextNode(roleOf(node)),
      ]),
    );
    group.append(
      svgEl('text', { x: x + 12, y: y + 48, class: 'pipe-model' }, [
        document.createTextNode(clip(node.usedModelId ?? node.modelId ?? '未绑定模型', 21)),
      ]),
    );
    group.append(
      svgEl('text', { x: x + 12, y: y + 70, class: 'pipe-state ' + status }, [document.createTextNode(stateOf(node))]),
    );
    const detail = detailOf(node);
    if (detail) {
      group.append(svgEl('text', { x: x + 12, y: y + 92, class: 'pipe-role' }, [document.createTextNode(detail)]));
    }

    svg.append(group);

    if (index < rows.length - 1) {
      const startX = x + BOX_W + 4;
      const endX = x + BOX_W + GAP - 6;
      const midY = y + BOX_H / 2;
      svg.append(svgEl('path', { d: 'M' + startX + ' ' + midY + ' L' + endX + ' ' + midY, class: 'pipe-arrow' }));
      svg.append(
        svgEl('path', {
          d: 'M' + endX + ' ' + midY + ' L' + (endX - 6) + ' ' + (midY - 4) + ' L' + (endX - 6) + ' ' + (midY + 4) + ' Z',
          class: 'pipe-arrow-head',
        }),
      );
    }
  });

  const frame = document.createElement('div');
  frame.className = 'pipeline-frame';
  frame.append(svg);
  if (options.caption) {
    const caption = document.createElement('p');
    caption.className = 'hint';
    caption.textContent = options.caption;
    frame.append(caption);
  }
  return frame;
}

/** 图例：颜色之外再给一套文字说明。 */
export function renderLegend() {
  const items = [
    ['PASS', '审查通过'],
    ['DISAGREE', '提出异议'],
    ['失败', '节点报错'],
    ['未执行（早停跳过）', '早停未启动'],
    ['推理中', '正在请求模型'],
    ['待执行', '还没轮到'],
  ];
  const wrap = document.createElement('div');
  wrap.className = 'legend';
  for (const [label, note] of items) {
    const span = document.createElement('span');
    span.textContent = label + '：' + note;
    wrap.append(span);
  }
  return wrap;
}
