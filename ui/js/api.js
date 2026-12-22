import { createMock } from './mock.js';

const tauri = window.__TAURI__;
const mock = tauri ? null : createMock();

function call(cmd, args) {
  const result = tauri ? tauri.core.invoke(cmd, args) : mock.invoke(cmd, args);
  return result.catch((err) => console.error(cmd, err));
}

/** Subscribes to a backend event; the callback receives the payload. */
export function on(name, callback) {
  return tauri ? tauri.event.listen(name, (e) => callback(e.payload)) : mock.listen(name, callback);
}

export const api = {
  snapshot: () => call('get_snapshot'),
  history: (weeksBack) => call('get_history', { weeksBack }),
  start: (taskId) => call('timer_start', { taskId: taskId ?? null }),
  pause: () => call('timer_pause'),
  resume: () => call('timer_resume'),
  skip: () => call('timer_skip'),
  reset: () => call('timer_reset'),
  taskAdd: (title, subject = null) => call('task_add', { title, subject }),
  taskToggle: (id) => call('task_toggle', { id }),
  taskRemove: (id) => call('task_remove', { id }),
  taskMove: (id, index) => call('task_move', { id, index }),
  deadlineAdd: (title, atMs, targetHours = null) => call('deadline_add', { title, atMs, targetHours }),
  deadlineRemove: (id) => call('deadline_remove', { id }),
  noteAdd: (text) => call('note_add', { text }),
  notesClear: () => call('notes_clear'),
  settingsUpdate: (settings) => call('settings_update', { settings }),
  notifyTest: () => call('notify_test'),
  setMode: (mode) => call('set_mode', { mode }),
  toggleFullscreen: () => call('toggle_fullscreen'),
  idleAnswer: (stillWorking) => call('idle_answer', { stillWorking }),
};
