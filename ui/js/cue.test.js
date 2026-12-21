import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cueFor } from './cue.js';

const timer = (status, phase = 'focus', cycle = 0) => ({ status, phase, cycle });

test('pausing and resuming each have a cue', () => {
  assert.equal(cueFor(timer('running'), timer('paused')), 'pause');
  assert.equal(cueFor(timer('paused'), timer('running')), 'resume');
});

test('a reset is heard from any state that is not already at rest', () => {
  assert.equal(cueFor(timer('running'), timer('idle')), 'reset');
  assert.equal(cueFor(timer('paused', 'short_break', 1), timer('idle')), 'reset');
  assert.equal(cueFor(timer('idle', 'short_break', 1), timer('idle')), 'reset');
  assert.equal(cueFor(timer('idle'), timer('idle')), null);
});

test('starting and the first snapshot stay silent', () => {
  assert.equal(cueFor(timer('idle'), timer('running')), null);
  assert.equal(cueFor(null, timer('paused')), null);
});

test('a phase that ended is not mistaken for a reset', () => {
  // The last long break of a round lands on an idle focus phase with cycle 0.
  assert.equal(cueFor(timer('running', 'long_break', 4), timer('idle'), true), null);
  assert.equal(cueFor(timer('running'), timer('idle', 'short_break', 1), false), null);
});
