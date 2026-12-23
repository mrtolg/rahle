import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const [css, board, viz] = ['tokens', 'board', 'viz'].map((name) => readFileSync(new URL(`../styles/${name}.css`, import.meta.url), 'utf8'));

const pairs = Object.fromEntries(
  [...css.matchAll(/--([\w-]+):\s*light-dark\((#[0-9A-Fa-f]{6}),\s*(#[0-9A-Fa-f]{6})\);/g)].map((m) => [m[1], [m[2], m[3]]]),
);
const dim = Number(css.match(/--dim-night:\s*([\d.]+);/)[1]);
/** How much of its first colour a mixed token such as `--field` holds. */
const share = (source, token) => Number(source.match(new RegExp(`--${token}: color-mix\\(in oklab, var\\(--\\w+\\) (\\d+)%`))[1]) / 100;
const side = (index) => Object.fromEntries(Object.entries(pairs).map(([name, pair]) => [name, pair[index]]));

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const lin = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lum = (hex) => { const [r, g, b] = rgb(hex).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const toHex = (channels) => '#' + channels.map((c) => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, '0')).join('');
/** `fg` painted over `bg` with an opacity; also what a mix with `transparent` comes to. */
const blend = (fg, bg, alpha) => toHex(rgb(fg).map((c, i) => c * alpha + rgb(bg)[i] * (1 - alpha)));

const oklab = (color) => {
  const [r, g, b] = rgb(color).map(lin);
  const [l, m, s] = [0.4122 * r + 0.5363 * g + 0.0514 * b, 0.2119 * r + 0.6807 * g + 0.1074 * b, 0.0883 * r + 0.2817 * g + 0.63 * b].map(Math.cbrt);
  return [0.2105 * l + 0.7936 * m - 0.0041 * s, 1.978 * l - 2.4286 * m + 0.4506 * s, 0.0259 * l + 0.7828 * m - 0.8087 * s];
};
const gamma = (c) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
/** What `color-mix(in oklab, a part, b)` comes to. */
const mix = (a, b, part) => {
  const [L, A, B] = oklab(a).map((c, i) => c * part + oklab(b)[i] * (1 - part));
  const [l, m, s] = [L + 0.3963 * A + 0.2158 * B, L - 0.1056 * A - 0.0639 * B, L - 0.0895 * A - 1.2915 * B].map((c) => c ** 3);
  return toHex([4.0767 * l - 3.3077 * m + 0.231 * s, -1.2684 * l + 2.6098 * m - 0.3413 * s, -0.0042 * l - 0.7034 * m + 1.7076 * s].map(gamma));
};

const ACCENTS = ['amber', 'blue', 'teal', 'green', 'purple'];
// Everything that is ever used as a text colour, the phase colours of every accent included.
const TEXT = ['fg', 'muted', 'urgent', ...ACCENTS];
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
  test(`${name}: muted text on a tag is at least 4.5:1, by night too`, () => {
    const tag = blend(t.fg, t.bg, share(board, 'field'));
    const day = ratio(t.muted, tag);
    const night = ratio(blend(t.muted, t.bg, dim), blend(tag, t.bg, dim));
    report.push(`${name} muted/field ${day.toFixed(2)}, night ${night.toFixed(2)}`);
    assert.ok(Math.min(day, night) >= 4.5, `${day.toFixed(2)}, night ${night.toFixed(2)}`);
  });
  for (const key of ['fg', ...ACCENTS]) {
    test(`${name}: a chart bar in ${key} that is not selected is at least 3:1 on the sheet`, () => {
      const r = ratio(mix(t[key], t.raised, share(viz, 'focus-soft')), t.raised);
      report.push(`${name} ${key} soft/raised ${r.toFixed(2)}`);
      assert.ok(r >= 3, `${r.toFixed(2)}`);
    });
  }
  test(`${name}: a divider can be seen on a panel`, () => {
    const panel = blend(t.fg, t.raised, share(board, 'field'));
    const r = ratio(blend(t.fg, panel, share(board, 'rule')), panel);
    report.push(`${name} rule/panel ${r.toFixed(2)}`);
    assert.ok(r >= 1.3, `${r.toFixed(2)}`);
  });
}

process.on('exit', () => { if (process.env.CONTRAST_REPORT) console.log(report.join('\n')); });
