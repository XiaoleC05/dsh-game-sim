/**
 * 评测模块出口。
 */
export { EVAL_CASES, CASE_IDS, getCase, casesByScenario, toAnnotations } from './cases.js';
export { scoreCase, aggregateGroup, buildExperimentReport } from './analyze.js';
export { createEvalHarness, EVAL_GROUPS, ABLATION_VARIANT } from './harness.js';
