import { test } from 'node:test';
import assert from 'node:assert/strict';
import { daySummary, nextUp, rulerRange, tickSteps } from './ruler.js';

const MIN = 60e3;
const HOUR = 60 * MIN;
const midnight = new Date(2026, 11, 21).getTime();
const at = (h, m = 0) => midnight + h * HOUR + m * MIN;
const hours = ({ start, end }) => [(start - midnight) / HOUR, (end - midnight) / HOUR];
const day = { midnight, startHour: 0, endHour: 24, spans: [], phaseEnd: null };

test('the whole day follows the hours in the settings', () => {
  assert.deepEqual(hours(rulerRange({ ...day, now: at(20, 45), zoomed: false })), [0, 24]);
  assert.deepEqual(hours(rulerRange({ ...day, startHour: 7, endHour: 23, now: at(9), zoomed: false })), [7, 23]);
});

test('zoomed in, the ruler frames today’s work with an hour to spare on each side', () => {
  const spans = [[at(19, 40), at(20, 5)], [at(20, 15), at(20, 40)]];
  assert.deepEqual(hours(rulerRange({ ...day, spans, now: at(20, 45), zoomed: true })), [18, 22]);
});

test('zoomed in, a phase that is running is kept in view to its end', () => {
  const range = rulerRange({ ...day, spans: [[at(20), at(20, 30)]], now: at(20, 50), phaseEnd: at(22, 20), zoomed: true });
  assert.deepEqual(hours(range), [19, 24]);
});

test('zoomed in without any work, the ruler shows the hours around now and never fewer than four', () => {
  assert.deepEqual(hours(rulerRange({ ...day, now: at(10, 20), zoomed: true })), [9, 13]);
});

test('zoomed in, the range stays inside the day and grows the other way instead', () => {
  assert.deepEqual(hours(rulerRange({ ...day, now: at(23, 30), zoomed: true })), [20, 24]);
  assert.deepEqual(hours(rulerRange({ ...day, now: at(0, 10), zoomed: true })), [0, 4]);
});

test('labels and minor ticks get denser as an hour gets wider', () => {
  assert.deepEqual(tickSteps(15), { labelEvery: 6, minor: 60 });
  assert.deepEqual(tickSteps(25), { labelEvery: 3, minor: 60 });
  assert.deepEqual(tickSteps(50), { labelEvery: 2, minor: 30 });
  assert.deepEqual(tickSteps(83), { labelEvery: 1, minor: 30 });
  assert.deepEqual(tickSteps(120), { labelEvery: 1, minor: 15 });
  assert.deepEqual(tickSteps(200), { labelEvery: 1, minor: 10 });
  assert.deepEqual(tickSteps(500), { labelEvery: 1, minor: 5 });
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
