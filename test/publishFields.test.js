import assert from 'node:assert/strict';
import test from 'node:test';
import {
  WECHAT_DIGEST_LIMIT,
  WECHAT_TITLE_LIMIT,
  charCount,
  derivedDigest,
  derivedTitle,
  publishCheck,
  resolvePublishDigest,
  resolvePublishTitle,
  stripMarkdown,
} from '../src/publishFields.js';

test('title follows the first heading until the author sets one', () => {
  const toc = [{ depth: 1, text: '正文大标题' }, { depth: 2, text: '小节' }];
  assert.equal(derivedTitle(toc), '正文大标题');
  assert.equal(resolvePublishTitle({ title: '旧标题' }, toc), '正文大标题');
  assert.equal(resolvePublishTitle({ title: '发布标题', titleCustom: true }, toc), '发布标题');
  assert.equal(resolvePublishTitle({ title: '   ', titleCustom: true }, toc), '正文大标题');
});

test('digest skips markdown marks and the leading title', () => {
  const markdown = '# 开篇\n\n这是**第一段**正文，带[链接](https://example.com)。\n\n![图](./assets/a.jpg)\n';
  assert.equal(stripMarkdown(markdown).includes('开篇'), true);
  assert.equal(derivedDigest(markdown, '开篇'), '这是第一段正文，带链接。');
});

test('custom digest stays until it is cleared', () => {
  const markdown = '# 标题\n\n正文摘要来源';
  assert.equal(resolvePublishDigest({}, markdown, '标题'), '正文摘要来源');
  assert.equal(resolvePublishDigest({ digest: '手写摘要', digestCustom: true }, markdown, '标题'), '手写摘要');
  assert.equal(resolvePublishDigest({ digest: '', digestCustom: true }, markdown, '标题'), '');
});

test('publish check flags WeChat title and digest limits', () => {
  assert.equal(charCount('标题'), 2);
  assert.equal(publishCheck('短标题', '短摘要').ok, true);
  const longTitle = '题'.repeat(WECHAT_TITLE_LIMIT + 1);
  const longDigest = '摘'.repeat(WECHAT_DIGEST_LIMIT + 1);
  const titleCheck = publishCheck(longTitle, '摘要');
  assert.equal(titleCheck.ok, false);
  assert.match(titleCheck.text, /超过公众号 64 字/);
  const digestCheck = publishCheck('标题', longDigest);
  assert.equal(digestCheck.ok, false);
  assert.match(digestCheck.text, /超过公众号 120 字/);
});
