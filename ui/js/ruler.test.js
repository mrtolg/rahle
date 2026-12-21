import { test } from 'node:test';
import assert from 'node:assert/strict';
import { daySummary, layoutTicks, nextUp, rulerScale } from './ruler.js';

const MIN = 60e3;
const HOUR = 60 * MIN;
const midnight = new Date(2026, 11, 21).getTime();
const at = (h, m = 0) => midnight + h * HOUR + m * MIN;
const scaleAt = (now, startHour = 0, endHour = 24) => rulerScale({ midnight, startHour, endHour, now });
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);
const texts = (layout, kind) => layout.labels.filter((l) => l.kind === kind).map((l) => l.text);

test('the two hours either side of now take half the ruler', () => {
  const scale = scaleAt(at(12));
  assert.deepEqual([scale.focus.start, scale.focus.end], [at(10), at(14)]);
  near(scale.pos(at(0)), 0);
  near(scale.pos(at(5)), 0.125);
  near(scale.pos(at(10)), 0.25);
  near(scale.pos(at(12)), 0.5);
  near(scale.pos(at(14)), 0.75);
  near(scale.pos(at(24)), 1);
});

test('the rest of the day shares the other half by its length', () => {
  const scale = scaleAt(at(20, 45));
  near(scale.pos(at(18, 45)), 0.46875);
  near(scale.pos(at(20, 45)), 0.71875);
  near(scale.pos(at(22, 45)), 0.96875);
});

test('near either end of the day the detailed stretch stays four hours long', () => {
  const early = scaleAt(at(0, 30));
  assert.deepEqual([early.focus.start, early.focus.end], [at(0), at(4)]);
  near(early.pos(at(0, 30)), 0.0625);
  const late = scaleAt(at(23, 30));
  assert.deepEqual([late.focus.start, late.focus.end], [at(20), at(24)]);
  near(late.pos(at(20)), 0.5);
});

test('a day too short to need a lens is drawn evenly, all of it in detail', () => {
  const scale = scaleAt(at(9), 7, 13);
  assert.equal(scale.focus, null);
  near(scale.pos(at(10)), 0.5);
  assert.deepEqual(scale.segments.map((s) => s.detail), [true]);
});

test('on a wide ruler the detailed hours get full labels, half hours and ten-minute ticks', () => {
  const layout = layoutTicks(scaleAt(at(12)), 2000);
  assert.deepEqual(texts(layout, 'focus'), ['10:00', '11:00', '12:00', '13:00', '14:00']);
  assert.deepEqual(texts(layout, 'half'), ['10:30', '11:30', '12:30', '13:30']);
  assert.deepEqual(texts(layout, 'context'), ['00', '02', '04', '06', '08', '16', '18', '20', '22', '24']);
  const inFocus = layout.ticks.filter((t) => t.at >= at(10) && t.at <= at(14));
  assert.equal(inFocus.length, 25);
  assert.equal(layout.ticks.filter((t) => t.at < at(10)).length, 10);
});

test('on a narrow ruler the labels thin out and lose their minutes', () => {
  const layout = layoutTicks(scaleAt(at(12)), 600);
  assert.deepEqual(texts(layout, 'focus'), ['10', '11', '12', '13', '14']);
  assert.deepEqual(texts(layout, 'half'), []);
  assert.deepEqual(texts(layout, 'context'), ['00', '06', '18', '24']);
});

test('a small label that would run into a large one is left out', () => {
  const layout = layoutTicks(scaleAt(at(14, 55)), 1000);
  assert.deepEqual(texts(layout, 'focus'), ['13:00', '14:00', '15:00', '16:00']);
  assert.deepEqual(texts(layout, 'context'), ['00', '03', '06', '09', '18', '21', '24']);
});

test('label widths follow the root font size', () => {
  const layout = layoutTicks(scaleAt(at(12)), 2000, 32);
  assert.deepEqual(texts(layout, 'half'), []);
  assert.deepEqual(texts(layout, 'focus'), ['10:00', '11:00', '12:00', '13:00', '14:00']);
  assert.deepEqual(texts(layout, 'context'), ['00', '03', '06', '18', '21', '24']);
});

test('the summary counts today’s focus and sessions', () => {
  assert.equal(daySummary(0, 0), 'Bugün henüz odak yok');
  assert.equal(daySummary(42 * MIN, 3), 'Bugün 42 dk odak, 3 seans');
  assert.equal(daySummary(95 * MIN, 1), 'Bugün 1 sa 35 dk odak, 1 seans');
  assert.equal(daySummary(20e3, 1), 'Bugün 1 dk’dan az odak, 1 seans');
});

test('what comes next is the end of the running phase', () => {
  const running = { status: 'running', phase: 'focus', ends_at_ms: at(21, 5) };
  assert.equal(nextUp(running, at(20, 40), []), 'Odak bitişi 21:05');
  assert.equal(nextUp({ ...running, phase: 'short_break' }, at(20, 40), []), 'Mola bitişi 21:05');
  assert.equal(nextUp({ ...running, phase: 'long_break' }, at(20, 40), []), 'Mola bitişi 21:05');
});

test('with nothing running, what comes next is today’s next exam, if any', () => {
  const idle = { status: 'idle', phase: 'focus', ends_at_ms: null };
  const exams = [{ title: 'Kimya', at_ms: at(9) }, { title: 'Fizik II', at_ms: at(14) }];
  assert.equal(nextUp(idle, at(10), exams), 'Fizik II, 14:00');
  assert.equal(nextUp(idle, at(15), exams), '');
  assert.equal(nextUp({ status: 'running', phase: 'focus', ends_at_ms: null }, at(10), []), '');
});
