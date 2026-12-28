const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function isWide(ch) {
  const code = ch.codePointAt(0);
  return (code >= 0x1100 && code <= 0x115f)
    || (code >= 0x2e80 && code <= 0xa4cf && code !== 0x303f)
    || (code >= 0xac00 && code <= 0xd7a3)
    || (code >= 0xf900 && code <= 0xfaff)
    || (code >= 0xfe10 && code <= 0xfe19)
    || (code >= 0xfe30 && code <= 0xfe6f)
    || (code >= 0xff00 && code <= 0xff60)
    || (code >= 0xffe0 && code <= 0xffe6)
    || (code >= 0x20000 && code <= 0x3fffd);
}

const isBox = (ch) => ch >= '\u2500' && ch <= '\u257f';
const isSymbol = (ch) => /[▶►◀◄▼▲→←↑↓⇒⇐]/.test(ch);

function isAnchor(chars, i) {
  const ch = chars[i];
  if (ch === '|' || isBox(ch) || isSymbol(ch)) return true;
  return ch === '+' && (/[-=]/.test(chars[i - 1] || '') || /[-=]/.test(chars[i + 1] || ''));
}

const cell = (width, html, extra = '') => `<span style="display: inline-block; width: ${width}ch; white-space: pre;${extra}">${html}</span>`;
const round = (n) => Math.round(n * 100) / 100;

/** Every character on a fixed grid, Chinese taking two columns. */
function gridDiagram(code) {
  let html = '';
  let run = '';
  let kind = 0;
  const flush = () => {
    if (!run) return;
    html += kind ? cell([...run].length * kind, escape(run), ' text-align: center;') : escape(run);
    run = '';
  };
  for (const ch of code) {
    const next = ch.codePointAt(0) < 0x80 ? 0 : isWide(ch) ? 2 : 1;
    if (next !== kind) flush();
    kind = next;
    run += ch;
  }
  flush();
  return html;
}

// Split a line into pieces that start at a border or after a wide gap.
function pieces(line) {
  const chars = [...line];
  const out = [];
  let start = 0;
  let col2 = 0;
  let colN = 0;
  let wide = 0;
  const marks = [];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const anchor = isAnchor(chars, i);
    const gapStart = i > 1 && ch !== ' ' && chars[i - 1] === ' ' && chars[i - 2] === ' ' && chars.slice(0, i).some((c) => c !== ' ');
    if (anchor || gapStart) marks.push({ at: i, col2, colN, wide, anchor });
    const w = isWide(ch);
    if (w) wide += 1;
    col2 += w ? 2 : 1;
    colN += w ? 1.67 : 1;
  }
  for (const mark of marks) {
    if (mark.at > start) out.push({ text: chars.slice(start, mark.at).join('') });
    out.push({ mark });
    start = mark.at;
  }
  if (start < chars.length) out.push({ text: chars.slice(start).join('') });
  return { out, marks };
}

/**
 * Keep Chinese at its natural width and move only the borders and column
 * starts that follow it onto the columns the rest of the drawing uses.
 */
function snappedDiagram(code) {
  const lines = code.split('\n').map(pieces);
  const references = [];
  lines.forEach(({ marks }, row) => {
    for (const mark of marks) if (!mark.wide) references.push({ row, col: mark.col2, anchor: mark.anchor });
  });

  return lines.map(({ out }, row) => {
    const targets = new Map();
    for (const piece of out) {
      const mark = piece.mark;
      if (!mark?.wide) continue;
      let best = null;
      for (const ref of references) {
        if (ref.anchor !== mark.anchor || Math.abs(ref.row - row) > 12) continue;
        const distance = Math.min(Math.abs(ref.col - mark.col2), Math.abs(ref.col - mark.colN));
        const limit = mark.anchor ? Math.max(1.5, mark.wide * 0.5) : 1.2;
        if (distance > limit) continue;
        const score = distance + Math.abs(ref.row - row) * 0.05;
        if (!best || score < best.score) best = { col: ref.col, score };
      }
      if (best) targets.set(mark, best.col);
    }
    if (!targets.size) return escape(out.map((piece) => piece.text || '').join(''));

    let html = '';
    let pending = '';
    let origin = 0;
    for (const piece of out) {
      if (piece.mark) {
        const target = targets.get(piece.mark) ?? (piece.mark.wide ? null : piece.mark.col2);
        if (target === null || target <= origin) continue;
        if (pending) html += [...pending].some(isWide) ? cell(round(target - origin), escape(pending)) : escape(pending);
        pending = '';
        origin = target;
        continue;
      }
      pending += piece.text;
    }
    return html + escape(pending);
  }).join('\n');
}

export function renderTextDiagram(code, layout = 'auto') {
  const text = code.replace(/\t/g, '    ');
  if (layout === 'natural') return escape(text);
  if (layout === 'grid') return gridDiagram(text);
  return snappedDiagram(text);
}

export const hasBoxDrawing = (code) => /[\u2500-\u257f]/.test(code);
