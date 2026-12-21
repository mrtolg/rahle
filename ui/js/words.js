const ONES = ['sıfır', 'bir', 'iki', 'üç', 'dört', 'beş', 'altı', 'yedi', 'sekiz', 'dokuz'];
const TENS = ['', 'on', 'yirmi', 'otuz', 'kırk', 'elli'];

// Index 0 is the 12 o'clock form, so `hour % 12` indexes all three tables.
const NOMINATIVE = ['on iki', 'bir', 'iki', 'üç', 'dört', 'beş', 'altı', 'yedi', 'sekiz', 'dokuz', 'on', 'on bir'];
const ACCUSATIVE = ['on ikiyi', 'biri', 'ikiyi', 'üçü', 'dördü', 'beşi', 'altıyı', 'yediyi', 'sekizi', 'dokuzu', 'onu', 'on biri'];
const DATIVE = ['on ikiye', 'bire', 'ikiye', 'üçe', 'dörde', 'beşe', 'altıya', 'yediye', 'sekize', 'dokuza', 'ona', 'on bire'];

const MAX_MINUTES = 23 * 60 + 59;

/** 0..59 in Turkish words. */
export function numberWords(n) {
  if (!Number.isInteger(n) || n < 0 || n > 59) throw new RangeError(`numberWords: ${n} is outside 0..59`);
  const [tens, ones] = [Math.floor(n / 10), n % 10];
  if (!tens) return ONES[ones];
  return ones ? `${TENS[tens]} ${ONES[ones]}` : TENS[tens];
}

const minuteLabel = (m, quarter) => (m === quarter ? 'çeyrek' : numberWords(m));

/** The time as a Turkish speaker says it, one short line per array item. */
export function timeWords(date) {
  const h = date.getHours() % 12;
  const m = date.getMinutes();
  if (m === 0) return ['saat', NOMINATIVE[h]];
  if (m === 30) return h === 0 ? ['yarım'] : [NOMINATIVE[h], 'buçuk'];
  if (m < 30) return [ACCUSATIVE[h], minuteLabel(m, 15), 'geçiyor'];
  return [DATIVE[(h + 1) % 12], minuteLabel(60 - m, 15), 'var'];
}

const clampMinutes = (minutes) => Math.min(minutes, MAX_MINUTES);

/** Countdown in words; minutes round up. */
export function remainingWords(ms) {
  if (ms <= 0) return ['süre', 'doldu'];
  if (ms <= 60e3) return ['bir dakikadan', 'az kaldı'];
  const minutes = clampMinutes(Math.ceil(ms / 60e3));
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  if (!h) return [numberWords(m), 'dakika', 'kaldı'];
  if (!m) return [`${numberWords(h)} saat`, 'kaldı'];
  return [`${numberWords(h)} saat`, `${numberWords(m)} dakika`, 'kaldı'];
}

/** Count-up in words; minutes round down. */
export function elapsedWords(ms) {
  const minutes = clampMinutes(Math.floor(ms / 60e3));
  if (minutes < 1) return ['yeni', 'başladı'];
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  if (!h) return [numberWords(m), 'dakikadır', 'sürüyor'];
  if (!m) return [`${numberWords(h)} saattir`, 'sürüyor'];
  return [`${numberWords(h)} saat`, `${numberWords(m)} dakikadır`, 'sürüyor'];
}
