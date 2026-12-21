import { h } from './dom.js';

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const still = () => reduced.matches || document.hidden;

/** Restarts a CSS animation that is tied to a class. */
function replay(el, name) {
  el.classList.remove(name);
  void el.offsetWidth;
  el.classList.add(name);
}

const separator = (ch) => h('span', { class: 'sep', text: ch });

function plainCell(ch) {
  const el = h('span', { class: 'd', text: ch });
  return {
    el,
    set(next) {
      el.textContent = next;
      if (!still()) replay(el, 'tick');
    },
  };
}

function rollCell(ch) {
  const strip = h('span', { class: 'rc-strip' }, [...'0123456789'].map((d) => h('span', { text: d })));
  const el = h('span', { class: 'rc' }, strip);
  const set = (next) => strip.style.setProperty('--d', next);
  set(ch);
  return { el, set };
}

/**
 * A split-flap card. The top half already shows the new digit while a flap
 * carrying the old one falls over it; a second flap then lands on the bottom.
 */
function flipCell(ch) {
  const half = (cls) => h('span', { class: cls, 'data-d': ch });
  const top = half('fc-top');
  const bottom = half('fc-bot');
  const flapTop = half('fc-flap fc-flap-top');
  const flapBottom = half('fc-flap fc-flap-bot');
  const el = h('span', { class: 'fc' }, top, bottom, flapTop, flapBottom);
  let shown = ch;

  const land = () => {
    bottom.dataset.d = shown;
    el.classList.remove('flipping');
  };
  flapBottom.addEventListener('animationend', land);

  return {
    el,
    set(next) {
      const previous = shown;
      shown = next;
      top.dataset.d = next;
      if (still()) return land();
      // A flip still in the air ends where it would have landed.
      bottom.dataset.d = previous;
      flapTop.dataset.d = previous;
      flapBottom.dataset.d = next;
      replay(el, 'flipping');
    },
  };
}

const CELLS = { plain: plainCell, roll: rollCell, flip: flipCell };

/** Width of the readout in digit widths, used by CSS to size the type. */
const widthOf = (text) => [...text].reduce((n, ch) => n + (ch === ':' ? 0.45 : 1), 0);

function digitFace(kind, mount) {
  let cells = [];
  let shape = '';
  return {
    render({ text }) {
      const nextShape = text.replace(/\d/g, '0');
      if (nextShape !== shape) {
        shape = nextShape;
        cells = [...text].map((ch) => (ch === ':' ? { el: separator(ch), ch } : { ...CELLS[kind](ch), ch }));
        mount.style.setProperty('--n', widthOf(text));
        mount.replaceChildren(...cells.map((c) => c.el));
        return;
      }
      [...text].forEach((ch, i) => {
        if (cells[i].ch === ch) return;
        cells[i].ch = ch;
        cells[i].set(ch);
      });
    },
  };
}

function wordFace(mount) {
  let shown = '';
  return {
    render({ lines }) {
      const key = lines.join('\n');
      if (key === shown) return;
      const first = shown === '';
      shown = key;
      mount.style.setProperty('--n', Math.max(6, ...lines.map((l) => l.length)));
      mount.replaceChildren(...lines.map((line) => h('span', { class: 'wl', text: line })));
      if (!first && !still()) replay(mount, 'tick');
    },
  };
}

/**
 * Draws the large readout into `mount`. `render` takes `{ text }` for the digit
 * faces ("19:34", "18:24:05") and `{ lines }` for the word face.
 */
export function createFace(kind, mount) {
  mount.className = `face face-${kind}`;
  mount.replaceChildren();
  return kind === 'words' ? wordFace(mount) : digitFace(kind, mount);
}

export const FACES = ['plain', 'flip', 'roll', 'words'];
