// Runs inside the editor for test/pageLayout.test.js and plays slides the way a person does.
import { layOutSlides, slideOfAnchor } from '/src/slideLayout.js';
import { slideSheet } from '/src/slideDeck.js';
import { pageContentHeight, pageOverflow, paginateLoadedArticle, settleImages } from '/src/articlePages.js';
import { renderWeChatHtml, loadMathRenderer, loadCodeHighlighter } from '/src/wechatRenderer.js';
import { DEFAULT_STYLE_STATE } from '/src/themes.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const $ = (id) => document.getElementById(id);
const rep = (n, f) => Array.from({ length: n }, (_, i) => f(i + 1));
const mark = (prefix, i) => `${prefix}${String(i).padStart(3, '0')}x`;
const fence = (lang, body) => `\`\`\`${lang}\n${body}\n\`\`\``;

async function until(read, what, timeout = 20000) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}. Toast: ${$('toast-root')?.textContent}`);
    await sleep(40);
  }
}

function picture(width, height) {
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const context = canvas.getContext('2d');
  context.fillStyle = '#2d6455';
  context.fillRect(0, 0, width, height);
  return canvas.toDataURL();
}

function article(md, style = {}) {
  const holder = document.createElement('div');
  holder.innerHTML = renderWeChatHtml(md, { ...DEFAULT_STYLE_STATE, fontSize: '16px', ...style }).html;
  return holder.firstElementChild;
}

const sheet = slideSheet({ size: 'standard' });

/** Every slide fits its sheet and every mark appears once. */
async function check({ slides, config }, prefix, count) {
  const problems = [];
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-12000px;top:0;';
  host.append(...slides.map(({ page }) => page));
  document.body.append(host);
  await settleImages(host);
  const all = host.textContent;
  for (let i = 1; i <= count; i++) {
    const seen = all.split(mark(prefix, i)).length - 1;
    if (seen !== 1) problems.push(`${mark(prefix, i)} appears ${seen} times`);
  }
  slides.forEach(({ page }, i) => {
    if (pageOverflow(page, config) > 2) problems.push(`slide ${i + 1} overflows by ${Math.round(pageOverflow(page, config))}px`);
    const box = page.getBoundingClientRect();
    for (const node of page.querySelectorAll('img, table, pre, [role="math"] svg')) {
      const inner = node.getBoundingClientRect();
      if (inner.right > box.right + 1 || inner.bottom > box.bottom + 1) problems.push(`slide ${i + 1}: ${node.localName} leaves the sheet`);
    }
  });
  host.remove();
  return problems.slice(0, 5);
}

function write(text) {
  const input = $('md-editor-input');
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
const press = (key, extra = {}) => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra }));
const counter = () => $('slide-count').textContent;
const settled = () => until(() => $('slide-frame').firstElementChild && !$('slideshow').hasAttribute('aria-busy'), 'slides');
async function start(text) {
  write(text);
  $('btn-slideshow').focus();
  $('btn-slideshow').click();
  await settled();
}
function choose(id, value) {
  $(id).value = value;
  $(id).dispatchEvent(new Event('change', { bubbles: true }));
}
const DECK = '# 开场\n\n引言\n\n## 甲\n\n甲的正文\n\n## 乙\n\n乙的正文\n\n## 丙\n\n丙的正文';

const checks = {
  async longText() {
    const deck = await layOutSlides(article(`## 长文\n\n${rep(60, (i) => `${mark('L', i)} 一段用来填满幻灯片的正文。`).join(' ')}`), sheet);
    return [...(deck.slides.length > 1 ? [] : ['long text was not split']), ...await check(deck, 'L', 60)];
  },
  async lists() {
    const deck = await layOutSlides(article(`## 列表\n\n${rep(30, (i) => `${i}. ${mark('I', i)} 条目`).join('\n')}`), sheet);
    return check(deck, 'I', 30);
  },
  async code() {
    const deck = await layOutSlides(article(`## 代码\n\n${fence('js', rep(50, (i) => `const ${mark('C', i)} = "${'long'.repeat(i % 5 ? 2 : 60)}";`).join('\n'))}`), sheet);
    return check(deck, 'C', 50);
  },
  async tables() {
    const long = `| 名称 | 说明 |\n| --- | --- |\n${rep(30, (i) => `| ${mark('T', i)} | 说明文字 |`).join('\n')}`;
    const wide = `| ${rep(12, (i) => `column_${i}`).join(' | ')} |\n|${' --- |'.repeat(12)}\n| ${rep(12, (i) => `value_number_${i}`).join(' | ')} |`;
    return check(await layOutSlides(article(`## 表\n\n${long}\n\n## 宽表\n\n${wide}`), sheet), 'T', 30);
  },
  async formulas() {
    const wide = rep(40, (i) => `x_{${i}}`).join(' + ');
    const tall = `\\begin{aligned}${rep(30, (i) => `a_{${i}} &= b`).join(' \\\\ ')}\\end{aligned}`;
    const deck = await layOutSlides(article(`## 公式\n\n行内 $E=mc^2$\n\n$$\n${wide}\n$$\n\n## 高公式\n\n$$\n${tall}\n$$`), sheet);
    const found = deck.slides.reduce((sum, { page }) => sum + page.querySelectorAll('[role="math"] svg').length, 0);
    return [...(found === 3 ? [] : [`${found} formulas`]), ...await check(deck, 'F', 0)];
  },
  async images() {
    const deck = await layOutSlides(article(`## 竖图\n\n![竖图](${picture(600, 1600)})\n\n## 横图\n\n![横图](${picture(2400, 900)})`), sheet);
    const problems = await check(deck, 'P', 0);
    if (deck.slides.length !== 2) problems.push(`${deck.slides.length} slides: a picture left its heading`);
    return problems;
  },
  async pictureThenText() {
    const problems = [];
    const tallest = async ({ slides }) => {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:-12000px;top:0;';
      host.append(...slides.map(({ page }) => page));
      document.body.append(host);
      await settleImages(host);
      const sizes = [...host.querySelectorAll('img')].map((image) => {
        const frame = image.closest('[data-slide-shrunk]');
        return image.getBoundingClientRect().height / (frame ? new DOMMatrix(frame.firstElementChild.style.transform).a : 1);
      });
      host.remove();
      return sizes;
    };
    const line = '进入后台后，左侧菜单可以看到全部功能入口。';
    for (const [width, height] of [[1440, 900], [900, 1600]]) {
      const shot = `![后台](${picture(width, height)})`;
      for (const top of ['## 后台首页\n\n', '']) {
        const [alone] = await tallest(await layOutSlides(article(`${top}${shot}`), sheet));
        const deck = await layOutSlides(article(`${top}${shot}\n\n${line}`), sheet);
        const [size] = await tallest(deck);
        if (deck.slides.length !== 1) problems.push(`${width}x${height}: the note left its picture`);
        if (size < alone * 0.7) problems.push(`${width}x${height}: picture shrank from ${alone} to ${size}`);
        problems.push(...await check(deck, 'N', 0));
      }
      // Too much text to keep beside the picture: it keeps its full size.
      const [alone] = await tallest(await layOutSlides(article(`## 后台首页\n\n${shot}`), sheet));
      const many = rep(5, (i) => `${mark('N', i)} ${line}`).join('\n\n');
      const deck = await layOutSlides(article(`## 后台首页\n\n${shot}\n\n${many}`), sheet);
      const [size] = await tallest(deck);
      if (Math.abs(size - alone) > 2) problems.push(`${width}x${height}: spreading changed the picture from ${alone} to ${size}`);
      problems.push(...await check(deck, 'N', 5));

      const config = { preset: 'custom', ...sheet, pageNumbers: false };
      const root = article(`## 后台首页\n\n${shot}\n\n${many}`);
      const measure = async (fill) => {
        const { pages } = await paginateLoadedArticle(root, config, { slides: true, fill });
        return (await tallest({ slides: pages.map((page) => ({ page })) }))[0];
      };
      const [full, kept] = [await measure(0), await measure(pageContentHeight(config) / 2)];
      if (Math.abs(kept - full) > 2) problems.push(`${width}x${height}: an early end changed the picture from ${full} to ${kept}`);
    }
    return problems;
  },
  async tallUnderHeading() {
    const problems = [];
    const rows = (n) => `$$\n\\begin{aligned}\n${rep(n, (i) => `f_{${i}}(x) &= \\frac{a_${i}}{b_${i}} + c`).join(' \\\\\n')}\n\\end{aligned}\n$$`;
    const block = (height) => `<div style="display:flex;height:${height}px"><div>左</div><div>右</div></div>`;
    const room = pageContentHeight({ ...sheet, pageNumbers: false });
    for (const body of [rows(8), rows(14), block(room - 10), block(room * 2), `| a | b |\n| --- | --- |\n| ![t](${picture(900, 1200)}) | ![u](${picture(900, 1200)}) |`]) {
      const deck = await layOutSlides(article(`## 推导\n\n${body}`), sheet);
      if (deck.slides.length !== 1) problems.push(`${deck.slides.length} slides for ${body.slice(0, 40)}`);
      problems.push(...await check(deck, 'H', 0));
      const frame = deck.slides[0].page.querySelector('[data-page-scaled]');
      if (frame?.querySelector('h2')) problems.push('the whole slide was squeezed');
      if (frame && frame.style.marginLeft !== 'auto') problems.push('a scaled block is not centred');
    }
    return problems;
  },
  async longInlineFormula() {
    const problems = [];
    const formula = rep(10, (i) => `\\beta_{${i}}y_${i}`).join('+');
    const md = `## 公式\n\n这是一个很长的行内公式 $${formula}$ 放在句子中间。`;
    // The second round is what the reduced-motion rule does to every element.
    for (const easing of ['', '* { transition-duration: .01ms !important; }']) {
      const style = Object.assign(document.createElement('style'), { textContent: easing });
      document.head.append(style);
      try {
        const deck = await layOutSlides(article(md), slideSheet({}, { width: 375, height: 600 }));
        problems.push(...await check(deck, 'I', 0));
        if (deck.slides.some(({ page }) => page.querySelector('[data-page-scaled]'))) problems.push(`the whole paragraph was scaled ${easing}`);
      } finally {
        style.remove();
      }
    }
    return problems;
  },
  async anchors() {
    const md = '## 目录\n\n[去第二节](#second-part) [某处](#goal) [空锚](#empty) [没有](#nowhere) [相对](./a.md) [外链](https://example.com)\n\n## Second Part\n\n正文\n\n## 三\n\n<p id="goal">目标</p>\n\n## 四\n\n<a id="empty"></a>\n\n结束';
    const { html, toc } = renderWeChatHtml(md, DEFAULT_STYLE_STATE, { liveLinks: true });
    const holder = document.createElement('div');
    holder.innerHTML = html;
    const { slides } = await layOutSlides(holder.firstElementChild, sheet, { headings: toc });
    const got = [...slides[0].page.querySelectorAll('a')].map((link) => {
      const href = link.getAttribute('href');
      if (!href) return '-';
      return href.startsWith('#') ? slideOfAnchor(slides, href) : link.target;
    }).join(' ');
    return got === '1 2 3 - - _blank' ? [] : [`links lead to ${got}`];
  },
  async slightOverflow() {
    const deck = await layOutSlides(article(`## 略长\n\n${rep(11, (i) => `- ${mark('S', i)} 条目`).join('\n')}`), sheet);
    return check(deck, 'S', 11);
  },
  async upright() {
    const deck = await layOutSlides(article(rep(20, (i) => `${mark('U', i)} 竖屏上的一段正文，用来检查排版。`).join('\n\n')), slideSheet({}, { width: 375, height: 600 }));
    return check(deck, 'U', 20);
  },
  async authorHtml() {
    const deck = await layOutSlides(article('<div style="width: 1600px; height: 200px; background: #eee">很宽的块</div>\n\n<details><summary>折叠</summary>\n\n藏起来的内容\n\n</details>'), sheet);
    const problems = await check(deck, 'A', 0);
    if (!deck.slides.some(({ page }) => page.querySelector('details[open]'))) problems.push('folded content stays hidden');
    return problems;
  },
  async sourceUntouched() {
    const root = article(DECK);
    const before = root.outerHTML;
    await layOutSlides(root, sheet, { dark: true });
    return root.outerHTML === before ? [] : ['the article changed'];
  },

  async navigation() {
    const problems = [];
    const expect = (what, want) => { if (counter() !== want) problems.push(`${what}: ${counter()}, expected ${want}`); };
    await start(DECK);
    expect('start', '1 / 4');
    press('ArrowRight'); expect('right', '2 / 4');
    press(' '); expect('space', '3 / 4');
    press(' ', { shiftKey: true }); expect('shift space', '2 / 4');
    press('End'); expect('end', '4 / 4');
    press('ArrowRight'); expect('past the end', '4 / 4');
    press('Home'); expect('home', '1 / 4');
    $('slide-next').click(); expect('next button', '2 / 4');
    if ($('slide-progress').getAttribute('aria-valuenow') !== '2') problems.push('progress did not follow');
    const stage = $('slide-stage').getBoundingClientRect();
    const tap = (share) => $('slide-stage').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: stage.left + stage.width * share, clientY: stage.top + 50 }));
    tap(0.8); expect('click right', '3 / 4');
    tap(0.1); expect('click left', '2 / 4');
    const swipe = (from, to) => {
      for (const [type, x] of [['pointerdown', from], ['pointerup', to]]) {
        $('slide-stage').dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, pointerId: 7, pointerType: 'touch', clientX: x, clientY: 200 }));
      }
    };
    swipe(600, 300); expect('swipe left', '3 / 4');
    swipe(300, 600); expect('swipe right', '2 / 4');
    const right = stage.left + stage.width * 0.8;
    swipe(right, right); expect('tap', '3 / 4');
    $('slide-stage').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: right, clientY: 200 }));
    expect('click after a tap', '3 / 4');
    press('ArrowLeft');
    const box = $('slide-frame').getBoundingClientRect();
    if (Math.abs(box.width / box.height - 16 / 9) > 0.02) problems.push(`frame is ${box.width}x${box.height}`);
    press('o');
    if ($('slide-overview').hidden) problems.push('overview did not open');
    $('slide-overview-list').querySelectorAll('button')[3].click();
    expect('overview', '4 / 4');
    press('o');
    press('Escape');
    if (!$('slideshow').open || !$('slide-overview').hidden) problems.push('Escape did not close only the overview');
    return problems;
  },
  async settings() {
    const problems = [];
    $('slide-settings-toggle').click();
    const before = $('slide-frame').firstElementChild;
    $('slide-dark').click();
    await until(() => $('slide-frame').firstElementChild !== before, 'dark slides');
    if (!$('slide-frame').firstElementChild.classList.contains('wechat-dark-sim')) problems.push('slides are not dark');
    if (counter() !== '4 / 4') problems.push(`dark mode moved to ${counter()}`);
    choose('slide-split', 'h1');
    await until(() => !counter().endsWith('/ 4'), 'fewer slides');
    choose('slide-split', 'auto');
    await until(() => counter().endsWith('/ 4'), 'four slides');
    choose('slide-seconds', '3');
    press('Escape');
    return problems;
  },
  async autoplay() {
    const problems = [];
    press('Home');
    press('a');
    if ($('slide-autoplay').getAttribute('aria-pressed') !== 'true') problems.push('autoplay did not start');
    await until(() => counter() === '2 / 4', 'autoplay to advance', 8000);
    press('ArrowRight');
    if ($('slide-autoplay').getAttribute('aria-pressed') !== 'false') problems.push('turning a page did not pause autoplay');
    press('a');
    await until(() => $('slide-autoplay').getAttribute('aria-pressed') === 'false', 'autoplay to end', 8000);
    if (counter() !== '4 / 4') problems.push(`autoplay ended at ${counter()}`);
    return problems;
  },
  async exit() {
    const problems = [];
    press('f', { ctrlKey: true });
    if (!$('editor-find').hidden) problems.push('a key reached the editor');
    press('Escape');
    if ($('slideshow').open) problems.push('Escape did not exit');
    if (document.activeElement !== $('btn-slideshow')) problems.push('focus did not return');
    if ($('md-editor-input').value !== DECK) problems.push('the draft changed');
    if ($('wechat-article-root').querySelector('[data-slide-section]')) problems.push('slide marks leaked into the article');
    return problems;
  },
  async focusAfterPanels() {
    const problems = [];
    const click = (node) => node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    const rested = (what) => { if (document.activeElement !== $('slideshow')) problems.push(`${what}: focus on ${document.activeElement.id || document.activeElement.localName}`); };
    await start(`${DECK.replace('引言', `引言 ![图](${picture(200, 100)}) [外链](https://example.com/x) [去丙](#丙)`)}`);
    if (!$('slide-frame').querySelector('img')?.naturalWidth) problems.push('a picture beside a link is missing');
    click($('slide-settings-toggle'));
    press('Escape'); rested('Escape from settings');
    click($('slide-overview-toggle'));
    click($('slide-overview-toggle')); rested('closing the overview');
    press('o'); press('o'); rested('O twice');
    $('slide-settings-toggle').focus();
    $('slide-settings-toggle').click();
    press('Escape');
    if (document.activeElement !== $('slide-settings-toggle')) problems.push('keyboard users lost their place');
    $('slideshow').focus();

    const [outside, inside] = $('slide-frame').querySelectorAll('a[href]');
    if (outside?.getAttribute('href') !== 'https://example.com/x') problems.push('the external link is not clickable');
    if (!$('wechat-article-root').querySelector('.article-footnotes')) problems.push('the article lost its link footnotes');
    if (outside && inside) {
      outside.addEventListener('click', (event) => event.preventDefault());
      outside.focus();
      click(outside); rested('clicking a link');
      inside.focus();
      click(inside);
      if (counter() !== '4 / 4') problems.push(`the anchor led to ${counter()}`);
      rested('following an anchor');
    } else problems.push('links are missing');
    return problems;
  },
  async clicker() {
    const problems = [];
    const hidden = () => getComputedStyle($('slide-frame')).visibility === 'hidden';
    press('Home');
    if (press('F5') || press('F5', { shiftKey: true })) problems.push('F5 would reload the page');
    press('b');
    if (!hidden()) problems.push('B did not blank the screen');
    press('PageDown');
    if (hidden() || counter() !== '1 / 4') problems.push('turning a page did not just bring the slide back');
    press('.');
    if (!hidden()) problems.push('the full stop did not blank the screen');
    press('Escape');
    if (hidden() || !$('slideshow').open) problems.push('Escape did not just end the blank screen');
    press('Process', { code: 'KeyN' });
    if (counter() !== '2 / 4') problems.push('N failed under an input method');
    if (press('z', { ctrlKey: true })) problems.push('undo reached the editor');
    press('Escape');
    return problems;
  },
  async linkKeepsShow() {
    const problems = [];
    let full = null;
    const change = (node) => { full = node; document.dispatchEvent(new Event('fullscreenchange')); };
    Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, get: () => true });
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => full });
    document.documentElement.requestFullscreen = async () => change(document.documentElement);
    document.exitFullscreen = async () => change(null);
    try {
      await start(DECK.replace('甲的正文', '[外链](https://example.com/x)'));
      press('ArrowRight');
      const link = $('slide-frame').querySelector('a[href]');
      link.addEventListener('click', (event) => event.preventDefault());
      link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
      change(null);
      if (!$('slideshow').open || counter() !== '2 / 4') problems.push('opening a link ended the show');
      await sleep(0);
      press('f');
      await sleep(0);
      change(null);
      if ($('slideshow').open) problems.push('leaving fullscreen no longer ends the show');
    } finally {
      delete document.fullscreenEnabled;
      delete document.fullscreenElement;
      delete document.documentElement.requestFullscreen;
      delete document.exitFullscreen;
      if ($('slideshow').open) $('slide-exit').click();
    }
    return problems;
  },
  async empty() {
    write('');
    $('btn-slideshow').click();
    await until(() => $('toast-root').textContent.includes('没有内容'), 'a refusal');
    return $('slideshow').open ? ['an empty article was played'] : [];
  },
};

async function run() {
  await until(() => $('wechat-article-root') && document.querySelector('[data-doc-id]'), 'the editor');
  await Promise.all([loadMathRenderer(), loadCodeHighlighter()]);
  const results = {};
  for (const [name, run_] of Object.entries(checks)) {
    try { results[name] = await run_(); } catch (error) { results[name] = [`${error.message}\n${error.stack}`]; }
  }
  return results;
}

run().catch((error) => ({ setup: [String(error.stack || error)] }))
  .then((results) => fetch('/__results', { method: 'POST', body: JSON.stringify(results) }));
