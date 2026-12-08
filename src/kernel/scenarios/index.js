import { createArchitecture } from './architecture.js';
import { createProcurement } from './procurement.js';
import { createGovernance } from './governance.js';
import { createEveryday } from './everyday.js';
import { createDevteam } from './devteam.js';
import { createAuthored, isAutoId } from './authored.js';

export const SCENARIO_FACTORIES = {
  architecture: createArchitecture,
  procurement: createProcurement,
  governance: createGovernance,
  everyday: createEveryday,
  devteam: createDevteam,
};

export const SCENARIO_IDS = Object.keys(SCENARIO_FACTORIES);

/** 经典枚举之外的通用骨架也算合法场景。 */
export function isKnownScenarioId(id) {
  if (typeof id !== 'string') return false;
  if (Object.prototype.hasOwnProperty.call(SCENARIO_FACTORIES, id)) return true;
  if (!isAutoId(id)) return false;
  try {
    createAuthored(id);
    return true;
  } catch {
    return false;
  }
}

/** 统一入口：auto:<骨架> 走通用层，其余走经典枚举（治理场景额外吃 seed）。 */
export function createScenario(id, params = {}, seed = 1) {
  if (isAutoId(id)) return createAuthored(id, params);
  const factory = SCENARIO_FACTORIES[id];
  if (!factory) throw new Error('未知场景：' + String(id));
  return id === 'governance' ? factory(params, seed) : factory(params);
}

export { AUTO_OPTIONS, isAutoId, matchSkeleton } from './authored.js';
export { SKELETONS, DOMAIN_LABELS } from './games.js';
