import { $, h } from './dom.js';
import { durationText } from './format.js';
import { liveFocusMs } from './timer.js';

const root = $('#dayline');
const pct = (v) => `${(Math.min(1, Math.max(0, v)) * 100).toFixed(3)}%`;

function at(className, left, props = {}, width) {
  const el = h('span', { class: className, ...props });
  el.style.left = pct(left);
  if (width != null) el.style.width = pct(width);
  return el;
}

export function renderDayline(snap, now) {
  const { settings, today, deadlines, timer } = snap;
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const start = midnight + settings.day_start_hour * 3600e3;
  const end = midnight + settings.day_end_hour * 3600e3;
  const pos = (ms) => (ms - start) / (end - start);

  const spans = today.spans.map((s) => [s.start_ms, s.end_ms]);
  const live = liveFocusMs(snap, now);
  if (live) spans.push([timer.segment_started_at_ms, now]);

  const kids = [h('span', { class: 'dl-track' })];
  for (const [from, to] of spans) {
    const a = Math.max(0, pos(from));
    const b = Math.min(1, pos(to));
    if (b > a) kids.push(at('dl-span', a, {}, b - a));
  }
  for (const d of deadlines) {
    if (d.at_ms >= start && d.at_ms <= end) kids.push(at('dl-notch', pos(d.at_ms), { title: d.title }));
  }
  if (now >= start && now <= end) kids.push(at('dl-now', pos(now)));

  const first = Math.ceil(settings.day_start_hour / 4) * 4;
  const labels = [settings.day_start_hour];
  for (let hour = first; hour < settings.day_end_hour; hour += 4) if (hour - settings.day_start_hour >= 2) labels.push(hour);
  for (const hour of labels) kids.push(at('dl-hour', (hour - settings.day_start_hour) / (settings.day_end_hour - settings.day_start_hour), { text: String(hour).padStart(2, '0') }));

  const total = today.focus_ms + live;
  root.setAttribute('aria-label', `Gün çizgisi: bugün ${durationText(total)} odak`);
  root.replaceChildren(...kids);
}
