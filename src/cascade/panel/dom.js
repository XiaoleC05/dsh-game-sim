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
  return el('span', { class: 'badge' + (kind ? ' badge-' + kind : ''), 'data-tooltip': title || null, tabindex: title ? 0 : null, text: label });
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

export function panelError(error, fallback = '操作失败，请重试') {
  const message = error?.name === 'ApiError' ? error.message : fallback;
  return String(message).replace(/[。\s]+$/u, '');
}

export function errorBox(message, onRetry) {
  return el(
    'div',
    { class: 'banner banner-bad', role: 'alert' },
    el('p', { class: 'banner-text', text: String(message ?? '操作失败，请重试').replace(/[。\s]+$/u, '') }),
    onRetry ? button('重试', onRetry) : null,
  );
}

export function loading(label = '正在加载', type = 'status') {
  if (type === 'page') return el('div', { class: 'panel-loading', role: 'status', 'aria-label': label },
    el('span', { class: 'panel-spinner', 'aria-hidden': 'true' }));
  if (type === 'list') return el('div', { class: 'panel-skeleton', role: 'status', 'aria-label': label },
    [1, 2, 3].map(() => el('span', { 'aria-hidden': 'true' })));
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

// ---- 可复用组件：多个视图共用一份，避免各写一套 ----

/** KPI 卡：首屏汇总用。value 可以是字符串或节点。 */
export function kpi(label, value, foot = '', kind = '') {
  return el(
    'div',
    { class: 'kpi' + (kind ? ' kpi-' + kind : '') },
    el('div', { class: 'kpi-label', text: label }),
    value && value.nodeType ? el('div', { class: 'kpi-value' }, value) : el('div', { class: 'kpi-value', text: String(value ?? '—') }),
    foot ? el('div', { class: 'kpi-foot', text: foot }) : null,
  );
}

/** 空间徽章：私有与公共必须在视觉上分得开，别让人把私有任务当公共分享。 */
export function spaceBadge(space) {
  return space === 'public'
    ? badge('公共 · 所有人可读', 'warn', '公共空间：任何能访问本面板的人都能读到这个任务')
    : badge('私有 · 仅所有者与共享者', 'info', '私有空间：只有所有者与共享名单内的人能读');
}

/** 空间横幅：进入任务后的醒目标识，公共空间额外提示影响范围。 */
export function spaceBanner(task, canManage = false) {
  const isPublic = task?.space === 'public';
  const shared = Array.isArray(task?.sharedWith) ? task.sharedWith : [];
  return el(
    'div',
    { class: 'banner ' + (isPublic ? 'banner-warn' : 'banner-ok'), role: 'status' },
    el(
      'p',
      { class: 'banner-text' },
      el('strong', { text: isPublic ? '公共空间：' : '私有空间：' }),
      isPublic
        ? '任何能访问本面板的人都能读到这个任务与报告。' + (canManage ? '要收回可见性，把空间改回私有。' : '')
        : '只有所有者' + (shared.length > 0 ? '与共享名单内的 ' + shared.length + ' 人' : '') + '能读。',
    ),
  );
}

/** 数据新鲜度戳：让用户知道看的是实时值还是停住的旧值。 */
export function freshnessStamp(label = '数据更新于') {
  const node = el('span', { class: 'hint freshness', role: 'status', text: label + ' —' });
  return {
    node,
    mark(at = Date.now()) {
      node.textContent = label + ' ' + clockText(at);
      node.title = new Date(at).toISOString();
    },
  };
}

const HTTP_MESSAGES = {
  400: '请检查表单内容后重试',
  401: '请重新登录后重试',
  403: '无权访问或操作，请联系任务所有者',
  404: '任务或轨迹已不可用，请从历史列表重新选择',
  409: '当前任务或评测正在运行，请等它结束后再试',
  429: '请求过于频繁，请稍后重试',
  503: '服务暂不可用，请稍后重试',
};

export function explainHttp(status) {
  return HTTP_MESSAGES[Number(status)] ?? '无法读取数据，请稍后重试';
}

/** 防抖：搜索与筛选用，避免每敲一个字就打一次接口。 */
export function debounce(fn, wait = 250) {
  let timer = null;
  const wrapped = (...args) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn(...args);
    }, wait);
  };
  wrapped.cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  return wrapped;
}

/**
 * 页面不可见时暂停、回来时恢复。返回解绑函数。
 * @param {{onHide?: Function, onShow?: Function}} handlers
 */
export function bindVisibility(handlers = {}) {
  if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return () => {};
  const listener = () => {
    if (document.visibilityState === 'hidden') handlers.onHide?.();
    else handlers.onShow?.();
  };
  document.addEventListener('visibilitychange', listener);
  return () => document.removeEventListener('visibilitychange', listener);
}

/**
 * 不可逆操作的强确认：必须输入指定文本才放行。
 * 与只读跳转在视觉与交互路径上都拉开距离。
 * @param {{title: string, impact: string, phrase: string, actionLabel?: string, onConfirm: Function, onCancel?: Function}} spec
 */
export function confirmDialog(spec) {
  const phrase = String(spec.phrase ?? '');
  const input = inputControl({ placeholder: phrase, 'aria-label': '输入 ' + phrase + ' 以确认' });
  const errorLine = el('p', { class: 'hint bad', role: 'alert' });
  const confirmBtn = button(spec.actionLabel ?? '确认执行', () => {
    if (input.value.trim() !== phrase) {
      errorLine.textContent = '输入不匹配：请原样输入 ' + phrase;
      return;
    }
    errorLine.textContent = '';
    if (dialog.open) dialog.close();
    spec.onConfirm?.();
  }, { variant: 'btn-danger', disabled: true });
  input.addEventListener('input', () => {
    confirmBtn.disabled = input.value.trim() !== phrase;
    if (confirmBtn.disabled) errorLine.textContent = '';
  });
  const cancel = () => {
    if (dialog.open) dialog.close();
    spec.onCancel?.();
  };
  const cancelBtn = button('取消', cancel, { variant: 'btn-small', autofocus: true });
  const dialog = el(
    'dialog',
    { class: 'confirm-box', role: 'alertdialog', 'aria-label': spec.title },
    el('p', { class: 'confirm-title', text: spec.title }),
    el('p', { class: 'confirm-impact', text: spec.impact }),
    el('p', { class: 'hint', text: '输入 ' + phrase + ' 以确认：' }),
    input,
    errorLine,
    el(
      'div',
      { class: 'row tight' },
      confirmBtn,
      cancelBtn,
    ),
  );
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); cancel(); });
  let outside = false;
  const isOutside = (event) => {
    if (event.target !== dialog) return false;
    const bounds = dialog.getBoundingClientRect();
    return event.clientX < bounds.left || event.clientX > bounds.right ||
      event.clientY < bounds.top || event.clientY > bounds.bottom;
  };
  dialog.addEventListener('pointerdown', (event) => { outside = isOutside(event); });
  dialog.addEventListener('click', (event) => { if (outside && isOutside(event)) cancel(); outside = false; });
  return dialog;
}

/** 颜色语义图例：状态永远以文字出现，颜色只是辅助。 */
export function statusLegend() {
  return el(
    'div',
    { class: 'row tight legend', 'aria-label': '状态颜色说明' },
    badge('正常 / 通过', 'ok'),
    badge('警告 / 异议', 'warn'),
    badge('严重 / 失败', 'bad'),
    badge('未执行 / 跳过', 'skip'),
    badge('进行中 / 说明', 'info'),
  );
}
