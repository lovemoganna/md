/**
 * TeX to standalone SVG. WeChat drops the stylesheet, classes and positioning
 * that HTML formula output depends on, while plain SVG paths survive pasting.
 */

import { mathjax } from 'mathjax-full/js/mathjax.js';
import { TeX } from 'mathjax-full/js/input/tex.js';
import { SVG } from 'mathjax-full/js/output/svg.js';
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js';
import 'mathjax-full/js/input/tex/base/BaseConfiguration.js';
import 'mathjax-full/js/input/tex/ams/AmsConfiguration.js';
import 'mathjax-full/js/input/tex/amscd/AmsCdConfiguration.js';
import 'mathjax-full/js/input/tex/boldsymbol/BoldsymbolConfiguration.js';
import 'mathjax-full/js/input/tex/braket/BraketConfiguration.js';
import 'mathjax-full/js/input/tex/cancel/CancelConfiguration.js';
import 'mathjax-full/js/input/tex/color/ColorConfiguration.js';
import 'mathjax-full/js/input/tex/configmacros/ConfigMacrosConfiguration.js';
import 'mathjax-full/js/input/tex/enclose/EncloseConfiguration.js';
import 'mathjax-full/js/input/tex/extpfeil/ExtpfeilConfiguration.js';
import 'mathjax-full/js/input/tex/gensymb/GensymbConfiguration.js';
import 'mathjax-full/js/input/tex/mathtools/MathtoolsConfiguration.js';
import 'mathjax-full/js/input/tex/mhchem/MhchemConfiguration.js';
import 'mathjax-full/js/input/tex/newcommand/NewcommandConfiguration.js';
import 'mathjax-full/js/input/tex/textcomp/TextcompConfiguration.js';
import 'mathjax-full/js/input/tex/textmacros/TextMacrosConfiguration.js';
import 'mathjax-full/js/input/tex/upgreek/UpgreekConfiguration.js';

// The html package is left out on purpose: it adds links and raw styles.
const packages = [
  'base', 'ams', 'amscd', 'boldsymbol', 'braket', 'cancel', 'color', 'configmacros', 'enclose', 'extpfeil',
  'gensymb', 'mathtools', 'mhchem', 'newcommand', 'textcomp', 'textmacros', 'upgreek',
];

// Commands that KaTeX and common Chinese notes accept but MathJax does not have.
const operator = (name) => `\\operatorname{${name}}`;
const macros = {
  bm: ['\\boldsymbol{#1}', 1], bold: ['\\mathbf{#1}', 1],
  R: '\\mathbb{R}', N: '\\mathbb{N}', Z: '\\mathbb{Z}', Reals: '\\mathbb{R}', reals: '\\mathbb{R}', natnums: '\\mathbb{N}',
  argmax: '\\operatorname*{arg\\,max}', argmin: '\\operatorname*{arg\\,min}', plim: '\\operatorname*{plim}',
  tg: operator('tg'), ctg: operator('ctg'), cotg: operator('cotg'), arctg: operator('arctg'), arcctg: operator('arcctg'),
  sh: operator('sh'), ch: operator('ch'), th: operator('th'), cth: operator('cth'), cosec: operator('cosec'),
  llbracket: '\\mathopen{[\\![}', rrbracket: '\\mathclose{]\\!]}',
  norm: ['\\left\\lVert #1\\right\\rVert', 1], abs: ['\\left\\lvert #1\\right\\rvert', 1], sout: ['\\enclose{horizontalstrike}{#1}', 1],
  underbar: ['\\underline{#1}', 1], bull: '\\bullet', sdot: '\\cdot', plusmn: '\\pm', vcentcolon: '\\mathrel{:}', infin: '\\infty', exist: '\\exists', isin: '\\in', empty: '\\emptyset', and: '\\land', or: '\\lor',
  larr: '\\leftarrow', rarr: '\\rightarrow', harr: '\\leftrightarrow', Larr: '\\Leftarrow', Rarr: '\\Rightarrow', Harr: '\\Leftrightarrow',
  sub: '\\subset', sube: '\\subseteq', supe: '\\supseteq', oiint: '\\mathop{\\Large ∯}\\nolimits', oiiint: '\\mathop{\\Large ∰}\\nolimits',
  ...Object.fromEntries(Object.entries({
    Alpha: 'A', Beta: 'B', Epsilon: 'E', Zeta: 'Z', Eta: 'H', Iota: 'I', Kappa: 'K', Mu: 'M', Nu: 'N', Omicron: 'O', Rho: 'P', Tau: 'T', Chi: 'X',
  }).map(([name, letter]) => [name, `\\mathrm{${letter}}`])),
};
const CACHE_LIMIT = 400;
const FONT_SCALE = 1.21;

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);

function createDocument() {
  return mathjax.document('', {
    InputJax: new TeX({
      packages,
      tags: 'none',
      macros,
      formatError: (_, error) => { throw error; },
    }),
    // Global glyph caches use <use>, which shows up empty in WeChat.
    OutputJax: new SVG({ fontCache: 'none' }),
  });
}

// MathJax ignores a line break outside an environment and would set all rows
// on one line, so such formulas get the environment that their author left out.
function wrapRows(tex) {
  // A leading colour or size switch applies to every row.
  const [, lead, body] = /^(\s*(?:\\color\s*\{[^{}]*\}\s*|\\(?:tiny|small|large|Large|LARGE|huge|Huge)(?![A-Za-z])\s*)*)([^]*)$/.exec(tex);
  const source = body.replace(/\\\\\s*$/, '');
  let depth = 0;
  let rows = false;
  let columns = false;
  for (const [token] of source.matchAll(/\\(?:begin|end)\s*\{[^{}]*\}|\\(?:left|right)(?![A-Za-z])|\\[^]|[{}&]/g)) {
    if (token === '{' || /^\\(?:begin|left)/.test(token)) depth++;
    else if (token === '}' || /^\\(?:end|right)/.test(token)) depth--;
    else if (!depth && token === '\\\\') rows = true;
    else if (!depth && token === '&') columns = true;
  }
  if (!rows) return tex;
  const environment = columns ? 'aligned' : 'gathered';
  return `${lead}\\begin{${environment}}${source}\\end{${environment}}`;
}

// Numbering commands need page-wide state, so numbers are typeset as text.
function normalizeTex(tex) {
  const labels = [];
  const numbered = /\\tag(\*?)\s*\{([^{}]*)\}/g;
  const label = (star, value) => `\\qquad\\text{${star ? value : `(${value})`}}`;
  const source = tex.replace(/\\(?:nonumber|notag)(?![A-Za-z])/g, '').replace(/\\providecommand/g, '\\newcommand')
    .replace(/\\newline(?![A-Za-z])/g, '\\\\')
    .replace(/\\(lang|rang)(?![A-Za-z])/g, '\\$1le');
  if (/\\begin\s*\{|\\\\/.test(source)) return source.replace(numbered, (_, star, value) => label(star, value));
  return source.replace(numbered, (_, star, value) => { labels.push(label(star, value)); return ''; }) + labels.join('');
}

let sharedDocument;
const cache = new Map();

// MathJax styles rules and frames through a page stylesheet, which does not
// travel with the SVG. Without these the frame turns into a solid black box.
function inlineRuleStyles(html) {
  return html.replace(/<(line|rect)\b[^>]*>/g, (tag, name) => {
    if (!/ data-(?:line|frame)=/.test(tag)) return tag;
    const dash = tag.includes('mjx-dashed') ? ' stroke-dasharray="140"'
      : tag.includes('mjx-dotted') ? ' stroke-linecap="round" stroke-dasharray="0,140"' : '';
    return tag.replace(`<${name}`, `<${name} fill="none" stroke-width="70"${dash}`).replace(/ class="[^"]*"/, '');
  });
}

const em = (units) => `${Number(((units / 1000) * FONT_SCALE).toFixed(3))}em`;

export function renderTexToSvg(tex, display) {
  const key = `${display ? 1 : 0}${tex}`;
  const cached = cache.get(key);
  if (cached) return cached;

  // Macros defined in one formula must not leak into others.
  const definesMacros = /\\(?:(?:re|provide)?new(?:command|environment)|renewcommand|providecommand|def|let|DeclareMathOperator)\b/.test(tex);
  const document = definesMacros ? createDocument() : (sharedDocument ??= createDocument());
  document.inputJax.forEach((input) => input.reset());
  const svg = adaptor.firstChild(document.convert(display ? wrapRows(normalizeTex(tex)) : normalizeTex(tex), { display }));

  const viewBox = adaptor.getAttribute(svg, 'viewBox');
  if (!viewBox) throw new Error('暂不支持这种公式写法');
  const [minX, minY, width, height] = viewBox.split(' ').map(Number);
  for (const name of ['width', 'height', 'role', 'focusable']) adaptor.removeAttribute(svg, name);
  // Sizes in em keep formulas proportional to the text in every reader. WeChat
  // forces max-width: 100%, which would squeeze long formulas instead of
  // letting them scroll.
  adaptor.setAttribute(
    svg,
    'style',
    `display: inline-block; width: ${em(width)}; height: ${em(height)}; max-width: 300vw !important; vertical-align: ${em(-(minY + height))}; flex-shrink: 0; overflow: visible;`
  );
  adaptor.setAttribute(svg, 'viewBox', [minX, minY, width, height].map((n) => Number(n.toFixed(1))).join(' '));
  const html = inlineRuleStyles(adaptor.outerHTML(svg)).replace(/ (?:data-[\w-]+|xmlns:xlink)="[^"]*"/g, '');

  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
  cache.set(key, html);
  return html;
}
