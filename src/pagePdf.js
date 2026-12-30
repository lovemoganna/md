/**
 * Assembles paginated page images into one PDF. Each PDF page matches the
 * page size used by JPEG/PNG export, at CSS pixel to PDF point conversion.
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
    const bytes = image instanceof Uint8Array ? image : new Uint8Array(await image.arrayBuffer());
    const size = jpegDimensions(bytes);
    pages.push({ bytes, width: size.width, height: size.height });
  }

  const objects = [null];
  const pageIds = [];
  let nextId = 3;
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const pageId = nextId++;
    const contentId = nextId++;
    const imageId = nextId++;
    pageIds.push(pageId);
    const content = ascii(`q\n${box.width} 0 0 ${box.height} 0 0 cm\n/Im${i} Do\nQ\n`);
    objects[pageId] = ascii(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${box.width} ${box.height}] /Resources << /XObject << /Im${i} ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`,
    );
    objects[contentId] = streamObject(contentId, `<< /Length ${content.length} >>`, content);
    objects[imageId] = streamObject(
      imageId,
      `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.bytes.length} >>`,
      page.bytes,
    );
  }

  objects[1] = ascii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects[2] = ascii(`2 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>\nendobj\n`);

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
