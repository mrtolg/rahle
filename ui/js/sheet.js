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
      // An open panel would stay above the sheet, on a board that no longer responds.
      document.querySelector(':popover-open')?.hidePopover();
      current?.hide();
      // After a click, focus back on the button would take the next Space, which is meant for the timer.
      const from = document.activeElement;
      opener = from.matches(':focus-visible') ? from : null;
      el.hidden = false;
      el.scrollTop = 0;
      scrim.hidden = false;
      board.inert = true;
      current = sheet;
      el.focus();
    },
    hide() {
      if (el.hidden) return false;
      // Leaving a field saves what was typed in it, which hiding it may not.
      document.activeElement.blur();
      el.hidden = true;
      scrim.hidden = true;
      board.inert = false;
      current = null;
      opener?.focus();
      return true;
    },
  };
  el.querySelector('.sheet-close').addEventListener('click', sheet.hide);
  return sheet;
}

export const sheetOpen = () => current !== null;
export const closeSheet = () => current?.hide() ?? false;

scrim.addEventListener('click', closeSheet);
