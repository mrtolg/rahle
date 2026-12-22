import { test } from 'node:test';
import assert from 'node:assert/strict';
import { levelText, stepLevel } from './level.js';

test('volume moves in steps of five and stops at both ends', () => {
  assert.equal(stepLevel(0.4, 1), 0.45);
  assert.equal(stepLevel(0.4, -1), 0.35);
  assert.equal(stepLevel(0.98, 1), 1);
  assert.equal(stepLevel(0.02, -1), 0);
  // 0.1 + 0.2 must not turn into 0.30000000000000004 on its way to the settings file.
  assert.equal(stepLevel(0.25, 1), 0.3);
});

test('the level is written as a Turkish percentage', () => {
  assert.equal(levelText(0.45), '%45');
  assert.equal(levelText(0), '%0');
});
