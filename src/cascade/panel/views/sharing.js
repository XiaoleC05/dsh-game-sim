import { panelError } from '../dom.js';
/**
 * 空间与共享名单管理：只对所有者出现。
 * 改公共会扩大可见范围，提交前必须把影响说清楚；后端仍独立鉴权。
 */
import { badge, button, card, el, errorBox, field, inputControl, loading, selectControl, spaceBadge } from '../dom.js';

const SPACE_OPTIONS = [
  { value: 'private', label: '私有（仅所有者与共享名单）' },
  { value: 'public', label: '公共（任何能访问本面板的人可读）' },
];

/**
 * @param {object} ctx 视图上下文，需要 patch 与 notice
 * @param {object} task 任务详情里的 task
 * @param {() => void} [onChanged] 保存成功后的回调
 */
export function sharingCard(ctx, task, onChanged) {
  const taskId = task.id;
  let space = task.space === 'public' ? 'public' : 'private';
  let shared = Array.isArray(task.sharedWith) ? [...task.sharedWith] : [];
  let dirty = false;

  const listRegion = el('div', { class: 'row tight' });
  const impactLine = el('p', { class: 'hint', role: 'status' });
  const statusRegion = el('div', { class: 'stack' });
  const saveBtn = button('保存可见性', () => save(), { variant: 'btn-primary', disabled: true });

  const addInput = inputControl({ placeholder: '用户 id，例如 alice', 'aria-label': '要共享给的用户 id' });
  const addBtn = button('加入名单', () => {
    const value = addInput.value.trim().slice(0, 40);
    if (!value) return;
    if (shared.includes(value)) {
      statusRegion.replaceChildren(el('p', { class: 'hint', text: value + ' 已在名单里。' }));
      return;
    }
    if (shared.length >= 20) {
      statusRegion.replaceChildren(el('p', { class: 'hint bad', text: '共享名单最多 20 人。' }));
      return;
    }
    shared = [...shared, value];
    addInput.value = '';
    markDirty();
    paint();
  }, { variant: 'btn-small' });

  const spaceSelect = selectControl(SPACE_OPTIONS, space, (value) => {
    space = value;
    markDirty();
    paint();
  }, { 'aria-label': '讨论空间' });

  function markDirty() {
    dirty = true;
    saveBtn.disabled = false;
  }

  function paint() {
    const entries = shared.length === 0
      ? [el('span', { class: 'hint', text: '名单为空：私有空间下只有你自己能读。' })]
      : shared.map((user) =>
          el(
            'span',
            { class: 'row tight' },
            badge(user, 'info'),
            button('移除', () => {
              shared = shared.filter((item) => item !== user);
              markDirty();
              paint();
            }, { variant: 'btn-small btn-quiet', 'aria-label': '把 ' + user + ' 移出共享名单' }),
          ),
        );
    listRegion.replaceChildren(...entries);
    impactLine.textContent = space === 'public'
      ? '改成公共后：任何能访问本面板的人都能读到这个任务、轨迹与报告，共享名单不再起限制作用。收回可见性要改回私有。'
      : '私有空间：只有你与名单内的人能读；名单内的人只读，不能启动、重试或分叉。';
    impactLine.className = space === 'public' ? 'hint warn' : 'hint';
  }

  async function save() {
    saveBtn.disabled = true;
    statusRegion.replaceChildren(loading('正在保存可见性…'));
    try {
      const result = await ctx.patch('/tasks/' + encodeURIComponent(taskId), { space, sharedWith: shared });
      if (!result.ok) throw new Error('保存失败');
      dirty = false;
      statusRegion.replaceChildren(el('p', { class: 'hint', text: '已保存。空间：' + (space === 'public' ? '公共' : '私有') + '，共享 ' + shared.length + ' 人。' }));
      ctx.notice('可见性已更新', 'ok');
      onChanged?.();
    } catch (error) {
      saveBtn.disabled = false;
      statusRegion.replaceChildren(errorBox(panelError(error), () => save()));
    }
  }

  paint();

  return card(
    '可见性与共享',
    {
      subtitle: '只有任务所有者能改。改动会留审计，记下改动前后。',
      actions: [spaceBadge(space)],
    },
    el('div', { class: 'grid-2' }, field('讨论空间', spaceSelect), field('共享名单（私有空间下生效）', el('div', { class: 'row tight' }, addInput, addBtn))),
    listRegion,
    impactLine,
    el('div', { class: 'row' }, saveBtn, dirty ? el('span', { class: 'hint warn', text: '有未保存的改动' }) : null),
    statusRegion,
  );
}
