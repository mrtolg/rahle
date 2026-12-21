import { $, h, setText } from './dom.js';
import { WEEK_INITIALS, WEEK_NAMES, durationText } from './format.js';
import { liveFocusMs } from './timer.js';

const el = { today: $('#st-today'), week: $('#st-week'), streak: $('#st-streak'), best: $('#st-best'), bars: $('#st-bars') };
const subjects = $('#subjects');
const subjectList = $('#subject-list');
let barsKey = '';

export function renderStats(snap, now) {
  const live = liveFocusMs(snap, now);
  const { today, week } = snap;
  const dayIndex = (new Date(now).getDay() + 6) % 7;
  const days = week.days_ms.map((ms, i) => (i === dayIndex ? Math.max(ms, today.focus_ms) + live : ms));
  const streak = week.streak_days + (today.focus_ms === 0 && live > 0 ? 1 : 0);

  setText(el.today, durationText(today.focus_ms + live));
  setText(el.week, durationText(week.total_ms + live));
  setText(el.streak, `${streak} gün`);

  const best = snap.settings.best_hours ? snap.best_hours : null;
  el.best.hidden = !best;
  if (best) setText(el.best, `genelde ${best.start_hour}–${best.end_hour} arası verimlisin`);

  const key = days.map((ms) => Math.round(ms / 60000)).join(',') + dayIndex;
  if (key === barsKey) return;
  barsKey = key;
  const scale = Math.max(...days, 3600e3);
  el.bars.setAttribute('aria-label', `Bu hafta: ${days.map((ms, i) => `${WEEK_NAMES[i]} ${durationText(ms)}`).join(', ')}`);
  el.bars.replaceChildren(...days.map((ms, i) => {
    const fill = h('span', { class: 'fill' });
    fill.style.height = `${Math.max(ms > 0 ? 8 : 0, (ms / scale) * 100)}%`;
    return h('span', { class: `bar ${i === dayIndex ? 'today' : ''}`, title: `${WEEK_NAMES[i]}: ${durationText(ms)}` },
      h('span', { class: 'well' }, fill), h('span', { class: 'initial', text: WEEK_INITIALS[i] }));
  }));
}

export function renderSubjects({ today }) {
  const rows = today.by_subject.map((s) => h('li', {}, h('span', { text: s.subject }), h('span', { class: 'num', text: durationText(s.focus_ms) })));
  subjectList.replaceChildren(...(rows.length ? rows : [h('li', { class: 'empty', text: 'Bugün derse bağlı seans yok.' })]));
}

export function closeSubjects() {
  if (!subjects.open) return false;
  subjects.open = false;
  return true;
}
