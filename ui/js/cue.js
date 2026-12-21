const atRest = (t) => t.status === 'idle' && t.phase === 'focus' && t.cycle === 0;

/**
 * The sound a change of timer state deserves, or null. A phase that has just
 * ended rings by itself, so `phaseEnded` silences everything else.
 */
export function cueFor(prev, next, phaseEnded = false) {
  if (!prev || phaseEnded) return null;
  if (prev.status === 'running' && next.status === 'paused') return 'pause';
  if (prev.status === 'paused' && next.status === 'running') return 'resume';
  if (atRest(next) && !atRest(prev)) return 'reset';
  return null;
}
