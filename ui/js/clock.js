import { $, setText } from './dom.js';
import { clockParts, dateLine } from './format.js';

const clock = $('#clock');
const hm = $('#clk-hm');
const sec = $('#clk-s');
const suffix = $('#clk-ap');
const date = $('#date');

export function renderClock(now, settings) {
  const parts = clockParts(now, { hour24: settings.hour24, seconds: settings.show_seconds });
  setText(hm, parts.hm);
  setText(sec, parts.sec);
  setText(suffix, parts.suffix);
  clock.classList.toggle('has-seconds', parts.sec !== '');
  setText(date, dateLine(now));
}

/**
 * Calls `fn(now, force)` on second or minute boundaries, never from an interval,
 * and stops while the page is hidden. `kick()` re-renders now and re-arms the timer.
 */
export function createTicker(fn, needsSeconds) {
  let timer;
  const run = (force) => {
    clearTimeout(timer);
    if (document.hidden) return;
    fn(new Date(), force);
    const step = needsSeconds() ? 1000 : 60000;
    timer = setTimeout(() => run(false), step - (Date.now() % step) + 8);
  };
  document.addEventListener('visibilitychange', () => run(true));
  return { kick: () => run(true) };
}
