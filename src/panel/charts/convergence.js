import { svg, fmt } from '../dom.js';
import { chartPoints, convergenceSeries } from '../store.js';

const W = 560;
const H = 132;
const PAD = 10;

/** 收敛折线：点 + 首次均衡竖线。增益全 0 时如实贴底，不制造波动。 */
export function renderConvergence(rounds, result) {
  const series = convergenceSeries(rounds);
  if (series.length === 0) return svg('text', { x: 0, y: 20, fill: '#6b7280' }, '还没有轮次数据');

  const points = chartPoints(series, W, H, PAD);
  const stepX = series.length > 1 ? (W - PAD * 2) / (series.length - 1) : 0;
  const first = result && Number.isFinite(result.firstEquilibriumRound) ? result.firstEquilibriumRound : null;
  const firstIndex = first == null ? -1 : series.findIndex((point) => point.round === first);

  const children = [
    svg('line', { x1: PAD, y1: H - PAD, x2: W - PAD, y2: H - PAD, stroke: '#e3e6ea', 'stroke-width': 1 }),
    svg('polyline', { points, fill: 'none', stroke: '#2563eb', 'stroke-width': 2, 'stroke-linejoin': 'round' }),
  ];

  series.forEach((point, index) => {
    const x = PAD + stepX * index;
    const top = Math.max(...series.map((item) => item.maxGain), 1e-9);
    const y = PAD + (H - PAD * 2) - (point.maxGain / top) * (H - PAD * 2);
    children.push(svg('circle', { cx: x.toFixed(1), cy: y.toFixed(1), r: 3, fill: '#2563eb' }));
    children.push(svg('text', { x: x.toFixed(1), y: H - 1, 'font-size': 9, fill: '#9ca3af', 'text-anchor': 'middle' }, String(point.round)));
  });

  if (firstIndex >= 0) {
    const x = PAD + stepX * firstIndex;
    children.push(svg('line', { x1: x, y1: PAD, x2: x, y2: H - PAD, stroke: '#15803d', 'stroke-width': 1, 'stroke-dasharray': '4 3' }));
    children.push(svg('text', { x: Math.min(x + 4, W - 90), y: PAD + 10, 'font-size': 10, fill: '#15803d' }, '首次均衡 r' + first));
  }

  const maxGain = series.reduce((max, point) => Math.max(max, point.maxGain), 0);
  children.push(svg('text', { x: W - PAD, y: PAD + 10, 'font-size': 10, fill: '#6b7280', 'text-anchor': 'end' }, '峰值增益 ' + fmt(maxGain, 4)));

  const node = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'chart', role: 'img', 'aria-label': '逐轮最大增益折线' }, children);
  return node;
}
