/**
 * Keeps article text readable on the surface behind it. Article styles are
 * inline, so the correction is written into those styles and survives copying.
 */

export const TEXT_CONTRAST = 4.5;
const WHITE = [255, 255, 255];
const BLACK = [0, 0, 0];

const parsed = new Map();
export function parseColor(value) {
  const text = (value || '').trim();
  if (parsed.has(text)) return parsed.get(text);
  let color = null;
  const hex = /^#([\da-f]{3}|[\da-f]{6})$/i.exec(text)?.[1];
  if (text === 'transparent') color = [0, 0, 0, 0];
  else if (hex) {
    const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
    color = [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16)).concat(1);
  } else {
    const rgb = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(text);
    if (rgb) color = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4])];
  }
  if (parsed.size > 2000) parsed.clear();
  parsed.set(text, color);
  return color;
}

const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]));
const toHex = (rgb) => `#${[0, 1, 2].map((i) => Math.round(rgb[i]).toString(16).padStart(2, '0')).join('').toUpperCase()}`;

const toLinear = (v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const linear = Array.from({ length: 256 }, (_, v) => toLinear(v));
const channel = (v) => (Number.isInteger(v) ? linear[v] : toLinear(v));
const luminance = (rgb) => 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);

export function contrastRatio(a, b) {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

function worst(color, surfaces) {
  let low = Infinity;
  for (const surface of surfaces) low = Math.min(low, contrastRatio(color, surface));
  return low;
}

const cache = new Map();

/** The nearest shade that reads on every surface, or null when the colour already does. */
function deeper(color, surfaces, minimum) {
  const flat = color[3] === 1 ? color : over(color, surfaces[0]);
  // A little headroom covers rounding in the browser.
  const target = minimum + 0.02;
  if (worst(flat, surfaces) >= target) return null;
  const key = `${flat}|${surfaces}|${minimum}`;
  let shade = cache.get(key);
  if (shade) return shade;
  const toward = worst(BLACK, surfaces) >= worst(WHITE, surfaces) ? BLACK : WHITE;
  const aim = minimum + 0.05;
  const mix = (t) => [0, 1, 2].map((i) => Math.round(flat[i] + (toward[i] - flat[i]) * t));
  let low = 0;
  let high = 1;
  for (let i = 0; i < 8; i++) {
    const mid = (low + high) / 2;
    if (worst(mix(mid), surfaces) >= aim) high = mid;
    else low = mid;
  }
  const rgb = mix(high);
  shade = { rgb: [...rgb, 1], hex: toHex(rgb) };
  if (cache.size > 4000) cache.clear();
  cache.set(key, shade);
  return shade;
}

/** A text colour that reads on the given background. */
export function readableOn(color, background = '#FFFFFF', minimum = TEXT_CONTRAST) {
  const fg = parseColor(color);
  const bg = parseColor(background);
  if (!fg || !bg) return color;
  return deeper(fg, [over(bg, WHITE)], minimum)?.hex ?? color;
}

const SVG_END = /<\/svg>/gi;
const UNMARKED = new Set(['kbd', 'mark', 'details', 'summary']);
const BLOCKS = new Set(['p', 'div', 'section', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'table', 'figure', 'details']);
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

function declaration(css, property) {
  let at = css.indexOf(property);
  while (at > 0 && css[at - 1] !== ' ' && css[at - 1] !== ';') at = css.indexOf(property, at + 1);
  if (at === -1) return null;
  const start = at + property.length;
  const end = css.indexOf(';', start);
  const stop = end === -1 ? css.length : end;
  return { start, stop, value: css.slice(start, stop).trim() };
}

function surfacesOn(value, under) {
  const solid = parseColor(value);
  if (solid) {
    if (solid[3] === 0) return under;
    if (solid[3] === 1) return [solid];
    return under.map((surface) => over(solid, surface));
  }
  if (!value.includes('gradient')) return under;
  const stops = (value.match(/rgba?\([^)]*\)|#[\da-f]{3,6}|transparent/gi) || []).map(parseColor).filter(Boolean);
  if (!stops.length) return under;
  const mixed = under.flatMap((surface) => stops.map((stop) => over(stop, surface)));
  if (mixed.length <= 4) return mixed;
  mixed.sort((a, b) => luminance(a) - luminance(b));
  return [mixed[0], mixed[mixed.length - 1]];
}

/** A text colour that reads on the inline backgrounds behind a DOM element. */
export function readableBehind(color, element) {
  const fg = parseColor(color);
  if (!fg) return color;
  const layers = [];
  for (let node = element; node?.getAttribute; node = node.parentElement) {
    const css = node.getAttribute('style') || '';
    const image = declaration(css, 'background-image:');
    if (image) layers.unshift(image.value);
    const background = declaration(css, 'background-color:') || declaration(css, 'background:');
    if (background) layers.unshift(background.value);
  }
  const surfaces = layers.reduce((under, value) => surfacesOn(value, under), [WHITE]);
  return deeper(fg, surfaces, TEXT_CONTRAST)?.hex ?? color;
}

/**
 * Rewrite inline text colours that fall below the minimum contrast.
 * Filled badges keep their white text and get a deeper fill instead.
 */
export function ensureReadableText(html, ink = '#2B2F36', authorMark = '') {
  const stack = [{ name: '', surfaces: [WHITE], color: parseColor(ink) || [43, 47, 54, 1], skip: false }];
  const authorOpen = [];
  const closeAuthor = (name) => {
    for (let i = authorOpen.length - 1; i >= 0; i--) {
      if (authorOpen[i].name === name) {
        authorOpen.length = i;
        return;
      }
    }
  };
  const out = [];
  let copied = 0;
  let at = html.indexOf('<');
  while (at !== -1) {
    if (authorMark && html.startsWith(authorMark, at)) {
      const start = at + authorMark.length;
      const tag = /^<[^>"']*(?:(?:"[^"]*"|'[^']*')[^>"']*)*>/.exec(html.slice(start))?.[0];
      if (!tag) break;
      const name = /^<\/?([a-zA-Z][\w-]*)/.exec(tag)?.[1].toLowerCase();
      if (tag[1] === '/') closeAuthor(name);
      else if (name && !VOID.has(name) && !tag.endsWith('/>')) {
        if (BLOCKS.has(name)) closeAuthor('p');
        const style = /\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
        const css = style?.[1] ?? style?.[2] ?? '';
        authorOpen.push({ name, depth: stack.length, styled: /(?:^|;)\s*(?:color|background(?:-color|-image)?)\s*:/i.test(css) || /\s(?:color|bgcolor)\s*=/i.test(tag) });
      }
      at = html.indexOf('<', start + tag.length);
      continue;
    }
    if (html.startsWith('<!--', at)) {
      const close = html.indexOf('-->', at);
      at = close === -1 ? -1 : html.indexOf('<', close);
      continue;
    }
    if (html.slice(at, at + 4).toLowerCase() === '<svg') {
      SVG_END.lastIndex = at;
      if (SVG_END.exec(html)) {
        at = html.indexOf('<', SVG_END.lastIndex);
        continue;
      }
    }
    let end = html.indexOf('>', at);
    if (end === -1) break;
    if (html.charCodeAt(at + 1) === 47) {
      const name = html.slice(at + 2, end).trim().toLowerCase();
      if (authorOpen.length && UNMARKED.has(name) && !stack.some((entry) => entry.name === name)) closeAuthor(name);
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].name === name) {
          stack.length = i;
          break;
        }
      }
      while (authorOpen.length && authorOpen[authorOpen.length - 1].depth > stack.length) authorOpen.pop();
      at = html.indexOf('<', end + 1);
      continue;
    }
    let tag = html.slice(at, end + 1);
    // Attribute values may hold a raw ">".
    let quotes = 0;
    for (let q = tag.indexOf('"'); q !== -1; q = tag.indexOf('"', q + 1)) quotes++;
    if (quotes % 2) {
      const quoted = /^<[^>"']*(?:(?:"[^"]*"|'[^']*')[^>"']*)*>/.exec(html.slice(at));
      if (quoted) {
        tag = quoted[0];
        end = at + tag.length - 1;
      }
    }
    let nameEnd = 1;
    while (nameEnd < tag.length - 1 && tag.charCodeAt(nameEnd) > 32 && tag[nameEnd] !== '/') nameEnd++;
    const name = tag.slice(1, nameEnd).toLowerCase();
    if (name && !VOID.has(name) && !tag.endsWith('/>')) {
      const parent = stack[stack.length - 1];
      if (authorOpen.length && BLOCKS.has(name)) closeAuthor('p');
      const skip = parent.skip || authorOpen.some((entry) => entry.styled) || tag.includes('data-ornament') || tag.includes('data-wechat-strip') || tag.includes('class="article-divider"');
      const styleAt = skip ? -1 : tag.indexOf(' style="');
      if (styleAt === -1) {
        stack.push({ name, surfaces: parent.surfaces, color: parent.color, skip });
      } else {
        const from = styleAt + 8;
        const to = tag.indexOf('"', from);
        const original = tag.slice(from, to);
        let css = original;
        let surfaces = parent.surfaces;
        const background = css.includes('background') && (declaration(css, 'background-color:') || declaration(css, 'background:'));
        if (background) {
          let value = background.value;
          if (tag.includes('data-filled')) {
            const fill = parseColor(value);
            const shade = fill && deeper(fill, [WHITE], TEXT_CONTRAST);
            if (shade) {
              css = css.replaceAll(value, shade.hex);
              value = shade.hex;
            }
          }
          surfaces = surfacesOn(value, parent.surfaces);
        }
        const declared = declaration(css, 'color:');
        const own = declared && parseColor(declared.value);
        let color = own || parent.color;
        if ((own || surfaces !== parent.surfaces) && !html.startsWith(`</${name}>`, end + 1)) {
          const shade = deeper(color, surfaces, TEXT_CONTRAST);
          if (shade) {
            css = declared
              ? `${css.slice(0, declared.start)} ${shade.hex}${css.slice(declared.stop)}`
              : `${css.trim().replace(/;?$/, ';')} color: ${shade.hex};`;
            color = shade.rgb;
          } else if (own && own[3] < 1) {
            color = [...over(own, surfaces[0]), 1];
          }
        }
        stack.push({ name, surfaces, color, skip });
        if (css !== original) {
          out.push(html.slice(copied, at + from), css);
          copied = at + to;
        }
      }
    }
    at = html.indexOf('<', end + 1);
  }
  if (!out.length) return html;
  out.push(html.slice(copied));
  return out.join('');
}
