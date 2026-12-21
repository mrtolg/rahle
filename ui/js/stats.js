import { $, h, setText } from './dom.js';
import { WEEK_INITIALS, WEEK_NAMES, compactDuration, durationText, scaleHours } from './format.js';
import { liveFocusMs } from './timer.js';

const el = {
  today: $('#st-today'), week: $('#st-week'), streak: $('#st-streak'), best: $('#st-best'),
  chart: $('#week-chart'), subjects: $('#subject-bars'),
};
const MAX_SUBJECTS = 4;
const HOUR = 3600e3;

let cols = null;
let refEl = null;
let refText = null;

function buildChart() {
  refText = h('span', { class: 'wk-ref-label num' });
  refEl = h('span', { class: 'wk-ref', 'aria-hidden': 'true' }, refText);
  cols = WEEK_INITIALS.map((initial) => {
    const bar = h('span', { class: 'wk-bar' });
    const value = h('span', { class: 'wk-value num', 'aria-hidden': 'true' });
    const area = h('span', { class: 'wk-area' }, bar, value);
    const ini = h('span', { class: 'wk-ini num', text: initial, 'aria-hidden': 'true' });
    const col = h('span', { class: 'wk-col', tabindex: '0' }, area, ini);
    return { col, bar, value, ini };
  });
  el.chart.setAttribute('role', 'img');
  el.chart.replaceChildren(h('span', { class: 'wk-base', 'aria-hidden': 'true' }), refEl, ...cols.map((c) => c.col));
}

function renderChart(days, dayIndex) {
  if (!el.chart) return;
  if (!cols) buildChart();
  const max = Math.max(...days);
  const top = scaleHours(max);
  const bestIndex = max > 0 ? days.indexOf(max) : -1;
  const labelled = new Set([dayIndex]);
  if (bestIndex >= 0 && Math.abs(bestIndex - dayIndex) > 1) labelled.add(bestIndex);

  refText.textContent = `${top} sa`;
  let crowdsRef = false;
  days.forEach((ms, i) => {
    const c = cols[i];
    const frac = Math.min(1, ms / (top * HOUR));
    c.bar.style.setProperty('--f', frac.toFixed(4));
    c.bar.classList.toggle('empty', ms <= 0);
    c.col.classList.toggle('today', i === dayIndex);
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
  el.chart.setAttribute('aria-label', `Bu hafta: ${days.map((ms, i) => `${WEEK_NAMES[i]} ${durationText(ms)}`).join(', ')}`);
}

export function renderStats(snap, now) {
  const live = liveFocusMs(snap, now);
  const { today, week } = snap;
  const dayIndex = (new Date(now).getDay() + 6) % 7;
  const days = week.days_ms.map((ms, i) => (i === dayIndex ? Math.max(ms, today.focus_ms) + live : ms));
  const streak = week.streak_days + (today.focus_ms === 0 && live > 0 ? 1 : 0);

  setText(el.week, durationText(week.total_ms + live));
  setText(el.today, `bugün ${durationText(today.focus_ms + live)}`);
  if (el.streak) {
    el.streak.hidden = streak <= 0;
    setText(el.streak, streak > 0 ? `${streak} gün üst üste` : '');
  }
  const best = snap.settings.best_hours ? snap.best_hours : null;
  if (el.best) {
    el.best.hidden = !best;
    if (best) setText(el.best, `genelde ${best.start_hour}–${best.end_hour} arası verimlisin`);
  }
  renderChart(days, dayIndex);
}

function foldSubjects(list) {
  const rows = list.filter((s) => s.focus_ms > 0).slice().sort((a, b) => b.focus_ms - a.focus_ms);
  if (rows.length <= MAX_SUBJECTS) return rows;
  const rest = rows.slice(MAX_SUBJECTS - 1);
  return [...rows.slice(0, MAX_SUBJECTS - 1), { subject: 'diğer', focus_ms: rest.reduce((sum, s) => sum + s.focus_ms, 0) }];
}

export function renderSubjects({ today }) {
  if (!el.subjects) return;
  const rows = foldSubjects(today.by_subject);
  const max = rows[0]?.focus_ms || 1;
  const old = new Map([...el.subjects.children].map((row) => [row.dataset.name, row]));
  const next = rows.map((s) => {
    let row = old.get(s.subject);
    if (!row) {
      row = h('div', { class: 'sb-row', 'data-name': s.subject, tabindex: '0' },
        h('span', { class: 'sb-name', text: s.subject }),
        h('span', { class: 'sb-track', 'aria-hidden': 'true' }, h('span', { class: 'sb-fill' })),
        h('span', { class: 'sb-val num' }));
    }
    row.dataset.tip = `${s.subject}: ${durationText(s.focus_ms)}`;
    row.querySelector('.sb-fill').style.setProperty('--w', (s.focus_ms / max).toFixed(4));
    setText(row.querySelector('.sb-val'), durationText(s.focus_ms));
    return row;
  });
  el.subjects.replaceChildren(...next);
}
