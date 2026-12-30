/**
 * Assembles paginated page images into one PDF. Each PDF page matches the
 * page size used by JPEG/PNG export, at CSS pixel to PDF point conversion.
 * The page picture keeps the rendered appearance; an invisible text layer
 * makes the same article text searchable and copyable.
 */

const encoder = new TextEncoder();
const PX_TO_PT = 72 / 96;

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

function utf16Units(text) {
  const units = [];
  for (const char of text) {
    const point = char.codePointAt(0);
    if (point > 0xffff) {
      const value = point - 0x10000;
      units.push(0xd800 + (value >> 10), 0xdc00 + (value & 0x3ff));
    } else {
      units.push(point);
    }
  }
  return units;
}

function utf16Hex(text) {
  return utf16Units(text).map((unit) => unit.toString(16).toUpperCase().padStart(4, '0')).join('');
}

function toUnicodeMap(texts) {
  const codes = new Set();
  for (const run of texts) {
    for (const unit of utf16Units(run.text || '')) codes.add(unit);
  }
  const entries = [...codes].sort((a, b) => a - b);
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
    `${entries.length} beginbfchar`,
    ...entries.map((code) => {
      const hex = code.toString(16).toUpperCase().padStart(4, '0');
      return `<${hex}> <${hex}>`;
    }),
    'endbfchar',
    'endcmap',
    'CMapName currentdict /CMap defineresource pop',
    'end',
    'end',
  ];
  return ascii(lines.join('\n'));
}

function textContent(texts, box) {
  if (!texts?.length) return '';
  const lines = ['BT', '3 Tr', '/F1 12 Tf'];
  for (const run of texts) {
    const text = String(run.text || '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const size = Math.max(1, pt(run.size || 15));
    const x = pt(run.x || 0);
    const y = Math.round((box.height - pt(run.y || 0)) * 100) / 100;
    lines.push(`/F1 ${size} Tf`, `1 0 0 1 ${x} ${y} Tm`, `<${utf16Hex(text)}> Tj`);
  }
  lines.push('ET');
  return lines.join('\n');
}

export function collectPageText(page, scale = 1) {
  const pageBox = page.getBoundingClientRect();
  const runs = [];
  const math = [...page.querySelectorAll('[role="math"]')];
  for (const formula of math) {
    const label = formula.getAttribute('aria-label') || formula.textContent || '';
    const rect = formula.getBoundingClientRect();
    if (!label.trim() || !rect.height) continue;
    runs.push({
      text: label,
      x: (rect.left - pageBox.left) / scale,
      y: (rect.bottom - pageBox.top) / scale,
      size: parseFloat(getComputedStyle(formula).fontSize) / scale,
    });
  }
  const walker = page.ownerDocument.createTreeWalker(page, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.nodeValue.trim() || node.parentElement?.closest('[role="math"], svg')) continue;
    const range = page.ownerDocument.createRange();
    range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    runs.push({
      text: node.nodeValue,
      x: (rect.left - pageBox.left) / scale,
      y: (rect.bottom - pageBox.top) / scale,
      size: parseFloat(getComputedStyle(node.parentElement).fontSize) / scale,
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

export async function pdfFromPageImages(images, config) {
  if (!images?.length) throw new Error('没有可写入 PDF 的页面');
  const box = pdfMediaBox(config);
  const pages = [];
  for (const image of images) {
    const source = image?.image || image;
    const bytes = source instanceof Uint8Array ? source : new Uint8Array(await source.arrayBuffer());
    const size = jpegDimensions(bytes);
    pages.push({ bytes, width: size.width, height: size.height, texts: image?.texts || [] });
  }

  const objects = [null];
  const pageIds = [];
  const allTexts = pages.flatMap((page) => page.texts);
  const fontId = 3;
  const cidId = 4;
  const descriptorId = 5;
  const unicodeId = 6;
  let nextId = 7;
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const pageId = nextId++;
    const contentId = nextId++;
    const imageId = nextId++;
    pageIds.push(pageId);
    const content = ascii([
      'q',
      `${box.width} 0 0 ${box.height} 0 0 cm`,
      `/Im${i} Do`,
      'Q',
      textContent(page.texts, box),
    ].filter(Boolean).join('\n') + '\n');
    objects[pageId] = ascii(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${box.width} ${box.height}] /Resources << /XObject << /Im${i} ${imageId} 0 R >> /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`,
    );
    objects[contentId] = streamObject(contentId, `<< /Length ${content.length} >>`, content);
    objects[imageId] = streamObject(
      imageId,
      `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.bytes.length} >>`,
      page.bytes,
    );
  }

  const unicode = toUnicodeMap(allTexts);
  objects[1] = ascii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R /Lang (zh-CN) >>\nendobj\n');
  objects[2] = ascii(`2 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>\nendobj\n`);
  objects[fontId] = ascii(`${fontId} 0 obj\n<< /Type /Font /Subtype /Type0 /BaseFont /MoyunText /Encoding /Identity-H /DescendantFonts [${cidId} 0 R] /ToUnicode ${unicodeId} 0 R >>\nendobj\n`);
  objects[cidId] = ascii(`${cidId} 0 obj\n<< /Type /Font /Subtype /CIDFontType2 /BaseFont /MoyunText /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descriptorId} 0 R /DW 1000 /CIDToGIDMap /Identity >>\nendobj\n`);
  objects[descriptorId] = ascii(`${descriptorId} 0 obj\n<< /Type /FontDescriptor /FontName /MoyunText /Flags 4 /FontBBox [-200 -200 1000 900] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 700 /StemV 80 >>\nendobj\n`);
  objects[unicodeId] = streamObject(unicodeId, `<< /Length ${unicode.length} >>`, unicode);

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
