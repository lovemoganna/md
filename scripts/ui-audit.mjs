/**
 * Renders the production build in headless Chrome and measures the interface
 * against DESIGN.md: overflow, clipped text, covered controls, target size,
 * text size, focus rings and the WCAG rules in axe-core. The article check
 * measures contrast and overflow of the rendered article across its styles.
 *
 *   npm run build && npm run audit:ui
 *   npm run audit:ui -- --only=write,style-basic --shots=shots
 *   npm run audit:ui -- --only=article
 *
 * Exits with 1 when a check fails. Set CHROME_PATH when Chrome is not found.
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { preview } from 'vite';
import { ARTICLE_SAMPLE, measureArticle, sweepArticle } from './article-audit.mjs';

for (const arg of process.argv.slice(2)) {
  if (!/^--(only|widths|shots|url)=./.test(arg)) throw new Error(`Unknown option ${arg}. Use --only=, --widths=, --shots= or --url=.`);
}
const option = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.split('=')[1];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
  { width: 768, height: 1024, touch: true },
  { width: 390, height: 844, touch: true },
  { width: 375, height: 553, touch: true },
  { width: 320, height: 640, touch: true },
  { width: 667, height: 375, touch: true },
  { width: 568, height: 320, touch: true },
  // More phones, checked in the states where the style panel shares the screen with the article.
  ...[[360, 800], [375, 667], [414, 600], [430, 932], [480, 640], [320, 568], [600, 700]]
    .map(([width, height]) => ({ width, height, touch: true, layoutOnly: true })),
];
const LAYOUT_STATES = ['preview', 'preview-pages', 'style-basic', 'style-compare', 'style-pages', 'component-heading', 'component-specimen'];

const click = (id) => `document.getElementById('${id}').click();`;
const type = (text) => `(() => { const input = document.getElementById('md-editor-input'); input.value = ${JSON.stringify(text)}; input.dispatchEvent(new Event('input')); })();`;
const styleTab = (name) => `${click('btn-toggle-style-drawer')} document.querySelector('[data-style-tab="${name}"]').click();`;
const component = (name) => `${styleTab('component')} document.querySelector('[data-component="${name}"]').click();`;
const MANY_DRAFTS = `for (let i = 0; i < 20; i++) document.getElementById('btn-new-doc').click(); ${type(Array.from({ length: 50 }, (_, i) => `## 小节 ${i + 1}`).join('\n\n'))}`;
const LONG_TITLE = `# ${'很长的文章标题没有任何空格'.repeat(6)}averyveryverylongwordwithoutanybreaks\n\n正文`;

// The window keeps its size, and a panel opens once the slides are there.
const slides = (then = '') => `document.documentElement.requestFullscreen = () => Promise.reject(new Error('audit')); ${click('btn-slideshow')}
  new Promise((resolve) => { const wait = () => (document.querySelector('#slide-frame .slide-page') ? resolve() : setTimeout(wait, 50)); wait(); }).then(() => { ${then} });`;

// A stand-in translation service, so the audit sends nothing.
const translate = (then = '', reply = `new Response(JSON.stringify({ responseStatus: 200, responseData: { translatedText: 'Translated text' } }))`) => `(() => {
  const $ = (id) => document.getElementById(id);
  Object.defineProperty(window, 'Translator', { value: undefined, configurable: true });
  window.fetch = async (url) => String(url).includes('/models') ? new Response(JSON.stringify({ data: [{ id: 'local-model', state: 'loaded', type: 'llm' }] })) : ${reply};
  const pick = (id, value) => { $(id).value = value; $(id).dispatchEvent(new Event('change')); };
  $('input-publish-caption').value = '分享一篇文章'; $('input-publish-caption').dispatchEvent(new Event('input'));
  $('btn-translate').click();
  return new Promise((resolve) => { const wait = () => ($('translate-modal').open ? resolve() : setTimeout(wait, 50)); wait(); }).then(() => { ${then} });
})();`;

const STATES = {
  write: '',
  'write-empty': type(''),
  'write-long-title': type(LONG_TITLE),
  'write-insert-menu': `document.getElementById('editor-more').open = true;`,
  'write-find': `document.getElementById('editor-find').hidden = false;`,
  'write-save-error': `Storage.prototype.setItem = () => { throw new Error('full'); }; ${type('# 保存失败')}`,
  preview: click('btn-view-preview'),
  'preview-pages': `${click('btn-view-preview')} ${click('btn-preview-pages')}`,
  'style-pages': `${click('btn-preview-pages')} ${styleTab('basic')}`,
  'preview-phone-dark': `${click('btn-view-preview')} ${click('btn-sim-chrome')} ${click('btn-sim-dark')}`,
  library: click('btn-toggle-sidebar'),
  'library-long-title': `${type(LONG_TITLE)} ${click('btn-toggle-sidebar')}`,
  'library-many': `${MANY_DRAFTS} ${click('btn-toggle-sidebar')}`,
  'style-basic': `${styleTab('basic')} ${click('btn-explore-themes')}`,
  'style-compare': `${styleTab('basic')} document.querySelector('[data-theme-id="minimal"]').click(); ${click('btn-compare-style')}`,
  ...Object.fromEntries(['heading', 'list', 'quote', 'image', 'table', 'code', 'math', 'emphasis', 'link', 'divider']
    .map((name) => [`component-${name}`, component(name)])),
  'component-specimen': `${component('quote')} ${click('btn-component-specimen')}`,
  'style-brand': `${styleTab('brand')} ${click('toggle-header-card')} ${click('toggle-footer-card')}`,
  'style-advanced': styleTab('advanced'),
  'style-light-color': `${styleTab('basic')} document.querySelector('[data-color-hex="#EC87A8"]').click();`,
  'style-css-contrast': `${styleTab('advanced')} (() => { const css = document.getElementById('custom-css-input'); css.value = 'p { color: #dddddd !important; }'; css.dispatchEvent(new Event('input')); })();`,
  'export-contrast': `${type('正文 <span style="color: #eeeeee">浅色</span>')} ${click('btn-publish-modal')}`,
  export: click('btn-publish-modal'),
  'export-toast': `${click('btn-publish-modal')} ${click('modal-btn-export-json')}`,
  'export-long-title': `${type(LONG_TITLE)} ${click('btn-publish-modal')}`,
  toast: `${click('btn-toggle-sidebar')} ${click('btn-new-doc')}`,
  update: `document.getElementById('build-update').hidden = false;`,
  translate: translate(),
  'translate-api': translate(`pick('translate-engine', 'chat'); pick('translate-provider', 'custom'); $('translate-key').value = 'x'; $('translate-remember').click(); $('btn-translate-start').click();`),
  'translate-local': translate(`pick('translate-engine', 'local');`),
  'translate-busy': translate(`$('btn-translate-start').click();`, 'new Promise(() => {})'),
  'translate-existing': `${type('# 标题\n\n正文\n\n<!-- english-translation -->\n\n---\n\n# Title')} ${translate()}`,
  'write-translated': translate(`$('btn-translate-start').click();`),
  slides: slides(),
  'slides-overview': slides(click('slide-overview-toggle')),
  'slides-settings': slides(`${click('slide-settings-toggle')} ${click('slide-dark')}`),
};

/** What must be on screen, so a state that failed to open is not counted as checked. */
const expected = (state) => {
  if (state.startsWith('component-')) return `#component-${state === 'component-specimen' ? 'quote' : state.slice(10)}`;
  return {
    'write-insert-menu': '.editor-more-options', 'write-find': '#editor-find', 'write-save-error': '[data-save-error]',
    'preview-pages': '#page-preview-stage .article-page', 'style-pages': '.mode-style #page-preview-stage .article-page',
    'style-basic': '#ctrl-theme-gallery', 'style-compare': '#btn-compare-style[aria-pressed="true"]',
    'style-brand': '#input-footer-cta', 'style-advanced': '#custom-css-input',
    'style-light-color': '#color-contrast-hint', 'style-css-contrast': '#css-contrast-hint', 'export-contrast': '#modal-contrast-note',
    'export-toast': '.toast-item', toast: '.toast-item', update: '#build-update',
    'slides-overview': '#slide-overview', 'slides-settings': '#slide-settings',
    'translate-api': '#translate-error', 'translate-local': '#translate-local', 'translate-busy': '#translate-progress-box', 'translate-existing': '#translate-existing', 'write-translated': '#translate-bar',
  }[state] || { translate: '#translate-modal', slides: '#slide-frame .slide-page', write: '#md-editor-input', preview: '.mode-preview #preview-pane', library: '#toc-list-container', export: '#publish-modal' }[state.split('-')[0]];
};

/** Runs in the page. Article content is measured separately by article-audit.mjs. */
function measure({ touch }) {
  const issues = [];
  const name = (element) => {
    const text = (element.getAttribute('aria-label') || element.textContent || element.placeholder || '').trim().replace(/\s+/g, ' ').slice(0, 24);
    return `${element.id ? `#${element.id}` : `${element.localName}.${[...element.classList].join('.')}`}${text ? ` "${text}"` : ''}`;
  };
  const report = (check, element, detail) => issues.push({ check, target: typeof element === 'string' ? element : name(element), detail });
  const article = document.getElementById('wechat-preview-content');
  const pages = document.getElementById('page-preview-stage');
  const dialog = document.querySelector('dialog[open]');
  const root = dialog || document.body;
  const shown = (element) => element.checkVisibility({ visibilityProperty: true, opacityProperty: true })
    && !element.closest('.sr-only, [inert], #slide-frame') && !article.contains(element) && !pages.contains(element);
  if (document.getElementById('preview-pane').checkVisibility() && ![...article.children, ...pages.children].some((child) => child.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && child.getBoundingClientRect().height > 20)) {
    report('no-article', article, 'the preview shows nothing');
  }
  // Style changes are judged by the article, so the panel must leave part of it in view.
  if (!dialog && document.getElementById('style-drawer').checkVisibility({ visibilityProperty: true })) {
    const canvas = document.getElementById('preview-scroll-container').getBoundingClientRect();
    const paper = document.getElementById('wechat-canvas-card');
    const card = paper.hidden ? pages : paper;
    let inView = 0;
    for (let y = canvas.top; y < canvas.bottom; y += 4) if (card.contains(document.elementFromPoint(canvas.left + canvas.width / 2, y))) inView += 4;
    if (inView < 60) report('article-covered', article, `${inView}px in view < 60`);
  }
  const elements = [...root.querySelectorAll('*')].filter((element) => !(element instanceof SVGElement) && shown(element));

  const page = document.documentElement;
  if (page.scrollWidth > innerWidth || document.body.scrollWidth > innerWidth) report('page-overflow', 'page', `${Math.max(page.scrollWidth, document.body.scrollWidth)} > ${innerWidth}`);

  // The page never scrolls, so anything below the fold would be out of reach.
  if (page.scrollHeight > innerHeight || document.body.scrollHeight > innerHeight) report('page-overflow', 'page', `${Math.max(page.scrollHeight, document.body.scrollHeight)} high > ${innerHeight}`);

  for (const element of elements) {
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    const texts = [...element.childNodes].filter((node) => node.nodeType === 3 && node.nodeValue.trim());
    if (/auto|scroll/.test(style.overflowX) && element.scrollWidth > element.clientWidth + 1 && element.id !== 'preview-scroll-container') {
      report('sideways-scroll', element, `${element.scrollWidth} > ${element.clientWidth}`);
    }
    if (texts.length && /hidden|clip/.test(style.overflowY) && element.scrollHeight > element.clientHeight + 2) {
      report('text-clipped', element, `${element.scrollHeight} high in ${element.clientHeight}`);
    }
    if (!texts.length || element.localName === 'option') continue;
    if (parseFloat(style.fontSize) < 12) report('small-text', element, style.fontSize);
    const range = document.createRange();
    for (const text of texts) {
      range.selectNodeContents(text);
      const content = range.getBoundingClientRect();
      const ellipsis = style.textOverflow === 'ellipsis' && style.overflowX !== 'visible';
      if (!ellipsis && style.display !== 'inline' && (content.right > box.right + 1 || content.left < box.left - 1)) {
        report('text-overflow', element, `${Math.round(content.width)} in ${Math.round(box.width)}`);
      }
    }
  }

  const controls = elements.filter((element) => element.matches('button, a[href], input:not([type="file"]), select, textarea, summary'));
  const scrolls = (element) => {
    for (let node = element.parentElement; node; node = node.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(node).overflowY)) return true;
    }
    return false;
  };
  const blocks = elements.filter((element) => controls.includes(element) || element.matches('[role="group"]'));
  blocks.forEach((element, index) => {
    const a = element.getBoundingClientRect();
    for (const other of blocks.slice(index + 1)) {
      if (other.parentElement !== element.parentElement) continue;
      const b = other.getBoundingClientRect();
      if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) report('overlap', element, `with ${name(other)}`);
    }
  });

  const smallest = touch ? 44 : 28;
  for (const control of controls) {
    // A label or a wrapper can enlarge the area that reacts.
    const box = (control.matches('input[type="color"]') ? control.closest('label') : control).getBoundingClientRect();
    if (box.height < smallest - 0.1 || box.width < smallest - 0.1) {
      report('target-size', control, `${box.width.toFixed(1)}x${box.height.toFixed(1)} < ${smallest}`);
    }
    if (box.left < -1 || box.right > innerWidth + 1 || ((box.top < -1 || box.bottom > innerHeight + 1) && !scrolls(control))) {
      report('off-screen', control, `${Math.round(box.left)},${Math.round(box.top)} to ${Math.round(box.right)},${Math.round(box.bottom)}`);
    }
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    if (control.matches(':disabled') || x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
    // Skip controls that are scrolled out of their own panel.
    let clip = control.parentElement;
    while (clip && !(/auto|scroll|hidden/.test(getComputedStyle(clip).overflowY)
      && (y < clip.getBoundingClientRect().top || y > clip.getBoundingClientRect().bottom))) clip = clip.parentElement;
    if (clip) continue;
    const hit = document.elementFromPoint(x, y);
    // An open menu may cover the editor: Escape or a click outside closes it.
    if (hit?.closest('details[open]') && !control.closest('details[open]')) continue;
    if (hit && !control.contains(hit) && !hit.contains(control) && !hit.closest('label')?.contains(control)) report('covered', control, `by ${name(hit)}`);
  }
  return issues;
}

/** Runs in the page after each Tab press. */
function measureFocus() {
  const element = document.activeElement;
  if (!element || element === document.body) return null;
  // A native colour input is transparent, so its label shows the ring.
  const style = getComputedStyle(element.matches('input[type="color"]') ? element.closest('label') : element);
  const box = element.getBoundingClientRect();
  const luminance = (color) => {
    const [r, g, b] = color.match(/[\d.]+/g).slice(0, 3).map((value) => value / 255)
      .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  // The ring sits outside the control, or inside it when the offset is negative.
  let surface = parseFloat(style.outlineOffset) < 0 ? element : element.parentElement;
  while (surface.parentElement && /rgba\(.*, 0\)|transparent/.test(getComputedStyle(surface).backgroundColor)) surface = surface.parentElement;
  const [a, b] = [luminance(style.outlineColor), luminance(getComputedStyle(surface).backgroundColor)].sort((x, y) => y - x);
  return {
    index: [...document.querySelectorAll('*')].indexOf(element),
    key: element.id || element.outerHTML.slice(0, 90),
    ring: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2,
    contrast: Number(((a + 0.05) / (b + 0.05)).toFixed(2)),
    visible: box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth,
  };
}

async function launchChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  ];
  const executable = candidates.find((path) => path && existsSync(path));
  if (!executable) throw new Error('Chrome not found. Set CHROME_PATH.');
  const profile = mkdtempSync(join(tmpdir(), 'moyun-audit-'));
  const chrome = spawn(executable, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
  const portFile = join(profile, 'DevToolsActivePort');
  for (let attempt = 0; attempt < 150 && !existsSync(portFile); attempt++) await sleep(100);
  if (!existsSync(portFile)) { chrome.kill(); throw new Error('Chrome did not start.'); }
  await sleep(200);
  const [port, path] = readFileSync(portFile, 'utf8').split('\n');
  const socket = new WebSocket(`ws://127.0.0.1:${port}${path.trim()}`);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  const waiting = new Map();
  const errors = new Map();
  let id = 0;
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      const { resolve, reject } = waiting.get(message.id);
      waiting.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    } else if (message.method === 'Runtime.exceptionThrown') {
      const { exceptionDetails } = message.params;
      errors.get(message.sessionId)?.push(exceptionDetails.exception?.description || exceptionDetails.text);
    } else if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      errors.get(message.sessionId)?.push(message.params.args.map(({ description, value }) => description ?? value).join(' '));
    }
  };
  socket.onclose = () => {
    for (const { reject } of waiting.values()) reject(new Error('Chrome closed the connection.'));
    waiting.clear();
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    if (socket.readyState !== WebSocket.OPEN) { reject(new Error('Chrome is not connected.')); return; }
    waiting.set(++id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });

  return {
    async page({ width, height, touch = false }) {
      const { browserContextId } = await send('Target.createBrowserContext');
      await send('Browser.setDownloadBehavior', { behavior: 'deny', browserContextId });
      const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      errors.set(sessionId, []);
      const call = (method, params) => send(method, params, sessionId);
      await Promise.all([call('Page.enable'), call('Runtime.enable'), call('Network.enable')]);
      // Installed fonts only, so results do not depend on the network.
      await call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*'] });
      await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: touch });
      await call('Emulation.setFocusEmulationEnabled', { enabled: true });
      if (touch) await call('Emulation.setTouchEmulationEnabled', { enabled: true });
      return {
        call,
        errors: errors.get(sessionId),
        async run(expression) {
          const { result, exceptionDetails } = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
          if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
          return result.value;
        },
        close: () => send('Target.disposeBrowserContext', { browserContextId }),
      };
    },
    async close() {
      const exited = new Promise((resolve) => chrome.once('exit', resolve));
      send('Browser.close').catch(() => {});
      await Promise.race([exited, sleep(3000)]);
      chrome.kill();
      await sleep(300);
      try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* Chrome may still hold a file. */ }
    },
  };
}

if (!option('url')) {
  const newest = Math.max(...['index.html', ...readdirSync('src').map((name) => join('src', name))].map((path) => statSync(path).mtimeMs));
  if (!existsSync('dist/index.html') || statSync('dist/index.html').mtimeMs < newest) throw new Error('dist is missing or older than the source. Run npm run build first.');
}
const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const only = option('only')?.split(',');
const widths = option('widths')?.split(',').map(Number);
const shots = option('shots');
if (shots) mkdirSync(shots, { recursive: true });

const server = option('url') ? null : await preview({ preview: { port: 0, host: '127.0.0.1' }, logLevel: 'silent' });
const url = option('url') || `http://127.0.0.1:${server.httpServer.address().port}/`;
const screens = VIEWPORTS.filter(({ width }) => !widths || widths.includes(width))
  .flatMap((viewport) => Object.entries(STATES).filter(([key]) => (!only || only.includes(key)) && (!viewport.layoutOnly || LAYOUT_STATES.includes(key))).map(([state, setup]) => ({ viewport, state, setup })));
const ARTICLE_WIDTHS = [1440, 768, 390, 320];
const articleScreens = !only || only.includes('article')
  ? VIEWPORTS.filter(({ width, layoutOnly }) => !layoutOnly && (widths ? widths.includes(width) : ARTICLE_WIDTHS.includes(width)))
  : [];
const missing = [...(only || []).filter((key) => !(key in STATES) && key !== 'article'), ...(widths || []).filter((value) => !VIEWPORTS.some(({ width }) => width === value))];
if (missing.length) throw new Error(`Unknown state or width: ${missing.join(', ')}`);

const chrome = await launchChrome();
const findings = new Map();
let checked = 0;

async function auditScreens() {
  while (screens.length) {
    const { viewport, state, setup } = screens.shift();
    const page = await chrome.page(viewport);
    await page.call('Page.navigate', { url });
    for (let attempt = 0; attempt < 100 && !(await page.run(`!!document.querySelector('[data-doc-id]')`)); attempt++) await sleep(50);
    await page.run(setup);
    await sleep(350);
    const target = expected(state);
    const ready = `!!document.querySelector(${JSON.stringify(target)})?.checkVisibility({ visibilityProperty: true })`;
    for (let attempt = 0; attempt < 40 && !(await page.run(ready)); attempt++) await sleep(50);
    if (!(await page.run(ready))) throw new Error(`${state} at ${viewport.width}: ${target} did not appear`);
    const issues = await page.run(`(${measure})(${JSON.stringify(viewport)})`);

    await page.run(axe);
    const violations = await page.run(`axe.run({ exclude: [['#wechat-preview-content'], ['#page-preview-stage'], ['#slide-frame']] }, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] })
      .then(({ violations }) => violations.map(({ id, nodes }) => ({ id, nodes: nodes.map(({ target, any }) => ({ target: target.join(' '), detail: any[0]?.message.slice(0, 150) || '' })) })))`);
    for (const { id, nodes } of violations) for (const { target, detail } of nodes) issues.push({ check: `axe:${id}`, target, detail });
    if (shots) {
      const { data } = await page.call('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(shots, `${state}-${viewport.width}x${viewport.height}.png`), Buffer.from(data, 'base64'));
    }

    if (!viewport.touch) {
      const seen = new Set();
      let previous;
      for (let step = 0; step < 200; step++) {
        for (const event of ['keyDown', 'keyUp']) await page.call('Input.dispatchKeyEvent', { type: event, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
        const focus = await page.run(`(${measureFocus})()`);
        if (focus && focus.index === previous) issues.push({ check: 'keyboard-trap', target: focus.key, detail: 'Tab does not leave it' });
        previous = focus?.index;
        if (!focus) continue;
        if (seen.has(focus.index)) break;
        seen.add(focus.index);
        if (!focus.ring) issues.push({ check: 'focus-ring', target: focus.key, detail: 'no visible ring' });
        else if (focus.contrast < 3) issues.push({ check: 'focus-ring', target: focus.key, detail: `contrast ${focus.contrast} < 3` });
        if (!focus.visible) issues.push({ check: 'focus-hidden', target: focus.key, detail: 'focused outside the viewport' });
      }
    }
    for (const error of page.errors) issues.push({ check: 'script-error', target: 'page', detail: error.split('\n')[0] });
    for (const issue of issues) record(issue, `${state}@${viewport.width}x${viewport.height}`);
    checked += 1;
    await page.close();
  }
}

function record({ check, target, detail }, place) {
  const key = `${check}\t${target}`;
  const entry = findings.get(key) || { detail, places: [] };
  entry.places.push(place);
  findings.set(key, entry);
}

let articleCases = 0;
async function auditArticle(viewport) {
  const page = await chrome.page(viewport);
  await page.call('Page.navigate', { url });
  for (let attempt = 0; attempt < 100 && !(await page.run(`!!document.querySelector('[data-doc-id]')`)); attempt++) await sleep(50);
  await page.run(`${type(ARTICLE_SAMPLE)} ${click('btn-view-preview')}`);
  const loaded = `!!document.querySelector('.article-math svg') && document.querySelectorAll('pre code span').length > 3`;
  for (let attempt = 0; attempt < 150 && !(await page.run(loaded)); attempt++) await sleep(100);
  if (!(await page.run(loaded))) throw new Error(`article at ${viewport.width}: formulas or code highlighting did not load`);
  if (shots) {
    const { data } = await page.call('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(shots, `article-${viewport.width}.png`), Buffer.from(data, 'base64'));
  }
  const { cases, issues } = await page.run(`(${sweepArticle})(${JSON.stringify(String(measureArticle))})`);
  articleCases += cases;
  for (const issue of issues) for (const place of issue.places) record(issue, `${place}@${viewport.width}`);
  for (const error of page.errors) record({ check: 'script-error', target: 'page', detail: error.split('\n')[0] }, `article@${viewport.width}`);
  await page.close();
}

try {
  await Promise.all([...Array.from({ length: 4 }, auditScreens), ...articleScreens.map(auditArticle)]);
} finally {
  await chrome.close();
  await server?.close();
}

const byCheck = Object.groupBy([...findings].map(([key, entry]) => ({ check: key.split('\t')[0], target: key.split('\t')[1], ...entry })), ({ check }) => check);
for (const [check, entries] of Object.entries(byCheck)) {
  console.log(`\n${check}: ${entries.length}`);
  for (const { target, detail, places } of entries) console.log(`  ${target}  ${detail}  [${places.length}: ${places.slice(0, 3).join(', ')}]`);
}
console.log(`\n${checked} screens and ${articleCases} article styles checked, ${findings.size} different problems.`);
process.exit(findings.size ? 1 : 0);
