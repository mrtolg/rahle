import { api } from './api.js';
import { $, h } from './dom.js';
import { buildField } from './fields.js';
import { PLANS, planOf, withPlan } from './plans.js';
import { createSheet } from './sheet.js';
import { state } from './state.js';

export const SOUNDS = [['off', 'Kapalı'], ['brown', 'Kahverengi gürültü'], ['pink', 'Pembe gürültü'], ['rain', 'Yağmur']];

export const ACCENTS = [['amber', 'Kehribar'], ['blue', 'Mavi'], ['teal', 'Turkuaz'], ['green', 'Yeşil'], ['purple', 'Mor'], ['graphite', 'Grafit']];

export const THEMES = [['system', 'Sistemle aynı'], ['light', 'Açık'], ['dark', 'Koyu']];
export const FACE_NAMES = [['plain', 'Yalın'], ['flip', 'Yaprak'], ['roll', 'Kayan'], ['words', 'Sözle']];

const PLAN_OPTIONS = [
  ...PLANS.map((p) => [p.id, `${p.name} (${p.focus}/${p.short})`]),
  ['flow', 'Akış (yukarı sayar)'],
  ['custom', 'Kendi ayarım'],
];

const GROUPS = [
  ['Görünüm', [
    { key: 'theme', label: 'Tema', type: 'select', options: THEMES },
    { key: 'accent', label: 'Renk', type: 'swatch', options: ACCENTS },
    { key: 'clock_face', label: 'Saat yüzü', type: 'select', options: FACE_NAMES },
    { key: 'hero_timer', label: 'Seans sürerken kalan süreyi büyük göster', type: 'check' },
    { key: 'lists', label: 'Görevler ve sınavlar', type: 'select', options: [['always', 'Hep görünsün'], ['idle', 'Odak sürerken gizle'], ['hidden', 'Gizli kalsın']] },
  ]],
  ['Zamanlayıcı', [
    { key: 'plan', label: 'Plan', type: 'select', options: PLAN_OPTIONS, read: planOf, write: withPlan },
    { key: 'focus_min', label: 'Odak süresi (dk)', type: 'number', min: 1, max: 180 },
    { key: 'short_break_min', label: 'Kısa mola (dk)', type: 'number', min: 1, max: 60 },
    { key: 'long_break_min', label: 'Uzun mola (dk)', type: 'number', min: 1, max: 90 },
    { key: 'long_every', label: 'Uzun mola her şu kadar odakta', type: 'number', min: 2, max: 12 },
    { key: 'auto_advance', label: 'Sonraki faza kendiliğinden geç', type: 'check' },
  ]],
  ['Saat', [
    { key: 'hour24', label: '24 saat biçimi', type: 'check' },
    { key: 'show_seconds', label: 'Saniyeyi göster', type: 'check' },
    { key: 'day_start_hour', label: 'Gün çizgisi başlangıcı (saat)', type: 'number', min: 0, max: 22 },
    { key: 'day_end_hour', label: 'Gün çizgisi bitişi (saat)', type: 'number', min: 1, max: 24 },
    { key: 'night_dim', label: 'Geceleri kıs, yanma korumasını aç', type: 'check' },
  ]],
  ['Ses', [
    { key: 'sound', label: 'Ortam sesi', type: 'select', options: SOUNDS },
    { key: 'volume', label: 'Ses düzeyi', type: 'range' },
    { key: 'duck_on_break', label: 'Molada sesi kıs', type: 'check' },
    { key: 'chime', label: 'Zamanlayıcı sesleri', type: 'check' },
    { key: 'notify', label: 'Faz bitince bildirim göster', type: 'check' },
  ]],
  ['Davranış', [
    { key: 'idle_check', label: 'Boşta kalınca sor', type: 'check' },
    { key: 'idle_minutes', label: 'Boşta süresi (dk)', type: 'number', min: 1, max: 120 },
    { key: 'break_scene', label: 'Mola sahnesi', type: 'check' },
    { key: 'best_hours', label: 'Verimli saatlerimi göster', type: 'check' },
    { key: 'autostart', label: 'Windows açılınca başlat', type: 'check' },
  ]],
];

const sheet = createSheet($('#sheet'));
const fields = [];

export function syncSettings(settings, force = false) {
  for (const field of fields) field.sync(settings, force);
}

export function openSettings() {
  syncSettings(state.snap.settings, true);
  sheet.show();
}

export function initSettings() {
  const body = $('#sheet-body');
  for (const [name, list] of GROUPS) {
    const built = list.map((field) => buildField(field, 'set'));
    fields.push(...built);
    body.append(h('fieldset', {}, h('legend', { text: name }), built.map((f) => f.row)));
  }
  $('#btn-settings').addEventListener('click', openSettings);
  $('#btn-setup').addEventListener('click', () => {
    sheet.hide();
    api.settingsUpdate({ ...state.snap.settings, setup_done: false });
  });
}
