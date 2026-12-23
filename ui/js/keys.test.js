import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shortcutKey } from './keys.js';

test('both i keys of a Turkish keyboard mean the same shortcut, with Caps Lock or without', () => {
  assert.deepEqual(['ı', 'I', 'i', 'İ'].map(shortcutKey), ['i', 'i', 'i', 'i']);
});

test('other keys only lose their case', () => {
  assert.deepEqual(['S', 's', ',', 'ArrowUp'].map(shortcutKey), ['s', 's', ',', 'arrowup']);
});
