import { el } from '../dom.js';

export const SCENARIO_LABELS = {
  architecture: '架构选型',
  procurement: '采购议价',
  governance: '公共品治理',
  everyday: '合租共处',
  devteam: '交付与技术债',
};

/** 开局表单：场景、种子、轮次上限。所有参数都显式可见，不做隐藏默认。 */
export function renderSetup({ onStart, busy = false, llm = null, scenarios = ['architecture', 'procurement', 'governance', 'everyday', 'devteam'] }) {
  const scenario = el('select', { id: 'f-scenario' }, scenarios.map((id) => el('option', { value: id }, SCENARIO_LABELS[id] ?? id)));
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
      onclick: () => onStart({ scenarioId: scenario.value, channel: channel.value, seed: Number(seed.value) || 1, rounds: Number(rounds.value) || 12 }),
    },
    busy ? '运行中…' : '开始推演',
  );
  return el(
    'div',
    {},
    el('label', { for: 'f-scenario' }, '场景'),
    scenario,
    el('label', { for: 'f-channel' }, '通道'),
    channel,
    el('div', { class: 'muted', style: 'font-size:11px;margin-top:4px' }, llmHint),
    el('div', { class: 'row' }, el('div', {}, el('label', { for: 'f-seed' }, '种子'), seed), el('div', {}, el('label', { for: 'f-rounds' }, '轮次上限'), rounds)),
    el(
      'div',
      { style: 'margin-top:10px' },
      button,
      el(
        'button',
        {
          type: 'button',
          id: 'f-demo',
          style: 'margin-left:8px',
          title: '以 subsidy=0 开局，第 1 轮结束注入 0.6，第 2 轮起策略跃迁',
          onclick: () => onStart({ scenarioId: 'governance', seed: Number(seed.value) || 1, rounds: Number(rounds.value) || 12, demoInjection: 'g06' }),
        },
        '演示：g=0.6 注入',
      ),
    ),
    el('div', { class: 'muted', style: 'margin-top:6px;font-size:11px' }, '演示档用于看干预是否真的改变出招'),
  );
}