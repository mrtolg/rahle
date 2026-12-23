import { api } from './api.js';
import { $, h } from './dom.js';
import { createFace } from './faces.js';
import { buildField } from './fields.js';
import { clockParts } from './format.js';
import { ACCENTS, FACE_NAMES, SOUNDS, THEMES } from './options.js';
import { PLANS, planOf, planText, withPlan } from './plans.js';
import { previewChime } from './sound.js';
import { state } from './state.js';
import { remainingWords, timeWords } from './words.js';

const MIN = 60e3;

const el = $('#setup');
const app = $('#app');
const title = $('#setup-title');
const hint = $('#setup-hint');
const fieldsEl = $('#setup-fields');
const dots = $('#setup-dots');
const count = $('#setup-count');
const back = $('#setup-back');
const next = $('#setup-next');
const faceMount = $('#setup-face');

// "Kendi planım" stays chosen even while its numbers happen to match a ready-made plan.
let customPlan = false;
const shownPlan = (settings) => (customPlan && settings.timer_mode !== 'flow' ? 'custom' : planOf(settings));
const isCustom = (settings) => shownPlan(settings) === 'custom';

const PLAN_CHOICES = [
  ...PLANS.map((plan) => [plan.id, plan.name, planText(plan)]),
  ['flow', 'Akış', 'Süre yok, sen bitirince mola başlar'],
  ['custom', 'Kendi planım', 'Süreleri kendin gir'],
];

const STEPS = [
  {
    title: 'Görünümü seç',
    hint: 'Üç kısa adım. Hepsini sonra Ayarlar’dan değiştirebilirsin.',
    fields: [
      { key: 'theme', label: 'Tema', type: 'segmented', options: THEMES },
      { key: 'accent', label: 'Renk', type: 'swatch', options: ACCENTS },
      { key: 'clock_face', label: 'Saat yüzü', type: 'segmented', options: FACE_NAMES },
      { key: 'hour24', label: '24 saat biçimi', type: 'check' },
    ],
  },
  {
    title: 'Çalışma planını seç',
    hint: 'Hazır bir plan seç ya da süreleri kendin gir.',
    showsPlan: true,
    fields: [
      {
        key: 'plan', label: 'Çalışma planı', type: 'list', options: PLAN_CHOICES, read: shownPlan,
        write: (settings, id) => { customPlan = id === 'custom'; return withPlan(settings, id); },
      },
      { key: 'focus_min', label: 'Odak süresi (dk)', type: 'number', min: 1, max: 180, when: isCustom },
      { key: 'short_break_min', label: 'Kısa mola (dk)', type: 'number', min: 1, max: 60, when: isCustom },
      { key: 'long_break_min', label: 'Uzun mola (dk)', type: 'number', min: 1, max: 90, when: isCustom },
      { key: 'long_every', label: 'Kaç odaktan sonra uzun mola', type: 'number', min: 2, max: 12, when: isCustom },
      { key: 'auto_advance', label: 'Odak ve molalar kendiliğinden başlasın', type: 'check' },
    ],
  },
  {
    title: 'Bildirim ve ses',
    hint: 'Bildirim görünmezse sistemin bildirim ayarlarına bak.',
    fields: [
      { key: 'notify', label: 'Odak ya da mola bitince bildirim göster', type: 'check', action: { label: 'Dene', run: () => api.notifyTest() } },
      { key: 'chime', label: 'Zamanlayıcı sesleri', type: 'check', action: { label: 'Dinle', run: previewChime } },
      { key: 'sound', label: 'Ortam sesi', type: 'select', options: SOUNDS },
      { key: 'idle_check', label: 'Uzun süre hareketsiz kalınca sor', type: 'check' },
      { key: 'autostart', label: 'Bilgisayar açılınca Rahle’yi aç', type: 'check' },
    ],
  },
];

let step = 0;
let built = [];
let face = null;
let faceKind = '';

export const setupOpen = () => !el.hidden;

/** The readout in the chosen face: the time of day, or the plan's focus length on the plan step. */
function renderPreview(now = new Date()) {
  const { settings } = state.snap;
  if (settings.clock_face !== faceKind) {
    faceKind = settings.clock_face;
    face = createFace(faceKind, faceMount);
  }
  if (STEPS[step].showsPlan) {
    const ms = settings.timer_mode === 'flow' ? 0 : settings.focus_min * MIN;
    const minutes = String(Math.round(ms / MIN)).padStart(2, '0');
    face.render({ text: `${minutes}:00`, lines: ms ? remainingWords(ms) : ['sıfırdan', 'yukarı sayar'] });
  } else {
    face.render({ text: clockParts(now, { hour24: settings.hour24, seconds: false }).hm, lines: timeWords(now) });
  }
}

function show(index) {
  step = index;
  const current = STEPS[step];
  title.textContent = current.title;
  hint.textContent = current.hint;
  built = current.fields.map((field) => buildField(field, 'setup'));
  fieldsEl.replaceChildren(...built.map((f) => f.row));
  // Restart the short entrance so each step is seen to arrive.
  fieldsEl.style.animation = 'none';
  void fieldsEl.offsetWidth;
  fieldsEl.style.animation = '';
  dots.replaceChildren(...STEPS.map((_, i) => h('li', { class: i === step ? 'on' : null })));
  count.textContent = `Adım ${step + 1} / ${STEPS.length}`;
  back.hidden = step === 0;
  next.textContent = step === STEPS.length - 1 ? 'Bitir' : 'Devam';
  for (const f of built) f.sync(state.snap.settings, true);
  renderPreview();
}

/** Opens the setup until it has been finished or skipped, and keeps its controls in step. */
export function syncSetup(snap) {
  const open = !snap.settings.setup_done;
  if (open && el.hidden) {
    customPlan = planOf(snap.settings) === 'custom';
    el.hidden = false;
    app.inert = true;
    show(0);
    el.focus();
  } else if (!open && !el.hidden) {
    el.hidden = true;
    app.inert = false;
  }
  if (!open) return;
  for (const f of built) f.sync(snap.settings);
  renderPreview();
}

export function tickSetup(now) {
  if (setupOpen()) renderPreview(now);
}

const finish = () => api.settingsUpdate({ ...state.snap.settings, setup_done: true });

export function initSetup() {
  $('#setup-skip').addEventListener('click', finish);
  back.addEventListener('click', () => show(step - 1));
  next.addEventListener('click', () => (step === STEPS.length - 1 ? finish() : show(step + 1)));
}
