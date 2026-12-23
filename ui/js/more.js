import { h } from './dom.js';

/** The last row of a long list: a button that shows the `hidden` rest, or folds it away again. */
export const moreRow = (hidden, noun, expanded) =>
  h('li', { class: 'more' }, h('button', {
    class: 'text', type: 'button', 'data-act': 'more', 'data-key': 'more', 'aria-expanded': String(expanded),
    text: expanded ? 'Daha az göster' : `${hidden} ${noun} daha`,
  }));
