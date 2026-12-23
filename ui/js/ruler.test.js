import { test } from 'node:test';
import assert from 'node:assert/strict';
import { daySummary, layoutTicks, nextUp } from './ruler.js';

const MIN = 60e3;
const HOUR = 60 * MIN;
const midnight = new Date(2026, 11, 21).getTime();
const at = (h, m = 0) => midnight + h * HOUR + m * MIN;
const range = (startHour = 0, endHour = 24) => ({ midnight, start: at(startHour), end: at(endHour) });
const texts = (layout, kind) => layout.labels.filter((l) => l.kind === kind).map((l) => l.text);

test('a wide ruler labels every hour, with every third one large', () => {
  const layout = layoutTicks(range(), 2000);
  assert.deepEqual(texts(layout, 'main'), ['00', '03', '06', '09', '12', '15', '18', '21', '24']);
  assert.equal(texts(layout, 'minor').length, 16);
  assert.equal(layout.ticks.length, 49);
  assert.equal(layout.ticks[0].left, 0);
  assert.equal(layout.ticks.at(-1).left, 1);
  assert.equal(layout.labels.find((l) => l.text === '12').left, 0.5);
});

test('a medium ruler labels every second hour, with every sixth one large', () => {
  const layout = layoutTicks(range(), 1000);
  assert.deepEqual(texts(layout, 'main'), ['00', '06', '12', '18', '24']);
  assert.deepEqual(texts(layout, 'minor'), ['02', '04', '08', '10', '14', '16', '20', '22']);
});

test('a narrow ruler keeps only large labels', () => {
  assert.deepEqual(texts(layoutTicks(range(), 600), 'main'), ['00', '03', '06', '09', '12', '15', '18', '21', '24']);
  assert.deepEqual(texts(layoutTicks(range(), 600), 'minor'), []);
  assert.deepEqual(texts(layoutTicks(range(), 300), 'main'), ['00', '06', '12', '18', '24']);
  assert.equal(layoutTicks(range(), 300).ticks.length, 25);
});

test('a shorter day starts and ends at the hours in the settings', () => {
  const layout = layoutTicks(range(7, 23), 2000);
  assert.deepEqual(texts(layout, 'main'), ['09', '12', '15', '18', '21']);
  assert.equal(layout.labels[0].text, '07');
  assert.equal(layout.labels.at(-1).text, '23');
});

test('a larger root font needs more room for the same labels', () => {
  assert.deepEqual(texts(layoutTicks(range(), 2000, 32), 'minor'), ['02', '04', '08', '10', '14', '16', '20', '22']);
});

test('the summary counts today’s focus and the sittings it took', () => {
  assert.equal(daySummary(0, 0), 'Bugün henüz odak yok');
  assert.equal(daySummary(42 * MIN, 3), 'Bugün 42 dk odak, 3 oturum');
  assert.equal(daySummary(95 * MIN, 1), 'Bugün 1 sa 35 dk odak, 1 oturum');
  assert.equal(daySummary(20e3, 1), 'Bugün 1 dk’dan az odak, 1 oturum');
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
