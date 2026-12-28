/**
 * Checks the rendered article against the article rules in DESIGN.md: text
 * contrast in light and dark preview, and content that leaves the paper.
 * Used by ui-audit.mjs.
 */

const fence = (lang, body) => `\`\`\`${lang}\n${body}\n\`\`\``;
const long = 'averyveryverylongwordwithoutanybreaksatall'.repeat(2);
const image = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';

export const ARTICLE_SAMPLE = [
  `# 一级标题 **加粗** \`code\` ${long}`,
  `正文 **加粗** *斜体* ~~删除~~ ==高亮 [链接](https://example.org/h) \`code\`~~删除~~== 和 \`inline_code\` 与 \`${long}\`，[外链](https://example.org/a)，[公众号](https://mp.weixin.qq.com/s/example)，<https://example.org/${long}>，注释[^n]，$E=mc^2$，<kbd>Ctrl</kbd> <mark>标记 ~~删除~~ [链接](https://example.org/m)</mark> [目录](#top)。`,
  `只有行内代码很长的段落 \`${long}\` 结束。`,
  '普通段落保持两端对齐，这里没有很长的连续字符。',
  '## 二级标题 **加粗** *斜体* `code` [链接](https://example.org/b) ==高亮== $x$ $\\frac{a$',
  '## ==高亮标题== [目录](#top)',
  `## ${long}`,
  '### 三级标题 *斜体*',
  '#### 四级标题',
  `- 列表一 **加粗**\n  - 嵌套\n    - 更深层的列表内容需要足够的宽度\n      - 第四层\n- ${long}`,
  '1. 有序\n   1. 嵌套\n2. 第二项',
  '- [x] 已完成 `code`\n- [ ] 未完成',
  '> 引用文字 **加粗** `code` [链接](https://example.org/q) ~~删除~~\n>\n> - 引用里的列表\n> - [x] 完成',
  ...['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION'].map((type) => `> [!${type}]\n> 提示内容 **加粗** \`code\` [链接](https://example.org/c) ~~删除~~`),
  `> [!NOTE] 自定义 **标题** ${long}\n> 内容`,
  '| 表头 **粗** | 数值 `x` | 说明 |\n| --- | --- | --- |\n| 甲 **粗** | 1,200 | `code` [链接](https://example.org/t) |\n| 乙 | 3.5% | ~~删除~~ |',
  fence('js', '// comment\n// 中文注释\nconst answer = "text" + 42;\nfunction run(value) { return value.length > 0 ? null : true; }'),
  fence('html', '<div class="box" id="a">内容</div>'),
  fence('python', '@decorator\ndef total(rows):\n    return sum(rows)'),
  fence('text', '| 名称 | 值 |\n| --- | --- |\n| 甲 | 1 |'),
  '$$\\frac{a}{b} + \\sum_{i=1}^{n} x_i$$',
  '$$\\frac{a$$',
  '---',
  `![图注说明](${image})`,
  '<details open><summary>展开</summary>\n\n折叠内容\n\n</details>',
  '[^n]: 注释内容 [链接](https://example.org/n) `code`',
].join('\n\n');

/** Runs in the page and measures the article that is shown now. */
export function measureArticle() {
  const issues = [];
  const root = document.getElementById('wechat-article-root');
  const paper = document.getElementById('wechat-preview-content');
  const parse = (value) => {
    const [r, g, b, a = 1] = value.match(/[\d.]+/g).map(Number);
    return [r, g, b, a];
  };
  const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
  const luminance = (rgb) => {
    const [r, g, b] = rgb.slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  const surfaces = new Map();
  const surfaceOf = (element) => {
    if (!element) return [[255, 255, 255, 1]];
    if (surfaces.has(element)) return surfaces.get(element);
    const style = getComputedStyle(element);
    const base = parse(style.backgroundColor);
    let result = base[3] === 1 ? [base] : surfaceOf(element.parentElement).map((under) => over(base, under));
    const stops = (style.backgroundImage.match(/rgba?\([^)]*\)/g) || []).map(parse);
    if (stops.length) result = result.flatMap((under) => stops.map((stop) => over(stop, under)));
    surfaces.set(element, result);
    return result;
  };
  const label = (element) => {
    const owner = element.closest('#wechat-article-root [class]');
    const text = element.textContent.trim().replace(/\s+/g, ' ').slice(0, 16);
    return `${owner && owner !== element ? `${owner.classList[0]} ` : ''}${element.localName}${element.classList.length ? `.${element.classList[0]}` : ''} "${text}"`;
  };

  const frame = paper.getBoundingClientRect();
  const scale = frame.width / paper.offsetWidth || 1;
  const paperStyle = getComputedStyle(paper);
  const left = frame.left + parseFloat(paperStyle.paddingLeft) * scale;
  const right = frame.right - parseFloat(paperStyle.paddingRight) * scale;
  const scrollers = '.article-table, .article-math, pre';

  for (const element of root.querySelectorAll('*')) {
    if (element instanceof SVGElement || element.closest('[data-wechat-strip], .article-divider, [data-ornament]')) continue;
    const style = getComputedStyle(element);
    const texts = [...element.childNodes].filter((node) => node.nodeType === 3 && node.nodeValue.trim());
    const math = element.matches('.article-math, .article-inline-math');
    const marker = element.localName === 'li' && style.listStyleType !== 'none';
    if (texts.length || math || marker) {
      const color = parse(style.color);
      const worst = Math.min(...surfaceOf(element).map((surface) => ratio(over(color, surface), surface)));
      if (worst < 4.5) issues.push({ check: 'article-contrast', target: label(element), detail: `${worst.toFixed(2)} < 4.5 (${style.color})` });
    }
    if (element.parentElement.closest(scrollers)) continue;
    const box = element.getBoundingClientRect();
    if (box.width && (box.right > right + 1.5 || box.left < left - 1.5)) {
      issues.push({ check: 'article-overflow', target: label(element), detail: `${Math.round(box.left - left)}..${Math.round(box.right - left)} in ${Math.round(right - left)}` });
    }
    if (texts.length && element.matches('h2 > span:first-child') && /^\d{2}$/.test(element.textContent.trim())
      && box.height > parseFloat(style.fontSize) * 2 * scale) {
      issues.push({ check: 'article-wrapped-number', target: label(element), detail: `${Math.round(box.height)}px high` });
    }
    if (element.localName === 'p' && style.textAlign === 'justify') {
      let run = '';
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const code = walker.currentNode.parentElement.closest('code');
        run += code && getComputedStyle(code).wordBreak === 'break-all' ? ' ' : walker.currentNode.nodeValue;
      }
      if (/[A-Za-z0-9_]{16,}/.test(run)) issues.push({ check: 'article-stretched', target: label(element), detail: 'justified paragraph with a long unbroken run' });
    }
    if (texts.length && style.display !== 'inline' && element.scrollWidth > element.clientWidth + 1 && element.clientWidth && !element.matches(scrollers)) {
      issues.push({ check: 'article-text-overflow', target: label(element), detail: `${element.scrollWidth} in ${element.clientWidth}` });
    }
  }
  return issues;
}

/** Runs in the page. Walks themes, colours and style choices, measuring each. */
export function sweepArticle(measureSource) {
  const measure = (0, eval)(`(${measureSource})`);
  const found = new Map();
  let cases = 0;
  const $ = (selector) => document.querySelector(selector);
  const all = (selector) => [...document.querySelectorAll(selector)];
  const set = (element, value, type = 'change') => {
    element.value = value;
    element.dispatchEvent(new Event(type, { bubbles: true }));
  };
  const dark = $('#btn-sim-dark');
  $('#wechat-canvas-card').style.transition = 'none';
  const check = (name) => {
    for (const mode of ['light', 'dark']) {
      cases += 1;
      for (const issue of measure()) {
        const key = `${issue.check}\t${issue.target}`;
        const entry = found.get(key) || { ...issue, places: [] };
        entry.places.push(`${name}/${mode}`);
        found.set(key, entry);
      }
      dark.click();
    }
  };
  const press = (selector) => $(selector).click();
  press('#toggle-header-card');
  press('#toggle-footer-card');
  const lineNumbers = () => {
    if (!$('#toggle-line-numbers').classList.contains('active')) press('#toggle-line-numbers');
  };

  for (const theme of all('[data-theme-id]')) {
    theme.click();
    lineNumbers();
    check(`theme=${theme.dataset.themeId}`);
  }
  press('[data-theme-id="elegant"]');
  lineNumbers();
  if (!$('#toggle-justify').classList.contains('active')) press('#toggle-justify');
  for (const swatch of all('[data-color-hex]')) {
    swatch.click();
    check(`color=${swatch.dataset.colorHex}`);
  }
  for (const hex of ['#FFFFFF', '#000000', '#FFFF00']) {
    set($('#input-custom-color'), hex, 'input');
    check(`color=${hex}`);
  }

  // The lightest swatch is the hardest case for every variant.
  press('[data-color-hex="#EC87A8"]');
  const level = $('#select-heading-level');
  const variant = $('#select-heading-variant');
  for (const { value } of [...level.options]) {
    set(level, value);
    for (const choice of [...variant.options].map((o) => o.value)) {
      set(variant, choice);
      check(`${value}=${choice}`);
    }
    set(variant, 'default');
  }
  for (const attr of ['table-style', 'callout-style', 'footer-style', 'image-style', 'quote-bg', 'link-color', 'hr-style']) {
    const buttons = all(`[data-${attr}]`);
    const before = buttons.find((b) => b.classList.contains('active'));
    for (const button of buttons) {
      button.click();
      check(`${attr}=${button.getAttribute(`data-${attr}`)}`);
    }
    before?.click();
  }
  press('#toggle-footnotes');
  check('footnotes=off');
  press('#toggle-footnotes');
  const code = $('#select-code-theme');
  const codeBefore = code.value;
  for (const { value } of [...code.options]) {
    set(code, value);
    check(`code=${value}`);
  }
  set(code, codeBefore);
  for (const select of all('[data-component-option]')) {
    const before = select.value;
    for (const { value } of [...select.options]) {
      if (value === before) continue;
      set(select, value);
      check(`${select.dataset.componentOption}=${value}`);
    }
    set(select, before);
  }

  // Long brand text at the largest scale.
  for (const id of ['input-header-tag', 'input-header-author', 'input-header-account', 'input-footer-title', 'input-footer-desc', 'input-footer-cta']) {
    set($(`#${id}`), '很长的品牌文字'.repeat(4) + 'averylongbrandnamewithoutspaces', 'input');
  }
  set($('#select-article-scale'), '150');
  for (const button of all('[data-footer-style]')) {
    button.click();
    check(`long-brand=${button.dataset.footerStyle}`);
  }
  set($('#select-article-scale'), '80');
  check('scale=80');
  return { cases, issues: [...found.values()] };
}
