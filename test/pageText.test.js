import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { normalizePageConfig } from '../src/articlePages.js';
import { fitRun, pdfFromPageImages, pdfMediaBox } from '../src/pagePdf.js';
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
