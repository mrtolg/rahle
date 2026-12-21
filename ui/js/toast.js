import { $ } from './dom.js';

const UNDO_WINDOW_MS = 7000;
const toast = $('#toast');
const text = $('#toast-text');
const button = $('#toast-undo');
let pending = null;
let timer;

function dismiss() {
  clearTimeout(timer);
  toast.hidden = true;
  pending = null;
}

/** Says what just happened and offers to take it back for a few seconds. */
export function offerUndo(message, undo) {
  text.textContent = message;
  pending = undo;
  toast.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(dismiss, UNDO_WINDOW_MS);
}

button.addEventListener('click', () => {
  const undo = pending;
  dismiss();
  undo?.();
});
