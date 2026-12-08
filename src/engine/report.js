import { TERMINATION } from '../shared/constants.js';
import { contractSnapshot } from '../kernel/scenarios/procurement.js';
import { governanceSnapshot } from '../kernel/scenarios/governance.js';
import { everydaySnapshot } from '../kernel/scenarios/everyday.js';
import { devteamSnapshot } from '../kernel/scenarios/devteam.js';
import { gameSnapshot } from '../kernel/scenarios/games.js';

const FENCE = String.fromCharCode(96, 96, 96);
const NL = String.fromCharCode(10);

const REASON_TEXT = {
  [TERMINATION.EPSILON]: '达到 ε-纳什均衡',
  [TERMINATION.STABLE]: '进入稳定窗口',
  [TERMINATION.CYCLE]: '检出循环',
  [TERMINATION.MAX_ROUNDS]: '到达轮次上限',
};

/** 数值锚点：[r#/roleId/field]=value，报告里的每个关键数字都带一个，可被脚本反查。 */
export function anchor(round, roleId, field, value) {
  const shown = field === 'strategy' ? String(value) : Number(value).toFixed(field === 'gain' ? 3 : 2);
  return '[r' + round + '/' + roleId + '/' + field + ']=' + shown;
}

function finalRound(trace) {
  return trace.rounds[trace.rounds.length - 1];
}

function convergenceLine(trace) {
  const { result } = trace;
  const round = finalRound(trace);
  const where = REASON_TEXT[result.reason] ?? result.reason;
  const first = result.firstEquilibriumRound;
  const min = result.minRounds ?? 1;
  if (first && result.rounds > first) {
    const gainText = round.maxGain < 1e-6 ? '0' : round.maxGain.toFixed(6);
    return (
      '第 ' + first + ' 轮已达成均衡（最大增益 ' + gainText + '），第 ' + (first + 1) + '–' + result.rounds +
      ' 轮为保持展示（rounds.min=' + min + '），画像未再变化。'
    );
  }
  return '第 ' + round.round + ' 轮' + where + '。';
}

function architectureDetail(scenario, strategies) {
  const { incompat, lambda } = scenario.payoff.data;
  const rows = ['协调摩擦权重 λ=' + lambda + '，被扣摩擦 = λ × 平均不兼容度。', '', '| 角色 | 自选 | 被扣摩擦 | 同伴选择 |', '|---|---|---|---|'];
  for (const agent of scenario.agents) {
    const own = strategies[agent.id];
    let sum = 0;
    let count = 0;
    for (const other of scenario.agents) {
      if (other.id === agent.id) continue;
      sum += incompat[own][strategies[other.id]];
      count++;
    }
    const friction = count ? (lambda * sum) / count : 0;
    const peers = scenario.agents.filter((a) => a.id !== agent.id).map((a) => strategies[a.id]).join(' / ');
    rows.push('| ' + agent.role + '（' + agent.id + '） | ' + own + ' | ' + friction.toFixed(2) + ' | ' + peers + ' |');
  }
  return rows.join(NL);
}

function procurementDetail(scenario, strategies) {
  const snapshot = contractSnapshot(scenario, strategies);
  const weights = Object.entries(scenario.payoff.data.weights).map(([k, v]) => k + ' ' + v).join('，');
  return [
    '| 指标 | 值 |',
    '|---|---|',
    '| 合成成交价档 | ' + snapshot.price.toFixed(3) + ' |',
    '| 合成交期 | ' + snapshot.lead + ' 天 |',
    '| 分歧度 δ | ' + snapshot.dispersion + ' |',
    '| 谈崩风险 q=0.4δ² | ' + snapshot.breakdownRisk + ' |',
    '| 谈判力量 | ' + weights + ' |',
  ].join(NL);
}

function governanceDetail(scenario, strategies) {
  const snapshot = governanceSnapshot(scenario, strategies);
  const data = scenario.payoff.data;
  const critical = Math.max(0, 1 - data.mpcr);
  return [
    '| 指标 | 值 |',
    '|---|---|',
    '| 总贡献 Σx | ' + snapshot.total + ' / 门槛 ' + snapshot.threshold + ' |',
    '| 门槛是否达标 | ' + (snapshot.thresholdMet ? '是' : '否') + ' |',
    '| 阶梯奖金 | ' + snapshot.bonus + ' |',
    '| 财政配套补贴 | g=' + data.subsidy + '，支出 ' + snapshot.subsidyPaid + ' |',
    '| 单边破局条件 | m+g > max k_i；当前 m+g=' + snapshot.effectiveReturn + ' |',
  ].join(NL);
}

/** 合租共处：出工分布与环境质量。 */
function everydayDetail(scenario, strategies) {
  const snapshot = everydaySnapshot(scenario, strategies);
  const rows = [
    '| 指标 | 值 |',
    '|---|---|',
    '| 平均出工 | ' + snapshot.mean + '（take=1 / share=0.6 / skip=0.2） |',
    '| 公共环境质量 | ' + snapshot.environment + '（mess=' + scenario.payoff.data.mess + '） |',
    '| 出招分布 | ' + Object.entries(snapshot.counts).map(([k, v]) => k + '×' + v).join('，') + ' |',
    '',
    '| 角色 | 出招 | 贡献度 |',
    '|---|---|---|',
  ];
  for (const row of snapshot.rows) rows.push('| ' + row.role + '（' + row.id + '） | ' + row.strategy + ' | ' + row.effort + ' |');
  return rows.join(NL);
}

/** 交付与技术债：债务水平与出招分布。 */
function devteamDetail(scenario, strategies) {
  const snapshot = devteamSnapshot(scenario, strategies);
  const rows = [
    '| 指标 | 值 |',
    '|---|---|',
    '| 结算后技术债 | ' + snapshot.debt + '（初始 ' + scenario.payoff.data.debt + '） |',
    '| 交付压力 | deadline=' + snapshot.deadline + ' |',
    '| 出招分布 | ' + Object.entries(snapshot.counts).map(([k, v]) => k + '×' + v).join('，') + ' |',
    '',
    '| 角色 | 出招 |',
    '|---|---|',
  ];
  for (const row of snapshot.rows) rows.push('| ' + row.role + '（' + row.id + '） | ' + row.strategy + ' |');
  return rows.join(NL);
}

/** 通用骨架：域、内核、聚合指标与出招表。 */
function gameDetail(scenario, strategies) {
  const snapshot = gameSnapshot(scenario, strategies);
  const rows = [
    '| 指标 | 值 |',
    '|---|---|',
    '| 领域 | ' + snapshot.domainLabel + '（' + snapshot.domain + '） |',
    '| 内核 | ' + snapshot.kindLabel + '（' + snapshot.kind + '） |',
    '| 出招分布 | ' + Object.entries(snapshot.counts).map(([k, v]) => k + '×' + v).join('，') + ' |',
  ];
  for (const [key, value] of Object.entries(snapshot.summary)) rows.push('| ' + key + ' | ' + value + ' |');
  rows.push('', '| 角色 | 出招 | 含义 |', '|---|---|---|');
  for (const row of snapshot.rows) rows.push('| ' + row.role + '（' + row.id + '） | ' + row.strategy + ' | ' + row.label + ' |');
  return rows.join(NL);
}

/** 生成 report.md。纯字符串拼装，不读文件，便于单测。 */
export function buildReport({ scenario, trace }) {
  const { meta, result } = trace;
  const final = finalRound(trace);
  const out = [];
  out.push('# ' + scenario.name + ' · 推演报告', '');
  out.push('- runId：' + meta.runId);
  out.push('- 种子：' + meta.seed + '（同场景同种子逐字节可复现）');
  out.push('- 轮次：' + result.rounds + '（rounds.min=' + (result.minRounds ?? 1) + '，上限 ' + scenario.termination.maxRounds + '）');
  out.push('- 终止：' + (REASON_TEXT[result.reason] ?? result.reason) + '（' + result.reason + '）', '');
  out.push('## 结论', '');
  out.push(convergenceLine(trace), '');
  const ranked = scenario.agents.map((agent) => ({ agent, utility: final.utilities[agent.id] })).sort((a, b) => b.utility - a.utility);
  const top = ranked[0];
  const bottom = ranked[ranked.length - 1];
  out.push(
    '终局效用最高：' + top.agent.role + '（' + anchor(final.round, top.agent.id, 'utility', top.utility) + '）；' +
      '最低：' + bottom.agent.role + '（' + anchor(final.round, bottom.agent.id, 'utility', bottom.utility) + '）。',
    '',
  );
  out.push('## 每轮摘要', '', '| 轮次 | 最大增益 | 是否干预 | 降级数 | 通道延迟 |', '|---|---|---|---|---|');
  for (const record of trace.rounds) {
    out.push(
      '| ' + record.round + ' | ' + record.maxGain.toFixed(6) + ' | ' + (record.intervened ? '是' : '否') +
        ' | ' + (record.degradedCount ?? 0) + ' | ' + (record.latencyMs ?? 0) + ' ms |',
    );
  }
  out.push('', '## 通道与降级', '');
  out.push('- 请求通道：' + (result.channel ?? 'solver'));
  out.push('- 全局耗时：' + (result.elapsedMs ?? 0) + ' ms（熔断线 ' + (result.breakerMs ?? 75000) + ' ms）');
  out.push('- 平均/最大单次调用：' + (result.avgLatencyMs ?? 0) + ' / ' + (result.maxLatencyMs ?? 0) + ' ms');
  if ((result.degradedIntents ?? 0) === 0) {
    out.push('- 降级：无');
  } else {
    out.push('- 降级调用：' + result.degradedIntents + ' 次，涉及第 ' + (result.degradedRounds ?? []).join('、') + ' 轮');
    const reasons = new Map();
    for (const record of trace.rounds) {
      for (const item of record.intents ?? []) {
        if (!item.degraded) continue;
        const key = item.degradedReason ?? '未知原因';
        reasons.set(key, (reasons.get(key) ?? 0) + 1);
      }
    }
    for (const [reasonText, count] of reasons) out.push('- ' + reasonText + '：' + count + ' 次');
  }
  if (result.breakerAtRound) out.push('- 全局熔断：第 ' + result.breakerAtRound + ' 轮起整局切回 solver');
  out.push('', '## 终局各方', '', '| 角色 | 策略 | 收益 | 效用 | 增益 |', '|---|---|---|---|---|');
  for (const agent of scenario.agents) {
    out.push(
      '| ' + agent.role + '（' + agent.id + '） | ' +
        anchor(final.round, agent.id, 'strategy', final.strategies[agent.id]) + ' | ' +
        anchor(final.round, agent.id, 'payoff', final.payoffs[agent.id]) + ' | ' +
        anchor(final.round, agent.id, 'utility', final.utilities[agent.id]) + ' | ' +
        anchor(final.round, agent.id, 'gain', final.gains[agent.id]) + ' |',
    );
  }
  out.push('', '## 场景明细', '');
  const detail = {
    'capability-weights': architectureDetail,
    compromise: procurementDetail,
    'threshold-public-good': governanceDetail,
    'effort-public-good': everydayDetail,
    'debt-weakest-link': devteamDetail,
    'split-cost': gameDetail,
    race: gameDetail,
    coordination: gameDetail,
  }[scenario.payoff.type];
  if (!detail) throw new Error('报告缺少该场景的明细渲染：' + String(scenario.payoff.type));
  out.push(detail(scenario, final.strategies));

  if (trace.interventions.length > 0) {
    out.push('', '## 干预记录', '');
    for (const item of trace.interventions) {
      const changes = item.changes.map((c) => c.path + '：' + JSON.stringify(c.before) + ' → ' + JSON.stringify(c.after)).join('；');
      out.push('- 第 ' + item.round + ' 轮 · ' + item.type + '：' + (changes || '无字段变化') + (item.note ? '（' + item.note + '）' : ''));
    }
  }
  if (trace.errors && trace.errors.length > 0) {
    out.push('', '## 异常与降级', '');
    for (const error of trace.errors) out.push('- 第 ' + error.round + ' 轮：' + (error.message ?? JSON.stringify(error)));
  }
  out.push('', '## 复现', '', FENCE + 'bash');
  out.push('node bin/gamesim.js run --scenario ' + scenario.id + ' --seed ' + meta.seed + ' --rounds ' + result.rounds);
  out.push(FENCE, '');
  return out.join(NL);
}

export const CSV_HEADER = 'runId,round,roleId,engine,channel,strategy,payoff,utility,degraded,intervened,latencyMs';

/** summary.csv：一轮一角色一行，字段与 trace 对齐，外部脚本可直接读。 */
export function buildSummaryCsv({ scenario, trace }) {
  const rows = [CSV_HEADER];
  for (const record of trace.rounds) {
    for (const agent of scenario.agents) {
      const intent = (record.intents ?? []).find((item) => item.roleId === agent.id) ?? {};
      rows.push(
        [
          trace.meta.runId,
          record.round,
          agent.id,
          intent.engine ?? 'solver',
          intent.channel ?? 'solver',
          record.strategies[agent.id],
          record.payoffs[agent.id].toFixed(4),
          record.utilities[agent.id].toFixed(4),
          intent.degraded ? 1 : 0,
          record.intervened ? 1 : 0,
          Number(intent.latencyMs ?? 0),
        ].join(','),
      );
    }
  }
  return rows.join(NL) + NL;
}

/** 反查报告锚点：必须全部可解析且与 trace 数值一致。 */
export function verifyAnchors(reportText, trace) {
  const pattern = /\[r(\d+)\/([A-Za-z0-9_.-]+)\/(payoff|utility|gain|strategy)\]=(-?[A-Za-z0-9._/-]+)/g;
  const failures = [];
  let match;
  let found = 0;
  while ((match = pattern.exec(reportText)) !== null) {
    found++;
    const roundNumber = Number(match[1]);
    const roleId = match[2];
    const field = match[3];
    const shown = match[4];
    const record = trace.rounds.find((r) => r.round === roundNumber);
    if (!record) {
      failures.push('第 ' + roundNumber + ' 轮不存在');
      continue;
    }
    const bucketName = { payoff: 'payoffs', utility: 'utilities', gain: 'gains', strategy: 'strategies' }[field];
    const bucket = record[bucketName];
    const actual = bucket ? bucket[roleId] : undefined;
    if (actual === undefined) {
      failures.push('锚点角色缺失：' + roleId + '.' + field);
      continue;
    }
    if (field === 'strategy') {
      if (String(actual) !== shown) failures.push(roleId + ' 策略不符：' + shown + ' ≠ ' + actual);
    } else {
      const diff = Math.abs(Number(shown) - Number(actual));
      const tolerance = field === 'gain' ? 5e-4 : 5e-3;
      if (!(diff <= tolerance)) failures.push(roleId + '.' + field + ' 数值不符：' + shown + ' ≠ ' + Number(actual).toFixed(4));
    }
  }
  return { found, failures, ok: found > 0 && failures.length === 0 };
}