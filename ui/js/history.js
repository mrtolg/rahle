import { api } from './api.js';
import { remarkText } from './coach.js';
import { $, h, icon, setText } from './dom.js';
import { WEEK_INITIALS, WEEK_NAMES, compactDuration, dateLine, durationText, scaleHours, timeText, weekLabel } from './format.js';
import { createSheet } from './sheet.js';
import { state } from './state.js';

const MIN = 60e3;
const HOUR = 60 * MIN;
const MAX_SUBJECTS = 4;
// Days start at midnight by today's UTC offset. After a clock change that can be 23:00 the
// evening before, so dates are read at noon.
const NOON = 12 * HOUR;

const el = {
  sheet: $('#week-sheet'), prev: $('#wk-prev'), next: $('#wk-next'), name: $('#wk-name'),
  total: $('#st-week'), streak: $('#st-streak'), remarks: $('#remark-list'), chart: $('#week-chart'),
  dayName: $('#day-name'), dayTotal: $('#day-total'), dayFacts: $('#day-facts'), subjects: $('#subject-bars'),
  entries: $('#day-entries'), done: $('#day-done'), doneList: $('#day-done-list'),
};
const sheet = createSheet(el.sheet);

let weeksBack = 0;
let picked = null;
let log = null;
let asked = 0;
let cols = null;
let refEl = null;
let refText = null;

const todayIndex = () => (weeksBack === 0 ? (new Date().getDay() + 6) % 7 : -1);

/** The day whose details are open: the one clicked, else today, else the last one with work. */
function shownDay({ days }) {
  if (picked !== null) return picked;
  if (weeksBack === 0) return todayIndex();
  return Math.max(0, days.findLastIndex((d) => d.focus_ms > 0));
}

function buildChart() {
  refText = h('span', { class: 'wk-ref-label num' });
  refEl = h('span', { class: 'wk-ref', 'aria-hidden': 'true' }, refText);
  cols = WEEK_INITIALS.map((initial, i) => {
    const bar = h('span', { class: 'wk-bar' });
    const value = h('span', { class: 'wk-value num', 'aria-hidden': 'true' });
    const col = h('button', { class: 'wk-col', type: 'button' },
      h('span', { class: 'wk-area' }, bar, value),
      h('span', { class: 'wk-ini num', text: initial, 'aria-hidden': 'true' }));
    col.addEventListener('click', () => { picked = i; render(); });
    return { col, bar, value };
  });
  el.chart.setAttribute('role', 'group');
  el.chart.setAttribute('aria-label', 'Günlere göre çalışma');
  el.chart.replaceChildren(h('span', { class: 'wk-base', 'aria-hidden': 'true' }), refEl, ...cols.map((c) => c.col));
}

function renderChart(days, shown) {
  if (!cols) buildChart();
  const today = todayIndex();
  const totals = days.map((d) => d.focus_ms);
  const max = Math.max(...totals);
  const top = scaleHours(max);
  const bestIndex = max > 0 ? totals.indexOf(max) : -1;
  const labelled = new Set([shown]);
  if (bestIndex >= 0 && Math.abs(bestIndex - shown) > 1) labelled.add(bestIndex);

  refText.textContent = `${top} sa`;
  let crowdsRef = false;
  totals.forEach((ms, i) => {
    const c = cols[i];
    const frac = Math.min(1, ms / (top * HOUR));
    c.bar.style.setProperty('--f', frac.toFixed(4));
    c.bar.classList.toggle('empty', ms <= 0);
    c.col.classList.toggle('today', i === today);
    c.col.setAttribute('aria-pressed', String(i === shown));
    c.col.disabled = today >= 0 && i > today;
    c.col.dataset.tip = ms > 0 ? `${WEEK_NAMES[i]}: ${durationText(ms)}` : `${WEEK_NAMES[i]}: çalışma yok`;
    c.col.setAttribute('aria-label', c.col.dataset.tip);
    const show = ms > 0 && labelled.has(i);
    c.value.hidden = !show;
    c.value.style.setProperty('--f', frac.toFixed(4));
    if (show) {
      setText(c.value, compactDuration(ms));
      if (i === 6 && frac > 0.75) crowdsRef = true;
    }
  });
  refEl.classList.toggle('crowded', crowdsRef);
}

function foldSubjects(rows) {
  if (rows.length <= MAX_SUBJECTS) return rows;
  const rest = rows.slice(MAX_SUBJECTS - 1);
  return [...rows.slice(0, MAX_SUBJECTS - 1), { subject: 'diğer', focus_ms: rest.reduce((sum, s) => sum + s.focus_ms, 0) }];
}

function subjectRow({ subject, focus_ms }, max) {
  return h('div', { class: 'sb-row' },
    h('span', { class: 'sb-name', text: subject }),
    h('span', { class: 'sb-track', 'aria-hidden': 'true' }, h('span', { class: 'sb-fill', style: `--w: ${(focus_ms / max).toFixed(4)}` })),
    h('span', { class: 'sb-val num', text: durationText(focus_ms) }));
}

function entryRow({ start_ms, end_ms, task, subject }) {
  const ms = end_ms - start_ms;
  return h('li', {},
    h('span', { class: 'en-time num', text: `${timeText(start_ms)}–${timeText(end_ms)}` }),
    h('span', { class: 'en-what' },
      h('span', { class: 'title', text: task ?? subject ?? 'Görevsiz çalışma' }),
      task && subject ? h('span', { class: 'en-subject', text: subject }) : null),
    h('span', { class: 'en-long num', text: ms < MIN ? '<1 dk' : durationText(ms) }));
}

function renderDay(day) {
  setText(el.dayName, dateLine(new Date(day.start_ms + NOON)));
  setText(el.dayTotal, day.focus_ms > 0 ? durationText(day.focus_ms) : '');
  const count = day.entries.length;
  setText(el.dayFacts, !count ? 'Bu gün için çalışma kaydı yok.'
    : count === 1 ? 'Tek oturum' : `${count} oturum, en uzunu ${durationText(day.longest_ms)}`);
  const subjects = foldSubjects(day.by_subject);
  el.subjects.replaceChildren(...subjects.map((s) => subjectRow(s, subjects[0].focus_ms)));
  el.entries.replaceChildren(...day.entries.map(entryRow));
  el.done.hidden = !day.done.length;
  el.doneList.replaceChildren(...day.done.map((title) => h('li', {}, icon('check'), h('span', { text: title }))));
}

function render() {
  const { week, remarks } = log;
  const shown = shownDay(week);
  const streak = state.snap.week.streak_days;
  setText(el.name, weekLabel(week.days[0].start_ms + NOON, weeksBack));
  el.prev.disabled = !week.has_earlier;
  el.next.disabled = weeksBack === 0;
  setText(el.total, durationText(week.total_ms));
  setText(el.streak, weeksBack === 0 && streak > 1 ? `${streak} gün üst üste` : '');
  const lines = weeksBack === 0 ? remarks.map(remarkText).filter(Boolean) : [];
  el.remarks.hidden = !lines.length;
  el.remarks.replaceChildren(...lines.map((text) => h('li', { text })));
  renderChart(week.days, shown);
  renderDay(week.days[shown]);
}

/** Fetches the shown week again; does nothing while the sheet is closed. */
export async function refreshHistory() {
  if (el.sheet.hidden) return;
  const mine = ++asked;
  const next = await api.history(weeksBack);
  // Only the latest question counts: weeks can be paged faster than they arrive.
  if (!next || mine !== asked) return;
  log = next;
  render();
}

function turnTo(weeks) {
  weeksBack = Math.max(0, weeks);
  picked = null;
  refreshHistory();
}

export function openHistory() {
  sheet.show();
  turnTo(0);
}

export function initHistory() {
  el.prev.append(icon('prev'));
  el.next.append(icon('next'));
  el.prev.addEventListener('click', () => turnTo(weeksBack + 1));
  el.next.addEventListener('click', () => turnTo(weeksBack - 1));
}
