import { $, setText } from './dom.js';
import { createFace } from './faces.js';
import { clockParts, dateLine } from './format.js';
import { readTimer } from './timer.js';
import { heroShowsTimer } from './timing.js';
import { elapsedWords, remainingWords, timeWords } from './words.js';

const mount = $('#face');
const suffix = $('#face-suffix');
const spoken = $('#face-sr');
const date = $('#date');
const topTime = $('#top-time');

let face = null;
let faceKind = '';

/** Draws the large readout: the time of day, or the timer while a phase is under way. */
export function renderClock(now, snap) {
  const { settings } = snap;
  const parts = clockParts(now, { hour24: settings.hour24, seconds: settings.show_seconds });
  const timer = heroShowsTimer(snap) ? readTimer(snap, now.getTime()) : null;

  if (settings.clock_face !== faceKind) {
    faceKind = settings.clock_face;
    face = createFace(faceKind, mount);
  }

  if (timer) {
    face.render({ text: timer.text, lines: timer.flow ? elapsedWords(timer.ms) : remainingWords(timer.ms) });
  } else {
    face.render({ text: parts.hm + parts.sec, lines: timeWords(now) });
  }

  setText(suffix, timer || faceKind === 'words' ? '' : parts.suffix);
  setText(spoken, timer ? `${timer.flow ? 'Geçen süre' : 'Kalan süre'} ${timer.text}` : `Saat ${parts.hm}`);
  setText(date, dateLine(now));
  topTime.hidden = !timer;
  setText(topTime, parts.hm);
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
