import test from 'node:test';
import assert from 'node:assert/strict';
import { highlightMarkdown } from '../src/markdownHighlight.js';

test('headings, emphasis, links, lists, quotes, code and images stay distinguishable', () => {
  const html = highlightMarkdown([
    '## 小节标题',
    '',
    '正文有**加粗**、*斜体*、[官网](https://example.com) 和 ![图](./assets/a.jpg)。',
    '',
    '- 列表一项',
    '> 引用一句',
    '',
    '`code`',
    '',
    '```',
    'plain **not bold**',
    '```',
  ].join('\n'));
  assert.match(html, /md-mark-punct/);
  assert.match(html, /md-strong/);
  assert.match(html, /md-em/);
  assert.match(html, /md-link/);
  assert.match(html, /md-image/);
  assert.match(html, /md-list/);
  assert.match(html, /md-quote/);
  assert.match(html, /md-inline-code/);
  assert.match(html, /md-fence/);
  assert.match(html, /md-quote-body/);
  assert.match(html, /md-list-body/);
  assert.match(html, /plain \*\*not bold\*\*/);
  assert.doesNotMatch(html, /<script/i);
});

test('highlight markup is escaped and source characters are preserved', () => {
  const source = '看 <b>文字</b> 和 **重点**';
  const html = highlightMarkdown(source);
  assert.match(html, /&lt;b&gt;文字&lt;\/b&gt;/);
  assert.equal(html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"'), source);
});
