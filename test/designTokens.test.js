import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, '');
const declarations = (css) => [...css.matchAll(/([\w-]+)\s*:\s*((?:"[^"]*"|[^;{}"])+)(?=[;}])/g)].map(([, name, value]) => [name, value.trim()]);
const variables = (value) => [...value.matchAll(/var\(\s*(--[\w-]+)/g)].map(([, name]) => name);

const tokensFile = read('src/tokens.css');
const [base, touch, ...otherBlocks] = tokensFile.split('@media');
const tokens = new Map(declarations(base));
const style = declarations(read('src/style.css'));
const preview = declarations(read('src/preview.css'));

const plain = ['0', 'none', 'auto', 'inherit', 'transparent', 'currentColor', 'Highlight', 'HighlightText'];
const lineStyle = /^(solid|dashed|[1-4]px)$/;
/** What may stand next to a token in each kind of property. */
const literals = [
  [/^(color|background(-color|-image)?|border(-(top|right|bottom|left))?(-color|-width)?|outline(-color)?|box-shadow|text-shadow|fill|stroke|caret-color|accent-color|border-(inline|block)(-(start|end))?(-color)?|(backdrop-)?filter)$/, lineStyle],
  [/^(font|font-size|font-family|line-height|border-.*radius|border-radius|z-index)$/, /^1$/],
  [/^(padding|margin|gap|row-gap|column-gap)/, /^(-1|2\.2vw|2vw|\d\ddvh|-1px|env|safe-area-inset-bottom)$/],
  [/^transition(-property)?$/, /^(background-color|border-color|color)$/],
];

test('Interface styles take their values from the tokens', () => {
  const wrong = style.flatMap(([name, value]) => {
    const allowed = literals.find(([property]) => property.test(name))?.[1];
    if (!allowed) return [];
    // A fallback inside var() would bring back a literal value, so it stays in the text.
    const rest = value.replace('!important', '').replace(/var\([^(),]*\)/g, ' ').replace(/\b(calc|clamp|min|max)\(/g, ' ').split(/[\s,()*/+]+/).filter(Boolean);
    return rest.every((word) => plain.includes(word) || allowed.test(word)) ? [] : [`${name}: ${value}`];
  });
  assert.deepEqual(wrong, []);
  const reference = style.filter(([, value]) => variables(value).some((name) => /^--ref-(?!font-)/.test(name)));
  assert.deepEqual(reference, []);
});

test('Every token exists and is used', () => {
  const setByScript = ['--theme-ink', '--canvas-width', '--canvas-scale'];
  const pages = `${read('index.html')}${read('src/main.js')}`;
  const queue = [...variables(pages), ...[...style, ...preview].flatMap(([, value]) => variables(value))];
  const used = new Set();
  while (queue.length) {
    const name = queue.pop();
    if (used.has(name)) continue;
    used.add(name);
    queue.push(...variables(tokens.get(name) || ''));
  }
  for (const [, value] of declarations(touch)) variables(value).forEach((name) => used.add(name));
  assert.deepEqual([...used].filter((name) => !tokens.has(name) && !setByScript.includes(name)), []);
  assert.deepEqual([...tokens.keys()].filter((name) => !used.has(name)), []);
});

test('Token pairs meet WCAG AA contrast', () => {
  const resolve = (name) => {
    const value = tokens.get(name);
    const [next] = variables(value);
    if (next) return resolve(next);
    assert.match(value, /^#[\da-f]{6}$/i, `${name} must be an opaque six-digit colour`);
    return value;
  };
  const luminance = (name) => {
    const [r, g, b] = resolve(name).match(/\w\w/g).map((part) => parseInt(part, 16) / 255)
      .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => {
    const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (light + 0.05) / (dark + 0.05);
  };
  const named = (pattern) => [...tokens.keys()].filter((name) => pattern.test(name));
  const light = named(/^--bg-(?!inverse|primary|highlight|scrim)/);
  const pairs = [
    ...named(/^--text-(?!inverse)/).flatMap((text) => light.map((surface) => [text, surface, 4.5])),
    ...named(/^--text-inverse/).flatMap((text) => named(/^--bg-inverse/).map((surface) => [text, surface, 4.5])),
    ...named(/^--bg-primary/).map((surface) => ['--text-inverse', surface, 4.5]),
    ...named(/^--bg-highlight/).map((surface) => ['--text-strong', surface, 4.5]),
    ...['--border-field', '--border-active', '--focus-ring'].flatMap((line) => light.map((surface) => [line, surface, 3])),
    ...['--border-inverse', '--focus-ring-inverse'].map((line) => [line, '--bg-inverse', 3]),
  ];
  assert.ok(pairs.length > 60);
  assert.deepEqual(pairs.filter(([a, b, minimum]) => contrast(a, b) < minimum).map(([a, b]) => `${a} on ${b}: ${contrast(a, b).toFixed(2)}`), []);
  assert.equal(otherBlocks.length, 0, 'only one media block is checked');
  // Colours stay the same on touch screens, so these pairs cover both.
  assert.deepEqual(declarations(touch).filter(([name]) => /^--(ref|bg|text|border|focus)/.test(name)), []);
});
