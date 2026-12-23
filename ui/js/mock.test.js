import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMock } from './mock.js';

const MIN = 60e3;

function start(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(2026, 11, 23, 15) });
  globalThis.location = { search: '' };
  globalThis.window = {};
  return createMock();
}

test('the picked task is the one a session counts toward, and a reset keeps it', async (t) => {
  const { invoke } = start(t);
  const timer = async () => (await invoke('get_snapshot')).timer;
  await invoke('task_select', { id: 2 });
  await invoke('timer_start');
  assert.deepEqual([(await timer()).status, (await timer()).task_id], ['running', 2]);
  await invoke('timer_reset');
  assert.deepEqual([(await timer()).status, (await timer()).task_id], ['idle', 2]);
});

test('picking another task while focus runs splits the session', async (t) => {
  const { invoke } = start(t);
  await invoke('task_select', { id: 1 });
  await invoke('timer_start');
  t.mock.timers.tick(5 * MIN);
  await invoke('task_select', { id: 2 });
  t.mock.timers.tick(4 * MIN);
  const running = await invoke('get_snapshot');
  assert.equal(running.timer.ends_at_ms - running.now_ms, 16 * MIN);
  await invoke('timer_pause');
  const spans = (await invoke('get_snapshot')).today.spans.slice(-2);
  assert.deepEqual(spans.map((s) => [s.task_id, (s.end_ms - s.start_ms) / MIN]), [[1, 5], [2, 4]]);
});

test('a task that leaves the list is no longer picked, unless a session is under way', async (t) => {
  const { invoke } = start(t);
  await invoke('task_select', { id: 1 });
  await invoke('timer_start');
  await invoke('task_remove', { id: 1 });
  assert.equal((await invoke('get_snapshot')).timer.task_id, 1);
  await invoke('timer_reset');
  assert.equal((await invoke('get_snapshot')).timer.task_id, null);
});

test('undo puts back the very task and exam that were removed, once', async (t) => {
  const { invoke } = start(t);
  await invoke('task_toggle', { id: 2 });
  const before = await invoke('get_snapshot');
  const byId = (deadlines) => deadlines.toSorted((a, b) => a.id - b.id);

  await invoke('task_remove', { id: 2 });
  await invoke('deadline_remove', { id: 1 });
  for (let i = 0; i < 2; i++) {
    await invoke('task_restore', { task: before.tasks[1], index: 1 });
    await invoke('deadline_restore', { deadline: before.deadlines[0] });
  }
  const after = await invoke('get_snapshot');
  assert.deepEqual(after.tasks, before.tasks);
  assert.deepEqual(byId(after.deadlines), before.deadlines);
});

test('there is no absence to ask about', async (t) => {
  assert.deepEqual((await start(t).invoke('get_snapshot')).away, []);
});
