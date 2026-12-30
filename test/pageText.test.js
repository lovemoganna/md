import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { normalizePageConfig } from '../src/articlePages.js';
import { fitRun, listMarker, pdfFromPageImages, pdfMediaBox, runUnits } from '../src/pagePdf.js';
import { graphemeEnds } from '../src/textLines.js';
import { FONT_LICENSE, fontLicense } from '../vite.config.js';

const TINY_JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAHwAAAQUBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkK/8QAFRABAQEBAQEBAAAAAAAAAAAAAAAX/8QAFQEBAQEBAQAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAGcP//Z',
  'base64',
);
const config = normalizePageConfig({ preset: 'linkedin' });
const pdfText = async (texts) => Buffer.from(await (await pdfFromPageImages([{ image: TINY_JPEG, texts }], config)).arrayBuffer()).toString('latin1');

test('each text run is stretched to its rendered width and kept on the page', () => {
  const box = pdfMediaBox(config);
  const drawn = (run, advance) => {
    const fit = fitRun(run, box, advance);
    return { ...fit, right: fit.x + (advance / 1000) * fit.size * (fit.stretch / 100) };
  };
  const line = drawn({ x: 72, y: 100, size: 16, width: 800 }, 60000);
  assert.equal(line.size, 12);
  assert.ok(Math.abs(line.right - line.x - 600) < 1);
  const near = fitRun({ x: 72, y: 100, size: 18, width: 186 }, box, 10000, 10);
  assert.equal(near.stretch, 100);
  assert.ok(Math.abs(135 + near.spacing * 10 - 139.5) < 0.05);
  for (const run of [{ x: 72, y: 100, size: 16 }, { x: 900, y: 5000, size: 16, width: 900 }, { x: -50, y: -20, size: 16, width: 3000 }]) {
    const fit = drawn(run, 200000);
    assert.ok(fit.x >= 0 && fit.right <= box.width + 0.1, JSON.stringify(fit));
    assert.ok(fit.y >= 0 && fit.y <= box.height);
  }
});

test('the pdf stream carries the fitted width of a run', async () => {
  const text = await pdfText([{ text: '中文', x: 72, y: 100, size: 16, width: 16 }]);
  assert.match(text, /\/F1 12 Tf\n50 Tz\n/);
});

test('characters missing from the font keep separate codes', async () => {
  const text = await pdfText([{ text: '😀🚀✅𠮷한', x: 72, y: 100, size: 16, width: 80 }]);
  const codes = text.match(/<([0-9A-F]+)> Tj/)[1].match(/.{4}/g);
  assert.equal(new Set(codes).size, 5);
  assert.ok(!codes.includes('0000'));
  const map = new Map([...text.matchAll(/<([0-9A-F]{4})> <([0-9A-F]{4,8})>/g)].map(([, code, value]) => [code, value]));
  assert.deepEqual(codes.map((code) => map.get(code)), ['D83DDE00', 'D83DDE80', '2705', 'D842DFB7', 'D55C']);
  assert.match(text, /\/CIDToGIDMap \d+ 0 R/);
});

test('code indentation travels with the character after it', async () => {
  const text = '    return  1 + x';
  assert.deepEqual(runUnits({ text, role: 'Code' }), ['    r', ...'eturn', '  1', ...' + x']);
  assert.deepEqual(runUnits({ text: ' a  b', role: 'Code' }), [' a', '  b']);
  assert.deepEqual(runUnits({ text: 'a  b', role: 'P' }), [...'a  b']);
  const deep = `${' '.repeat(80)}😀`;
  const units = runUnits({ text: deep, role: 'Code' });
  assert.equal(units.join(''), deep);
  assert.ok(units.every((unit) => unit.length <= 34));

  const pdf = await pdfText([{ text, x: 72, y: 100, size: 14, width: 140, role: 'Code' }]);
  const map = new Map([...pdf.matchAll(/<([0-9A-F]{4})> <([0-9A-F]{4,})>/g)]
    .map(([, code, value]) => [code, String.fromCharCode(...value.match(/.{4}/g).map((part) => parseInt(part, 16)))]));
  const codes = pdf.match(/<([0-9A-F]+)> Tj/)[1].match(/.{4}/g);
  assert.equal(map.get(codes[0]), '    r');
  assert.equal(codes.map((code) => map.get(code)).join(''), text);
});

test('headings and tables get their own tags', async () => {
  const run = (text, more) => ({ text, x: 72, y: 100, size: 14, role: 'P', ...more });
  const pdf = await pdfText([
    run('标题', { tag: 'H2' }),
    run('甲', { tag: 'TH', table: 0, row: 1, cell: 2 }),
    run('乙', { tag: 'TD', table: 0, row: 3, cell: 4 }),
    run('丙', { tag: 'TD', table: 0, row: 3, cell: 4 }),
    run('正文', { tag: 'Bogus' }),
  ]);
  const count = (role) => (pdf.match(new RegExp(`/S /${role} `, 'g')) || []).length;
  assert.deepEqual(['H2', 'Table', 'TR', 'TH', 'TD', 'P', 'Bogus'].map(count), [1, 1, 2, 1, 1, 4, 0]);
});

test('list markers follow the list style', () => {
  assert.equal(listMarker(3, 'decimal'), '3.');
  assert.equal(listMarker(28, 'lower-alpha'), 'ab.');
  assert.equal(listMarker(2, 'upper-alpha'), 'B.');
  assert.equal(listMarker(14, 'lower-roman'), 'xiv.');
  assert.equal(listMarker(12, 'cjk-ideographic'), '十二、');
  assert.equal(listMarker(1, 'none'), '');
});

test('line cuts never split an emoji', () => {
  assert.deepEqual(graphemeEnds('a😀b'), [1, 3, 4]);
  assert.deepEqual(graphemeEnds('👨‍👩‍👧!'), [8, 9]);
});

test('the build ships the font license', () => {
  const files = [];
  fontLicense().generateBundle.call({ emitFile: (file) => files.push(file) });
  assert.equal(files[0].fileName, FONT_LICENSE);
  assert.deepEqual(files[0].source, readFileSync(new URL('../src/fonts/OFL.txt', import.meta.url)));
});

test('export mounting adds no layout rules that pagination did not measure', () => {
  const css = readFileSync(new URL('../src/preview.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /\.poster-export-mount\s+[^s{]*[.:a-z]/);
  assert.doesNotMatch(css, /\.wechat-canvas-card\.wechat-dark-sim\s+[:a-z.]/);
  assert.doesNotMatch(css, /\.wechat-dark-sim #wechat-article-root/);
});
