/**
 * 方案合成与 Markdown 决策报告。
 * 早停时最终方案取 MN-1 确认后的文本；进入裁决时取 MN 定稿。
 * 报告必须写出：议题、最终方案、异议处理表、早停或裁决的原因、失败节点、预算截断标记。
 */
import { LABELS, NODE_STATUS, VERDICT } from './shared/constants.js';
import { METRIC_NOTE } from './metrics.js';
import { DECISION } from './shared/constants.js';

// 审查者的确认正文短于这个长度时视为「只说了句通过」，最终方案回落到 M1 核心方案。
const MIN_CONFIRM_LENGTH = 24;

function bodyOf(run) {
  if (!run) return '';
  return String(run.envelope?.body ?? run.cleaned ?? '').trim();
}

/**
 * 合成终稿。
 * @param {object} round 轨迹
 * @param {object} task 任务（分叉时是打了补丁的副本）
 */
export function composeFinal(round, task) {
  const nodes = Array.isArray(round.nodes) ? round.nodes : [];
  const queue = Array.isArray(task.queue) ? task.queue : [];
  const lastIndex = queue.length - 1;
  const judgeNodeId = lastIndex >= 0 ? queue[lastIndex].nodeId : null;
  const beforeJudgeId = lastIndex > 0 ? queue[lastIndex - 1].nodeId : null;

  if (round.judgeEntered) {
    const judge = nodes.find((run) => run.nodeId === judgeNodeId && (run.status === NODE_STATUS.PASS || run.status === NODE_STATUS.DISAGREE));
    if (judge) return { body: bodyOf(judge), source: judgeNodeId + ' 定稿', judgeNodeId, confirmedBy: null };
  }

  if (round.earlyStop) {
    const confirmer = nodes.find((run) => run.nodeId === beforeJudgeId);
    const text = bodyOf(confirmer);
    const proposer = nodes.find((run) => run.role === 'proposer');
    if (text && text.length >= MIN_CONFIRM_LENGTH) {
      // 确认语常只说"通过"，方案主体还在提案节点；合并后读者才拿得到完整方案。
      const core = bodyOf(proposer);
      const body = core && !text.includes(core) ? core + '\n\n' + text : text;
      return { body, source: beforeJudgeId + ' 确认方案', judgeNodeId: null, confirmedBy: beforeJudgeId };
    }
    return {
      body: bodyOf(proposer),
      source: beforeJudgeId + ' 确认通过，正文取 M1 核心方案',
      judgeNodeId: null,
      confirmedBy: beforeJudgeId,
    };
  }

  // 预算截断或中途失败：已完成的节点进入合成，标记来源。
  const proposer = nodes.find((run) => run.role === 'proposer');
  const reason = round.budget?.truncated ? '预算截断' : '流水线未完成';
  return { body: bodyOf(proposer), source: 'M1 核心方案（' + reason + '）', judgeNodeId: null, confirmedBy: null };
}

function statusLabel(status) {
  const map = {
    [NODE_STATUS.PASS]: 'PASS',
    [NODE_STATUS.DISAGREE]: 'DISAGREE',
    [NODE_STATUS.SKIPPED]: '早停跳过',
    [NODE_STATUS.FAILED]: '失败',
    [NODE_STATUS.RUNNING]: '推理中',
    [NODE_STATUS.IDLE]: '未开始',
    [NODE_STATUS.PENDING]: '待执行',
  };
  return map[status] ?? status;
}

function decisionLabel(decision) {
  const map = { [DECISION.ACCEPTED]: '采纳', [DECISION.REJECTED]: '驳回', [DECISION.OPEN]: '未回应' };
  return map[decision] ?? decision;
}

function percent(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '不适用';
  return (value * 100).toFixed(1) + '%';
}

/**
 * Token 口径：实测 usage 还是字符估算。读者必须能分辨，否则省钱结论没法采信。
 * @returns {{kind: 'usage'|'mixed'|'estimate'|'none', label: string}}
 */
export function tokenBasis(nodes) {
  const executed = (nodes ?? []).filter((run) => run.status === 'pass' || run.status === 'disagree');
  if (executed.length === 0) return { kind: 'none', label: '无已执行节点，Token 口径不适用' };
  const real = executed.filter((run) => run.tokenSource === 'usage').length;
  if (real === executed.length) return { kind: 'usage', label: '全部节点取模型返回的实测 usage' };
  if (real === 0) return { kind: 'estimate', label: '全部节点按字符估算（中文 1.6 字/Token、英文 4 字/Token），非实测' };
  return { kind: 'mixed', label: '部分节点取实测 usage（' + real + '/' + executed.length + '），其余按字符估算' };
}

function table(headers, rows) {
  const lines = ['| ' + headers.join(' | ') + ' |', '| ' + headers.map(() => '---').join(' | ') + ' |'];
  for (const row of rows) lines.push('| ' + row.join(' | ') + ' |');
  return lines.join('\n');
}

/**
 * @param {object} round 轨迹快照
 * @param {object} task 任务
 * @param {object} [options] { scenarioName, skillName, channel, generatedAt, replayPath }
 */
export function buildReport(round, task, options = {}) {
  const nodes = round.nodes ?? [];
  const metrics = round.metrics ?? {};
  const lines = [];
  const channel = round.channel ?? options.channel ?? '未记录';
  const channelRequested = round.channelRequested ?? options.channelRequested ?? null;
  const channelFallback = Boolean(round.channelFallback ?? options.channelFallback ?? false);
  const channelReason = round.channelReason ?? options.channelReason ?? null;
  lines.push('# 决策报告：' + (task.title || task.question.slice(0, 40)));
  lines.push('');
  lines.push(
    '> 任务 `' +
      task.id +
      '` · 轨迹 `' +
      round.roundId +
      '` · 场景 ' +
      (options.scenarioName ?? task.scenarioId) +
      ' · 技能 ' +
      (options.skillName ?? task.skillId) +
      ' · 通道 ' +
      channel +
      (channelFallback ? '（回落）' : '') +
      ' · 生成于 ' +
      (options.generatedAt ?? round.createdAt),
  );
  lines.push('');
  if (channelRequested || channelFallback || channelReason) {
    lines.push('> 通道来源：配置 ' + (channelRequested ?? '未记录') + ' · 实际 ' + channel + (channelFallback ? ' · fallback=true' : '') + (channelReason ? ' · 原因：' + channelReason : ''));
    lines.push('');
  }

  lines.push('## 1 议题与约束');
  lines.push('');
  lines.push(task.question.trim());
  lines.push('');
  if (Array.isArray(task.constraints) && task.constraints.length > 0) {
    lines.push('硬约束：');
    for (const item of task.constraints) lines.push('- ' + item);
    lines.push('');
  }
  if (task.skillOverride) {
    lines.push('> 本任务覆盖了预设技能的部分内容；预设技能原文未改动。');
    lines.push('');
  }

  lines.push('## 2 最终方案');
  lines.push('');
  lines.push(round.final?.body?.trim() || '（空）');
  lines.push('');
  lines.push('来源：' + (round.final?.source ?? '未记录'));
  lines.push('');

  lines.push('## 3 节点执行');
  lines.push('');
  lines.push(
    table(
      ['节点', '角色', '模型', '状态', '耗时 ms', 'Token', '说明'],
      nodes.map((run) => [
        run.nodeId,
        run.role,
        run.usedModelId ?? run.modelId,
        statusLabel(run.status),
        String(run.latencyMs ?? 0),
        String(run.tokens?.total ?? 0),
        run.failure ? String(run.failure.message ?? run.failure).slice(0, 60) : run.envelope?.status === VERDICT.PASS ? '信封 PASS' : run.envelope?.status === VERDICT.DISAGREE ? '信封 DISAGREE' : '',
      ]),
    ),
  );
  lines.push('');

  lines.push('## 4 异议处理（溯源）');
  lines.push('');
  const issues = round.evidence?.issues ?? [];
  if (issues.length === 0) {
    lines.push('本局没有异议，分歧闭环率不适用。');
  } else {
    lines.push(
      table(
        ['异议', '提出节点', '处理', '理由'],
        issues.map((issue) => [
          issue.target.replace(/\|/g, '\\|').slice(0, 80),
          issue.nodeId,
          decisionLabel(issue.decision),
          String(issue.reason ?? '').replace(/\|/g, '\\|').slice(0, 100),
        ]),
      ),
    );
    const open = issues.filter((issue) => issue.decision === DECISION.OPEN);
    if (open.length > 0) {
      lines.push('');
      lines.push('未闭环条目（终稿未给出采纳或驳回理由）：');
      for (const issue of open) lines.push('- ' + issue.nodeId + '：' + issue.target);
    }
  }
  lines.push('');

  lines.push('## 5 早停与裁决');
  lines.push('');
  if (round.earlyStop) {
    lines.push(LABELS.earlyStop + '，' + (round.skipped ?? []).join('、') + ' 未执行。');
  } else if (round.judgeEntered) {
    lines.push(LABELS.judgeEntered + '，终局由 ' + (task.queue?.[task.queue.length - 1]?.nodeId ?? 'MN') + ' 定稿。');
  } else {
    lines.push('流水线未走到裁决阶段。');
  }
  if (round.rerunRequested) lines.push('');
  if (round.rerunRequested) lines.push(LABELS.rerun + '（本次为第 ' + round.index + ' 轮整链）。');
  lines.push('');

  lines.push('## 6 差异要点');
  lines.push('');
  const head = round.diffs?.headTail;
  if (head) {
    lines.push('首尾演进：' + head.fromLabel + ' → ' + head.toLabel + '，改动占比 ' + percent(head.stats?.ratio ?? 0));
    lines.push('');
    lines.push('```diff');
    lines.push(head.preview || '（无差异）');
    lines.push('```');
  } else {
    lines.push('（无差异数据）');
  }
  lines.push('');

  lines.push('## 7 指标');
  lines.push('');
  lines.push(
    table(
      ['指标', '值', '口径'],
      [
        ['审查通过率', percent(metrics.passRate), METRIC_NOTE.passRate],
        ['异议率', percent(metrics.disagreeRate), METRIC_NOTE.disagreeRate],
        ['分歧闭环率', percent(metrics.closureRate), METRIC_NOTE.closureRate],
        ['早停 Token 节省率', percent(metrics.savedTokenRate), METRIC_NOTE.savedTokenRate],
      ],
    ),
  );
  lines.push('');
  lines.push('Token 合计 ' + (round.budget?.usedTokens ?? 0) + ' / 警戒线 ' + (round.budget?.limit ?? 0) + (round.budget?.truncated ? '（已截断）' : ''));
  lines.push('');
  lines.push('Token 口径：' + tokenBasis(nodes).label + '。');
  if (round.budget?.reusedTokens > 0) {
    lines.push('');
    lines.push('其中 ' + round.budget.reusedTokens + ' Token 来自分叉复用的前序节点，本轮未重新消耗。');
  }
  lines.push('');

  lines.push('## 8 失败与截断');
  lines.push('');
  const failed = nodes.filter((run) => run.status === NODE_STATUS.FAILED);
  if (failed.length === 0 && !round.budget?.truncated) {
    lines.push('无失败节点，未触发预算截断。');
  } else {
    for (const run of failed) lines.push('- ' + run.nodeId + ' 失败：' + (run.failure?.message ?? '未知原因'));
    if (round.budget?.truncated) lines.push('- ' + LABELS.truncated);
  }
  lines.push('');

  lines.push('## 9 复现说明');
  lines.push('');
  lines.push('本报告由轨迹快照生成，图表与四个比率均可从回放缓存重算，不需要重新请求模型。');
  if (options.replayPath) lines.push('');
  if (options.replayPath) lines.push('回放缓存：`' + options.replayPath + '`');
  lines.push('');
  return lines.join('\n');
}
