import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { COMPONENT_STYLE_DEFAULTS, COMPONENT_STYLE_OPTIONS, DEFAULT_STYLE_STATE } from '../src/themes.js';
import { mergeStyle } from '../src/styleState.js';
import { formatNoteNumber, loadCodeHighlighter, readableOn, renderWeChatHtml, stripLeadingOrgToc, trimCjkSpaces } from '../src/wechatRenderer.js';
import { appendExternalLinkReferences, prepareCodeCards } from '../src/wechatPublish.js';
import { isTextDiagram, resolveCodeLanguage } from '../src/codeLanguage.js';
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
  assert.match(html, /padding: 2px 6px; background-color: rgba\(40, 88, 73, 0\.08\); border-radius: 4px;/);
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

const article = (markdown, style) => parseHTML(`<!doctype html><html><body>${render(markdown, style)}</body></html>`).document.querySelector('#wechat-article-root');
const fence = (lang, code) => `\`\`\`${lang}\n${code}\n\`\`\``;

test('every component option has one control and changes the article', async () => {
  await loadCodeHighlighter();
  const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const controls = [...page.matchAll(/data-component-option="(\w+)"/g)].map((match) => match[1]);
  assert.deepEqual([...controls].sort(), Object.keys(COMPONENT_STYLE_OPTIONS).sort());
  assert.deepEqual(Object.keys(COMPONENT_STYLE_DEFAULTS).sort(), Object.keys(COMPONENT_STYLE_OPTIONS).sort());

  const everything = [
    '# 题\n\n## 标题', '- 一\n  - 二', '1. 甲\n2. 乙', '- [x] 完成', '> 引用', '> [!NOTE]\n> 提示',
    '![图](https://example.org/a.png)', '| a | b |\n| --- | ---: |\n| 1 | 2 |', fence('js', '// note\n// 注释\nconst a = 1;'), fence('text', '说明'), fence('', '+------+\n| 中文 |\n+------+'), '中文 空格',
    '行内 `code` 与 $x$ 和 **粗** *斜* ~~删~~ ==亮==', '$$\nx^2\n$$', '[链接](https://example.org)[^n]', '---', '[^n]: 注',
  ].join('\n\n');
  const base = render(everything, { footnoteLinks: true });
  for (const [key, choices] of Object.entries(COMPONENT_STYLE_OPTIONS)) {
    assert.ok(Object.hasOwn(choices, COMPONENT_STYLE_DEFAULTS[key]), key);
    for (const value of Object.keys(choices)) {
      if (value === COMPONENT_STYLE_DEFAULTS[key]) continue;
      const html = render(everything, { footnoteLinks: true, [key]: value });
      assert.ok(html !== base, `${key}=${value}`);
      assert.doesNotMatch(html, /undefined|NaN/, `${key}=${value}`);
    }
  }
});

test('code fences use the right grammar or stay plain', async () => {
  await loadCodeHighlighter();
  const known = (name) => ['sql', 'python', 'javascript', 'bash', 'json', 'xml', 'yaml', 'css'].includes(name);
  assert.equal(resolveCodeLanguage('duckdb', 'SELECT COUNT(*) FROM t', known), 'sql');
  assert.equal(resolveCodeLanguage('', 'SELECT a FROM t', known), 'sql');
  assert.equal(resolveCodeLanguage('', 'def run():\n    return 1', known), 'python');
  assert.equal(resolveCodeLanguage('', '随便写一段说明', known), '');
  assert.equal(resolveCodeLanguage('markdown', 'SELECT a FROM t', known), '');
  assert.equal(resolveCodeLanguage('constructor', 'hello', known), '');
  assert.ok(isTextDiagram('数据源\n  |\n  v\n清洗'));
  const root = article(fence('duckdb', 'SELECT COUNT(*) FROM orders'));
  assert.ok(root.querySelectorAll('pre code span').length > 1);
  assert.doesNotMatch(root.querySelector('pre').innerHTML, /italic/);
  assert.match(root.querySelector('pre').getAttribute('style'), /font-variant-ligatures: none/);
});

test('text drawings keep fixed columns after copying', () => {
  const root = article(fence('', '数据源\n  |\n  v\n清洗'), { diagramLayout: 'grid' });
  const card = root.querySelector('[data-code-diagram]');
  assert.match(card.innerHTML, /width: 6ch/);
  prepareCodeCards(root);
  assert.equal(root.querySelector('pre code span').textContent, '数据源');
  assert.equal(root.querySelectorAll('pre br').length, 3);

  // A border drawn a little short of the corner snaps onto it.
  const box = article(fence('', '+----------+\n| 中文字  |\n+----------+'));
  assert.match(box.querySelector('[data-code-diagram]').innerHTML, /width: 11ch/);
  const free = article(fence('', '数据源\n  |\n  v\n清洗'));
  assert.equal(free.querySelectorAll('[data-code-diagram] pre code span').length, 0);
});

test('line numbers stay outside multiline comments', async () => {
  await loadCodeHighlighter();
  const root = article(fence('js', '/* one\ntwo */\nlet a;'), { codeLineNumbers: true });
  const numbers = [...root.querySelectorAll('[data-code-line-number]')];
  assert.equal(numbers.length, 3);
  assert.ok(numbers.every((number) => number.parentElement.nodeName === 'CODE'));
});

test('nested marks take the colour of their container', () => {
  const pill = { headingStyles: { ...DEFAULT_STYLE_STATE.headingStyles, h2: 'pill-badge' } };
  const heading = article('## **粗** `码` [链](https://example.org)', pill).querySelector('h2');
  for (const node of heading.querySelectorAll('strong, code, [data-link-note], sup')) {
    assert.match(node.getAttribute('style'), /color: inherit/);
  }
  assert.match(article('[**粗**](https://example.org)').querySelector('strong').getAttribute('style'), /color: inherit/);
  const header = article('| **粗** |\n| --- |\n| 1 |', { tableStyle: 'bold-header' }).querySelector('th strong');
  assert.match(header.getAttribute('style'), /color: inherit/);
  assert.doesNotMatch(article('[![图](https://example.org/a.png)](https://example.org)').querySelector('[data-link-note]').getAttribute('style'), /border-bottom/);
});

test('lists inside quotes follow the quote and nested markers step', () => {
  const quote = article('> - 一\n> - 二').querySelector('blockquote ul');
  assert.match(quote.getAttribute('style'), /margin: 6px 0;.*color: #525866/);
  const lists = [...article('- 一\n  - 二\n    - 三').querySelectorAll('ul')].map((list) => list.getAttribute('style').match(/list-style-type: (\w+)/)[1]);
  assert.deepEqual(lists, ['disc', 'circle', 'square']);
});

test('heading colour reaches the heading text in every style', () => {
  for (const variant of ['index-editorial', 'bracket-title', 'bottom-highlight', 'left-bar-dotted']) {
    const root = article('## 标题', { headingColor: 'text', headingStyles: { ...DEFAULT_STYLE_STATE.headingStyles, h2: variant } });
    const heading = root.querySelector('h2');
    const owner = [...heading.querySelectorAll('span')].find((span) => span.textContent === '标题' && /color:/.test(span.getAttribute('style'))) || heading;
    assert.match(owner.getAttribute('style'), /color: #1F2329/, variant);
    if (variant === 'index-editorial') assert.match(heading.querySelector('span').getAttribute('style'), /color: #285849/);
    if (variant === 'bracket-title') assert.match(heading.querySelector('span').getAttribute('style'), /rgba\(40, 88, 73, 0\.55\)/);
  }
});

test('SQL functions, readable comments and monospace ligatures', async () => {
  await loadCodeHighlighter();
  const code = article(fence('sql', '-- 中文注释\nSELECT ROUND(a) FROM t(b)')).querySelector('pre code');
  const spans = [...code.querySelectorAll('span')];
  assert.ok(spans.some((span) => span.textContent === 'ROUND'));
  assert.ok(!spans.some((span) => span.textContent === 't'));
  const comment = spans.find((span) => span.textContent.includes('中文注释'));
  assert.doesNotMatch(comment.getAttribute('style'), /italic|#75715E/);
  assert.equal(readableOn('#FFFFFF', '#000000', '#FFFFFF'), '#FFFFFF');
  const mono = article('| a |\n| --- |\n| >= 1 |', { fontFamily: 'mono' });
  assert.match(mono.querySelector('td').getAttribute('style'), /font-variant-ligatures: none/);
});

test('leading inline code, footnote numbers and list markers', () => {
  assert.match(article('`a` 开头').querySelector('code').getAttribute('style'), /^margin: 0 2px 0 0;/);
  const link = article('[链接](https://example.org)').querySelector('[data-link-note]');
  assert.equal(link.querySelector('sup'), null);
  assert.equal(link.nextElementSibling.nodeName, 'SUP');
  const item = article('- 一\n- 二', { listMarkerColor: 'theme' }).querySelector('li');
  assert.match(item.getAttribute('style'), /color: #285849/);
  assert.match(item.firstElementChild.getAttribute('style'), /color: #2B2F36/);
  const nested = article('- 一\n  - 二', { listMarkerColor: 'theme' }).querySelector('li');
  assert.ok([...nested.children].some((child) => child.nodeName === 'UL'));
  const deep = [...article('- 1\n  - 2\n    - 3\n      - 4').querySelectorAll('ul')].at(-1);
  assert.match(deep.getAttribute('style'), /list-style-type: square/);
});

test('nested anchor contents and stray Chinese spaces can be removed', () => {
  assert.equal(stripLeadingOrgToc('- [甲](#org1)\n  - [乙](#org2)\n\n正文'), '正文');
  assert.equal(stripLeadingOrgToc('- [甲](#intro)\n\n正文'), '- [甲](#intro)\n\n正文');
  assert.equal(trimCjkSpaces('分类、 计算 `中 文` 和 SQL 语句'), '分类、计算 `中 文` 和 SQL 语句');
  const cells = article('| 名 | 数 |\n| --- | --- |\n| 甲 | 1,200 |', { tableAlign: 'numeric' }).querySelectorAll('td');
  assert.match(cells[0].getAttribute('style'), /text-align: left/);
  assert.match(cells[1].getAttribute('style'), /text-align: right/);
});