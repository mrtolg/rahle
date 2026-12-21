import { api } from './api.js';
import { $, h, setText } from './dom.js';
import { clockParts, elapsedText, remainingText } from './format.js';
import { state } from './state.js';

const WORDS = { focus: 'odak', short_break: 'mola', long_break: 'uzun mola' };
const STATUS_WORDS = { running: 'başladı', paused: 'duraklatıldı', idle: 'hazır' };
const MAX_DOTS = 8;

const el = {
  word: $('#ph-word'), time: $('#ph-time'), tail: $('#ph-tail'), cycle: $('#cycle'), task: $('#task-now'), sr: $('#sr-phase'),
  main: $('#btn-main'), mainLabel: $('#btn-main-label'), skip: $('#btn-skip'), reset: $('#btn-reset'), scene: $('#scene'),
  miniTime: $('#mini-time'), miniPhase: $('#mini-phase'), miniFill: $('#mini-fill'),
};
const root = document.documentElement;

let phaseKey = '';
let phaseTotal = 1;
let announced = '';
let cycleKey = '';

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

/** The timer as the UI shows it: elapsed time in flow mode, time left otherwise. */
export function readTimer(snap, now) {
  const { timer: t } = snap;
  if (isFlow(snap)) {
    const ms = t.elapsed_ms + (t.status === 'running' ? now - t.segment_started_at_ms : 0);
    return { flow: true, ms, text: elapsedText(ms), progress: Math.min(1, ms / configuredMs(snap)) };
  }
  const ms = t.status === 'running' ? t.ends_at_ms - now : t.remaining_ms ?? configuredMs(snap);
  const key = `${t.phase}|${t.cycle}|${t.mode}`;
  if (key !== phaseKey) {
    phaseKey = key;
    phaseTotal = t.status === 'idle' ? ms : Math.max(configuredMs(snap), ms);
  }
  const progress = t.status === 'idle' ? 0 : Math.min(1, Math.max(0, 1 - ms / phaseTotal));
  return { flow: false, ms, text: remainingText(ms), progress };
}

function mainLabel({ phase, status }) {
  if (status === 'running') return 'Duraklat';
  if (status === 'paused') return 'Sürdür';
  return phase === 'focus' ? 'Seansı başlat' : 'Molayı başlat';
}

/** One dot per focus phase until the long break; the one in progress is ringed. */
function renderCycle({ timer: t, settings }) {
  const total = Math.min(MAX_DOTS, settings.long_every);
  const done = Math.min(total, t.cycle);
  const current = t.phase === 'focus' && t.status !== 'idle' ? done : -1;
  const key = `${total}|${done}|${current}`;
  if (key === cycleKey) return;
  cycleKey = key;
  el.cycle.setAttribute('aria-label', `Uzun molaya kadar ${total} odaktan ${done} tanesi bitti`);
  el.cycle.replaceChildren(...Array.from({ length: total }, (_, i) =>
    h('li', { class: i < done ? 'done' : i === current ? 'now' : '' })));
}

export function renderTimer(snap, now) {
  const { timer: t, settings } = snap;
  const { flow, text, progress } = readTimer(snap, now);
  const word = flow ? 'akış' : WORDS[t.phase];
  const paused = t.status === 'paused';
  const inHero = heroShowsTimer(snap);

  root.dataset.phase = t.phase === 'focus' ? 'focus' : 'break';
  root.dataset.status = t.status;

  setText(el.word, word);
  setText(el.time, inHero ? '' : text);
  const tail = paused ? 'duraklatıldı' : !inHero && t.phase === 'focus' && !flow && t.status === 'running' ? 'kaldı' : '';
  setText(el.tail, tail);
  renderCycle(snap);

  const taskId = t.status === 'idle' ? state.selectedTaskId : t.task_id;
  setText(el.task, t.phase === 'focus' ? snap.tasks.find((x) => x.id === taskId)?.title ?? '' : '');

  setText(el.mainLabel, mainLabel(t));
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
  setText(el.miniTime, hm);
  setText(el.miniPhase, t.status === 'idle' ? `${word} hazır` : `${word} ${text}${paused ? ', duraklatıldı' : ''}`);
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
