/** The same host properties used by the outer shell; absent values use native system colors. */
export const PANEL_MESSAGE = 'dsh-game-sim:panel';
export function installPanelBridge() {
  if (window.parent === window || location.origin === 'null') return () => false;
  let hostToast = false;
  window.addEventListener('message', (event) => {
    const data = event.data;
    if (event.source !== window.parent || event.origin !== location.origin ||
        data?.channel !== PANEL_MESSAGE) return;
    if (data.type === 'dismiss') {
      window.dispatchEvent(new Event('cascade:dismiss-overlays'));
      const dialog = document.querySelector('dialog.confirm-box[open]');
      dialog?.dispatchEvent(new Event('cancel', { cancelable: true }));
      return;
    }
    if (data.type !== 'theme') return;
    document.documentElement.style.colorScheme = data.scheme === 'dark' ? 'dark' : 'light';
    for (const [key, value] of Object.entries(data.tokens ?? {})) {
      if (/^--(?:dsw-[a-z-]+|ds-font-family-code)$/.test(key) && typeof value === 'string') {
        document.documentElement.style.setProperty(key, value);
      }
    }
    hostToast = data.toast === true;
  });
  window.parent.postMessage({ channel: PANEL_MESSAGE, type: 'ready' }, location.origin);
  return (text, success) => {
    if (!hostToast) return false;
    window.parent.postMessage({ channel: PANEL_MESSAGE, type: 'notice', text, success }, location.origin);
    return true;
  };
}
