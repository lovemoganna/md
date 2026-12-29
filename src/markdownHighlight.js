/** Colour Markdown source for the editor overlay.
 *  Size and letter spacing stay the same as the textarea so wrapping matches.
 *  Bold may use a heavier weight; the overlay is checked against caret drift.
 */

const ESCAPE = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

export function escapeHighlight(text) {
  return String(text || '').replace(/[&<>"]/g, (char) => ESCAPE[char]);
}

function span(kind, text) {
  return `<span class="md-${kind}">${escapeHighlight(text)}</span>`;
}

function paintInline(text) {
  let html = '';
  let index = 0;
  while (index < text.length) {
    const rest = text.slice(index);
    const image = /^!\[([^\]\n]*)\]\(([^)\n]*)\)/.exec(rest);
    if (image) {
      html += span('image', image[0]);
      index += image[0].length;
      continue;
    }
    const link = /^\[([^\]\n]+)\]\(([^)\n]*)\)/.exec(rest);
    if (link) {
      html += span('link', link[0]);
      index += link[0].length;
      continue;
    }
    const code = /^`([^`\n]+)`/.exec(rest);
    if (code) {
      html += span('inline-code', code[0]);
      index += code[0].length;
      continue;
    }
    const mark = /^==([^=\n]+)==/.exec(rest);
    if (mark) {
      html += span('mark', mark[0]);
      index += mark[0].length;
      continue;
    }
    const strong = /^(\*\*|__)(?=\S)([\s\S]*?\S)\1/.exec(rest);
    if (strong && !strong[2].includes('\n')) {
      html += span('strong', strong[0]);
      index += strong[0].length;
      continue;
    }
    const em = /^(\*|_)(?=\S)([\s\S]*?\S)\1/.exec(rest);
    if (em && !em[2].includes('\n') && rest[1] !== rest[0]) {
      html += span('em', em[0]);
      index += em[0].length;
      continue;
    }
    html += escapeHighlight(text[index]);
    index += 1;
  }
  return html;
}

function fenceOpen(line) {
  const match = /^ {0,3}(`{3,}|~{3,})/.exec(line);
  return match ? match[1][0] : '';
}

function fenceClose(line, fence) {
  return new RegExp(`^ {0,3}${fence}{3,}\\s*$`).test(line);
}

export function highlightMarkdown(source) {
  const text = source || '';
  if (!text) return '';
  const lines = text.split('\n');
  let fence = '';
  return lines.map((line) => {
    if (fence) {
      const html = span('fence', line);
      if (fenceClose(line, fence)) fence = '';
      return html;
    }
    const open = fenceOpen(line);
    if (open) {
      fence = open;
      return span('fence', line);
    }
    const heading = /^( {0,3}#{1,6})(?:[ \t]+(.*))?$/.exec(line);
    if (heading) {
      const marks = heading[1];
      const body = heading[2] ?? '';
      return `${span('mark-punct', marks)}${body ? ` <span class="md-heading">${paintInline(body)}</span>` : line.slice(marks.length) ? escapeHighlight(line.slice(marks.length)) : ''}`;
    }
    const quote = /^( {0,3}(?:> ?)+)(.*)$/.exec(line);
    if (quote) return `${span('quote', quote[1])}<span class="md-quote-body">${paintInline(quote[2])}</span>`;
    const list = /^( {0,3}(?:[-*+]|\d+[.)])\s+)(.*)$/.exec(line);
    if (list) return `${span('list', list[1])}<span class="md-list-body">${paintInline(list[2])}</span>`;
    if (/^ {0,3}(?:\*\s*){3,}$|^ {0,3}(?:-\s*){3,}$|^ {0,3}(?:_\s*){3,}$/.test(line)) {
      return span('mark-punct', line);
    }
    return paintInline(line);
  }).join('\n');
}
