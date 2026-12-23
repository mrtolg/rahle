import { api } from './api.js';
import { $, h } from './dom.js';
import { state } from './state.js';
import { offerUndo } from './toast.js';

const MAX_VISIBLE = 5;
const section = $('#notes');
const list = $('#note-list');
const form = $('#note-form');
const input = $('#note-input');

export function renderNotes({ notes, timer }) {
  const working = timer.phase === 'focus' && timer.status !== 'idle';
  section.hidden = working || notes.length === 0;
  const rows = notes.slice(-MAX_VISIBLE).map((n) => h('li', { text: n.text }));
  if (notes.length > MAX_VISIBLE) rows.push(h('li', { class: 'more', text: `${notes.length - MAX_VISIBLE} not daha` }));
  list.replaceChildren(...rows);
}

export function openNoteForm() {
  form.hidden = false;
  input.focus();
}

export function closeNoteForm() {
  if (form.hidden) return false;
  form.hidden = true;
  input.value = '';
  return true;
}

export function initNotes() {
  $('#btn-notes-clear').addEventListener('click', async () => {
    const notes = state.snap.notes;
    await api.notesClear();
    offerUndo('Notlar temizlendi', async () => {
      for (const note of notes) await api.noteAdd(note.text);
    });
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (text) api.noteAdd(text);
    closeNoteForm();
  });
}
