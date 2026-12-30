/**
 * Finds the lines the browser actually rendered. Pagination cuts between
 * these lines and the PDF text layer is placed on them.
 */

const ranges = new WeakMap();
function rangeOf(node) {
  const doc = node.ownerDocument;
  let range = ranges.get(doc);
  if (!range) {
    range = doc.createRange();
    ranges.set(doc, range);
  }
  return range;
}

export function sameLine(a, b) {
  const overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  const shorter = Math.min(a.bottom - a.top, b.bottom - b.top);
  return overlap > shorter * 0.5;
}

export function unionBox(boxes) {
  let out = null;
  for (const box of boxes) {
    if (!box.height && !box.width) continue;
    if (!out) out = { left: box.left, top: box.top, right: box.right, bottom: box.bottom };
    else {
      out.left = Math.min(out.left, box.left);
      out.top = Math.min(out.top, box.top);
      out.right = Math.max(out.right, box.right);
      out.bottom = Math.max(out.bottom, box.bottom);
    }
  }
  return out;
}

function boxesOf(node, start, end) {
  const range = rangeOf(node);
  range.setStart(node, start);
  range.setEnd(node, end);
  return [...range.getClientRects()].filter((box) => box.height > 0);
}

const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

/** Offsets where a cut cannot break a surrogate pair or an emoji sequence. */
export function graphemeEnds(text) {
  const ends = [];
  if (/^[\u0000-\u02ff\u3000-\u9fff\uff00-\uffef\u2000-\u200a\u2010-\u2027]*$/.test(text) || !segmenter) {
    for (let i = 0; i < text.length;) {
      i += text.codePointAt(i) > 0xffff ? 2 : 1;
      ends.push(i);
    }
    return ends;
  }
  for (const { index, segment } of segmenter.segment(text)) ends.push(index + segment.length);
  return ends;
}

/**
 * Split part of a text node into the pieces that sit on one rendered line.
 * Each piece has offsets into the node and the box it covers.
 */
export function textSegments(node, start = 0, end = node.nodeValue.length) {
  if (end <= start) return [];
  const all = boxesOf(node, start, end);
  if (!all.length) return [];
  const whole = unionBox(all);
  if (all.every((box) => sameLine(box, all[0]))) return [{ start, end, ...whole }];

  const text = node.nodeValue;
  const ends = graphemeEnds(text.slice(start, end)).map((offset) => offset + start);
  const begin = (i) => (i ? ends[i - 1] : start);
  const boxAt = (i) => unionBox(boxesOf(node, begin(i), ends[i]));
  const segments = [];
  let i = 0;
  while (i < ends.length) {
    let first = i;
    let line = null;
    while (first < ends.length && !(line = boxAt(first))) first++;
    if (!line) {
      if (segments.length) segments.at(-1).end = end;
      break;
    }
    const onLine = (k) => {
      // Collapsed spaces have no box; judge by the nearest visible neighbour.
      for (let j = k; j > first; j--) {
        const box = boxAt(j);
        if (box) return sameLine(line, box);
      }
      return true;
    };
    let low = first;
    let step = 8;
    let high = Math.min(ends.length, first + step);
    while (high < ends.length && onLine(high)) {
      low = high;
      step *= 2;
      high = Math.min(ends.length, first + step);
    }
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (onLine(middle)) low = middle;
      else high = middle;
    }
    const box = unionBox(boxesOf(node, begin(first), ends[low]).filter((item) => sameLine(line, item))) || line;
    segments.push({ start: begin(i), end: ends[low], ...box });
    i = low + 1;
  }
  return segments;
}
