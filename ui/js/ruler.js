// The arithmetic behind the day ruler. No DOM in here, so it can be tested.
import { durationText, timeText } from './format.js';

const MIN = 60e3;
const HOUR = 60 * MIN;
const FOCUS_HOURS = 2;
const FOCUS_SHARE = 0.5;
// Label sizes in rem, as viz.css sets them; a digit is about 0.58 of that wide.
const LABEL_REM = { focus: 1.3, half: 0.8125, context: 0.9375 };
const DIGIT_WIDTH = 0.58;
const LABEL_GAP_REM = 0.4;

/**
 * Maps today onto the ruler. The two hours either side of now take half the
 * width, so that stretch can be read in detail; the rest of the day shares
 * the other half. `pos(ms)` is 0 at the day's start and 1 at its end.
 */
export function rulerScale({ midnight, startHour, endHour, now }) {
  const dayStart = midnight + startHour * HOUR;
  const dayEnd = midnight + endHour * HOUR;
  const length = 2 * FOCUS_HOURS * HOUR;
  // On a short day an even scale already gives those hours as much room.
  if (length / (dayEnd - dayStart) >= FOCUS_SHARE) {
    const segments = [{ start: dayStart, end: dayEnd, from: 0, to: 1, detail: true }];
    return { midnight, focus: null, segments, pos: (ms) => (ms - dayStart) / (dayEnd - dayStart) };
  }

  const start = Math.min(Math.max(now - length / 2, dayStart), dayEnd - length);
  const end = start + length;
  const before = ((start - dayStart) / (dayEnd - dayStart - length)) * (1 - FOCUS_SHARE);
  const segments = [
    { start: dayStart, end: start, from: 0, to: before, detail: false },
    { start, end, from: before, to: before + FOCUS_SHARE, detail: true },
    { start: end, end: dayEnd, from: before + FOCUS_SHARE, to: 1, detail: false },
  ].filter((s) => s.end > s.start);
  const pos = (ms) => {
    const s = segments.find((seg) => ms <= seg.end) ?? segments.at(-1);
    return s.from + ((ms - s.start) / (s.end - s.start)) * (s.to - s.from);
  };
  return { midnight, focus: { start, end }, segments, pos };
}

/** How often to label an hour, and how many minutes apart the small ticks sit, for an hour this many pixels wide. */
function tickSteps(pxPerHour) {
  const labelEvery = pxPerHour >= 56 ? 1 : pxPerHour >= 28 ? 2 : pxPerHour >= 19 ? 3 : 6;
  const minor = pxPerHour >= 360 ? 5 : pxPerHour >= 180 ? 10 : pxPerHour >= 100 ? 15 : pxPerHour >= 40 ? 30 : 60;
  return { labelEvery, minor };
}

/**
 * Ticks and hour labels for a ruler `width` pixels wide. Detailed stretches
 * get finer ticks and large labels; a small label that would touch a large
 * one is left out. `rem` is the root font size, which the labels scale with.
 */
export function layoutTicks(scale, width, rem = 16) {
  const ticks = [];
  const labels = [];
  for (const seg of scale.segments) {
    // Thresholds are tuned for a 16px rem; a larger rem needs more room for the same label.
    const pxPerHour = ((seg.to - seg.from) * width * (16 / rem)) / ((seg.end - seg.start) / HOUR);
    const steps = tickSteps(pxPerHour);
    const minor = seg.detail ? steps.minor : 60;
    for (let k = Math.ceil((seg.start - scale.midnight) / (minor * MIN)); ; k += 1) {
      const at = scale.midnight + k * minor * MIN;
      if (at > seg.end) break;
      // A tick on the edge of the detailed stretch belongs to it.
      if (!seg.detail && scale.focus && at >= scale.focus.start && at <= scale.focus.end) continue;
      const minute = (k * minor) % 60;
      const hour = Math.floor((k * minor) / 60);
      const labelled = minute === 0 && hour % steps.labelEvery === 0;
      const left = scale.pos(at);
      ticks.push({ at, left, size: labelled ? 'major' : minute % 30 === 0 && seg.detail ? 'hour' : 'minor' });
      const hh = String(hour).padStart(2, '0');
      if (labelled && seg.detail) labels.push({ at, left, kind: 'focus', text: pxPerHour >= 90 ? `${hh}:00` : hh });
      else if (labelled) labels.push({ at, left, kind: 'context', text: hh });
      else if (seg.detail && minute === 30 && pxPerHour >= 160) labels.push({ at, left, kind: 'half', text: `${hh}:30` });
    }
  }

  const halfWidth = (l) => (l.text.length * LABEL_REM[l.kind] * rem * DIGIT_WIDTH) / 2;
  const large = labels.filter((l) => l.kind === 'focus');
  const touches = (a, b) => Math.abs(a.left - b.left) * width < halfWidth(a) + halfWidth(b) + LABEL_GAP_REM * rem;
  return { ticks, labels: labels.filter((l) => l.kind === 'focus' || !large.some((big) => touches(l, big))) };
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
