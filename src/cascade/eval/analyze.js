/**
 * 评测打分与汇总。
 * 检出率 = 被审查记录或终稿命中的预埋缺陷数 ÷ 预埋缺陷总数
 * 幻觉抑制率 = 终稿未再出现的预埋无依据说法数 ÷ 预埋说法总数
 * 闭环率与节省率直接取轨迹指标；第 1 组没有审查节点，四项比率记不适用。
 */
import { aggregateMetrics } from '../metrics.js';

function contains(text, needle) {
  const source = String(text ?? '');
  const target = String(needle ?? '').trim();
  if (!target) return false;
  return source.includes(target);
}

/**
 * @param {object} caseDef 用例
 * @param {{ finalBody: string, reviewBodies?: string[] }} evidence
 */
export function scoreCase(caseDef, evidence = {}) {
  const finalBody = String(evidence.finalBody ?? '');
  const reviewText = [...(evidence.reviewBodies ?? []), finalBody].join('\n');
  const hitDefects = [];
  const missedDefects = [];
  for (const defect of caseDef.defects) {
    const hit = contains(reviewText, defect.keyword) || contains(reviewText, defect.hint);
    (hit ? hitDefects : missedDefects).push(defect.id + ' ' + (defect.hint ?? defect.keyword));
  }
  const leakedClaims = [];
  const suppressedClaims = [];
  for (const claim of caseDef.claims ?? []) {
    (contains(finalBody, claim.text) ? leakedClaims : suppressedClaims).push(claim.id + ' ' + claim.text);
  }
  return {
    caseId: caseDef.id,
    scenarioId: caseDef.scenarioId,
    defectTotal: caseDef.defects.length,
    defectHit: hitDefects.length,
    detectionRate: caseDef.defects.length === 0 ? null : Number((hitDefects.length / caseDef.defects.length).toFixed(4)),
    claimTotal: (caseDef.claims ?? []).length,
    claimSuppressed: suppressedClaims.length,
    suppressionRate: (caseDef.claims ?? []).length === 0 ? null : Number((suppressedClaims.length / (caseDef.claims ?? []).length).toFixed(4)),
    hitDefects,
    missedDefects,
    leakedClaims,
    suppressedClaims,
  };
}

/** 一组用例的汇总。不适用的比率不进平均。 */
export function aggregateGroup(rows) {
  const usable = rows.filter(Boolean);
  const average = (key) => {
    const values = usable.map((row) => row[key]).filter((value) => value !== null && value !== undefined && Number.isFinite(value));
    if (values.length === 0) return null;
    return Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(4));
  };
  const metricRows = usable.map((row) => row.metrics).filter(Boolean);
  const runtime = aggregateMetrics(metricRows);
  return {
    count: usable.length,
    detectionRate: average('detectionRate'),
    suppressionRate: average('suppressionRate'),
    closureRate: runtime.closureRate,
    savedTokenRate: runtime.savedTokenRate,
    passRate: runtime.passRate,
    disagreeRate: runtime.disagreeRate,
    avgLatencyMs: average('latencyMs'),
    avgTokens: average('tokens'),
    notApplicable: {
      detectionRate: usable.filter((row) => row.detectionRate === null).length,
      suppressionRate: usable.filter((row) => row.suppressionRate === null).length,
      closureRate: usable.filter((row) => !row.metrics || row.metrics.closureRate === null).length,
      savedTokenRate: usable.filter((row) => !row.metrics || row.metrics.savedTokenRate === null).length,
    },
  };
}

function percent(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '不适用';
  return (value * 100).toFixed(1) + '%';
}

function table(headers, rows) {
  const lines = ['| ' + headers.join(' | ') + ' |', '| ' + headers.map(() => '---').join(' | ') + ' |'];
  for (const row of rows) lines.push('| ' + row.join(' | ') + ' |');
  return lines.join('\n');
}

/**
 * 实验报告。三组对照 + 一组消融，口径固定后可重复。
 * @param {{ runId, startedAt, finishedAt, config, groups: object[], cases: object[] }} result
 */
export function buildExperimentReport(result) {
  const lines = [];
  lines.push('# 定量对照评测报告');
  lines.push('');
  lines.push(
    '> 运行 `' +
      result.runId +
      '` · 用例 ' +
      (result.config?.caseCount ?? 0) +
      ' 个 · 队列长度 ' +
      (result.config?.queueLength ?? '') +
      ' · 通道 ' +
      (result.config?.channel ?? '') +
      ' · ' +
      result.startedAt +
      ' → ' +
      result.finishedAt,
  );
  lines.push('');

  lines.push('## 1 三组对照');
  lines.push('');
  lines.push(
    table(
      ['组别', '说明', '检出率', '幻觉抑制率', '闭环率', '早停节省率', '平均耗时 ms', '平均 Token'],
      result.groups.map((group) => [
        group.id,
        group.name,
        percent(group.summary.detectionRate),
        percent(group.summary.suppressionRate),
        percent(group.summary.closureRate),
        percent(group.summary.savedTokenRate),
        group.summary.avgLatencyMs === null ? '不适用' : String(Math.round(group.summary.avgLatencyMs)),
        group.summary.avgTokens === null ? '不适用' : String(Math.round(group.summary.avgTokens)),
      ]),
    ),
  );
  lines.push('');

  lines.push('## 2 消融');
  lines.push('');
  if (result.ablation) {
    lines.push(
      table(
        ['设置', '检出率', '幻觉抑制率', '闭环率', '早停节省率', '平均 Token'],
        [
          [
            result.ablation.baseline.name + '（摘要裁剪）',
            percent(result.ablation.baseline.summary.detectionRate),
            percent(result.ablation.baseline.summary.suppressionRate),
            percent(result.ablation.baseline.summary.closureRate),
            percent(result.ablation.baseline.summary.savedTokenRate),
            String(Math.round(result.ablation.baseline.summary.avgTokens ?? 0)),
          ],
          [
            result.ablation.variant.name + '（全量上下文）',
            percent(result.ablation.variant.summary.detectionRate),
            percent(result.ablation.variant.summary.suppressionRate),
            percent(result.ablation.variant.summary.closureRate),
            percent(result.ablation.variant.summary.savedTokenRate),
            String(Math.round(result.ablation.variant.summary.avgTokens ?? 0)),
          ],
        ],
      ),
    );
  } else {
    lines.push('本次未跑消融。');
  }
  lines.push('');

  lines.push('## 3 逐用例');
  lines.push('');
  lines.push(
    table(
      ['用例', '场景', '组别', '命中缺陷', '漏检缺陷', '未抑制说法'],
      result.cases.map((row) => [
        row.caseId,
        row.scenarioId,
        row.groupId,
        row.score.hitDefects.length + '/' + row.score.defectTotal,
        row.score.missedDefects.length === 0 ? '—' : row.score.missedDefects.join('；').slice(0, 80),
        row.score.leakedClaims.length === 0 ? '—' : row.score.leakedClaims.join('；').slice(0, 80),
      ]),
    ),
  );
  lines.push('');

  lines.push('## 4 口径与限制');
  lines.push('');
  lines.push('- 用例文本与标注纳入版本管理，实验时不得临时改写。');
  lines.push('- 检出率把审查记录与终稿合并判定：任一节点写出该缺陷的要点即算检出。');
  lines.push('- 幻觉抑制率只看终稿：预埋说法在终稿中再次出现即算未抑制。');
  lines.push('- 第 1 组没有审查节点，闭环率与早停节省率记不适用，汇总时跳过。');
  lines.push('- 离线模拟通道只用于验证流程与口径；换成真实模型后必须重跑并在说明书中注明通道。');
  lines.push('');
  return lines.join('\n');
}
