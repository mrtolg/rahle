import { api } from './api.js';
import { $, h, icon, keepFocus, toggleForm } from './dom.js';
import { parseTaskInput } from './format.js';
import { state } from './state.js';

const MAX_VISIBLE = 7;
const list = $('#task-list');
const form = $('#task-form');
const input = $('#task-input');
let onSelect = () => {};

function row(task, selected) {
  return h('li', { 'data-id': task.id, class: `${task.done ? 'done' : ''} ${selected ? 'selected' : ''}` },
    h('button', {
      class: 'check', type: 'button', 'data-act': 'toggle', 'data-key': `t${task.id}-toggle`,
      'aria-pressed': String(task.done), 'aria-label': `${task.title}: bitti olarak işaretle`,
    }, icon('check')),
    h('button', {
      class: 'pick', type: 'button', 'data-act': 'pick', 'data-key': `t${task.id}-pick`,
      'aria-pressed': String(selected), title: selected ? 'Seçimi kaldır' : 'Seansı bu görevle başlat',
    }, h('span', { class: 'title', text: task.title }), task.subject && h('span', { class: 'subject', text: task.subject })),
    h('button', {
      class: 'icon remove', type: 'button', 'data-act': 'remove', 'data-key': `t${task.id}-remove`,
      'aria-label': `${task.title}: sil`,
    }, icon('close')),
  );
}

export function renderTasks({ tasks }) {
  if (!tasks.some((t) => t.id === state.selectedTaskId)) state.selectedTaskId = null;
  keepFocus(list, () => {
    const rows = tasks.slice(0, MAX_VISIBLE).map((t) => row(t, t.id === state.selectedTaskId));
    if (!tasks.length) rows.push(h('li', { class: 'empty' }, 'Bugün için bir görev ekle: ', h('kbd', { text: 'T' })));
    if (tasks.length > MAX_VISIBLE) rows.push(h('li', { class: 'more', text: `+${tasks.length - MAX_VISIBLE} görev daha` }));
    list.replaceChildren(...rows);
  });
}

export const openTaskForm = () => toggleForm(form, true);
export const closeTaskForm = () => {
  if (form.hidden) return false;
  toggleForm(form, false);
  input.value = '';
  return true;
};

export function initTasks(selectCallback) {
  onSelect = selectCallback;
  $('#btn-task-add').addEventListener('click', openTaskForm);
  list.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const id = Number(btn.closest('li').dataset.id);
    if (btn.dataset.act === 'toggle') api.taskToggle(id);
    else if (btn.dataset.act === 'remove') api.taskRemove(id);
    else {
      state.selectedTaskId = state.selectedTaskId === id ? null : id;
      onSelect();
    }
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const parsed = parseTaskInput(input.value);
    if (!parsed) return;
    api.taskAdd(parsed.title, parsed.subject);
    closeTaskForm();
  });
}
