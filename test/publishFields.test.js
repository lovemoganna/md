import assert from 'node:assert/strict';
import test from 'node:test';
import { createDocStore } from '../src/docStore.js';
import {
  LINKEDIN_CAPTION_LIMIT,
  WECHAT_DIGEST_LIMIT,
  WECHAT_TITLE_LIMIT,
  charCount,
  derivedDigest,
  derivedTitle,
  leadingH1DuplicatesTitle,
  leadingH1Text,
  publishCheck,
  resolvePublishCaption,
  resolvePublishCover,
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

test('empty LinkedIn caption is allowed and counted separately', () => {
  assert.equal(resolvePublishCaption({}), '');
  assert.equal(resolvePublishCaption({ caption: '图文\r\n配文' }), '图文\n配文');
  const check = publishCheck('短标题', '短摘要', { caption: '', markdown: '## 小节\n\n正文' });
  assert.equal(check.ok, true);
  assert.match(check.text, /配文 0\/3000/);
  assert.equal(charCount('配文👍'), 3);
});

test('publish check warns when LinkedIn caption exceeds 3000 characters', () => {
  const caption = '文'.repeat(LINKEDIN_CAPTION_LIMIT + 1);
  const check = publishCheck('短标题', '短摘要', { caption, markdown: '正文' });
  assert.equal(check.ok, false);
  assert.match(check.text, /配文 3001 字，超过 LinkedIn 3000 字/);
  const atLimit = publishCheck('短标题', '短摘要', { caption: '文'.repeat(LINKEDIN_CAPTION_LIMIT) });
  assert.equal(atLimit.ok, true);
});

test('publish check warns when the body starts with the same H1 as the title', () => {
  assert.equal(leadingH1Text('# 开篇\n\n正文'), '开篇');
  assert.equal(leadingH1Text('---\ntitle: x\n---\n\n# 开篇\n'), '开篇');
  assert.equal(leadingH1Text('开篇\n===\n\n正文'), '开篇');
  assert.equal(leadingH1Text('## 小节\n\n正文'), '');
  assert.equal(leadingH1Text('导语\n\n# 开篇'), '');
  assert.equal(leadingH1DuplicatesTitle('# 发布标题\n\n正文', '发布标题'), true);
  assert.equal(leadingH1DuplicatesTitle('# 正文标题\n\n正文', '另一标题'), false);
  const check = publishCheck('发布标题', '短摘要', { markdown: '# 发布标题\n\n正文' });
  assert.equal(check.ok, false);
  assert.match(check.text, /正文开头的一级标题与发布标题相同/);
  const kept = publishCheck('发布标题', '短摘要', { markdown: '# 正文标题\n\n正文' });
  assert.equal(kept.ok, true);
});

test('missing cover is noted without failing the publish check', () => {
  assert.equal(resolvePublishCover({}), '');
  assert.equal(resolvePublishCover({ cover: ' ./assets/cover.png ' }), './assets/cover.png');
  const missing = publishCheck('短标题', '短摘要', { caption: '', markdown: '## 小节\n\n正文' });
  assert.equal(missing.ok, true);
  assert.match(missing.text, /未设置封面/);
  const present = publishCheck('短标题', '短摘要', { caption: '', markdown: '## 小节\n\n正文', cover: './assets/cover.png' });
  assert.equal(present.ok, true);
  assert.doesNotMatch(present.text, /未设置封面/);
});

test('caption and cover persist with the draft library', () => {
  const key = 'docs';
  const values = new Map();
  const storage = { getItem: (name) => values.get(name) ?? null, setItem: (name, value) => values.set(name, value) };
  const store = createDocStore(storage, key);
  store.write([{ id: 'a', title: '稿', content: '正文', caption: 'LinkedIn 配文', cover: './assets/cover.png' }]);
  const loaded = createDocStore(storage, key).load([]).docs[0];
  assert.equal(loaded.caption, 'LinkedIn 配文');
  assert.equal(loaded.cover, './assets/cover.png');
});
