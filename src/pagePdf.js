/**
 * Assembles paginated page images into one PDF. Each PDF page matches the
 * page size used by JPEG/PNG export, at CSS pixel to PDF point conversion.
 * The page picture keeps the rendered appearance; an embedded invisible text
 * layer makes the same article text searchable and copyable.
 */

import { create as createFont } from 'fontkit';

const encoder = new TextEncoder();
const PX_TO_PT = 72 / 96;
const FONT_CSS = 'https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@400&display=swap';
const FONT_TTF = 'https://fonts.gstatic.com/s/notosanssc/v41/k3kCo84MPvpLmixcA63oeAL7Iqp5IZJF9bmaG9_FnYw.ttf';
const SKIP_TEXT = '[data-wechat-strip], .code-copy-btn, [aria-hidden="true"], [role="math"], svg, pre';

let fontBytesPromise;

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

async function defaultFontBytes() {
  if (!fontBytesPromise) {
    fontBytesPromise = (async () => {
      const css = await fetch(FONT_CSS).then((response) => (response.ok ? response.text() : '')).catch(() => '');
      const url = /url\((https:\/\/fonts\.gstatic\.com\/[^)]+\.(?:ttf|otf))\)/.exec(css)?.[1] || FONT_TTF;
      const response = await fetch(url);
      if (!response.ok) throw new Error('PDF 字体下载失败');
      return new Uint8Array(await response.arrayBuffer());
    })().catch((error) => {
      fontBytesPromise = null;
      throw error;
    });
  }
  return fontBytesPromise;
}

function buildEmbeddedFont(fontBytes, texts) {
  const font = createFont(fontBytes instanceof Uint8Array ? fontBytes : new Uint8Array(fontBytes));
  const subset = font.createSubset();
  const chars = new Map();
  for (const run of texts) {
    for (const char of String(run.text || '')) {
      const point = char.codePointAt(0);
      if (chars.has(point)) continue;
      const glyph = font.glyphForCodePoint(point);
      chars.set(point, {
        cid: subset.includeGlyph(glyph.id),
        width: pdfUnits(glyph.advanceWidth, font.unitsPerEm),
      });
    }
  }
  const bytes = truetypeBytes(subset.encode());
  const widths = Array.from({ length: subset.glyphs.length }, (_, cid) => {
    const glyph = font.getGlyph(subset.glyphs[cid]);
    return pdfUnits(glyph.advanceWidth, font.unitsPerEm);
  });
  const box = font.bbox || { minX: 0, minY: 0, maxX: font.unitsPerEm, maxY: font.unitsPerEm };
  return {
    bytes,
    chars,
    widths,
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
    for (const [point, info] of slice) lines.push(`<${cidHex(info.cid)}> <${unicodeHex(point)}>`);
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

function encodeText(text, chars) {
  let hex = '';
  for (const char of String(text || '')) {
    const info = chars.get(char.codePointAt(0));
    hex += cidHex(info ? info.cid : 0);
  }
  return hex;
}

function actualTextHex(text) {
  let hex = 'FEFF';
  for (const char of String(text || '')) hex += unicodeHex(char.codePointAt(0));
  return hex;
}

function textContent(texts, box, chars) {
  if (!texts?.length) return { stream: '', marks: [] };
  const lines = [];
  const marks = [];
  texts.forEach((run, index) => {
    const text = String(run.text || '');
    if (!text) return;
    const size = Math.max(1, pt(run.size || 15));
    const x = pt(run.x || 0);
    const y = Math.round((box.height - pt(run.y || 0)) * 100) / 100;
    const role = run.role === 'Code' ? 'Code' : 'P';
    lines.push(
      `/${role} << /MCID ${marks.length} >> BDC`,
      `/Span << /ActualText <${actualTextHex(text)}> >> BDC`,
      'BT',
      '3 Tr',
      `/F1 ${size} Tf`,
      `1 0 0 1 ${x} ${y} Tm`,
      `<${encodeText(text, chars)}> Tj`,
      'ET',
      'EMC',
      'EMC',
    );
    marks.push({ role, index });
  });
  return { stream: lines.join('\n'), marks };
}

function unionRect(rects) {
  const boxes = [...rects].filter((rect) => rect.width || rect.height);
  if (!boxes.length) return null;
  return {
    left: Math.min(...boxes.map((rect) => rect.left)),
    top: Math.min(...boxes.map((rect) => rect.top)),
    right: Math.max(...boxes.map((rect) => rect.right)),
    bottom: Math.max(...boxes.map((rect) => rect.bottom)),
    width: Math.max(...boxes.map((rect) => rect.right)) - Math.min(...boxes.map((rect) => rect.left)),
    height: Math.max(...boxes.map((rect) => rect.bottom)) - Math.min(...boxes.map((rect) => rect.top)),
  };
}

function nodeRect(node) {
  const range = node.ownerDocument.createRange();
  range.selectNodeContents(node);
  return unionRect(range.getClientRects());
}

function visibleRect(rect, pageBox) {
  return rect && rect.bottom > pageBox.top && rect.top < pageBox.bottom && (rect.width || rect.height);
}

function pushRun(runs, text, rect, size, pageBox, scale, role) {
  if (text == null || text === '' || !visibleRect(rect, pageBox)) return;
  runs.push({
    text: String(text).replace(/\u00a0/g, ' '),
    x: (rect.left - pageBox.left) / scale,
    y: (rect.bottom - pageBox.top) / scale,
    size: size / scale,
    role,
  });
}

function collectCodeLines(pre, pageBox, scale, runs) {
  const code = pre.querySelector('code') || pre;
  const size = parseFloat(getComputedStyle(code).fontSize) || 13;
  const lines = [{ text: '', rects: [] }];
  const walk = (node) => {
    if (node.nodeType === 3) {
      const parts = node.nodeValue.split('\n');
      let offset = 0;
      parts.forEach((part, index) => {
        if (index) {
          lines.push({ text: '', rects: [] });
          offset += 1;
        }
        if (part) {
          lines.at(-1).text += part;
          const range = node.ownerDocument.createRange();
          range.setStart(node, offset);
          range.setEnd(node, offset + part.length);
          lines.at(-1).rects.push(...range.getClientRects());
        }
        offset += part.length;
      });
      return;
    }
    if (node.nodeName === 'BR') {
      lines.push({ text: '', rects: [] });
      return;
    }
    if (node.nodeType === 1 && node.matches('[data-code-line-number]')) return;
    for (const child of node.childNodes) walk(child);
  };
  walk(code);
  for (const line of lines) {
    const rect = unionRect(line.rects);
    if (!line.text && !rect) continue;
    pushRun(runs, line.text || ' ', rect || pre.getBoundingClientRect(), size, pageBox, scale, 'Code');
  }
}

export function collectPageText(page, scale = 1) {
  const pageBox = page.getBoundingClientRect();
  const runs = [];
  const walker = page.ownerDocument.createTreeWalker(page, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.nodeType === 1) {
      if (node.matches('[role="math"]')) {
        const label = node.getAttribute('aria-label') || node.textContent || '';
        const rect = node.getBoundingClientRect();
        if (label.trim() && rect.height) {
          pushRun(runs, label, rect, parseFloat(getComputedStyle(node).fontSize) || 15, pageBox, scale, 'P');
        }
        continue;
      }
      if (node.matches('pre')) {
        collectCodeLines(node, pageBox, scale, runs);
      }
      continue;
    }
    if (!node.nodeValue || node.parentElement?.closest(SKIP_TEXT)) continue;
    const rect = nodeRect(node);
    if (!rect) continue;
    const size = parseFloat(getComputedStyle(node.parentElement).fontSize) || 15;
    const last = runs.at(-1);
    const sameLine = last
      && last.role === 'P'
      && Math.abs((last.y * scale + pageBox.top) - rect.bottom) < Math.max(3, size * 0.45)
      && rect.left + 1 >= (last.x * scale + pageBox.left);
    if (sameLine && !node.parentElement.closest('td, th')) {
      const gap = rect.left - (last._right ?? rect.left);
      const spacer = gap > size * 0.35 && !/\s$/.test(last.text) && !/^\s/.test(node.nodeValue) ? ' ' : '';
      last.text += spacer + node.nodeValue.replace(/\u00a0/g, ' ');
      last._right = rect.right;
      last.y = Math.max(last.y, (rect.bottom - pageBox.top) / scale);
      continue;
    }
    pushRun(runs, node.nodeValue, rect, size, pageBox, scale, 'P');
    runs.at(-1)._right = rect.right;
  }
  return runs.map(({ _right, ...run }) => run);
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
    ? buildEmbeddedFont(options.fontBytes || await defaultFontBytes(), allTexts)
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
    const markIds = drawn.marks.map((mark) => {
      const id = add(ascii(''));
      objects[id] = { mark, pageId, sectId, id };
      return id;
    });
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
      `${sectId} 0 obj\n<< /Type /StructElem /S /Sect /P ${documentId} 0 R /Pg ${pageId} 0 R /K [${markIds.map((id) => `${id} 0 R`).join(' ')}] >>\nendobj\n`,
    );
    markIds.forEach((id, mcid) => {
      const mark = drawn.marks[mcid];
      objects[id] = ascii(
        `${id} 0 obj\n<< /Type /StructElem /S /${mark.role} /P ${sectId} 0 R /Pg ${pageId} 0 R /K ${mcid} >>\nendobj\n`,
      );
    });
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
      `${cidId} 0 obj\n<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${font.name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descriptorId} 0 R /DW 1000 /W [0 [${font.widths.join(' ')}]] /CIDToGIDMap /Identity >>\nendobj\n`,
    );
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
