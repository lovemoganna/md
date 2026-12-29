/** Find and replace helpers for the Markdown editor. Matching is literal. */

export function findNextIndex(text, query, from = 0) {
  if (!query) return -1;
  const source = text || '';
  const start = Math.max(0, from);
  const found = source.indexOf(query, start);
  if (found >= 0) return found;
  return start > 0 ? source.indexOf(query, 0) : -1;
}

export function replaceAllText(text, query, replacement) {
  if (!query) return { text: text || '', count: 0 };
  const source = text || '';
  const parts = source.split(query);
  return { text: parts.join(replacement ?? ''), count: parts.length - 1 };
}
