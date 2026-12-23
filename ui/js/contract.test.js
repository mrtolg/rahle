// The other half of crates/core/tests/contract.rs: the UI's idea of the
// settings has to match the fixtures the Rust side is checked against.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createMock, DEFAULTS } from './mock.js';
import { ACCENTS, FACE_NAMES, LISTS, SOUNDS, THEMES } from './options.js';
import { PLANS, withPlan } from './plans.js';

const fixture = (name) => JSON.parse(readFileSync(new URL(`../../contract/${name}`, import.meta.url), 'utf8'));
const values = (options) => options.map(([value]) => value);

test('the mock backend starts from the same settings as the real one', () => {
  assert.deepEqual(DEFAULTS, fixture('default-settings.json'));
});

test('menus offer exactly the values the core accepts', () => {
  const options = fixture('options.json');
  assert.deepEqual(values(THEMES), options.theme);
  assert.deepEqual(values(ACCENTS), options.accent);
  assert.deepEqual(values(FACE_NAMES), options.clock_face);
  assert.deepEqual(values(LISTS), options.lists);
  assert.deepEqual(values(SOUNDS), options.sound);
});

test('plans only ever set a timer mode the core knows', () => {
  const modes = new Set(['flow', 'custom', ...PLANS.map((p) => p.id)].map((id) => withPlan(DEFAULTS, id).timer_mode));
  assert.deepEqual([...modes].sort(), [...fixture('options.json').timer_mode].sort());
});

/** Compares field names all the way down. An empty list has none to compare. */
function assertSameFields(actual, expected, path = '') {
  if (Array.isArray(expected)) {
    if (actual.length) assertSameFields(actual[0], expected[0], `${path}[0]`);
  } else if (expected && actual && typeof expected === 'object') {
    assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), path);
    for (const key of Object.keys(expected)) assertSameFields(actual[key], expected[key], `${path}.${key}`);
  }
}

test('the mock backend sends the same fields as the real one', async () => {
  globalThis.location = { search: '' };
  globalThis.window = {};
  const { invoke } = createMock();
  // Every kind of remark has fields of its own; remarks.json covers those.
  const { settings, remarks, ...snapshot } = await invoke('get_snapshot');
  const { remarks: _, ...expected } = fixture('snapshot.json');
  assert.deepEqual(Object.keys(settings).sort(), Object.keys(fixture('default-settings.json')).sort());
  assertSameFields(snapshot, expected);
  const today = (new Date().getDay() + 6) % 7;
  const { days } = (await invoke('get_history', { weeksBack: 0 })).week;
  const { week } = fixture('history.json');
  assertSameFields(days[today], week.days[0]);
  assert.ok(remarks.length);
});
