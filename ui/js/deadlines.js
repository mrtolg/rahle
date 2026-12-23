import { api } from './api.js';
import { createDatePicker } from './datepicker.js';
import { $, h, icon, keepFocus, toggleForm } from './dom.js';
import { countdownText, durationText, parseHours } from './format.js';
import { moreRow } from './more.js';
import { state } from './state.js';
import { offerUndo } from './toast.js';

const MAX_VISIBLE = 3;
const list = $('#dl-list');
const form = $('#dl-form');
const title = $('#dl-title');
const at = createDatePicker($('#dl-at'), $('#dl-cal'));
const hours = $('#dl-hours');
const addButton = $('#btn-dl-add');

const SOON_MS = 48 * 3600e3;
const SVG = 'http://www.w3.org/2000/svg';
let expanded = false;

function clockGlyph() {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'clock');
  svg.innerHTML = '<circle cx="8" cy="8" r="6"/><path d="M8 4.8V8l2.2 1.4"/>';
  return svg;
}

/** Bullet-style meter: the track is today's share, the fill is what is done so far. */
function paceView(pace) {
  if (!pace) return null;
  if (pace.remaining_ms <= 0) return h('span', { class: 'pace', text: 'hedef tamam' });
  const needed = pace.needed_today_ms;
  const done = pace.done_today_ms;
  const full = needed <= 0 || done >= needed;
  const frac = full ? 1 : done / needed;
  const caption = full ? 'bugünkü pay tamam' : `bugün ${durationText(done)} / ${durationText(needed)}`;
  const fill = h('span', { class: 'pace-fill' });
  fill.style.setProperty('--w', frac.toFixed(4));
  return h('span', { class: 'pace' },
    h('span', {
      class: 'pace-track', role: 'meter', 'aria-label': 'Bugünkü pay', 'aria-valuemin': '0', 'aria-valuemax': '100',
      'aria-valuenow': String(Math.round(frac * 100)), 'aria-valuetext': caption,
    }, fill),
    h('span', { class: 'pace-text num', text: caption }));
}

export function renderDeadlines({ deadlines, pace }, now) {
  const upcoming = deadlines.filter((d) => d.at_ms > now).sort((a, b) => a.at_ms - b.at_ms);
  const shown = expanded ? upcoming : upcoming.slice(0, MAX_VISIBLE);
  keepFocus(list, () => {
    const rows = shown.map((d) => {
      const meter = paceView(pace.find((p) => p.deadline_id === d.id));
      const soon = d.at_ms - now < SOON_MS;
      return h('li', { 'data-id': d.id },
        h('span', { class: 'title', text: d.title }),
        h('span', { class: soon ? 'when num soon' : 'when num', title: new Date(d.at_ms).toLocaleString('tr-TR') },
          soon ? clockGlyph() : null, countdownText(d.at_ms - now)),
        h('button', {
          class: 'icon remove', type: 'button', 'data-act': 'remove', 'data-key': `d${d.id}-remove`, 'aria-label': `${d.title}: sil`,
        }, icon('close')),
        meter,
      );
    });
    if (upcoming.length > MAX_VISIBLE) rows.push(moreRow(upcoming.length - MAX_VISIBLE, 'sınav', expanded));
    list.replaceChildren(...rows);
  });
}

export function openDeadlineForm() {
  addButton.hidden = true;
  toggleForm(form, true);
}

export const closeDeadlineForm = () => {
  if (form.hidden) return false;
  toggleForm(form, false);
  addButton.hidden = false;
  form.reset();
  at.reset();
  hours.setCustomValidity('');
  return true;
};

export function initDeadlines() {
  addButton.addEventListener('click', openDeadlineForm);
  list.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    if (btn.dataset.act === 'more') {
      if (e.detail) btn.blur();
      expanded = !expanded;
      renderDeadlines(state.snap, Date.now());
      return;
    }
    const id = Number(btn.closest('li').dataset.id);
    const deadline = state.snap.deadlines.find((d) => d.id === id);
    api.deadlineRemove(id);
    if (deadline) offerUndo('Sınav silindi', () => api.deadlineRestore(deadline));
  });
  hours.addEventListener('input', () => hours.setCustomValidity(''));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const target = parseHours(hours.value);
    if (Number.isNaN(target)) {
      hours.setCustomValidity('Toplam çalışma süresini saat olarak yaz, örneğin 12 ya da 1,5');
      hours.reportValidity();
      return;
    }
    if (!title.value.trim()) return;
    if (at.value === null) {
      at.open();
      return;
    }
    api.deadlineAdd(title.value.trim(), at.value, target);
    closeDeadlineForm();
  });
}
