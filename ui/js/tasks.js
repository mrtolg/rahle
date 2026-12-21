import { api } from './api.js';
import { $, h, icon, keepFocus } from './dom.js';
import { durationText, parseTaskInput } from './format.js';
import { state } from './state.js';
import { offerUndo } from './toast.js';

const MAX_VISIBLE = 7;
const list = $('#task-list');
const form = $('#task-form');
const input = $('#task-input');
const addButton = $('#btn-task-add');
const spentHead = $('#task-spent-head');
let onSelect = () => {};

function row(task, selected, spentMs) {
  return h('li', { 'data-id': task.id, class: `${task.done ? 'done' : ''} ${selected ? 'selected' : ''}` },
    h('button', {
      class: 'check', type: 'button', 'data-act': 'toggle', 'data-key': `t${task.id}-toggle`,
      'aria-pressed': String(task.done), 'aria-label': `${task.title}: bitti olarak işaretle`,
    }, icon('check')),
    h('button', {
      class: 'pick', type: 'button', 'data-act': 'pick', 'data-key': `t${task.id}-pick`,
      'aria-pressed': String(selected), title: selected ? 'Seçimi kaldır' : 'Seansı bu görevle başlat',
    }, h('span', { class: 'title', text: task.title })),
    task.subject ? h('span', { class: 'tag', text: task.subject }) : h('span'),
    h('span', { class: 'spent num', text: spentMs >= 60000 ? durationText(spentMs) : '' }),
    h('button', {
      class: 'icon remove', type: 'button', 'data-act': 'remove', 'data-key': `t${task.id}-remove`,
      'aria-label': `${task.title}: sil`,
    }, icon('close')),
  );
}

export function renderTasks({ tasks, today }) {
  if (!tasks.some((t) => t.id === state.selectedTaskId)) state.selectedTaskId = null;
  const spent = new Map((today.by_task ?? []).map((t) => [t.task_id, t.focus_ms]));
  spentHead.hidden = ![...spent.values()].some((ms) => ms >= 60000);
  keepFocus(list, () => {
    const rows = tasks.slice(0, MAX_VISIBLE).map((t) => row(t, t.id === state.selectedTaskId, spent.get(t.id) ?? 0));
    if (tasks.length > MAX_VISIBLE) rows.push(h('li', { class: 'more', text: `${tasks.length - MAX_VISIBLE} görev daha var` }));
    list.replaceChildren(...rows);
  });
}

export function openTaskForm() {
  addButton.hidden = true;
  form.hidden = false;
  input.focus();
}

export function closeTaskForm() {
  if (form.hidden) return false;
  form.hidden = true;
  addButton.hidden = false;
  input.value = '';
  return true;
}

function remove(id) {
  const task = state.snap.tasks.find((t) => t.id === id);
  api.taskRemove(id);
  if (task) offerUndo('Görev silindi', () => api.taskAdd(task.title, task.subject));
}

export function initTasks(selectCallback) {
  onSelect = selectCallback;
  addButton.addEventListener('click', openTaskForm);
  list.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const id = Number(btn.closest('li').dataset.id);
    if (btn.dataset.act === 'toggle') api.taskToggle(id);
    else if (btn.dataset.act === 'remove') remove(id);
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
    // Stays open so several tasks can be typed in a row; Escape closes it.
    input.value = '';
  });
  input.addEventListener('blur', () => { if (!input.value.trim()) closeTaskForm(); });
}
