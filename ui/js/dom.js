export const $ = (selector) => document.querySelector(selector);

/** Element builder. Text goes through textContent; never pass user text as HTML. */
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === false || value == null) continue;
    if (key === 'class') el.className = value;
    else if (key === 'text') el.textContent = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...kids.flat().filter((k) => k != null));
  return el;
}

const ICONS = {
  check: '<circle cx="8" cy="8" r="6"/><path class="tick" d="M5.2 8.2l2 2 3.6-4"/>',
  close: '<path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/>',
  prev: '<path d="M10 3.5L5.5 8l4.5 4.5"/>',
  next: '<path d="M6 3.5L10.5 8 6 12.5"/>',
};

export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = ICONS[name];
  return svg;
}

/** Re-renders `root` without losing keyboard focus on a keyed control. */
export function keepFocus(root, render) {
  const key = root.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  render();
  if (key) root.querySelector(`[data-key="${key}"]`)?.focus();
}

/** Shows an inline form and focuses its first field, or hides it again. */
export function toggleForm(form, open) {
  form.hidden = !open;
  if (open) form.querySelector('input')?.focus();
}

export function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}
