import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { createArtifacts } from './store.js';

/**
 * Node 侧 HostPort 实现：工作区下的 .game-sim 为产物根目录。
 * 引擎只认这个对象，不直接接触 node:fs。
 */
export function createHostPort(options = {}) {
  const workspace = options.workspace ?? process.cwd();
  const root = join(workspace, '.game-sim');
  const artifacts = createArtifacts({ root });
  return {
    workspace,
    root,
    now: options.now ?? (() => Date.now()),
    log: options.log ?? ((line) => process.stdout.write(line + String.fromCharCode(10))),
    artifacts,
    ...(options.llm ? { llm: options.llm } : {}),
    nextRunId(scenario) {
      const stamp = new Date(this.now()).toISOString().replace(/[:.]/g, '-');
      // 自动骨架的 id 形如 auto:aa-cost，冒号不能进目录名。
      const slug = String(scenario.id).replace(/[^A-Za-z0-9._-]+/g, '-');
      return stamp + '-' + slug + '-' + randomBytes(2).toString('hex');
    },
  };
}