// The other half of crates/core/tests/contract.rs: the UI's idea of the
// settings has to match the fixtures the Rust side is checked against.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULTS } from './mock.js';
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
