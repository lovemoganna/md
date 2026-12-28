import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { badgeColors, contrastRatio, countUnreadableText, parseColor, readableOn } from '../src/articleContrast.js';
import { CODE_THEMES, COLOR_SWATCHES, DEFAULT_STYLE_STATE, THEME_PRESETS } from '../src/themes.js';
import { loadCodeHighlighter, loadMathRenderer, renderWeChatHtml } from '../src/wechatRenderer.js';
import { appendExternalLinkReferences } from '../src/wechatPublish.js';

const article = (markdown, style = {}) => parseHTML(`<!doctype html><html><body>${renderWeChatHtml(markdown, { ...DEFAULT_STYLE_STATE, ...style }).html}</body></html>`)
  .document.querySelector('#wechat-article-root');
const declared = (element, property) => new RegExp(`(?:^|;)\\s*${property}:\\s*([^;]+)`).exec(element.getAttribute('style') || '')?.[1].trim();
const blend = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]));

function surfaceOf(element) {
  const chain = [];
  for (let node = element; node?.getAttribute; node = node.parentElement) chain.unshift(node);
  let surface = [255, 255, 255];
  for (const node of chain) {
    const value = declared(node, 'background-color') || declared(node, 'background');
    if (!value) continue;
    const stops = (value.match(/rgba?\([^)]*\)|#[\da-f]{3,6}/gi) || []).map(parseColor);
    if (stops.length) surface = blend(stops[0], surface);
  }
  return surface;
}

function colorOf(element) {
  for (let node = element; node?.getAttribute; node = node.parentElement) {
    const color = parseColor(declared(node, 'color'));
    if (color) return color;
  }
  return [0, 0, 0, 1];
}

function unreadable(root) {
  const failures = [];
  for (const element of root.querySelectorAll('*')) {
    if (element.closest('svg, .article-divider, [data-ornament], [data-wechat-strip]')) continue;
    const own = [...element.childNodes].some((node) => node.nodeType === 3 && node.nodeValue.trim());
    if (!own && element.nodeName !== 'LI') continue;
    const surface = surfaceOf(element);
    const ratio = contrastRatio(blend(colorOf(element), surface), surface);
    if (ratio < 4.5) failures.push(`${element.nodeName} ${element.textContent.trim().slice(0, 12)} ${ratio.toFixed(2)}`);
  }
  return failures;
}

const sample = [
  '# 题 **粗**', '## 节 `码` [链](https://example.org/a)', '### 小节', '#### 小小节',
  '正文 **粗** *斜* ~~删~~ ==亮 [链](https://example.org/b) `码`== 注[^n]',
  '- 一\n  - 二', '- [x] 完', '> 引 **粗** `码`',
  ...['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION'].map((type) => `> [!${type}]\n> 内容 [链](https://example.org/c)`),
  '| 头 | 二 |\n| --- | --- |\n| ~~删~~ | `码` |',
  '```js\n// note\nconst a = "b" + 1;\nfunction f(x) { return x; }\n```',
  '![图](https://example.org/a.png)', '[^n]: 注释',
].join('\n\n');

test('article text keeps 4.5:1 contrast in every theme and swatch', async () => {
  await loadCodeHighlighter();
  const cards = { enableHeaderCard: true, enableFooterCard: true, codeLineNumbers: true };
  for (const theme of THEME_PRESETS) {
    const { h1Style, h2Style, h3Style, h4Style, ...defaults } = theme.defaults;
    const root = article(sample, { ...defaults, ...cards, themeId: theme.id, headingStyles: { h1: h1Style, h2: h2Style, h3: h3Style, h4: h4Style } });
    assert.deepEqual(unreadable(root), [], theme.id);
  }
  for (const hex of [...COLOR_SWATCHES.map((swatch) => swatch.hex), '#FFFFFF', '#000000']) {
    const root = article(sample, {
      ...cards, primaryColor: hex, linkColorMode: 'theme', tableStyle: 'bold-header', listMarkerColor: 'theme',
      headingColor: 'theme', footerStyle: 'seal', headingStyles: { h1: 'editorial-box', h2: 'pill-badge', h3: 'bottom-dashed', h4: 'tag-prefix' },
    });
    assert.deepEqual(unreadable(root), [], hex);
  }
  for (const code of CODE_THEMES) assert.deepEqual(unreadable(article(sample, { ...cards, codeTheme: code.id })), [], code.id);
});

test('readable colours and author markup stay as written', () => {
  assert.equal(readableOn('#285849'), '#285849');
  const root = article('<span style="color: #EEEEEE;">浅</span> **粗**', { primaryColor: '#EC87A8' });
  assert.equal(root.querySelector('span').getAttribute('style'), 'color: #EEEEEE;');
  assert.notEqual(declared(root.querySelector('strong'), 'color'), '#EC87A8');
  assert.doesNotMatch(root.innerHTML, /moyun-markup/);
  const inside = article('<span style="background-color: #000000; color: #FFFFFF;">**bold**</span>', { primaryColor: '#FFFFFF' });
  assert.equal(declared(inside.querySelector('strong'), 'color'), '#FFFFFF');
  const after = article('<div><svg><g></g></SVG></div>\n\n**b**', { primaryColor: '#EC87A8' });
  assert.notEqual(declared(after.querySelector('strong'), 'color'), '#EC87A8');
  for (const source of [
    '<mark style="background: yellow">重点</mark> 和 **粗体**',
    '<details style="color: #333;"><summary>展开</summary>\n\n内容\n\n</details>\n\n**重点**',
    '<p style="color: #333;">居中\n\n**重点**',
    '<div style="text-align: center">\n\n**重点**\n\n</div>',
  ]) assert.notEqual(declared(article(source, { primaryColor: '#EC87A8' }).querySelector('strong'), 'color'), '#EC87A8', source);
});

test('the clear part of a highlight counts as a surface', () => {
  const root = article('> [!CAUTION]\n> ==~~删除~~==', { primaryColor: '#FFFFFF' });
  const strike = parseColor(declared(root.querySelector('del'), 'color'));
  assert.ok(contrastRatio(strike, parseColor('#FEF2F2')) >= 4.5);
});

test('footnote numbers added on copy stay readable', () => {
  const style = { ...DEFAULT_STYLE_STATE, footnoteLinks: false, primaryColor: '#EC87A8', highlightStyle: 'fill', highlightColor: 'amber' };
  const root = article('==[链](https://example.org/a)==', style);
  appendExternalLinkReferences(root, style);
  assert.deepEqual(unreadable(root), []);
});

test('a bare address stops at Chinese punctuation', () => {
  const root = article('见 https://example.org/a，注释[^n]\n\n[^n]: 注');
  assert.equal(root.querySelector('[data-link-note]').textContent, 'https://example.org/a');
  assert.ok(root.querySelector('.article-note-ref'));
  assert.equal(article('https://example.com/路径a').querySelector('[data-link-note]').textContent, 'https://example.com/路径a');
});

test('light badges keep their fill and take dark text', () => {
  assert.deepEqual(badgeColors('#285849'), { fill: '#285849', text: '#FFFFFF', dark: false });
  assert.equal(badgeColors('#E0533C').text, '#FFFFFF');
  const pill = { primaryColor: '#EC87A8', headingStyles: { ...DEFAULT_STYLE_STATE.headingStyles, h2: 'pill-badge' } };
  const root = article('## 标题 `码` [链](https://example.org)', pill);
  const badge = root.querySelector('[data-filled]');
  assert.equal(declared(badge, 'background-color'), '#EC87A8');
  assert.equal(declared(badge, 'color'), '#18181B');
  assert.deepEqual(unreadable(root), []);
  const header = article('| `x` |\n|---|\n| y |', { tableStyle: 'bold-header' }).querySelector('th code');
  assert.equal(declared(header, 'margin'), '0 2px 0 0');
  assert.equal(badgeColors('#FFFFFF').text, '#FFFFFF');
  assert.ok(contrastRatio(parseColor(badgeColors('#FFFFFF').fill), [255, 255, 255, 1]) >= 4.5);
});

test('a stray quote in raw HTML does not stop the contrast pass', () => {
  const root = article('<div>温度<0℃，5"屏幕</div>\n\n**bold**', { primaryColor: '#EC87A8' });
  assert.notEqual(declared(root.querySelector('strong'), 'color'), '#EC87A8');
});

test('author colours are kept and reported', () => {
  const markdown = '<div style="background-color: #111111;">\n\n正文 **粗**\n\n</div>';
  const result = renderWeChatHtml(markdown, DEFAULT_STYLE_STATE);
  assert.equal(result.hasAuthorStyles, true);
  assert.equal(renderWeChatHtml('正文 <span style="margin: 0">x</span>', DEFAULT_STYLE_STATE).hasAuthorStyles, false);
  const root = article(markdown);
  assert.equal(root.querySelector('div').getAttribute('style'), 'background-color: #111111;');
  const computed = (element) => {
    let color = '#000000';
    for (let node = element; node?.getAttribute; node = node.parentElement) {
      if (declared(node, 'color')) { color = declared(node, 'color'); break; }
    }
    return {
      color,
      backgroundColor: declared(element, 'background-color') || 'rgba(0, 0, 0, 0)',
      backgroundImage: declared(element, 'background-image') || 'none',
      backgroundSize: declared(element, 'background-size') || 'auto',
      backgroundClip: declared(element, 'background-clip') || 'border-box',
      opacity: declared(element, 'opacity') || '1',
      display: declared(element, 'display') || 'block',
      visibility: 'visible',
      fontSize: declared(element, 'font-size') || '16px',
      listStyleType: 'none',
    };
  };
  assert.ok(countUnreadableText(root, computed) > 0);
  assert.equal(countUnreadableText(article('正文 **粗**'), computed), 0);
  const count = (css) => countUnreadableText(parseHTML(`<section><p style="${css}">字</p></section>`).document.querySelector('section'), computed);
  assert.equal(count('color: #FFFFFF;'), 1);
  assert.equal(count('color: #000000; opacity: 0.2;'), 1);
  assert.equal(count('background-color: #000000; color: #FFFFFF; opacity: 0.5;'), 1);
  assert.equal(count('background-color: #0000FF; color: #FFFFFF; opacity: 0.7;'), 0);
  assert.equal(count('color: #FFFFFF; background-image: url(a.png);'), 0);
  assert.equal(count('color: #FFFFFF; display: none;'), 0);
  assert.equal(count('color: #FFFFFF; background-clip: text; background-image: linear-gradient(#fff, #fff);'), 0);
});

test('paragraphs with a long unbroken run are not justified', async () => {
  await loadMathRenderer();
  const align = (markdown, style = {}) => declared(article(markdown, { justifyText: true, ...style }).querySelector('p'), 'text-align');
  assert.equal(align('一段普通的正文 `code`'), 'justify');
  assert.equal(align('一段正文 `inline_code_identifier`'), 'left');
  assert.equal(align('一段正文 `inline_code_identifier`', { inlineCodeWrap: 'anywhere' }), 'justify');
  assert.equal(align('一段正文 `inline_code_identifier` anotherlongidentifier', { inlineCodeWrap: 'anywhere' }), 'left');
  assert.equal(align('一段正文 [链接](https://example.org) 注释[^a]\n\n[^a]: 注'), 'justify');
  assert.equal(align('well-known-hyphenated-words'), 'justify');
  assert.equal(align('abcdefghij&emsp;klmnopqrst'), 'justify');
  assert.equal(align('abcdefghij<BR>klmnopqrst'), 'justify');
  assert.equal(align('abcdefghij&nbsp;klmnopqrst'), 'left');
  assert.equal(align('abcdefghij\u00a0klmnopqrst'), 'left');
  assert.equal(align('достопримечательность'), 'left');
  assert.equal(align('<span style="white-space: nowrap">不换行的一段文字</span>'), 'left');
  assert.equal(align('公式 $x^2$'), 'justify');
  assert.equal(align('公式 $a+b+c+d+e+f+g+h+i+j+k+l$'), 'left');
});
