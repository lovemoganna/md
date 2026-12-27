import {
  CODE_THEMES,
  COMPONENT_STYLE_OPTIONS,
  DEFAULT_STYLE_STATE,
  componentStyleValue,
} from './themes.js';

const articleScaleOptions = new Set([80, 90, 100, 110, 120, 130, 140, 150]);

export function normalizedArticleScale(value) {
  const percent = Number(value);
  return articleScaleOptions.has(percent) ? percent : DEFAULT_STYLE_STATE.articleScale;
}

// These values are written into style attributes, so their format is checked.
const formats = {
  primaryColor: /^#[0-9a-f]{6}$/i,
  fontSize: /^\d{1,2}(?:\.\d+)?px$/,
  letterSpacing: /^-?\d{1,2}(?:\.\d+)?(?:px|em)$/,
  lineHeight: /^\d(?:\.\d+)?$/,
  paragraphSpacing: /^\d(?:\.\d+)?$/,
};

function sameShape(value, defaults) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return Object.fromEntries(Object.entries(defaults).map(([key, fallback]) =>
    [key, typeof source[key] === typeof fallback ? source[key] : fallback]));
}

/**
 * Complete a stored or imported style. Anything with an unexpected type or
 * format falls back to the default, so a damaged file cannot break rendering.
 */
export function mergeStyle(style) {
  const defaults = structuredClone(DEFAULT_STYLE_STATE);
  const merged = {
    ...sameShape(style, defaults),
    articleScale: normalizedArticleScale(style?.articleScale),
    componentFonts: sameShape(style?.componentFonts, defaults.componentFonts),
    headingStyles: sameShape(style?.headingStyles, defaults.headingStyles),
  };
  for (const [key, format] of Object.entries(formats)) {
    if (!format.test(merged[key])) merged[key] = defaults[key];
  }
  if (!CODE_THEMES.some((theme) => theme.id === merged.codeTheme)) merged.codeTheme = defaults.codeTheme;
  if (!['h1', 'h2', 'h3', 'h4'].includes(merged.activeHeadingLevel)) merged.activeHeadingLevel = defaults.activeHeadingLevel;
  for (const key of Object.keys(COMPONENT_STYLE_OPTIONS)) {
    merged[key] = componentStyleValue({ ...style }, key);
  }
  return merged;
}
