/** One body-level tooltip for HTML, SVG, focus and touch triggers. */
export function installTitleTooltips() {
  if (!document.body || document.body.dataset.cascadeTitleTips === '1') return;
  document.body.dataset.cascadeTitleTips = '1';
  const bubble = document.createElement('span');
  bubble.className = 'cascade-title-tip';
  bubble.id = 'cascade-title-tip';
  bubble.setAttribute('role', 'tooltip');
  bubble.hidden = true;
  document.body.append(bubble);

  let active = null;
  let timer;
  let leaveTimer;
  function hide() {
    clearTimeout(timer);
    clearTimeout(leaveTimer);
    if (active) {
      if (active.aria) active.node.setAttribute('aria-describedby', active.aria);
      else active.node.removeAttribute('aria-describedby');
      active = null;
    }
    bubble.hidden = true;
  }
  function pick(target) {
    return target?.closest?.('[data-tooltip], [title]');
  }
  function place(node) {
    const { left, right, top, bottom } = node.getBoundingClientRect();
    const { width, height } = bubble.getBoundingClientRect();
    const margin = 12;
    const x = (left + right - width) / 2;
    const above = top - margin - height;
    const below = bottom + margin;
    const y = above >= margin ? above : below + height <= innerHeight - margin ? below : above;
    bubble.style.left = Math.max(margin, Math.min(x, innerWidth - width - margin)) + 'px';
    bubble.style.top = Math.max(margin, Math.min(y, innerHeight - height - margin)) + 'px';
  }
  function scheduleHide() {
    clearTimeout(leaveTimer);
    leaveTimer = setTimeout(hide, 150);
  }
  function show(node, delay = 0) {
    if (!node) return;
    if (active?.node === node) { clearTimeout(leaveTimer); return; }
    const label = node.getAttribute('data-tooltip') ?? node.getAttribute('title');
    if (!label) return;
    hide();
    if (node.hasAttribute('title')) {
      node.setAttribute('data-tooltip', label);
      node.removeAttribute('title');
    }
    const aria = node.getAttribute('aria-describedby');
    active = { node, aria };
    timer = setTimeout(() => {
      if (!node.isConnected) return hide();
      bubble.textContent = label;
      bubble.hidden = false;
      node.setAttribute('aria-describedby', [aria, bubble.id].filter(Boolean).join(' '));
      place(node);
    }, delay);
  }

  document.addEventListener('pointerover', (event) => {
    if (event.pointerType !== 'touch' && matchMedia('(any-hover: hover)').matches) show(pick(event.target), 250);
  });
  document.addEventListener('pointerout', (event) => {
    if (active?.node.contains(event.target) && !active.node.contains(event.relatedTarget) && !bubble.contains(event.relatedTarget)) scheduleHide();
  });
  bubble.addEventListener('pointerenter', () => clearTimeout(leaveTimer));
  bubble.addEventListener('pointerleave', (event) => { if (!active?.node.contains(event.relatedTarget)) scheduleHide(); });
  document.addEventListener('focusin', (event) => {
    if (event.target.matches?.(':focus-visible')) show(pick(event.target));
  });
  document.addEventListener('focusout', (event) => {
    if (active?.node.contains(event.target)) hide();
  });
  document.addEventListener('pointerdown', (event) => {
    if (bubble.contains(event.target)) return;
    const anchor = pick(event.target);
    if (event.pointerType === 'touch' && anchor && active?.node !== anchor) show(anchor);
    else hide();
  }, true);
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') hide(); }, true);
  window.addEventListener('scroll', (event) => {
    if (bubble.contains(event.target)) return;
    if (active?.node.matches(':focus-visible')) {
      if (!bubble.hidden) place(active.node);
    } else hide();
  }, true);
  window.addEventListener('resize', hide);
  window.addEventListener('hashchange', hide);
  window.addEventListener('cascade:dismiss-overlays', hide);
}
