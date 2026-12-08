import { createArchitecture } from './architecture.js';
import { createProcurement } from './procurement.js';
import { createGovernance } from './governance.js';
import { createEveryday } from './everyday.js';
import { createDevteam } from './devteam.js';

export const SCENARIO_FACTORIES = {
  architecture: createArchitecture,
  procurement: createProcurement,
  governance: createGovernance,
  everyday: createEveryday,
  devteam: createDevteam,
};

export const SCENARIO_IDS = Object.keys(SCENARIO_FACTORIES);

/** 统一入口：治理场景的私有类型需要 seed，其余场景忽略 seed。 */
export function createScenario(id, params = {}, seed = 1) {
  const factory = SCENARIO_FACTORIES[id];
  if (!factory) throw new Error('未知场景：' + String(id));
  return id === 'governance' ? factory(params, seed) : factory(params);
}
