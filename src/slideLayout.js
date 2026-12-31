/**
 * Turns a copy of the rendered article into slides. The article itself, and
 * with it everything that is copied or exported, stays untouched.
 */

import { pageContentHeight, pageOverflow, paginateLoadedArticle, settleImages, squeezePage } from './articlePages.js';
import { describeRule, splitRule, splitSections } from './slideDeck.js';

const MEDIA = 'img, svg, canvas, video, audio, iframe';
const force = (node, property, value) => node.style.setProperty(property, value, 'important');
const px = (value) => parseFloat(value) || 0;
const headingLevel = (node) => (node.nodeType === 1 && /^H[1-6]$/.test(node.tagName) ? Number(node.tagName[1]) : 0);

function hasContent(node) {
  if (node.textContent.trim()) return true;
  return node.nodeType === 1 && (node.matches(MEDIA) || Boolean(node.querySelector(MEDIA)));
}

function kindOf(node) {
  if (node.nodeType !== 1) return { kind: 'content' };
  if (node.hasAttribute('data-page-break')) return { kind: 'break' };
  if (node.matches('hr, .article-divider')) return { kind: 'divider' };
  if (node.matches('.article-brand-header')) return { kind: 'lead' };
  const level = headingLevel(node);
  return level ? { kind: 'heading', level } : { kind: 'content' };
}

/** Top-level blocks worth showing. */
function blocksOf(root) {
  return [...root.childNodes]
    .filter((node) => node.nodeType === 1 || node.nodeType === 3)
    .map((node) => ({ node, ...kindOf(node) }))
    .filter((block) => block.kind === 'break' || block.kind === 'divider' || hasContent(block.node));
}

/** A copy ready to be divided. Folded blocks open, since a slide cannot unfold. */
export function slideSource(article) {
  const source = article.cloneNode(true);
  source.removeAttribute('id');
  source.querySelectorAll('[data-wechat-strip]').forEach((node) => node.remove());
  source.querySelectorAll('details').forEach((block) => block.setAttribute('open', ''));
  source.querySelectorAll('a[href]').forEach((link) => {
    if ((link.getAttribute('href') || '').startsWith('#')) return;
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
  });
  return source;
}

export function hasSlides(article) {
  return Boolean(article) && blocksOf(article).some((block) => block.kind !== 'break' && block.kind !== 'divider');
}

/** Headings written for a phone column are only a little larger than the text. */
function raiseHeadings(root) {
  const grow = { 1: 1.3, 2: 1.25, 3: 1.1 };
  for (const heading of root.children) {
    const ratio = grow[headingLevel(heading)];
    if (!ratio) continue;
    for (const node of [heading, ...heading.querySelectorAll('[style]')]) {
      const size = node.style?.fontSize || '';
      if (size.endsWith('px')) node.style.fontSize = `${(px(size) * ratio).toFixed(1)}px`;
    }
  }
}

/** Content an author made wider than the sheet is scaled into it. */
function fitWideBlocks(column) {
  const room = column.clientWidth;
  for (const node of [...column.children]) {
    // The paginator fits these itself.
    if (node.matches('[data-page-break], pre, table, img, video, canvas, .wechat-code-card, .article-table, .article-math')) continue;
    const box = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    const clipped = /hidden|clip|auto|scroll/.test(style.overflowX);
    if (style.display.startsWith('inline')) continue;
    const width = Math.max(box.width, clipped ? 0 : node.scrollWidth);
    if (width <= room + 2 || !box.height) continue;
    const ratio = Math.floor((room / width) * 1000) / 1000;
    const frame = node.ownerDocument.createElement('div');
    frame.setAttribute('data-page-scaled', '');
    const inner = node.ownerDocument.createElement('div');
    inner.style.cssText = `display:flow-root;width:${Math.ceil(width)}px;transform:scale(${ratio});transform-origin:top left;`;
    node.replaceWith(frame);
    inner.append(node);
    frame.append(inner);
    frame.style.cssText = `position:relative;width:100%;height:${Math.ceil(inner.getBoundingClientRect().height * ratio)}px;`;
  }
}

function mount(doc, width) {
  const host = doc.createElement('div');
  host.className = 'article-page-measure';
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = `position:fixed;left:-12000px;top:0;width:${width}px;pointer-events:none;`;
  doc.body.append(host);
  return host;
}

function textOf(node) {
  const copy = node.cloneNode(true);
  copy.querySelectorAll?.('[data-ornament], [data-code-line-number], .code-language').forEach((mark) => mark.remove());
  return copy.textContent.replace(/\s+/g, ' ').trim();
}

function labelOf(body) {
  const heading = body.querySelector('h1, h2, h3, h4, h5, h6');
  if (heading && textOf(heading)) return textOf(heading);
  const text = textOf(body);
  if (text) return text;
  return body.querySelector('img')?.getAttribute('alt') || body.querySelector('[role="math"]')?.getAttribute('aria-label') || '';
}

/**
 * Lay `article` out as slides. `sheet` comes from `slideSheet`.
 * Resolves to { slides: [{ page, section, part, label }], rule, config }.
 */
export async function layOutSlides(article, sheet, { split = 'auto', dark = false, customCss = false } = {}) {
  const source = slideSource(article);
  const doc = source.ownerDocument;
  const blocks = blocksOf(source);
  const sections = splitSections(blocks, split);
  const rule = describeRule(splitRule(blocks, split));
  const config = { preset: 'custom', width: sheet.width, height: sheet.height, margin: sheet.margin, pageNumbers: false, background: dark ? '#191919' : '#FFFFFF' };
  if (!sections.length) return { slides: [], rule, config };

  source.replaceChildren();
  sections.forEach((section, index) => {
    if (index) {
      const mark = doc.createElement('div');
      mark.className = 'article-page-break';
      mark.setAttribute('data-page-break', '');
      mark.hidden = true;
      source.append(mark);
    }
    for (const at of section) {
      let { node } = blocks[at];
      if (node.nodeType !== 1) {
        node = doc.createElement('div');
        node.append(blocks[at].node);
      }
      node.setAttribute('data-slide-section', String(index));
      source.append(node);
    }
  });
  if (!customCss) raiseHeadings(source);

  const host = mount(doc, config.width);
  try {
    const probe = doc.createElement('section');
    probe.className = dark ? 'article-page wechat-dark-sim' : 'article-page';
    probe.style.cssText = `box-sizing:border-box;width:${config.width}px;padding:${config.margin}px;`;
    source.classList.add('article-page-body');
    probe.append(source);
    host.append(probe);
    await settleImages(source);
    fitWideBlocks(source);
    source.classList.remove('article-page-body');
    source.remove();

    const result = await paginateLoadedArticle(source, config, { dark, customCss, slides: true });
    const limit = pageContentHeight(result.config);
    host.replaceChildren(...result.pages);
    await settleImages(host);

    let previous = -1;
    let part = 0;
    let title = '';
    const slides = result.pages.map((page, index) => {
      const body = page.firstElementChild;
      const marked = body.querySelector('[data-slide-section]');
      const section = marked ? Number(marked.getAttribute('data-slide-section')) : Math.max(0, previous);
      part = section === previous ? part + 1 : 0;
      previous = section;
      const heading = body.querySelector('h1, h2, h3, h4, h5, h6');
      let label = labelOf(body);
      if (heading || !part) title = heading ? label : '';
      else if (title) label = `${title}（续）`;

      if (pageOverflow(page, result.config) > 1) squeezePage(page, result.config);
      const kids = [...body.children];
      const cover = kids.length > 0 && kids.every((kid) => headingLevel(kid) || kid.matches('.article-brand-header'));
      if (cover) {
        const free = limit - body.getBoundingClientRect().height;
        if (free > 0) force(body, 'margin-top', `${Math.floor(free / 2)}px`);
      }
      page.classList.add('slide-page');
      page.setAttribute('role', 'group');
      page.setAttribute('aria-roledescription', '幻灯片');
      page.setAttribute('aria-label', `第 ${index + 1} 页，共 ${result.pages.length} 页`);
      page.remove();
      return { page, section, part, label: label.slice(0, 60) };
    });
    return { slides, rule, config: result.config };
  } finally {
    host.remove();
  }
}
