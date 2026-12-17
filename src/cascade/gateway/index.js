/**
 * 网关对外出口。上层只认 createGateway() 与 pickPort()，不直接碰传输细节。
 */
export { createGateway, classifyError } from './client.js';
export { createBudget } from './budget.js';
export { parseEnvelope, envelopeBody } from './envelope.js';
export { preclean, stripThinking, stripFences, estimateTokens, tokensFromUsage } from './clean.js';
export { createDshPort, createRelayPort, createAnthropicPort, createSimPort, pickPort, channelError, CHANNEL_MODES } from './ports.js';
