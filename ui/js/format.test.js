import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clockParts, compactDuration, countdownText, dateLine, durationText, elapsedText, keyLabel, monthCells, parseHours, parseTaskInput, remainingText, scaleHours, shiftMonth, timeText, weekLabel } from './format.js';

const H = 3600e3;

test('remainingText rounds up and never goes negative', () => {
  assert.equal(remainingText(18 * 60e3 + 24e3), '18:24');
  assert.equal(remainingText(18 * 60e3 + 23_100), '18:24');
  assert.equal(remainingText(0), '00:00');
  assert.equal(remainingText(-5000), '00:00');
  assert.equal(remainingText(25 * 60e3), '25:00');
});

test('elapsedText rounds down and adds hours past 60 minutes', () => {
  assert.equal(elapsedText(32 * 60e3 + 5999), '32:05');
  assert.equal(elapsedText(65 * 60e3 + 30e3), '1:05:30');
  assert.equal(elapsedText(-1), '00:00');
});

test('durationText', () => {
  assert.equal(durationText(80 * 60e3), '1 sa 20 dk');
  assert.equal(durationText(45 * 60e3), '45 dk');
  assert.equal(durationText(2 * H), '2 sa');
  assert.equal(durationText(0), '0 dk');
  assert.equal(durationText(29_000), '0 dk');
  assert.equal(durationText(-1), '0 dk');
});

test('countdownText switches to hours under 48 h', () => {
  assert.equal(countdownText(4.2 * 24 * H), '4 gün');
  assert.equal(countdownText(48 * H), '2 gün');
  assert.equal(countdownText(48 * H - 1), '47 sa');
  assert.equal(countdownText(31.5 * H), '31 sa');
  assert.equal(countdownText(40 * 60e3), '40 dk');
  assert.equal(countdownText(10_000), '1 dk');
  assert.equal(countdownText(0), 'geçti');
  assert.equal(countdownText(-H), 'geçti');
});

test('dateLine is Turkish, the weekday last', () => {
  assert.equal(dateLine(new Date(2026, 11, 21)), '21 Aralık Pazartesi');
  assert.equal(dateLine(new Date(2026, 0, 4)), '4 Ocak Pazar');
});

test('clockParts handles 24 h, 12 h and seconds', () => {
  const d = new Date(2026, 11, 21, 14, 5, 9);
  assert.deepEqual(clockParts(d, { hour24: true, seconds: false }), { hm: '14:05', sec: '', suffix: '' });
  assert.deepEqual(clockParts(d, { hour24: false, seconds: true }), { hm: '2:05', sec: ':09', suffix: 'ÖS' });
  assert.equal(clockParts(new Date(2026, 0, 1, 0, 30), { hour24: false, seconds: false }).hm, '12:30');
  assert.equal(clockParts(new Date(2026, 0, 1, 9, 30), { hour24: true, seconds: false }).hm, '09:30');
});

test('parseTaskInput splits an optional @subject', () => {
  assert.deepEqual(parseTaskInput('3. bölüm @Fizik II'), { title: '3. bölüm', subject: 'Fizik II' });
  assert.deepEqual(parseTaskInput('  Problem   seti '), { title: 'Problem seti', subject: null });
  assert.deepEqual(parseTaskInput('mail@örnek.com yaz'), { title: 'mail@örnek.com yaz', subject: null });
  assert.deepEqual(parseTaskInput('a @b @c'), { title: 'a @b', subject: 'c' });
  assert.deepEqual(parseTaskInput('@Fizik'), { title: '@Fizik', subject: null });
  assert.equal(parseTaskInput('   '), null);
});

test('parseHours', () => {
  assert.equal(parseHours('12'), 12);
  assert.equal(parseHours('1,5'), 1.5);
  assert.equal(parseHours(' '), null);
  assert.ok(Number.isNaN(parseHours('abc')));
  assert.ok(Number.isNaN(parseHours('-2')));
});

test('timeText pads local hours and minutes', () => {
  assert.equal(timeText(new Date(2026, 0, 5, 9, 4).getTime()), '09:04');
});

test('compactDuration is short and uses a decimal comma', () => {
  assert.equal(compactDuration(45 * 60e3), '45 dk');
  assert.equal(compactDuration(100 * 60e3), '1,7 sa');
  assert.equal(compactDuration(2 * H), '2 sa');
});

test('scaleHours picks the next round step', () => {
  assert.equal(scaleHours(0), 1);
  assert.equal(scaleHours(1.2 * H), 2);
  assert.equal(scaleHours(4 * H), 4);
  assert.equal(scaleHours(4.1 * H), 6);
  assert.equal(scaleHours(30 * H), 30);
});

test('monthCells pads the first week so that it starts on Monday', () => {
  // 1 December 2026 is a Tuesday.
  const december = monthCells(2026, 11);
  assert.deepEqual(december.slice(0, 3), [null, 1, 2]);
  assert.equal(december.length, 32);
  // 1 February 2027 is a Monday, so nothing is padded.
  const february = monthCells(2027, 1);
  assert.equal(february[0], 1);
  assert.equal(february.length, 28);
});

test('monthCells counts the leap day', () => {
  assert.equal(monthCells(2028, 1).filter(Boolean).length, 29);
});

test('shiftMonth keeps the day when the target month has it', () => {
  const moved = shiftMonth(new Date(2026, 11, 21), 1);
  assert.deepEqual([moved.getFullYear(), moved.getMonth(), moved.getDate()], [2027, 0, 21]);
});

test('shiftMonth stops at the last day of a shorter month', () => {
  const february = shiftMonth(new Date(2027, 0, 31), 1);
  assert.deepEqual([february.getMonth(), february.getDate()], [1, 28]);
  const november = shiftMonth(new Date(2026, 11, 31), -1);
  assert.deepEqual([november.getMonth(), november.getDate()], [10, 30]);
});

test('modifier keys are written the way the platform writes them', () => {
  assert.equal(keyLabel('Ctrl', false), 'Ctrl');
  assert.equal(keyLabel('Alt', false), 'Alt');
  assert.equal(keyLabel('Ctrl', true), '⌃');
  assert.equal(keyLabel('Alt', true), '⌥');
  assert.equal(keyLabel('P', true), 'P');
});

test('weeks are named when recent and dated when older', () => {
  const monday = new Date(2026, 11, 21).getTime();
  assert.equal(weekLabel(monday, 0), 'Bu hafta');
  assert.equal(weekLabel(monday, 1), 'Geçen hafta');
  assert.equal(weekLabel(monday, 2), '21–27 Aralık');
  assert.equal(weekLabel(new Date(2026, 10, 30).getTime(), 3), '30 Kasım – 6 Aralık');
});
