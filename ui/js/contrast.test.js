import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8');

const pairs = Object.fromEntries(
  [...css.matchAll(/--([\w-]+):\s*light-dark\((#[0-9A-Fa-f]{6}),\s*(#[0-9A-Fa-f]{6})\);/g)].map((m) => [m[1], [m[2], m[3]]]),
);
const dim = Number(css.match(/--dim-night:\s*([\d.]+);/)[1]);
const side = (index) => Object.fromEntries(Object.entries(pairs).map(([name, pair]) => [name, pair[index]]));

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const lin = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lum = (hex) => { const [r, g, b] = rgb(hex).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const blend = (fg, bg, alpha) => '#' + rgb(fg).map((c, i) => Math.round(c * alpha + rgb(bg)[i] * (1 - alpha)).toString(16).padStart(2, '0')).join('');

// Everything that is ever used as a text colour, the phase colours of every accent included.
const TEXT = ['fg', 'muted', 'urgent', 'amber', 'blue', 'teal', 'green', 'purple'];
const report = [];

test('tokens.css defines every colour the tests expect', () => {
  for (const key of [...TEXT, 'bg', 'raised', 'track']) assert.ok(pairs[key], key);
});

for (const [name, t] of [['light', side(0)], ['dark', side(1)]]) {
  for (const key of TEXT) {
    test(`${name}: ${key} on bg is at least 4.5:1`, () => {
      const r = ratio(t[key], t.bg);
      report.push(`${name} ${key}/bg ${r.toFixed(2)}`);
      assert.ok(r >= 4.5, `${r.toFixed(2)}`);
    });
    test(`${name}: ${key} on raised is at least 4.5:1`, () => {
      const r = ratio(t[key], t.raised);
      report.push(`${name} ${key}/raised ${r.toFixed(2)}`);
      assert.ok(r >= 4.5, `${r.toFixed(2)}`);
    });
    test(`${name}: ${key} on bg stays at least 4.5:1 under night dim`, () => {
      const r = ratio(blend(t[key], t.bg, dim), t.bg);
      report.push(`${name} ${key}/bg night ${r.toFixed(2)}`);
      assert.ok(r >= 4.5, `${r.toFixed(2)}`);
    });
  }
  test(`${name}: track on bg is at least 3:1`, () => {
    const r = ratio(t.track, t.bg);
    report.push(`${name} track/bg ${r.toFixed(2)}`);
    assert.ok(r >= 3, `${r.toFixed(2)}`);
  });
}

process.on('exit', () => { if (process.env.CONTRAST_REPORT) console.log(report.join('\n')); });
