/**
 * Turns a copy of the rendered article into slides. The article itself, and
 * with it everything that is copied or exported, stays untouched.
 */

import { pageContentHeight, pageOverflow, paginateLoadedArticle, settleImages, squeezePage } from './articlePages.js';
import { describeRule, findHeading, splitRule, splitSections } from './slideDeck.js';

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
    const href = link.getAttribute('href').trim();
    if (href.startsWith('#')) return;
    // A path relative to the draft leads nowhere from here.
    if (!/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href)) {
      link.removeAttribute('href');
      return;
    }
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
  });
  return source;
}

const fragmentOf = (href) => {
  try { return decodeURIComponent(href.slice(1)); } catch { return href.slice(1); }
};

/**
 * Point every #link at a marker on the block it leads to. Links that lead
 * nowhere stop being links, so that a click on them turns the page.
 */
function resolveAnchors(source, headings) {
  const links = [...source.querySelectorAll('a[href^="#"]')];
  if (!links.length) return;
  const byId = new Map();
  for (const node of source.querySelectorAll('[id], [data-slide-target], a[name]')) {
    const id = node.getAttribute('id') || node.getAttribute('data-slide-target') || node.getAttribute('name');
    if (id && !byId.has(id)) byId.set(id, node);
  }
  const titles = headings?.length
    ? headings.map(({ id, text }) => ({ node: byId.get(id), text })).filter(({ node }) => node)
    : [...source.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((node) => ({ node, text: textOf(node) }));
  const blocks = [...source.children];
  const shows = (block) => !block.matches('[data-page-break], hr, .article-divider') && hasContent(block);
  let count = 0;
  for (const link of links) {
    const fragment = fragmentOf(link.getAttribute('href').trim());
    let target = fragment ? byId.get(fragment) : null;
    if (!target && fragment) target = titles[findHeading(fragment, titles.map(({ text }) => text), link.textContent)]?.node;
    if (target) {
      let top = target;
      while (top.parentElement !== source) top = top.parentElement;
      // An empty anchor marks the block after it.
      if (!shows(top)) target = blocks.slice(blocks.indexOf(top) + 1).find(shows) || blocks.slice(0, blocks.indexOf(top)).reverse().find(shows);
    }
    if (!target) {
      link.removeAttribute('href');
      continue;
    }
    if (!target.hasAttribute('data-slide-anchor')) target.setAttribute('data-slide-anchor', String(++count));
    link.setAttribute('href', `#slide-anchor-${target.getAttribute('data-slide-anchor')}`);
  }
}

/** Index of the slide a resolved #link leads to, or -1. */
export function slideOfAnchor(slides, href) {
  const mark = /^#slide-anchor-(\d+)$/.exec(href)?.[1];
  return mark ? slides.findIndex(({ page }) => page.querySelector(`[data-slide-anchor="${mark}"]`)) : -1;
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
    // Long formulas inside text give way on their own; the text around them keeps its size.
    for (const formula of node.querySelectorAll('.article-inline-math svg')) {
      if (formula.closest('td, th')) continue;
      const host = formula.closest('p, li, blockquote, div, section') || node;
      const edge = getComputedStyle(host);
      const space = Math.floor(host.clientWidth - px(edge.paddingLeft) - px(edge.paddingRight) - 6);
      if (space <= 0 || formula.getBoundingClientRect().width <= space) continue;
      force(formula, 'width', `${space}px`);
      force(formula, 'max-width', 'none');
      force(formula, 'height', 'auto');
      force(formula, 'vertical-align', 'middle');
      // Glyph edges reach past the box and would count as overflow of the paragraph.
      force(formula, 'overflow', 'hidden');
    }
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
  host.setAttribute('data-slide-measure', '');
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

const sectionOf = (page) => {
  const marked = page.firstElementChild.querySelector('[data-slide-section]');
  return marked ? Number(marked.getAttribute('data-slide-section')) : -1;
};

// A section this much too long for one slide is shown a little smaller instead of being cut.
const SHRINK = 0.8;

/** Put the content of a larger sheet, scaled down, on a sheet of the usual size. */
function shrinkInto(page, from, to) {
  const body = page.firstElementChild;
  const ratio = (to.width - to.margin * 2) / (from.width - from.margin * 2);
  const custom = page.style.getPropertyPriority('width');
  for (const [name, value] of [['width', to.width], ['height', to.height], ['padding', to.margin]]) page.style.setProperty(name, `${value}px`, custom);
  const frame = page.ownerDocument.createElement('div');
  frame.setAttribute('data-slide-shrunk', '');
  const inner = page.ownerDocument.createElement('div');
  inner.style.cssText = `display:flow-root;width:${from.width - from.margin * 2}px;transform:scale(${ratio});transform-origin:top left;`;
  inner.append(...body.childNodes);
  frame.append(inner);
  body.append(frame);
  frame.style.height = `${Math.ceil(inner.getBoundingClientRect().height * ratio)}px`;
  return page;
}

/**
 * Lay `article` out as slides. `sheet` comes from `slideSheet`.
 * Resolves to { slides: [{ page, section, part, label }], rule, config }.
 */
export async function layOutSlides(article, sheet, { split = 'auto', dark = false, customCss = false, headings = null } = {}) {
  const source = slideSource(article);
  resolveAnchors(source, headings);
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

    const options = { dark, customCss, slides: true };
    const result = await paginateLoadedArticle(source, config, options);
    const limit = pageContentHeight(result.config);
    host.replaceChildren(...result.pages);
    await settleImages(host);

    const heights = result.pages.map((page) => page.firstElementChild.getBoundingClientRect().height);
    const groups = [];
    result.pages.forEach((page, i) => {
      const section = sectionOf(page);
      if (groups.at(-1)?.section === section) groups.at(-1).pages.push({ page, height: heights[i] });
      else groups.push({ section, pages: [{ page, height: heights[i] }] });
    });
    // Long articles stop polishing after a while, so that the show starts promptly.
    const deadline = performance.now() + 600;
    const relay = async (section, shape, fill = 0) => {
      const part = source.cloneNode(false);
      for (const node of source.children) {
        if (node.getAttribute('data-slide-section') === String(section)) part.append(node.cloneNode(true));
      }
      const again = await paginateLoadedArticle(part, { ...config, ...shape }, { ...options, fill });
      host.append(...again.pages);
      await Promise.all(again.pages.map((page) => settleImages(page)));
      return again;
    };
    const pages = [];
    for (const { section, pages: group } of groups) {
      let chosen = group.map(({ page }) => page);
      const total = group.reduce((sum, { height }) => sum + height, 0);
      const polish = section >= 0 && performance.now() < deadline;
      if (polish && group.length === 2 && total <= limit / SHRINK) {
        const ratio = Math.max(SHRINK, Math.min(0.95, (limit / total) * 0.97));
        const again = await relay(section, { width: Math.round(config.width / ratio), height: Math.round(config.height / ratio), margin: Math.round(config.margin / ratio) });
        if (again.pages.length === 1) chosen = [shrinkInto(again.pages[0], again.config, result.config)];
        else again.pages.forEach((page) => page.remove());
      }
      // Spread the content when the last slide of a section holds only a line or two.
      // The sheet keeps its size here, so that no picture or formula gets smaller.
      if (polish && chosen.length > 1 && group.at(-1).height < limit * 0.3) {
        const even = total / group.length;
        const tries = [...new Set([even * 1.08, even * 1.2, (even + limit) / 2, limit * 0.9].map(Math.ceil))].sort((a, b) => a - b);
        for (const fill of tries) {
          if (fill >= limit - 8) break;
          const again = await relay(section, {}, fill);
          const last = again.pages.at(-1).firstElementChild.getBoundingClientRect().height;
          if (again.pages.length === group.length && last > group.at(-1).height + 8) {
            chosen = again.pages;
            break;
          }
          again.pages.forEach((page) => page.remove());
        }
      }
      if (chosen[0] !== group[0].page) group.forEach(({ page }) => page.remove());
      pages.push(...chosen);
    }
    result.pages = pages;
    host.replaceChildren(...pages);

    let previous = -1;
    let part = 0;
    let title = '';
    const slides = result.pages.map((page, index) => {
      const body = page.firstElementChild;
      const section = sectionOf(page) >= 0 ? sectionOf(page) : Math.max(0, previous);
      part = section === previous ? part + 1 : 0;
      previous = section;
      const heading = body.querySelector('h1, h2, h3, h4, h5, h6');
      let label = labelOf(body);
      if (heading || !part) title = heading ? label : '';
      else if (title) label = `${title}（续）`;

      if (pageOverflow(page, result.config) > 1) squeezePage(page, result.config);
      const kids = [...body.children];
      const next = result.pages[index + 1];
      const alone = !part && !(next && sectionOf(next) === section);
      const cover = alone && kids.length > 0 && kids.every((kid) => headingLevel(kid) || kid.matches('.article-brand-header'));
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
