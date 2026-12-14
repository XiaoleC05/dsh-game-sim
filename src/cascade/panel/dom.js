/**
 * 面板 DOM 工具与展示口径。
 * 顶层不碰 document：所有创建动作都在函数内部，模块可以被 node 静态 import。
 */

/** 节点状态的中文标签；状态永远以文字出现，不只靠颜色。 */
export const STATUS_LABEL = Object.freeze({
  idle: '未开始',
  pending: '待执行',
  running: '推理中',
  pass: 'PASS',
  disagree: 'DISAGREE',
  skipped: '未执行（早停跳过）',
  failed: '失败',
});

export const ROLE_LABEL = Object.freeze({
  proposer: '提案',
  reviewer: '审查',
  judge: '裁决',
});

export const DECISION_LABEL = Object.freeze({
  accepted: '采纳',
  rejected: '驳回',
  open: '未回应',
});

export const SPACE_LABEL = Object.freeze({ private: '私有', public: '公共' });

export const TASK_STATUS_LABEL = Object.freeze({
  draft: '草稿',
  running: '运行中',
  paused: '已暂停',
  done: '已完成',
  failed: '失败',
  cancelled: '已中止',
});

/** 比率展示：null 表示不适用，绝不当成 0%。 */
export function percent(value) {
  if (value === null || value === undefined) return '不适用';
  const number = Number(value);
  if (!Number.isFinite(number)) return '不适用';
  return (number * 100).toFixed(1) + '%';
}

export function msText(value) {
  const ms = Number(value ?? 0);
  if (!Number.isFinite(ms) || ms <= 0) return '0 ms';
  if (ms < 1000) return Math.round(ms) + ' ms';
  return (ms / 1000).toFixed(1) + ' s';
}

export function tokenText(value) {
  const number = Number(value ?? 0);
  if (!Number.isFinite(number)) return '0';
  if (Math.abs(number) < 1000) return String(Math.round(number));
  return (number / 1000).toFixed(1) + 'k';
}

export function timeText(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  const pad = (value) => String(value).padStart(2, '0');
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
}

export function clockText(ts) {
  const date = new Date(Number(ts) || Date.now());
  const pad = (value) => String(value).padStart(2, '0');
  return pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds());
}

function append(node, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false || child === '') continue;
    if (Array.isArray(child)) {
      append(node, child);
      continue;
    }
    node.append(child instanceof Object && child.nodeType ? child : String(child));
  }
}

/**
 * 建元素。props 里 class/text/on/dataset/style 单独处理，其余按属性写入。
 * @param {string} tag
 * @param {object|null} props
 * @param {...any} children
 */
export function el(tag, props, ...children) {
  const node = document.createElement(tag);
  const spec = props ?? {};
  for (const key of Object.keys(spec)) {
    const value = spec[key];
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class' || key === 'className') node.className = String(value);
    else if (key === 'text') node.textContent = String(value);
    else if (key === 'on') {
      for (const name of Object.keys(value)) node.addEventListener(name, value[name]);
    } else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key === 'style') Object.assign(node.style, value);
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  append(node, children);
  return node;
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
  return node;
}

export function button(label, onClick, props = {}) {
  const { variant = '', class: extraClass = '', on: extraOn, ...rest } = props;
  const handle = onClick ?? extraOn?.click;
  return el(
    'button',
    {
      ...rest,
      type: 'button',
      class: ('btn ' + variant + ' ' + extraClass).trim(),
      on: handle ? { click: handle } : extraOn,
    },
    label,
  );
}

export function badge(label, kind = '', title = '') {
  return el('span', { class: 'badge' + (kind ? ' badge-' + kind : ''), title: title || null, text: label });
}

/** 状态徽章：文字永远在，颜色只是辅助。 */
export function statusBadge(status) {
  const kind = { pass: 'ok', disagree: 'warn', failed: 'bad', skipped: 'skip', running: 'info' }[status] ?? '';
  return badge(STATUS_LABEL[status] ?? String(status ?? '未知'), kind);
}

export function card(title, options = {}, ...children) {
  const head = el(
    'header',
    { class: 'card-head' },
    el(
      'div',
      {},
      el('h2', { class: 'card-title', text: title }),
      options.subtitle ? el('p', { class: 'card-sub', text: options.subtitle }) : null,
    ),
    options.actions ? el('div', { class: 'card-actions' }, options.actions) : null,
  );
  return el(
    'section',
    { class: 'card' + (options.className ? ' ' + options.className : ''), id: options.id || null },
    head,
    el('div', { class: 'card-body' + (options.flush ? ' flush' : '') }, children),
  );
}

/**
 * 表格。rows 是二维数组，单元格可以是字符串或节点。
 * @param {string[]} headers
 * @param {Array<Array<any>>} rows
 */
export function table(headers, rows, options = {}) {
  const head = el(
    'thead',
    {},
    el('tr', {}, headers.map((label) => el('th', { scope: 'col', text: label }))),
  );
  const body = el(
    'tbody',
    {},
    rows.map((cells, index) =>
      el(
        'tr',
        { dataset: options.rowIds ? { rowId: options.rowIds[index] } : undefined },
        cells.map((cell) => (cell && cell.nodeType ? el('td', {}, cell) : el('td', { text: cell === null || cell === undefined ? '—' : String(cell) }))),
      ),
    ),
  );
  return el(
    'div',
    { class: 'table-wrap' },
    el('table', { class: 'table' }, options.caption ? el('caption', { class: 'visually-hidden', text: options.caption }) : null, head, body),
  );
}

export function field(labelText, control, hint) {
  return el(
    'label',
    { class: 'field' },
    el('span', { class: 'field-label', text: labelText }),
    control,
    hint ? el('span', { class: 'field-hint', text: hint }) : null,
  );
}

export function inputControl(props = {}) {
  const { value = '', onInput, ...rest } = props;
  const node = el('input', { class: 'input', type: 'text', ...rest });
  node.value = value === null || value === undefined ? '' : String(value);
  if (typeof onInput === 'function') node.addEventListener('input', () => onInput(node.value, node));
  return node;
}

export function textareaControl(props = {}) {
  const { value = '', onInput, ...rest } = props;
  const node = el('textarea', { class: 'textarea', ...rest });
  node.value = value === null || value === undefined ? '' : String(value);
  if (typeof onInput === 'function') node.addEventListener('input', () => onInput(node.value, node));
  return node;
}

/**
 * @param {Array<{value:string,label:string}>} options
 */
export function selectControl(options, value, onChange, props = {}) {
  const node = el(
    'select',
    { class: 'select', ...props },
    options.map((option) =>
      el('option', { value: option.value, text: option.label, selected: String(option.value) === String(value) }),
    ),
  );
  node.value = value === null || value === undefined ? '' : String(value);
  if (typeof onChange === 'function') node.addEventListener('change', () => onChange(node.value, node));
  return node;
}

export function checkLine(labelText, checked, onChange) {
  const box = el('input', { type: 'checkbox', checked: checked ? true : null });
  box.checked = Boolean(checked);
  if (typeof onChange === 'function') box.addEventListener('change', () => onChange(box.checked, box));
  return el('label', { class: 'checkline' }, box, el('span', { text: labelText }));
}

export function emptyState(title, hint, ...actions) {
  return el(
    'div',
    { class: 'empty' },
    el('p', { class: 'empty-title', text: title }),
    hint ? el('p', { class: 'empty-hint', text: hint }) : null,
    actions.length ? el('div', { class: 'empty-actions' }, actions) : null,
  );
}

export function errorBox(message, onRetry) {
  return el(
    'div',
    { class: 'banner banner-bad', role: 'alert' },
    el('p', { class: 'banner-text' }, el('strong', { text: '请求失败：' }), String(message ?? '未知错误')),
    onRetry ? button('重试', onRetry) : null,
  );
}

export function loading(label = '正在加载…') {
  return el('p', { class: 'hint', role: 'status', text: label });
}

/** 把 `+{...}` / `-{...}` 片段渲染成 ins/del，纯文本节点，不用 innerHTML。 */
export function diffPreview(preview) {
  const source = String(preview ?? '');
  const pre = el('pre', { class: 'diff' });
  const pattern = /([+-]\{[^}]*\})/g;
  let last = 0;
  let match = pattern.exec(source);
  while (match) {
    if (match.index > last) pre.append(source.slice(last, match.index));
    const token = match[1];
    const tag = token.startsWith('+') ? 'ins' : 'del';
    pre.append(el(tag, { text: token.slice(2, -1) }));
    last = match.index + token.length;
    match = pattern.exec(source);
  }
  if (last < source.length) pre.append(source.slice(last));
  return pre;
}

/** 下载文本文件：Blob 与 a[download] 都在函数内创建。 */
export function downloadText(filename, text, mime = 'text/markdown;charset=utf-8') {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename || 'download.txt';
  anchor.rel = 'noopener';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
