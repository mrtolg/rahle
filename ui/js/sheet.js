import { $ } from './dom.js';

const board = $('#board');
const scrim = $('#scrim');
let current = null;

/** A side panel that takes over from the board while it is open. Only one is open at a time. */
export function createSheet(el) {
  let opener = null;
  const sheet = {
    show() {
      if (!el.hidden) return;
      current?.hide();
      opener = document.activeElement;
      el.hidden = false;
      scrim.hidden = false;
      board.inert = true;
      current = sheet;
      el.focus();
    },
    hide() {
      if (el.hidden) return false;
      el.hidden = true;
      scrim.hidden = true;
      board.inert = false;
      current = null;
      opener?.focus?.();
      return true;
    },
  };
  el.querySelector('.sheet-close').addEventListener('click', sheet.hide);
  return sheet;
}

export const sheetOpen = () => current !== null;
export const closeSheet = () => current?.hide() ?? false;

scrim.addEventListener('click', closeSheet);
