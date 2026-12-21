import { $, h, setText } from './dom.js';
import { durationText, pad2, timeText } from './format.js';
import { daySummary, nextUp, rulerRange, tickSteps } from './ruler.js';
import { state } from './state.js';
import { liveFocusMs } from './timing.js';

const root = $('#dayline');
const MIN = 60e3;
const HOUR = 60 * MIN;
// A bar this wide has room for its length written inside it.
const LABEL_MIN_PX = 58;

const summary = h('p', { class: 'rl-sum' });
const upcoming = h('p', { class: 'rl-next' });
const zoomLabel = h('span', { text: 'Yakınlaştır' });
const zoomButton = h('button', { class: 'text', type: 'button', 'aria-pressed': 'false' }, zoomLabel, h('kbd', { text: 'Z' }));
const track = h('div', { class: 'rl', role: 'img' });

let zoomed = false;
let key = '';

const pct = (v) => `${(Math.min(1, Math.max(0, v)) * 100).toFixed(3)}%`;

function place(el, left, width) {
  el.style.left = pct(left);
  if (width != null) el.style.width = pct(width);
  return el;
}

function buildTicks(start, end, width) {
  const pxPerHour = width / ((end - start) / HOUR);
  const { labelEvery, minor } = tickSteps(pxPerHour);
  const out = [];
  for (let at = start; at <= end; at += minor * MIN) {
    const date = new Date(at);
    // The last tick of a whole day is the next midnight, which the ruler calls 24.
    const hour = at === end && date.getHours() === 0 ? 24 : date.getHours();
    const onHour = date.getMinutes() === 0;
    const major = onHour && hour % labelEvery === 0;
    const left = (at - start) / (end - start);
    out.push(place(h('span', { class: major ? 'rl-tick major' : onHour ? 'rl-tick hour' : 'rl-tick', 'aria-hidden': 'true' }), left));
    if (major) {
      const text = pxPerHour >= 180 ? `${pad2(hour)}:00` : pad2(hour);
      out.push(place(h('span', { class: 'rl-hour num', 'aria-hidden': 'true', text }), left));
    }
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
  if (!track.isConnected) root.replaceChildren(h('div', { class: 'rl-head' }, summary, upcoming, zoomButton), track);

  const { settings, today, deadlines, timer, tasks } = snap;
  const live = liveFocusMs(snap, now);
  const ghost = ghostOf(timer, now);
  const spans = today.spans.map((s) => [s.start_ms, s.end_ms, s.task_id]);
  if (live) spans.push([timer.segment_started_at_ms, now, timer.task_id]);

  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const { start, end } = rulerRange({
    midnight, startHour: settings.day_start_hour, endHour: settings.day_end_hour,
    spans, now, phaseEnd: ghost?.to ?? null, zoomed,
  });
  const exams = deadlines.filter((d) => d.at_ms >= midnight && d.at_ms < midnight + 24 * HOUR);
  const count = spans.length;
  const total = today.focus_ms + live;

  setText(summary, daySummary(total, count));
  setText(upcoming, nextUp(timer, now, exams));

  const width = track.clientWidth;
  const titles = new Map(tasks.map((t) => [t.id, t.title]));
  const nextKey = [
    Math.floor(now / MIN), start, end, width,
    spans.map((s) => `${s[0]}-${Math.floor(s[1] / MIN)}-${titles.get(s[2]) ?? ''}`).join(','),
    ghost ? `${ghost.kind}${ghost.to}` : '', exams.map((d) => `${d.id}@${d.at_ms}${d.title}`).join(','),
  ].join('|');
  if (nextKey === key) return;
  key = nextKey;

  const pos = (ms) => (ms - start) / (end - start);
  const focused = track.contains(document.activeElement) ? document.activeElement.dataset.key : null;

  const marks = [];
  if (now > start) marks.push(place(h('span', { class: 'rl-past', 'aria-hidden': 'true' }), 0, pos(Math.min(now, end))));
  spans.forEach(([from, to, taskId], i) => {
    const a = pos(Math.max(from, start));
    const b = pos(Math.min(to, end));
    if (b <= a) return;
    const length = durationText(to - from);
    const title = titles.get(taskId);
    const tip = `${timeText(from)}–${timeText(to)}, ${length}${title ? `, ${title}` : ''}`;
    const label = (b - a) * width >= LABEL_MIN_PX ? h('span', { class: 'rl-len', 'aria-hidden': 'true', text: length }) : null;
    marks.push(place(h('span', { class: 'rl-bar', tabindex: '0', 'data-key': `bar${i}`, 'data-tip': tip, 'aria-label': tip }, label), a, b - a));
  });
  if (ghost) {
    const a = pos(Math.max(ghost.from, start));
    const b = pos(Math.min(ghost.to, end));
    if (b > a) marks.push(place(h('span', { class: `rl-ghost ${ghost.kind}`, 'aria-hidden': 'true' }), a, b - a));
    // The end time sits right after the outline, unless the ruler ends there.
    if (ghost.to <= end && b < 0.94) marks.push(place(h('span', { class: 'rl-end num', 'aria-hidden': 'true', text: timeText(ghost.to) }), b));
  }
  for (const d of exams) {
    if (d.at_ms < start || d.at_ms > end) continue;
    const tip = `${d.title}, ${timeText(d.at_ms)}`;
    marks.push(place(h('span', { class: 'rl-flag', tabindex: '0', 'data-key': `flag${d.id}`, 'data-tip': tip, 'aria-label': tip }), pos(d.at_ms)));
  }
  if (now >= start && now <= end) marks.push(place(h('span', { class: 'rl-now', 'aria-hidden': 'true' }), pos(now)));

  track.setAttribute('aria-label', `${timeText(start)} ile ${end - midnight === 24 * HOUR ? '24:00' : timeText(end)} arası. ${daySummary(total, count)}`);
  track.replaceChildren(h('span', { class: 'rl-edge', 'aria-hidden': 'true' }), ...buildTicks(start, end, width), ...marks);
  if (focused) track.querySelector(`[data-key="${focused}"]`)?.focus();
}

const redraw = () => {
  key = '';
  if (state.snap) renderDayline(state.snap, Date.now());
};

/** Switches the ruler between the whole day and the hours around today's work. */
export function toggleRulerZoom() {
  zoomed = !zoomed;
  zoomButton.setAttribute('aria-pressed', String(zoomed));
  zoomLabel.textContent = zoomed ? 'Tüm gün' : 'Yakınlaştır';
  redraw();
}

zoomButton.addEventListener('click', toggleRulerZoom);
// Tick density depends on the width, so a resized window draws the ruler again.
if (root) new ResizeObserver(redraw).observe(root);
