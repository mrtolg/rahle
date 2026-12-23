// What the timer state means for the screen. No DOM in here, so it can be tested.
import { clockParts, durationText, elapsedText, remainingText } from './format.js';

const MIN = 60e3;

export const isFlow = ({ timer, settings }) =>
  timer.phase === 'focus' && (timer.status === 'idle' ? settings.timer_mode === 'flow' : timer.mode === 'flow');

export function liveFocusMs({ timer }, now) {
  const running = timer.phase === 'focus' && timer.status === 'running' && timer.segment_started_at_ms;
  return running ? Math.max(0, now - timer.segment_started_at_ms) : 0;
}

/** True when the large readout should show the timer rather than the time of day. */
export const heroShowsTimer = ({ timer, settings }) => settings.hero_timer && timer.status !== 'idle';

const configuredMs = ({ timer, settings }) =>
  MIN * (timer.phase === 'focus' ? settings.focus_min : timer.phase === 'short_break' ? settings.short_break_min : settings.long_break_min);

/**
 * Returns `read(snap, now)`: the timer as the UI shows it, elapsed time in flow
 * mode and time left otherwise. The snapshot doesn't carry a phase's full
 * length, so the reader remembers it from the first look at each phase.
 */
export function createTimerReader() {
  let phaseKey = '';
  let phaseTotal = 1;
  return (snap, now) => {
    const { timer: t } = snap;
    if (isFlow(snap)) {
      const ms = t.elapsed_ms + (t.status === 'running' ? now - t.segment_started_at_ms : 0);
      return { flow: true, ms, text: elapsedText(ms), progress: Math.min(1, ms / configuredMs(snap)) };
    }
    const ms = t.status === 'running' ? t.ends_at_ms - now : t.remaining_ms ?? configuredMs(snap);
    const key = `${t.phase}|${t.cycle}|${t.mode}`;
    // An idle phase can still have its length changed, so its total is never taken as settled.
    if (key !== phaseKey || t.status === 'idle') {
      phaseKey = key;
      phaseTotal = t.status === 'idle' ? ms : Math.max(configuredMs(snap), ms);
    }
    const progress = t.status === 'idle' ? 0 : Math.min(1, Math.max(0, 1 - ms / phaseTotal));
    return { flow: false, ms, text: remainingText(ms), progress };
  };
}

/**
 * Whether the task and exam lists are on screen. `override` is the user's own
 * show or hide, which wins until the timer changes state.
 */
export function listsVisible(settings, timer, override = null) {
  const running = timer.status === 'running';
  const bySetting = settings.lists === 'always' || (settings.lists === 'idle' && !running);
  return override ?? (bySetting && !quietNow(settings, timer));
}

/** Whether the board is cleared down to the clock and the timer. */
export function quietNow(settings, timer) {
  return Boolean(settings.quiet_focus) && timer.phase === 'focus' && timer.status === 'running';
}

/**
 * What becomes of the user's own show or hide when something changes. Lists
 * shown by hand go back to the setting once the timer changes state; lists
 * hidden by hand stay hidden until they are shown again.
 */
export function carryOverride(override, { settingChanged = false, timerChanged = false }) {
  if (settingChanged || (timerChanged && override === true)) return null;
  return override;
}

/** How many times someone sat down to work. Like in the core's remarks, a pause under two minutes doesn't count as getting up. */
export const countSittings = (spans) =>
  spans.filter(([start], i) => i === 0 || start - spans[i - 1][1] >= 2 * MIN).length;

/** Returns `turn(phase)`, which numbers the breaks from 0, so that the remarks shown in them can take turns. */
export function createBreakCounter() {
  let breaks = 0;
  let last = 'focus';
  return (phase) => {
    if (phase !== 'focus' && last === 'focus') breaks += 1;
    last = phase;
    return breaks - 1;
  };
}

/** The question about time without input: when it was, or how long in all if there were several stretches. */
export function awayText(away, hour24) {
  const time = (ms) => clockParts(new Date(ms), { hour24, seconds: false }).hm;
  const when = away.length === 1
    ? `${time(away[0].from_ms)} ile ${time(away[0].to_ms)} arasında`
    : `Toplam ${durationText(away.reduce((sum, a) => sum + a.to_ms - a.from_ms, 0))}`;
  return `${when} hareket yoktu. Çalışıyor muydun?`;
}
