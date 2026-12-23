import { api } from './api.js';
import { pickRemark, remarkText } from './coach.js';
import { $, h, setText } from './dom.js';
import { clockParts } from './format.js';
import { state } from './state.js';
import { createBreakCounter, createTimerReader, heroShowsTimer } from './timing.js';

const WORDS = { focus: 'odak', short_break: 'mola', long_break: 'uzun mola' };
const STATUS_WORDS = { running: 'başladı', paused: 'duraklatıldı', idle: 'hazır' };
const MAX_DOTS = 8;

const el = {
  word: $('#ph-word'), time: $('#ph-time'), tail: $('#ph-tail'), cycle: $('#cycle'), task: $('#task-now'), sr: $('#sr-phase'),
  main: $('#btn-main'), mainLabel: $('#btn-main-label'), skip: $('#btn-skip'), reset: $('#btn-reset'), scene: $('#scene'),
  miniTime: $('#mini-time'), miniPhase: $('#mini-phase'), miniFill: $('#mini-fill'),
};
const root = document.documentElement;

let announced = '';
let cycleKey = '';

export const readTimer = createTimerReader();
const breakTurn = createBreakCounter();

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

const taskTitle = ({ timer, tasks }) => tasks.find((x) => x.id === timer.task_id)?.title ?? '';

function breakRemark({ remarks }, turn) {
  const remark = pickRemark(remarks, turn);
  return remark ? remarkText(remark) : '';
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

  const turn = breakTurn(t.phase);
  setText(el.task, t.phase === 'focus' ? taskTitle(snap) : breakRemark(snap, turn));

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
  else api.start();
}

export function initTimer() {
  el.main.addEventListener('click', togglePrimary);
  el.skip.addEventListener('click', (e) => {
    // The button that ends a session goes on to skip the break. A double click, or Space after a click, must not do both.
    if (e.detail) el.skip.blur();
    if (e.detail < 2) api.skip();
  });
  el.reset.addEventListener('click', () => api.reset());
}
