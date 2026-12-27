import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const tokens = read('src/tokens.css');
const style = read('src/style.css');
const preview = read('src/preview.css');
const values = new Map([...tokens.matchAll(/(--[\w-]+):\s*([^;]+);/g)].reverse().map(([, name, value]) => [name, value]));

const resolve = (name) => {
  const value = values.get(name);
  const reference = value?.match(/^var\((--[\w-]+)\)$/);
  return reference ? resolve(reference[1]) : value;
};
const luminance = (hex) => {
  const [r, g, b] = hex.match(/\w\w/g).map((part) => parseInt(part, 16) / 255)
    .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [light, dark] = [luminance(resolve(a)), luminance(resolve(b))].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
};

test('Interface styles take colours, type and radii from the tokens', () => {
  assert.deepEqual(style.match(/#[\da-f]{3,8}\b(?=[^{}]*;)|\b(?:rgb|hsl)a?\(/gi) || [], []);
  assert.deepEqual(style.match(/(?:font-size|font):\s*[\d.][^;]*/g) || [], []);
  assert.deepEqual(style.match(/border-radius:[^;]*\d[^;]*px[^;]*/g) || [], []);
  assert.deepEqual(style.match(/var\(--ref-(?!font-)[\w-]+\)/g) || [], []);
});

test('Every token exists and is used', () => {
  const used = new Set(`${tokens}${style}${preview}`.match(/(?<=var\()--[\w-]+/g));
  const setByScript = ['--theme-ink', '--canvas-width', '--canvas-scale'];
  assert.deepEqual([...used].filter((name) => !values.has(name) && !setByScript.includes(name)), []);
  assert.deepEqual([...values.keys()].filter((name) => !used.has(name)), []);
});

test('Token pairs meet WCAG AA contrast', () => {
  const light = ['--bg-panel', '--bg-editor', '--bg-canvas', '--bg-control', '--bg-hover', '--bg-selected'];
  const pairs = [
    ...['--text-primary', '--text-secondary', '--text-muted', '--text-strong', '--text-accent', '--text-danger'].flatMap((text) => light.map((surface) => [text, surface, 4.5])),
    ...['--text-inverse', '--text-inverse-muted'].flatMap((text) => ['--bg-inverse', '--bg-inverse-raised', '--bg-inverse-hover'].map((surface) => [text, surface, 4.5])),
    ['--text-inverse', '--bg-primary', 4.5], ['--text-inverse', '--bg-primary-hover', 4.5],
    ['--text-strong', '--bg-highlight', 4.5], ['--text-strong', '--bg-highlight-hover', 4.5],
    ...['--border-field', '--border-active', '--focus-ring'].flatMap((line) => light.map((surface) => [line, surface, 3])),
    ...['--border-inverse', '--focus-ring-inverse'].map((line) => [line, '--bg-inverse', 3]),
  ];
  const low = pairs.filter(([a, b, minimum]) => contrast(a, b) < minimum).map(([a, b]) => `${a} on ${b}: ${contrast(a, b).toFixed(2)}`);
  assert.deepEqual(low, []);
});
