import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LOOP_START, RECORDINGS } from './audio/recordings.js';
import { SOUNDS } from './options.js';

const GENERATED = ['off', 'brown', 'pink'];
const bytes = (kind) => readFileSync(new URL(`../sounds/${kind}.mp3`, import.meta.url));

test('every sound in the menu is either generated or has a recording', () => {
  const recorded = SOUNDS.map(([value]) => value).filter((value) => !GENERATED.includes(value));
  assert.deepEqual(recorded.sort(), Object.keys(RECORDINGS).sort());
});

test('each file runs past the end of its loop, so the seam never falls on silence', () => {
  for (const [kind, seconds] of Object.entries(RECORDINGS)) {
    const length = (bytes(kind).length * 8) / 96_000;
    assert.ok(length > LOOP_START + seconds + 0.2, `${kind}: ${length.toFixed(2)} s for a ${seconds} s loop`);
    assert.ok(length < seconds + 1, `${kind}: ${length.toFixed(2)} s is longer than its loop needs`);
  }
});

test('every recording is credited', () => {
  const credits = readFileSync(new URL('../sounds/CREDITS.md', import.meta.url), 'utf8');
  for (const kind of Object.keys(RECORDINGS)) assert.match(credits, new RegExp(`\\b${kind}\\.mp3\\b`), kind);
});
