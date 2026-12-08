import { el } from '../dom.js';

/** 经典模板名；自动骨架的名字由服务端 /api/scenarios 给。 */
export const SCENARIO_LABELS = {
  architecture: '架构选型',
  procurement: '采购议价',
  governance: '公共品治理',
  everyday: '合租共处',
  devteam: '交付与技术债',
};

const FALLBACK = Object.entries(SCENARIO_LABELS).map(([id, name]) => ({ id, name }));

/** 开局表单：一句话自由描述，或直接挑一个模板。 */
export function renderSetup({ onStart, busy = false, llm = null, scenarios = FALLBACK, text = '' }) {
  const options = scenarios.length > 0 ? scenarios : FALLBACK;
  const scenario = el(
    'select',
    { id: 'f-scenario' },
    el('option', { value: '' }, '— 由描述自动判定 —'),
    options.map((item) => el('option', { value: item.id }, item.name + '（' + item.id + '）')),
  );
  const describe = el('textarea', {
    id: 'f-text',
    rows: '3',
    placeholder: '例：室友总不打扫公共区域，谁该妥协？ 或：这个版本抢首发还是押后？',
  });
  if (text) describe.value = text;
  const channel = el(
    'select',
    { id: 'f-channel' },
    el('option', { value: 'solver' }, 'solver（确定性，离线）'),
    el('option', { value: 'llm' }, 'llm（模型通道）'),
    el('option', { value: 'mixed' }, 'mixed（一半角色走模型）'),
  );
  const llmHint = llm && llm.engine === 'llm' ? '模型通道：' + llm.via + ' · ' + llm.model : '未配置模型通道，llm/mixed 会自动回退 solver';
  const seed = el('input', { id: 'f-seed', type: 'number', value: '42', min: '1', step: '1' });
  const rounds = el('input', { id: 'f-rounds', type: 'number', value: '12', min: '1', step: '1' });
  const button = el(
    'button',
    {
      class: 'primary',
      id: 'f-start',
      type: 'button',
      disabled: busy ? 'disabled' : null,
      onclick: () =>
        onStart({
          scenarioId: scenario.value || '',
          text: describe.value.trim(),
          channel: channel.value,
          seed: Number(seed.value) || 1,
          rounds: Number(rounds.value) || 12,
        }),
    },
    busy ? '运行中…' : '开始推演',
  );
  return el(
    'div',
    {},
    el('label', { for: 'f-text' }, '用一句话描述'),
    describe,
    el('div', { class: 'muted', style: 'font-size:11px;margin:4px 0 8px' }, '日常生活或软件工程里的多人分歧都可以；留空就靠下面的模板。'),
    el('label', { for: 'f-scenario' }, '模板（可选）'),
    scenario,
    el('label', { for: 'f-channel' }, '通道'),
    channel,
    el('div', { class: 'muted', style: 'font-size:11px;margin-top:4px' }, llmHint),
    el('div', { class: 'row' }, el('div', {}, el('label', { for: 'f-seed' }, '种子'), seed), el('div', {}, el('label', { for: 'f-rounds' }, '轮次上限'), rounds)),
    el('div', { style: 'margin-top:10px' }, button),
    el('div', { class: 'muted', style: 'margin-top:6px;font-size:11px' }, '同输入同种子逐字节可复现；模型通道不可用时自动回退 solver。'),
  );
}
