/**
 * The poster is drawn from an isolated SVG image that cannot reach web fonts.
 * A substitute font has other widths, so lines would wrap differently inside
 * boxes that already have a fixed height, and the last lines would be cut off.
 */

const unquote = (name) => name.trim().replace(/^["']|["']$/g, '');
const rangeKey = (range) => (range || 'U+0-10FFFF').split(',')
  .map((part) => part.trim().slice(2).split('-').map((code) => parseInt(code, 16)).join('-')).join();
const faceKey = (family, weight, range) => [unquote(family), weight, rangeKey(range)].join('|');

async function toDataUrl(url, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Font unavailable: ${response.status}`);
  const blob = await response.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function readLoadedFaces(loaded, signal) {
  const keys = new Set(loaded.map((face) => faceKey(face.family, face.weight, face.unicodeRange)));
  const link = document.querySelector('link[rel="stylesheet"][href^="https://fonts.googleapis.com/"]');
  const css = await (await fetch(link.href, { signal })).text();
  const faces = (css.match(/@font-face\s*\{[^}]*\}/g) || []).filter((face) => {
    const value = (name) => new RegExp(`${name}:\\s*([^;]+)`).exec(face)?.[1];
    return keys.has(faceKey(value('font-family'), value('font-weight'), value('unicode-range')));
  });
  if (faces.length < keys.size) throw new Error('Some loaded fonts are missing from the stylesheet');
  return Promise.all(faces.map(async (face) => {
    const url = /url\(([^)]+)\)/.exec(face)[1];
    return face.replace(url, await toDataUrl(unquote(url), signal));
  }));
}

/**
 * Returns the CSS of the fonts that the poster uses. When they cannot be read,
 * the poster is laid out with the installed fonts that will also draw it.
 */
export async function preparePosterFonts(poster) {
  const styled = [...poster.querySelectorAll('[style*="font-family"]')];
  const used = new Set(styled.flatMap((element) => element.style.fontFamily.split(',').map(unquote)));
  const loaded = [...document.fonts].filter((face) => face.status === 'loaded' && used.has(unquote(face.family)));
  if (!loaded.length) return '';
  try {
    return (await readLoadedFaces(loaded, AbortSignal.timeout(6000))).join('\n');
  } catch (error) {
    console.warn('Poster uses installed fonts', error);
    const webFonts = new Set(loaded.map((face) => unquote(face.family)));
    styled.forEach((element) => {
      element.style.fontFamily = element.style.fontFamily.split(',')
        .filter((name) => !webFonts.has(unquote(name))).join(',') || 'sans-serif';
    });
    return '';
  }
}
