/**
 * 三类差异对比。
 * - 相邻演进：按实际执行顺序，节点与上一个已执行节点比；跳过的节点不插入比较
 * - 首尾演进：M1 核心方案 vs 最终方案
 * - 任意交叉：用户勾两个节点，未执行的节点也可选中并标注
 * 用词级 LCS，最长 4000 字符；超长退化为段落级比较，避免面板卡住。
 */
const MAX_TOKENS = 4000;

function tokenize(text) {
  const source = String(text ?? '').replace(/\r\n/g, '\n').trim();
  if (!source) return [];
  if (source.length > MAX_TOKENS * 2) {
    return source.split(/\n{2,}/).map((line) => line.trim()).filter(Boolean);
  }
  // 中文按字，英文与数字按词，标点单独成块 —— 差异更细，报告可读性更好。
  const rows = source.match(/[\u3400-\u9fff]|[A-Za-z0-9_.-]+|[^\s\u3400-\u9fffA-Za-z0-9]/g);
  return rows ?? [];
}

/** 标准 LCS 差分，返回 ops: [{type:'same'|'add'|'del', text}]。 */
export function wordDiff(before, after) {
  const a = tokenize(before);
  const b = tokenize(after);
  if (a.length === 0 && b.length === 0) return { ops: [], stats: { added: 0, removed: 0, kept: 0, ratio: 0 } };
  if (a.length * b.length > 4_000_000) {
    return {
      ops: [
        ...a.map((text) => ({ type: 'del', text })),
        ...b.map((text) => ({ type: 'add', text })),
      ],
      stats: { added: b.length, removed: a.length, kept: 0, ratio: 1, degraded: true },
    };
  }
  const matrix = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      matrix[i][j] = a[i] === b[j] ? matrix[i + 1][j + 1] + 1 : Math.max(matrix[i + 1][j], matrix[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      ops.push({ type: 'same', text: a[i] });
      i += 1;
      j += 1;
    } else if (matrix[i + 1][j] >= matrix[i][j + 1]) {
      ops.push({ type: 'del', text: a[i] });
      i += 1;
    } else {
      ops.push({ type: 'add', text: b[j] });
      j += 1;
    }
  }
  while (i < a.length) {
    ops.push({ type: 'del', text: a[i] });
    i += 1;
  }
  while (j < b.length) {
    ops.push({ type: 'add', text: b[j] });
    j += 1;
  }
  const added = ops.filter((op) => op.type === 'add').length;
  const removed = ops.filter((op) => op.type === 'del').length;
  const kept = ops.length - added - removed;
  const total = added + removed + kept;
  return { ops, stats: { added, removed, kept, ratio: total === 0 ? 0 : Number(((added + removed) / total).toFixed(4)) } };
}

/** 把 ops 压成带上下文的可读片段，面板不必自己再切。 */
export function renderDiff(diff, options = {}) {
  const context = Number(options.context ?? 3);
  const rows = [];
  let buffer = [];
  let skipped = 0;
  const flush = () => {
    if (buffer.length === 0) return;
    rows.push(buffer.join(''));
    buffer = [];
  };
  for (let index = 0; index < diff.ops.length; index++) {
    const op = diff.ops[index];
    if (op.type === 'same' && context > 0) {
      // 保留 changed 前后各 N 个同文块，其余折叠成省略号
      const nearChange = diff.ops
        .slice(Math.max(0, index - context), index + context + 1)
        .some((item) => item.type !== 'same');
      if (!nearChange) {
        skipped += 1;
        continue;
      }
      if (skipped > 0) {
        buffer.push('…');
        skipped = 0;
      }
      buffer.push(op.text);
      continue;
    }
    if (skipped > 0) {
      buffer.push('…');
      skipped = 0;
    }
    buffer.push(op.type === 'add' ? '+{' + op.text + '}' : '-{' + op.text + '}');
    if (buffer.join('').length > 800) flush();
  }
  flush();
  return rows.join('\n');
}

function textOf(run) {
  if (!run) return '';
  const envelope = run.envelope;
  if (envelope && typeof envelope.body === 'string' && envelope.body.trim()) return envelope.body.trim();
  return String(run.cleaned ?? '').trim();
}

function label(run) {
  if (!run) return '未执行';
  return run.nodeId + (run.role ? '（' + run.role + '）' : '') + ' [' + run.status + ']';
}

/**
 * @param {object} round 轨迹快照
 * @returns {{ adjacent: object[], headTail: object, crossAvailable: string[] }}
 */
export function buildDiffs(round) {
  const nodes = Array.isArray(round?.nodes) ? round.nodes : [];
  const executed = nodes
    .filter((run) => ['pass', 'disagree'].includes(run.status))
    .sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0));
  const adjacent = [];
  for (let index = 1; index < executed.length; index++) {
    const before = executed[index - 1];
    const after = executed[index];
    const diff = wordDiff(textOf(before), textOf(after));
    adjacent.push({
      from: before.nodeId,
      to: after.nodeId,
      fromLabel: label(before),
      toLabel: label(after),
      stats: diff.stats,
      preview: renderDiff(diff),
      ops: diff.stats.ratio > 0 ? diff.ops.slice(0, 400) : [],
    });
  }
  const proposer = executed.find((run) => run.role === 'proposer') ?? nodes.find((run) => run.role === 'proposer');
  const finalText = round?.final?.body ?? '';
  const headDiff = wordDiff(textOf(proposer), finalText);
  return {
    adjacent,
    headTail: {
      from: proposer ? proposer.nodeId : 'M1',
      to: round?.final?.judgeNodeId ?? 'final',
      fromLabel: label(proposer),
      toLabel: round?.final?.source ? '最终方案（' + round.final.source + '）' : '最终方案',
      stats: headDiff.stats,
      preview: renderDiff(headDiff),
      ops: headDiff.stats.ratio > 0 ? headDiff.ops.slice(0, 400) : [],
    },
    /** 可被勾选做交叉对比的节点：未执行的也在列，但会标注。 */
    crossAvailable: nodes.map((run) => ({
      nodeId: run.nodeId,
      status: run.status,
      executed: ['pass', 'disagree'].includes(run.status),
      label: label(run),
    })),
    skipped: nodes.filter((run) => run.status === 'skipped').map((run) => run.nodeId),
  };
}

/** 任意两节点交叉对比。nodeId 不存在时返回 null，由调用方回 400。 */
export function crossDiff(round, fromNodeId, toNodeId) {
  const nodes = Array.isArray(round?.nodes) ? round.nodes : [];
  const from = nodes.find((run) => run.nodeId === fromNodeId);
  const to = nodes.find((run) => run.nodeId === toNodeId);
  if (!from || !to) return null;
  const diff = wordDiff(textOf(from), textOf(to));
  return {
    from: from.nodeId,
    to: to.nodeId,
    fromLabel: label(from),
    toLabel: label(to),
    fromExecuted: ['pass', 'disagree'].includes(from.status),
    toExecuted: ['pass', 'disagree'].includes(to.status),
    note:
      from.status === 'skipped' || to.status === 'skipped'
        ? '该节点未执行（早停跳过），对比结果仅代表未执行节点的空缺'
        : null,
    stats: diff.stats,
    preview: renderDiff(diff),
    ops: diff.stats.ratio > 0 ? diff.ops.slice(0, 400) : [],
  };
}
