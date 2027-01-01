// Runs in headless Chrome for test/pageLayout.test.js. Each check returns a list of problems.
import '/src/style.css';
import '/src/preview.css';
import { paginateArticle, paginateLoadedArticle, pageOverflow, normalizePageConfig } from '/src/articlePages.js';
import { collectPageText } from '/src/pagePdf.js';
import { waitLimits } from '/src/imageWait.js';
import { holdLocalImages, resolveLocalImages, storeImage, waitForImages } from '/src/localImages.js';
import { renderPageImage, renderPages } from '/src/pageExport.js';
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

/** Photos stored the way the editor stores uploads: a path that is later swapped for a blob. */
async function storedPhotos(count, width = 1600, height = 1200) {
  return Promise.all(rep(count, async (i) => {
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    const context = canvas.getContext('2d');
    context.fillStyle = `hsl(${i * 50} 70% 50%)`;
    context.fillRect(0, 0, width, height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
    return URL.createObjectURL(blob);
  }));
}

async function storedArticle(urls, write) {
  const root = article(write(urls.map((_, i) => `./assets/photo-${i}.jpg`)));
  const holder = document.createElement('div');
  holder.hidden = true;
  holder.append(root);
  document.body.append(holder);
  await Promise.all([...root.querySelectorAll('img')].map((image) => new Promise((resolve) => {
    if (image.complete) resolve();
    image.onload = image.onerror = resolve;
  })));
  await Promise.all([...root.querySelectorAll('img')].map((image, i) => new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = () => reject(new Error('photo did not load'));
    image.src = urls[i];
  })));
  return root;
}

/** Measure pages once their images are in, and report lost images or overflow. */
async function checkPhotos(pages, count, label) {
  const problems = [];
  let seen = 0;
  for (const [i, page] of pages.entries()) {
    const mount = document.createElement('div');
    mount.className = 'poster-export-mount article-page-mount';
    const copy = page.cloneNode(true);
    mount.append(copy);
    document.body.append(mount);
    await loaded(copy);
    seen += [...copy.querySelectorAll('img')].filter((image) => image.getBoundingClientRect().height > 100).length;
    if (pageOverflow(copy, config) > 1) problems.push(`${label}: page ${i + 1} overflows by ${Math.round(pageOverflow(copy, config))}px`);
    if (copy.querySelector('[data-page-scaled]')) problems.push(`${label}: page ${i + 1} was scaled down`);
    if (copy.querySelector('[data-page-image]')) problems.push(`${label}: measuring mark left behind`);
    mount.remove();
  }
  if (seen !== count) problems.push(`${label}: ${seen} of ${count} images`);
  if (pages.length < count / 2) problems.push(`${label}: only ${pages.length} pages`);
  return problems;
}

/**
 * Some browsers give a cloned image its size only later. Imitate that in every
 * browser: a clone shows an empty pixel until someone waits for it.
 */
async function withLateClones(run) {
  const empty = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  const { cloneNode } = Node.prototype;
  const { cloneContents } = Range.prototype;
  const { decode } = HTMLImageElement.prototype;
  const hold = (copy) => {
    const images = copy.localName === 'img' ? [copy] : [...(copy.querySelectorAll?.('img') || [])];
    for (const image of images) {
      if (image.hasAttribute('data-late')) continue;
      // Changing src on the clone would keep the old picture for a while.
      const late = document.createElement('img');
      for (const { name, value } of image.attributes) if (name !== 'src') late.setAttribute(name, value);
      late.setAttribute('data-late', image.getAttribute('src'));
      late.setAttribute('src', empty);
      if (image === copy) return late;
      image.replaceWith(late);
    }
    return copy;
  };
  const release = (image) => {
    if (!image.hasAttribute('data-late')) return;
    image.setAttribute('src', image.getAttribute('data-late'));
    image.removeAttribute('data-late');
  };
  Node.prototype.cloneNode = function lateClone(deep) { return hold(cloneNode.call(this, deep)); };
  Range.prototype.cloneContents = function lateContents() { return hold(cloneContents.call(this)); };
  HTMLImageElement.prototype.decode = function lateDecode() {
    release(this);
    return decode.call(this);
  };
  try {
    const result = await run();
    result.pages.forEach((page) => page.querySelectorAll('img').forEach(release));
    return result;
  } finally {
    Node.prototype.cloneNode = cloneNode;
    Range.prototype.cloneContents = cloneContents;
    HTMLImageElement.prototype.decode = decode;
  }
}

const site = `http://127.0.0.1:${new URLSearchParams(location.search).get('site')}`;

async function magenta(blob) {
  const bitmap = await createImageBitmap(blob);
  const canvas = Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height });
  const context = canvas.getContext('2d');
  context.drawImage(bitmap, 0, 0);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  let count = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i] > 200 && data[i + 1] < 60 && data[i + 2] > 200) count++;
  return count;
}

const checks = {
  async remoteImages() {
    const root = article(`![开放](${site}/open/one.svg)\n\n![受限](${site}/closed/two.svg)`);
    document.body.append(root);
    await loaded(root);
    const png = { ...config, format: 'png' };
    const { pages } = await paginateLoadedArticle(root, png);
    root.remove();
    const rendered = await renderPages(pages, png);
    const missing = rendered.flatMap((page) => page.missing).map((item) => item.alt);
    const problems = [];
    if (missing.join() !== '受限') problems.push(`missing: ${missing.join()}`);
    let drawn = 0;
    for (const page of rendered) drawn += await magenta(page.blob);
    if (drawn < 100000 || drawn > 140000) problems.push(`${drawn} pixels of the readable image`);
    return problems;
  },

  async silentImages() {
    const saved = { ...waitLimits };
    waitLimits.image = 1500;
    const problems = [];
    const within = (work, label) => Promise.race([work, new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} hung`)), 15000))]);
    const named = (rendered) => rendered.flatMap((page) => page.missing).map((item) => item.alt).join();
    try {
      const md = `![silent](${site}/hang/a.svg)\n\n![open](${site}/open/b.svg)`;
      const root = article(md);
      document.body.append(root);
      await within(Promise.all([waitForImages(root), waitForImages(root)]), 'waiting');
      if (root.querySelectorAll('img').length !== 1 || !root.querySelector('.article-image-missing')) problems.push('the silent image was not given up');
      const { pages } = await within(paginateLoadedArticle(root, config), 'layout');
      root.remove();
      if (named(await within(renderPages(pages, config), 'export')) !== 'silent') problems.push('the silent image was not reported');

      // The same address is not waited for again right away.
      const again = article(`![silent](${site}/hang/a.svg)`);
      waitLimits.image = 60000;
      await within(waitForImages(again), 'waiting again');
      waitLimits.image = 1500;

      // A good picture queued behind six silent ones still arrives.
      const queued = article([...rep(6, (i) => `![q${i}](${site}/hang/q${i}.svg)`), `![queued](${site}/open/q.svg)`].join('\n\n'));
      document.body.append(queued);
      waitLimits.image = 3000;
      await within(waitForImages(queued), 'queued waiting');
      waitLimits.image = 1500;
      if (!queued.querySelector('img[alt="queued"]')?.naturalWidth) problems.push('a picture queued behind silent ones was given up');
      queued.remove();

      const direct = (await within(paginateLoadedArticle(article(`![direct](${site}/hang/c.svg)`), config), 'direct layout')).pages;
      if (named(await within(renderPages(direct, config), 'direct export')) !== 'direct') problems.push('an image silent during layout was not reported');

      const later = article(`![later](${site}/stall/d.svg)`);
      await loaded(later);
      const [page] = paginate('text');
      page.firstElementChild.append(...later.childNodes);
      if (named(await within(renderPages([page], config), 'stalled export')) !== 'later') problems.push('a stalled read was not reported');
    } finally {
      Object.assign(waitLimits, saved);
    }
    return problems;
  },

  async lateFonts() {
    const bytes = await (await fetch('/src/fonts/NotoSansSC-Regular.ttf')).arrayBuffer();
    const css = document.createElement('style');
    const md = rep(60, (i) => `${mark('F', i)} 段落`).join('\n\n');
    const small = { ...config, preset: 'custom', width: 480, height: 640, margin: 40 };
    const lay = () => paginate(md, {}, small);
    let round = 0;
    const arrive = async () => {
      const face = new FontFace(`Late${++round}`, bytes);
      await face.loaded;
      css.textContent = `.article-page-body::before { content: ""; display: block; height: ${round * 60}px; }`;
      document.head.append(css);
      document.fonts.add(face);
    };
    const problems = [];
    try {
      let pages = lay();
      await arrive();
      let again = 0;
      const rendered = await renderPages(pages, small, { relayout: () => { again++; return lay(); } });
      if (again !== 1) problems.push(`laid out again ${again} times`);
      const text = rendered.flatMap((page) => page.texts).map((run) => run.text).join(' ');
      if (!text.includes(mark('F', 60))) problems.push('text was lost');
      // Fonts that keep arriving end in a slightly smaller page.
      pages = lay();
      await arrive();
      again = 0;
      await renderPages(pages.slice(0, 1), small, { relayout: async () => { again++; const next = lay(); await arrive(); return next.slice(0, 1); } });
      if (again !== 2) problems.push(`gave up after ${again} layouts`);
      // Growth that no font explains is still refused.
      pages = lay();
      css.textContent = `.article-page-body::before { content: ""; display: block; height: ${round * 60 + 60}px; }`;
      await renderPages(pages, small, { relayout: lay }).then(() => problems.push('overflow was exported'), () => {});
    } finally {
      css.remove();
    }
    return problems;
  },

  tallRows() {
    const lines = (prefix, n) => rep(n, (i) => `${mark(prefix, i)} 单元格内容`).join('<br>');
    const table = (prefix, n, column) => `# 表\n\n| 甲 | 乙 | 丙 |\n| --- | --- | --- |\n| 短 | 短 | 短 |\n| ${[0, 1, 2].map((c) => (c === column ? lines(prefix, n) : '短')).join(' | ')} |\n| 短 | 短 | 短 |`;
    const first = paginate(table('R', 120, 1));
    // How tall running text gets depends on the installed fonts, so add more
    // until it is sure to need several pages.
    let count = 400;
    let prose;
    for (;;) {
      prose = paginate(`| 甲 | 乙 |\n| --- | --- |\n| ${rep(count, (i) => mark('X', i)).join(' 没有换行的说明 running text ')} | 短 |`);
      if (prose.length >= 3 || count >= 6400 || prose.some((page) => page.querySelector('[data-page-scaled]'))) break;
      count *= 2;
    }
    return [
      ...(bodyText(first[0]).includes(mark('R', 1)) ? [] : ['a tall row left the first page empty']),
      ...check(first, 'R', 120),
      ...check(paginate(table('U', 260, 0)), 'U', 260),
      ...check(paginate(table('V', 200, 2)), 'V', 200),
      ...check(prose, 'X', count),
    ];
  },

  leftoverTable() {
    const line = 'This year the household checks spending by quarter, including rent, utilities, commuting, insurance, textbooks, and a checkup.';
    const intro = Array.from({ length: 8 }, () => line).join('\n\n');
    const md = `# Annual spending\n\n${intro}\n\n| Year | Item | Amount |\n| --- | --- | --- |\n| 2023 | Rent | 24000 |\n| 2023 | Utilities | 1800 |\n| 2023 | Commuting | 960 |\n| 2024 | Rent | 25200 |\n| 2024 | Utilities | 1920 |\n| 2024 | Commuting | 1080 |\n| 2024 | Insurance | 3600 |\n| 2024 | Textbooks | 800 |\n| 2025 | Rent | 26400 |\n| 2025 | Utilities | 2040 |\n| 2025 | Commuting | 1200 |\n| 2025 | Insurance | 3840 |\n| 2025 | Textbooks | 900 |\n| 2025 | Checkup | 1500 |\n\nAfter the check, the English side ends.`;
    const pages = paginate(md);
    const problems = check(pages, '', 0);
    const first = pages.find((page) => bodyText(page).includes('Annual spending'));
    const rows = first ? [...first.querySelectorAll('tbody tr')] : [];
    const leftover = first ? mounted(first, (copy) => {
      const limit = config.height - config.margin * 2 - 28;
      return limit - copy.firstElementChild.getBoundingClientRect().height;
    }) : Infinity;
    if (!first) problems.push('the English heading left the first page');
    if (!rows.length) problems.push('the table jumped wholly off the page that still had room');
    if (rows.length && rows[0].cells[0].textContent.trim() !== '2023') problems.push('the continued table did not start from the Year row');
    if (rows.length >= 14) problems.push('the table did not continue onto the next page');
    if (leftover > 180) problems.push(`the English page still left ${Math.round(leftover)}px unused`);
    const chinese = paginate(`# 年度开支\n\n${Array.from({ length: 8 }, () => '这一年的开支按季度核对，房租、水电、通勤、保险、教材和体检都要记下来。').join('\n\n')}\n\n| 年份 | 项目 | 金额 |\n| --- | --- | --- |\n| 2023 | 房租 | 24000 |\n| 2023 | 水电 | 1800 |\n| 2023 | 通勤 | 960 |\n| 2024 | 房租 | 25200 |\n| 2024 | 水电 | 1920 |\n| 2024 | 通勤 | 1080 |\n| 2024 | 保险 | 3600 |\n| 2024 | 教材 | 800 |\n| 2025 | 房租 | 26400 |\n| 2025 | 水电 | 2040 |\n| 2025 | 通勤 | 1200 |\n| 2025 | 保险 | 3840 |\n| 2025 | 教材 | 900 |\n| 2025 | 体检 | 1500 |\n\n核对之后，中文这一侧结束。`);
    if (chinese.length !== 1) problems.push(`the Chinese page split into ${chinese.length} pages`);
    if (![...chinese[0].querySelectorAll('tbody tr')].length) problems.push('the Chinese table left its page');
    pages.forEach((page, i) => mounted(page, (copy) => {
      const limit = config.height - config.margin * 2 - 28;
      if (copy.firstElementChild.getBoundingClientRect().height > limit + 1) problems.push(`English page ${i + 1} overflowed`);
      if (copy.querySelector('[data-page-scaled]')) problems.push(`English page ${i + 1} was scaled`);
    }));
    return problems.slice(0, 6);
  },

  cellFormulas() {
    const sum = (n) => `$${rep(n, (i) => `b_{${i}}`).join('+')}$`;
    const problems = [];
    const cases = [
      `| 公式 | 值 |\n| --- | --- |\n| ${sum(40)} | 标记 |`,
      `| 名称 | 公式 | 说明 |\n| --- | --- | --- |\n| 求和 | 前文 ${sum(60)} 后文 | ${'较长的说明文字'.repeat(6)} |`,
      `| ${sum(50)} | 乙 |\n| --- | --- |\n| 甲 | $x^2$ |`,
      `| 甲 | 乙 |\n| --- | --- |\n${rep(50, (i) => `| ${i === 45 ? sum(50) : '短'} | 行${i} |`).join('\n')}`,
    ];
    for (const tableLayout of ['auto', 'fixed']) {
      cases.forEach((md, i) => paginate(md, { tableLayout }).forEach((page) => mounted(page, (copy) => {
        const right = copy.firstElementChild.getBoundingClientRect().right;
        const formulas = copy.querySelectorAll('td svg, th svg');
        if (!formulas.length && i < 3) problems.push(`case ${i}: no formula`);
        for (const formula of formulas) {
          const box = formula.getBoundingClientRect();
          const cell = formula.closest('td, th').getBoundingClientRect();
          if (box.width < 5 || box.right > cell.right + 1 || box.left < cell.left - 1 || cell.right > right + 1) {
            problems.push(`${tableLayout} case ${i}: formula ${Math.round(box.left)}-${Math.round(box.right)} in cell ${Math.round(cell.left)}-${Math.round(cell.right)}`);
          }
        }
      })));
    }
    return problems;
  },

  textMarkers() {
    const md = `# 大标题\n\n## 小标题\n\n3. 第三\n4. 第四\n\n   续段\n\n- 圆点\n\n| 甲 | 乙 |\n| --- | --- |\n| 丙 | 丁 |`;
    const runs = mounted(paginate(md)[0], (copy) => collectPageText(copy));
    const problems = [];
    const find = (text) => runs.find((run) => run.text === text);
    for (const [text, tag] of [['大标题', 'H1'], ['小标题', 'H2'], ['甲', 'TH'], ['丁', 'TD'], ['3. 第三', undefined], ['4. 第四', undefined], ['续段', undefined], ['圆点', undefined]]) {
      const run = find(text);
      if (!run) problems.push(`no run "${text}" in ${runs.map((item) => item.text).join('|')}`);
      else if (run.tag !== tag) problems.push(`${text} tagged ${run.tag}`);
    }
    const long = paginate(rep(80, (i) => `${i}. 项${i}`).join('\n')).flatMap((page) => mounted(page, (copy) => collectPageText(copy)));
    if (!long.some((run) => run.text === '80. 项80')) problems.push('numbering broke across pages');
    return problems;
  },

  async heldImages() {
    const blob = await (await fetch(picture(200, 100))).blob();
    const saved = await storeImage(new File([blob], 'held.png', { type: 'image/png' }));
    const root = article(`![图](${saved.path})\n\n![缺](./assets/gone.png)`);
    holdLocalImages(root);
    const problems = [];
    if (root.querySelector('img[src]')) problems.push('a stored path was left in src');
    document.body.append(root);
    const [missing] = await Promise.all([resolveLocalImages(root), resolveLocalImages(root)]);
    await waitForImages(root);
    if (missing.join() !== './assets/gone.png') problems.push(`missing: ${missing.join()}`);
    if (root.querySelectorAll('img').length !== 1 || !root.querySelector('img')?.naturalWidth) problems.push('held image was lost');
    root.remove();
    return problems;
  },

  async concurrentLookups() {
    const blob = await (await fetch(picture(800, 600))).blob();
    const saved = await Promise.all(rep(4, (i) => storeImage(new File([blob], `lookup-${i}.png`, { type: 'image/png' }))));
    const root = article(saved.map(({ path }) => `![图](${path})`).join('\n\n'));
    document.body.append(root);
    const job = async () => { await resolveLocalImages(root); await waitForImages(root); };
    await Promise.all([job(), job(), job()]);
    const kept = root.querySelectorAll('img').length;
    root.remove();
    return kept === 4 ? [] : [`${kept} of 4 stored images kept`];
  },

  async manyImages() {
    const urls = await storedPhotos(6);
    const problems = [];
    const shapes = {
      figures: (paths) => `# 照片\n\n${paths.map((path, i) => `第${i + 1}段\n\n![照片](${path})`).join('\n\n')}\n\n结尾`,
      quote: (paths) => paths.map((path, i) => `> 第${i + 1}段\n>\n> ![照片](${path})`).join('\n>\n'),
      list: (paths) => paths.map((path, i) => `- 第${i + 1}段\n\n  ![照片](${path})`).join('\n\n'),
      table: (paths) => `| 图 | 说明 |\n| --- | --- |\n${paths.map((path, i) => `| ![照片](${path}) | 第${i + 1}段 |`).join('\n')}`,
      inline: (paths) => paths.map((path, i) => `第${i + 1}段 ![照片](${path})`).join(' '),
    };
    for (const [label, write] of Object.entries(shapes)) {
      const root = await storedArticle(urls, write);
      for (const round of [1, 2, 3]) {
        const lay = () => paginateLoadedArticle(root, config);
        const { pages } = round === 3 ? await withLateClones(lay) : await lay();
        problems.push(...await checkPhotos(pages, urls.length, `${label} #${round}`));
      }
      root.parentElement.remove();
    }
    urls.forEach((url) => URL.revokeObjectURL(url));
    return problems.slice(0, 8);
  },

  async overflowGuard() {
    const urls = await storedPhotos(2);
    const root = await storedArticle(urls, (paths) => paths.map((path) => `![照片](${path})`).join('\n\n'));
    const { pages } = await paginateLoadedArticle(root, config);
    root.parentElement.remove();
    if (pages.length < 2) return ['photos were not split'];
    pages[0].firstElementChild.append(...pages[1].firstElementChild.childNodes);
    try {
      await renderPageImage(pages[0], config);
      return ['an overflowing page was exported'];
    } catch (error) {
      return /超出页面/.test(error.message) ? [] : [error.message];
    } finally {
      urls.forEach((url) => URL.revokeObjectURL(url));
    }
  },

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
    return check((await paginateLoadedArticle(root, config)).pages, '', 0);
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
    const [page] = (await paginateLoadedArticle(root, config)).pages;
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

fetch('/__results', { method: 'POST', body: JSON.stringify(await window.runPageChecks()) });
