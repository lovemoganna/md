import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_STYLE_STATE } from '../src/themes.js';
import { renderWeChatHtml } from '../src/wechatRenderer.js';

const render = (markdown) => renderWeChatHtml(markdown, DEFAULT_STYLE_STATE).html;

test('spreadsheet references stay literal in paragraphs, tables, and inline code', () => {
  const formula = '=SUMIF($B$2:$B$4,B2,$C$2:$C$4)';
  const html = render([
    formula,
    '',
    '`' + formula + '`',
    '',
    '| 引用 |',
    '| --- |',
    '| ' + formula + ' |',
  ].join('\n'));
  assert.equal(html.split(formula).length - 1, 3);
  assert.doesNotMatch(html, /article-inline-math/);
});

test('mathematical expressions render while code and currency remain literal', () => {
  const fence = '`'.repeat(3);
  const literal = 'const value = "$$x$$"; // account<sub>id</sub>';
  const html = render([
    '价格从 $20 降到 $15。数学 $x^2$。',
    '',
    '$$',
    '\\frac{1}{2}',
    '$$',
    '',
    fence + 'js',
    literal,
    fence,
    '',
    '`==text== $z$ account<sub>id</sub>`',
  ].join('\n'));
  assert.equal(html.split('article-inline-math').length - 1, 1);
  assert.equal(html.split('class="article-math"').length - 1, 1);
  assert.ok(html.includes('data-raw-code="' + encodeURIComponent(literal) + '"'));
  assert.ok(html.includes('==text== $z$ account&lt;sub&gt;id&lt;/sub&gt;'));
  assert.ok(html.includes('$20 降到 $15'));
});

test('inline images keep surrounding words in one paragraph and block images get captions', () => {
  const inline = render('如示意 ![竹枝](/bamboo.jpg) 所示。');
  assert.match(inline, /<p[^>]*>如示意 <img class="article-inline-image"[^>]*> 所示。<\/p>/);
  assert.doesNotMatch(inline, /<figure/);
  const block = render('![竹枝](/bamboo.jpg)');
  assert.match(block, /<figure class="article-image"[^>]*>[\s\S]*<figcaption[^>]*>竹枝<\/figcaption>/);
});

test('Org identifiers and highlight syntax still render in prose', () => {
  const html = render('账户 account<sub>id</sub> 和 ==重点 **字段**==。');
  assert.ok(html.includes('account_id'));
  assert.match(html, /article-highlight[^>]*>重点 <strong[^>]*>字段<\/strong>/);
});

test('external footnotes keep their literal address and escape Markdown labels', () => {
  const html = renderWeChatHtml(
    '[A < B](//example.com/path?q=1&lang=zh)',
    { ...DEFAULT_STYLE_STATE, footnoteLinks: true },
  ).html;
  assert.match(html, /<\/span> A &lt; B<\/p><p[^>]*>https:\/\/example\.com\/path\?q=1&amp;lang=zh<\/p>/);
});

test('footnotes group repeated external links and keep WeChat article links as anchors', () => {
  const html = renderWeChatHtml(
    '[资料](https://example.org/tutorial#chapter-1) [相同地址](https://example.org/tutorial#chapter-1) '
      + '[公众号文章](https://mp.weixin.qq.com/s/example) '
      + '[相似域名](https://mp.weixin.qq.com.example.org/s/example)',
    { ...DEFAULT_STYLE_STATE, footnoteLinks: true },
  ).html;
  assert.equal(html.split('https://example.org/tutorial#chapter-1').length - 1, 1);
  assert.equal(html.split('[1]</sup>').length - 1, 2);
  assert.match(html, /<a href="https:\/\/mp\.weixin\.qq\.com\/s\/example"[^>]*>公众号文章<\/a>/);
  assert.match(html, /相似域名<\/span><sup[^>]*>\[2\]<\/sup>/);
});
