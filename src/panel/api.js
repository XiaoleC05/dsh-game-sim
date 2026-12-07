// 同源嵌进 DSH 时前缀是 /gamesim（页面在 /gamesim/panel），独立运行时是空串。
function basePath() {
  if (typeof location === 'undefined') return '';
  let path = location.pathname.replace(/\/+$/, '');
  if (path.endsWith('/panel')) path = path.slice(0, -'/panel'.length);
  return path;
}

const BASE = basePath();
const url = (path) => BASE + path;

async function request(path, options) {
  const response = await fetch(path, options);
  const payload = await response.json().catch(() => ({ ok: false, message: '响应不是 JSON' }));
  if (!response.ok) throw new Error(payload.message ?? '请求失败：' + response.status);
  return payload;
}

export const health = () => request(url('/api/health'));
export const listRuns = () => request(url('/api/runs'));
export const listScenarios = () => request(url('/api/scenarios'));
export const getRun = (runId) => request(url('/api/runs/') + encodeURIComponent(runId));
export const startRun = (body) => request(url('/api/runs'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
export const intervene = (runId, action) =>
  request(url('/api/runs/') + encodeURIComponent(runId) + '/intervene', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(action),
  });
export const eventsUrl = (runId, after) => url('/api/runs/') + encodeURIComponent(runId) + '/events?after=' + after;
export const streamUrl = (runId) => url('/api/runs/') + encodeURIComponent(runId) + '/stream';
