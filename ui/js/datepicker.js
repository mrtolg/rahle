import { h, icon } from './dom.js';
import { WEEK_INITIALS, monthCells, pad2 } from './format.js';

const DEFAULT_HOUR = 9;
const MINUTE_STEP = 5;

const titleFormat = new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric' });
const valueFormat = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', weekday: 'short', hour: '2-digit', minute: '2-digit' });
const dayFormat = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', weekday: 'long' });

const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const startOfMonth = (d) => new Date(d.getFullYear(), d.getMonth(), 1);
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const addMonths = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, 1);

const numberOptions = (count, step) =>
  Array.from({ length: count }, (_, i) => h('option', { value: i * step, text: pad2(i * step) }));

const KEY_STEPS = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

/**
 * A month calendar with a time, shown in `popover` and opened by `button`.
 * Only today and later can be picked. `value` is a timestamp in ms, or null.
 */
export function createDatePicker(button, popover) {
  const placeholder = button.textContent;
  let value = null;
  let view = startOfMonth(new Date());
  // The day that takes keyboard focus; the rest of the grid is skipped by Tab.
  let cursor = null;

  const title = h('p', { class: 'cal-title', 'aria-live': 'polite' });
  const prev = h('button', { class: 'icon', type: 'button', 'aria-label': 'Önceki ay' }, icon('prev'));
  const next = h('button', { class: 'icon', type: 'button', 'aria-label': 'Sonraki ay' }, icon('next'));
  const grid = h('div', { class: 'cal-grid' });
  const hour = h('select', { 'aria-label': 'Saat' }, numberOptions(24, 1));
  const minute = h('select', { 'aria-label': 'Dakika' }, numberOptions(60 / MINUTE_STEP, MINUTE_STEP));
  const note = h('p', { class: 'cal-note', hidden: true, text: 'Geçmiş bir saat seçilemez.' });
  const done = h('button', { class: 'text', type: 'button', text: 'Tamam' });
  hour.value = DEFAULT_HOUR;

  popover.append(
    h('div', { class: 'cal-head' }, title, prev, next),
    h('div', { class: 'cal-week', 'aria-hidden': 'true' }, WEEK_INITIALS.map((d) => h('span', { text: d }))),
    grid,
    h('div', { class: 'cal-time' }, h('span', { text: 'Saat' }), hour, h('span', { 'aria-hidden': 'true', text: ':' }), minute, done),
    note,
  );

  const inPast = () => value !== null && value.getTime() <= Date.now();

  function sync() {
    button.textContent = value ? valueFormat.format(value) : placeholder;
    button.classList.toggle('empty', !value);
    note.hidden = !inPast();
  }

  function render() {
    const today = startOfDay(new Date());
    const [year, month] = [view.getFullYear(), view.getMonth()];
    const inView = (d) => d && d.getFullYear() === year && d.getMonth() === month;
    const focusDay = [cursor, value, today].find(inView)?.getDate() ?? 1;
    const selected = inView(value) ? value.getDate() : 0;

    const label = titleFormat.format(view);
    title.textContent = label[0].toLocaleUpperCase('tr-TR') + label.slice(1);
    prev.disabled = view <= startOfMonth(today);
    grid.replaceChildren(...monthCells(year, month).map((day) => {
      if (!day) return h('span');
      const date = new Date(year, month, day);
      return h('button', {
        class: date.getTime() === today.getTime() ? 'cal-day today' : 'cal-day', type: 'button', text: day,
        'data-day': day, disabled: date < today, tabindex: day === focusDay ? '0' : '-1',
        'aria-pressed': String(day === selected), 'aria-label': dayFormat.format(date),
      });
    }));
  }

  const focusCursor = () => grid.querySelector('[tabindex="0"]')?.focus();

  function pick(day) {
    value = new Date(view.getFullYear(), view.getMonth(), day, Number(hour.value), Number(minute.value));
    cursor = startOfDay(value);
    sync();
    render();
    focusCursor();
  }

  function moveCursor(to) {
    const today = startOfDay(new Date());
    cursor = to < today ? today : to;
    view = startOfMonth(cursor);
    render();
    focusCursor();
  }

  function setTime() {
    if (!value) return;
    value.setHours(Number(hour.value), Number(minute.value));
    sync();
  }

  grid.addEventListener('click', (e) => {
    const day = e.target.closest('.cal-day');
    if (day) pick(Number(day.dataset.day));
  });
  grid.addEventListener('keydown', (e) => {
    const day = e.target.closest('.cal-day');
    if (!day) return;
    const from = new Date(view.getFullYear(), view.getMonth(), Number(day.dataset.day));
    if (e.key in KEY_STEPS) moveCursor(addDays(from, KEY_STEPS[e.key]));
    else if (e.key === 'PageUp') moveCursor(new Date(from.getFullYear(), from.getMonth() - 1, from.getDate()));
    else if (e.key === 'PageDown') moveCursor(new Date(from.getFullYear(), from.getMonth() + 1, from.getDate()));
    else return;
    e.preventDefault();
  });
  const turn = (months) => {
    view = addMonths(view, months);
    cursor = null;
    render();
  };
  prev.addEventListener('click', () => turn(-1));
  next.addEventListener('click', () => turn(1));
  hour.addEventListener('change', setTime);
  minute.addEventListener('change', setTime);
  done.addEventListener('click', () => popover.hidePopover());

  popover.addEventListener('toggle', (e) => {
    const open = e.newState === 'open';
    button.setAttribute('aria-expanded', String(open));
    if (!open) return;
    view = startOfMonth(value ?? new Date());
    cursor = null;
    render();
    focusCursor();
  });

  sync();
  return {
    /** The chosen moment in ms, or null when nothing is chosen or it has already passed. */
    get value() { return value && !inPast() ? value.getTime() : null; },
    open() { popover.showPopover(); },
    reset() {
      value = null;
      hour.value = DEFAULT_HOUR;
      minute.value = 0;
      sync();
    },
  };
}
