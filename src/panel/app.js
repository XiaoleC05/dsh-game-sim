import { el, mount } from './dom.js';
import { createStore, clampCursor, stepCursor, frameAt, summarizeRun } from './store.js';
import * as api from './api.js';
import { renderSetup, SCENARIO_LABELS } from './views/setup.js';
import { renderHistory } from './views/history.js';
import { renderBadges, renderLive, renderFrame } from './views/live.js';
import { renderReplayControls, renderInterventions } from './views/replay.js';
import { renderConvergence } from './charts/convergence.js';
import { renderPayoffBars } from './charts/payoffBars.js';

const state = createStore({
  runs: [],
  detail: null,
  summary: null,
  cursor: null,
  busy: false,
  streaming: false,
  llm: null,
  scenarios: [],
  text: '',
});

/** 经典模板名 + 服务端给的自动骨架，合成下拉项。 */
async function refreshScenarios() {
  try {
    const payload = await api.listScenarios();
    const classic = (payload.ids ?? []).map((id) => ({ id, name: SCENARIO_LABELS[id] ?? id }));
    const auto = (payload.auto ?? []).map((item) => ({ id: item.id, name: '自动 · ' + item.name }));
    state.set({ scenarios: [...auto, ...classic] });
  } catch {
    state.set({ scenarios: [] });
  }
  renderSetupArea();
}
let source = null;
const $ = (id) => document.getElementById(id);

function toast(message) {
  const node = $('toast');
  node.textContent = message;
  node.classList.add('show');
  setTimeout(() => node.classList.remove('show'), 2600);
}

function closeStream() {
  if (source) {
    source.close();
    source = null;
  }
}

/** 干预按钮：只在运行中的局可点，结束后给出明确原因而不是静默失败。 */
function renderControls(detail) {
  const done = detail.status === 'done';
  const title = done ? '本局已结束：求解器一局在毫秒级跑完，干预要在 LLM 通道的长跑局里用' : '提交后在本轮边界生效';
  const make = (label, action, id) =>
    el(
      'button',
      {
        type: 'button',
        id,
        disabled: done ? 'disabled' : null,
        title,
        onclick: async () => {
          try {
            const result = await api.intervene(detail.runId, action);
            toast('已提交：' + action.type + (result.immediate ? '（立即生效）' : '（下一轮生效）'));
          } catch (error) {
            toast(error.message);
          }
        },
      },
      label,
    );
  return el(
    'div',
    { class: 'row', style: 'margin-top:10px' },
    make('暂停', { type: 'pause' }, 'btn-pause'),
    make('继续', { type: 'resume' }, 'btn-resume'),
    make('注入补贴 g=0.6', { type: 'injectEvent', path: 'payoff.data.subsidy', value: 0.6 }, 'btn-inject'),
    make('设定目标', { type: 'setGoal', roleId: detail.meta?.agents?.[0]?.id ?? 'buyer', goal: '先保交期再谈价' }, 'btn-goal'),
  );
}

function renderData() {
  const { runs, detail, summary, cursor, streaming } = state.get();
  mount($('history'), renderHistory(runs, { currentRunId: detail?.runId, onSelect: (id) => loadRun(id) }));
  mount($('badges'), renderBadges(summary, { streaming }));
  mount($('live'), renderLive(summary, detail, { cursor, onPick: (roundNumber) => jumpToRound(roundNumber) }));
  mount($('chart-convergence'), renderConvergence(detail?.rounds ?? [], detail?.result ?? null));
  const frame = detail && detail.rounds.length > 0 ? frameAt(detail.rounds, cursor) : null;
  mount($('chart-payoff'), renderPayoffBars(frame?.round ?? null, detail?.meta?.agents ?? []));
  mount(
    $('replay'),
    detail && detail.rounds.length > 0
      ? [
          renderReplayControls(detail.rounds, cursor, { onStep: (delta) => step(delta), onJump: (index) => setCursor(index) }),
          renderControls(detail),
          frame ? renderFrame(frame.round, detail.meta?.agents ?? []) : null,
          frame ? renderInterventions(detail.interventions, frame.round.round) : null,
        ]
      : el('div', { class: 'empty' }, '还没有可回放的数据'),
  );
  $('conn').textContent = streaming ? '实时连接中' : detail ? '已加载 ' + detail.runId.slice(-12) : '未连接';
}

function setCursor(index) {
  const { detail } = state.get();
  if (!detail) return;
  state.set({ cursor: clampCursor(detail.rounds, index) });
  renderData();
}

function step(delta) {
  const { detail, cursor } = state.get();
  if (!detail) return;
  setCursor(stepCursor(detail.rounds, cursor, delta));
}

function jumpToRound(roundNumber) {
  const { detail } = state.get();
  if (!detail) return;
  const index = detail.rounds.findIndex((record) => record.round === roundNumber);
  if (index >= 0) setCursor(index);
}

async function refreshRuns() {
  const { runs } = await api.listRuns();
  state.set({ runs });
}

async function loadRun(runId) {
  closeStream();
  const detail = await api.getRun(runId);
  state.set({
    detail,
    summary: summarizeRun(detail),
    cursor: detail.rounds.length > 0 ? detail.rounds.length - 1 : null,
    streaming: false,
  });
  renderData();
}

/** 先接历史再顺流：服务端把已落盘的轮次先推一遍，之后的新行继续推。 */
function subscribe(runId) {
  closeStream();
  const detail = { runId, status: 'running', meta: null, result: null, rounds: [], interventions: [], errors: [] };
  state.set({ detail, summary: summarizeRun(detail), cursor: 0, streaming: true });
  renderData();
  source = new EventSource(api.streamUrl(runId));
  source.addEventListener('meta', (event) => {
    detail.meta = JSON.parse(event.data);
    state.set({ detail, summary: summarizeRun(detail) });
    renderData();
  });
  source.addEventListener('round', (event) => {
    const round = JSON.parse(event.data);
    detail.rounds.push(round);
    state.set({ detail, cursor: detail.rounds.length - 1, summary: summarizeRun(detail) });
    renderData();
  });
  source.addEventListener('intervene', (event) => {
    detail.interventions.push(JSON.parse(event.data));
  });
  source.addEventListener('done', async () => {
    closeStream();
    try {
      await loadRun(runId);
    } catch (error) {
      toast(error.message);
    }
    await refreshRuns().catch(() => {});
    renderData();
  });
  source.onerror = () => {
    if (!source || source.readyState === 2) closeStream();
  };
}

async function start(body) {
  state.set({ busy: true });
  renderSetupArea();
  try {
    const created = await api.startRun(body);
    if (created.note) toast(created.note);
    subscribe(created.runId);
    await refreshRuns().catch(() => {});
    renderData();
  } catch (error) {
    toast(error.message);
  } finally {
    state.set({ busy: false });
    renderSetupArea();
  }
}

function renderSetupArea() {
  mount(
    $('setup'),
    renderSetup({
      onStart: start,
      busy: state.get().busy,
      llm: state.get().llm,
      scenarios: state.get().scenarios,
      text: state.get().text,
    }),
  );
}

document.addEventListener('keydown', (event) => {
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
  if (event.key === 'ArrowLeft') step(-1);
  if (event.key === 'ArrowRight') step(1);
});

renderSetupArea();
renderData();
refreshScenarios().catch(() => {});
api
  .health()
  .then((payload) => {
    state.set({ llm: payload.llm ?? null });
    renderSetupArea();
  })
  .catch(() => {});
refreshRuns()
  .then(() => {
    const newest = state.get().runs[0];
    renderData();
    return newest ? loadRun(newest.runId) : null;
  })
  .catch((error) => toast(error.message));