// In-memory stand-in for the Tauri backend, used when the page is opened in a plain browser.
const MIN = 60e3;
const HOUR = 3600e3;
const DAY = 24 * HOUR;

export const DEFAULTS = {
  timer_mode: 'pomodoro', focus_min: 25, short_break_min: 5, long_break_min: 15, long_every: 4,
  auto_advance: false, hour24: true, show_seconds: false, clock_face: 'plain', hero_timer: false, quiet_focus: true, theme: 'system', accent: 'amber', lists: 'idle', sound: 'off', volume: 0.4,
  duck_on_break: true, chime: true, notify: true, idle_check: true, idle_minutes: 10,
  night_dim: true, break_scene: false, remarks: true, autostart: false,
  window_mode: 'board', day_start_hour: 0, day_end_hour: 24,
  setup_done: false,
};

const REMARKS = [
  { kind: 'exam_behind', title: 'Fizik II', needed_ms: 168 * MIN, average_ms: 35 * MIN },
  { kind: 'versus_usual', today_ms: 55 * MIN, usual_ms: 95 * MIN },
  { kind: 'best_hours', start_hour: 20, end_hour: 22, percent: 40 },
];

const freshTimer = () => ({
  phase: 'focus', status: 'idle', mode: 'pomodoro', ends_at_ms: null, remaining_ms: null,
  segment_started_at_ms: null, phase_started_at_ms: null, elapsed_ms: 0, cycle: 0, task_id: null,
});

const startOfDay = (ms) => new Date(ms).setHours(0, 0, 0, 0);

export function createMock() {
  const subs = {};
  const now0 = Date.now();
  let seq = 100;
  let timeout;

  const s = {
    // The first-run setup stays out of the way unless the page is opened with ?setup.
    settings: { ...DEFAULTS, setup_done: !new URLSearchParams(location.search).has('setup') },
    timer: freshTimer(),
    tasks: [
      { id: 1, title: 'Lineer cebir, 3. bölüm', subject: 'Lineer cebir', done: false, done_at_ms: null },
      { id: 2, title: 'Fizik problemleri', subject: 'Fizik II', done: false, done_at_ms: null },
      { id: 3, title: 'Olasılık özeti', subject: 'Olasılık', done: false, done_at_ms: null },
      { id: 4, title: 'Kütüphane kitabını iade et', subject: null, done: true, done_at_ms: now0 - HOUR },
    ],
    deadlines: [
      { id: 1, title: 'Fizik II', at_ms: now0 + 4 * DAY + 2 * HOUR, target_hours: 20, created_at_ms: now0 - 10 * DAY },
      { id: 2, title: 'Olasılık', at_ms: now0 + 11 * DAY, target_hours: null, created_at_ms: now0 - 10 * DAY },
      { id: 3, title: 'Kimya laboratuvarı', at_ms: now0 + 31 * HOUR, target_hours: null, created_at_ms: now0 - 10 * DAY },
    ],
    notes: [],
    sessions: [
      { start_ms: now0 - 3 * HOUR, end_ms: now0 - 3 * HOUR + 25 * MIN, task_id: 1, task: 'Lineer cebir, 3. bölüm', subject: 'Lineer cebir' },
      { start_ms: now0 - 90 * MIN, end_ms: now0 - 60 * MIN, task_id: 2, task: 'Fizik problemleri', subject: 'Fizik II' },
    ],
    pastWeekMin: [90, 120, 45, 150, 60, 0, 0],
  };

  const phaseMs = (phase) =>
    MIN * (phase === 'focus' ? s.settings.focus_min : phase === 'short_break' ? s.settings.short_break_min : s.settings.long_break_min);

  function emit(name, payload) {
    subs[name]?.forEach((cb) => cb(payload));
  }

  function snapshot() {
    const now = Date.now();
    const d0 = startOfDay(now);
    const clipped = s.sessions
      .map((x) => ({ ...x, start_ms: Math.max(x.start_ms, d0), end_ms: Math.min(x.end_ms, d0 + DAY) }))
      .filter((x) => x.end_ms > x.start_ms);
    const focus_ms = clipped.reduce((sum, x) => sum + x.end_ms - x.start_ms, 0);
    const bySubject = {};
    for (const x of clipped) if (x.subject) bySubject[x.subject] = (bySubject[x.subject] ?? 0) + x.end_ms - x.start_ms;

    const byTask = new Map();
    for (const x of clipped) if (x.task_id != null) byTask.set(x.task_id, (byTask.get(x.task_id) ?? 0) + x.end_ms - x.start_ms);

    const today = (new Date(now).getDay() + 6) % 7;
    const days_ms = s.pastWeekMin.map((m, i) => (i < today ? m * MIN : i === today ? focus_ms : 0));
    const streak_days = focus_ms > 0 ? 4 : 3;

    const pace = s.deadlines.filter((d) => d.target_hours).map((d) => {
      const remaining_ms = Math.max(0, d.target_hours * HOUR - 6 * HOUR);
      const daysLeft = Math.max(1, Math.ceil((d.at_ms - now) / DAY));
      return { deadline_id: d.id, remaining_ms, needed_today_ms: remaining_ms / daysLeft, done_today_ms: focus_ms };
    });

    return {
      settings: { ...s.settings },
      timer: { ...s.timer },
      tasks: structuredClone(s.tasks),
      deadlines: structuredClone(s.deadlines),
      notes: structuredClone(s.notes),
      today: {
        focus_ms,
        spans: clipped.map(({ start_ms, end_ms, task_id }) => ({ start_ms, end_ms, task_id: task_id ?? null })),
        by_subject: Object.entries(bySubject).map(([subject, ms]) => ({ subject, focus_ms: ms })).sort((a, b) => b.focus_ms - a.focus_ms),
        by_task: [...byTask].map(([task_id, ms]) => ({ task_id, focus_ms: ms })),
      },
      week: { days_ms, total_ms: days_ms.reduce((a, b) => a + b, 0), streak_days },
      pace,
      remarks: s.settings.remarks ? REMARKS : [],
      away: [],
      now_ms: now,
      utc_offset_min: -new Date(now).getTimezoneOffset(),
    };
  }

  function history(weeksBack) {
    const d = new Date(startOfDay(Date.now()));
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7) - 7 * weeksBack);
    const days = s.pastWeekMin.map((minutes, i) => {
      const start_ms = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i).getTime();
      const isToday = start_ms === startOfDay(Date.now());
      const past = start_ms < Date.now() && !isToday && minutes > 0;
      const entries = isToday ? s.sessions.filter((x) => x.start_ms >= start_ms).map(({ task_id, ...entry }) => entry)
        : past ? [
          { start_ms: start_ms + 9.5 * HOUR, end_ms: start_ms + 9.5 * HOUR + minutes * MIN * 0.6, task: 'Seriler, alıştırmalar', subject: 'Matematik' },
          { start_ms: start_ms + 14 * HOUR, end_ms: start_ms + 14 * HOUR + minutes * MIN * 0.4, task: null, subject: null },
        ] : [];
      const subjects = {};
      for (const e of entries) if (e.subject) subjects[e.subject] = (subjects[e.subject] ?? 0) + e.end_ms - e.start_ms;
      return {
        start_ms, entries,
        focus_ms: entries.reduce((sum, e) => sum + e.end_ms - e.start_ms, 0),
        longest_ms: Math.max(0, ...entries.map((e) => e.end_ms - e.start_ms)),
        by_subject: Object.entries(subjects).map(([subject, focus_ms]) => ({ subject, focus_ms })).sort((a, b) => b.focus_ms - a.focus_ms),
        done: isToday ? s.tasks.filter((t) => t.done).map((t) => t.title) : past ? ['Ödev 4'] : [],
      };
    });
    return {
      week: { days, total_ms: days.reduce((sum, x) => sum + x.focus_ms, 0), has_earlier: weeksBack < 3 },
      remarks: s.settings.remarks ? REMARKS : [],
    };
  }

  function addSession(start, end) {
    const task = s.tasks.find((t) => t.id === s.timer.task_id);
    if (end - start > 1000) s.sessions.push({ start_ms: start, end_ms: end, task_id: task?.id ?? null, task: task?.title ?? null, subject: task?.subject ?? null });
  }

  function begin() {
    const t = s.timer;
    const now = Date.now();
    if (t.status === 'idle') {
      t.mode = t.phase === 'focus' && s.settings.timer_mode === 'flow' ? 'flow' : 'pomodoro';
      t.elapsed_ms = 0;
      t.phase_started_at_ms = now;
      t.remaining_ms = t.mode === 'flow' ? null : t.remaining_ms ?? phaseMs(t.phase);
    }
    t.status = 'running';
    t.segment_started_at_ms = now;
    if (t.mode === 'pomodoro') {
      t.ends_at_ms = now + t.remaining_ms;
      t.remaining_ms = null;
      timeout = setTimeout(() => { finish(); commit(); }, t.ends_at_ms - now);
    }
  }

  function halt() {
    const t = s.timer;
    const now = Date.now();
    clearTimeout(timeout);
    if (t.phase === 'focus') addSession(t.segment_started_at_ms, now);
    t.elapsed_ms += now - t.segment_started_at_ms;
    if (t.mode === 'pomodoro') {
      t.remaining_ms = t.ends_at_ms - now;
      t.ends_at_ms = null;
    }
    t.segment_started_at_ms = null;
    t.status = 'paused';
  }

  function finish(skipped = false) {
    const t = s.timer;
    const finished = t.phase;
    const flow = finished === 'focus' && (t.status === 'idle' ? s.settings.timer_mode : t.mode) === 'flow';
    if (t.status === 'running') halt();
    // A countdown ended early is no step toward the long break.
    const counts = finished === 'focus' && (flow || !skipped);
    if (counts) t.cycle += 1;
    else if (finished === 'long_break') t.cycle = 0;
    const next = finished !== 'focus' ? 'focus' : counts && t.cycle % s.settings.long_every === 0 ? 'long_break' : 'short_break';
    const earned = flow ? Math.min(30 * MIN, Math.max(MIN, Math.round(t.elapsed_ms / 5))) : null;
    Object.assign(t, {
      phase: next, status: 'idle', mode: 'pomodoro', ends_at_ms: null, remaining_ms: earned,
      segment_started_at_ms: null, phase_started_at_ms: null, elapsed_ms: 0,
    });
    emit('phase-ended', { finished, next });
    if (skipped || s.settings.auto_advance) begin();
  }

  function commit() {
    const t = s.timer;
    const focusing = t.phase === 'focus' && t.status !== 'idle';
    if (!focusing && !s.tasks.some((x) => x.id === t.task_id)) t.task_id = null;
    emit('snapshot', snapshot());
  }

  const commands = {
    get_snapshot: () => snapshot(),
    get_history: ({ weeksBack }) => history(weeksBack),
    timer_start: () => begin(),
    timer_pause: () => halt(),
    timer_resume: () => begin(),
    timer_skip: () => finish(true),
    timer_reset: () => {
      if (s.timer.status === 'running') halt();
      clearTimeout(timeout);
      s.timer = { ...freshTimer(), task_id: s.timer.task_id };
    },
    task_select: ({ id }) => {
      const focusing = s.timer.phase === 'focus' && s.timer.status === 'running';
      if (focusing) halt();
      s.timer.task_id = id;
      if (focusing) begin();
    },
    task_add: ({ title, subject }) => { s.tasks.push({ id: seq++, title, subject, done: false, done_at_ms: null }); },
    task_toggle: ({ id }) => {
      const t = s.tasks.find((x) => x.id === id);
      if (t) { t.done = !t.done; t.done_at_ms = t.done ? Date.now() : null; }
    },
    task_remove: ({ id }) => { s.tasks = s.tasks.filter((x) => x.id !== id); },
    task_restore: ({ task, index }) => {
      if (!s.tasks.some((x) => x.id === task.id)) s.tasks.splice(index, 0, task);
    },
    task_move: ({ id, index }) => {
      const from = s.tasks.findIndex((x) => x.id === id);
      if (from >= 0) s.tasks.splice(index, 0, ...s.tasks.splice(from, 1));
    },
    deadline_add: ({ title, atMs, targetHours }) => {
      s.deadlines.push({ id: seq++, title, at_ms: atMs, target_hours: targetHours, created_at_ms: Date.now() });
    },
    deadline_remove: ({ id }) => { s.deadlines = s.deadlines.filter((x) => x.id !== id); },
    deadline_restore: ({ deadline }) => {
      if (!s.deadlines.some((x) => x.id === deadline.id)) s.deadlines.push(deadline);
    },
    note_add: ({ text }) => { s.notes.push({ id: seq++, text, at_ms: Date.now() }); },
    notes_clear: () => { s.notes = []; },
    settings_update: ({ settings }) => { Object.assign(s.settings, settings); },
    notify_test: () => true,
    set_mode: ({ mode }) => { s.settings.window_mode = mode; },
    idle_answer: () => {},
    toggle_fullscreen: () => {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen();
    },
  };

  window.__mock = { emit, snapshot };

  return {
    async invoke(cmd, args = {}) {
      const fn = commands[cmd];
      if (!fn) throw new Error(`unknown command ${cmd}`);
      const result = fn(args);
      if (!cmd.startsWith('get_')) commit();
      return result;
    },
    listen(name, cb) {
      (subs[name] ??= new Set()).add(cb);
      return Promise.resolve(() => subs[name].delete(cb));
    },
  };
}
