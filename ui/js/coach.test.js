import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pickRemark, remarkText } from './coach.js';

const HOUR = 3600e3;
const examples = JSON.parse(readFileSync(new URL('../../contract/remarks.json', import.meta.url), 'utf8'));

test('every remark the core can make reads as intended', () => {
  assert.deepEqual(examples.map(remarkText), [
    '1 sa 50 dk boyunca neredeyse hiç ara vermedin. Masadan kalkıp biraz yürümek iyi gelir.',
    'Fizik II için günde 2 sa 36 dk gerekiyor, son günlerde ortalaman 1 sa.',
    'Olasılık için 11 gün kaldı. Bu derse en son 5 gün önce çalıştın.',
    'Yarın sınav var: Kimya. Bu ders adıyla kayıtlı çalışma yok.',
    'Bugün 2 sa 30 dk çalıştın, bu saate kadar genelde 1 sa oluyordu.',
    'Bugün 6 kez masaya oturdun, her seferi ortalama 8 dk sürdü. Daha kısa bir plan işini kolaylaştırabilir.',
    'Geçen haftanın bu anına göre 2 sa öndesin.',
    'Bu hafta en çok Fizik II çalıştın, sürenin %75 kadarı ona gitti.',
    'En çok 20–22 saatleri arasında çalışıyorsun, son iki haftadaki çalışmanın %40 kadarı o aralıkta.',
    '2 gün daha çalışınca günlerini karşılaştırıp yorumlamaya başlayacağım.',
  ]);
});

test('a remark the UI does not know stays silent', () => {
  assert.equal(remarkText({ kind: 'moon_phase' }), '');
});

test('an exam is announced by its day, whatever its name already says', () => {
  const exam = (title, days_left) => remarkText({ kind: 'exam_neglected', title, days_left, days_since: 6 });
  assert.equal(exam('Matematik sınavı', 0), 'Bugün sınav var: Matematik sınavı. Bu derse en son 6 gün önce çalıştın.');
  assert.equal(exam('Fizik II vizesi', 1), 'Yarın sınav var: Fizik II vizesi. Bu derse en son 6 gün önce çalıştın.');
  assert.equal(exam('YKS', 2), 'YKS için 2 gün kaldı. Bu derse en son 6 gün önce çalıştın.');
});

test('no recorded study is put down to the name, since that is how it is looked up', () => {
  assert.equal(
    remarkText({ kind: 'exam_behind', title: 'Fizik II', needed_ms: HOUR, average_ms: 0 }),
    'Fizik II için günde 1 sa gerekiyor, son günlerde bu ders adıyla kayıtlı çalışma yok.',
  );
});

test('less than a minute is still study', () => {
  assert.equal(
    remarkText({ kind: 'exam_behind', title: 'Fizik II', needed_ms: HOUR, average_ms: 50e3 }),
    'Fizik II için günde 1 sa gerekiyor, son günlerde ortalaman 1 dk’dan az.',
  );
  assert.equal(
    remarkText({ kind: 'versus_usual', today_ms: 50e3, usual_ms: HOUR }),
    'Bugün 1 dk’dan az çalıştın, bu saate kadar genelde 1 sa oluyordu.',
  );
});

test('the best hours are written like every other hour', () => {
  assert.equal(
    remarkText({ kind: 'best_hours', start_hour: 8, end_hour: 10, percent: 40 }),
    'En çok 08–10 saatleri arasında çalışıyorsun, son iki haftadaki çalışmanın %40 kadarı o aralıkta.',
  );
});

test('a day not yet started and a week in either direction read naturally', () => {
  assert.equal(
    remarkText({ kind: 'versus_usual', today_ms: 0, usual_ms: HOUR }),
    'Bu saate kadar genelde 1 sa çalışmış oluyorsun, bugün henüz başlamadın.',
  );
  const week = (this_ms, last_ms) => remarkText({ kind: 'week_change', this_ms, last_ms });
  assert.equal(week(4 * HOUR, 2 * HOUR), 'Geçen haftanın bu anına göre 2 sa öndesin.');
  assert.equal(week(HOUR, 3 * HOUR), 'Geçen haftanın bu anına göre 2 sa geridesin.');
});

test('breaks take turns with the remarks, but a long stretch always comes first', () => {
  const [a, b, long] = [{ kind: 'week_change' }, { kind: 'top_subject' }, { kind: 'long_stretch' }];
  assert.equal(pickRemark([a, b], 1), b);
  assert.equal(pickRemark([a, b], 2), a);
  assert.equal(pickRemark([long, a, b], 1), long);
  assert.equal(pickRemark([], 1), null);
  assert.equal(pickRemark([{ kind: 'learning', days_left: 2 }], 1), null, 'only the history says it is still learning');
});
