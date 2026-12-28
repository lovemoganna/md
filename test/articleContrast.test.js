import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { contrastRatio, parseColor, readableOn } from '../src/articleContrast.js';
import { CODE_THEMES, COLOR_SWATCHES, DEFAULT_STYLE_STATE, THEME_PRESETS } from '../src/themes.js';
import { loadCodeHighlighter, renderWeChatHtml } from '../src/wechatRenderer.js';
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
