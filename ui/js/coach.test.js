import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pickRemark, remarkText } from './coach.js';

const HOUR = 3600e3;
const MIN = 60e3;
const examples = JSON.parse(readFileSync(new URL('../../contract/remarks.json', import.meta.url), 'utf8'));

test('every kind of remark the core can make has a sentence', () => {
  for (const remark of examples) {
    const text = remarkText(remark);
    assert.match(text, /^[^a-z].*\.$/, `${remark.kind}: ${text}`);
    assert.doesNotMatch(text, /undefined|null|NaN|\[object/, `${remark.kind}: ${text}`);
  }
});

test('a remark the UI does not know stays silent', () => {
  assert.equal(remarkText({ kind: 'moon_phase' }), '');
});

test('exams are named with what is needed and what was done', () => {
  assert.equal(
    remarkText({ kind: 'exam_behind', title: 'Fizik II', needed_ms: 156 * MIN, average_ms: HOUR }),
    'Fizik II için günde 2 sa 36 dk gerekiyor, son günlerde ortalaman 1 sa.',
  );
  assert.equal(
    remarkText({ kind: 'exam_behind', title: 'Fizik II', needed_ms: HOUR, average_ms: 0 }),
    'Fizik II için günde 1 sa gerekiyor, son günlerde bu derse çalışma kaydı yok.',
  );
  assert.equal(
    remarkText({ kind: 'exam_neglected', title: 'Kimya', days_left: 1, days_since: null }),
    'Kimya sınavı yarın. Bu derse henüz çalışma kaydı yok.',
  );
  assert.equal(
    remarkText({ kind: 'exam_neglected', title: 'Olasılık', days_left: 11, days_since: 5 }),
    'Olasılık sınavına 11 gün var. Bu derse en son 5 gün önce çalıştın.',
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
