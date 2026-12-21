import { api, on } from './api.js';
import { createTicker, renderClock } from './clock.js';
import { closeDeadlineForm, initDeadlines, openDeadlineForm, renderDeadlines } from './deadlines.js';
import { renderDayline } from './dayline.js';
import { $, setText } from './dom.js';
import { FACES } from './faces.js';
import { durationText } from './format.js';
import { closeNoteForm, initNotes, openNoteForm, renderNotes } from './notes.js';
import { initSettings, openSettings, syncSettings } from './settings.js';
import { closeSheet, createSheet, sheetOpen } from './sheet.js';
import { chime, initSound, syncSound } from './sound.js';
import { state } from './state.js';
import { renderStats, renderSubjects } from './stats.js';
import { closeTaskForm, initTasks, openTaskForm, renderTasks } from './tasks.js';
import { initTimer, liveFocusMs, renderTimer, togglePrimary } from './timer.js';
import { initTips } from './tip.js';

const root = document.documentElement;
const idlePrompt = $('#idle-prompt');
const hero = $('#hero');
const weekButton = $('#btn-week');
const weekSheet = createSheet($('#week-sheet'));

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
  renderClock(date, snap);
  renderTimer(snap, now);
  renderStats(snap, now);
  const today = snap.today.focus_ms + liveFocusMs(snap, now);
  setText(weekButton, today >= 60000 ? `Bugün ${durationText(today)}` : 'Bu hafta');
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
  if (isMini()) closeSheet();
  renderTasks(snap);
  renderNotes(snap);
  renderSubjects(snap);
  syncSettings(settings);
  syncSound();
  ticker.kick();
}

function closeTopmost() {
  return closeNoteForm() || closeSheet() || closeTaskForm() || closeDeadlineForm();
}

function nextFace() {
  const { settings } = state.snap;
  const next = FACES[(FACES.indexOf(settings.clock_face) + 1) % FACES.length];
  api.settingsUpdate({ ...settings, clock_face: next });
}

const typing = (el) => el.matches?.('input, textarea, select, [contenteditable]');
const pressable = (el) => el.matches?.('button, summary, a, [role="button"]');

const SHORTCUTS = {
  s: () => api.skip(),
  r: () => api.reset(),
  m: () => api.setMode(isMini() ? 'board' : 'mini'),
  f: () => !isMini() && api.toggleFullscreen(),
  n: () => openNoteForm(),
  y: () => !isMini() && nextFace(),
  t: () => !isMini() && openTaskForm(),
  d: () => !isMini() && openDeadlineForm(),
  i: () => !isMini() && weekSheet.show(),
  ',': () => !isMini() && openSettings(),
};

function onKey(e) {
  if (e.ctrlKey || e.altKey || e.metaKey || !state.snap) return;
  if (e.key === 'Escape') {
    if (closeTopmost()) e.preventDefault();
    return;
  }
  if (typing(e.target) || sheetOpen() || !idlePrompt.hidden) return;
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

function onPhaseEnded() {
  chime();
  hero.classList.remove('landed');
  void hero.offsetWidth;
  hero.classList.add('landed');
}

async function boot() {
  initTimer();
  initTasks(() => { renderTasks(state.snap); renderTimer(state.snap, Date.now()); });
  initDeadlines();
  initNotes();
  initSettings();
  initSound();
  initIdlePrompt();
  initTips();
  weekButton.addEventListener('click', weekSheet.show);
  document.addEventListener('keydown', onKey);
  $('#mini').addEventListener('dblclick', () => api.setMode('board'));

  apply(await api.snapshot());
  on('snapshot', apply);
  on('phase-ended', onPhaseEnded);
  on('note-prompt', openNoteForm);
}

boot();
