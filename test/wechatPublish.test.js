import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { DEFAULT_STYLE_STATE } from '../src/themes.js';
import { loadCodeHighlighter, renderWeChatHtml } from '../src/wechatRenderer.js';
import { appendExternalLinkReferences, prepareCodeCards, restoreExternalLinks, useWeChatCodeSnippets } from '../src/wechatPublish.js';

await loadCodeHighlighter();

const FENCE = '`'.repeat(3);
const SAMPLES = {
  sql: 'SELECT\n    account_name,\n    CASE\n        WHEN balance > 0 THEN 1\n    END AS status\nFROM account;',
  python: 'import json\n\n\ndef total(rows):\n    result = 0\n    for row in rows:\n        if row["n"] > 0:\n            result += row["n"]\n    return result',
  js: 'const a = 1;\n\nfunction run() {\n\treturn  a;\n}',
};

function article(markdown, style = {}) {
  const { html } = renderWeChatHtml(markdown, { ...DEFAULT_STYLE_STATE, ...style });
  return parseHTML(`<!doctype html><html><body>${html}</body></html>`).document.querySelector('#wechat-article-root');
}

function textNodes(root) {
  return [...root.childNodes].flatMap((node) => (node.nodeType === 3 ? [node] : textNodes(node)));
}

function copiedCode(code) {
  const copy = code.cloneNode(true);
  copy.querySelectorAll('[data-code-line-number]').forEach((number) => number.remove());
  copy.querySelectorAll('br').forEach((lineBreak) => lineBreak.replaceWith('\n'));
  return copy.textContent;
}

for (const codeLineNumbers of [false, true]) {
  for (const [language, source] of Object.entries(SAMPLES)) {
    test(`${language} code copies exactly ${codeLineNumbers ? 'with' : 'without'} line numbers`, () => {
      const root = article(`${FENCE}${language}\n${source}\n${FENCE}`, { codeLineNumbers });
      prepareCodeCards(root);
      const code = root.querySelector('pre code');
      assert.equal(copiedCode(code), source);
      assert.match(code.getAttribute('style'), /-webkit-user-select: all; user-select: all/);

      // WeChat may drop runs that contain only spaces. None may be left to lose.
      for (const node of textNodes(code)) assert.doesNotMatch(node.nodeValue, /^[ \t]+$/);
      assert.doesNotMatch(code.innerHTML, /\n/);
    });
  }
}

test('ASCII tables keep their alignment and are not selected as one block', () => {
  const root = article(`${FENCE}text\n说明  两列\n| a | b |\n| - | - |\n| 1 | 2 |\n${FENCE}`);
  prepareCodeCards(root);
  const code = root.querySelector('pre code');
  assert.ok(code.querySelector('[data-code-ascii-table]'));
  assert.doesNotMatch(code.getAttribute('style'), /user-select:\s*all/);
  assert.ok(code.textContent.includes('说明\u00A0\u00A0两列'));
});

test('WeChat code snippets keep one row per source line', () => {
  const root = article(`${FENCE}python\n${SAMPLES.python}\n${FENCE}`);
  useWeChatCodeSnippets(root);
  const rows = [...root.querySelectorAll('.code-snippet > code')].map((row) => row.textContent);
  assert.equal(rows.length, SAMPLES.python.split('\n').length);
  assert.equal(rows[4], '\u00A0\u00A0\u00A0\u00A0result = 0');
  assert.equal(root.querySelector('.code-snippet__fix').getAttribute('data-lang'), 'python');
});

test('external links keep their target and list each address once in its own block', () => {
  const url = 'https://example.org/watch?v=1&t=2#chapter-1';
  const root = article([
    `[教程](${url}) 与 [再次提到](${url})，[首页](https://example.com/)`,
    '',
    '<https://example.net/plain> 和 [公众号文章](https://mp.weixin.qq.com/s/example)',
  ].join('\n'), { footnoteLinks: false });
  appendExternalLinkReferences(root);

  const links = [...root.querySelectorAll('a')];
  assert.equal(links[0].getAttribute('href'), url);
  assert.deepEqual(links.map((link) => link.nextElementSibling?.nodeName === 'SUP' && link.nextSibling.nodeName === 'SUP'
    ? link.nextSibling.textContent : null), ['[1]', '[1]', '[2]', null, null]);

  const addresses = [...root.querySelectorAll('.article-footnotes p')]
    .filter((block) => /user-select:\s*all/.test(block.getAttribute('style')));
  assert.deepEqual(addresses.map((block) => block.textContent), [url, 'https://example.com/']);
});

test('articles without external links get no reference section', () => {
  const root = article('[公众号文章](https://mp.weixin.qq.com/s/example)');
  appendExternalLinkReferences(root);
  assert.equal(root.querySelector('.article-footnotes'), null);
});

test('link notes are the default and leave written addresses alone', () => {
  const url = 'https://example.org/a?x=1&y=2';
  const root = article(`[教程](${url})，[重复](${url})，<https://example.net/b_c>， www.example.com ，[首页](https://example.com/)，[公众号](https://mp.weixin.qq.com/s/x)`);
  assert.deepEqual([...root.querySelectorAll('a')].map((link) => link.textContent), ['公众号']);
  assert.deepEqual([...root.querySelectorAll('sup')].map((mark) => mark.textContent), ['[1]', '[1]', '[2]']);
  assert.doesNotMatch(root.querySelector('.article-footnotes').textContent, /example\.net|www\./);

  restoreExternalLinks(root);
  assert.deepEqual([...root.querySelectorAll('a')].map((link) => link.getAttribute('href')), [
    url, url, 'https://example.net/b_c', 'http://www.example.com', 'https://example.com/', 'https://mp.weixin.qq.com/s/x', url, 'https://example.com/',
  ]);
  assert.equal(root.querySelector('[data-link-note]'), null);
});

test('footnote mode is not numbered a second time', () => {
  const root = article('[教程](https://example.org/a)', { footnoteLinks: true });
  appendExternalLinkReferences(root);
  assert.equal(root.querySelectorAll('.article-footnotes').length, 1);
  assert.equal(root.querySelectorAll('sup').length, 1);
});

const bilingual = [
  '见注释[^馆藏]和[官方文档](https://example.com/docs)。',
  '',
  '[^馆藏]: 馆藏说明。',
  '',
  '<!-- english-translation -->',
  '',
  'See the note[^holdings] and the [official docs](https://example.com/other).',
  '',
  '[^holdings]: Holdings note.',
].join('\n');

test('copied bilingual links keep Chinese and English reference lists apart', () => {
  const root = article(bilingual, { footnoteLinks: false });
  appendExternalLinkReferences(root);
  const lists = [...root.querySelectorAll('.article-footnotes')];
  assert.equal(lists.length, 2);
  assert.match(lists[0].textContent, /参考链接[\s\S]*官方文档[\s\S]*example\.com\/docs/);
  assert.doesNotMatch(lists[0].textContent, /official docs|example\.com\/other/);
  assert.match(lists[1].textContent, /References[\s\S]*official docs[\s\S]*example\.com\/other/);
  assert.doesNotMatch(lists[1].textContent, /官方文档|example\.com\/docs/);
  assert.equal(root.querySelector('[data-english-start]').previousElementSibling, lists[0]);
  assert.deepEqual([...root.querySelectorAll('[data-link-note] + sup, a + sup')].map((mark) => mark.textContent), ['[1]', '[1]']);
});

test('restored bilingual links keep each language on its own address', () => {
  const root = article(bilingual, { footnoteLinks: true });
  restoreExternalLinks(root);
  const hrefs = [...root.querySelectorAll('a[href]')].map((link) => [link.textContent.trim(), link.getAttribute('href')]);
  assert.deepEqual(hrefs, [
    ['官方文档', 'https://example.com/docs'],
    ['https://example.com/docs', 'https://example.com/docs'],
    ['official docs', 'https://example.com/other'],
    ['https://example.com/other', 'https://example.com/other'],
  ]);
});

test('list items do not inherit the justified text of the WeChat reader', () => {
  const root = article('- 网址：<https://example.org/a-long-address>\n- [x] 完成');
  for (const item of root.querySelectorAll('li')) assert.match(item.getAttribute('style'), /text-align: left/);
});
