// What the timer state means for the screen. No DOM in here, so it can be tested.
import { elapsedText, remainingText } from './format.js';

export const isFlow = ({ timer, settings }) =>
  timer.phase === 'focus' && (timer.status === 'idle' ? settings.timer_mode === 'flow' : timer.mode === 'flow');

export function liveFocusMs({ timer }, now) {
  const running = timer.phase === 'focus' && timer.status === 'running' && timer.segment_started_at_ms;
  return running ? Math.max(0, now - timer.segment_started_at_ms) : 0;
}

/** True when the large readout should show the timer rather than the time of day. */
export const heroShowsTimer = ({ timer, settings }) => settings.hero_timer && timer.status !== 'idle';

const configuredMs = ({ timer, settings }) =>
  60000 * (timer.phase === 'focus' ? settings.focus_min : timer.phase === 'short_break' ? settings.short_break_min : settings.long_break_min);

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
  const focusing = timer.phase === 'focus' && timer.status === 'running';
  return override ?? (settings.lists === 'always' || (settings.lists === 'idle' && !focusing));
}
