let tip = null;
let target = null;

const GAP = 8;
const MARGIN = 6;

function place() {
  const r = target.getBoundingClientRect();
  const w = tip.offsetWidth;
  const h = tip.offsetHeight;
  const left = Math.min(Math.max(MARGIN, r.left + r.width / 2 - w / 2), innerWidth - w - MARGIN);
  let top = r.top - h - GAP;
  if (top < MARGIN) top = Math.min(r.bottom + GAP, innerHeight - h - MARGIN);
  tip.style.left = `${Math.round(left)}px`;
  tip.style.top = `${Math.round(top)}px`;
}

function show(el) {
  const text = el.dataset.tip;
  if (!text) return hide();
  target = el;
  tip.textContent = text;
  tip.hidden = false;
  place();
}

function hide() {
  target = null;
  if (tip) tip.hidden = true;
}

/** One shared tooltip for every element carrying `data-tip`. */
export function initTips() {
  if (tip) return;
  tip = document.createElement('div');
  tip.className = 'tip';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  document.body.append(tip);

  const find = (e) => (e.target instanceof Element ? e.target.closest('[data-tip]') : null);
  document.addEventListener('pointerover', (e) => {
    const el = find(e);
    if (el && el !== target) show(el);
    else if (!el && target) hide();
  });
  document.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') hide(); });
  document.addEventListener('focusin', (e) => { const el = find(e); if (el) show(el); });
  document.addEventListener('focusout', hide);
  document.addEventListener('pointerleave', hide);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });
  window.addEventListener('scroll', hide, true);
  window.addEventListener('blur', hide);
  // Marks get rebuilt every minute; a tooltip for a removed mark would otherwise hang around.
  document.addEventListener('pointermove', () => {
    if (!target) return;
    if (!target.isConnected) hide();
    else if (tip.textContent !== target.dataset.tip) show(target);
  });
}
