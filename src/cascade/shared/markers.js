/**
 * 提示里的结构标记。路由器和离线模拟通道都按这些标记切分材料，
 * 改标记要同时改 router.js 与 gateway/ports.js。
 */
export const MARK = Object.freeze({
  ROLE: /^\[\[ROLE:(PROPOSER|REVIEW|JUDGE|SINGLE)\]\]$/m,
  QUESTION_OPEN: '[[QUESTION]]',
  QUESTION_CLOSE: '[[/QUESTION]]',
  PLAN_OPEN: '[[PLAN]]',
  PLAN_CLOSE: '[[/PLAN]]',
  DISPUTES_OPEN: '[[DISPUTES]]',
  DISPUTES_CLOSE: '[[/DISPUTES]]',
  SKILL_OPEN: '[[SKILL]]',
  SKILL_CLOSE: '[[/SKILL]]',
  CONTEXT_OPEN: '[[CONTEXT]]',
  CONTEXT_CLOSE: '[[/CONTEXT]]',
});

export function roleOfPrompt(prompt) {
  const hit = MARK.ROLE.exec(String(prompt ?? ''));
  if (!hit) return null;
  return hit[1].toLowerCase();
}

/** 取两个标记之间的内容；缺失时返回空串。 */
export function sliceBetween(text, open, close) {
  const source = String(text ?? '');
  const start = source.indexOf(open);
  if (start < 0) return '';
  const from = start + open.length;
  const end = source.indexOf(close, from);
  return (end < 0 ? source.slice(from) : source.slice(from, end)).trim();
}
