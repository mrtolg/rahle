import { api } from './api.js';
import { $, h, icon, keepFocus, toggleForm } from './dom.js';
import { countdownText, durationText, parseHours } from './format.js';

const MAX_VISIBLE = 3;
const list = $('#dl-list');
const form = $('#dl-form');
const title = $('#dl-title');
const at = $('#dl-at');
const hours = $('#dl-hours');

function paceText(pace) {
  if (!pace) return null;
  if (pace.remaining_ms <= 0) return 'hedef tamam';
  return `günde ~${durationText(pace.needed_today_ms)} · bugün ${durationText(pace.done_today_ms)}`;
}

export function renderDeadlines({ deadlines, pace }, now) {
  const upcoming = deadlines.filter((d) => d.at_ms > now).sort((a, b) => a.at_ms - b.at_ms).slice(0, MAX_VISIBLE);
  keepFocus(list, () => {
    const rows = upcoming.map((d) => {
      const line = paceText(pace.find((p) => p.deadline_id === d.id));
      return h('li', { 'data-id': d.id },
        h('span', { class: 'title', text: d.title }),
        h('span', { class: 'when num', text: countdownText(d.at_ms - now), title: new Date(d.at_ms).toLocaleString('tr-TR') }),
        h('button', {
          class: 'icon remove', type: 'button', 'data-key': `d${d.id}-remove`, 'aria-label': `${d.title}: sil`,
        }, icon('close')),
        line && h('span', { class: 'pace', text: line }),
      );
    });
    if (!rows.length) rows.push(h('li', { class: 'empty' }, 'Yaklaşan sınav yok. Eklemek için ', h('kbd', { text: 'D' })));
    list.replaceChildren(...rows);
  });
}

export const openDeadlineForm = () => toggleForm(form, true);
export const closeDeadlineForm = () => {
  if (form.hidden) return false;
  toggleForm(form, false);
  form.reset();
  hours.setCustomValidity('');
  return true;
};

export function initDeadlines() {
  $('#btn-dl-add').addEventListener('click', openDeadlineForm);
  list.addEventListener('click', (e) => {
    const btn = e.target.closest('button.remove');
    if (btn) api.deadlineRemove(Number(btn.closest('li').dataset.id));
  });
  hours.addEventListener('input', () => hours.setCustomValidity(''));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const target = parseHours(hours.value);
    if (Number.isNaN(target)) {
      hours.setCustomValidity('Saat olarak bir sayı yaz, örneğin 12 ya da 1,5');
      hours.reportValidity();
      return;
    }
    const atMs = new Date(at.value).getTime();
    if (!title.value.trim() || Number.isNaN(atMs)) return;
    api.deadlineAdd(title.value.trim(), atMs, target);
    closeDeadlineForm();
  });
}
