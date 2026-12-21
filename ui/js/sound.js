import { api } from './api.js';
import { $ } from './dom.js';
import { state } from './state.js';

const kind = $('#snd-kind');
const volume = $('#snd-vol');
const volumeWrap = $('#snd-vol-wrap');
let audio = null;
let applied = {};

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
  if (applied.volume !== s.volume) use('setVolume', (applied.volume = s.volume));
  const duck = s.duck_on_break && t.phase !== 'focus' && t.status === 'running';
  if (applied.duck !== duck) use('duck', (applied.duck = duck));
}

export function syncSound() {
  const { settings } = state.snap;
  if (document.activeElement !== kind) kind.value = settings.sound;
  if (document.activeElement !== volume) volume.value = settings.volume;
  volumeWrap.hidden = settings.sound === 'off';
  apply();
}

/** Plays one of the timer's cues: 'end', 'pause', 'resume' or 'reset'. */
export function chime(name = 'end') {
  if (state.snap?.settings.chime) use('chime', name);
}

/** Lets the setup play the phase-end cue even while the setting is off. */
export const previewChime = () => use('chime', 'end');

export function initSound() {
  import('./audio/engine.js')
    .then((m) => { audio = m.createAmbience(); apply(); })
    .catch((err) => console.warn('ses motoru yüklenemedi', err));
  kind.addEventListener('change', () => api.settingsUpdate({ ...state.snap.settings, sound: kind.value }));
  volume.addEventListener('input', () => use('setVolume', Number(volume.value)));
  volume.addEventListener('change', () => {
    applied.volume = Number(volume.value);
    api.settingsUpdate({ ...state.snap.settings, volume: applied.volume });
  });
}
