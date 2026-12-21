import { api, on } from './api.js';
import { createTicker, renderClock } from './clock.js';
import { closeDeadlineForm, initDeadlines, openDeadlineForm, renderDeadlines } from './deadlines.js';
import { renderDayline } from './dayline.js';
import { $ } from './dom.js';
import { closeNoteForm, initNotes, openNoteForm, renderNotes } from './notes.js';
import { closeSettings, initSettings, openSettings, settingsOpen, syncSettings } from './settings.js';
import { chime, initSound, syncSound } from './sound.js';
import { state } from './state.js';
import { closeSubjects, renderStats, renderSubjects } from './stats.js';
import { closeTaskForm, initTasks, openTaskForm, renderTasks } from './tasks.js';
import { initTimer, renderTimer, togglePrimary } from './timer.js';

const root = document.documentElement;
const idlePrompt = $('#idle-prompt');

// Offsets in px, one step per minute, so no pixel stays lit for long.
const DRIFT = [[0, 0], [3, 0], [3, 3], [0, 3], [-3, 3], [-3, 0], [-3, -3], [0, -3], [3, -3]];
let lastMinute = -1;

const isMini = () => state.snap.settings.window_mode === 'mini';

function applyNight(now) {
  const hour = now.getHours();
  const on = state.snap.settings.night_dim;
  root.toggleAttribute('data-night', on && (hour >= 21 || hour < 7));
  const [x, y] = on ? DRIFT[Math.floor(now / 60000) % DRIFT.length] : [0, 0];
  root.style.setProperty('--sx', `${x}px`);
  root.style.setProperty('--sy', `${y}px`);
}

function tick(date, force) {
  const { snap } = state;
  if (!snap) return;
  const now = date.getTime();
  renderClock(date, snap.settings);
  renderTimer(snap, now);
  renderStats(snap, now);
  const minute = Math.floor(now / 60000);
  if (force || minute !== lastMinute) {
    lastMinute = minute;
    renderDayline(snap, now);
    renderDeadlines(snap, now);
    applyNight(date);
  }
}

const ticker = createTicker(tick, () => state.snap?.settings.show_seconds || state.snap?.timer.status === 'running');

function apply(snap) {
  state.snap = snap;
  const { timer, settings } = snap;
  if (timer.status !== 'idle' && timer.phase === 'focus') state.selectedTaskId = timer.task_id;
  root.dataset.mode = settings.window_mode;
  if (isMini()) closeSettings();
  renderTasks(snap);
  renderNotes(snap);
  renderSubjects(snap);
  syncSettings(settings);
  syncSound();
  ticker.kick();
}

function closeTopmost() {
  return closeNoteForm() || closeSettings() || closeTaskForm() || closeDeadlineForm() || closeSubjects();
}

const typing = (el) => el.matches?.('input, textarea, select, [contenteditable]');
const pressable = (el) => el.matches?.('button, summary, a, [role="button"]');

const SHORTCUTS = {
  s: () => api.skip(),
  r: () => api.reset(),
  m: () => api.setMode(isMini() ? 'board' : 'mini'),
  f: () => !isMini() && api.toggleFullscreen(),
  n: () => openNoteForm(),
  t: () => !isMini() && openTaskForm(),
  d: () => !isMini() && openDeadlineForm(),
  ',': () => !isMini() && openSettings(),
};

function onKey(e) {
  if (e.ctrlKey || e.altKey || e.metaKey || !state.snap) return;
  if (e.key === 'Escape') {
    if (closeTopmost()) e.preventDefault();
    return;
  }
  if (typing(e.target) || settingsOpen() || !idlePrompt.hidden) return;
  if (e.code === 'Space' && !pressable(e.target)) {
    e.preventDefault();
    togglePrimary();
    return;
  }
  const action = SHORTCUTS[e.key.toLowerCase()];
  if (action && !e.repeat) {
    e.preventDefault();
    action();
  }
}

function initIdlePrompt() {
  const answer = (stillWorking) => {
    idlePrompt.hidden = true;
    api.idleAnswer(stillWorking);
  };
  $('#idle-yes').addEventListener('click', () => answer(true));
  $('#idle-no').addEventListener('click', () => answer(false));
  on('idle-prompt', () => {
    idlePrompt.hidden = false;
    $('#idle-yes').focus();
  });
}

async function boot() {
  initTimer();
  initTasks(() => { renderTasks(state.snap); renderTimer(state.snap, Date.now()); });
  initDeadlines();
  initNotes();
  initSettings();
  initSound();
  initIdlePrompt();
  document.addEventListener('keydown', onKey);
  $('#mini').addEventListener('dblclick', () => api.setMode('board'));

  apply(await api.snapshot());
  on('snapshot', apply);
  on('phase-ended', chime);
  on('note-prompt', openNoteForm);
}

boot();
