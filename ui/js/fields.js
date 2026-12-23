import { api } from './api.js';
import { h } from './dom.js';
import { levelText } from './level.js';
import { state } from './state.js';

// Fields that pick one of a few options with buttons instead of a menu.
const CHOICE_CLASS = { swatch: 'swatches', segmented: 'segmented', list: 'choices' };

const sayLevel = (el) => el.setAttribute('aria-valuetext', levelText(Number(el.value)));
const read = (field, settings) => (field.read ? field.read(settings) : settings[field.key]);

function commit(field, value) {
  const current = state.snap.settings;
  const next = field.write ? field.write(current, value) : { ...current, [field.key]: value };
  if (next.day_end_hour <= next.day_start_hour) return false;
  api.settingsUpdate(next);
  return true;
}

function choiceButton(field, id, [value, text, note]) {
  const common = { type: 'button', role: 'radio', 'data-value': value, 'data-key': `${id}-${value}` };
  if (field.type === 'swatch') {
    return h('button', { ...common, class: 'swatch', 'aria-label': text, 'data-tip': text, style: `--c: var(--${value})` });
  }
  if (field.type === 'list') {
    return h('button', { ...common, class: 'choice' }, h('span', { class: 'choice-name', text }), h('span', { class: 'choice-note', text: note }));
  }
  return h('button', { ...common, class: 'seg', text });
}

function control(field, id, resync) {
  const common = { id, 'data-key': id };
  if (field.type in CHOICE_CLASS) {
    const el = h('div', { ...common, class: CHOICE_CLASS[field.type], role: 'radiogroup', 'aria-label': field.label },
      field.options.map((option) => choiceButton(field, id, option)));
    el.addEventListener('click', (e) => {
      const picked = e.target.closest('[role="radio"]');
      if (picked) commit(field, picked.dataset.value);
    });
    return el;
  }
  if (field.type === 'select') {
    const el = h('select', common, field.options.map(([value, text]) => h('option', { value, text })));
    el.addEventListener('change', () => commit(field, el.value));
    return el;
  }
  if (field.type === 'check') {
    const el = h('input', { ...common, type: 'checkbox', role: 'switch' });
    el.addEventListener('change', () => commit(field, el.checked));
    return el;
  }
  if (field.type === 'range') {
    const el = h('input', { ...common, type: 'range', min: 0, max: 1, step: 0.05 });
    el.addEventListener('input', () => sayLevel(el));
    el.addEventListener('change', () => commit(field, Number(el.value)));
    return el;
  }
  const el = h('input', { ...common, type: 'number', min: field.min, max: field.max, step: 1 });
  el.addEventListener('change', () => {
    // Out of range goes to the nearest limit; an empty field and an end hour before the start go back.
    const value = Math.min(field.max, Math.max(field.min, Math.round(Number(el.value))));
    if (el.value && commit(field, value)) el.value = value;
    else resync();
  });
  return el;
}

/**
 * Builds the row for one setting. A field is `{ key, label, type }` plus what its type needs;
 * `read` and `write` replace the plain `settings[key]` access, `when` hides the row, and
 * `action` adds a small button beside the control.
 */
export function buildField(field, prefix) {
  const grouped = field.type in CHOICE_CLASS;
  const sync = (settings, force = false) => {
    row.hidden = field.when ? !field.when(settings) : false;
    if (!force && el === document.activeElement) return;
    const value = read(field, settings);
    if (grouped) {
      for (const option of el.children) option.setAttribute('aria-checked', String(option.dataset.value === value));
    } else if (el.type === 'checkbox') el.checked = value;
    else el.value = value;
    if (field.type === 'range') sayLevel(el);
  };
  const el = control(field, `${prefix}-${field.key}`, () => sync(state.snap.settings, true));

  const label = grouped ? h('span', { class: 'label', text: field.label }) : h('label', { for: el.id, text: field.label });
  const action = field.action && h('button', { class: 'text', type: 'button', text: field.action.label });
  action?.addEventListener('click', field.action.run);
  // A list of choices is wide enough to say what it is for; its label stays with the group.
  const row = h('div', { class: `field field-${field.type}` }, field.type === 'list' ? null : label, action, el);
  return { row, sync };
}
