/** Replace browser title bubbles with the DSH-style native tooltip for this panel's DOM. */
const CSS = `
.cascade-title-tip { display: inline-flex; align-items: safe center; gap: 8px; position: fixed; z-index: 1100; width: max-content; box-sizing: border-box; max-width: min(50vw, calc(100vw - 24px)); max-height: calc(100vh - 24px); overflow: auto; padding: 3px 7px; border-radius: var(--dsw-radius-sm, 6px); background: var(--dsw-alias-tooltip-bg, #1f2328); color: var(--dsw-alias-tooltip-label, #ffffff); font-size: 13px; line-height: 20px; white-space: pre-line; overflow-wrap: break-word; pointer-events: none; text-align: left; }
.cascade-title-tip[data-side='top'] { transform: translate(-50%, -100%); }
.cascade-title-tip[data-side='bottom'] { transform: translateX(-50%); }
.cascade-title-tip[data-side='left'] { transform: translate(-100%, -50%); }
.cascade-title-tip[data-side='right'] { transform: translateY(-50%); }
`

/** Install one delegated hover listener so all titled panel nodes get the native-style bubble. */
export function installTitleTooltips() {
  if (typeof document === 'undefined' || !document.body || document.body.dataset.cascadeTitleTips === '1') return;
  document.body.dataset.cascadeTitleTips = '1';
  const style = document.createElement('style');
  style.dataset.cascadeTitleTipStyle = '1';
  style.textContent = CSS;
  document.head.appendChild(style);
  const bubble = document.createElement('span');
  bubble.className = 'cascade-title-tip';
  bubble.setAttribute('role', 'tooltip');
  bubble.style.visibility = 'hidden';
  bubble.style.left = '0'; bubble.style.top = '0';
  bubble.hidden = true;
  document.body.appendChild(bubble);
  let active = null; let timer = 0;
  const hide = () => {
    if (timer) { clearTimeout(timer); timer = 0; }
    if (active) { const el = active.el; const text = active.text; if (el.isConnected && !el.hasAttribute('title')) el.setAttribute('title', text); active = null; }
    bubble.hidden = true; bubble.style.visibility = 'hidden';
  };
  const place = (el) => {
    const anchor = el.getBoundingClientRect(); const width = bubble.offsetWidth; const height = bubble.offsetHeight;
    const vw = window.innerWidth; const vh = window.innerHeight; const margin = 12;
    let side = 'top'; let top = anchor.top - 8 - height;
    if (top < margin) { side = 'bottom'; top = anchor.bottom + 8; }
    let center = (anchor.left + anchor.right) / 2;
    center = Math.max(margin + width / 2, Math.min(center, vw - margin - width / 2));
    bubble.dataset.side = side;
    bubble.style.left = side === 'top' ? center + 'px' : center + 'px';
    bubble.style.top = side === 'top' ? (top + height) + 'px' : top + 'px';
    bubble.style.visibility = 'visible'; bubble.hidden = false;
  };
  const show = () => {
    if (!active) return; bubble.textContent = active.text; bubble.hidden = false; place(active.el);
  };
  const pick = (target) => target && target.closest ? target.closest('[title]') : null;
  document.addEventListener('pointerover', (event) => {
    const el = pick(event.target);
    if (!el || el === active?.el) return;
    const text = el.getAttribute('title');
    if (!text) return;
    hide();
    el.removeAttribute('title');
    active = { el, text };
    timer = setTimeout(show, 250);
  });
  document.addEventListener('pointerout', (event) => {
    if (!active) return;
    if (event.relatedTarget && active.el.contains(event.relatedTarget)) return;
    hide();
  });
  document.addEventListener('pointerdown', hide, true);
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') hide(); }, true);
  window.addEventListener('scroll', hide, true);
  window.addEventListener('resize', hide);
}
