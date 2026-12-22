import { api, on } from './api.js';
import { createTicker, renderClock } from './clock.js';
import { cueFor } from './cue.js';
import { closeDeadlineForm, initDeadlines, openDeadlineForm, renderDeadlines } from './deadlines.js';
import { renderDayline } from './dayline.js';
import { $, setText } from './dom.js';
import { FACES } from './faces.js';
import { durationText, keyLabel } from './format.js';
import { initHistory, openHistory, refreshHistory } from './history.js';
import { closeNoteForm, initNotes, openNoteForm, renderNotes } from './notes.js';
import { initSettings, openSettings, syncSettings } from './settings.js';
import { initSetup, setupOpen, syncSetup, tickSetup } from './setup.js';
import { closeSheet, sheetOpen } from './sheet.js';
import { chime, initSound, nudgeLevel, syncSound, toggleSoundPanel } from './sound.js';
import { state } from './state.js';
import { closeTaskForm, initTasks, openTaskForm, renderTasks } from './tasks.js';
import { initTimer, liveFocusMs, renderTimer, togglePrimary } from './timer.js';
import { carryOverride, listsVisible, quietNow } from './timing.js';
import { initTips } from './tip.js';

const root = document.documentElement;
const idlePrompt = $('#idle-prompt');
const hero = $('#hero');
const weekButton = $('#btn-week');
const listsButton = $('#btn-lists');

// The user's own show/hide choice; carryOverride says how long it lasts.
let listsOverride = null;
let settingKey = '';
let timerKey = '';

function applyLists() {
  const { settings, timer } = state.snap;
  const setting = `${settings.lists}|${settings.quiet_focus}`;
  const phase = `${timer.phase}|${timer.status}`;
  listsOverride = carryOverride(listsOverride, { settingChanged: setting !== settingKey, timerChanged: phase !== timerKey });
  settingKey = setting;
  timerKey = phase;
  root.dataset.quiet = quietNow(settings, timer) ? 'on' : 'off';
  const visible = listsVisible(settings, timer, listsOverride);
  if ((root.dataset.lists === 'on') === visible) return;
  // The readout grows or shrinks with the room; let it glide only for this change.
  if (root.dataset.lists) {
    root.classList.add('lists-moving');
    setTimeout(() => root.classList.remove('lists-moving'), 600);
  }
  root.dataset.lists = visible ? 'on' : 'off';
  listsButton.setAttribute('aria-pressed', String(visible));
}

function showLists(visible = true) {
  listsOverride = visible;
  applyLists();
}

// In quiet focus, moving the pointer or changing the volume brings the rest back for a moment.
let peekTimer = 0;
function peek() {
  if (root.dataset.quiet !== 'on') return;
  root.classList.add('peek');
  clearTimeout(peekTimer);
  peekTimer = setTimeout(() => root.classList.remove('peek'), 2500);
}

function toggleQuiet() {
  const { settings } = state.snap;
  api.settingsUpdate({ ...settings, quiet_focus: !settings.quiet_focus });
}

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
  tickSetup(date);
  renderTimer(snap, now);
  const today = snap.today.focus_ms + liveFocusMs(snap, now);
  setText(weekButton, today >= 60000 ? `Bugün ${durationText(today)}` : 'Çalışma kaydı');
  const minute = Math.floor(now / 60000);
  if (force || minute !== lastMinute) {
    lastMinute = minute;
    renderDayline(snap, now);
    renderDeadlines(snap, now);
    applyNight(date);
    refreshHistory();
  }
}

const ticker = createTicker(tick, () => state.snap?.settings.show_seconds || state.snap?.timer.status === 'running');

// Set by `phase-ended`, which always arrives just before the snapshot it belongs to.
let phaseEnded = false;

function apply(snap) {
  const cue = cueFor(state.snap?.timer, snap.timer, phaseEnded);
  phaseEnded = false;
  state.snap = snap;
  if (cue) chime(cue);
  const { timer, settings } = snap;
  if (timer.status !== 'idle' && timer.phase === 'focus') state.selectedTaskId = timer.task_id;
  if (timer.status !== 'running' || timer.phase !== 'focus') idlePrompt.hidden = true;
  root.dataset.mode = settings.window_mode;
  root.dataset.theme = settings.theme;
  root.dataset.accent = settings.accent;
  applyLists();
  if (isMini()) closeSheet();
  renderTasks(snap);
  renderNotes(snap);
  syncSettings(settings);
  syncSetup(snap);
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
  g: () => !isMini() && showLists(root.dataset.lists !== 'on'),
  h: () => !isMini() && toggleQuiet(),
  t: () => !isMini() && (showLists(), openTaskForm()),
  d: () => !isMini() && (showLists(), openDeadlineForm()),
  i: () => !isMini() && openHistory(),
  a: () => !isMini() && (peek(), toggleSoundPanel()),
  ',': () => !isMini() && openSettings(),
};

function pickerOpen() {
  if (document.querySelector(':popover-open')) return true;
  // WebKit has no :open yet, and an unknown pseudo-class makes querySelector throw.
  try {
    return !!document.querySelector('select:open');
  } catch {
    return false;
  }
}

function onKey(e) {
  if (e.ctrlKey || e.altKey || e.metaKey || !state.snap || setupOpen()) return;
  if (e.key === 'Escape') {
    // An open menu or calendar closes by itself; leave what is under it alone.
    if (pickerOpen()) return;
    if (closeTopmost()) e.preventDefault();
    return;
  }
  if (e.defaultPrevented || typing(e.target) || sheetOpen() || !idlePrompt.hidden) return;
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    e.preventDefault();
    peek();
    nudgeLevel(e.key === 'ArrowUp' ? 1 : -1);
    return;
  }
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
  phaseEnded = true;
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
  initSetup();
  initSound();
  initHistory();
  initIdlePrompt();
  initTips();
  weekButton.addEventListener('click', openHistory);
  listsButton.addEventListener('click', () => showLists(root.dataset.lists !== 'on'));
  if (/Mac/.test(navigator.platform)) {
    for (const key of document.querySelectorAll('kbd')) key.textContent = keyLabel(key.textContent, true);
  }
  document.addEventListener('keydown', onKey);
  document.addEventListener('pointermove', peek);
  // The webview's own menu (Back, Reload, Inspect) has no place in the app.
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  $('#mini').addEventListener('dblclick', () => api.setMode('board'));

  apply(await api.snapshot());
  on('snapshot', apply);
  on('phase-ended', onPhaseEnded);
  on('note-prompt', openNoteForm);
}

boot();
