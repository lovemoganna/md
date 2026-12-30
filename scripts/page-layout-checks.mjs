// Runs in headless Chrome for test/pageLayout.test.js. Each check returns a list of problems.
import '/src/style.css';
import '/src/preview.css';
import { paginateArticle, normalizePageConfig } from '/src/articlePages.js';
import { collectPageText } from '/src/pagePdf.js';
import { renderPageImage } from '/src/pageExport.js';
import { renderWeChatHtml, loadMathRenderer, loadCodeHighlighter } from '/src/wechatRenderer.js';
import { DEFAULT_STYLE_STATE, THEME_PRESETS, CALLOUT_STYLES } from '/src/themes.js';
import { scopePageCss } from '/src/articleSafety.js';
import { parseColor, contrastRatio } from '/src/articleContrast.js';

const config = normalizePageConfig({ preset: 'linkedin' });
const rep = (n, f) => Array.from({ length: n }, (_, i) => f(i + 1));
const mark = (prefix, i) => `${prefix}${String(i).padStart(3, '0')}x`;
const fence = (lang, body) => `\`\`\`${lang}\n${body}\n\`\`\``;

function article(md, style = {}) {
  const holder = document.createElement('div');
  holder.innerHTML = renderWeChatHtml(md, { ...DEFAULT_STYLE_STATE, fontSize: '16px', ...style }).html;
  return holder.firstElementChild;
}

function mounted(page, read) {
  const mount = document.createElement('div');
  mount.className = 'poster-export-mount article-page-mount';
  const copy = page.cloneNode(true);
  mount.append(copy);
  document.body.append(mount);
  try { return read(copy); } finally { mount.remove(); }
}

const bodyText = (page) => page.firstElementChild.textContent;

function check(pages, prefix, count, cfg = config) {
  const problems = [];
  if (count && pages.length < 2) problems.push(`${prefix}: content was not split`);
  if (pages.some((page) => page.querySelector('[data-page-scaled]'))) problems.push(`${prefix}: content was scaled down`);
  const limit = cfg.height - cfg.margin * 2 - 28;
  const all = pages.map(bodyText).join('');
  for (let i = 1; i <= count; i++) {
    const seen = all.split(mark(prefix, i)).length - 1;
    if (seen !== 1) problems.push(`${mark(prefix, i)} appears ${seen} times`);
  }
  pages.forEach((page, i) => mounted(page, (copy) => {
    const height = copy.firstElementChild.getBoundingClientRect().height;
    if (height > limit + 1) problems.push(`page ${i + 1} is ${height}px tall`);
  }));
  return problems.slice(0, 5);
}

const paginate = (md, style, cfg = config) => paginateArticle(article(md, style), cfg).pages;

function picture(width, height, color = '#ff00ff') {
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const context = canvas.getContext('2d');
  context.fillStyle = color;
  context.fillRect(0, 0, width, height);
  return canvas.toDataURL();
}

async function loaded(root) {
  await Promise.all([...root.querySelectorAll('img')].map((image) => image.decode()));
  return root;
}

const checks = {
  textLines() {
    const md = `# 标题\n\n${'这一段文字足够长，会折成好几行。'.repeat(20)}**加粗**结尾\n\n${'English words wrap here. '.repeat(20)}`;
    const [page] = paginate(md, { fontSize: '18px' });
    return mounted(page, (copy) => {
      const runs = collectPageText(copy);
      const problems = [];
      const paragraph = copy.querySelector('p');
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      const tops = new Set([...range.getClientRects()].filter((r) => r.width > 100).map((r) => Math.round(r.top / 10)));
      const box = paragraph.getBoundingClientRect();
      const origin = copy.getBoundingClientRect();
      const inside = runs.filter((run) => run.y > box.top - origin.top && run.y < box.bottom - origin.top);
      if (inside.length < 4 || Math.abs(inside.length - tops.size) > 1) problems.push(`${inside.length} runs for ${tops.size} lines`);
      if (inside.map((run) => run.text).join('') !== paragraph.textContent) problems.push('runs differ from the paragraph');
      if (inside.some((run) => run.size !== 18)) problems.push('font size does not follow the style');
      for (const run of runs) if (run.x < 0 || run.x + run.width > config.width + 0.5) problems.push(`run leaves the page: ${run.text}`);
      return problems;
    });
  },

  longCode() {
    const code = rep(30, (i) => `result_${i} = fetch_records(user_id=user.id, start_date=start, end_date=end, include_archived=True, order_by="created_at", limit=100)  # ${mark('L', i)}`).join('\n');
    return check(paginate(`# 代码\n\n${fence('python', code)}\n\n${mark('L', 31)}`), 'L', 31);
  },

  wrappedCode() {
    const text = rep(30, (i) => `${'这是一段会自动折行的提示词文本，'.repeat(10)}${mark('W', i)}`).join('\n');
    const single = rep(900, (i) => mark('S', i)).join(' ');
    const python = rep(40, (i) => `v${i} = "${'abcdefghij'.repeat(14)}"  # ${mark('P', i)}`).join('\n');
    return [
      ...check(paginate(fence('text', text)), 'W', 30),
      ...check(paginate(fence('text', single)), 'S', 900),
      ...check(paginate(fence('python', python), { codeWordWrap: 'wrap' }), 'P', 40),
      ...check(paginate(fence('python', python), { codeWordWrap: 'nowrap' }), 'P', 40),
    ];
  },

  tallContainers() {
    const rows = (prefix) => rep(60, (i) => `${mark(prefix, i)} 内容`);
    const quoted = (prefix) => rows(prefix).map((row) => `> ${row}`).join('\n>\n');
    return [
      ...check(paginate(quoted('Q')), 'Q', 60),
      ...check(paginate(`> ${rows('N').join(' 长引用内容'.repeat(12))}`), 'N', 60),
      ...check(paginate(`> > ${quoted('D').replaceAll('\n>', '\n> >')}`), 'D', 60),
      ...CALLOUT_STYLES.flatMap(({ id }) => check(paginate(`> [!NOTE] 提示\n>\n${quoted('C')}`, { calloutStyle: id }), 'C', 60)),
      ...check(paginate(`<details open><summary>展开</summary>\n\n${rows('O').join('\n\n')}\n\n</details>`), 'O', 60),
      ...check(paginate(`- ${rows('I').join(' 列表项内容'.repeat(12))}\n- 末项`), 'I', 60),
      ...check(paginate(`| 甲 | 乙 |\n| --- | --- |\n| ${rows('T').join(' 单元格内容'.repeat(20))} | 短 |`), 'T', 60),
      ...check(paginate(`<div>${rows('H').join('<br>')}</div>`), 'H', 60),
    ];
  },

  lineNumbers() {
    const pages = paginate(fence('python', rep(100, (i) => `    v${i} = ${i}`).join('\n')), { codeLineNumbers: true });
    const numbers = pages.flatMap((page) => [...page.querySelectorAll('[data-code-line-number]')].map((node) => node.textContent));
    const problems = check(pages, '', 0);
    if (numbers.join() !== rep(100, String).join()) problems.push(`line numbers: ${numbers.slice(0, 20).join()}`);
    return problems;
  },

  headings() {
    const long = rep(400, (i) => mark('A', i)).join(' ');
    const list = rep(80, (i) => `${i}. 项${i}`).join('\n');
    const medium = rep(18, (i) => `- 项${i}`).join('\n');
    const filler = rep(22, (i) => `填充${i}`).join('\n\n');
    const problems = [];
    for (const md of [`## 标题\n\n${long}`, `${filler}\n\n## 标题\n\n${list}`, `${filler}\n\n## 标题\n\n### 小节\n\n${medium}`]) {
      paginate(md).forEach((page, i) => {
        if (/^H[1-6]$/.test(page.firstElementChild.lastElementChild?.tagName)) problems.push(`page ${i + 1} ends with a heading`);
      });
    }
    return problems;
  },

  wideContent() {
    const cols = rep(14, (i) => `column_header_${i}`);
    const md = `| ${cols.join(' | ')} |\n| ${cols.map(() => '---').join(' | ')} |\n| ${cols.map((c, i) => `value_${i}_abcdefgh`).join(' | ')} |\n\n$$\n${rep(40, (i) => `x_{${i}}`).join(' + ')} = 0\n$$`;
    return mounted(paginate(md)[0], (copy) => {
      const right = copy.firstElementChild.getBoundingClientRect().right;
      const problems = [];
      if (!copy.querySelector('.article-math svg')) problems.push('no formula');
      for (const node of copy.querySelectorAll('th, td, .article-math svg')) {
        if (node.getBoundingClientRect().right > right + 1) problems.push(`${node.localName} is cut off`);
      }
      return problems;
    });
  },

  async tallImage() {
    const root = await loaded(article(`![高图](${picture(300, 3000)})`));
    return check(paginateArticle(root, config).pages, '', 0);
  },

  smallPage() {
    const small = normalizePageConfig({ preset: 'custom', width: 320, height: 320, margin: 24 });
    const md = `# 小页\n\n${rep(60, (i) => mark('M', i)).join(' 内容 ')}\n\n> ${rep(20, (i) => mark('M', i + 60)).join('\n>\n> ')}`;
    return check(paginate(md, {}, small), 'M', 80, small);
  },

  darkThemes() {
    const md = '# 一级\n\n## 二级\n\n### 三级\n\n正文 **加粗** *斜体* `代码` [链接](https://example.com) ==高亮==\n\n- 列表\n\n> 引用\n\n> [!TIP] 提示\n>\n> 提示内容\n\n| 表头 | 乙 |\n| --- | --- |\n| 格 | 丁 |\n\n<details open><summary>展开</summary>\n\n折叠\n\n</details>';
    const problems = [];
    for (const theme of THEME_PRESETS) {
      const root = article(md, { ...theme.defaults, themeId: theme.id, enableHeaderCard: true, enableFooterCard: true });
      const { pages } = paginateArticle(root, { ...config, background: '#191919' }, { dark: true });
      for (const page of pages) mounted(page, (copy) => {
        const walker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const parent = walker.currentNode.parentElement;
          if (!walker.currentNode.nodeValue.trim() || parent.closest('[aria-hidden="true"]')) continue;
          const layers = [];
          for (let node = parent; node; node = node.parentElement) {
            const style = getComputedStyle(node);
            if (style.backgroundImage !== 'none') { layers.length = 0; layers.push(null); break; }
            const color = parseColor(style.backgroundColor);
            if (color?.[3]) layers.push(color);
            if (color?.[3] === 1 || node === copy) break;
          }
          if (layers[0] === null) continue;
          const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]));
          const under = layers.reverse().reduce((base, layer) => over(layer, base), [25, 25, 25]);
          const ratio = contrastRatio(over(parseColor(getComputedStyle(parent).color), under), under);
          if (ratio < 4.5) problems.push(`${theme.id} ${parent.localName} "${walker.currentNode.nodeValue.trim().slice(0, 8)}" ${ratio.toFixed(2)}`);
        }
      });
    }
    return [...new Set(problems)];
  },

  customCss() {
    const tag = document.createElement('style');
    tag.textContent = scopePageCss('#wechat-article-root p { color: rgb(200, 0, 0) !important; font-size: 40px !important; }');
    document.head.append(tag);
    try {
      const md = rep(20, (i) => mark('K', i)).join('\n\n');
      const { pages } = paginateArticle(article(md), config, { customCss: true });
      const problems = check(pages, 'K', 20);
      mounted(pages[0], (copy) => {
        const style = getComputedStyle(copy.querySelector('p'));
        if (style.color !== 'rgb(200, 0, 0)' || style.fontSize !== '40px') problems.push(`${style.color} ${style.fontSize}`);
      });
      return problems;
    } finally {
      tag.remove();
    }
  },

  async hdExport() {
    const root = await loaded(article(`# 高清\n\n![图](${picture(240, 160)})`));
    const [page] = paginateArticle(root, config).pages;
    const measure = async (resolution) => {
      const out = await renderPageImage(page, { ...config, resolution, format: 'png' });
      const bitmap = await createImageBitmap(out.blob);
      const canvas = Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height });
      const context = canvas.getContext('2d');
      context.drawImage(bitmap, 0, 0);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      let count = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] > 200 && data[i + 1] < 60 && data[i + 2] > 200) count++;
      return { width: out.width, count, texts: JSON.stringify(out.texts) };
    };
    const standard = await measure('standard');
    const hd = await measure('hd');
    const problems = [];
    if (hd.width !== 2160) problems.push(`hd width ${hd.width}`);
    if (Math.abs(hd.count / standard.count - 4) > 0.1) problems.push(`image area ratio ${hd.count / standard.count}`);
    if (hd.texts !== standard.texts) problems.push('text layer moved in hd');
    return problems;
  },
};

window.runPageChecks = async () => {
  await Promise.all([loadMathRenderer(), loadCodeHighlighter()]);
  const results = {};
  for (const [name, run] of Object.entries(checks)) {
    try { results[name] = await run(); } catch (error) { results[name] = [String(error.stack || error)]; }
  }
  return results;
};
