import { api } from './api.js';
import { $, setText } from './dom.js';
import { clockParts, elapsedText, remainingText } from './format.js';
import { state } from './state.js';

const WORDS = { focus: 'odak', short_break: 'mola', long_break: 'uzun mola' };
const STATUS_WORDS = { running: 'başladı', paused: 'duraklatıldı', idle: 'hazır' };

const el = {
  word: $('#ph-word'), time: $('#ph-time'), tail: $('#ph-tail'), task: $('#task-now'), sr: $('#sr-phase'),
  main: $('#btn-main'), skip: $('#btn-skip'), reset: $('#btn-reset'), scene: $('#scene'),
  miniTime: $('#mini-time'), miniPhase: $('#mini-phase'), miniFill: $('#mini-fill'),
};
const root = document.documentElement;

let phaseKey = '';
let phaseTotal = 1;
let announced = '';

export const isFlow = ({ timer, settings }) =>
  timer.phase === 'focus' && (timer.status === 'idle' ? settings.timer_mode === 'flow' : timer.mode === 'flow');

export function liveFocusMs({ timer }, now) {
  const running = timer.phase === 'focus' && timer.status === 'running' && timer.segment_started_at_ms;
  return running ? Math.max(0, now - timer.segment_started_at_ms) : 0;
}

const configuredMs = ({ timer, settings }) =>
  60000 * (timer.phase === 'focus' ? settings.focus_min : timer.phase === 'short_break' ? settings.short_break_min : settings.long_break_min);

function readClock(snap, now) {
  const { timer: t } = snap;
  if (isFlow(snap)) {
    const ms = t.elapsed_ms + (t.status === 'running' ? now - t.segment_started_at_ms : 0);
    return { text: elapsedText(ms), progress: Math.min(1, ms / configuredMs(snap)) };
  }
  const ms = t.status === 'running' ? t.ends_at_ms - now : t.remaining_ms ?? configuredMs(snap);
  const key = `${t.phase}|${t.cycle}|${t.mode}`;
  if (key !== phaseKey) {
    phaseKey = key;
    phaseTotal = t.status === 'idle' ? ms : Math.max(configuredMs(snap), ms);
  }
  return { text: remainingText(ms), progress: t.status === 'idle' ? 0 : Math.min(1, Math.max(0, 1 - ms / phaseTotal)) };
}

function mainLabel({ phase, status }) {
  if (status === 'running') return 'Duraklat';
  if (status === 'paused') return 'Sürdür';
  return phase === 'focus' ? 'Seansı başlat' : 'Molayı başlat';
}

export function renderTimer(snap, now) {
  const { timer: t, settings } = snap;
  const flow = isFlow(snap);
  const word = flow ? 'akış' : WORDS[t.phase];
  const { text, progress } = readClock(snap, now);
  const paused = t.status === 'paused';

  root.dataset.phase = t.phase === 'focus' ? 'focus' : 'break';
  root.dataset.status = t.status;

  setText(el.word, word);
  setText(el.time, text);
  setText(el.tail, `${t.phase === 'focus' && !flow && t.status !== 'idle' ? ' kaldı' : ''}${paused ? ' · duraklatıldı' : ''}`);

  const taskId = t.status === 'idle' ? state.selectedTaskId : t.task_id;
  setText(el.task, t.phase === 'focus' ? snap.tasks.find((x) => x.id === taskId)?.title ?? '' : '');

  setText(el.main, mainLabel(t));
  el.skip.hidden = t.status === 'idle' && t.phase === 'focus';
  setText(el.skip, t.phase === 'focus' ? 'Seansı bitir' : 'Molayı atla');
  el.reset.hidden = t.status === 'idle' && t.phase === 'focus' && t.cycle === 0;

  const announce = `${word} ${STATUS_WORDS[t.status]}`;
  if (announce !== announced) {
    if (announced) el.sr.textContent = announce;
    announced = announce;
  }

  const scene = settings.break_scene && t.phase !== 'focus' && t.status === 'running' && settings.window_mode === 'board';
  el.scene.hidden = !scene;
  root.toggleAttribute('data-scene', scene);

  const { hm } = clockParts(new Date(now), { hour24: settings.hour24, seconds: false });
  setText(el.miniTime, `${hm} · ${text}`);
  setText(el.miniPhase, `${word}${paused ? ' · duraklatıldı' : t.status === 'idle' ? ' · hazır' : ''}`);
  el.miniFill.style.setProperty('--p', progress.toFixed(4));
}

export function togglePrimary() {
  const { timer } = state.snap;
  if (timer.status === 'running') api.pause();
  else if (timer.status === 'paused') api.resume();
  else api.start(timer.phase === 'focus' ? state.selectedTaskId : null);
}

export function initTimer() {
  el.main.addEventListener('click', togglePrimary);
  el.skip.addEventListener('click', () => api.skip());
  el.reset.addEventListener('click', () => api.reset());
}
