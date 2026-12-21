import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLANS, planOf, planText, withPlan } from './plans.js';

const base = { timer_mode: 'pomodoro', focus_min: 25, short_break_min: 5, long_break_min: 15, long_every: 4, accent: 'blue' };

test('the default timings are the classic plan', () => {
  assert.equal(planOf(base), 'classic');
});

test('every plan is recognised after it is applied', () => {
  for (const plan of PLANS) assert.equal(planOf(withPlan(base, plan.id)), plan.id);
});

test('numbers that match no plan count as custom', () => {
  assert.equal(planOf({ ...base, focus_min: 40 }), 'custom');
});

test('flow wins over the numbers and keeps them for later', () => {
  const flow = withPlan({ ...base, focus_min: 40 }, 'flow');
  assert.equal(planOf(flow), 'flow');
  assert.equal(flow.focus_min, 40);
  assert.equal(planOf(withPlan(flow, 'custom')), 'custom');
});

test('applying a plan leaves other settings alone', () => {
  assert.equal(withPlan(base, 'deep').accent, 'blue');
  assert.equal(withPlan(base, 'deep').focus_min, 90);
});

test('planText names the focus and break lengths', () => {
  assert.equal(planText(PLANS[0]), '25 dk odak, 5 dk mola');
});
