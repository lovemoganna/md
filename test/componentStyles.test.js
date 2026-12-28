import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_STYLE_STATE } from '../src/themes.js';
import { mergeStyle } from '../src/styleState.js';
import { formatNoteNumber, renderWeChatHtml } from '../src/wechatRenderer.js';
import { appendExternalLinkReferences } from '../src/wechatPublish.js';
import { parseHTML } from 'linkedom';

const render = (markdown, style = {}) => renderWeChatHtml(markdown, { ...DEFAULT_STYLE_STATE, ...style }).html;

const sample = [
  '见[教程](https://example.org/a)和 https://example.org/written 。',
  '',
  '**粗** *斜* ~~删~~ ==亮== 与 `码`。',
  '',
  '- [ ] 未做',
  '- [x] 已做',
  '',
  '一句[^a]',
  '',
  '[^a]: 注释',
].join('\n');

test('default component styles keep the previous article marks', () => {
  const html = render(sample);
  assert.match(html, /data-link-note="1" style="color: #576B95; border-bottom: 1px dashed rgba\(87, 107, 149, 0\.6\);"/);
  assert.match(html, />\[1\]<\/sup>/);
  assert.match(html, /<strong style="font-weight: 700; color: #285849;">粗<\/strong>/);
  assert.match(html, /<em style="font-style: italic; color: #374151;">斜<\/em>/);
  assert.match(html, /<del style="color: #9CA3AF; text-decoration: line-through;">删<\/del>/);
  assert.match(html, /background: linear-gradient\(180deg, transparent 55%, rgba\(40, 88, 73, 0\.24\) 55%\)/);
  assert.match(html, /padding: 2px 6px; font-family:[^"]*background-color: rgba\(40, 88, 73, 0\.08\); border-radius: 4px;/);
  assert.match(html, /border-radius: 4px; border: 1\.5px solid #9CA3AF/);
  assert.match(html, />\[注1\]<\/sup>/);
  assert.match(html, /background-color: #F6F7F9; border-radius: 4px;/);
});

test('link marks apply to footnoted links, written addresses and ordinary links', () => {
  const noted = render('[教程](https://example.org/a) https://example.org/written', { linkDecoration: 'underline' });
  assert.match(noted, /data-link-note="1"[^>]*text-decoration: underline/);
  assert.match(noted, /data-link-note=""[^>]*text-decoration: underline/);
  const plain = render('[公众号](https://mp.weixin.qq.com/s/example)', { footnoteLinks: false, linkDecoration: 'none' });
  assert.match(plain, /<a href="https:\/\/mp\.weixin\.qq\.com\/s\/example"[^>]*text-decoration: none/);
  assert.doesNotMatch(plain, /border-bottom/);
});

test('footnote numbers and the reference list follow their own settings', () => {
  const html = render('[教程](https://example.org/a)\n\n一句[^a]\n\n[^a]: 注释', { footnoteMark: 'paren', footnoteList: 'plain' });
  assert.match(html, />\(1\)<\/sup>/);
  assert.match(html, />\(注1\)<\/sup>/);
  assert.match(html, /参考链接[\s\S]*\(1\)/);
  assert.doesNotMatch(html, /article-footnotes[\s\S]*background-color: #F6F7F9/);
  assert.equal(formatNoteNumber(2, 'plain'), '2');
});

test('emphasis, inline code and task boxes change only their own marks', () => {
  const html = render('**粗** *斜* ~~删~~ ==亮== `码`\n\n- [ ] 未做', {
    strongColor: 'text', emphasisStyle: 'plain', highlightStyle: 'fill', strikeColor: 'text', inlineCodeFill: 'plain', taskMarker: 'round',
  });
  assert.match(html, /<strong style="font-weight: 700; color: #2B2F36;">/);
  assert.match(html, /<em style="font-style: normal; font-weight: 600; color: #374151;">/);
  assert.match(html, /<del style="color: #2B2F36;/);
  assert.match(html, /article-highlight" style="background-color: rgba\(40, 88, 73, 0\.16\)/);
  assert.match(html, /<code style="[^"]*background-color: transparent/);
  assert.match(html, /border-radius: 50%; border: 1\.5px solid #9CA3AF/);
  assert.match(html, /data-link-note|教程|未做/);
});

test('unknown component values fall back, and copy uses the chosen footnote mark', () => {
  assert.equal(mergeStyle({ footnoteMark: 'nope', highlightStyle: 'bar' }).footnoteMark, 'bracket');
  const root = parseHTML(`<!doctype html><html><body>${render('[教程](https://example.org/a)', { footnoteLinks: false })}</body></html>`).document.querySelector('#wechat-article-root');
  appendExternalLinkReferences(root, { footnoteMark: 'paren', footnoteList: 'plain' });
  assert.equal(root.querySelector('sup').textContent, '(1)');
  assert.doesNotMatch(root.querySelector('.article-footnotes').innerHTML, /background-color: #F6F7F9/);
});
