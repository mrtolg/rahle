/** Ready-made timings, in minutes; `every` is how many focus phases come before a long break. */
export const PLANS = [
  { id: 'classic', name: 'Klasik', focus: 25, short: 5, long: 15, every: 4 },
  { id: 'long', name: 'Uzun odak', focus: 50, short: 10, long: 30, every: 3 },
  { id: 'deep', name: 'Derin çalışma', focus: 90, short: 20, long: 30, every: 2 },
  { id: 'short', name: 'Kısa adımlar', focus: 15, short: 3, long: 10, every: 4 },
];

export const planText = (plan) => `${plan.focus} dk odak, ${plan.short} dk mola`;

/** The plan the settings amount to: a plan id, 'flow', or 'custom' when the numbers match none. */
export function planOf(settings) {
  if (settings.timer_mode === 'flow') return 'flow';
  const match = PLANS.find((p) =>
    p.focus === settings.focus_min && p.short === settings.short_break_min
    && p.long === settings.long_break_min && p.every === settings.long_every);
  return match?.id ?? 'custom';
}

/** Settings with a plan applied. 'custom' keeps the numbers and only leaves flow mode. */
export function withPlan(settings, id) {
  if (id === 'flow') return { ...settings, timer_mode: 'flow' };
  const plan = PLANS.find((p) => p.id === id);
  if (!plan) return { ...settings, timer_mode: 'pomodoro' };
  return {
    ...settings, timer_mode: 'pomodoro',
    focus_min: plan.focus, short_break_min: plan.short, long_break_min: plan.long, long_every: plan.every,
  };
}
