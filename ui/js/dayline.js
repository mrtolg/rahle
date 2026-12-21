import { $, h } from './dom.js';
import { durationText, pad2, timeText } from './format.js';
import { liveFocusMs } from './timer.js';

const root = $('#dayline');
const HOUR = 3600e3;
const LABEL_EVERY = 3;

let key = '';
let ticksKey = '';
let ticks = null;

const pct = (v) => `${(Math.min(1, Math.max(0, v)) * 100).toFixed(3)}%`;

function place(el, left, width) {
  el.style.left = pct(left);
  if (width != null) el.style.width = pct(width);
  return el;
}

function buildTicks(startHour, endHour) {
  const span = endHour - startHour;
  const out = [];
  for (let hour = startHour; hour <= endHour; hour += 1) {
    const major = (hour - startHour) % LABEL_EVERY === 0;
    out.push(place(h('span', { class: major ? 'rl-tick major' : 'rl-tick', 'aria-hidden': 'true' }), (hour - startHour) / span));
    if (major) out.push(place(h('span', { class: 'rl-hour num', 'aria-hidden': 'true', text: pad2(hour % 24) }), (hour - startHour) / span));
  }
  return out;
}

function ghostOf(timer, now) {
  const running = timer.status === 'running' && Number.isFinite(timer.ends_at_ms) && timer.ends_at_ms > now;
  if (!running) return null;
  return { from: now, to: timer.ends_at_ms, kind: timer.phase === 'focus' ? 'focus' : 'break' };
}

export function renderDayline(snap, now) {
  if (!root) return;
  const { settings, today, deadlines, timer } = snap;
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const start = midnight + settings.day_start_hour * HOUR;
  const end = midnight + settings.day_end_hour * HOUR;
  const live = liveFocusMs(snap, now);
  const minute = Math.floor(now / 60000);
  const ghost = ghostOf(timer, now);

  const spans = today.spans.map((s) => [s.start_ms, s.end_ms]);
  if (live) spans.push([timer.segment_started_at_ms, now]);
  const todays = deadlines.filter((d) => d.at_ms >= start && d.at_ms <= end);

  const nextKey = [
    minute, start, end, spans.map((s) => `${s[0]}-${Math.floor(s[1] / 60000)}`).join(','),
    ghost ? `${ghost.kind}${ghost.to}` : '', todays.map((d) => `${d.id}@${d.at_ms}${d.title}`).join(','),
  ].join('|');
  if (nextKey === key) return;
  key = nextKey;

  const pos = (ms) => (ms - start) / (end - start);
  const focused = document.activeElement?.closest?.('#dayline') ? document.activeElement.dataset.key : null;

  if (!ticks || ticksKey !== `${start}|${end}`) {
    ticksKey = `${start}|${end}`;
    ticks = buildTicks(settings.day_start_hour, settings.day_end_hour);
  }

  const marks = [];
  spans.forEach(([from, to], i) => {
    const a = pos(Math.max(from, start));
    const b = pos(Math.min(to, end));
    if (b <= a) return;
    const bar = place(h('span', {
      class: 'rl-bar', tabindex: '0', 'data-key': `bar${i}`,
      'data-tip': `${timeText(from)}–${timeText(to)}, ${durationText(to - from)}`,
      'aria-label': `${timeText(from)}–${timeText(to)}, ${durationText(to - from)}`,
    }), a, b - a);
    marks.push(bar);
  });
  if (ghost) {
    const a = pos(Math.max(ghost.from, start));
    const b = pos(Math.min(ghost.to, end));
    if (b > a) marks.push(place(h('span', { class: `rl-ghost ${ghost.kind}`, 'aria-hidden': 'true' }), a, b - a));
  }
  for (const d of todays) {
    marks.push(place(h('span', {
      class: 'rl-flag', tabindex: '0', 'data-key': `flag${d.id}`,
      'data-tip': `${d.title}, ${timeText(d.at_ms)}`, 'aria-label': `${d.title}, ${timeText(d.at_ms)}`,
    }), pos(d.at_ms)));
  }
  if (now >= start && now <= end) marks.push(place(h('span', { class: 'rl-now', 'aria-hidden': 'true' }), pos(now)));

  const count = today.spans.length + (live ? 1 : 0);
  const total = today.focus_ms + live;
  root.setAttribute('role', 'img');
  root.setAttribute('aria-label', count ? `Bugün ${count} odak seansı, ${durationText(total)}` : 'Bugün henüz odak seansı yok');
  root.replaceChildren(h('div', { class: 'rl' }, h('span', { class: 'rl-edge', 'aria-hidden': 'true' }), ...ticks, ...marks));
  if (focused) root.querySelector(`[data-key="${focused}"]`)?.focus();
}
