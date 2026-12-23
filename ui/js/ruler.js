// The arithmetic behind the day ruler. No DOM in here, so it can be tested.
import { durationText, timeText } from './format.js';

const MIN = 60e3;
const HOUR = 60 * MIN;
/** How often to label an hour, and how many minutes apart the small ticks sit, for an hour this many pixels wide. */
function tickSteps(pxPerHour) {
  const labelEvery = pxPerHour >= 56 ? 1 : pxPerHour >= 28 ? 2 : pxPerHour >= 19 ? 3 : 6;
  const minor = pxPerHour >= 360 ? 5 : pxPerHour >= 180 ? 10 : pxPerHour >= 100 ? 15 : pxPerHour >= 40 ? 30 : 60;
  return { labelEvery, minor };
}

/**
 * Ticks and hour labels for a ruler `width` pixels wide that runs from `start`
 * to `end`. Every third labelled hour is a main one and is written large;
 * where only a few labels fit, all of them are. `left` runs from 0 to 1.
 * `rem` is the root font size, which the labels scale with.
 */
export function layoutTicks({ midnight, start, end }, width, rem = 16) {
  // Thresholds are tuned for a 16px rem; a larger rem needs more room for the same label.
  const pxPerHour = (width * (16 / rem)) / ((end - start) / HOUR);
  const { labelEvery, minor } = tickSteps(pxPerHour);
  const mainEvery = labelEvery === 1 ? 3 : labelEvery === 2 ? 6 : labelEvery;
  const ticks = [];
  const labels = [];
  for (let at = start; at <= end; at += minor * MIN) {
    const minutes = Math.round((at - midnight) / MIN);
    const hour = Math.floor(minutes / 60);
    const labelled = minutes % 60 === 0 && hour % labelEvery === 0;
    const left = (at - start) / (end - start);
    ticks.push({ at, left, size: labelled ? 'major' : minutes % 60 === 0 ? 'hour' : 'minor' });
    if (labelled) labels.push({ at, left, kind: hour % mainEvery === 0 ? 'main' : 'minor', text: String(hour).padStart(2, '0') });
  }
  return { ticks, labels };
}

export function daySummary(focusMs, sittings) {
  if (!sittings) return 'Bugün henüz odak yok';
  const length = focusMs < MIN / 2 ? '1 dk’dan az' : durationText(focusMs);
  return `Bugün ${length} odak, ${sittings} oturum`;
}

/** The next thing on today's line: the end of the running phase, otherwise the next exam. */
export function nextUp(timer, now, exams) {
  if (timer.status === 'running') {
    if (!Number.isFinite(timer.ends_at_ms)) return '';
    return `${timer.phase === 'focus' ? 'Odak' : 'Mola'} bitişi ${timeText(timer.ends_at_ms)}`;
  }
  const exam = exams.filter((e) => e.at_ms > now).sort((a, b) => a.at_ms - b.at_ms)[0];
  return exam ? `${exam.title}, ${timeText(exam.at_ms)}` : '';
}
