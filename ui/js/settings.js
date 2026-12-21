import { api } from './api.js';
import { $, h } from './dom.js';
import { createSheet } from './sheet.js';
import { state } from './state.js';

const SOUNDS = [['off', 'Kapalı'], ['brown', 'Kahverengi gürültü'], ['pink', 'Pembe gürültü'], ['rain', 'Yağmur']];

const ACCENTS = [['amber', 'Kehribar'], ['blue', 'Mavi'], ['teal', 'Turkuaz'], ['green', 'Yeşil'], ['purple', 'Mor'], ['graphite', 'Grafit']];

const GROUPS = [
  ['Görünüm', [
    { key: 'theme', label: 'Tema', type: 'select', options: [['system', 'Sistemle aynı'], ['light', 'Açık'], ['dark', 'Koyu']] },
    { key: 'accent', label: 'Renk', type: 'swatch', options: ACCENTS },
    { key: 'clock_face', label: 'Saat yüzü', type: 'select', options: [['plain', 'Yalın'], ['flip', 'Yaprak'], ['roll', 'Kayan'], ['words', 'Sözle']] },
    { key: 'hero_timer', label: 'Seans sürerken kalan süreyi büyük göster', type: 'check' },
    { key: 'lists', label: 'Görevler ve sınavlar', type: 'select', options: [['always', 'Hep görünsün'], ['idle', 'Odak sürerken gizle'], ['hidden', 'Gizli kalsın']] },
  ]],
  ['Zamanlayıcı', [
    { key: 'timer_mode', label: 'Çalışma biçimi', type: 'select', options: [['pomodoro', 'Geri sayım'], ['flow', 'Akış (yukarı sayar)']] },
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
    { key: 'chime', label: 'Faz bitince zil çal', type: 'check' },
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
const controls = new Map();

function update(key, value) {
  const next = { ...state.snap.settings, [key]: value };
  if (next.day_end_hour <= next.day_start_hour) return false;
  api.settingsUpdate(next);
  return true;
}

function control(field) {
  const id = `set-${field.key}`;
  const common = { id, 'data-key': id };
  if (field.type === 'select') {
    const el = h('select', common, field.options.map(([value, text]) => h('option', { value, text })));
    el.addEventListener('change', () => update(field.key, el.value));
    return el;
  }
  if (field.type === 'swatch') {
    const el = h('div', { ...common, class: 'swatches', role: 'radiogroup', 'aria-label': field.label },
      field.options.map(([value, text]) => h('button', {
        class: 'swatch', type: 'button', role: 'radio', 'data-value': value, 'data-key': `${id}-${value}`,
        'aria-label': text, 'data-tip': text, style: `--c: var(--${value})`,
      })));
    el.addEventListener('click', (e) => {
      const picked = e.target.closest('.swatch');
      if (picked) update(field.key, picked.dataset.value);
    });
    return el;
  }
  if (field.type === 'check') {
    const el = h('input', { ...common, type: 'checkbox', role: 'switch' });
    el.addEventListener('change', () => update(field.key, el.checked));
    return el;
  }
  if (field.type === 'range') {
    const el = h('input', { ...common, type: 'range', min: 0, max: 1, step: 0.05 });
    el.addEventListener('change', () => update(field.key, Number(el.value)));
    return el;
  }
  const el = h('input', { ...common, type: 'number', min: field.min, max: field.max, step: 1 });
  el.addEventListener('change', () => {
    const value = Math.round(Number(el.value));
    const ok = Number.isFinite(value) && value >= field.min && value <= field.max && update(field.key, value);
    if (!ok) syncSettings(state.snap.settings, true);
  });
  return el;
}

export function syncSettings(settings, force = false) {
  for (const [key, el] of controls) {
    if (!force && el === document.activeElement) continue;
    if (el.classList.contains('swatches')) {
      for (const swatch of el.children) swatch.setAttribute('aria-checked', String(swatch.dataset.value === settings[key]));
    } else if (el.type === 'checkbox') el.checked = settings[key];
    else el.value = settings[key];
  }
}

export function openSettings() {
  syncSettings(state.snap.settings, true);
  sheet.show();
}

export function initSettings() {
  const body = $('#sheet-body');
  for (const [name, fields] of GROUPS) {
    const rows = fields.map((field) => {
      const el = control(field);
      controls.set(field.key, el);
      const label = field.type === 'swatch' ? h('span', { class: 'label', text: field.label }) : h('label', { for: el.id, text: field.label });
      return h('div', { class: `field field-${field.type}` }, label, el);
    });
    body.append(h('fieldset', {}, h('legend', { text: name }), rows));
  }
  $('#btn-settings').addEventListener('click', openSettings);
}
