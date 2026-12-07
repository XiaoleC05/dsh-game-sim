async function request(path, options) {
  const response = await fetch(path, options);
  const payload = await response.json().catch(() => ({ ok: false, message: '响应不是 JSON' }));
  if (!response.ok) throw new Error(payload.message ?? '请求失败：' + response.status);
  return payload;
}

export const health = () => request('/api/health');
export const listRuns = () => request('/api/runs');
export const listScenarios = () => request('/api/scenarios');
export const getRun = (runId) => request('/api/runs/' + encodeURIComponent(runId));
export const startRun = (body) => request('/api/runs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
export const intervene = (runId, action) =>
  request('/api/runs/' + encodeURIComponent(runId) + '/intervene', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(action),
  });
export const streamUrl = (runId) => '/api/runs/' + encodeURIComponent(runId) + '/stream';
