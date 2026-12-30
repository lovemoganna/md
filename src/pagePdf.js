/**
 * Assembles paginated page images into one PDF. Each PDF page matches the
 * page size used by JPEG/PNG export, at CSS pixel to PDF point conversion.
 * The page picture keeps the rendered appearance; an embedded invisible text
 * layer makes the same article text searchable and copyable.
 */

import { create as createFont } from 'fontkit';
import { sameLine, textSegments, unionBox } from './textLines.js';

const encoder = new TextEncoder();
const PX_TO_PT = 72 / 96;
const FONT_URL = new URL('./fonts/NotoSansSC-Regular.ttf', import.meta.url);
const SKIP_TEXT = '[data-wechat-strip], [data-code-line-number], .code-copy-btn, [aria-hidden="true"], svg, style, script, template, noscript';

let fontBytesPromise;
const fontWatchers = new Set();

async function readWatched(response) {
  if (!response.body?.getReader) return new Uint8Array(await response.arrayBuffer());
  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    length += value.length;
    fontWatchers.forEach((watcher) => watcher());
  }
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}

function concat(parts) {
  const size = parts.reduce((total, part) => total + part.length, 0);
  const out = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function ascii(text) {
  return encoder.encode(text);
}

function xrefEntry(offset, generation, flag) {
  return ascii(`${String(offset).padStart(10, '0')} ${String(generation).padStart(5, '0')} ${flag} \n`);
}

function pt(px) {
  return Math.round(px * PX_TO_PT * 100) / 100;
}

function pdfName(text) {
  return String(text).replace(/[^A-Za-z0-9]/g, '') || 'EmbeddedFont';
}

export function pdfMediaBox(config) {
  return {
    width: Math.round(config.width * PX_TO_PT * 100) / 100,
    height: Math.round(config.height * PX_TO_PT * 100) / 100,
  };
}

export function jpegDimensions(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('页面图片不是 JPEG');
  let index = 2;
  while (index + 8 < bytes.length) {
    if (bytes[index] !== 0xff) throw new Error('JPEG 尺寸无法读取');
    const marker = bytes[index + 1];
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
      index += 2;
      continue;
    }
    const length = (bytes[index + 2] << 8) + bytes[index + 3];
    if (marker >= 0xc0 && marker <= 0xc3) {
      return {
        height: (bytes[index + 5] << 8) + bytes[index + 6],
        width: (bytes[index + 7] << 8) + bytes[index + 8],
      };
    }
    index += 2 + length;
  }
  throw new Error('JPEG 尺寸无法读取');
}

function unicodeHex(point) {
  if (point > 0xffff) {
    const value = point - 0x10000;
    const hi = (0xd800 + (value >> 10)).toString(16).toUpperCase().padStart(4, '0');
    const lo = (0xdc00 + (value & 0x3ff)).toString(16).toUpperCase().padStart(4, '0');
    return `${hi}${lo}`;
  }
  return point.toString(16).toUpperCase().padStart(4, '0');
}

function cidHex(cid) {
  return cid.toString(16).toUpperCase().padStart(4, '0');
}

function truetypeBytes(bytes) {
  const out = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (out[0] === 0x74 && out[1] === 0x72 && out[2] === 0x75 && out[3] === 0x65) {
    const copy = out.slice();
    copy[0] = 0;
    copy[1] = 1;
    copy[2] = 0;
    copy[3] = 0;
    return copy;
  }
  return out;
}

function pdfUnits(value, unitsPerEm) {
  return Math.round((value * 1000) / unitsPerEm);
}

async function defaultFontBytes(onProgress) {
  if (!onProgress) return loadFontBytes();
  fontWatchers.add(onProgress);
  try {
    return await loadFontBytes();
  } finally {
    fontWatchers.delete(onProgress);
  }
}

async function loadFontBytes() {
  if (!fontBytesPromise) {
    fontBytesPromise = (async () => {
      if (FONT_URL.protocol === 'file:') {
        const { readFile } = await import('node:fs/promises');
        const { fileURLToPath } = await import('node:url');
        return new Uint8Array(await readFile(fileURLToPath(FONT_URL)));
      }
      const response = await fetch(FONT_URL);
      if (!response.ok) throw new Error('PDF 字体读取失败');
      return readWatched(response);
    })().catch((error) => {
      fontBytesPromise = null;
      throw error;
    });
  }
  return fontBytesPromise;
}

// Longer mappings are dropped by some readers.
const MOST_SPACES = 32;

/**
 * The units a run is written in. Some readers merge runs of spaces, but keep
 * them when one code stands for the spaces and the character after them.
 */
export function runUnits(run) {
  const text = String(run.text || '');
  if (run.role !== 'Code') return [...text];
  const units = [];
  let from = 0;
  for (const match of text.matchAll(/(?:^ +| {2,})[^\s]/gu)) {
    units.push(...text.slice(from, match.index));
    const chars = [...match[0]];
    const last = chars.pop();
    const extra = Math.max(0, chars.length - MOST_SPACES);
    units.push(...chars.slice(0, extra), chars.slice(extra).join('') + last);
    from = match.index + match[0].length;
  }
  units.push(...text.slice(from));
  return units;
}

function buildEmbeddedFont(fontBytes, texts) {
  const font = createFont(fontBytes instanceof Uint8Array ? fontBytes : new Uint8Array(fontBytes));
  const subset = font.createSubset();
  const chars = new Map();
  // Every character gets its own code, also when the font has no glyph for it
  // or shares one glyph, so readers recover each character from ToUnicode.
  const glyphs = [0];
  const widths = [1000];
  const stand = subset.includeGlyph(font.glyphForCodePoint(0x20).id);
  const glyphOf = (char) => {
    const point = char.codePointAt(0);
    const glyph = font.glyphForCodePoint(point);
    const known = glyph.id !== 0 && glyph.advanceWidth > 0;
    const zeroWidth = /[\p{M}\u200b-\u200d\u2060\ufe0f]/u.test(char);
    const width = known ? pdfUnits(glyph.advanceWidth, font.unitsPerEm) : zeroWidth ? 10 : point > 0x2e7f ? 1000 : 600;
    return { id: known ? subset.includeGlyph(glyph.id) : stand, width };
  };
  for (const run of texts) {
    for (const unit of runUnits(run)) {
      if (chars.has(unit)) continue;
      const parts = [...unit].map(glyphOf);
      const width = parts.reduce((total, part) => total + part.width, 0);
      const cid = glyphs.length;
      glyphs.push(parts.at(-1).id);
      widths.push(width);
      chars.set(unit, { cid, width });
    }
  }
  const bytes = truetypeBytes(subset.encode());
  const glyphMap = new Uint8Array(glyphs.length * 2);
  glyphs.forEach((gid, cid) => {
    glyphMap[cid * 2] = gid >> 8;
    glyphMap[cid * 2 + 1] = gid & 0xff;
  });
  const box = font.bbox || { minX: 0, minY: 0, maxX: font.unitsPerEm, maxY: font.unitsPerEm };
  return {
    bytes,
    chars,
    widths,
    glyphMap,
    name: `MOYUNS+${pdfName(font.postscriptName || font.familyName || 'NotoSansSC')}`,
    ascent: pdfUnits(font.ascent, font.unitsPerEm),
    descent: pdfUnits(font.descent, font.unitsPerEm),
    bbox: [
      pdfUnits(box.minX, font.unitsPerEm),
      pdfUnits(box.minY, font.unitsPerEm),
      pdfUnits(box.maxX, font.unitsPerEm),
      pdfUnits(box.maxY, font.unitsPerEm),
    ],
  };
}

function toUnicodeMap(chars) {
  const entries = [...chars.entries()].sort((a, b) => a[1].cid - b[1].cid);
  const lines = [
    '/CIDInit /ProcSet findresource begin',
    '12 dict begin',
    'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /Adobe-Identity-UCS def',
    '/CMapType 2 def',
    '1 begincodespacerange',
    '<0000> <FFFF>',
    'endcodespacerange',
  ];
  for (let index = 0; index < entries.length; index += 100) {
    const slice = entries.slice(index, index + 100);
    lines.push(`${slice.length} beginbfchar`);
    for (const [unit, info] of slice) lines.push(`<${cidHex(info.cid)}> <${[...unit].map((char) => unicodeHex(char.codePointAt(0))).join('')}>`);
    lines.push('endbfchar');
  }
  lines.push(
    'endcmap',
    'CMapName currentdict /CMap defineresource pop',
    'end',
    'end',
  );
  return ascii(lines.join('\n'));
}

function encodeText(units, chars) {
  let hex = '';
  for (const unit of units) {
    const info = chars.get(unit);
    hex += cidHex(info ? info.cid : 0);
  }
  return hex;
}

function actualTextHex(text) {
  let hex = 'FEFF';
  for (const char of String(text || '')) hex += unicodeHex(char.codePointAt(0));
  return hex;
}

const round = (value) => Math.round(value * 100) / 100;

/** Place one run so that it covers its rendered width and stays on the page. */
export function fitRun(run, box, advance, count = 1) {
  const size = Math.min(box.height, Math.max(1, pt(run.size || 15)));
  const x = Math.min(Math.max(0, pt(run.x || 0)), Math.max(0, box.width - 1));
  const y = Math.min(Math.max(0, round(box.height - pt(run.y || 0))), box.height);
  const natural = (advance / 1000) * size;
  const room = box.width - x;
  const wanted = run.width > 0 ? Math.min(pt(run.width), room) : Math.min(natural, room);
  if (natural <= 0) return { size, x, y, stretch: 100, spacing: 0 };
  // Small differences go into character spacing, which leaves the reported
  // font size exact. Large ones need horizontal scaling.
  const spacing = (wanted - natural) / count;
  if (count > 1 && Math.abs(spacing) <= size * 0.08) {
    return { size, x, y, stretch: 100, spacing: Math.floor(spacing * 1000) / 1000 };
  }
  return { size, x, y, stretch: Math.max(0.01, Math.floor((wanted / natural) * 10000) / 100), spacing: 0 };
}

function textContent(texts, box, chars) {
  if (!texts?.length) return { stream: '', marks: [] };
  const lines = [];
  const marks = [];
  texts.forEach((run) => {
    const text = String(run.text || '');
    if (!text) return;
    const units = runUnits(run);
    const advance = units.reduce((total, unit) => total + (chars.get(unit)?.width ?? 1000), 0);
    const { size, x, y, stretch, spacing } = fitRun(run, box, advance, units.length);
    const role = run.role === 'Code' ? 'Code' : /^(?:H[1-6]|TH|TD)$/.test(run.tag || '') ? run.tag : 'P';
    lines.push(
      `/${role} << /MCID ${marks.length} >> BDC`,
      `/Span << /ActualText <${actualTextHex(text)}> >> BDC`,
      'BT',
      '3 Tr',
      `/F1 ${size} Tf`,
      `${stretch} Tz`,
      `${spacing} Tc`,
      `1 0 0 1 ${x} ${y} Tm`,
      `<${encodeText(units, chars)}> Tj`,
      'ET',
      'EMC',
      'EMC',
    );
    marks.push({ role, table: run.table, row: run.row, cell: run.cell });
  });
  return { stream: lines.join('\n'), marks };
}

const BLOCK_TAGS = 'p, li, td, th, h1, h2, h3, h4, h5, h6, div, section, blockquote, figcaption, summary, dt, dd, pre, figure, details';

function blockOf(element, page, cache) {
  if (!element || element === page) return page;
  if (cache.has(element)) return cache.get(element);
  const display = getComputedStyle(element).display;
  const block = element.matches(BLOCK_TAGS) || /^(block|flex|grid|list-item|table|flow-root)/.test(display)
    ? element : blockOf(element.parentElement, page, cache);
  cache.set(element, block);
  return block;
}

const ROMAN = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];

function chineseNumber(n) {
  const digits = '零一二三四五六七八九';
  if (n < 10) return digits[n];
  if (n < 100) return `${n < 20 ? '' : digits[Math.floor(n / 10)]}十${n % 10 ? digits[n % 10] : ''}`;
  return String(n);
}

/** The marker the browser draws in front of an ordered list item. */
export function listMarker(n, type) {
  if (!type || type === 'none') return '';
  if (/^(lower|upper)-(alpha|latin)$/.test(type) && n > 0) {
    let letters = '';
    for (let left = n; left > 0; left = Math.floor((left - 1) / 26)) letters = String.fromCharCode(97 + ((left - 1) % 26)) + letters;
    return `${type.startsWith('upper') ? letters.toUpperCase() : letters}.`;
  }
  if (/^(lower|upper)-roman$/.test(type) && n > 0 && n < 4000) {
    let roman = '';
    let left = n;
    for (const [value, sign] of ROMAN) for (; left >= value; left -= value) roman += sign;
    return `${type.startsWith('upper') ? roman.toUpperCase() : roman}.`;
  }
  if (/cjk|chinese|japanese/.test(type) && n >= 0 && n < 100) return `${chineseNumber(n)}、`;
  return `${n}.`;
}

function markerOf(item) {
  const list = item.parentElement;
  if (list?.localName !== 'ol') return '';
  const style = getComputedStyle(item);
  if (!/list-item/.test(style.display)) return '';
  const items = [...list.children].filter((child) => child.localName === 'li');
  const step = list.reversed ? -1 : 1;
  const start = Number.parseInt(list.getAttribute('start'), 10);
  let n = Number.isFinite(start) ? start : list.reversed ? items.length : 1;
  for (const other of items) {
    const own = Number.parseInt(other.getAttribute('value'), 10);
    if (Number.isFinite(own)) n = own;
    if (other === item) break;
    n += step;
  }
  return listMarker(n, style.listStyleType);
}

/**
 * One run for every rendered line, in reading order, with the position and
 * width that line has on the page.
 */
export function collectPageText(page, scale = 1) {
  const pageBox = page.getBoundingClientRect();
  const lines = [];
  const blocks = new Map();
  const styles = new Map();
  const styleOf = (element) => {
    if (!styles.has(element)) {
      const style = getComputedStyle(element);
      const frame = element.closest('[data-page-scaled]')?.firstElementChild;
      const zoom = frame?.offsetWidth ? frame.getBoundingClientRect().width / frame.offsetWidth : 1;
      styles.set(element, {
        size: (parseFloat(style.fontSize) || 0) * zoom,
        keep: /pre|break-spaces/.test(style.whiteSpace) || style.whiteSpaceCollapse === 'preserve',
        hidden: style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse',
      });
    }
    return styles.get(element);
  };
  let current = null;
  const flush = () => {
    if (current) lines.push(current);
    current = null;
  };
  const add = (text, box, size, block, role) => {
    if (current && current.block === block && sameLine(current, box) && box.left >= current.right - size) {
      const gap = box.left - current.right;
      if (gap <= size * 3) {
        const spacer = role === 'P' && gap > size * 0.35 && !/\s$/.test(current.text) && !/^\s/.test(text) ? ' ' : '';
        current.text += spacer + text;
        if (size > current.size) {
          current.size = size;
          current.base = box;
        }
        current.left = Math.min(current.left, box.left);
        current.right = Math.max(current.right, box.right);
        current.top = Math.min(current.top, box.top);
        current.bottom = Math.max(current.bottom, box.bottom);
        return;
      }
    }
    flush();
    current = { text, size, block, role, base: box, left: box.left, right: box.right, top: box.top, bottom: box.bottom };
  };

  const walk = (node, role) => {
    if (node.nodeType === 3) {
      const value = node.nodeValue;
      const parent = node.parentElement;
      if (!value || !parent) return;
      const style = styleOf(parent);
      if (style.hidden || !style.size) return;
      const block = blockOf(parent, page, blocks);
      const parts = role === 'Code' || style.keep ? value.split('\n') : [value];
      let offset = 0;
      parts.forEach((part, index) => {
        if (index) {
          flush();
          offset += 1;
        }
        for (const piece of textSegments(node, offset, offset + part.length)) {
          let text = value.slice(piece.start, piece.end).replace(/\u00a0/g, ' ');
          if (!style.keep) text = text.replace(/[ \t\r\n\f]+/g, ' ');
          add(text, piece, style.size, block, role);
        }
        offset += part.length;
      });
      return;
    }
    if (node.nodeType !== 1 || node.matches(SKIP_TEXT)) return;
    if (styleOf(node).hidden) return;
    if (node.localName === 'br') {
      flush();
      return;
    }
    if (node.matches('[role="math"]')) {
      const label = (node.getAttribute('aria-label') || node.textContent || '').replace(/\s+/g, ' ').trim();
      const box = unionBox([(node.querySelector('svg') || node).getBoundingClientRect()]);
      if (!label || !box) return;
      const size = styleOf(node).size || 15;
      flush();
      const middle = (box.top + box.bottom) / 2;
      const half = Math.min(box.bottom - box.top, size * 1.2) / 2;
      lines.push({ text: label, size, role: 'P', block: node, ...box, base: { top: middle - half, bottom: middle + half } });
      return;
    }
    const inner = node.localName === 'pre' ? 'Code' : role;
    const folded = node.localName === 'details' && !node.open;
    const marker = node.localName === 'li' && role !== 'Code' ? markerOf(node) : '';
    if (marker) flush();
    const first = lines.length;
    for (const child of node.childNodes) {
      if (folded && child.localName !== 'summary') continue;
      walk(child, inner);
    }
    if (inner !== role) flush();
    if (marker) {
      const line = lines[first] || current;
      if (line && line.role !== 'Code' && !line.marker) {
        const lead = `${marker}${marker.endsWith('、') ? '' : ' '}`;
        line.marker = true;
        line.text = lead + line.text.trimStart();
        line.left -= styleOf(node).size * (marker.length * 0.6 + 0.4);
      }
    }
  };
  for (const child of page.childNodes) walk(child, 'P');
  flush();

  const ids = new Map();
  const idOf = (node) => {
    if (!ids.has(node)) ids.set(node, ids.size);
    return ids.get(node);
  };
  const tagOf = (line) => {
    if (line.role === 'Code' || !line.block) return {};
    const cell = line.block.closest('td, th');
    const table = cell?.closest('table');
    if (table && page.contains(table)) {
      return { tag: cell.localName.toUpperCase(), table: idOf(table), row: idOf(cell.parentElement), cell: idOf(cell) };
    }
    const heading = line.block.closest('h1, h2, h3, h4, h5, h6');
    return heading ? { tag: heading.localName.toUpperCase() } : {};
  };

  const runs = [];
  for (const line of lines) {
    const text = line.role === 'Code' ? line.text.replace(/\t/g, '    ').trimEnd() : line.text.trim();
    if (!text.trim()) continue;
    if (line.bottom <= pageBox.top || line.top >= pageBox.bottom) continue;
    if (line.right < pageBox.left || line.left >= pageBox.right) continue;
    const left = Math.max(line.left, pageBox.left);
    const right = Math.min(line.right, pageBox.right);
    // The baseline sits a little above the bottom of the glyph box.
    const baseline = line.base.bottom - (line.base.bottom - line.base.top) * 0.2;
    runs.push({
      text,
      x: (left - pageBox.left) / scale,
      y: (Math.min(baseline, pageBox.bottom) - pageBox.top) / scale,
      width: Math.max(1, right - left) / scale,
      size: line.size / scale,
      role: line.role,
      ...tagOf(line),
    });
  }
  return runs;
}

function streamObject(id, dict, data) {
  return concat([
    ascii(`${id} 0 obj\n${dict}\nstream\n`),
    data,
    ascii('\nendstream\nendobj\n'),
  ]);
}

export async function pdfFromPageImages(images, config, options = {}) {
  if (!images?.length) throw new Error('没有可写入 PDF 的页面');
  const box = pdfMediaBox(config);
  const pages = [];
  for (const image of images) {
    const source = image?.image || image;
    const bytes = source instanceof Uint8Array ? source : new Uint8Array(await source.arrayBuffer());
    const size = jpegDimensions(bytes);
    pages.push({ bytes, width: size.width, height: size.height, texts: image?.texts || [] });
  }

  const allTexts = pages.flatMap((page) => page.texts).filter((run) => run?.text);
  const font = allTexts.length
    ? buildEmbeddedFont(options.fontBytes || await defaultFontBytes(options.onProgress), allTexts)
    : null;

  const objects = [null];
  const add = (value) => {
    objects.push(value);
    return objects.length - 1;
  };
  const catalogId = add(null);
  const pagesId = add(null);
  const fontId = font ? add(null) : 0;
  const cidId = font ? add(null) : 0;
  const descriptorId = font ? add(null) : 0;
  const unicodeId = font ? add(null) : 0;
  const fontFileId = font ? add(null) : 0;
  const glyphMapId = font ? add(null) : 0;
  const structId = add(null);
  const parentTreeId = add(null);
  const documentId = add(null);

  const pageIds = [];
  const sectIds = [];
  const parentNums = [];

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const pageId = add(null);
    const contentId = add(null);
    const imageId = add(null);
    const sectId = add(null);
    pageIds.push(pageId);
    sectIds.push(sectId);

    const drawn = font ? textContent(page.texts, box, font.chars) : { stream: '', marks: [] };
    const refs = (ids) => ids.map((id) => `${id} 0 R`).join(' ');
    const groups = [];
    const top = [];
    const group = (role, parent, key) => {
      const node = { id: add(null), role, parent: parent.id, key, kids: [], last: null };
      parent.kids.push(node.id);
      parent.last = node;
      groups.push(node);
      return node;
    };
    const within = (parent, role, key) => (parent.last?.role === role && parent.last.key === key ? parent.last : group(role, parent, key));
    const sect = { id: sectId, kids: top, last: null };
    const markIds = drawn.marks.map((mark, mcid) => {
      const leaf = (role, parent) => {
        const id = add(null);
        objects[id] = ascii(`${id} 0 obj\n<< /Type /StructElem /S /${role} /P ${parent.id} 0 R /Pg ${pageId} 0 R /K ${mcid} >>\nendobj\n`);
        parent.kids.push(id);
        return id;
      };
      if (mark.role === 'TH' || mark.role === 'TD') {
        const row = within(within(sect, 'Table', mark.table), 'TR', mark.row);
        return leaf('P', within(row, mark.role, mark.cell));
      }
      sect.last = null;
      return leaf(mark.role, sect);
    });
    for (const node of groups) {
      objects[node.id] = ascii(`${node.id} 0 obj\n<< /Type /StructElem /S /${node.role} /P ${node.parent} 0 R /Pg ${pageId} 0 R /K [${refs(node.kids)}] >>\nendobj\n`);
    }
    parentNums.push(`${i} [${markIds.map((id) => `${id} 0 R`).join(' ')}]`);

    const content = ascii([
      '/Artifact BMC',
      'q',
      `${box.width} 0 0 ${box.height} 0 0 cm`,
      `/Im${i} Do`,
      'Q',
      'EMC',
      drawn.stream,
    ].filter(Boolean).join('\n') + '\n');

    const fontResources = font ? ` /Font << /F1 ${fontId} 0 R >>` : '';
    objects[pageId] = ascii(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${box.width} ${box.height}] /StructParents ${i} /Tabs /S /Resources << /XObject << /Im${i} ${imageId} 0 R >>${fontResources} >> /Contents ${contentId} 0 R >>\nendobj\n`,
    );
    objects[contentId] = streamObject(contentId, `<< /Length ${content.length} >>`, content);
    objects[imageId] = streamObject(
      imageId,
      `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.bytes.length} >>`,
      page.bytes,
    );
    objects[sectId] = ascii(
      `${sectId} 0 obj\n<< /Type /StructElem /S /Sect /P ${documentId} 0 R /Pg ${pageId} 0 R /K [${refs(top)}] >>\nendobj\n`,
    );
  }

  objects[catalogId] = ascii(
    `${catalogId} 0 obj\n<< /Type /Catalog /Pages ${pagesId} 0 R /Lang (zh-CN) /MarkInfo << /Marked true >> /StructTreeRoot ${structId} 0 R >>\nendobj\n`,
  );
  objects[pagesId] = ascii(
    `${pagesId} 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>\nendobj\n`,
  );
  objects[structId] = ascii(
    `${structId} 0 obj\n<< /Type /StructTreeRoot /K ${documentId} 0 R /ParentTree ${parentTreeId} 0 R >>\nendobj\n`,
  );
  objects[parentTreeId] = ascii(
    `${parentTreeId} 0 obj\n<< /Nums [${parentNums.join(' ')}] >>\nendobj\n`,
  );
  objects[documentId] = ascii(
    `${documentId} 0 obj\n<< /Type /StructElem /S /Document /P ${structId} 0 R /Lang (zh-CN) /K [${sectIds.map((id) => `${id} 0 R`).join(' ')}] >>\nendobj\n`,
  );

  if (font) {
    const unicode = toUnicodeMap(font.chars);
    objects[fontId] = ascii(
      `${fontId} 0 obj\n<< /Type /Font /Subtype /Type0 /BaseFont /${font.name} /Encoding /Identity-H /DescendantFonts [${cidId} 0 R] /ToUnicode ${unicodeId} 0 R >>\nendobj\n`,
    );
    objects[cidId] = ascii(
      `${cidId} 0 obj\n<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${font.name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descriptorId} 0 R /DW 1000 /W [0 [${font.widths.join(' ')}]] /CIDToGIDMap ${glyphMapId} 0 R >>\nendobj\n`,
    );
    objects[glyphMapId] = streamObject(glyphMapId, `<< /Length ${font.glyphMap.length} >>`, font.glyphMap);
    objects[descriptorId] = ascii(
      `${descriptorId} 0 obj\n<< /Type /FontDescriptor /FontName /${font.name} /Flags 4 /FontBBox [${font.bbox.join(' ')}] /ItalicAngle 0 /Ascent ${font.ascent} /Descent ${font.descent} /CapHeight ${font.ascent} /StemV 80 /FontFile2 ${fontFileId} 0 R >>\nendobj\n`,
    );
    objects[unicodeId] = streamObject(unicodeId, `<< /Length ${unicode.length} >>`, unicode);
    objects[fontFileId] = streamObject(
      fontFileId,
      `<< /Length ${font.bytes.length} /Length1 ${font.bytes.length} >>`,
      font.bytes,
    );
  }

  const header = concat([ascii('%PDF-1.4\n%'), Uint8Array.of(0xe2, 0xe3, 0xcf, 0xd3), ascii('\n')]);
  const chunks = [header];
  const offsets = [0];
  let offset = header.length;
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = offset;
    chunks.push(objects[id]);
    offset += objects[id].length;
  }

  const xrefStart = offset;
  const xref = [ascii(`xref\n0 ${objects.length}\n`), xrefEntry(0, 65535, 'f')];
  for (let id = 1; id < objects.length; id++) xref.push(xrefEntry(offsets[id], 0, 'n'));
  chunks.push(concat(xref));
  chunks.push(ascii(`trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`));
  return new Blob([concat(chunks)], { type: 'application/pdf' });
}
