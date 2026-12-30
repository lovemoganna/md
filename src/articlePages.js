/**
 * Pages an already rendered article by its real layout. The same page nodes
 * are shown in the preview and drawn into exported images.
 */

import { sameLine, textSegments, unionBox } from './textLines.js';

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
const ATOMIC = 'img, svg, canvas, video, audio, iframe, hr, br, input, button, [role="math"], [data-code-line-number], [data-page-scaled]';
const MEDIA = 'img, svg, canvas, video, iframe, [role="math"]';

const force = (node, property, value) => node.style.setProperty(property, value, 'important');
const px = (value) => parseFloat(value) || 0;

function isBreak(node) {
  return node?.nodeType === 1 && node.hasAttribute('data-page-break');
}

const isHeading = (node) => node?.nodeType === 1 && HEADING.test(node.tagName);
const isBlank = (node) => node.nodeType === 8 || (node.nodeType === 3 && !node.nodeValue.trim());
const hasContent = (node) => Boolean(node.textContent.trim()) || (node.nodeType === 1 && (node.matches(MEDIA) || Boolean(node.querySelector(MEDIA))));

function isInline(node) {
  if (node.nodeType !== 1) return true;
  const display = getComputedStyle(node).display;
  return display.startsWith('inline') || display === 'contents' || node.localName === 'br';
}

/** Clone the content of `root` between two boundary points, keeping the wrappers around them. */
function slice(root, from, to) {
  const range = root.ownerDocument.createRange();
  range.setStart(from[0], from[1]);
  range.setEnd(to[0], to[1]);
  const copy = root.cloneNode(false);
  copy.append(range.cloneContents());
  return copy;
}

function cut(root, end, start = end) {
  const head = slice(root, [root, 0], end);
  const tail = slice(root, start, [root, root.childNodes.length]);
  return hasContent(head) && hasContent(tail) ? { head, tail } : null;
}

const indexOf = (node) => [...node.parentNode.childNodes].indexOf(node);
const before = (node) => [node.parentNode, indexOf(node)];
const after = (node) => [node.parentNode, indexOf(node) + 1];

/** Rendered lines and inline objects inside `root`, in reading order. */
function lineAtoms(root, stopBelow = Infinity) {
  const atoms = [];
  const walk = (node) => {
    for (const child of node.childNodes) {
      if (atoms.length && atoms.at(-1).top > stopBelow) return;
      if (child.nodeType === 3) {
        for (const piece of textSegments(child)) {
          atoms.push({ top: piece.top, bottom: piece.bottom, end: [child, piece.end], start: [child, piece.start] });
        }
      } else if (child.nodeType === 1) {
        if (child.matches(ATOMIC) || (child.localName === 'table')) {
          const box = child.getBoundingClientRect();
          if (box.height && child.localName !== 'br') atoms.push({ top: box.top, bottom: box.bottom, end: after(child), start: before(child), atomic: child });
        } else if (getComputedStyle(child).display !== 'none') {
          walk(child);
        }
      }
    }
  };
  walk(root);
  return atoms;
}

function groupLines(atoms) {
  const lines = [];
  for (const atom of atoms) {
    const line = lines.at(-1);
    if (line && (sameLine(line, atom) || atom.bottom <= line.bottom)) {
      line.bottom = Math.max(line.bottom, atom.bottom);
      line.top = Math.min(line.top, atom.top);
      line.end = atom.end;
    } else {
      lines.push({ ...atom });
    }
  }
  return lines;
}

function lineGap(node) {
  const style = getComputedStyle(node);
  const size = px(style.fontSize) || 16;
  return { size, height: px(style.lineHeight) || size * 1.4 };
}

function splitLines(node, bottom, minimum = 1) {
  const lines = groupLines(lineAtoms(node, bottom));
  const { height } = lineGap(node);
  let count = 0;
  while (count < lines.length) {
    const line = lines[count];
    const leading = Math.max(0, (height - (line.bottom - line.top)) / 2);
    if (line.bottom + leading > bottom) break;
    count++;
  }
  if (count < minimum || count >= lines.length) return null;
  return cut(node, lines[count - 1].end);
}

function trailingSpace(node) {
  const style = getComputedStyle(node);
  return px(style.paddingBottom) + px(style.borderBottomWidth);
}

function isLead(node, parent) {
  if (node.nodeType !== 1) return false;
  if (isHeading(node) || node.localName === 'summary') return true;
  if (parent.matches('.article-callout, .article-notes, .article-footnotes')) return node === parent.firstElementChild;
  return false;
}

function splitBlocks(node, bottom, minimum) {
  const kids = [...node.childNodes];
  const inner = bottom - trailingSpace(node);
  let at = -1;
  for (let i = 0; i < kids.length; i++) {
    const kid = kids[i];
    if (isBlank(kid)) continue;
    let low;
    if (kid.nodeType === 1) {
      const box = kid.getBoundingClientRect();
      if (!box.height && !box.width) continue;
      low = box.bottom;
    } else if (kid.nodeType === 3) {
      low = textSegments(kid).at(-1)?.bottom ?? -Infinity;
    } else continue;
    if (low > inner) {
      at = i;
      break;
    }
  }
  if (at < 0) return null;
  const kid = kids[at];
  const earlier = kids.slice(0, at).filter((item) => !isBlank(item) && hasContent(item));
  const solid = earlier.some((item) => !isLead(item, node));

  let parts = null;
  if (kid.nodeType === 1 && !isInline(kid)) {
    parts = splitNode(kid, inner, solid ? 2 : minimum);
    if (parts) {
      const head = slice(node, [node, 0], [node, at]);
      head.append(parts.head);
      const tail = slice(node, [node, at + 1], [node, kids.length]);
      tail.prepend(parts.tail);
      parts = { head, tail };
    }
  } else {
    parts = splitLines(node, inner, minimum);
  }
  if (!parts) {
    // A title stays with what follows it.
    let stop = at;
    while (stop > 0 && (isBlank(kids[stop - 1]) || isLead(kids[stop - 1], node))) stop--;
    if (!kids.slice(0, stop).some((item) => !isBlank(item) && hasContent(item))) return null;
    parts = cut(node, [node, stop]);
  }
  if (!parts) return null;
  if (node.localName === 'ol') {
    const start = Number(node.getAttribute('start') || 1);
    const done = [...parts.head.children].filter((item) => item.localName === 'li').length;
    const shared = kid.localName === 'li' && parts.tail.firstElementChild?.hasAttribute('data-page-continued');
    parts.tail.setAttribute('start', String(start + done - (shared ? 1 : 0)));
  }
  return parts;
}

function splitTable(table, bottom) {
  const rows = [...table.tBodies].flatMap((body) => [...body.rows]);
  if (!rows.length) return null;
  let count = 0;
  while (count < rows.length && rows[count].getBoundingClientRect().bottom <= bottom) count++;
  if (count >= rows.length) return null;

  const make = (slice_) => {
    const copy = table.cloneNode(false);
    for (const child of table.children) {
      if (child.localName === 'colgroup' || child.localName === 'thead') copy.append(child.cloneNode(true));
    }
    const body = table.tBodies[0].cloneNode(false);
    slice_.forEach((row) => body.append(row.cloneNode(true)));
    copy.append(body);
    return copy;
  };
  const finish = (headRows, tailRows) => {
    const head = make(headRows);
    if (table.caption) head.prepend(table.caption.cloneNode(true));
    const tail = make(tailRows);
    if (table.tFoot) tail.append(table.tFoot.cloneNode(true));
    return { head, tail };
  };
  if (count) return finish(rows.slice(0, count), rows.slice(count));

  // One row taller than the room left: continue each cell on the next page.
  const row = rows[0];
  const headRow = row.cloneNode(false);
  const tailRow = row.cloneNode(false);
  let moved = false;
  for (const cell of row.cells) {
    const room = bottom - trailingSpace(cell);
    const lines = groupLines(lineAtoms(cell));
    const last = lines.at(-1);
    if (!last || last.bottom <= room) {
      headRow.append(cell.cloneNode(true));
      tailRow.append(cell.cloneNode(false));
      continue;
    }
    const parts = splitLines(cell, room, 2);
    if (!parts) return null;
    headRow.append(parts.head);
    tailRow.append(parts.tail);
    moved = true;
  }
  return moved ? finish([headRow], [tailRow, ...rows.slice(1)]) : null;
}

/** Source lines of a code element as boundary points. */
function codeLines(code) {
  const lines = [];
  let start = [code, 0];
  const walk = (node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        const value = child.nodeValue;
        for (let i = value.indexOf('\n'); i >= 0; i = value.indexOf('\n', i + 1)) {
          lines.push({ start, end: [child, i] });
          start = [child, i + 1];
        }
      } else if (child.nodeType === 1) {
        if (child.localName === 'table') {
          for (const row of child.rows) {
            lines.push({ start, end: after(row), row });
            start = after(row);
          }
        } else if (child.localName === 'br') {
          lines.push({ start, end: before(child) });
          start = after(child);
        } else if (!child.matches(ATOMIC)) walk(child);
      }
    }
  };
  walk(code);
  lines.push({ start, end: [code, code.childNodes.length] });
  return lines;
}

function splitCode(card, bottom, minimum) {
  const pre = card.localName === 'pre' ? card : card.querySelector('pre');
  if (!pre) return null;
  const code = pre.querySelector(':scope > code') || pre;
  let room = bottom;
  for (let node = code; node; node = node === card ? null : node.parentElement) room -= trailingSpace(node);
  const { height } = lineGap(code);
  const lines = codeLines(code);
  const range = code.ownerDocument.createRange();
  const low = (line) => {
    if (line.row) return line.row.getBoundingClientRect().bottom;
    range.setStart(...line.start);
    range.setEnd(...line.end);
    const box = unionBox(range.getClientRects());
    return box ? box.bottom + Math.max(0, (height - (box.bottom - box.top)) / 2) : null;
  };
  // Blank lines have no box; measure the nearest line above them.
  const measure = (i) => {
    for (let j = i; j >= 0; j--) {
      const value = low(lines[j]);
      if (value !== null) return value + (i - j) * height;
    }
    return code.getBoundingClientRect().top + (i + 1) * height;
  };
  let lo = 0;
  let hi = lines.length;
  while (lo < hi) {
    const middle = (lo + hi) >> 1;
    if (measure(middle) <= room) lo = middle + 1;
    else hi = middle;
  }
  let parts = null;
  if (lo >= lines.length) lo = lines.length - 1;
  if (lo >= Math.min(minimum, 3) && lo > 0) {
    const inner = cut(code, lines[lo - 1].end, lines[lo].start);
    parts = inner;
  }
  if (!parts && (lo === 0 || minimum <= 1)) parts = splitLines(code, room, minimum);
  if (!parts) return null;
  if (code === card) return parts;
  const wrap = (content) => {
    const copy = card.cloneNode(true);
    const target = card === pre ? copy : copy.querySelector('pre');
    (target.querySelector(':scope > code') || target).replaceChildren(...content.childNodes);
    return copy;
  };
  return { head: wrap(parts.head), tail: wrap(parts.tail) };
}

function splitNode(node, bottom, minimum = 1) {
  if (node.nodeType !== 1 || node.matches(ATOMIC) || node.matches('figure')) return null;
  let parts;
  if (node.localName === 'table') parts = splitTable(node, bottom);
  else if (node.matches('.wechat-code-card, pre')) parts = splitCode(node, bottom, minimum);
  else if (node.localName === 'details' && !node.open) parts = null;
  else {
    const style = getComputedStyle(node);
    const kids = [...node.children];
    const sideBySide = /grid/.test(style.display) || (/flex/.test(style.display) && !style.flexDirection.startsWith('column'));
    if (sideBySide) {
      parts = kids.length === 1 ? splitBlocks(node, bottom, minimum) : null;
    } else if (kids.some((kid) => !isInline(kid) && getComputedStyle(kid).display !== 'none')) {
      parts = splitBlocks(node, bottom, minimum);
    } else {
      parts = splitLines(node, bottom - trailingSpace(node), minimum);
    }
  }
  if (!parts) return null;
  if (node.localName === 'details' && !parts.tail.querySelector(':scope > summary')) {
    // Without a summary the browser would invent a "Details" label.
    const rest = node.ownerDocument.createElement('div');
    for (const { name, value } of parts.tail.attributes) if (name !== 'open') rest.setAttribute(name, value);
    rest.append(...parts.tail.childNodes);
    parts.tail = rest;
  }
  parts.tail.removeAttribute('id');
  parts.tail.setAttribute('data-page-continued', '');
  if (node.localName === 'li') force(parts.tail, 'list-style-type', 'none');
  if (px(getComputedStyle(node).textIndent)) force(parts.tail, 'text-indent', '0');
  return parts;
}

/** Shrink a block that cannot be cut, keeping its proportions. */
function scaleBlock(node, ratio, width, height) {
  const doc = node.ownerDocument;
  const frame = doc.createElement('div');
  frame.setAttribute('data-page-scaled', '');
  frame.style.cssText = `position:relative;overflow:hidden;width:100%;height:${Math.ceil(height * ratio)}px;`;
  const inner = doc.createElement('div');
  inner.style.cssText = `display:flow-root;width:${width}px;transform:scale(${ratio});transform-origin:top left;`;
  node.replaceWith(frame);
  inner.append(node);
  frame.append(inner);
  return frame;
}

function fitHeight(node, limit) {
  const images = node.matches('img') ? [node] : [...node.querySelectorAll('img')];
  const height = () => {
    const style = getComputedStyle(node);
    return node.getBoundingClientRect().height + px(style.marginTop) + px(style.marginBottom);
  };
  if (images.length === 1) {
    const image = images[0];
    const own = image.getBoundingClientRect().height;
    const room = Math.floor(limit - (height() - own) - 2);
    if (room > limit * 0.3) {
      force(image, 'max-height', `${room}px`);
      force(image, 'height', 'auto');
      force(image, 'width', 'auto');
      force(image, 'max-width', '100%');
      force(image, 'object-fit', 'contain');
      if (height() <= limit) return node;
    }
  }
  const box = node.getBoundingClientRect();
  const total = height();
  const ratio = Math.max(0.05, Math.floor(((limit - 2) / total) * 1000) / 1000);
  return scaleBlock(node, ratio, Math.ceil(box.width), total);
}

function contentWidth(node) {
  const style = getComputedStyle(node);
  return node.clientWidth - px(style.paddingLeft) - px(style.paddingRight);
}

function shrinkFonts(root, ratio) {
  const nodes = [root, ...root.querySelectorAll('*')].filter((node) => node.style && !(node instanceof SVGElement));
  const sizes = nodes.map((node) => px(getComputedStyle(node).fontSize));
  nodes.forEach((node, i) => {
    if (sizes[i]) force(node, 'font-size', `${Math.floor(sizes[i] * ratio * 10) / 10}px`);
  });
}

/** A page cannot scroll, so wide content is fitted before it is measured. */
function fitWidth(root) {
  root.querySelectorAll('[role="math"] svg').forEach((formula) => {
    const host = formula.closest('.article-math') || formula.closest('p, li, td, th, div, section');
    if (!host) return;
    const room = contentWidth(host);
    if (room > 0 && formula.getBoundingClientRect().width > room) {
      force(formula, 'max-width', '100%');
      force(formula, 'height', 'auto');
      force(formula, 'vertical-align', 'middle');
    }
  });

  root.querySelectorAll('table').forEach((table) => {
    if (table.closest('pre') || table.parentElement.closest('table')) return;
    const host = table.parentElement;
    const room = contentWidth(host);
    const wide = () => table.getBoundingClientRect().width > room + 1;
    if (room <= 0 || !wide()) return;
    const cells = [...table.querySelectorAll('th, td')];
    cells.forEach((cell) => {
      force(cell, 'overflow-wrap', 'anywhere');
      force(cell, 'word-break', 'break-word');
      force(cell, 'white-space', 'normal');
      force(cell, 'min-width', '0');
    });
    const columns = Math.max(1, ...[...table.rows].map((row) => row.cells.length));
    if (room / columns < 110) {
      cells.forEach((cell) => {
        const side = Math.max(1, Math.min(px(getComputedStyle(cell).paddingLeft), Math.floor(room / columns / 12)));
        force(cell, 'padding-left', `${side}px`);
        force(cell, 'padding-right', `${side}px`);
      });
      const size = px(getComputedStyle(cells[0] || table).fontSize) || 14;
      const wanted = Math.max(9, Math.min(size, (room / columns) / 4.5));
      if (wanted < size) shrinkFonts(table, wanted / size);
    }
    if (wide()) {
      force(table, 'table-layout', 'fixed');
      force(table, 'width', '100%');
      force(table, 'min-width', '0');
    }
  });

  root.querySelectorAll('pre').forEach((pre) => {
    const code = pre.querySelector(':scope > code') || pre;
    const nodes = code === pre ? [pre] : [pre, code];
    const wrap = () => nodes.forEach((node) => {
      force(node, 'white-space', 'pre-wrap');
      force(node, 'word-break', 'normal');
      force(node, 'overflow-wrap', 'anywhere');
    });
    const drawing = pre.parentElement.hasAttribute('data-code-diagram') || code.querySelector('[data-code-ascii-table]');
    const style = getComputedStyle(code);
    if (/pre-wrap|pre-line|break-spaces/.test(style.whiteSpace) && !drawing) {
      wrap();
      return;
    }
    const side = px(style.paddingLeft) + px(style.paddingRight);
    const available = (code === pre ? pre.clientWidth : pre.clientWidth - px(getComputedStyle(pre).paddingLeft) - px(getComputedStyle(pre).paddingRight)) - side;
    const needed = () => Math.max(code.scrollWidth, code === pre ? 0 : code.getBoundingClientRect().width) - side;
    if (available <= 0 || needed() <= available + 1) return;
    const ratio = available / needed();
    if (drawing || ratio >= 0.8) {
      shrinkFonts(pre, Math.max(ratio, 0.4) * 0.98);
      if (needed() <= available + 1) return;
      if (drawing) {
        code.querySelectorAll('[data-code-ascii-table] td, [data-code-ascii-table] span').forEach((cell) => {
          force(cell, 'white-space', 'pre-wrap');
          force(cell, 'min-width', '0');
          force(cell, 'overflow-wrap', 'anywhere');
        });
      }
    }
    wrap();
  });

  root.querySelectorAll('.article-table, .article-math, pre, pre > code').forEach((node) => force(node, 'overflow', 'hidden'));
  root.querySelectorAll('img, video, canvas').forEach((node) => {
    if (node.getBoundingClientRect().width > root.clientWidth + 1) {
      force(node, 'max-width', '100%');
      force(node, 'height', 'auto');
    }
  });
}

/** Top-level blocks. Loose text and inline runs get a wrapper so they are kept. */
function flowBlocks(article) {
  const blocks = [];
  let run = null;
  for (const node of [...article.childNodes]) {
    if (node.nodeType !== 1 && node.nodeType !== 3) continue;
    if (isBlank(node)) {
      run?.append(node);
      continue;
    }
    if (isBreak(node) || !isInline(node)) {
      run = null;
      blocks.push(node);
      continue;
    }
    if (!run) {
      run = article.ownerDocument.createElement('div');
      node.before(run);
      blocks.push(run);
    }
    run.append(node);
  }
  return blocks;
}

function pageShell(article, config, dark, index, total) {
  const doc = article.ownerDocument;
  const page = doc.createElement('section');
  page.className = dark ? 'article-page wechat-dark-sim' : 'article-page';
  page.dataset.page = String(index);
  page.style.cssText = `box-sizing:border-box;width:${config.width}px;height:${config.height}px;padding:${config.margin}px;background:${config.background};position:relative;overflow:hidden;`;
  if (article.hasAttribute('data-page-custom')) {
    // Custom CSS written for the page itself must not resize the sheet.
    for (const [name, value] of [['box-sizing', 'border-box'], ['width', `${config.width}px`], ['height', `${config.height}px`], ['padding', `${config.margin}px`], ['margin', '0'], ['display', 'block'], ['overflow', 'hidden'], ['position', 'relative']]) force(page, name, value);
  }
  const body = article.cloneNode(false);
  body.removeAttribute('id');
  body.removeAttribute('data-page-custom');
  body.classList.add('article-page-body');
  for (const [name, value] of [['margin', '0'], ['width', '100%'], ['max-width', 'none'], ['min-height', '0'], ['height', 'auto'], ['max-height', 'none'], ['display', 'flow-root'], ['box-sizing', 'border-box']]) force(body, name, value);
  page.append(body);
  if (config.pageNumbers) {
    const mark = doc.createElement('div');
    mark.className = 'article-page-number';
    mark.textContent = `${index} / ${total}`;
    mark.style.cssText = `position:absolute;left:${config.margin}px;right:${config.margin}px;bottom:${Math.max(16, config.margin / 3)}px;text-align:center;font: 500 14px/1.2 Inter, "Noto Sans SC", sans-serif;color:${dark ? '#A1A1AA' : '#6B7280'};`;
    page.append(mark);
  }
  return { page, body };
}

/** Height available to content on one page. */
export function pageContentHeight(config) {
  return config.height - config.margin * 2 - (config.pageNumbers ? 28 : 0);
}

/**
 * A freshly cloned image often has no size until the browser has loaded it
 * again, even when the original is on screen. Wait for every image in `root`.
 */
export async function settleImages(root) {
  await Promise.all([...root.querySelectorAll('img')].map(async (image) => {
    if (!image.getAttribute('src') && !image.getAttribute('srcset')) return;
    if (image.getAttribute('loading') === 'lazy') image.setAttribute('loading', 'eager');
    try {
      await image.decode();
    } catch {
      // Decoding can be refused for an image that is still on its way or
      // that lays out anyway. Firefox starts the request a moment later.
      if (!image.naturalWidth) await new Promise((resolve) => setTimeout(resolve));
      if (!image.complete) {
        await new Promise((resolve) => {
          image.addEventListener('load', resolve, { once: true });
          image.addEventListener('error', resolve, { once: true });
        });
      }
    }
  }));
}

/** How far the content of a mounted page runs past the room it was given. */
export function pageOverflow(page, config) {
  return page.firstElementChild.getBoundingClientRect().height - pageContentHeight(config);
}

const IMAGE_KEY = 'data-page-image';
const keyedImages = (root) => [...root.querySelectorAll(`img[${IMAGE_KEY}]`)];

/**
 * Splitting clones content. Put the images that are already loaded in place
 * of those clones, so that every measurement sees their real size.
 */
function keepLoadedImages(column) {
  const loaded = new Map();
  [...column.querySelectorAll('img')].forEach((image, index) => {
    image.setAttribute(IMAGE_KEY, String(index));
    loaded.set(String(index), image);
  });
  const swap = (from, to) => {
    const mark = from.ownerDocument.createComment('');
    from.replaceWith(mark);
    to.replaceWith(from);
    mark.replaceWith(to);
  };
  return {
    /** Move loaded images into `part`; the returned function moves them back. */
    lend(part) {
      const moves = keyedImages(part).flatMap((copy) => {
        const image = loaded.get(copy.getAttribute(IMAGE_KEY));
        if (!image) return [];
        swap(copy, image);
        return [[copy, image]];
      });
      return () => moves.forEach(([copy, image]) => swap(image, copy));
    },
    keep({ head, tail }) {
      this.lend(tail);
      for (const copy of keyedImages(head)) {
        const key = copy.getAttribute(IMAGE_KEY);
        const image = loaded.get(key);
        if (!image) continue;
        // A repeated table head keeps its clone: the head is not measured again.
        if (!tail.contains(image)) swap(copy, image);
      }
    },
    clean(root) {
      keyedImages(root).forEach((image) => image.removeAttribute(IMAGE_KEY));
    },
  };
}

function prepare(article, rawConfig, { dark = false, customCss = false } = {}) {
  const config = normalizePageConfig(rawConfig);
  const doc = article.ownerDocument;
  const source = article.cloneNode(true);
  source.querySelectorAll('[data-wechat-strip]').forEach((node) => node.remove());
  if (customCss) source.setAttribute('data-page-custom', '');

  const host = doc.createElement('div');
  host.className = 'article-page-measure';
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = `position:fixed;left:-12000px;top:0;width:${config.width}px;pointer-events:none;`;
  const { page, body: column } = pageShell(source, config, dark, 1, 1);
  column.append(...source.childNodes);
  host.append(page);
  doc.body.append(host);
  return { config, dark, source, host, column };
}

/**
 * Lay the article out in the same page shell that is previewed and exported,
 * and cut it into pages. Manual breaks always start a new page. The result is
 * stable for the same article, fonts and configuration.
 * Articles with images need `paginateLoadedArticle`.
 */
export function paginateArticle(article, rawConfig, options) {
  return layOut(prepare(article, rawConfig, options));
}

/** The same, after the images that will be measured have their size. */
export async function paginateLoadedArticle(article, rawConfig, options) {
  const stage = prepare(article, rawConfig, options);
  try {
    await settleImages(stage.column);
  } catch (error) {
    stage.host.remove();
    throw error;
  }
  return layOut(stage);
}

function layOut({ config, dark, source, host, column }) {
  const limit = pageContentHeight(config);
  const pages = [];
  const images = keepLoadedImages(column);
  try {
    const queue = flowBlocks(column);
    fitWidth(column);
    // An image inside a quote or list must leave room to cut around it.
    column.querySelectorAll('img').forEach((image) => {
      let top = image;
      while (top.parentElement !== column) top = top.parentElement;
      if (top === image || top.localName === 'figure' || image.getBoundingClientRect().height <= limit * 0.8) return;
      force(image, 'max-height', `${Math.floor(limit * 0.8)}px`);
      force(image, 'height', 'auto');
      force(image, 'width', 'auto');
      force(image, 'object-fit', 'contain');
    });
    column.replaceChildren();

    let current = [];
    const used = () => column.getBoundingClientRect().height;
    const fits = () => used() <= limit + 0.5;
    const commit = () => {
      if (!current.length) return;
      pages.push(current);
      current = [];
      column.replaceChildren();
    };
    // `node` is the last child of the column. The head is checked in place.
    const splitInPlace = (node, minimum) => {
      const style = getComputedStyle(node);
      let bottom = column.getBoundingClientRect().top + limit - px(style.marginBottom);
      for (let attempt = 0; attempt < 6; attempt++) {
        const parts = splitNode(node, bottom, minimum);
        if (!parts) return null;
        node.replaceWith(parts.head);
        const giveBack = images.lend(parts.head);
        const over = used() - limit;
        giveBack();
        parts.head.replaceWith(node);
        if (over <= 0.5) {
          images.keep(parts);
          return parts;
        }
        bottom -= Math.max(over, 4) + 1;
      }
      return null;
    };

    while (queue.length) {
      const node = queue.shift();
      if (isBreak(node)) {
        commit();
        continue;
      }
      column.append(node);
      if (fits()) {
        current.push(node);
        continue;
      }

      if (current.length) {
        let keep = current.length;
        while (keep > 0 && isHeading(current[keep - 1])) keep--;
        const leads = current.slice(keep);
        const box = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        const whole = box.height + px(style.marginTop) + px(style.marginBottom);
        const room = column.getBoundingClientRect().top + limit - box.top;
        const onlyLeads = keep === 0;
        const tall = whole > limit;
        // Fill the rest of the page when the block would be cut anyway or
        // would leave its heading behind.
        const wanted = onlyLeads || (tall && room >= Math.min(160, limit / 4)) || (leads.length && whole > limit / 2 && room >= 160);
        const parts = wanted ? splitInPlace(node, onlyLeads ? 1 : 3) : null;
        if (parts) {
          current.push(parts.head);
          commit();
          queue.unshift(parts.tail);
          continue;
        }
        current = current.slice(0, onlyLeads ? current.length : keep);
        commit();
        queue.unshift(...(onlyLeads ? [] : leads), node);
        continue;
      }

      const parts = splitInPlace(node, 1);
      if (parts) {
        current.push(parts.head);
        commit();
        queue.unshift(parts.tail);
        continue;
      }
      current.push(fitHeight(node, limit));
      commit();
    }
    commit();
  } finally {
    host.remove();
  }

  const built = (pages.length ? pages : [[]]).map((nodes, index, all) => {
    const { page: sheet, body } = pageShell(source, config, dark, index + 1, all.length);
    body.append(...nodes);
    images.clean(body);
    return sheet;
  });
  return { config, pages: built };
}
