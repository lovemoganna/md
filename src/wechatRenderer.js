// ============================================================================
// WeChat Inline-Style Markdown Renderer (MECE Enhanced Edition)
// Supports: Per-Component Custom Fonts, Callout Alerts, SVG Math,
// Highlight Marks, Task Lists, 4 Table Styles, 4 Divider Styles,
// 3 Image Frames, WeChat Header & Footer Cards
// ============================================================================

import { Marked, Tokenizer } from 'marked';
import {
  THEME_PRESETS,
  CODE_THEMES,
  resolveComponentFontCss,
  componentStyleValue,
} from './themes.js';
import { isPlainLanguage, isTextDiagram, markSqlFunctions, resolveCodeLanguage } from './codeLanguage.js';
import { hasBoxDrawing, renderTextDiagram } from './textDiagram.js';
import { badgeColors, ensureReadableText, readableOn } from './articleContrast.js';

export { readableOn };

export function hexToRgba(hex, alpha = 1) {
  const clean = (hex || '#232629').replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0');
  const num = parseInt(full, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Compute East Asian display column width of a string (CJK/fullwidth = 2 cols, ASCII = 1 col)
 */
function getDisplayWidth(str) {
  let w = 0;
  for (const ch of str) {
    const code = ch.codePointAt(0);
    // CJK Unified Ideographs, CJK Punctuation, Fullwidth Forms, etc.
    if (
      (code >= 0x1100 && code <= 0x115f) ||
      (code >= 0x2e80 && code <= 0xa4cf && code !== 0x303f) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe10 && code <= 0xfe19) ||
      (code >= 0xfe30 && code <= 0xfe6f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6) ||
      (code >= 0x20000 && code <= 0x2fffd) ||
      (code >= 0x30000 && code <= 0x3fffd)
    ) {
      w += 2;
    } else {
      w += 1;
    }
  }
  return w;
}

/**
 * Render an ASCII/Markdown pipe table inside a code block with exact column vertical border alignment
 * so that CJK + English mixed characters align pixel-perfectly regardless of font fallback!
 */
function formatCodeBlockPipeTables(escapedHtml, codeFontCss, codeFontSize, fgColor) {
  const lines = escapedHtml.split('\n');
  const out = [];
  let i = 0;

  const isPipeRow = (line) => {
    const trimmed = line.trim();
    return trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.length > 2;
  };

  const isSeparatorCell = (cellText) => /^:?-{2,}:?$/.test(cellText.trim());

  while (i < lines.length) {
    if (isPipeRow(lines[i])) {
      const tableLines = [];
      while (i < lines.length && isPipeRow(lines[i])) {
        tableLines.push(lines[i]);
        i++;
      }

      if (tableLines.length >= 2) {
        // Parse rows and compute exact max display width (in terminal ch units) per column
        const leadingIndentMatch = tableLines[0].match(/^([ \t]*)/);
        const leadingIndent = leadingIndentMatch ? leadingIndentMatch[1] : '';

        const parsedRows = tableLines.map((rawLine) => {
          const inner = rawLine.trim().replace(/^\|/, '').replace(/\|$/, '');
          return inner.split('|').map((c) => c.trim());
        });

        const colCount = Math.max(...parsedRows.map((r) => r.length));
        const colWidths = new Array(colCount).fill(3);

        for (const row of parsedRows) {
          const isSepRow = row.every((c) => isSeparatorCell(c));
          if (isSepRow) continue;
          for (let c = 0; c < row.length; c++) {
            colWidths[c] = Math.max(colWidths[c], getDisplayWidth(row[c]));
          }
        }

        const trsHtml = parsedRows
          .map((row) => {
            const isSepRow = row.every((c) => isSeparatorCell(c));
            const tds = [];
            if (leadingIndent) {
              tds.push(
                `<td style="padding: 0; margin: 0; border: none; white-space: pre; font-family: ${codeFontCss}; font-size: ${codeFontSize}; color: ${fgColor};">${leadingIndent}</td>`
              );
            }

            // Leftmost pipe column `|`
            tds.push(
              `<td style="padding: 0; margin: 0; border: 0 none transparent; white-space: pre; font-family: ${codeFontCss}; font-size: ${codeFontSize}; color: ${isSepRow ? hexToRgba(fgColor, 0.55) : fgColor}; vertical-align: middle;">|</td>`
            );

            for (let c = 0; c < colCount; c++) {
              const cellVal = row[c] ?? '';
              const targetCh = colWidths[c];

              if (isSepRow) {
                // Zero-intrinsic-width dashed rule stretched 100% across the exact pixel width of column c!
                // Never widens the column, and guarantees every `|` in the separator row aligns pixel-perfectly with header & data rows.
                tds.push(
                  `<td style="padding: 0 3px; margin: 0; border: 0 none transparent; vertical-align: middle;"><span style="display: block; width: 100%; height: 0; border-top: 1.5px dashed ${hexToRgba(fgColor, 0.52)}; font-size: 0; line-height: 0;"></span></td>`
                );
              } else {
                tds.push(
                  `<td style="padding: 0 1ch; margin: 0; border: 0 none transparent; white-space: pre; font-family: ${codeFontCss}; font-size: ${codeFontSize}; color: ${fgColor}; vertical-align: middle;"><span style="display: inline-block; min-width: ${targetCh}ch; font-family: ${codeFontCss};">${cellVal}</span></td>`
                );
              }

              // Right pipe column `|` for column c (shared by header, separator, and data rows!)
              tds.push(
                `<td style="padding: 0; margin: 0; border: 0 none transparent; white-space: pre; font-family: ${codeFontCss}; font-size: ${codeFontSize}; color: ${isSepRow ? hexToRgba(fgColor, 0.55) : fgColor}; vertical-align: middle;">|</td>`
              );
            }
            return `<tr style="background: transparent; border: 0 none transparent; margin: 0; padding: 0;">${tds.join('')}</tr>`;
          })
          .join('');

        out.push(
          `<table data-code-ascii-table="true" data-ignore-width="" style="border-collapse: collapse; border: 0 none transparent; background: transparent; margin: 2px 0; padding: 0; width: auto; font-family: ${codeFontCss}; font-size: ${codeFontSize}; line-height: 1.55;"><tbody>${trsHtml}</tbody></table>`
        );
        continue;
      } else {
        out.push(...tableLines);
        continue;
      }
    }
    out.push(lines[i]);
    i++;
  }

  return out.join('\n');
}
// Close and reopen highlighted runs at each line break, so a line number never
// lands inside a comment or string.
function splitHighlightedLines(html) {
  const open = [];
  return html.split('\n').map((line) => {
    const prefix = open.join('');
    for (const [tag] of line.matchAll(/<span[^>]*>|<\/span>/g)) {
      if (tag === '</span>') open.pop();
      else open.push(tag);
    }
    return `${prefix}${line}${'</span>'.repeat(open.length)}`;
  });
}

// Text that spacing must not touch: code, math, link targets, URLs and tags.
const verbatimBlocks = /((?:^|\n) {0,3}(`{3,}|~{3,})[^\n]*(?:\n[\s\S]*?)?(?:\n {0,3}\2[`~]*[ \t]*(?=\n|$)|$)|(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?[^`]\3(?!`)|\$\$[\s\S]*?\$\$|\$[^$\n]+\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\])/;
const verbatimInline = /\]\([^)\n]*\)|\]\[[^\]\n]*\]|\[\^[^\]\n]+\]|<[^>\n]+>|(?:https?:\/\/|www\.)[^\s<>"'，。；、！？）》」』]+|^ {0,3}\[[^\]\n]+\]:[^\n]*$/m;
const linkLabel = /^ {0,3}\[([^\]\n]+)\]:/gm;

function replaceOutside(text, pattern, transform) {
  let output = '';
  let end = 0;
  for (const match of text.matchAll(new RegExp(pattern, `g${pattern.flags}`))) {
    output += transform(text.slice(end, match.index)) + match[0];
    end = match.index + match[0].length;
  }
  return output + transform(text.slice(end));
}

export function applyPanguSpacing(markdown) {
  const source = markdown || '';
  // Uses such as [label] must keep matching their definition.
  const labels = [...source.matchAll(linkLabel)].map(([, label]) => `\\[${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]`);
  const verbatim = new RegExp([verbatimInline.source, ...labels].join('|'), 'im');
  return replaceOutside(source, verbatimBlocks, (prose) =>
    replaceOutside(normalizeOrgSubscripts(prose), verbatim, (text) => text
      .replace(/([\u4e00-\u9fa5])([A-Za-z0-9])/g, '$1 $2')
      .replace(/([A-Za-z0-9])([\u4e00-\u9fa5])/g, '$1 $2')));
}

const cjkPunctuation = /^[，。；、！？）》」』】”’（《「『【“‘：…]$/;
const cjkChar = '[\\u3400-\\u9fff，。、；：！？）》」』】”’]';
const cjkNext = '[\\u3400-\\u9fff，。、；：！？（《「『【“‘]';
const strayCjkSpace = new RegExp(`(${cjkChar})[ \\u00A0\\u3000]+(?=${cjkNext})`, 'g');

const standaloneImage = /^\s{0,3}!\[[^\]]*]\s*(?:\([^)\n]+\)|\[[^\]\n]*])\s*$/;
const markdownFence = /^\s{0,3}(`{3,}|~{3,})/;

/**
 * A picture written on its own line is a block image. Without a blank line,
 * Markdown keeps it inside the previous paragraph or callout, and the image
 * style settings never reach it.
 */
export function isolateStandaloneImages(markdown) {
  const lines = String(markdown || '').split(/\r?\n/);
  const out = [];
  let fence = '';
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const fenceMatch = line.match(markdownFence);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!fence) fence = marker;
      else if (fence === marker) fence = '';
      out.push(line);
      continue;
    }
    if (fence || !standaloneImage.test(line)) {
      out.push(line);
      continue;
    }
    if (out.length && out[out.length - 1].trim() !== '') out.push('');
    out.push(line);
    const next = lines[index + 1];
    if (next !== undefined && next.trim() !== '') out.push('');
  }
  return out.join('\n');
}

/** Drop spaces that sit between two Chinese characters. */
export function trimCjkSpaces(markdown) {
  const labels = [...markdown.matchAll(linkLabel)].map(([, label]) => `\\[${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]`);
  const verbatim = new RegExp([verbatimInline.source, ...labels].join('|'), 'im');
  return replaceOutside(markdown, verbatimBlocks, (prose) =>
    replaceOutside(prose, verbatim, (text) => text.replace(strayCjkSpace, '$1')));
}

/**
 * Fix Org-mode / rich-editor exported `word<sub>part</sub>` back into `word_part`
 * and strip empty Org-mode anchor lines `<a id="org..."></a>` that create dead gaps in WeChat
 */
// H<sub>2</sub>O and x<sub>1</sub> are subscripts, account<sub>id</sub> is an
// identifier that Org-mode split at its underscore.
const chemicalFormula = /^\d*(?:(?:A[cglmrstu]|B[aeir]|C[adelorsu]|Eu|F[er]|G[ade]|H[efgo]|I[nr]|Kr|L[aiu]|M[gno]|N[abdei]|Os|P[abdort]|R[abehnu]|S[bceimnr]|T[abehil]|Xe|Yb|Z[nr]|[HBCNOFPSKIUVWY])\d*)+$/;

function isRealSubscript(base, sub) {
  if (/^\d*[A-Za-z]$/.test(base) && /^\d+$/.test(sub)) return true;
  if (/^[1-9]\d*$/.test(sub)) return base === 'log' || chemicalFormula.test(base);
  return (/^[A-Z]$/.test(base) && /^[A-Za-z]{1,3}$/.test(sub)) || (/^[a-z]$/.test(base) && /^[a-z]$/.test(sub));
}

export function normalizeOrgSubscripts(text) {
  if (!text) return '';
  let result = text;
  // 1. Strip standalone empty Org-mode anchor lines: <a id="org..."></a>
  result = result.replace(/^[ \t]*<a\s+id=["']org[a-z0-9]+["']\s*><\/a>[ \t]*\n?/gim, '');
  // 2. Repeat to handle chained identifiers like a<sub>b</sub><sub>c</sub>
  for (let pass = 0; pass < 4; pass++) {
    const next = result.replace(
      /([A-Za-z0-9_]+)<sub>([A-Za-z0-9_]+)<\/sub>/gi,
      (match, base, sub) => (isRealSubscript(base, sub) ? match : `${base}_${sub}`)
    );
    if (next === result) break;
    result = next;
  }
  return result;
}

/**
 * Optionally remove leading Org-mode auto-generated Table of Contents block
 * (nested bullet list at top of document where every link points to `#org...`)
 */
export function stripLeadingOrgToc(text) {
  if (!text) return '';
  return text.replace(
    /^(?:[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[[^\n]+?\]\(#[^)\s]+\)[ \t]*(?:\r?\n|$))+\s*/,
    (toc) => (/\]\(#org[a-z0-9]+\)/i.test(toc) || toc.trim().split('\n').length > 1 ? '' : toc)
  );
}

/**
 * Convert highlight.js HTML (<span class="hljs-keyword">...</span>)
 * into pure inline-styled spans so WeChat Official Account preserves colors.
 */
function inlineHighlightTokens(highlightedHtml, codeThemeObj, commentStyle = 'auto') {
  const tokens = codeThemeObj.tokens || {};
  return highlightedHtml.replace(
    /<span class="([^"]+)">/g,
    (match, classList, offset) => {
      const classes = classList.split(/\s+/);
      let color = null;
      let fontStyle = '';
      let fontWeight = '';

      for (const cls of classes) {
        const key = cls.replace(/^hljs-/, '');
        if (tokens[key]) {
          color = tokens[key];
          if (key === 'comment') {
            const body = highlightedHtml.slice(offset + match.length, highlightedHtml.indexOf('</span>', offset));
            // Slanted Chinese is hard to read at code sizes.
            const slant = commentStyle === 'italic' || (commentStyle === 'auto' && !/[\u3400-\u9fff]/.test(body));
            if (slant) fontStyle = 'font-style: italic;';
          }
          if (key === 'keyword' || key === 'title' || key === 'section') {
            fontWeight = 'font-weight: 600;';
          }
          break;
        }
      }

      if (!color) {
        color = codeThemeObj.fg;
      }
      return `<span style="color: ${color}; ${fontStyle} ${fontWeight}">`;
    }
  );
}

/**
 * Resolve effective heading style id when user has 'default' selected
 */
function resolveHeadingVariant(level, styleState) {
  const chosen = styleState.headingStyles?.[level] || 'default';
  if (chosen !== 'default') return chosen;

  const preset =
    THEME_PRESETS.find((t) => t.id === styleState.themeId) || THEME_PRESETS[1];
  const key = `${level}Style`;
  return preset.defaults[key] || 'minimal';
}

/**
 * Build inline-styled Heading HTML for H1 - H4 using headingFontCss
 */
function renderHeading(level, text, styleState, headingFontCss, h2Counter, anchorId) {
  const weight = componentStyleValue(styleState, 'headingWeight');
  const align = componentStyleValue(styleState, 'headingAlign');
  if (weight === '700' && align === 'standard') return renderColoredHeading(level, text, styleState, headingFontCss, h2Counter, anchorId);
  const slot = '\u0000slot\u0000';
  let [head, tail] = renderColoredHeading(level, slot, styleState, headingFontCss, h2Counter, anchorId).split(slot);
  if (weight !== '700') {
    head = head.replace(/font-weight: 700;/g, `font-weight: ${weight};`);
    tail = tail.replace(/font-weight: 700;/g, `font-weight: ${weight};`);
  }
  if (align !== 'standard') {
    head = head.replace(/^<h\d[^>]*style="([^"]*)"/, (tag, css) => {
      const next = css.replace(/text-align: \w+; ?/, '');
      const flex = next.includes('display: flex') ? ` justify-content: ${align === 'center' ? 'center' : 'flex-start'};` : '';
      return tag.replace(css, `${next} text-align: ${align};${flex}`);
    });
  }
  return `${head}${text}${tail}`;
}

function renderColoredHeading(level, text, styleState, headingFontCss, h2Counter, anchorId) {
  const choice = componentStyleValue(styleState, 'headingColor');
  // A filled badge keeps its white text.
  if (choice === 'standard' || (level === 'h2' && resolveHeadingVariant(level, styleState) === 'pill-badge')) {
    return renderHeadingVariant(level, text, styleState, headingFontCss, h2Counter, anchorId);
  }
  const color = choice === 'theme' ? styleState.primaryColor || '#232629' : '#1F2329';
  const slot = '\u0000heading\u0000';
  const [head, tail] = renderHeadingVariant(level, slot, styleState, headingFontCss, h2Counter, anchorId).split(slot);
  // Recolour the nearest element that sets a colour around the text.
  const open = [];
  for (const tag of head.matchAll(/<(\/?)(\w+)([^>]*)>/g)) {
    if (tag[1]) open.pop();
    else open.push(tag);
  }
  const owner = open.reverse().find((tag) => /[";] ?color: /.test(tag[3]));
  if (!owner) return `${head}${text}${tail}`;
  const recoloured = owner[0].replace(/([";] ?)color: [^;"]+/, `$1color: ${color}`);
  return `${head.slice(0, owner.index)}${recoloured}${head.slice(owner.index + owner[0].length)}${text}${tail}`;
}

function renderHeadingVariant(
  level,
  text,
  styleState,
  headingFontCss,
  h2Counter,
  anchorId
) {
  const primary = styleState.primaryColor || '#232629';
  const badge = badgeColors(primary);
  const basePx = (parseInt(styleState.fontSize, 10) || 15)
    + { standard: 0, compact: -1, large: 3 }[componentStyleValue(styleState, 'headingScale')];
  const variant = resolveHeadingVariant(level, styleState);
  const rhythm = componentStyleValue(styleState, 'headingRhythm');
  const rhythmFactor = { tight: 0.72, standard: 1, open: 1.35 }[rhythm];
  const space = (before, after) => `${Math.round(before * rhythmFactor)}px 0 ${Math.round(after * rhythmFactor)}px`;
  const idAttr = anchorId ? ` id="${anchorId}"` : '';

  if (level === 'h1') {
    const size = `${basePx + 6}px`;
    switch (variant) {
      case 'centered-line':
        return `<h1${idAttr} style="margin: ${space(28, 18)}; padding: 0; text-align: center; font-family: ${headingFontCss}; line-height: 1.4;">
          <span style="display: inline-block; padding: 6px 18px; font-size: ${size}; font-weight: 700; color: ${primary}; border-top: 2px solid ${primary}; border-bottom: 2px solid ${primary}; letter-spacing: 0.04em; font-family: ${headingFontCss};">${text}</span>
        </h1>`;
      case 'editorial-box':
        return `<h1${idAttr} style="margin: ${space(28, 18)}; padding: 12px 18px; font-family: ${headingFontCss}; font-size: ${size}; font-weight: 700; color: ${primary}; background-color: ${hexToRgba(primary, 0.05)}; border: 1.5px solid ${primary}; border-radius: 6px; line-height: 1.4; text-align: center;">${text}</h1>`;
      case 'bottom-highlight':
        return `<h1${idAttr} style="margin: ${space(28, 18)}; padding: 0; font-family: ${headingFontCss}; line-height: 1.4;">
          <span style="display: inline; font-size: ${size}; font-weight: 700; color: #18181B; background: linear-gradient(180deg, transparent 58%, ${hexToRgba(primary, 0.28)} 58%); padding: 0 4px; font-family: ${headingFontCss};">${text}</span>
        </h1>`;
      case 'left-bar':
        return `<h1${idAttr} style="margin: ${space(28, 18)}; padding: 4px 0 4px 14px; font-family: ${headingFontCss}; font-size: ${size}; font-weight: 700; color: #18181B; border-left: 5px solid ${primary}; line-height: 1.4;">${text}</h1>`;
      default:
        return `<h1${idAttr} style="margin: ${space(28, 16)}; padding: 0; font-family: ${headingFontCss}; font-size: ${size}; font-weight: 700; color: #18181B; line-height: 1.4;">${text}</h1>`;
    }
  }

  if (level === 'h2') {
    const size = `${basePx + 2}px`;
    const numStr = String(h2Counter).padStart(2, '0');
    switch (variant) {
      case 'left-bar-dotted':
        return `<h2${idAttr} style="margin: ${space(26, 14)}; padding: 0 0 8px 0; font-family: ${headingFontCss}; font-size: ${size}; font-weight: 700; color: #1F2329; border-bottom: 1.5px dotted ${hexToRgba(primary, 0.38)}; line-height: 1.4; letter-spacing: 0.01em;"><span style="display: inline-block; border-left: 4px solid ${primary}; padding-left: 9px; line-height: 1.25; font-family: ${headingFontCss};">${text}</span></h2>`;
      case 'left-bar':
        return `<h2${idAttr} style="margin: ${space(26, 14)}; padding: 2px 0 2px 11px; font-family: ${headingFontCss}; font-size: ${size}; font-weight: 700; color: #1F2329; border-left: 4px solid ${primary}; line-height: 1.4;">${text}</h2>`;
      case 'index-editorial':
        return `<h2${idAttr} style="margin: ${space(28, 14)}; padding: 0 0 8px 0; font-family: ${headingFontCss}; font-size: ${size}; font-weight: 700; color: #1F2329; border-bottom: 1px solid ${hexToRgba(primary, 0.22)}; line-height: 1.4; display: flex; align-items: baseline; gap: 8px;">
          <span style="flex-shrink: 0; white-space: nowrap; font-family: Georgia, 'Noto Serif SC', serif; font-size: ${basePx + 7}px; font-weight: 700; color: ${primary}; font-style: italic; letter-spacing: -0.02em;">${numStr}</span>
          <span data-ornament="" aria-hidden="true" style="color: ${hexToRgba(primary, 0.35)}; font-weight: 300;">/</span>
          <span style="font-family: ${headingFontCss};">${text}</span>
        </h2>`;
      case 'bottom-line':
        return `<h2${idAttr} style="margin: ${space(26, 14)}; padding: 0 0 8px 0; font-family: ${headingFontCss}; font-size: ${size}; font-weight: 700; color: ${primary}; border-bottom: 2px solid ${primary}; line-height: 1.4;">${text}</h2>`;
      case 'pill-badge':
        return `<h2${idAttr} style="margin: ${space(26, 14)}; padding: 0; font-family: ${headingFontCss}; line-height: 1.4;">
          <span data-filled="" style="display: inline-block; padding: 4px 14px; font-size: ${size}; font-weight: 700; color: ${badge.text}; background-color: ${badge.fill}; border-radius: 6px; box-shadow: 0 2px 6px ${hexToRgba(primary, 0.25)}; font-family: ${headingFontCss};">${text}</span>
        </h2>`;
      case 'bottom-highlight':
        return `<h2${idAttr} style="margin: ${space(26, 14)}; padding: 0; font-family: ${headingFontCss}; line-height: 1.4;">
          <span style="display: inline; font-size: ${size}; font-weight: 700; color: #1F2329; background: linear-gradient(180deg, transparent 60%, ${hexToRgba(primary, 0.25)} 60%); padding: 0 4px; font-family: ${headingFontCss};">${text}</span>
        </h2>`;
      case 'gradient-block':
        return `<h2${idAttr} style="margin: ${space(26, 14)}; padding: 8px 14px; font-family: ${headingFontCss}; font-size: ${size}; font-weight: 700; color: ${primary}; background: linear-gradient(90deg, ${hexToRgba(primary, 0.14)} 0%, ${hexToRgba(primary, 0.01)} 100%); border-left: 4px solid ${primary}; border-radius: 0 6px 6px 0; line-height: 1.4;">${text}</h2>`;
      case 'bracket-title':
        return `<h2${idAttr} style="margin: ${space(26, 14)}; padding: 0; font-family: ${headingFontCss}; font-size: ${size}; font-weight: 700; color: ${primary}; text-align: center; line-height: 1.4; letter-spacing: 0.04em;">
          <span data-ornament="" aria-hidden="true" style="color: ${hexToRgba(primary, 0.55)}; font-weight: 400; margin-right: 6px;">「</span>${text}<span data-ornament="" aria-hidden="true" style="color: ${hexToRgba(primary, 0.55)}; font-weight: 400; margin-left: 6px;">」</span>
        </h2>`;
      default:
        return `<h2${idAttr} style="margin: ${space(24, 12)}; padding: 0; font-family: ${headingFontCss}; font-size: ${size}; font-weight: 700; color: #1F2329; line-height: 1.4;">${text}</h2>`;
    }
  }

  if (level === 'h3') {
    const size = `${basePx + 1}px`;
    switch (variant) {
      case 'left-accent':
        return `<h3${idAttr} style="margin: ${space(20, 10)}; padding: 0 0 0 9px; font-family: ${headingFontCss}; font-size: ${size}; font-weight: 700; color: #1F2329; border-left: 3px solid ${primary}; line-height: 1.45;">${text}</h3>`;
      case 'dot-prefix':
        return `<h3${idAttr} style="margin: ${space(20, 10)}; padding: 0; font-family: ${headingFontCss}; font-size: ${size}; font-weight: 700; color: #1F2329; line-height: 1.45;">
          <span style="display: inline-block; width: 7px; height: 7px; border-radius: 50%; background-color: ${primary}; margin-right: 8px; vertical-align: middle;"></span><span style="vertical-align: middle; font-family: ${headingFontCss};">${text}</span>
        </h3>`;
      case 'bottom-dashed':
        return `<h3${idAttr} style="margin: ${space(20, 10)}; padding: 0 0 5px 0; font-family: ${headingFontCss}; font-size: ${size}; font-weight: 700; color: ${primary}; border-bottom: 1px dashed ${hexToRgba(primary, 0.35)}; line-height: 1.45;">${text}</h3>`;
      default:
        return `<h3${idAttr} style="margin: ${space(20, 10)}; padding: 0; font-family: ${headingFontCss}; font-size: ${size}; font-weight: 700; color: #1F2329; line-height: 1.45;">${text}</h3>`;
    }
  }

  // H4
  const size = `${basePx}px`;
  if (variant === 'tag-prefix') {
    return `<h4${idAttr} style="margin: ${space(16, 8)}; padding: 0; font-family: ${headingFontCss}; font-size: ${size}; font-weight: 700; color: ${primary}; line-height: 1.5;">
      <span data-filled="" style="display: inline-block; padding: 1px 6px; margin-right: 6px; font-size: 11px; color: ${badge.text}; background-color: ${badge.fill}; border-radius: 3px; vertical-align: middle;">§</span><span style="vertical-align: middle; font-family: ${headingFontCss};">${text}</span>
    </h4>`;
  }
  return `<h4${idAttr} style="margin: ${space(16, 8)}; padding: 0; font-family: ${headingFontCss}; font-size: ${size}; font-weight: 700; color: #1F2329; line-height: 1.5;">${text}</h4>`;
}

/**
 * Render WeChat Native Callout Block (> [!NOTE] / [!TIP] / [!WARNING] / [!IMPORTANT] / [!CAUTION])
 */
function escapeHtml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

// A long unbroken run moves to the next line, and justification then stretches
// the line before it.
function hasLongRun(html) {
  if (/<img\b/i.test(html)) return true;
  if (html.includes('nowrap') && /<(?!sup\b)[a-z][^>]*white-space:\s*nowrap/i.test(html)) return true;
  let wideMath = false;
  const text = html
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/g, (svg) => {
      const width = /^<svg\b[^>]*?width: ([\d.]+)em/.exec(svg);
      if (width && Number(width[1]) > 8) wideMath = true;
      return ' ';
    })
    .replace(/<code style="[^"]*word-break: break-all;[^"]*">[^<]*<\/code>/g, ' ')
    .replace(/<(?:br|wbr)\b[^>]*>/gi, ' ')
    .replace(/<[^>"']*(?:(?:"[^"]*"|'[^']*')[^>"']*)*>/g, '')
    .replace(/&(?:nbsp|#160|#xa0);|[\u00a0\u202f\u2060\u2007]/gi, '_')
    .replace(/&(?:emsp|ensp|thinsp|#32|#x20);/gi, ' ')
    .replace(/&[#\w]+;/g, '&');
  return wideMath || /[^\s/\-\u2010-\u2015\u2018-\u201d\u2026\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]{16,}/u.test(text);
}

const entities = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&amp;': '&' };
const tokensToText = (tokens) => tokens.map((token) => {
  if (token.tokens) return tokensToText(token.tokens);
  if (token.type === 'html') return '';
  return (token.text ?? token.raw).replace(/&(?:lt|gt|quot|#39|amp);/g, (entity) => entities[entity]);
}).join('');

// Prose such as \(见附录\) and \[TODO\] uses the same escapes as LaTeX delimiters.
export function isLatex(text, evidence) {
  if (!text.trim() || text.includes('://')) return false;
  const tex = text.replaceAll('\\_', '');
  // Chat assistants write \[ x \] with inner spaces, escaped brackets have none.
  const padded = /^\s[\s\S]*\s$/.test(text);
  if (cjkText.test(text.replace(/\\(?:text\w*|math\w+|mbox)\{[^}]*\}/g, ''))) return padded && /\\[A-Za-z]{2}/.test(tex);
  const prose = /^[A-Za-z ,]+$/.test(tex.trim()) && /[A-Za-z]{3}/.test(tex);
  if (/\\[A-Za-z]|[^\s\[]\^|^\^\S/.test(tex) && !/^\^\d-/.test(tex)) return true;
  if (padded) return !prose;
  if (evidence === 'strict') return /_\{/.test(tex);
  if (evidence === 'block') return /=|(?:^|[^A-Za-z])[A-Za-z]_/.test(tex);
  return !prose;
}

const quotePadding = (style) => ({ standard: '14px 16px', compact: '8px 12px', spacious: '20px 22px' })[componentStyleValue(style, 'quoteDensity')];
const quoteSize = (style) => {
  const body = style.fontSize || '15px';
  return componentStyleValue(style, 'quoteTextSize') === 'small' ? `${Math.max(12, parseInt(body, 10) - 1)}px` : body;
};

const bodyInk = (style) => ({ standard: '#2B2F36', dark: '#18181B', soft: '#4B5260' })[componentStyleValue(style, 'bodyColor')];
const quoteInk = (style, fallback) => ({ standard: fallback, body: bodyInk(style), muted: '#6B7280' })[componentStyleValue(style, 'quoteTextColor')];

function renderCalloutBlock(
  type,
  customTitleHtml,
  bodyHtml,
  styleState,
  quoteFontCss,
  paraMarginPx
) {
  const palette = {
    NOTE: { label: '导读笔记', color: '#2563EB', bg: '#EFF6FF', icon: '✦' },
    TIP: { label: '灵感提示', color: '#059669', bg: '#ECFDF5', icon: '◈' },
    IMPORTANT: {
      label: '核心要义',
      color: styleState.primaryColor || '#6B4C7A',
      bg: hexToRgba(styleState.primaryColor || '#6B4C7A', 0.07),
      icon: '❖',
    },
    WARNING: { label: '注意事项', color: '#D97706', bg: '#FFFBEB', icon: '▲' },
    CAUTION: { label: '高危警示', color: '#DC2626', bg: '#FEF2F2', icon: '◆' },
  };
  const englishLabels = { NOTE: 'Note', TIP: 'Tip', IMPORTANT: 'Important', WARNING: 'Warning', CAUTION: 'Caution' };
  const base = palette[type] || palette.NOTE;
  const primary = styleState.primaryColor || '#232629';
  const cfg = componentStyleValue(styleState, 'calloutPalette') === 'theme'
    ? { ...base, color: primary, bg: hexToRgba(primary, 0.07) }
    : base;
  const ink = quoteInk(styleState, '#333842');
  const titleHtml = customTitleHtml || (styleState.englishCallout ? englishLabels[type] || englishLabels.NOTE : cfg.label);
  const calloutVariant = styleState.calloutStyle || 'soft-card';
  const icon = componentStyleValue(styleState, 'calloutIcon') === 'hide' ? '' : `<span style="flex-shrink: 0;">${cfg.icon}</span>`;
  const padding = quotePadding(styleState);
  const size = quoteSize(styleState);

  if (calloutVariant === 'editorial-frame') {
    return `<section class="article-callout" style="margin: ${paraMarginPx + 6}px 0; padding: ${padding}; background-color: #FFFFFF; border: 1.5px solid ${cfg.color}; border-radius: 8px; box-shadow: 0 4px 12px ${hexToRgba(cfg.color, 0.08)}; font-family: ${quoteFontCss};">
      <div style="margin-bottom: 6px; font-size: 13px; font-weight: 700; color: ${cfg.color}; letter-spacing: 0.03em; display: flex; align-items: center; gap: 6px; font-family: ${quoteFontCss};">
        ${icon}<span>${titleHtml}</span>
      </div>
      <div style="color: ${ink}; font-size: ${size}; line-height: ${styleState.lineHeight}; font-family: ${quoteFontCss};">${bodyHtml}</div>
    </section>`;
  }

  if (calloutVariant === 'left-line') {
    return `<section class="article-callout" style="margin: ${paraMarginPx + 6}px 0; padding: ${({ standard: '4px 0 4px 14px', compact: '2px 0 2px 10px', spacious: '10px 0 10px 20px' })[componentStyleValue(styleState, 'quoteDensity')]}; border-left: 3.5px solid ${cfg.color}; font-family: ${quoteFontCss};">
      <div style="margin-bottom: 4px; font-size: 13px; font-weight: 700; color: ${cfg.color}; display: flex; align-items: center; gap: 6px; font-family: ${quoteFontCss};">
        ${icon}<span>${titleHtml}</span>
      </div>
      <div style="color: ${quoteInk(styleState, '#374151')}; font-size: ${size}; line-height: ${styleState.lineHeight}; font-family: ${quoteFontCss};">${bodyHtml}</div>
    </section>`;
  }

  return `<section class="article-callout" style="margin: ${paraMarginPx + 6}px 0; padding: ${padding}; background-color: ${cfg.bg}; border-left: 4px solid ${cfg.color}; border-radius: 0 8px 8px 0; font-family: ${quoteFontCss};">
    <div style="margin-bottom: 6px; font-size: 13px; font-weight: 700; color: ${cfg.color}; display: flex; align-items: center; gap: 6px; font-family: ${quoteFontCss};">
      ${icon}<span>${titleHtml}</span>
    </div>
    <div style="color: ${ink}; font-size: ${size}; line-height: ${styleState.lineHeight}; font-family: ${quoteFontCss};">${bodyHtml}</div>
  </section>`;
}

/**
 * Render Optional WeChat Header Metadata Pill Bar
 */
function renderWeChatHeaderCard(
  styleState,
  brandFontCss,
  wordCount,
  readingMinutes
) {
  if (!styleState.enableHeaderCard) return '';
  const primary = styleState.primaryColor || '#232629';
  const badge = badgeColors(primary);
  const tag = escapeHtml(styleState.headerTag || '原创 · 深度专栏');
  const author = escapeHtml(styleState.headerAuthor || '墨韵实验室');
  const account = escapeHtml(styleState.headerAccount || 'WeChat Studio');

  return `<section class="article-brand article-brand-header" style="margin: 0 0 22px 0; padding: 10px 14px; background-color: ${hexToRgba(primary, 0.05)}; border-radius: 8px; border: 1px solid ${hexToRgba(primary, 0.14)}; font-family: ${brandFontCss}; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px;">
    <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-family: ${brandFontCss};">
      <span data-filled="" style="display: inline-block; padding: 2px 7px; font-size: 11px; font-weight: 600; color: ${badge.text}; background-color: ${badge.fill}; border-radius: 4px; letter-spacing: 0.03em;">${tag}</span>
      <span style="font-size: 12.5px; font-weight: 600; color: #1F2329;">${author}</span>
      <span style="font-size: 12px; color: #576B95;">@${account}</span>
    </div>
    <span style="font-size: 11.5px; color: #71717A; font-family: ${brandFontCss};">全文 ${wordCount} 字 · 约 ${readingMinutes} 分钟</span>
  </section>`;
}

/**
 * Render Optional WeChat End-of-Article Brand Card
 */
function renderWeChatFooterCard(styleState, brandFontCss) {
  if (!styleState.enableFooterCard) return '';
  const primary = styleState.primaryColor || '#232629';
  const title = escapeHtml(styleState.footerTitle || '墨韵 · 数字化排版美学实验室');
  const desc = escapeHtml(styleState.footerDesc || '专注高审美技术写作、数据工程与设计系统研究。');
  const cta = escapeHtml(styleState.footerCta || '点个「在看」与「赞」，分享给同行朋友');
  const variant = styleState.footerStyle || 'editorial';

  if (variant === 'dark-gold') {
    return `<section class="article-brand article-brand-footer" style="margin: 36px 0 12px; padding: 20px 22px; background: linear-gradient(135deg, #18181B 0%, #27272A 100%); border-radius: 10px; color: #F4F4F5; font-family: ${brandFontCss}; box-shadow: 0 8px 20px rgba(0, 0, 0, 0.12);">
      <div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 10px; margin-bottom: 8px;">
        <strong style="font-size: 15px; color: #FDE68A; letter-spacing: 0.03em; font-family: ${brandFontCss};">${title}</strong>
        <span style="font-size: 11px; padding: 2px 8px; border: 1px solid rgba(253, 230, 138, 0.4); color: #FDE68A; border-radius: 999px;">SPECIAL COLUMN</span>
      </div>
      <p style="margin: 6px 0 14px; font-size: 13px; line-height: 1.65; color: #D4D4D8; font-family: ${brandFontCss};">${desc}</p>
      <div style="padding-top: 10px; border-top: 1px solid rgba(255, 255, 255, 0.12); font-size: 12px; color: #A1A1AA; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 4px 10px; font-family: ${brandFontCss};">
        <span>✦ ${cta}</span>
        <span style="color: #FDE68A; font-weight: 600;">感谢阅读</span>
      </div>
    </section>`;
  }

  if (variant === 'seal') {
    return `<section class="article-brand article-brand-footer" style="margin: 36px 0 12px; padding: 22px 18px; background-color: #FAF9F5; border-top: 2px solid ${primary}; border-bottom: 1px solid ${hexToRgba(primary, 0.25)}; text-align: center; font-family: ${brandFontCss};">
      <div style="display: inline-block; width: 32px; height: 32px; line-height: 30px; border: 1.5px solid ${primary}; color: ${primary}; font-family: 'Noto Serif SC', Georgia, serif; font-size: 14px; font-weight: 700; border-radius: 4px; margin-bottom: 10px;">墨</div>
      <div style="font-size: 15px; font-weight: 700; color: #1F2329; margin-bottom: 6px; letter-spacing: 0.04em; font-family: ${brandFontCss};">${title}</div>
      <p style="margin: 0 auto 14px; max-width: 90%; font-size: 12.5px; line-height: 1.65; color: #52525B; font-family: ${brandFontCss};">${desc}</p>
      <span style="display: inline-block; padding: 4px 14px; font-size: 12px; color: ${primary}; background-color: ${hexToRgba(primary, 0.08)}; border-radius: 999px; font-weight: 500; font-family: ${brandFontCss};">${cta}</span>
    </section>`;
  }

  return `<section class="article-brand article-brand-footer" style="margin: 36px 0 12px; padding: 18px 20px; background-color: ${hexToRgba(primary, 0.04)}; border: 1px solid ${hexToRgba(primary, 0.18)}; border-radius: 10px; font-family: ${brandFontCss};">
    <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 6px;">
      <span style="display: inline-block; flex-shrink: 0; width: 8px; height: 8px; border-radius: 50%; background-color: ${primary};"></span>
      <strong style="font-size: 14.5px; color: #1F2329; letter-spacing: 0.02em; font-family: ${brandFontCss};">${title}</strong>
    </div>
    <p style="margin: 6px 0 12px; font-size: 13px; line-height: 1.65; color: #52525B; font-family: ${brandFontCss};">${desc}</p>
    <div style="padding-top: 10px; border-top: 1px dashed ${hexToRgba(primary, 0.25)}; font-size: 12px; color: ${primary}; font-weight: 600; font-family: ${brandFontCss};">
      ☞ ${cta}
    </div>
  </section>`;
}

/**
 * Main render function: Markdown string + styleState -> { html, wordCount, readingMinutes, footnotesCount, toc }
 */
let codeHighlighter;
let codeHighlighterLoading;
let mathToSvg;
let mathLoading;

export function loadMathRenderer() {
  mathLoading ??= import('./mathRenderer.js').then(({ renderTexToSvg }) => {
    mathToSvg = renderTexToSvg;
  }).catch((error) => {
    mathLoading = undefined;
    throw error;
  });
  return mathLoading;
}

// CommonMark leaves **“重点”**内容 and **100%**的 as plain asterisks, because the
// closing marks sit between punctuation and a letter without a space.
const boundaryPunctuation = /^[\p{P}\p{S}]|[\p{P}\p{S}]$/u;
const cjkText = /[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/;
// Asterisks between numbers, units and brackets are multiplication or
// significance signs. A bracketed Chinese phrase is still emphasis.
function isLiteralAsterisk(content, previous, next) {
  // The mark sits inside a longer run, such as the *** of a significance note.
  if (previous === '*') return true;
  if (/^(?:[，。、；：！？）》」』】〉”’,;:!?)\]}%]|\.(?![A-Za-z]))|[（(\[［“‘「『《【〈]$/.test(content)) return true;
  if (!/[A-Za-z0-9)\]）]/.test(previous)) return false;
  if (/^[-+/=<>]/.test(content)) return true;
  return /^[（(\[［]/.test(content)
    && !(/[）)\]］]$/.test(content) && /[\u4e00-\u9fff]/.test(content) && !/[A-Za-z0-9]/.test(next));
}
const endOf = (tokens) => tokens?.at(-1)?.raw.slice(-1) ?? '';
// Single asterisks also mark footnotes, so only a fully quoted phrase counts.
const quotedPhrase = /^(?:“[^“”]*”|‘[^‘’]*’|「[^「」]*」|『[^『』]*』|《[^《》]*》|【[^【】]*】|〈[^〈〉]*〉)$/;
// A capitalised first key is more likely a visible note between two rules.
const frontMatter = /^\uFEFF?---[ \t]*\r?\n[a-z_][\w-]*:(?:[ \t][^\n]*)?\r?\n(?:(?:[A-Za-z_][\w-]*:(?:[ \t][^\n]*)?|[ \t]+\S[^\n]*|- [^\n]*|#[^\n]*)\r?\n)*(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

export function loadCodeHighlighter() {
  codeHighlighterLoading ??= import('highlight.js').then(({ default: highlighter }) => {
    codeHighlighter = highlighter;
  }).catch((error) => {
    codeHighlighterLoading = undefined;
    throw error;
  });
  return codeHighlighterLoading;
}

export function isWeChatArticleLink(href) {
  try {
    const url = new URL(href);
    return url.origin === 'https://mp.weixin.qq.com'
      && (url.pathname === '/s' || url.pathname.startsWith('/s/'));
  } catch {
    return false;
  }
}

export function isExternalLink(href) {
  return /^https?:\/\//i.test(href) && !isWeChatArticleLink(href);
}

/**
 * Full addresses for links that readers may not be able to open inside WeChat.
 * Each address sits alone in its block so a long press can select all of it.
 */
export function formatNoteNumber(number, mark = 'bracket', prefix = '') {
  const body = `${prefix}${number}`;
  if (mark === 'paren') return `(${body})`;
  if (mark === 'plain') return body;
  return `[${body}]`;
}

/** The body mark of a link, a footnoted link, or a written address. */
export function linkMarkCss(decoration, kind, linkColor, primary, linkColorMode) {
  if (decoration === 'underline') return 'text-decoration: underline; text-underline-offset: 0.15em;';
  if (decoration === 'none') return 'text-decoration: none;';
  if (decoration === 'dashed' || decoration === 'dotted') return `text-decoration: none; border-bottom: 1px ${decoration} ${hexToRgba(linkColor, 0.7)};`;
  if (kind === 'bare') return '';
  if (kind === 'note') return `border-bottom: 1px dashed ${hexToRgba(linkColor, 0.6)};`;
  return linkColorMode === 'text'
    ? `border-bottom: 1px solid ${primary};`
    : `text-decoration: none; border-bottom: 1px solid ${hexToRgba(linkColor, 0.45)};`;
}

export function resolveLinkColor(style) {
  if (style.linkColorMode === 'theme') return readableOn(style.primaryColor || '#232629');
  if (style.linkColorMode === 'text') return '#2B2F36';
  return '#576B95';
}

export function resolveNoteColor(style) {
  const choice = componentStyleValue(style, 'footnoteColor');
  if (choice === 'link') return resolveLinkColor(style);
  if (choice === 'muted') return '#6B7280';
  return readableOn(style.primaryColor || '#232629');
}

export const noteMarkScale = (style) => ({ standard: 1, small: 0.85, large: 1.2 })[componentStyleValue(style, 'footnoteMarkSize')];

export const ENGLISH_ARTICLE_START = '<div class="article-english-start" data-english-start="" hidden></div>';

export function renderLinkReferences(references, { accent = '#374151', fontCss = 'inherit', listStyle = 'card', mark = 'bracket', size = 14, hint = true, title = '参考链接', hintText = '长按网址复制，再到浏览器打开。', lang = '' } = {}) {
  const px = Number(size);
  const frame = listStyle === 'plain' ? '' : 'padding: 8px 10px; background-color: #F6F7F9; border-radius: 4px; ';
  const address = `margin: 0; ${frame}font-size: ${px}px; line-height: 1.6; letter-spacing: 0; color: #333842; text-align: left; word-break: break-all; -webkit-user-select: all; user-select: all; font-family: ${fontCss};`;
  const items = references.map(({ number, title, url }) => {
    const label = title && title !== url ? ` ${escapeHtml(title)}` : '';
    return `<p style="margin: 12px 0 4px; font-size: ${px}px; line-height: 1.6; color: #374151; text-align: left; font-family: ${fontCss};"><span style="color: ${accent}; font-weight: 600;">${formatNoteNumber(number, mark)}</span>${label}</p><p style="${address}">${escapeHtml(url)}</p>`;
  }).join('');
  const langAttr = lang ? ` data-article-lang="${lang}"` : '';
  return `<section class="article-footnotes"${langAttr} style="margin-top: 28px; padding-top: 14px; border-top: 1px solid #E5E7EB;"><p style="margin: 0; font-size: ${px + 1}px; line-height: 1.6; font-weight: 700; color: #374151; font-family: ${fontCss};">${title}</p>${hint ? `<p style="margin: 2px 0 0; font-size: ${Math.max(12, px - 1)}px; line-height: 1.6; color: #6B7280; text-align: left; font-family: ${fontCss};">${hintText}</p>` : ''}${items}</section>`;
}

/**
 * `liveLinks` is for the slideshow, where every link can be clicked: external
 * links stay links and #anchors keep their target. Copying and export never set it.
 */
export function renderWeChatHtml(markdownText, styleState, { liveLinks = false } = {}) {
  let needsCodeHighlighter = false;
  let needsMathRenderer = false;
  // Resolve independent per-component font stacks
  const headingFontCss = resolveComponentFontCss('heading', styleState);
  const bodyFontCss = resolveComponentFontCss('body', styleState);
  const quoteFontCss = resolveComponentFontCss('quote', styleState);
  const codeFontCss = resolveComponentFontCss('code', styleState);
  const tableFontCss = resolveComponentFontCss('table', styleState);
  const captionFontCss = resolveComponentFontCss('caption', styleState);
  const brandFontCss = resolveComponentFontCss('brand', styleState);

  const option = (key) => componentStyleValue(styleState, key);
  const listSpace = { tight: [2, 4], standard: [5, 8], open: [11, 13] }[option('listDensity')];
  const fontSize = styleState.fontSize || '15px';
  const lineHeight = styleState.lineHeight || '1.75';
  const letterSpacing = styleState.letterSpacing || '0.5px';
  const paraMult = parseFloat(styleState.paragraphSpacing || '1');
  const paraMarginPx = Math.round(16 * paraMult);
  const primary = styleState.primaryColor || '#232629';
  const badge = badgeColors(primary);
  const ink = bodyInk(styleState);
  const markScale = noteMarkScale(styleState);

  const codeThemeObj =
    CODE_THEMES.find((c) => c.id === styleState.codeTheme) || CODE_THEMES[0];

  const linkColor = resolveLinkColor(styleState);
  const noteColor = resolveNoteColor(styleState);
  const noteSize = Number(option('footnoteSize'));
  const noteMark = option('footnoteMark');
  const ligatures = option('codeLigatures') === 'off' ? ' font-variant-ligatures: none;' : '';

  // Inline marks inside a heading, a link or a filled cell take that colour,
  // otherwise they can vanish into the background.
  let inlineTone = null;
  const within = (tone, render) => {
    const outer = inlineTone;
    inlineTone = outer === 'inverse' ? outer : tone;
    try { return render(); } finally { inlineTone = outer; }
  };
  let quoteTone = null;
  let listDepth = 0;
  const inQuote = (color, render) => {
    const outer = [quoteTone, listDepth];
    quoteTone = color;
    listDepth = 0;
    try { return render(); } finally { [quoteTone, listDepth] = outer; }
  };
  const listText = () => (quoteTone
    ? { font: quoteFontCss, size: quoteSize(styleState), color: quoteTone }
    : { font: bodyFontCss, size: fontSize, color: ink });

  // Quote background resolution
  let quoteBg = '#F7F8FA';
  let quoteBorder = primary;
  let quoteTextColor = '#525866';
  if (styleState.quoteBgMode === 'none') {
    quoteBg = 'transparent';
    quoteBorder = primary;
  } else if (styleState.quoteBgMode === 'primary-tint') {
    quoteBg = hexToRgba(primary, 0.07);
    quoteBorder = primary;
    quoteTextColor = '#333842';
  } else {
    quoteBg = '#F6F7F9';
    quoteBorder = hexToRgba(primary, 0.75);
  }
  quoteTextColor = quoteInk(styleState, quoteTextColor);

  const footnotes = [];
  const englishFootnotes = [];
  const toc = [];
  let inEnglish = false;
  const englishNoteIds = new Set();
  let parseSource = '';
  const pastTranslation = (source) => {
    const at = parseSource.search(/<!--\s*english-translation\s*-->/i);
    return at >= 0 && parseSource.endsWith(source) && parseSource.length - source.length >= at;
  };
  let authorMarkup = false;
  let authorColors = false;
  let markupName = 'moyun-markup';
  while ((markdownText || '').includes(markupName)) markupName += 'x';
  const markupKey = `<!--${markupName}-->`;
  let h2Counter = 0;
  let headingSeq = 0;
  const englishNoteNumbers = new Map();

  const articleMarkdown = (markdownText || '').replace(frontMatter, '');
  const withoutToc = styleState.hideOrgToc
    ? stripLeadingOrgToc(articleMarkdown)
    : articleMarkdown;
  const spacedMarkdown = option('cjkSpacing') === 'trim' ? trimCjkSpaces(withoutToc) : withoutToc;
  const normalizedMarkdown = isolateStandaloneImages(spacedMarkdown);
  const notes = new Map();
  const noteNumbers = new Map();

  const renderMath = (text, displayMode) => {
    // The sanitizer drops attributes that contain "]>", and TeX ignores the space.
    const label = escapeHtml(text.replace(/(\]|--!?)>/g, '$1 >'));
    let rendered = '';
    if (mathToSvg) {
      try {
        rendered = mathToSvg(text, displayMode);
      } catch (error) {
        rendered = `<span class="article-math-error" title="${escapeHtml(error.message || '公式有误')}" style="color: #C0392B;">${label}</span>`;
      }
    } else {
      needsMathRenderer = true;
      rendered = `<span class="article-math-pending">${label}</span>`;
    }
    const themed = option('mathColor') === 'theme';
    if (!displayMode) {
      const scale = option('inlineMathScale');
      const extra = `${scale === '1' ? '' : ` font-size: ${scale}em;`}${themed && !inlineTone ? ` color: ${primary};` : ''}`;
      return `<span class="article-inline-math" role="math" aria-label="${label}" style="margin: 0 2px; letter-spacing: 0; line-height: 1;${extra}">${rendered}</span>`;
    }
    const align = option('mathAlign');
    const frame = {
      plain: 'padding: 8px 0;',
      tint: `padding: 12px 16px; background-color: ${hexToRgba(primary, 0.05)}; border-radius: 8px;`,
      subtle: `padding: 12px 16px; background-color: ${hexToRgba(primary, 0.03)}; border: 1px solid ${hexToRgba(primary, 0.1)}; border-radius: 8px;`,
    }[option('mathFrame')];
    const gap = Math.round((paraMarginPx + 4) * { standard: 1, tight: 0.6, open: 1.5 }[option('mathSpacing')]);
    return `<section class="article-math" data-math-frame="${option('mathFrame')}" role="math" aria-label="${label}" style="margin: ${gap}px 0; ${frame} overflow-x: auto; -webkit-overflow-scrolling: touch; text-align: ${align}; letter-spacing: 0; font-size: ${option('mathScale')}px; color: ${themed ? primary : '#18181B'};">${rendered}</section>`;
  };

  const markedInstance = new Marked({ gfm: true, breaks: true });
  markedInstance.use({
    extensions: [
      {
        name: 'articleDisplayMath',
        level: 'block',
        start: (source) => source.search(/\n {0,3}\$\$/),
        tokenizer(source) {
          const match = /^ {0,3}\$\$((?:(?!\$\$)[\s\S])+?)\$\$[ \t]*(?:\n|$)/.exec(source);
          if (match?.[1].trim()) return { type: 'articleDisplayMath', raw: match[0], text: match[1].trim() };
        },
        renderer: (token) => renderMath(token.text, true),
      },
      {
        name: 'articleInlineMath',
        level: 'inline',
        start: (source) => source.indexOf('$'),
        tokenizer(source) {
          // Closing dollars before a digit or identifier belong to literals
          // such as spreadsheet references or prices.
          const match = /^(\$\$?)(?![\s$])((?:\\[^\r\n]|[^\\$\r\n])+?)\1(?![\w$])/.exec(source);
          if (match && !/\s$/.test(match[2])) {
            return { type: 'articleInlineMath', raw: match[0], text: match[2] };
          }
        },
        renderer: (token) => renderMath(token.text, false),
      },
      {
        name: 'articleLatexBlock',
        level: 'block',
        start: (source) => source.search(/\n {0,3}\\\[/),
        tokenizer(source) {
          const match = /^ {0,3}\\\[((?:\\\\|(?!\\[[\]]|\n[ \t]*\n)[\s\S])+)\\\][ \t]*(?:\n|$)/.exec(source);
          if (match && isLatex(match[1], 'block')) return { type: 'articleLatexBlock', raw: match[0], text: match[1].trim() };
        },
        renderer: (token) => renderMath(token.text, true),
      },
      {
        name: 'articleLatexInline',
        level: 'inline',
        start: (source) => source.search(/\\[([]/),
        tokenizer(source, tokens) {
          const match = /^\\\(((?:\\\\|(?!\\[()]|\n\n)[\s\S])+)\\\)|^\\\[((?:\\\\|(?!\\[[\]]|\n\n)[\s\S])+)\\\]/.exec(source);
          const text = match?.[1] ?? match?.[2];
          const strict = match?.[1] === undefined || /[A-Za-z0-9_]/.test(endOf(tokens));
          if (text && isLatex(text, strict ? 'strict' : '')) return { type: 'articleLatexInline', raw: match[0], text: text.trim() };
        },
        renderer: (token) => renderMath(token.text, false),
      },
      {
        name: 'cjkStrong',
        level: 'inline',
        start: (source) => source.indexOf('**'),
        tokenizer(source, tokens) {
          const match = /^\*\*(?![\s*])((?:`[^`\n]*`|\\[^\n]|\*(?!\*)|[^*\\`\n])+)(?<!\s)\*\*(?!\*)/.exec(source);
          if (match && boundaryPunctuation.test(match[1]) && !isLiteralAsterisk(match[1], endOf(tokens), source[match[0].length] ?? '') && cjkText.test(endOf(tokens) + match[1] + (source[match[0].length] ?? ''))) {
            return { type: 'cjkStrong', raw: match[0], tokens: this.lexer.inlineTokens(match[1]) };
          }
        },
        renderer(token) { return renderer.strong.call(this, token); },
      },
      {
        name: 'cjkEmphasis',
        level: 'inline',
        start: (source) => source.search(/\*(?!\*)/),
        tokenizer(source, tokens) {
          const match = /^\*(?![\s*])((?:`[^`\n]*`|\\[^\n]|[^*\\`\n])+)(?<!\s)\*(?!\*)/.exec(source);
          if (match && quotedPhrase.test(match[1]) && !/\d/.test(endOf(tokens)) && !isLiteralAsterisk(match[1], endOf(tokens), source[match[0].length] ?? '')) {
            return { type: 'cjkEmphasis', raw: match[0], tokens: this.lexer.inlineTokens(match[1]) };
          }
        },
        renderer(token) { return renderer.em.call(this, token); },
      },
      {
        name: 'noteDefinition',
        level: 'block',
        start: (source) => source.search(/\n {0,3}\[\^/),
        tokenizer(source) {
          const match = /^ {0,3}\[\^([^\]\s]+)\]:[ \t]*([^\n]*(?:\n(?!\s*\n| {0,3}(?:\[\^|#{1,6}\s|[>|]|`{3}|~{3}|\$\$|\\\[|[-*+]\s|\d+[.)]\s|(?:[-*_][ \t]*){3,}(?:\n|$)|<\/?(?:div|p|section|table|ul|ol|blockquote|figure|img|hr|pre|h[1-6])\b|[^\n]+\n {0,3}(?:=+|-+)[ \t]*(?:\n|$)))[^\n]+|\n+(?: {4}|\t)[^\n]+)*)(?:\n+|$)/.exec(source);
          if (!match) return undefined;
          // A repeated label keeps its text as an extra note.
          const text = match[2].replace(/\n[ \t]*/g, '\n').trim();
          // Callout bodies are parsed twice, so the same definition can return.
          if (notes.get(match[1]) !== text) {
            const id = notes.has(match[1]) ? `${match[1]} ${notes.size}` : match[1];
            notes.set(id, text);
            if (pastTranslation(source)) englishNoteIds.add(id);
          }
          return { type: 'noteDefinition', raw: match[0] };
        },
        renderer: () => '',
      },
      {
        name: 'noteReference',
        level: 'inline',
        start: (source) => source.indexOf('[^'),
        tokenizer(source) {
          const match = /^\[\^([^\]\s]+)\]/.exec(source);
          if (match) return { type: 'noteReference', raw: match[0], id: match[1] };
        },
        renderer(token) {
          if (!notes.has(token.id)) return escapeHtml(token.raw);
          const numbers = inEnglish || englishNoteIds.has(token.id) ? englishNoteNumbers : noteNumbers;
          if (!numbers.has(token.id)) numbers.set(token.id, numbers.size + 1);
          const prefix = numbers === englishNoteNumbers ? '' : '注';
          return `<sup class="article-note-ref" style="font-size: ${Number((0.75 * markScale).toFixed(2))}em; line-height: 1; font-weight: 600; color: ${inlineTone === 'inverse' ? 'inherit' : noteColor}; margin: 0 1px; white-space: nowrap;">${formatNoteNumber(numbers.get(token.id), noteMark, prefix)}</sup>`;
        },
      },
      {
        name: 'articleHighlight',
        level: 'inline',
        start: (source) => source.indexOf('=='),
        tokenizer(source) {
          const match = /^==([^=\n]+)==/.exec(source);
          if (match) return { type: 'articleHighlight', raw: match[0], tokens: this.lexer.inlineTokens(match[1]) };
        },
        renderer(token) {
          const highlight = option('highlightStyle');
          if (inlineTone === 'inverse') {
            return `<span class="article-highlight" style="font-weight: 600; color: inherit; border-bottom: 2px solid currentColor;">${this.parser.parseInline(token.tokens)}</span>`;
          }
          const amber = option('highlightColor') === 'amber';
          const tone = amber ? '#F5B700' : primary;
          const strength = amber ? 2.2 : 1;
          const highlightCss = highlight === 'fill'
            ? `background-color: ${hexToRgba(tone, Number((0.16 * strength).toFixed(2)))}; padding: 0 3px; font-weight: 600; color: #18181B; border-radius: 2px;`
            : highlight === 'line'
              ? `font-weight: 600; color: #18181B; border-bottom: 2px solid ${hexToRgba(tone, amber ? 0.9 : 0.55)};`
              : `background: linear-gradient(180deg, transparent 55%, ${hexToRgba(tone, Number((0.24 * strength).toFixed(2)))} 55%); padding: 0 3px; font-weight: 600; color: #18181B; border-radius: 2px;`;
          return `<span class="article-highlight" style="${highlightCss}">${within('highlight', () => this.parser.parseInline(token.tokens))}</span>`;
        },
      },
      {
        name: 'orgIdentifier',
        level: 'inline',
        start: (source) => source.search(/[A-Za-z0-9_]+<sub>/i),
        tokenizer(source) {
          const match = /^[A-Za-z0-9_]+(?:<sub>[A-Za-z0-9_]+<\/sub>)+/i.exec(source);
          if (match) return { type: 'orgIdentifier', raw: match[0] };
        },
        renderer: (token) => normalizeOrgSubscripts(token.raw),
      },
    ],
  });

  const renderer = {
    heading(token) {
      const depth = Math.min(Math.max(token.depth, 1), 4);
      const level = `h${depth}`;
      if (depth === 2) h2Counter += 1;
      headingSeq += 1;
      const anchorId = `wc-heading-${headingSeq}`;

      const filled = level === 'h2' && resolveHeadingVariant(level, styleState) === 'pill-badge';
      const innerHtml = within(filled ? 'inverse' : 'heading', () => this.parser.parseInline(token.tokens));

      toc.push({
        id: anchorId,
        depth,
        text: (token.text || '').replace(/\[\^[^\]\s]+\]/g, '').replace(/[#*`~=\[\]]/g, '').trim(),
      });

      return renderHeading(
        level,
        innerHtml,
        styleState,
        headingFontCss,
        h2Counter,
        anchorId
      );
    },

    paragraph(token) {
      if (token.tokens.length === 1 && token.tokens[0].type === 'image') {
        return renderFigure(token.tokens[0]);
      }
      const innerHtml = this.parser.parseInline(token.tokens);
      const align = styleState.justifyText && !hasLongRun(innerHtml) ? 'justify' : 'left';
      const indent = styleState.firstLineIndent ? 'text-indent: 2em;' : '';
      return `<p style="margin: ${paraMarginPx}px 0; padding: 0; font-family: ${bodyFontCss}; font-size: ${fontSize}; line-height: ${lineHeight}; color: ${ink}; text-align: ${align}; ${indent} letter-spacing: ${letterSpacing}; word-break: break-word;">${innerHtml}</p>`;
    },

    blockquote(token) {
      const rawBlock = (token.raw || '').trim();
      const calloutMatch = rawBlock.match(
        /^>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*([^\n]*)\n?([\s\S]*)$/i
      );

      if (calloutMatch) {
        const calloutType = calloutMatch[1].toUpperCase();
        const customTitle = calloutMatch[2].trim();
        const remainingLines = (calloutMatch[3] || '')
          .split('\n')
          .map((l) => l.replace(/^>\s?/, ''))
          .join('\n')
          .trim();

        const calloutInk = quoteInk(styleState, '#333842');
        const innerParsed = inQuote(calloutInk, () => markedInstance.parse(remainingLines));
        const styledInner = innerParsed.replace(
          /<p style="[^"]*">/g,
          `<p style="margin: 4px 0; padding: 0; font-family: ${quoteFontCss}; font-size: ${quoteSize(styleState)}; line-height: ${lineHeight}; color: ${calloutInk}; letter-spacing: ${letterSpacing};">`
        );
        return renderCalloutBlock(
          calloutType,
          customTitle && within('heading', () => markedInstance.parseInline(customTitle)),
          styledInner,
          inEnglish ? { ...styleState, englishCallout: true } : styleState,
          quoteFontCss,
          paraMarginPx
        );
      }

      const bodyHtml = inQuote(quoteTextColor, () => this.parser.parse(token.tokens));
      const size = quoteSize(styleState);
      const styledBody = bodyHtml.replace(
        /<p style="[^"]*">/g,
        `<p style="margin: 6px 0; padding: 0; font-family: ${quoteFontCss}; font-size: ${size}; line-height: ${lineHeight}; color: ${quoteTextColor}; letter-spacing: ${letterSpacing};">`
      );
      const edge = option('quoteEdge');
      const quoteRail = edge === 'none' ? 'none' : `${edge === 'thin' ? 1 : 4}px solid ${quoteBorder}`;
      const padding = { standard: '12px 16px', compact: '6px 12px', spacious: '18px 22px' }[option('quoteDensity')];
      return `<blockquote style="margin: ${paraMarginPx + 4}px 0; padding: ${padding}; background-color: ${quoteBg}; border-left: ${quoteRail}; border-radius: 0 8px 8px 0; color: ${quoteTextColor}; font-family: ${quoteFontCss}; font-size: ${size}; line-height: ${lineHeight};">${styledBody}</blockquote>`;
    },

    code(token) {
      const rawCode = (token.text || '').replace(/\n$/, '');
      const lang = (token.lang || '').trim().split(/\s+/, 1)[0].toLowerCase();
      const codeSize = option('codeTextSize');
      const codeFontSize = codeSize === 'scaled'
        ? `${Math.max(parseInt(fontSize, 10) - 1, 13)}px`
        : codeSize === 'compact' ? '12px' : '16px';

      const isProsePromptLang = isPlainLanguage(lang);
      const hasAsciiTablePipe = /^[ \t]*\|.+\|[ \t]*$/m.test(rawCode);
      // Before the highlighter loads, a named language is assumed to be known.
      const grammar = resolveCodeLanguage(lang, rawCode, (name) => !codeHighlighter || Boolean(codeHighlighter.getLanguage(name)));
      const diagram = !grammar && isTextDiagram(rawCode);
      const pipeTable = !grammar && !diagram && hasAsciiTablePipe;
      const wrapMode = option('codeWordWrap');
      const shouldWrapLines =
        wrapMode === 'wrap' ||
        (wrapMode === 'auto' && isProsePromptLang && !pipeTable && !diagram);

      let highlighted = escapeHtml(rawCode);
      if (pipeTable) {
        highlighted = formatCodeBlockPipeTables(highlighted, codeFontCss, codeFontSize, codeThemeObj.fg);
      } else if (diagram) {
        highlighted = renderTextDiagram(rawCode, option('diagramLayout'));
      } else if (grammar && !codeHighlighter) {
        needsCodeHighlighter = true;
      } else if (grammar && codeHighlighter.getLanguage(grammar)) {
        try {
          highlighted = codeHighlighter.highlight(rawCode, {
            language: grammar,
            ignoreIllegals: true,
          }).value;
          if (codeHighlighter.getLanguage(grammar) === codeHighlighter.getLanguage('sql')) highlighted = markSqlFunctions(highlighted);
        } catch {
          // Unreadable input stays plain.
        }
      }

      const inlinedCode = inlineHighlightTokens(highlighted, codeThemeObj, option('codeComment'));

      let finalCodeContent = inlinedCode;
      if (styleState.codeLineNumbers && !hasAsciiTablePipe) {
        const lines = splitHighlightedLines(inlinedCode);
        finalCodeContent = lines
          .map(
            (line, idx) =>
              `<span data-code-line-number="" style="display: inline-block; width: 2.2em; color: ${hexToRgba(codeThemeObj.fg, 0.35)}; -webkit-user-select: none; user-select: none; text-align: right; padding-right: 12px; font-size: 12px; font-family: ${codeFontCss};">${idx + 1}</span>${line}`
          )
          .join('\n');
      }

      const encodedRawCode = encodeURIComponent(rawCode);
      const langDisplay = lang && lang !== 'text' && lang !== 'plaintext' && option('codeLabel') === 'show' ? escapeHtml(lang.toUpperCase()) : '';

      // Battle-tested doocs/md inline SVG for Mac 3-color traffic lights (immune to WeChat span/gap stripping)
      const macDotsSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="45" height="13" viewBox="0 0 450 130" style="display: block;"><ellipse cx="50" cy="65" rx="50" ry="52" stroke="rgb(220,60,54)" stroke-width="2" fill="rgb(237,108,96)"/><ellipse cx="225" cy="65" rx="50" ry="52" stroke="rgb(218,151,33)" stroke-width="2" fill="rgb(247,193,81)"/><ellipse cx="400" cy="65" rx="50" ry="52" stroke="rgb(27,161,37)" stroke-width="2" fill="rgb(100,200,86)"/></svg>`;

      // Pure-CSS hover copy button (preview-only; user-select: none & stripped automatically when copying to WeChat)
      const copyBtnHtml = `<button type="button" class="code-copy-btn" data-wechat-strip="true" data-raw-code="${encodedRawCode}" data-code-language="${escapeHtml(lang)}" title="${inEnglish ? 'Copy this code block' : '复制此代码块源码'}">${inEnglish ? 'Copy' : '复制'}</button>`;

      const windowDots = styleState.macCodeBlock
        ? `<section class="code-window-dots" aria-hidden="true" style="display: inline-block; line-height: 0; flex-shrink: 0;">${macDotsSvg}</section>`
        : '';
      const languageLabel = langDisplay
        ? `<section class="code-language" style="display: inline-block; margin-left: auto; text-align: right; flex-shrink: 0; white-space: nowrap; font-size: 11px; font-family: ${codeFontCss}; color: ${hexToRgba(codeThemeObj.fg, 0.62)}; letter-spacing: 0.06em; line-height: 1.2;">${langDisplay}</section>`
        : '';

      const flat = option('codeFrame') === 'flat';
      const codeHeader = `<section class="code-window-header" style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 12px; width: 100%; box-sizing: border-box; padding: 10px 14px 4px; background-color: ${codeThemeObj.bg}; border-radius: ${flat ? '0' : '10px 10px 0 0'};">
            <section class="code-header-actions" style="display: inline-flex; align-items: center; gap: 8px;">
              ${windowDots}
              ${copyBtnHtml}
            </section>
            ${languageLabel}
          </section>`;

      const whiteSpaceCss = shouldWrapLines
        ? 'white-space: pre-wrap; word-wrap: break-word; word-break: break-word; overflow-x: hidden;'
        : 'white-space: pre; word-wrap: normal; overflow-x: auto;';

      const frame = flat ? 'border-radius: 0;' : 'border-radius: 10px; box-shadow: 0 6px 18px rgba(15, 23, 42, 0.08);';
      const [codePad, codeSide] = { standard: ['10px 0 15px', '16px'], compact: ['6px 0 10px', '12px'], spacious: ['14px 0 20px', '22px'] }[option('codeDensity')];
      // Box-drawing lines only join when rows sit close together.
      const codeLeading = diagram && hasBoxDrawing(rawCode)
        ? { '1.65': '1.2', '1.4': '1.1', '1.9': '1.35' }[option('codeLineHeight')]
        : option('codeLineHeight');
      return `<section class="wechat-code-card"${diagram ? ' data-code-diagram="true"' : ''} style="position: relative; margin: ${paraMarginPx + 4}px 0; background-color: ${codeThemeObj.bg}; color: ${codeThemeObj.fg}; ${frame} border: 1px solid ${codeThemeObj.border}; overflow: hidden;">
        ${codeHeader}
        <pre data-ignore-width="" style="margin: 0; padding: ${codePad}; background-color: ${codeThemeObj.bg}; color: ${codeThemeObj.fg}; font-family: ${codeFontCss}; font-size: ${codeFontSize}; line-height: ${codeLeading}; letter-spacing: 0;${ligatures} ${whiteSpaceCss} -webkit-overflow-scrolling: touch;"><code style="display: inline-block; min-width: 100%; box-sizing: border-box; padding: 0 ${codeSide}; font-family: ${codeFontCss}; font-size: ${codeFontSize}; color: ${codeThemeObj.fg}; background: transparent; border: none; ${whiteSpaceCss}">${finalCodeContent}</code></pre>
      </section>`;
    },

    codespan(token) {
      const escaped = (token.text || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
      const fill = option('inlineCodeFill');
      const inverse = inlineTone === 'inverse';
      const color = inlineTone ? 'inherit' : option('inlineCodeColor') === 'text' ? ink : primary;
      const tint = inverse ? badge.text : primary;
      const shade = inverse ? (badge.dark ? '#FFFFFF' : '#000000') : primary;
      const tight = option('inlineCodeGap') === 'tight';
      const box = fill === 'plain'
        ? 'padding: 0; background-color: transparent;'
        : fill === 'outline'
          ? `padding: ${tight ? '0 3px' : '1px 5px'}; background-color: transparent; border: 1px solid ${hexToRgba(tint, inverse ? 0.5 : 0.3)}; border-radius: 4px;`
          : `padding: ${tight ? '1px 4px' : '2px 6px'}; background-color: ${hexToRgba(shade, inverse ? (badge.dark ? 0.35 : 0.18) : 0.08)}; border-radius: 4px;`;
      const wrap = option('inlineCodeWrap') === 'anywhere'
        ? 'word-break: break-all;'
        : 'word-break: normal; overflow-wrap: anywhere;';
      const mark = inverse && fill !== 'plain' ? ` data-code-fill="${fill === 'outline' ? 'outline' : 'tint'}"` : '';
      return `<code${mark} style="margin: ${tight ? '0' : '0 2px'}; ${box} font-family: ${codeFontCss}; font-size: ${option('inlineCodeSize')}em; color: ${color}; letter-spacing: 0;${ligatures} ${wrap}">${escaped}</code>`;
    },

    strong(token) {
      const inner = within('strong', () => this.parser.parseInline(token.tokens));
      const color = inlineTone ? 'inherit' : option('strongColor') === 'text' ? ink : primary;
      const mark = option('strongMark') === 'underline' ? ' text-decoration: underline; text-underline-offset: 0.2em;' : '';
      return `<strong style="font-weight: ${option('strongWeight')}; color: ${color};${mark}">${inner}</strong>`;
    },

    em(token) {
      const inner = within('em', () => this.parser.parseInline(token.tokens));
      const choice = option('emphasisStyle');
      const shape = choice === 'plain' ? 'font-style: normal; font-weight: 600;'
        : choice === 'theme' ? 'font-style: normal;' : 'font-style: italic;';
      const color = inlineTone ? 'inherit' : choice === 'theme' ? primary : quoteTone || '#374151';
      return `<em style="${shape} color: ${color};">${inner}</em>`;
    },

    del(token) {
      const inner = within('del', () => this.parser.parseInline(token.tokens));
      const color = inlineTone === 'inverse' ? 'inherit' : option('strikeColor') === 'text' ? ink : '#6B7280';
      return `<del style="color: ${color}; text-decoration: line-through;">${inner}</del>`;
    },

    link(token) {
      const inverse = inlineTone === 'inverse';
      const inner = within('link', () => this.parser.parseInline(token.tokens));
      const target = (token.href || '').trim();
      const href = target.startsWith('//') ? `https:${target}` : target;
      const isInternalAnchor = href.startsWith('#');
      const isExternal = isExternalLink(href);
      const color = inverse ? 'inherit' : linkColor;
      const weight = option('linkWeight') === 'inherit' ? '' : ` font-weight: ${option('linkWeight')};`;
      const imageOnly = token.tokens.length > 0 && token.tokens.every((child) => child.type === 'image');
      const markFor = (kind) => {
        if (imageOnly) return 'text-decoration: none;';
        if (inverse) {
          const decoration = option('linkDecoration');
          if (decoration === 'none') return 'text-decoration: none;';
          const line = decoration === 'dashed' || decoration === 'dotted' ? decoration : 'solid';
          return `text-decoration: none; border-bottom: 1px ${line} ${hexToRgba(badge.text, 0.7)};`;
        }
        return linkMarkCss(option('linkDecoration'), kind, linkColor, primary, styleState.linkColorMode);
      };

      // WeChat Official Account does not support internal #anchor links and strips or renders them as dead blue links
      if (isInternalAnchor && !liveLinks) {
        return `<span class="article-anchor" style="color: ${inlineTone ? 'inherit' : '#374151'}; font-weight: 500;">${inner}</span>`;
      }

      if (styleState.footnoteLinks && isExternal && !liveLinks) {
        // An address written out in the text can already be copied there.
        const label = tokensToText(token.tokens).trim();
        if ([href, target, href.replace(/^https?:\/\//i, '')].includes(label)) {
          const mark = markFor('bare');
          return `<span data-link-note="" style="color: ${color};${weight}${mark ? ` ${mark}` : ''} overflow-wrap: anywhere;">${inner}</span>`;
        }
        const bucket = inEnglish ? englishFootnotes : footnotes;
        const existingIndex = bucket.findIndex((footnote) => footnote.url === href);
        if (existingIndex === -1) bucket.push({ title: tokensToText(token.tokens), url: href });
        const idx = existingIndex === -1 ? bucket.length : existingIndex + 1;
        // The number sits outside the link so the underline stops at the text.
        return `<span data-link-note="${idx}" style="color: ${color};${weight} ${markFor('note')}">${inner}</span><sup style="font-size: ${Math.round(11 * markScale)}px; line-height: 1; color: ${inverse ? 'inherit' : noteColor}; font-weight: 600; margin-left: 2px; white-space: nowrap;">${formatNoteNumber(idx, noteMark)}</sup>`;
      }

      return `<a href="${escapeHtml(href)}" style="color: ${color};${weight} ${markFor('anchor')} overflow-wrap: anywhere;">${inner}</a>`;
    },

    list(token) {
      const tag = token.ordered ? 'ol' : 'ul';
      const startAttr =
        token.ordered && token.start !== 1 ? ` start="${token.start}"` : '';
      const onlyTasks = token.items.every((item) => item.task);
      const depth = listDepth;
      let itemsHtml = '';
      listDepth += 1;
      try {
        for (const item of token.items) {
          itemsHtml += this.listitem(item);
        }
      } finally {
        listDepth = depth;
      }
      const chosen = option(token.ordered ? 'orderedMarker' : 'unorderedMarker');
      let listType = onlyTasks ? 'none' : chosen;
      if (!onlyTasks && chosen !== 'none' && depth && option('nestedMarker') === 'stepped') {
        const cycle = token.ordered ? ['decimal', 'lower-alpha', 'lower-roman'] : ['disc', 'circle', 'square'];
        const at = cycle.indexOf(chosen);
        const steps = at === -1 ? [chosen, ...cycle.slice(1)] : [...cycle.slice(at), ...cycle.slice(0, at)];
        // Deeper levels keep the last marker, as browsers do.
        listType = steps[Math.min(depth, steps.length - 1)];
      }
      const indent = { standard: 1.55, narrow: 1.25, wide: 2.1 }[option('listIndent')];
      const extra = listType === 'lower-roman' ? 0.65 : listType === 'cjk-ideographic' ? 0.45 : 0;
      const padLeft = onlyTasks ? '6px' : `${Number((indent + extra).toFixed(2))}em`;
      const { font, size, color } = listText();
      const margin = quoteTone ? 6 : paraMarginPx;
      return `<${tag}${startAttr} style="margin: ${margin}px 0; padding-left: ${padLeft}; font-family: ${font}; font-size: ${size}; line-height: ${lineHeight}; color: ${color}; list-style-type: ${listType};">${itemsHtml}</${tag}>`;
    },

    listitem(item) {
      const itemContent = this.parser.parse(item.tokens);
      const { font, size, color } = listText();

      if (item.task) {
        const radius = option('taskMarker') === 'round' ? '50%' : '4px';
        const box = item.checked
          ? `<span class="article-task" data-checked="true" data-filled="" style="display: inline-block; width: 16px; height: 16px; line-height: 15px; text-align: center; letter-spacing: 0; border-radius: ${radius}; background-color: ${badge.fill}; color: ${badge.text}; font-size: 11px; font-weight: 700; margin-right: 8px; vertical-align: middle;">✓</span>`
          : `<span class="article-task" style="display: inline-block; width: 16px; height: 16px; box-sizing: border-box; border-radius: ${radius}; border: 1.5px solid #7C8594; background-color: #FFFFFF; margin-right: 8px; vertical-align: middle;"></span>`;

        // Only the text belongs in the inline wrapper. Lists inside it could not be flattened.
        const unwrapped = itemContent.replace(/^\s*<p[^>]*>([\s\S]*?)<\/p>/i, '$1');
        let blockStart = unwrapped.search(/<(?:ul|ol|p|section|blockquote|figure|hr)\b/i);
        if (blockStart >= markupKey.length && unwrapped.endsWith(markupKey, blockStart)) blockStart -= markupKey.length;
        const lead = blockStart === -1 ? unwrapped : unwrapped.slice(0, blockStart);
        const blocks = blockStart === -1 ? '' : unwrapped.slice(blockStart);
        const done = item.checked ? option('taskDone') : 'plain';
        const textStyle = done === 'plain' ? `color: ${color};` : 'color: #6B7280;';
        const strike = done === 'strike' ? ' text-decoration: line-through;' : '';
        return `<li style="margin: ${listSpace[1]}px 0; padding: 0; list-style: none; text-align: left; font-family: ${font}; font-size: ${size}; line-height: ${lineHeight}; ${textStyle} letter-spacing: ${letterSpacing};">${box}<span style="vertical-align: middle; font-family: ${font};${strike}">${lead}</span>${blocks}</li>`;
      }

      const cleaned = itemContent
        .replace(
          /<p style="[^"]*">/g,
          `<p style="margin: 4px 0; padding: 0; font-family: ${font}; font-size: ${size}; line-height: ${lineHeight}; color: ${color}; letter-spacing: ${letterSpacing};">`
        )
        .replace(
          /<(ul|ol)([^>]*)style="margin:\s*\d+px\s+0;/g,
          '<$1$2style="margin: 4px 0;'
        );
      const markerChoice = option('listMarkerColor');
      const marker = markerChoice === 'theme' ? primary : markerChoice === 'muted' ? '#9CA3AF' : color;
      // The item's colour reaches its marker; the paragraphs inside keep the text colour.
      return `<li style="margin: ${listSpace[0]}px 0; padding: 0; text-align: left; font-family: ${font}; font-size: ${size}; line-height: ${lineHeight}; color: ${marker}; letter-spacing: ${letterSpacing};">${cleaned}</li>`;
    },

    table(token) {
      const tableStyle = styleState.tableStyle || 'zebra';
      const density = option('tableDensity');
      const [theadPadding, tbodyPadding] = {
        standard: ['9px 12px', '8px 12px'],
        compact: ['5px 7px', '4px 7px'],
        spacious: ['13px 14px', '12px 14px'],
      }[density];
      const fixedLayout = option('tableLayout') === 'fixed';
      const cellWrap = fixedLayout ? 'overflow-wrap: anywhere; word-break: break-word;' : '';
      const cellSize = `${option('tableTextSize')}px`;
      const alignChoice = option('tableAlign');
      const numeric = alignChoice === 'numeric'
        ? token.header.map((_, c) => {
          const values = token.rows.map((row) => tokensToText(row[c]?.tokens || []).trim()).filter((v) => v && v !== '-' && v !== '—');
          return values.length > 0 && values.every((v) => /^[-+]?[¥$€£]?\s?\d[\d,]*(?:\.\d+)?\s?(?:%|‰|[kKmMgG]|万|亿|元)?$/.test(v));
        })
        : [];
      const alignOf = (cell, c) => (alignChoice === 'source' ? cell.align || 'left'
        : alignChoice === 'numeric' ? (numeric[c] ? 'right' : cell.align || 'left') : alignChoice);
      const vertical = option('tableVerticalAlign') === 'top' ? ' vertical-align: top;' : '';
      let headerCells = '';
      for (let i = 0; i < token.header.length; i++) {
        const cell = token.header[i];
        const align = alignOf(cell, i);
        const content = within(tableStyle === 'bold-header' ? 'inverse' : 'heading', () => this.parser.parseInline(cell.tokens));

        let thCss = `padding: ${theadPadding}; ${cellWrap} text-align: ${align}; font-weight: 700; font-size: ${cellSize}; font-family: ${tableFontCss};${vertical}`;
        if (tableStyle === 'bold-header') {
          thCss += ` color: ${badge.text}; background-color: ${badge.fill}; border: 1px solid ${badge.fill};`;
        } else if (tableStyle === 'academic') {
          thCss += ` color: #18181B; background-color: transparent; border-top: 2px solid #18181B; border-bottom: 1.5px solid #18181B;`;
        } else if (tableStyle === 'minimal') {
          thCss += ` color: ${primary}; background-color: transparent; border-bottom: 1.5px solid ${hexToRgba(primary, 0.35)};`;
        } else {
          thCss += ` color: #1F2329; background-color: ${hexToRgba(primary, 0.08)}; border: 1px solid #E5E7EB;`;
        }
        headerCells += `<th${tableStyle === 'bold-header' ? ' data-filled=""' : ''} style="${thCss}">${content}</th>`;
      }

      let bodyRows = '';
      for (let r = 0; r < token.rows.length; r++) {
        const row = token.rows[r];
        const isLast = r === token.rows.length - 1;
        const rowBg =
          tableStyle === 'zebra' && r % 2 === 1 ? '#FAFAFB' : '#FFFFFF';
        let rowCells = '';

        for (let c = 0; c < row.length; c++) {
          const cell = row[c];
          const align = alignOf(cell, c);
          const content = this.parser.parseInline(cell.tokens);
          const lead = c === 0 && option('tableFirstColumn') === 'strong' ? ' font-weight: 600;' : '';

          let tdCss = `padding: ${tbodyPadding}; ${cellWrap} text-align: ${align}; color: #374151; font-size: ${cellSize}; line-height: 1.55; font-family: ${tableFontCss};${vertical}${lead}`;
          if (tableStyle === 'academic') {
            tdCss += isLast
              ? ` border-bottom: 2px solid #18181B;`
              : ` border-bottom: 1px solid #E5E7EB;`;
          } else if (tableStyle === 'minimal') {
            tdCss += ` border-bottom: 1px solid #F1F5F9;`;
          } else {
            tdCss += ` border: 1px solid #E5E7EB;`;
          }
          rowCells += `<td style="${tdCss}">${content}</td>`;
        }
        bodyRows += `<tr style="background-color: ${rowBg};">${rowCells}</tr>`;
      }

      const outerBorder =
        tableStyle === 'academic' || tableStyle === 'minimal'
          ? 'border: none;'
          : 'border: 1px solid #E5E7EB; border-radius: 6px;';

      return `<section class="article-table" style="margin: ${paraMarginPx + 4}px 0; overflow-x: auto; -webkit-overflow-scrolling: touch; padding-bottom: 4px;">
        <table style="width: 100%; table-layout: ${fixedLayout ? 'fixed' : 'auto'}; border-collapse: collapse; overflow-wrap: break-word; font-family: ${tableFontCss}; ${outerBorder}">
          <thead><tr>${headerCells}</tr></thead>
          <tbody>${bodyRows}</tbody>
        </table>
      </section>`;
    },

    hr() {
      const hrStyle = styleState.hrStyle || 'dashed';
      const width = option('dividerWidth');
      const widthCss = `width: ${width === 'auto' ? (hrStyle === 'gradient' ? 85 : 100) : width}%;`;
      const ruleWidth = width === 'auto' ? '60px' : '23%';
      const ink = option('dividerColor') === 'gray' ? '#9CA3AF' : primary;
      const factor = { standard: 1, tight: 0.6, open: 1.5 }[option('dividerSpacing')];
      const side = option('dividerAlign');
      const bold = option('dividerWeight') === 'bold';
      const gap = (px) => {
        const v = `${Math.round(px * factor)}px`;
        return side === 'left' ? `${v} auto ${v} 0` : side === 'right' ? `${v} 0 ${v} auto` : `${v} auto`;
      };
      if (hrStyle === 'diamond') {
        const rule = `<span style="display: inline-block; width: ${ruleWidth}; height: ${bold ? 2 : 1}px; background-color: ${hexToRgba(ink, bold ? 0.4 : 0.25)}; vertical-align: middle;"></span>`;
        return `<section role="separator" class="article-divider" style="margin: ${gap(28)}; ${widthCss} text-align: ${side}; line-height: 1;">
          ${rule}
          <span style="display: inline-block; margin: 0 10px; color: ${ink}; font-size: ${bold ? 15 : 12}px; vertical-align: middle;">❖</span>
          ${rule}
        </section>`;
      }
      if (hrStyle === 'stars') {
        return `<section role="separator" class="article-divider" style="margin: ${gap(28)}; ${widthCss} text-align: ${side}; color: ${hexToRgba(ink, bold ? 0.9 : 0.65)}; font-size: ${bold ? 16 : 13}px; letter-spacing: 10px;">✦ ✦ ✦</section>`;
      }
      if (hrStyle === 'gradient') {
        return `<hr class="article-divider" style="margin: ${gap(28)}; border: none; height: ${bold ? 3 : 1.5}px; background: linear-gradient(90deg, transparent 0%, ${hexToRgba(ink, 0.45)} 50%, transparent 100%); ${widthCss}" />`;
      }
      return `<hr class="article-divider" style="margin: ${gap(26)}; border: none; border-top: ${bold ? 2 : 1}px dashed ${hexToRgba(ink, 0.32)}; ${widthCss}" />`;
    },

    image(token) {
      const source = escapeHtml(token.href || '');
      const alt = escapeHtml(token.text || '');
      const imgStyle = styleState.imageStyle || 'rounded';
      const width = option('imageWidth');
      const imgSize = width === 'natural' ? '' : `width: ${width}%; `;
      const radius = imgStyle === 'sharp' ? '0px' : imgStyle === 'polaroid' ? '4px' : '8px';
      const frame = imgStyle === 'polaroid' ? ' padding: 6px; background-color: #FFFFFF; border: 1px solid #E5E7EB;' : '';
      const shadow = option('imageShadow') === 'show'
        ? (imgStyle === 'polaroid' ? ' box-shadow: 0 8px 24px rgba(15, 23, 42, 0.07);' : ' box-shadow: 0 4px 14px rgba(0, 0, 0, 0.06);')
        : '';
      return `<img class="article-inline-image" src="${source}" alt="${alt}" style="display: inline-block; ${imgSize}max-width: 100%; height: auto; vertical-align: middle; border-radius: ${radius};${frame}${shadow}" />`;
    },

    html(token) {
      if (/^\s*<a\s+id=["']org[a-z0-9]+["']\s*><\/a>\s*$/i.test(token.text)) return '';
      // Marks where an appended translation starts so each language keeps its own notes.
      if (/^\s*<!--\s*english-translation\s*-->\s*$/i.test(token.text)) { inEnglish = true; h2Counter = 0; return ENGLISH_ARTICLE_START; }
      // A manual page break is hidden in the article and only used when paging.
      if (/^\s*<!--\s*pagebreak\s*-->\s*$/i.test(token.text)) return '<div class="article-page-break" data-page-break="" hidden></div>';
      // Common bare tags get the same look as their Markdown counterparts.
      const styles = {
        kbd: `display: inline-block; margin: 0 2px; padding: 0 5px; font-family: ${codeFontCss}; font-size: 0.85em; line-height: 1.5; letter-spacing: 0; color: #2B2F36; background-color: #F6F7F9; border: 1px solid #D1D5DB; border-bottom-width: 2px; border-radius: 4px;`,
        mark: `background-color: ${hexToRgba(primary, 0.16)}; padding: 0 3px; font-weight: 600; color: #18181B; border-radius: 2px;`,
        details: `margin: ${paraMarginPx}px 0; padding: 10px 14px; border: 1px solid #E5E7EB; border-radius: 8px; color: #2B2F36;`,
        summary: `font-weight: 600; color: ${primary};`,
      };
      // Markup the author wrote keeps its own colours.
      const marked = token.text.replace(/<!--[\s\S]*?-->|<svg\b[\s\S]*?<\/svg>|<\/?[a-zA-Z](?:[^>"']|"[^"]*"|'[^']*')*>/gi, (tag) => {
        if (tag.startsWith('<!--') || /^<svg\b[\s\S]*<\/svg>$/i.test(tag) || /^<\/?(?:kbd|mark|details|summary)>$/i.test(tag)) return tag;
        authorMarkup = true;
        if (/\s(?:color|bgcolor)\s*=/i.test(tag) || (/\sstyle\s*=/i.test(tag) && /(?:color|background|opacity)\s*:|background-(?:color|image)\s*:/i.test(tag))) authorColors = true;
        return `${markupKey}${tag}`;
      });
      return marked.replace(/<(kbd|mark|details|summary)>/gi, (tag, name) => `<${name} style="${styles[name.toLowerCase()]}">`);
    },

  };

  function renderFigure(token) {
    const alt = escapeHtml(token.text || '');
    const src = escapeHtml(token.href || '');
    const imgStyle = styleState.imageStyle || 'rounded';
    const alignment = option('imageAlign');
    const width = option('imageWidth');
    const size = width === 'natural' ? '' : `width: ${width}%;`;
    const [rightMargin, leftMargin] = { left: ['auto', '0'], center: ['auto', 'auto'], right: ['0', 'auto'] }[alignment];
    const imgSize = width === 'natural' ? '' : 'width: 100%;';
    const shadow = option('imageShadow') === 'show';
    const caption = alt && styleState.showImageCaption !== false
      ? `<figcaption style="margin-top: 8px; font-size: ${option('captionSize')}px; line-height: 1.6; color: ${option('captionColor') === 'theme' ? primary : '#626a76'}; text-align: ${option('captionAlign')}; font-family: ${captionFontCss};">${alt}</figcaption>`
      : '';

    if (imgStyle === 'polaroid') {
      return `<figure class="article-image" style="margin: ${paraMarginPx + 6}px 0; margin-right: ${rightMargin}; margin-left: ${leftMargin}; ${size} box-sizing: border-box; padding: 10px 10px 14px; background-color: #FFFFFF; border: 1px solid #E5E7EB; border-radius: 8px;${shadow ? ' box-shadow: 0 8px 24px rgba(15, 23, 42, 0.07);' : ''}">
        <img src="${src}" alt="${alt}" style="${imgSize} max-width: 100%; height: auto; border-radius: 4px; display: block; margin: 0 ${rightMargin} 0 ${leftMargin};" />
        ${caption}
      </figure>`;
    }

    const radius = imgStyle === 'sharp' ? '0px' : '8px';
    return `<figure class="article-image" style="margin: ${paraMarginPx + 4}px 0; margin-right: ${rightMargin}; margin-left: ${leftMargin}; ${size}">
      <img src="${src}" alt="${alt}" style="${imgSize} max-width: 100%; height: auto; border-radius: ${radius}; display: block; margin: 0 ${rightMargin} 0 ${leftMargin};${shadow ? ' box-shadow: 0 4px 14px rgba(0, 0, 0, 0.06);' : ''}" />
      ${caption}
    </figure>`;
  }

  markedInstance.use({
    renderer,
    tokenizer: {
      // A bare address ends where Chinese punctuation begins.
      url(source) {
        if (!/^(?:https?:\/\/|ftp:\/\/|www\.)/i.test(source)) return false;
        const head = /^[^\s<，。；、！？）》」』】”’（《「『【“‘：…]*/.exec(source)[0];
        return cjkPunctuation.test(source[head.length] || '') ? Tokenizer.prototype.url.call(this, head) || undefined : false;
      },
    },
  });
  parseSource = normalizedMarkdown;
  const htmlBody = markedInstance.parse(normalizedMarkdown);

  // Unreferenced notes stay visible so no written text disappears.
  const noteItem = (id, number, prefix) =>
    `<p style="margin: 6px 0; font-size: ${noteSize}px; line-height: 1.7; color: #525866; text-align: left; word-break: break-word; font-family: ${captionFontCss};"><span style="color: ${noteColor}; font-weight: 600;">${formatNoteNumber(number, noteMark, prefix)}</span> ${markedInstance.parseInline(notes.get(id))}</p>`;
  const noteSection = (title, numbers, ids, prefix, lang = '') => {
    for (const id of ids) if (!numbers.has(id)) numbers.set(id, numbers.size + 1);
    if (!numbers.size) return '';
    const items = [...numbers].map(([id, number]) => noteItem(id, number, prefix)).join('');
    const langAttr = lang ? ` data-article-lang="${lang}"` : '';
    return `<section class="article-notes"${langAttr} style="margin-top: 28px; padding-top: 14px; border-top: 1px solid #E5E7EB;"><p style="margin: 0 0 6px; font-size: ${noteSize + 1}px; line-height: 1.6; font-weight: 700; color: #374151; font-family: ${captionFontCss};">${title}</p>${items}</section>`;
  };
  const bilingual = inEnglish || englishNoteIds.size > 0 || englishNoteNumbers.size > 0 || englishFootnotes.length > 0;
  const chineseNotesHtml = noteSection('注释', noteNumbers, [...notes.keys()].filter((id) => !englishNoteIds.has(id)), '注', bilingual ? 'zh' : '');
  const englishNotesHtml = noteSection('Notes', englishNoteNumbers, [...notes.keys()].filter((id) => englishNoteIds.has(id)), '', 'en');

  // Word count & reading time stats
  const plainText = articleMarkdown
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```\w*\n?/g, ''))
    .replace(/[#>*_`~\[\]()!-]/g, '')
    .trim();
  const cjkChars = (plainText.match(/[\u4e00-\u9fa5]/g) || []).length;
  const enWords = (
    plainText
      .replace(/[\u4e00-\u9fa5]/g, ' ')
      .match(/[a-zA-Z0-9_]+/g) || []
  ).length;
  const wordCount = cjkChars + enWords;
  const readingMinutes = Math.max(1, Math.ceil(wordCount / 320));

  // Prepend Optional WeChat Native Header Card (uses brandFontCss)
  const headerCardHtml = renderWeChatHeaderCard(
    styleState,
    brandFontCss,
    wordCount,
    readingMinutes
  );

  // Append footnote references section (uses captionFontCss)
  const referenceOptions = { accent: noteColor, fontCss: captionFontCss, listStyle: option('footnoteList'), mark: noteMark, size: noteSize, hint: option('footnoteHint') === 'show' };
  const chineseFootnotesHtml = styleState.footnoteLinks && footnotes.length > 0
    ? renderLinkReferences(
      footnotes.map(({ title, url }, index) => ({ number: index + 1, title, url })),
      bilingual ? { ...referenceOptions, lang: 'zh' } : referenceOptions
    )
    : '';
  const englishFootnotesHtml = styleState.footnoteLinks && englishFootnotes.length > 0
    ? renderLinkReferences(
      englishFootnotes.map(({ title, url }, index) => ({ number: index + 1, title, url })),
      { ...referenceOptions, title: 'References', hintText: 'Press and hold the address to copy it, then open it in a browser.', lang: 'en' }
    )
    : '';

  // Append Optional WeChat Native Footer Card (uses brandFontCss)
  const footerCardHtml = renderWeChatFooterCard(styleState, brandFontCss);

  const plainMono = (html) => (ligatures ? html.replace(/style="([^"]*font-family: [^;"]*monospace;[^"]*)"/g, (attr, css) => (
    css.includes('font-variant-ligatures') ? attr : `style="${css.trim().replace(/;?$/, ';')} font-variant-ligatures: none;"`
  )) : html);
  // Code that opens a line lines up with the text edge.
  const body = htmlBody.replace(/(<(?:p|li|td|th)\b[^>]*><code(?: data-code-fill="\w+")? style="margin: )0 2px;/g, '$10 2px 0 0;');
  const englishAt = body.indexOf(ENGLISH_ARTICLE_START);
  const articleHtml = englishAt >= 0
    ? `${body.slice(0, englishAt)}${chineseNotesHtml}${chineseFootnotesHtml}${body.slice(englishAt)}${englishNotesHtml}${englishFootnotesHtml}`
    : `${body}${chineseNotesHtml}${chineseFootnotesHtml}`;
  const openTag = plainMono(`<section id="wechat-article-root" data-tool="WeChat Markdown Studio" style="font-family: ${bodyFontCss}; font-size: ${fontSize}; line-height: ${lineHeight}; letter-spacing: ${letterSpacing}; color: ${ink}; overflow-wrap: anywhere;">`);
  const readable = ensureReadableText(`${headerCardHtml}${articleHtml}${footerCardHtml}`, ink, authorMarkup ? markupKey : '');
  const content = plainMono(authorMarkup ? readable.replaceAll(markupKey, '') : readable);

  return {
    html: `${openTag}${content}</section>`,
    openTag,
    content,
    wordCount,
    readingMinutes,
    footnotesCount: footnotes.length + englishFootnotes.length,
    needsCodeHighlighter,
    hasAuthorStyles: authorColors,
    needsMathRenderer,
    frontMatterHidden: articleMarkdown !== (markdownText || ''),
    toc,
  };
}
