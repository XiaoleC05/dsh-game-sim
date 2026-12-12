/**
 * 信封解析：status + issues + 正文。
 * 判定顺序固定：先当 JSON 解析，再找平衡花括号，最后才用显式标记兜底。
 * 正文里随便出现 "PASS" 不算数 —— 拿不到显式 status 就返回 ok:false，交给重试。
 */
import { VERDICT } from '../shared/constants.js';
import { preclean } from './clean.js';

const STATUS_KEYS = ['status', 'verdict', 'decision', 'result'];
const ISSUE_KEYS = ['issues', 'objections', 'concerns', 'risks', 'problems'];
const BODY_KEYS = ['body', 'content', 'text', 'answer', 'plan', 'final', 'report'];
const ACTION_KEYS = ['action', 'next', 'nextAction'];

const ALIASES = new Map([
  ['pass', VERDICT.PASS],
  ['agree', VERDICT.PASS],
  ['approve', VERDICT.PASS],
  ['approved', VERDICT.PASS],
  ['通过', VERDICT.PASS],
  ['同意', VERDICT.PASS],
  ['disagree', VERDICT.DISAGREE],
  ['disagreed', VERDICT.DISAGREE],
  ['reject', VERDICT.DISAGREE],
  ['objection', VERDICT.DISAGREE],
  ['不同意', VERDICT.DISAGREE],
  ['反对', VERDICT.DISAGREE],
  ['有异议', VERDICT.DISAGREE],
]);

function normalizeStatus(value) {
  if (typeof value !== 'string') return null;
  const key = value.trim().toLowerCase().replace(/[\s_"'。.]/g, '');
  if (!key) return null;
  return ALIASES.get(key) ?? null;
}

function firstKey(object, keys) {
  for (const key of keys) {
    if (object && Object.prototype.hasOwnProperty.call(object, key)) {
      const value = object[key];
      if (value !== undefined && value !== null) return value;
    }
  }
  return undefined;
}

function toIssue(item) {
  if (typeof item === 'string') {
    const text = item.trim();
    return text ? { target: text, suggestion: '' } : null;
  }
  if (!item || typeof item !== 'object') return null;
  const target = String(
    item.target ?? item.point ?? item.against ?? item.issue ?? item.risk ?? item.title ?? item.detail ?? '',
  ).trim();
  const suggestion = String(item.suggestion ?? item.advice ?? item.fix ?? item.change ?? item.remedy ?? '').trim();
  if (!target && !suggestion) return null;
  return { target: (target || suggestion).slice(0, 1200), suggestion: suggestion.slice(0, 1200) };
}

function normalizeIssues(value) {
  const rows = Array.isArray(value) ? value : value ? [value] : [];
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    const issue = toIssue(row);
    if (!issue) continue;
    const key = issue.target + '||' + issue.suggestion;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(issue);
    if (out.length >= 12) break;
  }
  return out;
}

function normalizeAction(value) {
  if (typeof value !== 'string') return null;
  const key = value.trim().toLowerCase();
  if (['rerun', 'retry', 'redo', '打回', '重跑'].includes(key)) return 'rerun';
  if (['final', 'done', 'finalize', '定稿', '结束'].includes(key)) return 'final';
  return null;
}

/** 扫描所有平衡的 {...} 片段，按出现顺序返回可解析对象。 */
function balancedJsonObjects(text) {
  const found = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  let quote = '';
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === quote) inString = false;
      continue;
    }
    if (char === '"' || char === "'") {
      inString = true;
      quote = char;
      continue;
    }
    if (char === '{') {
      if (depth === 0) start = index;
      depth += 1;
      continue;
    }
    if (char === '}') {
      if (depth === 0) continue;
      depth -= 1;
      if (depth === 0 && start >= 0) {
        const slice = text.slice(start, index + 1);
        try {
          found.push(JSON.parse(slice));
        } catch {
          // 不是合法 JSON 就当没找到
        }
        start = -1;
      }
    }
  }
  return found;
}

function envelopeFromObject(object, fallbackBody) {
  if (!object || typeof object !== 'object') return null;
  const status = normalizeStatus(firstKey(object, STATUS_KEYS));
  if (!status) return null;
  const issues = normalizeIssues(firstKey(object, ISSUE_KEYS));
  const bodyRaw = firstKey(object, BODY_KEYS);
  const body = typeof bodyRaw === 'string' && bodyRaw.trim() ? bodyRaw.trim() : fallbackBody;
  const action = normalizeAction(firstKey(object, ACTION_KEYS));
  // core 只在 M1 用：可单独摘出的核心方案；缺失时引擎回落到 body。
  const coreRaw = object.core ?? object.core_plan ?? object.summary;
  const core = typeof coreRaw === 'string' && coreRaw.trim() ? coreRaw.trim() : null;
  return { status, issues, body: String(body ?? '').trim(), action, core };
}

/** 显式标记兜底：必须写成 status: PASS 这种形式，正文随口提到不算。 */
function envelopeFromMarkers(text) {
  const statusMatch = /(?:^|[\s{,"'])(?:status|verdict|结论|判定)\s*[:：]\s*["'`]?\s*(PASS|DISAGREE|Agree|Approve|Disagree|Reject)\b/i.exec(text);
  if (!statusMatch) return null;
  const status = normalizeStatus(statusMatch[1]);
  if (!status) return null;
  const issues = [];
  const issueBlock = /(?:issues|异议|问题|风险)\s*[:：]\s*\n([\s\S]*?)(?:\n\s*(?:body|正文|结论)\s*[:：]|\n\n\n|$)/i.exec(text);
  if (issueBlock) {
    for (const line of issueBlock[1].split('\n')) {
      const item = line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim();
      if (item) issues.push({ target: item.slice(0, 600), suggestion: '' });
    }
  }
  const body = text.replace(statusMatch[0], '').trim();
  return { status, issues, body, action: null };
}

/**
 * @param {string} raw
 * @returns {{ ok: boolean, envelope: object|null, cleaned: string, reason: string, strategy: string, steps: string[] }}
 */
export function parseEnvelope(raw) {
  const cleaned = preclean(raw);
  const text = cleaned.text;
  const steps = cleaned.steps;

  if (!text) return { ok: false, envelope: null, cleaned: text, reason: 'empty', strategy: 'none', steps };

  const direct = (() => {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  })();
  if (direct) {
    const envelope = envelopeFromObject(direct, '');
    if (envelope) return { ok: true, envelope, cleaned: text, reason: null, strategy: 'json', steps: [...steps, 'json:direct'] };
    return { ok: false, envelope: null, cleaned: text, reason: 'status-missing', strategy: 'json', steps };
  }

  const objects = balancedJsonObjects(text);
  for (const object of objects) {
    const envelope = envelopeFromObject(object, '');
    if (envelope) return { ok: true, envelope, cleaned: text, reason: null, strategy: 'json-embedded', steps: [...steps, 'json:embedded'] };
  }

  const markers = envelopeFromMarkers(text);
  if (markers) return { ok: true, envelope: markers, cleaned: text, reason: null, strategy: 'markers', steps: [...steps, 'markers'] };

  return { ok: false, envelope: null, cleaned: text, reason: 'no-envelope', strategy: 'none', steps };
}

/** 报告与面板都要展示的正文字段：JSON 时取 body，文本时就是清洗后的全文。 */
export function envelopeBody(envelope, cleaned) {
  if (envelope && typeof envelope.body === 'string' && envelope.body.trim()) return envelope.body.trim();
  return String(cleaned ?? '').trim();
}
