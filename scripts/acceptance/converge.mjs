import { createScenario, solve, settle, bestResponse, validateScenario, AUTO_OPTIONS } from '../../src/kernel/index.js';
import { makeRng } from '../../src/kernel/rng.js';

const COMBOS = 20;
const SCENARIOS = ['architecture', 'procurement', 'governance', 'everyday', 'devteam', ...AUTO_OPTIONS.map((item) => item.id)];

function isPureNE(scenario, profile) {
  const { utilities } = settle(scenario, profile);
  for (const agent of scenario.agents) {
    const response = bestResponse(scenario, { lastStrategies: profile }, agent.id, 17);
    if (response.expectedUtility - utilities[agent.id] > 1e-9) return false;
  }
  return true;
}

function randomParams(id, rng) {
  if (id === 'architecture') {
    return {
      deadline: Number(rng().toFixed(3)),
      opsMaturity: Number(rng().toFixed(3)),
      securityReq: Number(rng().toFixed(3)),
      legacy: Number(rng().toFixed(3)),
      teamSize: 3 + Math.floor(rng() * 3),
    };
  }
  if (id === 'procurement') {
    return { deadline: Number(rng().toFixed(3)), extraSuppliers: Math.floor(rng() * 2) };
  }
  if (id === 'everyday') {
    return {
      roommates: 3 + Math.floor(rng() * 3),
      mess: Number(rng().toFixed(3)),
      fairnessWeight: Number(rng().toFixed(3)),
      privateWeight: Number(rng().toFixed(3)),
    };
  }
  if (id.startsWith('auto:')) return {};
  if (id === 'devteam') {
    return {
      teamSize: 3 + Math.floor(rng() * 3),
      debt: Number(rng().toFixed(3)),
      deadline: Number(rng().toFixed(3)),
      reviewStrict: Number(rng().toFixed(3)),
    };
  }
  return {
    agents: 4 + Math.floor(rng() * 3),
    subsidy: Number(rng().toFixed(3)),
    bonus: 20 + Math.floor(rng() * 100),
    sanction: 5 + Math.floor(rng() * 60),
    thresholdRatio: [0.5, 0.75, 1][Math.floor(rng() * 3)],
  };
}

const overall = { runs: 0, valid: 0, converged: 0, ne: 0, maxRounds: 0, maxRoundsHit: 0 };
const rows = [];

for (const id of SCENARIOS) {
  const rng = makeRng(1000 + SCENARIOS.indexOf(id) * 137);
  const stats = { runs: 0, converged: 0, ne: 0, rounds: 0, reasons: {}, worstRounds: 0 };
  for (let i = 0; i < COMBOS; i++) {
    const params = randomParams(id, rng);
    const seed = Math.floor(rng() * 1e9);
    const scenario = createScenario(id, params, seed);
    const validation = validateScenario(scenario);
    if (!validation.ok) {
      console.log('校验失败', id, validation.errors);
      process.exitCode = 1;
      continue;
    }
    const result = solve(scenario, { seed });
    const last = result.rounds[result.rounds.length - 1];
    const ne = isPureNE(scenario, last.strategies);
    stats.runs++;
    stats.rounds += result.rounds.length;
    stats.worstRounds = Math.max(stats.worstRounds, result.rounds.length);
    if (result.converged) stats.converged++;
    if (ne) stats.ne++;
    stats.reasons[result.reason] = (stats.reasons[result.reason] ?? 0) + 1;
    overall.runs++;
    if (result.converged) overall.converged++;
    if (ne) overall.ne++;
    if (result.reason === 'maxRounds') overall.maxRoundsHit++;
  }
  rows.push({
    场景: id,
    局数: stats.runs,
    收敛: stats.converged,
    纯纳什: stats.ne,
    平均轮次: Number((stats.rounds / stats.runs).toFixed(2)),
    最长轮次: stats.worstRounds,
    终止原因: JSON.stringify(stats.reasons),
  });
}

// 确定性复核：同 seed 跑两次逐字节一致
const deterministic = (() => {
  const scenario = createScenario('procurement', {}, 42);
  const a = JSON.stringify(solve(scenario, { seed: 42 }));
  const b = JSON.stringify(solve(scenario, { seed: 42 }));
  return a === b;
})();

console.table(rows);
console.log('总览:', {
  局数: overall.runs,
  收敛: overall.converged,
  纯纳什: overall.ne,
  命中硬上限: overall.maxRoundsHit,
  确定性: deterministic,
});
const rate = ((overall.ne / overall.runs) * 100).toFixed(1);
console.log('验收判据：收敛率 ' + ((overall.converged / overall.runs) * 100).toFixed(1) + '%，纳什达成率 ' + rate + '%，硬上限命中 ' + overall.maxRoundsHit + ' 次');
if (overall.converged !== overall.runs || !deterministic) {
  console.error('未达标');
  process.exitCode = 1;
}