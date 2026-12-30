/** Format Markdown source and keep a body outline without changing article meaning. */

export const TOC_OPEN = '<!-- toc -->';
export const TOC_CLOSE = '<!-- /toc -->';

const PAGE_BREAK = /^\s*<!--\s*pagebreak\s*-->\s*$/i;
const FRONT_MATTER = /^\uFEFF?---[ \t]*\r?\n[a-z_][\w-]*:(?:[ \t][^\n]*)?\r?\n(?:(?:[A-Za-z_][\w-]*:(?:[ \t][^\n]*)?|[ \t]+\S[^\n]*|- [^\n]*|#[^\n]*)\r?\n)*(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

function normalizeNewlines(text) {
  return String(text || '').replace(/\r\n?/g, '\n');
}

function fenceOpen(line) {
  const match = /^ {0,3}(`{3,}|~{3,})/.exec(line);
  return match ? { mark: match[1][0], size: match[1].length } : null;
}

function fenceClose(line, fence) {
  const mark = fence.mark === '`' ? '`' : '~';
  return new RegExp(`^ {0,3}${mark}{${fence.size},}\\s*$`).test(line);
}

function isTableSep(line) {
  return /^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(line);
}

function isTableRow(line) {
  return line.includes('|') && !fenceOpen(line);
}

function isIndentedCode(line) {
  return /^(?: {4}|\t)/.test(line) && !/^\s*(?:>|[-*+]|\d+[.)])\s+/.test(line);
}

function headingMatch(line) {
  const atx = /^(?:>\s*){0,3} {0,3}(#{1,6})(?:[ \t]+(.*?)[ \t]*#*[ \t]*)?$/.exec(line);
  if (!atx) return null;
  const text = (atx[2] || '').trim();
  if (!text) return null;
  return { depth: atx[1].length, text };
}

function cleanHeadingText(text) {
  return text.replace(/\[\^[^\]\s]+\]/g, '').replace(/[#*`~=\[\]]/g, '').trim();
}

function frontMatterLength(source) {
  const match = FRONT_MATTER.exec(source);
  return match ? match[0].length : 0;
}

/** Mark lines that formatting must copy unchanged. */
export function lineKinds(source) {
  const text = normalizeNewlines(source);
  const lines = text.split('\n');
  const kinds = lines.map(() => 'prose');
  const frontEnd = frontMatterLength(text);
  let offset = 0;
  let index = 0;
  while (index < lines.length && offset < frontEnd) {
    kinds[index] = 'front';
    offset += lines[index].length + 1;
    index += 1;
  }

  let fence = null;
  let math = false;
  let toc = false;
  let table = false;
  for (; index < lines.length; index++) {
    const line = lines[index];
    const next = lines[index + 1] || '';
    if (toc || line.trim() === TOC_OPEN) {
      kinds[index] = 'toc';
      toc = line.trim() !== TOC_CLOSE;
      continue;
    }
    if (fence) {
      kinds[index] = 'fence';
      if (fenceClose(line, fence)) fence = null;
      continue;
    }
    const open = fenceOpen(line);
    if (open) {
      fence = open;
      kinds[index] = 'fence';
      continue;
    }
    if (math) {
      kinds[index] = 'math';
      if (/\$\$\s*$/.test(line.trim())) math = false;
      continue;
    }
    if (/^ {0,3}\$\$/.test(line)) {
      kinds[index] = 'math';
      const trimmed = line.trim();
      math = !(trimmed.length > 2 && trimmed.endsWith('$$'));
      continue;
    }
    if (PAGE_BREAK.test(line)) {
      kinds[index] = 'break';
      continue;
    }
    if (!table && isTableRow(line) && isTableSep(next)) table = true;
    if (table) {
      if (!line.trim() || (!isTableRow(line) && !isTableSep(line))) table = false;
      else {
        kinds[index] = 'table';
        continue;
      }
    }
    if (isIndentedCode(line) || (kinds[index - 1] === 'code' && line.trim() === '' && isIndentedCode(next))) {
      kinds[index] = 'code';
    }
  }
  return { lines, kinds };
}

export function collectOutline(source, { skipToc = true } = {}) {
  const { lines, kinds } = lineKinds(source);
  const headings = [];
  for (let index = 0; index < lines.length; index++) {
    const kind = kinds[index];
    if (kind === 'fence' || kind === 'math' || kind === 'front' || kind === 'code' || kind === 'table') continue;
    if (skipToc && kind === 'toc') continue;
    const atx = headingMatch(lines[index]);
    if (atx) {
      headings.push({ depth: atx.depth, text: cleanHeadingText(atx.text), line: index });
      continue;
    }
    const underline = lines[index + 1] || '';
    if (kind === 'prose' && lines[index].trim() && /^( {0,3})(=+|-+)\s*$/.test(underline) && !headingMatch(lines[index])) {
      headings.push({
        depth: underline.trim().startsWith('=') ? 1 : 2,
        text: cleanHeadingText(lines[index]),
        line: index,
      });
      index += 1;
    }
  }
  return headings;
}

function tocLabel(text) {
  return text.replace(/[[\]]/g, '');
}

export function buildTocBlock(headings) {
  const items = headings.filter((item, index) => !(index === 0 && item.depth === 1));
  const source = items.length ? items : headings;
  if (!source.length) return '';
  const base = Math.min(...source.map((item) => item.depth));
  const lines = source.map((item) => `${'  '.repeat(Math.max(0, item.depth - base))}- ${tocLabel(item.text)}`);
  return `${TOC_OPEN}\n**目录**\n\n${lines.join('\n')}\n${TOC_CLOSE}`;
}

function tocRange(source) {
  const text = normalizeNewlines(source);
  const start = text.indexOf(TOC_OPEN);
  if (start < 0) return null;
  const close = text.indexOf(TOC_CLOSE, start + TOC_OPEN.length);
  if (close < 0) return null;
  let from = start;
  let to = close + TOC_CLOSE.length;
  if (text[to] === '\n') to += 1;
  if (from > 0 && text[from - 1] === '\n' && (from === 1 || text[from - 2] === '\n')) from -= 1;
  return { from, to, text };
}

export function hasTocBlock(source) {
  return tocRange(source) !== null;
}

export function upsertToc(source) {
  const original = normalizeNewlines(source);
  const range = tocRange(original);
  const body = range ? `${original.slice(0, range.from)}${original.slice(range.to)}` : original;
  const headings = collectOutline(body);
  const block = buildTocBlock(headings);
  if (!block) return { text: original, changed: false };

  let next;
  if (range) {
    const before = original.slice(0, range.from).replace(/\n+$/, '');
    const after = original.slice(range.to).replace(/^\n+/, '');
    next = `${before}${before ? '\n\n' : ''}${block}${after ? `\n\n${after}` : '\n'}`;
  } else {
    const front = frontMatterLength(original);
    const rest = original.slice(front);
    const lines = rest.split('\n');
    let consumed = 0;
    let insertAt = front;
    if (/^ {0,3}#\s+\S/.test(lines[0] || '')) {
      consumed = lines[0].length + (lines.length > 1 ? 1 : 0);
      let cursor = 1;
      while (cursor < lines.length && lines[cursor].trim() === '') {
        consumed += lines[cursor].length + 1;
        cursor += 1;
      }
      insertAt = front + consumed;
    }
    const before = original.slice(0, insertAt).replace(/\n+$/, '');
    const after = original.slice(insertAt).replace(/^\n+/, '');
    next = `${before}${before ? '\n\n' : ''}${block}${after ? `\n\n${after}` : '\n'}`;
  }
  if (original.endsWith('\n') && !next.endsWith('\n')) next += '\n';
  if (!original.endsWith('\n') && next.endsWith('\n')) next = next.slice(0, -1);
  return { text: next, changed: next !== original };
}

function hardBreak(line) {
  if (/ {2,}$/.test(line)) return `${line.replace(/[ \t]+$/g, '')}  `;
  if (/\\$/.test(line) && !/\\\\$/.test(line)) return line.replace(/[ \t]+$/g, '');
  return line.replace(/[ \t]+$/g, '');
}

export function formatMarkdown(source) {
  const original = normalizeNewlines(source);
  const { lines, kinds } = lineKinds(original);
  const out = [];
  let blank = false;

  for (let index = 0; index < lines.length; index++) {
    const kind = kinds[index];
    const line = lines[index];
    if (kind !== 'prose' && kind !== 'toc') {
      if (blank && out.length && out[out.length - 1] !== '') out.push('');
      blank = false;
      out.push(line);
      continue;
    }
    if (line.trim() === '') {
      blank = out.length > 0;
      continue;
    }
    const heading = headingMatch(line);
    if (heading && out.length && out[out.length - 1] !== '') out.push('');
    else if (blank && out.length && out[out.length - 1] !== '') out.push('');
    blank = false;
    out.push(hardBreak(line));
  }

  while (out.length && out[0] === '') out.shift();
  while (out.length && out[out.length - 1] === '') out.pop();
  if (!out.length) return original.trim() ? original : '';
  const text = `${out.join('\n')}\n`;
  if (!original.endsWith('\n')) return text.slice(0, -1);
  return text;
}

export function headingOffset(source, outlineIndex) {
  const headings = collectOutline(source, { skipToc: false });
  const heading = headings[outlineIndex];
  if (!heading) return -1;
  const lines = normalizeNewlines(source).split('\n');
  let offset = 0;
  for (let index = 0; index < heading.line; index++) offset += lines[index].length + 1;
  return offset;
}
