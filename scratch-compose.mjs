import { Context } from 'file:///C:/Users/71408/AppData/Local/Programs/DeepSeek Harness/resources/app/dsh/node_modules/@deepseek-ai/cordis/lib/index.js';
import { ClientModuleRegistry } from 'file:///C:/Users/71408/AppData/Local/Programs/DeepSeek Harness/resources/app/dsh/node_modules/@deepseek-ai/dsh-client-modules/lib/index.js';

const names = ['@local/dsh-game-sim', '@deepseek-ai/dsh-client-ui-sidebar', '@deepseek-ai/dsh-client-ui-layout'];
const app = new Context();
app.provide('loader', { entries: () => names.map((name) => ({ options: { name } })) });
try {
  const registry = new ClientModuleRegistry(app.extend({}));
  const graph = registry.graph();
  console.log('KEYS', Object.keys(graph).join(','));
  console.log('ENTRIES', JSON.stringify(graph.entries).slice(0, 500));
  console.log('HAS', JSON.stringify(graph.entries).includes('dsh-game-sim'));
} catch (error) {
  console.log('THROW', (error && error.message ? error.message : String(error)).slice(0, 800));
}
