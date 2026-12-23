import { api, on } from './api.js';
import { createTicker, renderClock } from './clock.js';
import { cueFor } from './cue.js';
import { closeDeadlineForm, initDeadlines, openDeadlineForm, renderDeadlines } from './deadlines.js';
import { renderDayline } from './dayline.js';
import { $, setText } from './dom.js';
import { FACES } from './faces.js';
import { keyLabel } from './format.js';
import { initHistory, openHistory, refreshHistory } from './history.js';
import { shortcutKey } from './keys.js';
import { closeNoteForm, initNotes, openNoteForm, renderNotes } from './notes.js';
import { initSettings, openSettings, syncSettings } from './settings.js';
import { initSetup, setupOpen, syncSetup, tickSetup } from './setup.js';
import { closeSheet, sheetOpen } from './sheet.js';
import { chime, initSound, nudgeLevel, syncSound, toggleSoundPanel } from './sound.js';
import { state } from './state.js';
import { closeTaskForm, initTasks, openTaskForm, renderTasks } from './tasks.js';
import { initTimer, renderTimer, togglePrimary } from './timer.js';
import { awayText, carryOverride, listsVisible, quietNow } from './timing.js';
import { initTips } from './tip.js';

const root = document.documentElement;
const idlePrompt = $('#idle-prompt');
const hero = $('#hero');
const listsButton = $('#btn-lists');

// The user's own show/hide choice; carryOverride says how long it lasts.
let listsOverride = null;
let settingKey = '';
let timerKey = '';

function applyLists() {
  const { settings, timer } = state.snap;
  root.dataset.quiet = quietNow(settings, timer) ? 'on' : 'off';
  // Hiding a form in use would turn the rest of the typing into shortcuts. The lists wait until it is left.
  if (document.activeElement.closest('.lower form:not([hidden])')) return;
  const setting = `${settings.lists}|${settings.quiet_focus}`;
  const phase = `${timer.phase}|${timer.status}`;
  listsOverride = carryOverride(listsOverride, { settingChanged: setting !== settingKey, timerChanged: phase !== timerKey });
  settingKey = setting;
  timerKey = phase;
  const visible = listsVisible(settings, timer, listsOverride);
  const lists = visible ? 'on' : 'off';
  if (root.dataset.lists === lists) return;
  // The readout grows or shrinks with the room; let it glide only for this change.
  if (root.dataset.lists) {
    root.classList.add('lists-moving');
    setTimeout(() => root.classList.remove('lists-moving'), 600);
  }
  root.dataset.lists = lists;
  listsButton.setAttribute('aria-pressed', String(visible));
}

function showLists(visible = true) {
  listsOverride = visible;
  applyLists();
}

const PEEK_MS = 2500;
// A control loses the focus when it hides, so the keyboard gets more time to use it.
const KEYBOARD_PEEK_MS = 10000;

// In quiet focus, using the pointer, pressing Tab or changing the volume brings the rest back for a moment.
let peekTimer = 0;
function peek(ms = PEEK_MS) {
  if (root.dataset.quiet !== 'on') return;
  root.classList.add('peek');
  clearTimeout(peekTimer);
  peekTimer = setTimeout(() => root.classList.remove('peek'), ms);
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
  const { settings } = snap;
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
  syncIdlePrompt(snap);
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

const typing = (el) => el.matches?.('input, textarea, select, option, [contenteditable]');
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
    if (closeTopmost()) {
      e.preventDefault();
      applyLists();
    }
    return;
  }
  if (e.key === 'Tab') peek(KEYBOARD_PEEK_MS);
  if (e.defaultPrevented || typing(e.target) || sheetOpen() || !idlePrompt.hidden) return;
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    e.preventDefault();
    peek();
    nudgeLevel(e.key === 'ArrowUp' ? 1 : -1);
    return;
  }
  if (e.code === 'Space' && !pressable(e.target)) {
    e.preventDefault();
    if (!e.repeat) togglePrimary();
    return;
  }
  const action = SHORTCUTS[shortcutKey(e.key)];
  if (action && !e.repeat) {
    e.preventDefault();
    action();
  }
}

/** Asks about time without input for as long as the core has some that nobody has explained. */
function syncIdlePrompt({ away, settings }) {
  const asking = away.length > 0;
  const appears = asking && idlePrompt.hidden;
  if (asking) setText($('#idle-text'), awayText(away, settings.hour24));
  idlePrompt.hidden = !asking;
  if (!appears) return;
  // An open panel would cover the question. A field in it is left first, or closing may keep the focus there.
  const panel = document.querySelector(':popover-open');
  if (panel?.contains(document.activeElement)) document.activeElement.blur();
  panel?.hidePopover();
  closeSheet();
  // Not on a button: the next Space or Enter would answer before the question is read.
  if (!typing(document.activeElement)) idlePrompt.focus();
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
  initTasks();
  initDeadlines();
  initNotes();
  initSettings();
  initSetup();
  initSound();
  initHistory();
  initTips();
  for (const [id, stillWorking] of [['#idle-yes', true], ['#idle-no', false]]) {
    // The next question can follow at once; the second half of a double click must not answer it unread.
    $(id).addEventListener('click', (e) => e.detail < 2 && api.idleAnswer(stillWorking));
  }
  // A click on an answer leaves the focus in a note or task that is being typed, or the rest would run as shortcuts.
  idlePrompt.addEventListener('mousedown', (e) => e.preventDefault());
  $('#btn-week').addEventListener('click', openHistory);
  listsButton.addEventListener('click', (e) => {
    if (e.detail) listsButton.blur();
    showLists(root.dataset.lists !== 'on');
  });
  if (/Mac/.test(navigator.platform)) {
    for (const key of document.querySelectorAll('kbd')) key.textContent = keyLabel(key.textContent, true);
  }
  document.addEventListener('keydown', onKey);
  for (const type of ['pointermove', 'wheel']) document.addEventListener(type, () => peek(), { passive: true });
  // Enter and Space click a button as well, with no click count.
  document.addEventListener('click', (e) => peek(e.detail ? PEEK_MS : KEYBOARD_PEEK_MS));
  $('.lower').addEventListener('focusout', () => setTimeout(applyLists));
  // The webview's own menu (Back, Reload, Inspect) has no place in the app.
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  $('#mini').addEventListener('dblclick', () => api.setMode('board'));

  apply(await api.snapshot());
  on('snapshot', apply);
  on('phase-ended', onPhaseEnded);
  on('note-prompt', () => { closeSheet(); openNoteForm(); });
}

boot();
