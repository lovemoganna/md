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

// OKLab keeps hue and saturation while the lightness moves.
function toLab(rgb) {
  const [r, g, b] = [channel(rgb[0]), channel(rgb[1]), channel(rgb[2])];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}

function fromLab(L, a, b) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ].map((v) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
}

function inGamut(L, a, b) {
  let chroma = 1;
  let rgb = fromLab(L, a, b);
  for (let i = 0; i < 30 && rgb.some((v) => v < -0.5 || v > 255.5); i++) {
    chroma *= 0.92;
    rgb = fromLab(L, a * chroma, b * chroma);
  }
  return rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))));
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
  const [L, a, b] = toLab(flat);
  const end = toward === BLACK ? 0 : 1;
  const shadeAt = (t) => (t >= 1 ? toward : inGamut(L + (end - L) * t, a, b));
  let low = 0;
  let high = 1;
  for (let i = 0; i < 10; i++) {
    const mid = (low + high) / 2;
    if (worst(shadeAt(mid), surfaces) >= aim) high = mid;
    else low = mid;
  }
  const rgb = shadeAt(high);
  shade = { rgb: [...rgb, 1], hex: toHex(rgb) };
  if (cache.size > 4000) cache.clear();
  cache.set(key, shade);
  return shade;
}

const DARK_INK = '#18181B';

/**
 * Colours for a solid badge. A fill that is only a little too light for white
 * text is deepened; a clearly light fill keeps its colour and takes dark text.
 */
export function badgeColors(fill) {
  const rgb = parseColor(fill);
  if (!rgb) return { fill, text: '#FFFFFF', dark: false };
  const shade = deeper(rgb, [WHITE], TEXT_CONTRAST);
  if (!shade) return { fill, text: '#FFFFFF', dark: false };
  const onPage = contrastRatio(rgb, WHITE);
  // A nearly white fill would vanish on the page, so it is deepened as well.
  if (onPage < 3.5 && onPage >= 1.5) {
    const ink = parseColor(DARK_INK);
    const text = deeper(ink, [rgb], TEXT_CONTRAST)?.hex ?? DARK_INK;
    if (contrastRatio(parseColor(text), rgb) >= TEXT_CONTRAST) return { fill, text, dark: true };
  }
  return { fill: shade.hex, text: '#FFFFFF', dark: false };
}

/** A text colour that reads on the given background. */
export function readableOn(color, background = '#FFFFFF', minimum = TEXT_CONTRAST) {
  const fg = parseColor(color);
  const bg = parseColor(background);
  if (!fg || !bg) return color;
  return deeper(fg, [over(bg, WHITE)], minimum)?.hex ?? color;
}

const SVG_END = /<\/svg>/gi;
const QUOTED_TAG = /<[^>"']*(?:(?:"[^"]*"|'[^']*')[^>"']*)*>/y;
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

const styles = new Map();
function styleColors(css) {
  let found = styles.get(css);
  if (found) return found;
  const background = css.includes('background') ? declaration(css, 'background-color:') || declaration(css, 'background:') : null;
  const declared = declaration(css, 'color:');
  found = { background, declared, own: declared && parseColor(declared.value) };
  if (styles.size > 3000) styles.clear();
  styles.set(css, found);
  return found;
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

const skipped = (element) => element.localName === 'svg' || element.hasAttribute('data-wechat-strip')
  || element.hasAttribute('data-ornament') || element.classList.contains('article-divider');

/**
 * Count the text runs in a rendered article that fall below the minimum contrast
 * on the white page it is copied to. Text whose background cannot be judged,
 * such as an image, is left out.
 */
export function countUnreadableText(root, styleOf, toColor = parseColor) {
  let count = 0;
  const visit = (element, under, fades) => {
    if (skipped(element)) return;
    const style = styleOf(element);
    if (style.display === 'none') return;
    const opacity = Number(style.opacity);
    if (opacity === 0) return;
    if (opacity < 1) fades = [{ opacity, under }, ...fades];
    let surfaces = under;
    const base = toColor(style.backgroundColor);
    if (!base || style.backgroundClip === 'text' || (style.backgroundClip === undefined && style.webkitBackgroundClip === 'text')) surfaces = null;
    else if (base[3] === 1) surfaces = [base];
    else if (surfaces && base[3] > 0) surfaces = surfaces.map((surface) => over(base, surface));
    const image = style.backgroundImage;
    if (surfaces && image !== 'none') {
      const stops = image.match(/(?:rgba?|oklch|oklab|lab|lch|color|hsla?)\([^)]*\)/g) || [];
      const colors = stops.map(toColor);
      const full = /^(?:auto|auto auto|cover|100% 100%)$/.test(style.backgroundSize);
      if (!image.startsWith('linear-gradient') || !full || !colors.length || colors.some((c) => !c) || (image.match(/gradient\(/g) || []).length > 1) surfaces = null;
      else {
        surfaces = surfaces.flatMap((surface) => colors.map((c) => over(c, surface)));
        if (surfaces.length > 4) {
          surfaces.sort((x, y) => luminance(x) - luminance(y));
          surfaces = [surfaces[0], surfaces[surfaces.length - 1]];
        }
      }
    }
    const classes = element.classList;
    const math = classes.contains('article-math') || classes.contains('article-inline-math');
    let text = math || (element.localName === 'li' && style.listStyleType !== 'none');
    for (let node = element.firstChild; !text && node; node = node.nextSibling) text = node.nodeType === 3 && node.nodeValue.trim() !== '';
    if (text && surfaces && style.visibility !== 'hidden' && parseFloat(style.fontSize) > 0) {
      const color = toColor(style.color);
      if (color && color[3] > 0) {
        const faint = surfaces.some((surface) => {
          let shown = over(color, surface);
          let behind = surface;
          for (const fade of fades) {
            const page = fade.under?.[0] ?? WHITE;
            shown = over([...shown, fade.opacity], page);
            behind = over([behind[0], behind[1], behind[2], fade.opacity], page);
          }
          return contrastRatio(shown, behind) < TEXT_CONTRAST;
        });
        if (faint) count += 1;
      }
    }
    if (math) return;
    for (const child of element.children) visit(child, surfaces, fades);
  };
  visit(root, [WHITE], []);
  return count;
}

/**
 * Rewrite inline text colours that fall below the minimum contrast.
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
  let nextQuote = html.indexOf('"');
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
    const first = html.charCodeAt(at + 1);
    if ((first === 115 || first === 83) && html.slice(at + 1, at + 4).toLowerCase() === 'svg') {
      SVG_END.lastIndex = at;
      if (SVG_END.exec(html)) {
        at = html.indexOf('<', SVG_END.lastIndex);
        continue;
      }
    }
    let end = html.indexOf('>', at);
    if (end === -1) break;
    if (first === 47) {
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
    // Attribute values may hold a raw ">".
    if (nextQuote !== -1 && nextQuote < at) nextQuote = html.indexOf('"', at);
    let quotes = 0;
    while (nextQuote !== -1 && nextQuote < end) {
      quotes++;
      nextQuote = html.indexOf('"', nextQuote + 1);
    }
    if (quotes % 2) {
      QUOTED_TAG.lastIndex = at;
      if (QUOTED_TAG.test(html)) end = QUOTED_TAG.lastIndex - 1;
    }
    let nameEnd = at + 1;
    while (nameEnd < end && html.charCodeAt(nameEnd) > 32 && html.charCodeAt(nameEnd) !== 47) nameEnd++;
    const name = html.slice(at + 1, nameEnd).toLowerCase();
    if (name && !VOID.has(name) && html.charCodeAt(end - 1) !== 47) {
      const tag = html.slice(at, end + 1);
      const parent = stack[stack.length - 1];
      if (authorOpen.length && BLOCKS.has(name)) closeAuthor('p');
      const attrs = tag.indexOf(' style="');
      const head = attrs === -1 ? tag : tag.slice(0, attrs);
      const skip = parent.skip || (authorOpen.length > 0 && authorOpen.some((entry) => entry.styled)) || (head.length > name.length + 2 && (head.includes('data-ornament') || head.includes('data-wechat-strip') || head.includes('class="article-divider"')));
      const styleAt = skip ? -1 : attrs;
      if (styleAt === -1) {
        stack.push({ name, surfaces: parent.surfaces, color: parent.color, skip });
      } else {
        const from = styleAt + 8;
        const to = tag.indexOf('"', from);
        const original = tag.slice(from, to);
        let css = original;
        let surfaces = parent.surfaces;
        const { background, declared, own } = styleColors(css);
        if (background) surfaces = surfacesOn(background.value, parent.surfaces);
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
