import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizePageConfig, pagePixels } from '../src/articlePages.js';
import { safeAssetName } from '../src/localImages.js';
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
