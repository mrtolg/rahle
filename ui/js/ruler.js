// The arithmetic behind the day ruler. No DOM in here, so it can be tested.
import { durationText, timeText } from './format.js';

const MIN = 60e3;
const HOUR = 60 * MIN;
const MIN_ZOOM_HOURS = 4;

/**
 * The stretch of today the ruler covers. Zoomed in, that is today's work and
 * whatever is running, with an hour to spare on each side.
 * `spans` are `[start, end]` pairs in ms.
 */
export function rulerRange({ midnight, startHour, endHour, spans, now, phaseEnd, zoomed }) {
  const dayStart = midnight + startHour * HOUR;
  const dayEnd = midnight + endHour * HOUR;
  if (!zoomed) return { start: dayStart, end: dayEnd };

  const first = Math.min(now, ...spans.map(([from]) => from));
  const last = Math.max(now, phaseEnd ?? now, ...spans.map(([, to]) => to));
  let start = Math.max(dayStart, Math.floor((first - midnight) / HOUR) * HOUR + midnight - HOUR);
  let end = Math.min(dayEnd, Math.ceil((last - midnight) / HOUR) * HOUR + midnight + HOUR);
  // Too narrow a window says little; widen it forwards first, then backwards at the day's end.
  end = Math.max(end, Math.min(dayEnd, start + MIN_ZOOM_HOURS * HOUR));
  start = Math.min(start, Math.max(dayStart, end - MIN_ZOOM_HOURS * HOUR));
  return { start, end };
}

/** How often to label an hour, and how many minutes apart the small ticks sit, for an hour this many pixels wide. */
export function tickSteps(pxPerHour) {
  const labelEvery = pxPerHour >= 56 ? 1 : pxPerHour >= 28 ? 2 : pxPerHour >= 19 ? 3 : 6;
  const minor = pxPerHour >= 360 ? 5 : pxPerHour >= 180 ? 10 : pxPerHour >= 100 ? 15 : pxPerHour >= 40 ? 30 : 60;
  return { labelEvery, minor };
}

export function daySummary(focusMs, sessions) {
  if (!sessions) return 'Bugün henüz odak yok';
  const length = focusMs < MIN / 2 ? '1 dk’dan az' : durationText(focusMs);
  return `Bugün ${length} odak, ${sessions} seans`;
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
