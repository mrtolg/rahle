import { test } from 'node:test';
import assert from 'node:assert/strict';
import { timeWords, remainingWords, elapsedWords, numberWords } from './words.js';

const at = (h, m) => timeWords(new Date(2026, 0, 5, h, m));
const MIN = 60e3;
const HOUR = 60 * MIN;

test('numberWords covers 0..59', () => {
  assert.equal(numberWords(0), 'sıfır');
  assert.equal(numberWords(9), 'dokuz');
  assert.equal(numberWords(10), 'on');
  assert.equal(numberWords(11), 'on bir');
  assert.equal(numberWords(19), 'on dokuz');
  assert.equal(numberWords(20), 'yirmi');
  assert.equal(numberWords(26), 'yirmi altı');
  assert.equal(numberWords(30), 'otuz');
  assert.equal(numberWords(40), 'kırk');
  assert.equal(numberWords(50), 'elli');
  assert.equal(numberWords(59), 'elli dokuz');
  assert.throws(() => numberWords(60), RangeError);
  assert.throws(() => numberWords(-1), RangeError);
  assert.throws(() => numberWords(1.5), RangeError);
});

test('timeWords on the hour, 12-hour spoken form', () => {
  assert.deepEqual(at(19, 0), ['saat', 'yedi']);
  assert.deepEqual(at(0, 0), ['saat', 'on iki']);
  assert.deepEqual(at(12, 0), ['saat', 'on iki']);
  assert.deepEqual(at(13, 0), ['saat', 'bir']);
  assert.deepEqual(at(23, 0), ['saat', 'on bir']);
});

test('timeWords half past, with yarım at midnight and noon', () => {
  assert.deepEqual(at(19, 30), ['yedi', 'buçuk']);
  assert.deepEqual(at(0, 30), ['yarım']);
  assert.deepEqual(at(12, 30), ['yarım']);
  assert.deepEqual(at(1, 30), ['bir', 'buçuk']);
});

test('timeWords past the hour uses every accusative form', () => {
  const expected = ['biri', 'ikiyi', 'üçü', 'dördü', 'beşi', 'altıyı', 'yediyi', 'sekizi', 'dokuzu', 'onu', 'on biri', 'on ikiyi'];
  expected.forEach((word, i) => {
    assert.deepEqual(at(i + 1, 10), [word, 'on', 'geçiyor']);
  });
});

test('timeWords before the hour uses every dative form', () => {
  // Hour h, minute 40 points at hour h + 1.
  const expected = ['bire', 'ikiye', 'üçe', 'dörde', 'beşe', 'altıya', 'yediye', 'sekize', 'dokuza', 'ona', 'on bire', 'on ikiye'];
  expected.forEach((word, i) => {
    assert.deepEqual(at(i, 40), [word, 'yirmi', 'var']);
  });
});

test('timeWords examples from the spec', () => {
  assert.deepEqual(at(19, 15), ['yediyi', 'çeyrek', 'geçiyor']);
  assert.deepEqual(at(19, 20), ['yediyi', 'yirmi', 'geçiyor']);
  assert.deepEqual(at(19, 34), ['sekize', 'yirmi altı', 'var']);
  assert.deepEqual(at(19, 45), ['sekize', 'çeyrek', 'var']);
});

test('timeWords wraps around midnight and noon', () => {
  assert.deepEqual(at(0, 5), ['on ikiyi', 'beş', 'geçiyor']);
  assert.deepEqual(at(12, 5), ['on ikiyi', 'beş', 'geçiyor']);
  assert.deepEqual(at(11, 50), ['on ikiye', 'on', 'var']);
  assert.deepEqual(at(23, 50), ['on ikiye', 'on', 'var']);
  assert.deepEqual(at(12, 40), ['bire', 'yirmi', 'var']);
  assert.deepEqual(at(0, 40), ['bire', 'yirmi', 'var']);
});

test('timeWords minute boundaries', () => {
  assert.deepEqual(at(19, 1), ['yediyi', 'bir', 'geçiyor']);
  assert.deepEqual(at(19, 29), ['yediyi', 'yirmi dokuz', 'geçiyor']);
  assert.deepEqual(at(19, 31), ['sekize', 'yirmi dokuz', 'var']);
  assert.deepEqual(at(19, 59), ['sekize', 'bir', 'var']);
  assert.deepEqual(at(23, 59), ['on ikiye', 'bir', 'var']);
});

test('timeWords always yields 1 to 3 lowercase lines', () => {
  for (let h = 0; h < 24; h++) {
    for (let m = 0; m < 60; m++) {
      const lines = at(h, m);
      assert.ok(lines.length >= 1 && lines.length <= 3);
      for (const line of lines) assert.equal(line, line.toLocaleLowerCase('tr'));
    }
  }
});

test('remainingWords under an hour rounds up', () => {
  assert.deepEqual(remainingWords(18 * MIN + 24e3), ['on dokuz', 'dakika', 'kaldı']);
  assert.deepEqual(remainingWords(25 * MIN), ['yirmi beş', 'dakika', 'kaldı']);
  assert.deepEqual(remainingWords(60 * 1000 + 1), ['iki', 'dakika', 'kaldı']);
  assert.deepEqual(remainingWords(59 * MIN), ['elli dokuz', 'dakika', 'kaldı']);
});

test('remainingWords final minute and finished', () => {
  assert.deepEqual(remainingWords(60e3), ['bir dakikadan', 'az kaldı']);
  assert.deepEqual(remainingWords(1), ['bir dakikadan', 'az kaldı']);
  assert.deepEqual(remainingWords(0), ['süre', 'doldu']);
  assert.deepEqual(remainingWords(-5000), ['süre', 'doldu']);
});

test('remainingWords with hours', () => {
  assert.deepEqual(remainingWords(80 * MIN), ['bir saat', 'yirmi dakika', 'kaldı']);
  assert.deepEqual(remainingWords(HOUR), ['bir saat', 'kaldı']);
  assert.deepEqual(remainingWords(2 * HOUR), ['iki saat', 'kaldı']);
  assert.deepEqual(remainingWords(2 * HOUR + 1), ['iki saat', 'bir dakika', 'kaldı']);
  assert.deepEqual(remainingWords(23 * HOUR + 59 * MIN), ['yirmi üç saat', 'elli dokuz dakika', 'kaldı']);
});

test('remainingWords clamps beyond 23 h 59 min', () => {
  assert.deepEqual(remainingWords(30 * HOUR), ['yirmi üç saat', 'elli dokuz dakika', 'kaldı']);
});

test('elapsedWords under an hour rounds down', () => {
  assert.deepEqual(elapsedWords(0), ['yeni', 'başladı']);
  assert.deepEqual(elapsedWords(-100), ['yeni', 'başladı']);
  assert.deepEqual(elapsedWords(59_999), ['yeni', 'başladı']);
  assert.deepEqual(elapsedWords(MIN), ['bir', 'dakikadır', 'sürüyor']);
  assert.deepEqual(elapsedWords(32 * MIN + 5999), ['otuz iki', 'dakikadır', 'sürüyor']);
  assert.deepEqual(elapsedWords(59 * MIN + 59e3), ['elli dokuz', 'dakikadır', 'sürüyor']);
});

test('elapsedWords with hours', () => {
  assert.deepEqual(elapsedWords(HOUR), ['bir saattir', 'sürüyor']);
  assert.deepEqual(elapsedWords(HOUR + 5 * MIN), ['bir saat', 'beş dakikadır', 'sürüyor']);
  assert.deepEqual(elapsedWords(2 * HOUR), ['iki saattir', 'sürüyor']);
  assert.deepEqual(elapsedWords(2 * HOUR + 59e3), ['iki saattir', 'sürüyor']);
  assert.deepEqual(elapsedWords(30 * HOUR), ['yirmi üç saat', 'elli dokuz dakikadır', 'sürüyor']);
});
