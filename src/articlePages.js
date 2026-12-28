/**
 * Pages an already rendered article by its real layout. The same page nodes
 * are shown in the preview and drawn into exported images.
 */

export const PAGE_PRESETS = {
  linkedin: { label: 'LinkedIn 4:5', width: 1080, height: 1350 },
  square: { label: '1:1', width: 1080, height: 1080 },
  wide: { label: '16:9', width: 1920, height: 1080 },
  custom: { label: '自定义', width: 1080, height: 1350 },
};

export const DEFAULT_PAGE_CONFIG = {
  preset: 'linkedin',
  width: 1080,
  height: 1350,
  resolution: 'standard',
  margin: 72,
  pageNumbers: true,
  format: 'jpeg',
  quality: 0.95,
  background: '#FFFFFF',
};

const clamp = (value, min, max, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
};

export function normalizePageConfig(input = {}) {
  const preset = PAGE_PRESETS[input.preset] ? input.preset : DEFAULT_PAGE_CONFIG.preset;
  const base = PAGE_PRESETS[preset];
  const width = preset === 'custom' ? clamp(input.width, 320, 4096, base.width) : base.width;
  const height = preset === 'custom' ? clamp(input.height, 320, 4096, base.height) : base.height;
  const quality = Number(input.quality);
  return {
    preset,
    width,
    height,
    resolution: input.resolution === 'hd' ? 'hd' : 'standard',
    margin: clamp(input.margin, 24, Math.floor(Math.min(width, height) / 3), DEFAULT_PAGE_CONFIG.margin),
    pageNumbers: input.pageNumbers !== false,
    format: input.format === 'png' ? 'png' : 'jpeg',
    quality: Number.isFinite(quality) ? Math.min(1, Math.max(0.5, quality)) : DEFAULT_PAGE_CONFIG.quality,
    background: /^#[\da-f]{6}$/i.test(input.background || '') ? input.background : DEFAULT_PAGE_CONFIG.background,
  };
}

export function pagePixels(config) {
  const scale = config.resolution === 'hd' ? 2 : 1;
  return { width: config.width * scale, height: config.height * scale, scale };
}

const HEADING = /^H[1-6]$/;

function flowChildren(article) {
  return [...article.children].filter((node) => !node.matches('[data-page-break], [data-wechat-strip]'));
}

function isBreak(node) {
  return node?.nodeType === 1 && node.hasAttribute('data-page-break');
}

/** Split a paragraph at the last line that fits, using the rendered line boxes. */
function splitParagraph(paragraph, limit, top) {
  const lines = [];
  const walker = paragraph.ownerDocument.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = walker.currentNode;
    for (let i = 0; i < text.nodeValue.length; i++) {
      const range = paragraph.ownerDocument.createRange();
      range.setStart(text, i);
      range.setEnd(text, i + 1);
      const box = range.getBoundingClientRect();
      if (!box.height) continue;
      const line = lines.find((item) => Math.abs(item.top - box.top) < 2);
      if (line) line.end = { node: text, offset: i + 1 };
      else lines.push({ top: box.top, bottom: box.bottom, end: { node: text, offset: i + 1 } });
    }
  }
  // A glyph box is shorter than its line, so a line fits only when the following line also starts inside the limit.
  let fit = null;
  for (let i = 0; i < lines.length - 1; i++) {
    if (lines[i + 1].top - top <= limit + 0.5) fit = lines[i];
    else break;
  }
  if (!fit) return null;
  const range = paragraph.ownerDocument.createRange();
  range.setStart(paragraph, 0);
  range.setEnd(fit.end.node, fit.end.offset);
  const head = paragraph.cloneNode(false);
  head.append(range.cloneContents());
  const tailRange = paragraph.ownerDocument.createRange();
  tailRange.setStart(fit.end.node, fit.end.offset);
  tailRange.setEnd(paragraph, paragraph.childNodes.length);
  const tail = paragraph.cloneNode(false);
  tail.append(tailRange.cloneContents());
  if (!head.textContent.trim() || !tail.textContent.trim()) return null;
  return { head, tail };
}

function splitTable(section, limit, top) {
  const table = section.querySelector('table');
  const head = table?.tHead;
  const rows = [...(table?.tBodies[0]?.rows || [])];
  if (!table || rows.length < 2) return null;
  const sectionTop = section.getBoundingClientRect().top;
  let count = 0;
  for (const row of rows) {
    if (row.getBoundingClientRect().bottom - sectionTop > limit - (top - sectionTop) + 1 && count) break;
    if (row.getBoundingClientRect().bottom - top <= limit + 1) count++;
    else break;
  }
  if (count < 1 || count >= rows.length) return null;
  const make = (slice) => {
    const copy = section.cloneNode(false);
    const next = table.cloneNode(false);
    if (head) next.append(head.cloneNode(true));
    const body = table.tBodies[0].cloneNode(false);
    slice.forEach((row) => body.append(row.cloneNode(true)));
    next.append(body);
    copy.append(next);
    return copy;
  };
  return { head: make(rows.slice(0, count)), tail: make(rows.slice(count)) };
}

function codeLines(code) {
  const lines = [[]];
  const walk = (node, stack) => {
    if (node.nodeType === 3) {
      node.nodeValue.split('\n').forEach((part, index) => {
        if (index) lines.push([]);
        if (!part) return;
        let parent = lines.at(-1);
        const built = [];
        for (const wrap of stack) {
          const span = wrap.cloneNode(false);
          built.push(span);
        }
        let host = null;
        for (const span of built) {
          if (host) host.append(span);
          else parent.push(span);
          host = span;
        }
        (host || { append: (text) => parent.push(text) }).append(node.ownerDocument.createTextNode(part));
      });
      return;
    }
    if (node.nodeType !== 1) return;
    for (const child of node.childNodes) walk(child, [...stack, node]);
  };
  for (const child of code.childNodes) walk(child, []);
  return lines.filter((line, index, all) => line.length || index < all.length - 1);
}

function splitCode(card, limit, top) {
  const pre = card.querySelector('pre');
  const code = pre?.querySelector('code');
  if (!code) return null;
  const lines = codeLines(code);
  if (lines.length < 2) return null;
  const lineHeight = parseFloat(getComputedStyle(code).lineHeight) || 20;
  const used = pre.getBoundingClientRect().top - top + parseFloat(getComputedStyle(pre).paddingTop);
  const room = Math.floor((limit - used - parseFloat(getComputedStyle(pre).paddingBottom)) / lineHeight);
  if (room < 1 || room >= lines.length) return null;
  const make = (slice) => {
    const copy = card.cloneNode(true);
    const target = copy.querySelector('code');
    target.replaceChildren();
    slice.forEach((line, index) => {
      if (index) target.append(card.ownerDocument.createTextNode('\n'));
      line.forEach((node) => target.append(node.cloneNode(true)));
    });
    return copy;
  };
  return { head: make(lines.slice(0, room)), tail: make(lines.slice(room)) };
}

function splitList(list, limit, top) {
  const items = [...list.children].filter((node) => node.localName === 'li');
  if (items.length < 2) return null;
  let count = 0;
  for (const item of items) {
    if (item.getBoundingClientRect().bottom - top <= limit + 1) count++;
    else break;
  }
  if (count < 1 || count >= items.length) return null;
  const make = (slice, start) => {
    const copy = list.cloneNode(false);
    if (list.localName === 'ol') copy.setAttribute('start', String(start));
    slice.forEach((item) => copy.append(item.cloneNode(true)));
    return copy;
  };
  const start = Number(list.getAttribute('start') || 1);
  return { head: make(items.slice(0, count), start), tail: make(items.slice(count), start + count) };
}

function shrinkImage(figure, limit) {
  const image = figure.matches('img') ? figure : figure.querySelector('img');
  if (!image) return false;
  const height = figure.getBoundingClientRect().height;
  if (height <= limit) return false;
  const ratio = Math.max(0.2, (limit - 8) / height);
  figure.style.maxHeight = `${limit}px`;
  image.style.maxHeight = `${Math.floor(limit * ratio)}px`;
  image.style.width = 'auto';
  image.style.maxWidth = '100%';
  image.style.height = 'auto';
  image.style.objectFit = 'contain';
  return true;
}

function pageShell(article, config, index, total) {
  const page = article.ownerDocument.createElement('section');
  page.className = 'article-page';
  page.dataset.page = String(index);
  page.style.cssText = `box-sizing:border-box;width:${config.width}px;height:${config.height}px;padding:${config.margin}px;background:${config.background};position:relative;overflow:hidden;`;
  const body = article.cloneNode(false);
  body.removeAttribute('id');
  body.style.margin = '0';
  body.style.width = '100%';
  page.append(body);
  if (config.pageNumbers) {
    const mark = article.ownerDocument.createElement('div');
    mark.className = 'article-page-number';
    mark.textContent = `${index} / ${total}`;
    mark.style.cssText = `position:absolute;left:${config.margin}px;right:${config.margin}px;bottom:${Math.max(16, config.margin / 3)}px;text-align:center;font: 500 14px/1.2 Inter, "Noto Sans SC", sans-serif;color:#6B7280;`;
    page.append(mark);
  }
  return { page, body };
}

/**
 * Lay the article out at the page content width and cut it into pages.
 * Manual breaks always start a new page. The result is stable for the same
 * article, fonts and configuration.
 */
export function paginateArticle(article, rawConfig) {
  const config = normalizePageConfig(rawConfig);
  const host = article.ownerDocument.createElement('div');
  host.style.cssText = `position:fixed;left:-12000px;top:0;width:${config.width - config.margin * 2}px;`;
  const measure = article.cloneNode(true);
  measure.querySelectorAll('[data-wechat-strip]').forEach((node) => node.remove());
  host.append(measure);
  article.ownerDocument.body.append(host);

  const limit = config.height - config.margin * 2 - (config.pageNumbers ? 28 : 0);
  const pages = [];
  let current = [];
  const queue = [...measure.childNodes].filter((node) => node.nodeType === 1);
  const column = measure.cloneNode(false);
  host.replaceChildren(column);
  const used = () => column.getBoundingClientRect().height;
  const commit = () => {
    if (!current.length) return;
    pages.push(current);
    current = [];
    column.replaceChildren();
  };

  while (queue.length) {
    const node = queue.shift();
    if (isBreak(node)) {
      commit();
      continue;
    }
    if (node.matches('[data-wechat-strip]')) continue;

    const follower = queue.find((item) => !isBreak(item));
    if (HEADING.test(node.tagName) && follower && current.length) {
      column.append(node, follower);
      const together = used() <= limit + 1;
      node.remove();
      follower.remove();
      if (!together) commit();
    }

    column.append(node);
    if (used() <= limit + 1) {
      current.push(node);
      continue;
    }
    node.remove();

    if (current.length) {
      commit();
      queue.unshift(node);
      continue;
    }

    column.append(node);
    const top = column.getBoundingClientRect().top;
    const split = node.matches('p') ? splitParagraph(node, limit, top)
      : node.matches('.article-table') ? splitTable(node, limit, top)
        : node.matches('.wechat-code-card') ? splitCode(node, limit, top)
          : node.matches('ul, ol') ? splitList(node, limit, top)
            : null;
    node.remove();
    if (split) {
      current.push(split.head);
      commit();
      queue.unshift(split.tail);
      continue;
    }
    if (node.matches('figure, img, .article-image')) shrinkImage(node, limit);
    current.push(node);
    commit();
  }
  commit();
  host.remove();

  const built = (pages.length ? pages : [[]]).map((nodes, index, all) => {
    const { page, body } = pageShell(article, config, index + 1, all.length);
    nodes.forEach((node) => body.append(node.cloneNode(true)));
    return page;
  });
  return { config, pages: built };
}

export function scalePage(page, scale) {
  if (scale === 1) return page;
  const copy = page.cloneNode(true);
  const walk = (node) => {
    if (node.style) {
      for (const property of [...node.style]) {
        const value = node.style.getPropertyValue(property);
        const scaled = value.replace(/(-?(?:\d*\.)?\d+)px\b/g, (_, length) => `${Number(length) * scale}px`);
        if (scaled !== value) node.style.setProperty(property, scaled);
      }
    }
    [...node.children].forEach(walk);
  };
  walk(copy);
  copy.style.width = `${parseFloat(page.style.width) * scale}px`;
  copy.style.height = `${parseFloat(page.style.height) * scale}px`;
  return copy;
}
