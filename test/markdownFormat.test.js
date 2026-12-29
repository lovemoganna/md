import test from 'node:test';
import assert from 'node:assert/strict';
import { collectOutline, formatMarkdown, hasTocBlock, headingOffset, upsertToc } from '../src/markdownFormat.js';

test('format keeps Chinese, fences, tables, formulas and page breaks', () => {
  const source = [
    '# 标题',
    '',
    '',
    '',
    '中文段落末尾有空格 ',
    '',
    '硬换行还在  ',
    '下一行',
    '',
    '```js',
    'const  value = 1;   ',
    '',
    '',
    'keep',
    '```',
    '',
    '| 列 | 值 |',
    '| --- | --- |',
    '| 中文 | 1 |',
    '',
    '$$',
    'a + b   ',
    '$$',
    '',
    '<!-- pagebreak -->',
    '',
    '##标题不能改',
    '后文',
    '',
  ].join('\n');
  const formatted = formatMarkdown(source);
  assert.match(formatted, /中文段落末尾有空格\n/);
  assert.match(formatted, /硬换行还在  \n下一行/);
  assert.match(formatted, /```js\nconst  value = 1;   \n\n\nkeep\n```/);
  assert.match(formatted, /\| 中文 \| 1 \|/);
  assert.match(formatted, /\$\$\na \+ b   \n\$\$/);
  assert.match(formatted, /<!-- pagebreak -->/);
  assert.match(formatted, /##标题不能改/);
  assert.equal(formatted.includes('## 标题不能改'), false);
  assert.match(formatted, /中文段落末尾有空格\n\n硬换行还在/);
  assert.equal(formatMarkdown(formatted), formatted);
});

test('format keeps front matter and does not rewrite heading text', () => {
  const source = '---\ntitle: 草稿\n---\n\n## 小节标题\n';
  assert.equal(formatMarkdown(source), source);
  assert.match(formatMarkdown('第一行  \n第二行\n\n## 小节标题\n'), /第一行  \n第二行/);
});

test('outline skips fenced headings and toc insertion stays replaceable', () => {
  const source = '# 文章标题\n\n## 先读\n\n```\n## 不是标题\n```\n\n### 细节\n';
  assert.deepEqual(collectOutline(source).map((item) => item.text), ['文章标题', '先读', '细节']);
  const once = upsertToc(source);
  assert.equal(once.changed, true);
  assert.match(once.text, /<!-- toc -->\n\*\*目录\*\*\n\n- 先读\n  - 细节\n<!-- \/toc -->/);
  assert.equal(once.text.startsWith('# 文章标题\n'), true);
  assert.equal(once.text.includes('```\n## 不是标题\n```'), true);
  const twice = upsertToc(once.text);
  assert.equal(twice.text, once.text);
  assert.equal(hasTocBlock(once.text), true);
  assert.equal(collectOutline(once.text).some((item) => item.text === '目录'), false);
});

test('updating a toc keeps code blank lines around the block', () => {
  const source = '# 标题\n\n<!-- toc -->\n**目录**\n\n- 旧\n<!-- /toc -->\n\n## 新标题\n\n```\nkeep\n\n\nstill\n```\n';
  const updated = upsertToc(source).text;
  assert.match(updated, /- 新标题/);
  assert.match(updated, /```\nkeep\n\n\nstill\n```/);
  assert.equal(updated.includes('- 旧'), false);
});

test('heading offset points at the matching source line', () => {
  const source = '# 文章标题\n\n## 先读\n';
  assert.equal(headingOffset(source, 1), source.indexOf('## 先读'));
});
