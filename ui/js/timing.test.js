import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  awayText, carryOverride, countSittings, createBreakCounter, createTimerReader, heroShowsTimer, isFlow, listsVisible, liveFocusMs, quietNow,
} from './timing.js';

const MIN = 60e3;
const settings = { timer_mode: 'pomodoro', focus_min: 25, short_break_min: 5, long_break_min: 15, hero_timer: false, lists: 'idle' };
const timer = (over = {}) => ({
  phase: 'focus', status: 'idle', mode: 'pomodoro', ends_at_ms: null, remaining_ms: null,
  segment_started_at_ms: null, elapsed_ms: 0, cycle: 0, task_id: null, ...over,
});
const snap = (t = {}, s = {}) => ({ timer: timer(t), settings: { ...settings, ...s } });

test('an idle phase shows its configured length and no progress', () => {
  const read = createTimerReader();
  assert.deepEqual(read(snap(), 0), { flow: false, ms: 25 * MIN, text: '25:00', progress: 0 });
  assert.equal(read(snap({ phase: 'short_break', cycle: 1 }), 0).text, '05:00');
  assert.equal(read(snap({ phase: 'long_break', cycle: 4 }), 0).text, '15:00');
});

test('a running phase counts down to its end', () => {
  const read = createTimerReader();
  const running = snap({ status: 'running', ends_at_ms: 25 * MIN, segment_started_at_ms: 0 });
  assert.equal(read(running, 0).text, '25:00');
  const later = read(running, 10 * MIN);
  assert.equal(later.text, '15:00');
  assert.equal(later.progress, 0.4);
});

test('a paused phase holds what was left', () => {
  const read = createTimerReader();
  read(snap({ status: 'running', ends_at_ms: 25 * MIN, segment_started_at_ms: 0 }), 0);
  const paused = read(snap({ status: 'paused', remaining_ms: 5 * MIN }), 99 * MIN);
  assert.equal(paused.text, '05:00');
  assert.equal(paused.progress, 0.8);
});

test('progress starts from zero when the length was changed before starting', () => {
  const read = createTimerReader();
  read(snap(), 0);
  const longer = { focus_min: 90 };
  read(snap({}, longer), 0);
  const started = read(snap({ status: 'running', ends_at_ms: 90 * MIN, segment_started_at_ms: 0 }, longer), 45 * MIN);
  assert.equal(started.progress, 0.5);
});

test('flow counts up, including the stretch that is running', () => {
  const read = createTimerReader();
  const flow = snap({ status: 'running', mode: 'flow', elapsed_ms: 2 * MIN, segment_started_at_ms: 10 * MIN }, { timer_mode: 'flow' });
  const out = read(flow, 13 * MIN);
  assert.equal(out.flow, true);
  assert.equal(out.text, '05:00');
});

test('flow is decided by the setting while idle and by the phase once it runs', () => {
  assert.equal(isFlow(snap({}, { timer_mode: 'flow' })), true);
  assert.equal(isFlow(snap({ status: 'running', mode: 'pomodoro' }, { timer_mode: 'flow' })), false);
  assert.equal(isFlow(snap({ phase: 'short_break' }, { timer_mode: 'flow' })), false);
});

test('only a running focus phase adds live time to today', () => {
  assert.equal(liveFocusMs(snap({ status: 'running', segment_started_at_ms: MIN }), 4 * MIN), 3 * MIN);
  assert.equal(liveFocusMs(snap({ status: 'paused', segment_started_at_ms: MIN }), 4 * MIN), 0);
  assert.equal(liveFocusMs(snap({ phase: 'short_break', status: 'running', segment_started_at_ms: MIN }), 4 * MIN), 0);
  assert.equal(liveFocusMs(snap({ status: 'running', segment_started_at_ms: 5 * MIN }), 4 * MIN), 0);
});

test('the large readout shows the timer only when asked to and something is under way', () => {
  assert.equal(heroShowsTimer(snap({ status: 'running' }, { hero_timer: true })), true);
  assert.equal(heroShowsTimer(snap({ status: 'paused' }, { hero_timer: true })), true);
  assert.equal(heroShowsTimer(snap({}, { hero_timer: true })), false);
  assert.equal(heroShowsTimer(snap({ status: 'running' })), false);
});

test('lists follow their setting', () => {
  const focusing = timer({ status: 'running' });
  assert.equal(listsVisible({ lists: 'always' }, focusing), true);
  assert.equal(listsVisible({ lists: 'hidden' }, timer()), false);
  assert.equal(listsVisible({ lists: 'idle' }, timer()), true);
  assert.equal(listsVisible({ lists: 'idle' }, focusing), false);
  assert.equal(listsVisible({ lists: 'idle' }, timer({ status: 'paused' })), true);
});

test('lists stay out of the way while a break runs, too', () => {
  const onBreak = (phase, status) => timer({ phase, status });
  assert.equal(listsVisible({ lists: 'idle' }, onBreak('short_break', 'running')), false);
  assert.equal(listsVisible({ lists: 'idle' }, onBreak('long_break', 'running')), false);
  assert.equal(listsVisible({ lists: 'idle' }, onBreak('short_break', 'idle')), true);
  assert.equal(listsVisible({ lists: 'always' }, onBreak('short_break', 'running')), true);
});

test('the user’s own choice wins over the setting', () => {
  assert.equal(listsVisible({ lists: 'hidden' }, timer(), true), true);
  assert.equal(listsVisible({ lists: 'always' }, timer(), false), false);
});

test('hiding the lists by hand lasts until they are shown again', () => {
  assert.equal(carryOverride(false, { timerChanged: true }), false);
  assert.equal(carryOverride(true, { timerChanged: true }), null);
  assert.equal(carryOverride(true, {}), true);
  assert.equal(carryOverride(false, { settingChanged: true }), null);
});

test('quiet focus clears the board only while a focus phase runs', () => {
  const quiet = { lists: 'always', quiet_focus: true };
  assert.equal(quietNow(quiet, timer({ status: 'running' })), true);
  assert.equal(quietNow(quiet, timer({ status: 'paused' })), false);
  assert.equal(quietNow(quiet, timer({ phase: 'short_break', status: 'running' })), false);
  assert.equal(quietNow({ lists: 'always' }, timer({ status: 'running' })), false);
  assert.equal(listsVisible(quiet, timer({ status: 'running' })), false);
  assert.equal(listsVisible(quiet, timer({ status: 'running' }), true), true);
  assert.equal(listsVisible(quiet, timer()), true);
});

test('a short pause or a change of task does not start another sitting', () => {
  assert.equal(countSittings([]), 0);
  assert.equal(countSittings([[0, 10 * MIN]]), 1);
  assert.equal(countSittings([[0, 10 * MIN], [10 * MIN, 15 * MIN], [17 * MIN - 1, 25 * MIN]]), 1);
  assert.equal(countSittings([[0, 10 * MIN], [12 * MIN, 25 * MIN]]), 2);
});

test('breaks are numbered from zero, however often each one is drawn', () => {
  const turn = createBreakCounter();
  turn('focus');
  assert.equal(turn('short_break'), 0);
  assert.equal(turn('short_break'), 0);
  turn('focus');
  assert.equal(turn('long_break'), 1);
  assert.equal(createBreakCounter()('short_break'), 0, 'the app can also be opened during a break');
});

test('the question about an absence says when it was, or how long when there were several', () => {
  const away = (fromHour, fromMin, toHour, toMin) =>
    ({ from_ms: new Date(2026, 11, 21, fromHour, fromMin).getTime(), to_ms: new Date(2026, 11, 21, toHour, toMin).getTime() });
  assert.equal(awayText([away(10, 18, 10, 31)], true), '10:18 ile 10:31 arasında hareket yoktu. Çalışıyor muydun?');
  assert.equal(awayText([away(12, 58, 14, 5)], false), '12:58 ile 2:05 arasında hareket yoktu. Çalışıyor muydun?');
  assert.equal(awayText([away(10, 18, 10, 31), away(12, 0, 13, 0)], true), 'Toplam 1 sa 13 dk hareket yoktu. Çalışıyor muydun?');
});
