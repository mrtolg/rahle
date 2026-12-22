const DAYS = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

export const WEEK_INITIALS = ['P', 'S', 'Ç', 'P', 'C', 'C', 'P'];
export const WEEK_NAMES = DAYS.slice(1).concat(DAYS[0]);

const HOUR = 3600e3;

export const pad2 = (n) => String(n).padStart(2, '0');

/** A modifier key's name as the platform writes it: "Ctrl" on Windows, "⌃" on a Mac. */
export function keyLabel(key, mac) {
  if (!mac) return key;
  return { Ctrl: '⌃', Alt: '⌥' }[key] ?? key;
}

/** The same day `months` later or earlier, or that month's last day when it is shorter. */
export function shiftMonth(date, months) {
  const target = new Date(date.getFullYear(), date.getMonth() + months, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(date.getDate(), lastDay));
  return target;
}

/** Day numbers of a month in weeks that start on Monday; null pads the first week. */
export function monthCells(year, month) {
  const lead = (new Date(year, month, 1).getDay() + 6) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  return [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
}

function hms(totalSeconds) {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return h ? `${h}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
}

/** Countdown text; rounds up so "00:00" only shows once the phase is over. */
export const remainingText = (ms) => hms(Math.max(0, Math.ceil(ms / 1000)));

export const elapsedText = (ms) => hms(Math.max(0, Math.floor(ms / 1000)));

export function durationText(ms) {
  const minutes = Math.round(Math.max(0, ms) / 60000);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m} dk`;
  return m ? `${h} sa ${m} dk` : `${h} sa`;
}

export function countdownText(ms) {
  if (ms <= 0) return 'geçti';
  if (ms < HOUR) return `${Math.max(1, Math.floor(ms / 60000))} dk`;
  if (ms < 48 * HOUR) return `${Math.floor(ms / HOUR)} sa`;
  return `${Math.floor(ms / (24 * HOUR))} gün`;
}

export function dateLine(date) {
  return `${DAYS[date.getDay()]}, ${date.getDate()} ${MONTHS[date.getMonth()]}`;
}

/** "Bu hafta", "Geçen hafta", then dates: "21–27 Aralık", "30 Kasım – 6 Aralık". */
export function weekLabel(mondayMs, weeksBack) {
  if (weeksBack < 2) return ['Bu hafta', 'Geçen hafta'][weeksBack];
  const from = new Date(mondayMs);
  const to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 6);
  const last = `${to.getDate()} ${MONTHS[to.getMonth()]}`;
  return from.getMonth() === to.getMonth() ? `${from.getDate()}–${last}` : `${from.getDate()} ${MONTHS[from.getMonth()]} – ${last}`;
}

export function clockParts(date, { hour24, seconds }) {
  let h = date.getHours();
  let suffix = '';
  if (!hour24) {
    suffix = h < 12 ? 'ÖÖ' : 'ÖS';
    h = h % 12 || 12;
  }
  return {
    hm: `${hour24 ? pad2(h) : h}:${pad2(date.getMinutes())}`,
    sec: seconds ? `:${pad2(date.getSeconds())}` : '',
    suffix,
  };
}

/** "3. bölüm @Fizik II" -> { title: "3. bölüm", subject: "Fizik II" }; null when there is no title. */
export function parseTaskInput(text) {
  const clean = text.trim().replace(/\s+/g, ' ');
  const m = clean.match(/^(.*\S) @(\S.*)$/);
  const title = m ? m[1] : clean;
  if (!title || title.startsWith('@')) return title ? { title, subject: null } : null;
  return { title, subject: m ? m[2].trim() : null };
}

/** "12", "1,5" or "1.5" -> number; blank -> null; anything else -> NaN. */
export function parseHours(text) {
  const clean = text.trim().replace(',', '.');
  if (!clean) return null;
  const n = Number(clean);
  return Number.isFinite(n) && n > 0 && n <= 1000 ? n : NaN;
}

/** Local "14:05" for an epoch-ms value. */
export function timeText(ms) {
  const d = new Date(ms);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** Short label for chart values: "45 dk", "1,7 sa", "2 sa". */
export function compactDuration(ms) {
  const minutes = Math.round(Math.max(0, ms) / 60000);
  if (minutes < 60) return `${minutes} dk`;
  const hours = Math.round(minutes / 6) / 10;
  return `${String(hours).replace('.', ',')} sa`;
}

const SCALE_STEPS_H = [1, 2, 4, 6, 8, 12, 16, 24];

/** Smallest round hour step (1, 2, 4, 6, 8 ...) that holds `maxMs`. */
export function scaleHours(maxMs) {
  const hours = maxMs / HOUR;
  return SCALE_STEPS_H.find((s) => s >= hours) ?? Math.ceil(hours);
}
