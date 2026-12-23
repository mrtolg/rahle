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

test('a session ended early starts a short break at once and does not count toward the long one', async (t) => {
  const { invoke } = start(t);
  await invoke('timer_start');
  t.mock.timers.tick(10 * MIN);
  await invoke('timer_skip');
  const { timer, now_ms } = await invoke('get_snapshot');
  assert.deepEqual([timer.phase, timer.status, timer.cycle], ['short_break', 'running', 0]);
  assert.equal(timer.ends_at_ms - now_ms, 5 * MIN);
  await invoke('timer_skip');
  const next = (await invoke('get_snapshot')).timer;
  assert.deepEqual([next.phase, next.status, next.cycle], ['focus', 'running', 0]);
});

test('the long break comes after the fourth focus, and the count starts over after it', async (t) => {
  const { invoke } = start(t);
  const seen = [];
  for (let i = 0; i < 8; i++) {
    await invoke('timer_start');
    t.mock.timers.runAll();
    const { timer } = await invoke('get_snapshot');
    seen.push(`${timer.phase} ${timer.cycle}`);
  }
  assert.deepEqual(seen, [
    'short_break 1', 'focus 1', 'short_break 2', 'focus 2', 'short_break 3', 'focus 3', 'long_break 4', 'focus 0',
  ]);
});

test('flow earns a fifth of the time as a break, between one minute and thirty', async (t) => {
  const { invoke } = start(t);
  const { settings } = await invoke('get_snapshot');
  await invoke('settings_update', { settings: { ...settings, timer_mode: 'flow' } });
  const breakAfter = async (ms) => {
    await invoke('timer_reset');
    await invoke('timer_start');
    t.mock.timers.tick(ms);
    await invoke('timer_skip');
    const { timer } = await invoke('get_snapshot');
    return [timer.status, timer.cycle, (timer.ends_at_ms - timer.segment_started_at_ms) / MIN];
  };
  assert.deepEqual(await breakAfter(50 * MIN), ['running', 1, 10]);
  assert.deepEqual(await breakAfter(5e3), ['running', 1, 1]);
  assert.deepEqual(await breakAfter(240 * MIN), ['running', 1, 30]);
});

test('the timer says when a phase began and how much of it has run', async (t) => {
  const { invoke } = start(t);
  const timer = async () => (await invoke('get_snapshot')).timer;
  assert.equal((await timer()).phase_started_at_ms, null);
  const began = Date.now();
  await invoke('timer_start');
  t.mock.timers.tick(10 * MIN);
  await invoke('timer_pause');
  assert.deepEqual([(await timer()).phase_started_at_ms, (await timer()).elapsed_ms], [began, 10 * MIN]);
  t.mock.timers.tick(3 * MIN);
  await invoke('timer_resume');
  assert.equal((await timer()).phase_started_at_ms, began);
  t.mock.timers.runAll();
  const waiting = await timer();
  assert.deepEqual([waiting.phase, waiting.phase_started_at_ms, waiting.remaining_ms], ['short_break', null, null]);
});

test('there is no absence to ask about', async (t) => {
  assert.deepEqual((await start(t).invoke('get_snapshot')).away, []);
});
