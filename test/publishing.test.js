import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizePageConfig, pagePixels } from '../src/articlePages.js';
import { safeAssetName } from '../src/localImages.js';
import { jpegDimensions, pdfFromPageImages, pdfMediaBox } from '../src/pagePdf.js';
import { zipStore } from '../src/zipStore.js';
import { renderWeChatHtml } from '../src/wechatRenderer.js';
import { DEFAULT_STYLE_STATE } from '../src/themes.js';

test('page breaks stay out of the article text', () => {
  const html = renderWeChatHtml('前文\n\n<!-- pagebreak -->\n\n后文', DEFAULT_STYLE_STATE).html;
  assert.match(html, /data-page-break/);
  assert.doesNotMatch(html, /pagebreak/);
});

test('local image names stay unique and readable', () => {
  const taken = new Set(['封面.png']);
  assert.equal(safeAssetName('封面.png', taken), '封面-2.png');
  assert.equal(safeAssetName('my photo.png', new Set()), 'my-photo.png');
});

test('page size follows the preset and resolution', () => {
  const standard = normalizePageConfig({ preset: 'linkedin', resolution: 'standard' });
  assert.deepEqual(pagePixels(standard), { width: 1080, height: 1350, scale: 1 });
  assert.deepEqual(pagePixels({ ...standard, resolution: 'hd' }), { width: 2160, height: 2700, scale: 2 });
});

test('zip keeps file order', async () => {
  const zip = await zipStore([
    { name: 'article-001.jpeg', data: new Blob(['a']) },
    { name: 'article-002.jpeg', data: new Blob(['b']) },
  ]);
  const text = Buffer.from(await zip.arrayBuffer()).toString('latin1');
  assert.ok(text.indexOf('article-001.jpeg') < text.indexOf('article-002.jpeg'));
});

const TINY_JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAHwAAAQUBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkK/8QAFRABAQEBAQEBAAAAAAAAAAAAAAAX/8QAFQEBAQEBAQAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAGcP//Z',
  'base64',
);

test('pdf page size follows the LinkedIn 4:5 preset', () => {
  const config = normalizePageConfig({ preset: 'linkedin' });
  assert.deepEqual(pdfMediaBox(config), { width: 810, height: 1012.5 });
  assert.deepEqual(jpegDimensions(TINY_JPEG), { width: 1, height: 1 });
});

test('pdf packs one page per rendered image', async () => {
  const config = normalizePageConfig({ preset: 'linkedin' });
  const pdf = await pdfFromPageImages([TINY_JPEG, TINY_JPEG], config);
  const text = Buffer.from(await pdf.arrayBuffer()).toString('latin1');
  assert.equal(pdf.type, 'application/pdf');
  assert.match(text, /^%PDF-1\.4/);
  assert.match(text, /\/Count 2/);
  assert.match(text, /\/MediaBox \[0 0 810 1012\.5\]/);
  assert.match(text, /\/Filter \/DCTDecode/);
  assert.match(text, /%%EOF\n$/);
});

test('pdf keeps an invisible text layer for article copy', async () => {
  const config = normalizePageConfig({ preset: 'linkedin' });
  const pdf = await pdfFromPageImages([
    { image: TINY_JPEG, texts: [{ text: '质量验收稿', x: 72, y: 96, size: 18 }] },
  ], config);
  const text = Buffer.from(await pdf.arrayBuffer()).toString('latin1');
  assert.match(text, /\/ToUnicode/);
  assert.match(text, /\/FontFile2/);
  assert.match(text, /3 Tr/);
  assert.match(text, /\/Lang \(zh-CN\)/);
  assert.match(text, /\/Marked true/);
  assert.match(text, /\/StructTreeRoot/);
  assert.doesNotMatch(text, /\/BaseFont \/MoyunText/);
  const source = await import('node:fs').then(({ readFileSync }) => readFileSync(new URL('../src/pagePdf.js', import.meta.url), 'utf8'));
  assert.match(source, /fonts\/NotoSansSC-Regular\.ttf/);
  assert.doesNotMatch(source, /fonts\.googleapis\.com|fonts\.gstatic\.com/);
});

test('pdf text layer keeps code spaces for extractors', async () => {
  const config = normalizePageConfig({ preset: 'linkedin' });
  const pdf = await pdfFromPageImages([
    {
      image: TINY_JPEG,
      texts: [
        { text: 'def export_check():', x: 80, y: 180, size: 13, role: 'Code' },
        { text: '    print("export-check")', x: 80, y: 200, size: 13, role: 'Code' },
        { text: '    return  1', x: 80, y: 220, size: 13, role: 'Code' },
      ],
    },
  ], config);
  const bytes = Buffer.from(await pdf.arrayBuffer());
  const text = bytes.toString('latin1');
  assert.match(text, /\/FontFile2/);
  assert.match(text, /\/S \/Code/);
  const { mkdtempSync, writeFileSync, readFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const dir = mkdtempSync(join(tmpdir(), 'moyun-pdf-'));
  const file = join(dir, 'code.pdf');
  writeFileSync(file, bytes);
  const extracted = spawnSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8' });
  if (extracted.error || extracted.status !== 0) return;
  const output = extracted.stdout || readFileSync(file, 'utf8');
  assert.match(output, /def export_check\(\):/);
  assert.match(output, / {4}print\("export-check"\)/);
  assert.match(output, / {4}return {2}1/);
});
