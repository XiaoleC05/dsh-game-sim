window.__ModuleLoader__.load({
  id: '@local/dsh-game-sim',
  chunk: 'client.styles.js',
  meta: () => ({ stylesheets: { 'collaboration.css': { text: () => `
/* Full-page rhythm follows Plugins. The host currently has no shared spacing or row type scale. */
.dsh-collab {
  --collab-inset: clamp(20px, 4vw, 48px);
  --collab-content: 960px;
  --collab-gap-section: 24px;
  --collab-gap-card: 16px;
  --collab-gap-control: 8px;
  --collab-gap-label: 4px;
  --collab-type-row: 13px/20px var(--dsw-font-family);
  --collab-type-section: 16px/24px var(--dsw-font-family);
  --collab-type-page: 20px/28px var(--dsw-font-family);
  box-sizing: border-box;
  container: dsh-collab / inline-size;
  height: 100%;
  min-width: 0;
  overflow-y: auto;
  padding: calc(var(--dsh-frame-top-clearance, 0px) + var(--collab-top-inset, 28px)) var(--collab-inset) 48px;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font: var(--collab-type-row);
  overflow-wrap: anywhere;
}
.dsh-collab__wrap { display: grid; gap: var(--collab-gap-section); max-width: var(--collab-content); margin-inline: auto; }
.dsh-collab__header, .dsh-collab__row { display: flex; align-items: center; gap: var(--collab-gap-control); flex-wrap: wrap; min-width: 0; }
.dsh-collab__header { justify-content: space-between; align-items: flex-start; }
.dsh-collab__heading, .dsh-collab__field, .dsh-collab__result { display: grid; gap: var(--collab-gap-label); min-width: 0; }
.dsh-collab__title, .dsh-collab__section-title { margin: 0; font: var(--collab-type-page); font-weight: 500; }
.dsh-collab__section-title { font: var(--collab-type-section); font-weight: 500; }
.dsh-collab__note, .dsh-collab__warn, .dsh-collab__error { margin: 0; color: var(--dsw-alias-label-secondary); }
.dsh-collab__warn { color: var(--dsw-alias-state-warn-label); }
.dsh-collab__error { color: var(--dsw-alias-state-error-primary); }
.dsh-collab__tabs {
  display: flex;
  flex-wrap: wrap;
  gap: var(--collab-gap-label) var(--collab-gap-control);
  border-bottom: 0.5px solid var(--dsw-alias-border-l3);
  padding-block-end: var(--collab-gap-control);
}
.dsh-collab__panel { min-width: 0; }
.dsh-collab__stack { display: grid; gap: var(--collab-gap-card); min-width: 0; }
.dsh-collab__card, .dsh-collab__result {
  display: grid;
  gap: var(--collab-gap-control);
  min-inline-size: 0;
  margin: 0;
  padding: var(--collab-gap-card);
  border: 0.5px solid var(--dsw-alias-settings-card-stroke);
  border-radius: var(--dsw-radius-xl);
  background: var(--dsw-alias-settings-card-fill);
}
.dsh-collab__result { border-radius: var(--dsw-radius-lg); background: var(--dsw-alias-bg-layer-1); }
.dsh-collab__legend { padding-inline: var(--collab-gap-label); font-weight: 500; }
.dsh-collab__button, .dsh-collab__tab, .dsh-collab__select, .dsh-collab__textarea {
  box-sizing: border-box;
  min-height: 36px;
  min-width: 0;
  max-width: 100%;
  padding: var(--collab-gap-label) var(--collab-gap-control);
  border: 0.5px solid var(--dsw-alias-border-l4);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font: inherit;
}
.dsh-collab__button, .dsh-collab__tab { cursor: pointer; font-weight: 500; }
.dsh-collab__tab { border-color: transparent; background: transparent; color: var(--dsw-alias-label-secondary); }
.dsh-collab__tab[aria-selected='true'] { background: var(--dsw-alias-appearance-selected-fill); color: var(--dsw-alias-label-primary); }
.dsh-collab__button--primary {
  border-color: transparent;
  background: var(--dsw-alias-button-primary-fill);
  color: var(--dsw-alias-label-primary-foreground);
}
@media (hover: hover) {
  .dsh-collab__button:not(:disabled):hover, .dsh-collab__tab:not(:disabled):hover { background: var(--dsw-alias-interactive-bg-hover); }
  .dsh-collab__tab[aria-selected='true']:hover { background: var(--dsw-alias-button-ghost-active-hover); }
  .dsh-collab__button--primary:not(:disabled):hover { background: var(--dsw-alias-button-primary-hover); }
  .dsh-collab__select:not(:disabled):hover, .dsh-collab__textarea:not(:disabled):hover { border-color: var(--dsw-alias-border-selected); }
}
.dsh-collab__button:not(:disabled):active, .dsh-collab__tab:active { background: var(--dsw-alias-interactive-bg-active); }
.dsh-collab__button--primary:not(:disabled):active { background: var(--dsw-alias-button-primary-hover); }
.dsh-collab__button:disabled, .dsh-collab__select:disabled, .dsh-collab__textarea:disabled { cursor: default; opacity: 0.6; }
.dsh-collab :is(button, input, select, textarea, iframe):focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 2px;
}
.dsh-collab__select { width: 100%; text-overflow: ellipsis; }
.dsh-collab__textarea { padding-block: var(--collab-gap-control); resize: vertical; width: 100%; }
.dsh-collab__models {
  display: grid;
  gap: var(--collab-gap-control);
  min-width: 0;
  max-height: min(40dvh, 24rem);
  overflow: auto;
  padding: var(--collab-gap-label);
  scrollbar-width: thin;
}
.dsh-collab__model { display: flex; align-items: center; gap: var(--collab-gap-control); min-width: 0; max-width: 100%; }
.dsh-collab__model .dsh-collab__select { width: auto; }
.dsh-collab__model input { flex: none; margin: 0; accent-color: var(--dsw-alias-state-business-primary); }
.dsh-collab__order { flex: none; min-width: 2ch; font-weight: 500; color: var(--dsw-alias-state-business-primary); }
.dsh-collab__pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; }
.dsh-collab__result strong { font-weight: 500; }
:where([data-platform='darwin']) .dsh-collab { --collab-top-inset: var(--collab-gap-card); }
.dsh-collab__frame { border: 0; display: block; width: 100%; height: 100%; min-height: 0; }
.dsh-collab[data-panel-frame] { display: flex; flex-direction: column; overflow: hidden; padding-bottom: var(--collab-gap-card); }
.dsh-collab[data-panel-frame] .dsh-collab__wrap { display: flex; flex: 1; flex-direction: column; width: 100%; min-height: 0; }
.dsh-collab[data-panel-frame] .dsh-collab__panel { flex: 1; min-height: 0; }
.dsh-collab[data-panel-frame] .dsh-collab__wrap > :is(header, nav) { flex: none; }
.dsh-collab [role='tabpanel']:focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 2px;
}
.dsh-collab__model > label { flex: 1 1 16rem; align-items: flex-start; }
.dsh-collab__model > label input { margin-block-start: var(--collab-gap-label); }
.dsh-collab__model-label { min-width: 0; overflow-wrap: anywhere; }
.dsh-collab__session-row { align-items: end; }
.dsh-collab__session-row > .dsh-collab__field { flex: 1 1 16rem; }
@media (max-height: 560px) {
  .dsh-collab[data-panel-frame] { display: block; overflow-y: auto; }
  .dsh-collab[data-panel-frame] .dsh-collab__panel { min-height: 55dvh; }
  .dsh-collab__frame { height: 55dvh; }
}
@container dsh-collab (max-width: 420px) {
  .dsh-collab__wrap { gap: var(--collab-gap-card); }
  .dsh-collab__tabs { gap: var(--collab-gap-label); }
}
.dsh-collab__panel-message, .dsh-collab__loading {
  display: grid;
  min-height: 12rem;
  place-content: center;
  justify-items: center;
  gap: var(--collab-gap-control);
  padding: var(--collab-gap-card);
}
.dsh-collab__loading span {
  width: 20px;
  height: 20px;
  border: 2px solid var(--dsw-alias-border-l3);
  border-top-color: var(--dsw-alias-state-business-primary);
  border-radius: 50%;
  corner-shape: round;
  animation: dsh-collab-spin 0.8s linear infinite;
}
@keyframes dsh-collab-spin { to { transform: rotate(1turn); } }
@media (prefers-reduced-motion: reduce) { .dsh-collab__loading span { animation: none; } }
.dsh-collab__skeleton { display: grid; gap: var(--collab-gap-control); }
.dsh-collab__skeleton span { height: 20px; border-radius: var(--dsw-radius-xs); background: var(--dsw-alias-bg-skeleton); }
.dsh-collab__skeleton span:nth-child(2) { width: 75%; }
.dsh-collab__skeleton span:nth-child(3) { width: 50%; }
.dsh-collab__select[aria-invalid='true'] { border-color: var(--dsw-alias-state-error-primary); }
@media (pointer: coarse) {
  .dsh-collab__select, .dsh-collab__textarea { font: var(--collab-type-section); }
}
` } } }),
  factory() { return {}; },
});
