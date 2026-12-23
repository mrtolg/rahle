import { api } from './api.js';
import { $, h, setText } from './dom.js';
import { levelText, stepLevel } from './level.js';
import { SOUNDS } from './options.js';
import { state } from './state.js';

const SAVE_DELAY_MS = 400;
const LEVEL_SHOWN_MS = 1500;
const WHEEL_STEP = 60;
// The tiles stand in rows of four.
const TILE_STEPS = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -4, ArrowDown: 4 };

const PICTURES = {
  off: 'M3.5 8v4h2.8l3.7 3V5L6.3 8zM13 8l4 4M17 8l-4 4',
  rain: 'M6 11.5a3 3 0 0 1 .2-6 4.1 4.1 0 0 1 7.8 1 2.6 2.6 0 0 1 0 5zM7 14l-.8 2.3M10.5 14l-.8 2.3M14 14l-.8 2.3',
  fire: 'M10.3 2.5c.3 3 4.2 4.3 4.2 8.5a4.5 4.5 0 0 1-9 0c0-1.9 1-2.9 1.7-4.2.5 1.2 1 1.7 1.7 1.9.2-2.2.3-4.2 1.4-6.2z',
  stream: 'M3 6q1.75-1.8 3.5 0t3.5 0 3.5 0 3.5 0M3 10q1.75-1.8 3.5 0t3.5 0 3.5 0 3.5 0M3 14q1.75-1.8 3.5 0t3.5 0 3.5 0 3.5 0',
  waves: 'M2.5 15h15M2.5 15c1-6 4.5-9.5 9-9.5 3.3 0 5 1.8 5 3.7 0 1.6-1.2 2.5-2.5 2.5-1.4 0-2.2-.9-2.1-2.1',
  wind: 'M3 8h8.5a2.3 2.3 0 1 0-2.2-3M3 11.5h11.5a2.3 2.3 0 1 1-2.2 3M3 15h5',
  birds: 'M2.8 11.5c2-4 5-4 7.2 0 2.2-4 5.2-4 7.2 0',
  night: 'M15.8 11.9A6.4 6.4 0 1 1 8.1 4.2a5.2 5.2 0 0 0 7.7 7.7z',
  cafe: 'M4 8h9.5v4.5a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3zM13.5 9.3h1a1.9 1.9 0 0 1 0 3.8h-1M7.3 3.5v1.8M10.3 3.5v1.8',
  train: 'M6.5 3.5h7A1.5 1.5 0 0 1 15 5v7.5a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 5 12.5V5a1.5 1.5 0 0 1 1.5-1.5zM5 9h10M7.5 11.5h.01M12.5 11.5h.01M7 14l-1.5 2.5M13 14l1.5 2.5',
  brown: 'M4 8v4M7 5v10M10 7.5v5M13 4.5v11M16 8.5v3',
  pink: 'M4 9v2M7 7v6M10 5v10M13 7v6M16 9v2',
};

const button = $('#btn-sound');
const label = $('#snd-name');
const nudgedLabel = $('#snd-nudged');
const panel = $('#snd-panel');
const tiles = $('#snd-tiles');
const volume = $('#snd-vol');
const levelLabel = $('#snd-level');
let audio = null;
let applied = {};
// A level that is already heard but not saved yet.
let pending = null;
let saveTimer = 0;
let labelTimer = 0;

function use(method, ...args) {
  try {
    audio?.[method](...args);
  } catch (err) {
    console.warn('ses', method, err);
  }
}

function apply() {
  if (!audio || !state.snap) return;
  const { settings: s, timer: t } = state.snap;
  if (applied.sound !== s.sound) use('setKind', (applied.sound = s.sound));
  if (pending === null && applied.volume !== s.volume) use('setVolume', (applied.volume = s.volume));
  const duck = s.duck_on_break && t.phase !== 'focus' && t.status === 'running';
  if (applied.duck !== duck) use('duck', (applied.duck = duck));
}

const level = () => pending ?? state.snap.settings.volume;

function renderLabel(withLevel = false) {
  const { sound } = state.snap.settings;
  setText(label, sound === 'off' ? 'Ortam sesi kapalı' : SOUNDS.find(([value]) => value === sound)[1]);
  setText(nudgedLabel, levelText(level()));
  nudgedLabel.hidden = !withLevel;
  button.classList.toggle('muted', sound === 'off');
}

function renderLevel() {
  if (Number(volume.value) !== level()) volume.value = level();
  volume.style.setProperty('--v', level());
  volume.setAttribute('aria-valuetext', levelText(level()));
  setText(levelLabel, levelText(level()));
}

export function syncSound() {
  for (const tile of tiles.children) tile.setAttribute('aria-pressed', String(tile.dataset.value === state.snap.settings.sound));
  if (!labelTimer) renderLabel();
  renderLevel();
  apply();
}

/** Saves the level along with `changes`. The level stays pending until the answer is in, so a step pressed meanwhile starts from it. */
async function save(changes) {
  clearTimeout(saveTimer);
  const sent = pending;
  await api.settingsUpdate({ ...state.snap.settings, volume: level(), ...changes });
  if (pending === sent) pending = null;
}

/** Heard at once, saved when it settles, so a drag or a wheel spin is one write. */
function setLevel(next) {
  pending = next;
  use('setVolume', (applied.volume = next));
  renderLevel();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, SAVE_DELAY_MS);
}

/** Turns the ambient sound up (1) or down (-1) a step, and says so in the header. */
export function nudgeLevel(direction) {
  if (state.snap.settings.sound === 'off') return;
  setLevel(stepLevel(level(), direction));
  renderLabel(true);
  clearTimeout(labelTimer);
  labelTimer = setTimeout(() => { labelTimer = 0; renderLabel(); }, LEVEL_SHOWN_MS);
}

export const toggleSoundPanel = () => panel.togglePopover();

/** Plays one of the timer's cues: 'end', 'pause', 'resume' or 'reset'. */
export function chime(name = 'end') {
  if (state.snap?.settings.chime) use('chime', name);
}

/** Lets the setup play the phase-end cue even while the setting is off. */
export const previewChime = () => use('chime', 'end');

function picture(kind) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', PICTURES[kind]);
  svg.append(path);
  return svg;
}

function initWheel(el) {
  let turned = 0;
  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    turned += e.deltaY;
    if (Math.abs(turned) < WHEEL_STEP) return;
    nudgeLevel(turned < 0 ? 1 : -1);
    turned = 0;
  }, { passive: false });
}

export function initSound() {
  import('./audio/engine.js')
    .then((m) => {
      // Forgetting a sound that failed lets the next snapshot, or a click on its tile, try it again.
      audio = m.createAmbience(() => { applied.sound = null; });
      apply();
    })
    .catch((err) => console.warn('ses motoru yüklenemedi', err));
  tiles.append(...SOUNDS.map(([value, name]) =>
    h('button', { class: 'snd-tile', type: 'button', 'data-value': value }, picture(value), h('span', { text: name }))));
  tiles.addEventListener('click', (e) => {
    const tile = e.target.closest('.snd-tile');
    if (tile) save({ sound: tile.dataset.value });
  });
  tiles.addEventListener('keydown', (e) => {
    const step = TILE_STEPS[e.key];
    if (!step) return;
    e.preventDefault();
    tiles.children[[...tiles.children].indexOf(e.target) + step]?.focus();
  });
  volume.addEventListener('input', () => setLevel(Number(volume.value)));
  panel.addEventListener('toggle', (e) => {
    if (e.newState === 'open') tiles.querySelector('[aria-pressed="true"]')?.focus();
  });
  initWheel(button);
  initWheel(panel);
}
