import assert from 'node:assert/strict';
import test from 'node:test';
import { BUILTIN_TEMPLATES } from '../src/defaultDoc.js';
import { imageLabel, missingImagesWarning, sniffImageType } from '../src/exportImages.js';
import { resolvePublishTitle, withBaseTitle } from '../src/publishFields.js';
import { DEFAULT_STYLE_STATE } from '../src/themes.js';
import { renderWeChatHtml } from '../src/wechatRenderer.js';

const image = (alt, url) => ({ key: url, alt, url });

test('missing images are named and local upload is suggested', () => {
  assert.equal(missingImagesWarning([]), null);
  assert.equal(imageLabel({ alt: '标志', url: 'https://example.com/img/logo.png?x=1' }), '标志（example.com/…/logo.png）');
  assert.equal(imageLabel({ alt: '', url: 'https://example.com/logo.png' }), 'example.com/logo.png');
  const one = image('标志', 'https://example.com/logo.png');
  const warning = missingImagesWarning([one, one]);
  assert.match(warning.toast, /1 张图片未能导出：标志（example\.com\/logo\.png）/);
  assert.match(warning.toast, /「图片」按钮/);
  assert.match(warning.advice, /跨域/);
  const many = missingImagesWarning(Array.from({ length: 12 }, (_, i) => image(`图${i}`, `https://example.com/${i}.png`)));
  assert.match(many.toast, /12 张图片未能导出：.*）等。/);
  assert.equal(many.labels.at(-1), '另有 4 张');
});

test('pictures served without a type are recognised', () => {
  const sniff = (text) => sniffImageType(new TextEncoder().encode(text));
  assert.equal(sniffImageType(Uint8Array.of(0x89, 0x50, 0x4e, 0x47)), 'image/png');
  assert.equal(sniffImageType(Uint8Array.of(0xff, 0xd8, 0xff)), 'image/jpeg');
  assert.equal(sniff('<?xml version="1.0"?><svg xmlns="x"></svg>'), 'image/svg+xml');
  assert.equal(sniff('<html><body><svg></svg></body></html>'), '');
});

test('a title taken from a heading goes away with the heading', () => {
  assert.equal(resolvePublishTitle({ title: '旧标题', baseTitle: '' }, []), '未命名文稿');
  assert.equal(resolvePublishTitle({ title: '旧标题', baseTitle: '导入的文件' }, []), '导入的文件');
  assert.equal(withBaseTitle({ title: '旧标题', content: '# 旧标题' }).baseTitle, '');
  assert.equal(withBaseTitle({ title: '导入的文件', content: '正文' }).baseTitle, '导入的文件');
});

test('built-in samples keep their own titles', () => {
  for (const template of BUILTIN_TEMPLATES) {
    const { toc } = renderWeChatHtml(template.content, DEFAULT_STYLE_STATE);
    const stored = withBaseTitle({ ...template, title: toc[0].text }, template);
    assert.equal(resolvePublishTitle(stored, toc), template.title);
    assert.equal(resolvePublishTitle(stored, [{ depth: 1, text: '新标题' }]), '新标题');
    assert.equal(resolvePublishTitle(stored, [{ depth: 2, text: '另一篇' }]), '另一篇');
  }
});
