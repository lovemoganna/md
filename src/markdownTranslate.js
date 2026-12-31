/**
 * Translate a Markdown article into English and append it after the original.
 * Only prose reaches the translation engine. Block syntax stays where it is,
 * and code, formulas, addresses and tags travel as numbered placeholders.
 */
import { isLatex } from './wechatRenderer.js';
import { findHeading } from './slideDeck.js';
import { TOC_OPEN, TOC_CLOSE } from './markdownFormat.js';

export const TRANSLATION_MARK = '<!-- english-translation -->';
export const CAPTION_MARK = '— English —';
const MARK_LINE = /^ {0,3}<!--\s*english-translation\s*-->\s*$/i;
const PAGE_BREAK = /^\s*<!--\s*pagebreak\s*-->\s*$/i;
const FRONT_MATTER = /^\uFEFF?---[ \t]*\n[a-z_][\w-]*:(?:[ \t][^\n]*)?\n(?:(?:[A-Za-z_][\w-]*:(?:[ \t][^\n]*)?|[ \t]+\S[^\n]*|- [^\n]*|#[^\n]*)\n)*(?:---|\.\.\.)[ \t]*(?:\n|$)/;
const CALLOUTS = { NOTE: 'Note', TIP: 'Tip', IMPORTANT: 'Important', WARNING: 'Warning', CAUTION: 'Caution' };

const HAN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
export const hasChinese = (text) => HAN.test(text || '');
const hanCount = (text) => (String(text).match(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g) || []).length;
const normalize = (text) => String(text || '').replace(/\r\n?/g, '\n');

const TRADITIONAL = /[們這個來說時會為與對國學開關發現經過還點問題體應該從將麼樣讓認識]/g;
const SIMPLIFIED = /[们这个来说时会为与对国学开关发现经过还点问题体应该从将么样让认识]/g;
export function sourceLanguage(text) {
  const traditional = (text.match(TRADITIONAL) || []).length;
  const simplified = (text.match(SIMPLIFIED) || []).length;
  return traditional > simplified ? 'zh-Hant' : 'zh';
}

/** Short labels that sentence translators get wrong without context. */
const GLOSSARY = new Map(Object.entries({
  是: 'Yes', 否: 'No', 有: 'Yes', 无: 'None', 無: 'None',
  导读: 'Introduction', 引言: 'Introduction', 前言: 'Preface', 编者按: "Editor's note", 写在前面: 'Before we begin',
  写在最后: 'Final thoughts', 结语: 'Conclusion', 总结: 'Summary', 小结: 'Summary', 结论: 'Conclusion',
  目录: 'Contents', 参考资料: 'References', 参考文献: 'References', 致谢: 'Acknowledgements', 附录: 'Appendix',
  提示: 'Tip', 小贴士: 'Tip', 注意: 'Note', 注意事项: 'Notes', 警告: 'Warning', 说明: 'Description', 备注: 'Notes',
  类型: 'Type', 示例: 'Example', 简介: 'Overview', 概述: 'Overview', 方案: 'Solution', 解决方案: 'Solution',
  优点: 'Pros', 缺点: 'Cons', 优势: 'Strengths', 劣势: 'Weaknesses', 关键词: 'Keywords', 步骤: 'Steps',
  序号: 'No.', 编号: 'ID', 项目: 'Item', 功能: 'Feature', 描述: 'Description', 操作: 'Action', 用途: 'Purpose',
  非空: 'Not null', 主键: 'Primary key', 外键: 'Foreign key', 默认值: 'Default', 字段名: 'Field name', 字段: 'Field',
}));
const glossary = (text) => GLOSSARY.get(text.trim());

// ---------------------------------------------------------------------------
// Inline syntax

const URL_BODY = '[^\\s<>，。；、！？）》」』】”’（《「『【“‘：…]';
const BARE_URL = new RegExp(`^(?:https?:\\/\\/|ftp:\\/\\/|www\\.)${URL_BODY}+`, 'i');
const TAG = /^<\/?([a-zA-Z][\w-]*)(?:\s(?:[^>"']|"[^"]*"|'[^']*')*)?\/?>/;
const VERBATIM_TAGS = /^(?:code|kbd|pre|samp|var|svg|math|script|style|textarea)$/i;
const VOID_TAGS = /^(?:br|hr|img|input|wbr|source|col|area|embed|meta|link)$/i;

function trimUrl(url) {
  let end = url.length;
  for (;;) {
    const last = url[end - 1];
    if (/[.,;:!?'"*_~]/.test(last)) { end--; continue; }
    if (last === ')') {
      const part = url.slice(0, end);
      if (part.split(')').length > part.split('(').length) { end--; continue; }
    }
    return url.slice(0, end);
  }
}

/** Index of the bracket that closes the one at `start`, or -1. */
function closing(text, start, open, close) {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') { i++; continue; }
    if (c === '`' && open === '[') {
      const code = /^(`+)(?!`)[\s\S]*?[^`]\1(?!`)/.exec(text.slice(i));
      if (code) { i += code[0].length - 1; continue; }
    }
    if (c === open) depth++;
    else if (c === close && --depth === 0) return i;
  }
  return -1;
}

/** A link or image at `start`: { label, target, end }. */
function readLink(text, start) {
  const at = text[start] === '!' ? start + 1 : start;
  const mid = closing(text, at, '[', ']');
  if (mid < 0) return null;
  const label = text.slice(at + 1, mid);
  const next = text[mid + 1];
  if (next === '(') {
    const end = closing(text, mid + 1, '(', ')');
    if (end > 0) return { label, target: text.slice(mid + 1, end + 1), end: end + 1 };
  } else if (next === '[') {
    const end = text.indexOf(']', mid + 2);
    if (end > 0) return { label, target: text.slice(mid + 1, end + 1), ref: true, end: end + 1 };
  }
  return null;
}

function codeAt(rest) {
  const ticks = /^`+/.exec(rest)[0];
  const re = new RegExp(`(?<!\`)${ticks}(?!\`)`, 'g');
  re.lastIndex = ticks.length;
  const found = re.exec(rest);
  return found ? rest.slice(0, found.index + ticks.length) : null;
}

function mathAt(rest, previous) {
  if (rest[0] === '$') {
    const match = /^(\$\$?)(?![\s$])((?:\\[^\r\n]|[^\\$\r\n])+?)\1(?![\w$])/.exec(rest);
    return match && !/\s$/.test(match[2]) ? match[0] : null;
  }
  const match = /^\\\(((?:\\\\|(?!\\[()])[\s\S])+)\\\)|^\\\[((?:\\\\|(?!\\[[\]]))[\s\S])+\\\]/.exec(rest);
  if (!match) return null;
  const text = match[1] ?? match[2];
  const strict = match[1] === undefined || /[A-Za-z0-9_]/.test(previous);
  return isLatex(text, strict ? 'strict' : '') ? match[0] : null;
}

/** Length of a verbatim run that starts at `i`. */
function skipVerbatim(text, i) {
  const c = text[i];
  if (c === '`') return codeAt(text.slice(i))?.length || 0;
  if (c === '$' || (c === '\\' && /[([]/.test(text[i + 1] || ''))) return mathAt(text.slice(i), text[i - 1] || '')?.length || 0;
  return 0;
}

function findClose(text, from, mark) {
  for (let i = from; i < text.length; i++) {
    const skip = skipVerbatim(text, i);
    if (skip) { i += skip - 1; continue; }
    if (text[i] === '\\') { i++; continue; }
    if (text[i] === ']' && text[i + 1] === '(') {
      const end = closing(text, i + 1, '(', ')');
      if (end > 0) { i = end; continue; }
    }
    if (!text.startsWith(mark, i)) continue;
    if (mark === '*' && text[i + 1] === '*') { i++; continue; }
    if (mark === '_' && /[A-Za-z0-9]/.test(text[i + 1] || '')) continue;
    if (mark[0] !== '=' && /\s/.test(text[i - 1])) continue;
    if (mark === '**' && text[i + 2] === '*') return i + 1;
    return i;
  }
  return -1;
}

const atom = (raw, kind = 'code') => ({ atom: raw, kind });

/** Split one line of inline Markdown into text, verbatim atoms and wrapped spans. */
export function parseInline(text, ctx = {}) {
  const nodes = [];
  let buffer = '';
  const push = (node) => {
    if (buffer) nodes.push(buffer);
    buffer = '';
    nodes.push(node);
  };
  const span = (open, inner, close, kind, raw) => {
    const children = kind === 'image' ? [inner] : parseInline(inner, ctx);
    if (!needsWork(children)) {
      const kept = serialize(children);
      push(atom(kind === 'image' ? raw : `${open}${kept}${close}`, kind === 'emphasis' ? 'emphasis' : kind));
    } else push({ open, close, children, kind, raw });
  };

  for (let i = 0; i < text.length;) {
    const c = text[i];
    const rest = text.slice(i);
    const prev = text[i - 1] || '';
    let m;

    if (c === '\\') {
      const math = /[([]/.test(rest[1] || '') && mathAt(rest, prev);
      if (math) { push(atom(math, 'math')); i += math.length; continue; }
      if (/^[!-/:-@[-`{-~]$/.test(rest[1] || '')) { push(atom(rest.slice(0, 2), 'escape')); i += 2; continue; }
    }
    if (c === '`') {
      const code = codeAt(rest);
      if (code) { push(atom(code)); i += code.length; continue; }
      m = /^`+/.exec(rest)[0];
      push(atom(m, 'literal')); i += m.length; continue;
    }
    if (c === '$') {
      const math = mathAt(rest, prev);
      if (math) { push(atom(math, 'math')); i += math.length; continue; }
    }
    if (c === '<') {
      if ((m = /^<!--[\s\S]*?-->/.exec(rest))) { push(atom(m[0], 'comment')); i += m[0].length; continue; }
      if ((m = /^<(?:[a-zA-Z][\w+.-]{1,31}:[^\s<>]*|[^\s<>@]+@[^\s<>]+)>/.exec(rest))) { push(atom(m[0], 'url')); i += m[0].length; continue; }
      if ((m = TAG.exec(rest))) {
        const [tag, name] = m;
        const after = rest.slice(tag.length);
        const end = new RegExp(`</${name}\\s*>`, 'i').exec(after);
        if (tag[1] === '/' || tag.endsWith('/>') || VOID_TAGS.test(name) || !end) {
          push(atom(tag, 'tag')); i += tag.length; continue;
        }
        const inner = after.slice(0, end.index);
        const raw = rest.slice(0, tag.length + end.index + end[0].length);
        if (VERBATIM_TAGS.test(name)) push(atom(raw));
        else span(tag, inner, end[0], 'html', raw);
        i += raw.length; continue;
      }
      push(atom('<', 'literal')); i++; continue;
    }
    if ((c === 'h' || c === 'H' || c === 'f' || c === 'F' || c === 'w' || c === 'W') && !/[A-Za-z0-9]/.test(prev) && (m = BARE_URL.exec(rest))) {
      const url = trimUrl(m[0]);
      push(atom(url, 'url')); i += url.length; continue;
    }
    if (/[A-Za-z0-9]/.test(c) && !/[\w.+-]/.test(prev)) {
      if ((m = /^[A-Za-z0-9][\w.+-]*@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/.exec(rest))) { push(atom(m[0], 'url')); i += m[0].length; continue; }
      if ((m = /^[A-Za-z0-9_]+(?:<sub>[A-Za-z0-9_]+<\/sub>)+/i.exec(rest))) { push(atom(m[0])); i += m[0].length; continue; }
    }
    if (c === '&' && (m = /^&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);/i.exec(rest))) { push(atom(m[0], 'literal')); i += m[0].length; continue; }
    if (c === '{' && (m = /^\{\s*\/?\s*\d+\s*\}/.exec(rest))) { push(atom(m[0], 'literal')); i += m[0].length; continue; }

    if (c === '!' && rest[1] === '[') {
      const link = readLink(text, i);
      if (link) {
        const raw = text.slice(i, link.end);
        const target = link.ref && link.target === '[]' ? `[${link.label}]` : link.target;
        if (hasChinese(link.label) && !/[[\]`*<>\\]/.test(link.label)) span('![', link.label, `]${target}`, 'image', raw);
        else push(atom(raw, 'image'));
        i = link.end; continue;
      }
      if (ctx.labels?.size) {
        const mid = closing(text, i + 1, '[', ']');
        if (mid > 0 && ctx.labels.has(labelKey(text.slice(i + 2, mid)))) { push(atom(text.slice(i, mid + 1), 'image')); i = mid + 1; continue; }
      }
    }
    if (c === '[') {
      if ((m = /^\[\^([^\]\s]+)\]/.exec(rest))) {
        push(atom(ctx.notes?.has(m[1]) ? `[^${m[1]}-en]` : m[0], 'note')); i += m[0].length; continue;
      }
      const link = readLink(text, i);
      if (link) {
        const raw = text.slice(i, link.end);
        const target = link.ref && link.target === '[]' ? `[${link.label}]` : link.target;
        span('[', link.label, `]${target}`, 'link', raw);
        i = link.end; continue;
      }
      if (ctx.labels?.size) {
        const mid = closing(text, i, '[', ']');
        const label = mid > 0 ? text.slice(i + 1, mid) : '';
        if (label && ctx.labels.has(labelKey(label))) {
          const raw = text.slice(i, mid + 1);
          if (hasChinese(label)) span('[', label, `][${label}]`, 'link', raw);
          else push(atom(raw, 'link'));
          i = mid + 1; continue;
        }
      }
    }
    if (c === '=' && (m = /^==([^=\n]+)==/.exec(rest))) {
      span('==', m[1], '==', 'emphasis', m[0]); i += m[0].length; continue;
    }
    if (c === '*' || c === '_' || c === '~') {
      const run = /^(?:\*+|_+|~+)/.exec(rest)[0];
      let mark = '';
      if (c === '~') mark = run.length === 2 ? run : '';
      else if (run.length <= 3) mark = run;
      if (c === '_' && /[A-Za-z0-9]/.test(prev)) mark = '';
      const first = rest[run.length] || '';
      if (mark && first && !/\s/.test(first) && !(mark === '*' && /[A-Za-z0-9]/.test(prev) && /[A-Za-z0-9]/.test(first))) {
        const end = findClose(text, i + mark.length, mark);
        if (end > i + mark.length) {
          const raw = text.slice(i, end + mark.length);
          span(mark, text.slice(i + mark.length, end), mark, 'emphasis', raw);
          i = end + mark.length; continue;
        }
      }
      buffer += run; i += run.length; continue;
    }
    buffer += c; i++;
  }
  if (buffer) nodes.push(buffer);
  return nodes;
}

const labelKey = (label) => label.trim().replace(/\s+/g, ' ').toLowerCase();
const isText = (node) => typeof node === 'string';
const needsWork = (nodes) => nodes.some((node) => (isText(node) ? hasChinese(node) : node.children ? needsWork(node.children) : false));
const plainOf = (nodes) => nodes.map((node) => (isText(node) ? node : node.children ? plainOf(node.children) : ' ')).join('');
const serialize = (nodes) => nodes.map((node) => (isText(node) ? node : node.children ? `${node.open}${serialize(node.children)}${node.close}` : node.atom)).join('');

// ---------------------------------------------------------------------------
// Placeholders

/** Chrome's translator keeps HTML tags best; other engines keep braces best. */
export const PLACEHOLDERS = {
  html: {
    atom: (n) => `<code>${n}</code>`,
    open: (n) => `<a id="${n}">`,
    close: () => '</a>',
    pattern: /<\s*code\s*>\s*(\d+)\s*<\s*\/\s*code\s*>|<\s*a\s+id\s*=\s*["“”']?\s*(\d+)\s*["“”']?\s*>|<\s*\/\s*a\s*>/gi,
    read: (m) => (m[1] ? ['atom', +m[1]] : m[2] ? ['open', +m[2]] : ['close', null]),
  },
  brace: {
    atom: (n) => `{${n}}`,
    open: (n) => `{${n}}`,
    close: (n) => `{/${n}}`,
    pattern: /\{\s*(\/?)\s*(\d+)\s*\}/g,
    read: (m, table) => (m[1] ? ['close', +m[2]] : [table[+m[2]]?.children ? 'open' : 'atom', +m[2]]),
  },
};

function encode(nodes, style) {
  const table = [null];
  const walk = (list) => list.map((node) => {
    if (isText(node)) return node;
    const n = table.push(node) - 1;
    return node.children ? `${style.open(n)}${walk(node.children)}${style.close(n)}` : style.atom(n);
  }).join('');
  return { text: walk(nodes), table };
}

/** Rebuild nodes from translated text, or null when a placeholder is lost or misplaced. */
function decode(text, table, style) {
  const root = { children: [], source: null };
  const stack = [root];
  const seen = new Set();
  let at = 0;
  for (const m of text.matchAll(style.pattern)) {
    const top = stack.at(-1);
    if (m.index > at) top.children.push(text.slice(at, m.index));
    at = m.index + m[0].length;
    const [kind, n] = style.read(m, table);
    if (kind === 'close') {
      if (stack.length < 2 || (n !== null && n !== top.n)) return null;
      stack.pop();
      if (!top.children.some((child) => !isText(child) || child.trim())) return null;
      stack.at(-1).children.push({ ...top.source, children: top.children });
      continue;
    }
    const node = table[n];
    if (!node || seen.has(n) || Boolean(node.children) !== (kind === 'open')) return null;
    seen.add(n);
    if (kind === 'atom') top.children.push(node);
    else stack.push({ n, source: node, children: [] });
  }
  if (stack.length > 1 || seen.size !== table.length - 1) return null;
  if (at < text.length) root.children.push(text.slice(at));
  return root.children;
}

// ---------------------------------------------------------------------------
// Cleaning what an engine returns

const PUNCT = { '，': ', ', '。': '. ', '；': '; ', '：': ': ', '！': '! ', '？': '? ', '、': ', ', '（': ' (', '）': ') ', '【': ' [', '】': '] ', '「': '"', '」': '"', '『': '"', '』': '"', '《': '"', '》': '"', '　': ' ' };

function cleanText(text, mode, source) {
  let out = text.replace(/[，。；：！？、（）【】「」『』《》　]/g, (c) => PUNCT[c]);
  out = out.replace(/[ \t]{2,}/g, ' ').replace(/ +([,.;:!?)\]])(?=\s|$)/g, '$1').replace(/\( +/g, '(');
  if (mode === 'plain') return out;
  if (mode === 'image') return out.replace(/[[\]`*<>\\]/g, '').replace(/\s{2,}/g, ' ');
  // An engine must not bring in markup of its own.
  out = out.replace(/<(?=[a-zA-Z/!?])/g, '&lt;').replace(/`/g, "'").replace(/\]\(/g, '] (');
  if (!source.includes('*')) out = out.replace(/\*/g, '\\*');
  if (!source.includes('==')) out = out.replace(/=(?==)/g, '\\=');
  if (!source.includes('~')) out = out.replace(/~(?=~)/g, '\\~');
  if ((source.match(/\$/g) || []).length !== 1 || (out.match(/\$/g) || []).length > 1) out = out.replace(/\$(?=\S)/g, '\\$');
  if (mode === 'cell') out = out.replace(/\|/g, '\\|');
  if (mode === 'link') out = out.replace(/[[\]]/g, '');
  return out;
}

const EDGE_WORD = /[\p{L}\p{N}]/u;

/** Join nodes back into Markdown, with the spaces English and CommonMark need. */
function assemble(nodes, mode, source) {
  let out = '';
  let last = null;
  const add = (piece, node) => {
    if (!piece) return;
    if (out && !/\s$/.test(out) && !/^\s/.test(piece)) {
      const a = out.at(-1);
      const b = piece[0];
      const before = last && !isText(last) ? last : null;
      const after = isText(node) ? null : node;
      const wordBefore = EDGE_WORD.test(a) || (before && !['escape', 'literal', 'tag', 'comment'].includes(before.kind));
      const wordAfter = EDGE_WORD.test(b) || (after && !['escape', 'literal', 'tag', 'comment', 'note'].includes(after.kind));
      let gap = false;
      if (mode !== 'image' && (before || after)) {
        if (wordBefore && wordAfter) gap = true;
        else if (after?.kind === 'emphasis' && EDGE_WORD.test(a)) gap = true;
        else if (before?.kind === 'emphasis' && EDGE_WORD.test(b)) gap = true;
        else if (before?.kind === 'url' && !/^[.,;:!?)\]]/.test(piece)) gap = true;
        else if (before?.kind === 'url' && /^[.,;:!?][^\s]/.test(piece)) gap = true;
        else if (after && /[,;:!?]/.test(a) && after.kind !== 'note' && after.kind !== 'escape' && after.kind !== 'literal') gap = true;
        else if (after?.kind === 'url' && /[^\s(["'“‘]/.test(a)) gap = true;
        else if (before?.kind === 'math' && /[\w$]/.test(b)) gap = true;
      }
      if (gap) out += ' ';
    }
    if (node.kind === 'note' && isText(last)) out = out.replace(/ +$/, '');
    if (/ $/.test(out) || !out) piece = piece.replace(/^ +/, '');
    if (!piece) return;
    out += piece;
    last = node;
  };
  for (const node of nodes) {
    if (isText(node)) {
      let piece = cleanText(node, mode, source);
      if (last && !isText(last) && !['escape', 'literal'].includes(last.kind)) piece = piece.replace(/^ +(?=[,.;:!?)])/, '');
      add(piece, node);
    } else if (node.children) {
      const innerMode = node.kind === 'image' ? 'image' : mode === 'cell' ? 'cell' : node.kind === 'link' ? 'link' : mode;
      const inner = assemble(node.children, innerMode, source).trim();
      add(`${node.open}${inner}${node.close}`, node);
    } else add(node.atom, node);
  }
  return out;
}

/** Keep a translated line from turning into a list, heading, quote or rule. */
function guardStart(line) {
  return line
    .replace(/^(\d{1,9})([.)])(?=\s|$)/, '$1\\$2')
    .replace(/^([-+*])(?=\s|$)/, '\\$1')
    .replace(/^(#{1,6})(?=\s|$)/, '\\$1')
    .replace(/^>/, '\\>')
    .replace(/^([-=_*~]{3,}\s*)$/, '\\$1')
    .replace(/^(\[[^\]]+\]):/, '$1\\:');
}

/** Engines lowercase names such as DuckDB and Git. Put the author's spelling back. */
function keepNames(text, source) {
  const names = new Map();
  for (const [word] of source.matchAll(/[A-Za-z][A-Za-z0-9]*[A-Za-z0-9]/g)) {
    if (/[A-Z]/.test(word) && word.length > 2 && !names.has(word.toLowerCase())) names.set(word.toLowerCase(), word);
  }
  if (!names.size) return text;
  return text.replace(/[A-Za-z][A-Za-z0-9]*[A-Za-z0-9]/g, (word) => {
    const name = names.get(word.toLowerCase());
    if (!name || name === word) return word;
    // Ordinary capitalised words keep whatever case the sentence needs.
    return /[A-Z].*[A-Z]|[a-z][A-Z]/.test(name) || word === word.toLowerCase() ? name : word;
  });
}

const mapText = (nodes, fn) => nodes.map((n) => (isText(n) ? fn(n) : n.children ? { ...n, children: mapText(n.children, fn) } : n));

function capitalize(text) {
  return text.replace(/^((?:[*_~="“'(\[]|\*\*)*)([a-z])(?=[a-z'’-]*(?:[\s,.:;!?*_~="”')\]]|$))/, (all, lead, c) => lead + c.toUpperCase());
}

// ---------------------------------------------------------------------------
// Blocks

const fenceOpen = (line) => {
  const m = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
  if (!m || (m[1][0] === '`' && m[2].includes('`'))) return null;
  return { mark: m[1][0], size: m[1].length, indent: /^\s*/.exec(line)[0] };
};
const fenceClose = (line, fence) => new RegExp(`^\\s*\\${fence.mark}{${fence.size},}\\s*$`).test(line);
const quotePrefix = (line) => /^(?: {0,3}>[ \t]?)*/.exec(line)[0];
const isRule = (line) => /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(line);
const isTableSep = (line) => line.includes('-') && /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/.test(line) && line.includes('|');
const LIST = /^(\s*)([-*+]|\d{1,9}[.)])([ \t]+)(\[[ xX]\][ \t]+)?/;

function splitCells(line) {
  const cells = [];
  let cell = '';
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\') { cell += line.slice(i, i + 2); i++; continue; }
    if (line[i] === '|') { cells.push(cell); cell = ''; continue; }
    cell += line[i];
  }
  cells.push(cell);
  return cells;
}

/** Walk block structure once, reporting lines that hold verbatim content. */
function scan(lines) {
  const kinds = lines.map(() => 'prose');
  let open = '';
  let inList = false;
  let inNote = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const q = quotePrefix(line);
    const body = line.slice(q.length);
    const unq = (j) => (lines[j] ?? '').slice(q ? Math.min(quotePrefix(lines[j]).length, q.length) : 0);
    const take = (end, kind) => { for (let j = i; j <= end; j++) kinds[j] = kind; i = end; };

    const listLead = LIST.exec(body);
    const fenceBody = listLead ? body.slice(listLead[0].length) : body;
    const fence = fenceOpen(fenceBody);
    if (fence) {
      let j = i + 1;
      while (j < lines.length && !fenceClose(unq(j), fence)) j++;
      if (j >= lines.length) {
        if (!q && !listLead && fence.indent.length < 4) open = fence.mark.repeat(fence.size);
        take(lines.length - 1, 'code');
      } else take(j, 'code');
      continue;
    }
    const t = body.trim();
    if (t.startsWith('$$')) {
      const closeAt = t.indexOf('$$', 2);
      if (closeAt > 2 && closeAt === t.length - 2) { kinds[i] = 'math'; continue; }
      if (closeAt < 0) {
        let j = i + 1;
        while (j < lines.length && !unq(j).includes('$$')) j++;
        if (j < lines.length && /\$\$\s*$/.test(unq(j))) { take(j, 'math'); continue; }
      }
    }
    if (t.startsWith('\\[')) {
      let j = i;
      let joined = t;
      while (!joined.includes('\\]') && j + 1 < lines.length && unq(j + 1).trim()) joined += `\n${unq(++j).trim()}`;
      const m = /^\\\[([\s\S]+)\\\]$/.exec(joined);
      if (m && isLatex(m[1], 'block')) { take(j, 'math'); continue; }
    }
    if (t.startsWith('<!--')) {
      let j = i;
      while (j < lines.length && !lines[j].includes('-->', j === i ? line.indexOf('<!--') + 4 : 0)) j++;
      if (j >= lines.length) { if (!q) open = '-->'; take(lines.length - 1, 'comment'); continue; }
      const tail = lines[j].slice(lines[j].indexOf('-->') + 3);
      if (!tail.trim()) { take(j, 'comment'); continue; }
    }
    const raw = /^<(pre|script|style|textarea|svg|math)\b/i.exec(t);
    if (raw) {
      const end = new RegExp(`</${raw[1]}\\s*>`, 'i');
      let j = i;
      while (j < lines.length && !end.test(lines[j])) j++;
      if (j < lines.length) { take(j, 'code'); continue; }
    }
    if (!t) { inNote = false; continue; }
    if (/^ {0,3}\[\^[^\]\s]+\]:/.test(body)) { inNote = true; inList = false; continue; }
    if (listLead && !isRule(body)) { inList = true; continue; }
    if (/^(?: {4}|\t)/.test(body)) {
      if (!inList && !inNote && (i === 0 || !lines[i - 1].trim() || kinds[i - 1] === 'code')) kinds[i] = 'code';
      continue;
    }
    if (!/^\s/.test(body) && (i === 0 || !lines[i - 1].trim())) inList = false;
  }
  return { kinds, open };
}

/** Where an appended translation starts. */
export function splitTranslation(markdown) {
  const text = normalize(markdown);
  if (!/english-translation/i.test(text)) return { original: text, translation: '', at: -1 };
  const lines = text.split('\n');
  const { kinds } = scan(lines);
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    if (kinds[i] === 'comment' && MARK_LINE.test(lines[i]) && (i === 0 || kinds[i - 1] !== 'comment' || lines[i - 1].includes('-->'))) {
      return { original: text.slice(0, offset).replace(/\s+$/, ''), translation: text.slice(offset), at: offset };
    }
    offset += lines[i].length + 1;
  }
  return { original: text, translation: '', at: -1 };
}

/** Append the translation, replacing an earlier one. */
export function withTranslation(markdown, english) {
  const text = normalize(markdown);
  const { original, at } = splitTranslation(text);
  const base = (at >= 0 ? original : text).replace(/\s+$/, '');
  const lines = base.split('\n');
  const { kinds, open } = scan(lines);
  const paged = lines.some((line, i) => kinds[i] === 'comment' && PAGE_BREAK.test(line));
  const lastLine = lines.at(-1) || '';
  const parts = [base];
  if (open) parts[0] += `\n${open}`;
  parts.push(TRANSLATION_MARK);
  if (paged) parts.push('<!-- pagebreak -->');
  if (paged || open || !isRule(lastLine)) parts.push('---');
  parts.push(english.trim());
  return `${parts.join('\n\n')}\n`;
}

export function withoutTranslation(markdown) {
  const { original, at } = splitTranslation(markdown);
  return at >= 0 ? original : normalize(markdown);
}

/**
 * Describe an article as fixed text and translatable units.
 * Each line becomes a list of strings and unit objects.
 */
export function planArticle(markdown) {
  const source = normalize(markdown).replace(FRONT_MATTER, '').replace(/^\uFEFF/, '');
  const lines = source.split('\n');
  const { kinds } = scan(lines);
  const ctx = { labels: new Set(), notes: new Set() };
  lines.forEach((line, i) => {
    if (kinds[i] !== 'prose') return;
    const note = /^ {0,3}\[\^([^\]\s]+)\]:/.exec(line);
    if (note) ctx.notes.add(note[1]);
    else {
      const def = /^ {0,3}\[([^\]]+)\]:\s*\S/.exec(line);
      if (def) ctx.labels.add(labelKey(def[1]));
    }
  });

  const units = [];
  const headings = [];
  const out = [];
  const unit = (text, mode = 'line') => {
    const [, lead, core, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
    const nodes = parseInline(core, ctx);
    if (!needsWork(nodes)) return `${lead}${serialize(nodes)}${trail}`;
    const u = { nodes, mode, source: core };
    units.push(u);
    return [lead, u, trail];
  };
  const emit = (...parts) => out.push(parts.flat(Infinity));

  let table = false;
  let prevBlank = true;
  let inToc = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === TOC_OPEN && kinds[i] === 'comment') { inToc = true; continue; }
    if (inToc && line.trim() === TOC_CLOSE) { inToc = false; continue; }
    if (kinds[i] !== 'prose') { emit(line); table = false; prevBlank = true; continue; }

    const q = quotePrefix(line);
    let body = line.slice(q.length);
    if (!body.trim()) { emit(line); table = false; prevBlank = true; continue; }
    const wasBlank = prevBlank;
    prevBlank = false;
    let m;

    const next = (lines[i + 1] ?? '').slice(quotePrefix(lines[i + 1] ?? '').length);
    if (!table && body.includes('|') && isTableSep(next)) table = true;
    else if (table && !body.includes('|')) table = false;
    if (table) {
      if (isTableSep(body)) { emit(line); continue; }
      const row = { cells: [] };
      const parts = [q];
      splitCells(body).forEach((cell, c) => {
        if (c) parts.push('|');
        const u = unit(cell, 'cell');
        if (Array.isArray(u)) { u[1].row = row; row.cells.push(u[1]); }
        parts.push(u);
      });
      emit(parts);
      continue;
    }

    if (q && (m = /^(\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\])[ \t]*(.*)$/i.exec(body))) {
      emit(q, m[1], ' ', m[3].trim() ? unit(m[3], 'heading') : CALLOUTS[m[2].toUpperCase()]);
      continue;
    }
    if ((m = /^( {0,3}#{1,6}[ \t]+)(.*?)((?:[ \t]+#+)?[ \t]*)$/.exec(body))) {
      const u = unit(m[2], 'heading');
      headings.push({ source: m[2], unit: Array.isArray(u) ? u[1] : null });
      emit(q, m[1], u, m[3]);
      continue;
    }
    if ((m = /^( {0,3})\[\^([^\]\s]+)\]:([ \t]*)(.*)$/.exec(body))) {
      emit(q, `${m[1]}[^${m[2]}-en]:${m[3] || ' '}`, unit(m[4]));
      continue;
    }
    if (/^ {0,3}\[[^\]]+\]:\s*\S/.test(body)) { emit(line); continue; }
    if (isRule(body) || /^ {0,3}=+\s*$/.test(body)) { emit(line); continue; }

    let prefix = q;
    let listed = false;
    while ((m = LIST.exec(body))) {
      prefix += m[0];
      body = body.slice(m[0].length);
      listed = true;
      const inner = quotePrefix(body);
      prefix += inner;
      body = body.slice(inner.length);
    }
    if (!listed && wasBlank && /^ {0,3}(?:=+|-+)\s*$/.test(next) && kinds[i + 1] === 'prose') {
      const u = unit(body, 'heading');
      headings.push({ source: body.trim(), unit: Array.isArray(u) ? u[1] : null });
      emit(prefix, u);
      continue;
    }
    const hard = /(?<!\\)\\$/.test(body) ? '\\' : '';
    if (hard) body = body.slice(0, -1);
    emit(prefix, unit(body), hard);
  }

  return {
    units,
    headings,
    language: sourceLanguage(units.map((u) => plainOf(u.nodes)).join('')),
    chars: units.reduce((sum, u) => sum + plainOf(u.nodes).trim().length, 0),
    render() {
      let text = out.map((parts) => parts.map((p) => (isText(p) ? p : p.result)).join('')).join('\n');
      text = retargetAnchors(text, headings);
      return text.trim();
    },
  };
}

const headingText = (text) => text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[\^[^\]]+\]/g, '').replace(/<[^>]+>/g, '').replace(/[*`~]|==/g, '').trim();
const slug = (text) => headingText(text).toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s+/g, '-');

/** Point #anchors in the translation at the translated headings. */
function retargetAnchors(text, headings) {
  if (!headings.some((h) => h.unit) || !text.includes('](#')) return text;
  const names = headings.map((h) => headingText(h.source));
  const lines = text.split('\n');
  const { kinds } = scan(lines);
  return lines.map((line, i) => (kinds[i] !== 'prose' ? line : line.replace(/(`+)[\s\S]*?\1|(?<!!)\[[^\]]*\]\(#([^)\s]+)\)/g, (all, ticks, frag) => {
    if (ticks) return all;
    let decoded = frag;
    try { decoded = decodeURIComponent(frag); } catch { /* keep as written */ }
    const index = findHeading(decoded, names);
    const target = headings[index]?.unit;
    const to = target && slug(target.result);
    return to ? all.replace(`(#${frag})`, `(#${to})`) : all;
  }))).join('\n');
}

// ---------------------------------------------------------------------------
// LinkedIn caption: plain text

export function splitCaption(caption) {
  const text = normalize(caption);
  const m = new RegExp(`(?:^|\\n)${CAPTION_MARK}[ \\t]*(?:\\n|$)`).exec(text);
  return m ? { original: text.slice(0, m.index).replace(/\s+$/, ''), at: m.index } : { original: text, at: -1 };
}

export const withCaption = (caption, english) => `${splitCaption(caption).original.replace(/\s+$/, '')}\n\n${CAPTION_MARK}\n\n${english.trim()}`;
export const withoutCaption = (caption) => splitCaption(caption).original;

function parsePlain(text) {
  const nodes = [];
  const re = new RegExp(`(?:https?:\\/\\/|www\\.)${URL_BODY}+|[A-Za-z0-9][\\w.+-]*@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)+|[#＃][\\p{L}\\p{N}_]+#?|\\{\\s*\\/?\\s*\\d+\\s*\\}|<\\/?[a-zA-Z][^>]*>`, 'giu');
  let at = 0;
  for (const m of text.matchAll(re)) {
    let raw = m[0];
    if (m.index > at) nodes.push(text.slice(at, m.index));
    if (/^(?:https?|www)/i.test(raw)) {
      raw = trimUrl(raw);
      nodes.push(atom(raw, 'url'));
    } else if (/^[#＃]/.test(raw) && hasChinese(raw)) {
      nodes.push({ open: '#', close: '', children: [raw.replace(/^[#＃]|#$/g, '')], kind: 'hashtag', raw });
    } else nodes.push(atom(raw, /^[#＃]/.test(raw) ? 'hashtag' : 'literal'));
    at = m.index + raw.length;
    re.lastIndex = at;
  }
  if (at < text.length) nodes.push(text.slice(at));
  return nodes;
}

export function planCaption(caption) {
  const units = [];
  const lines = normalize(caption).split('\n').map((line) => {
    const [, lead, core] = /^(\s*(?:(?:[-*•·▪✅👉]|\d{1,2}[.)、])\s*)?)([\s\S]*?)\s*$/u.exec(line);
    const nodes = parsePlain(core);
    if (!needsWork(nodes)) return [line];
    const u = { nodes, mode: 'plain', source: core };
    units.push(u);
    return [lead.replace('、', '. ').replace(/ {2}$/, ' '), u];
  });
  return {
    units,
    language: sourceLanguage(caption),
    chars: units.reduce((sum, u) => sum + plainOf(u.nodes).trim().length, 0),
    render: () => lines.map((parts) => parts.map((p) => (isText(p) ? p : p.result)).join('')).join('\n').trim(),
  };
}

// ---------------------------------------------------------------------------
// Running a plan through an engine

const sizeOf = (nodes) => nodes.reduce((sum, n) => sum + (isText(n) ? n.length : n.children ? sizeOf(n.children) + 16 : 12), 0);

/** Cut a long line at sentence ends, never inside a span. */
export function chunkNodes(nodes, limit) {
  if (sizeOf(nodes) <= limit) return [nodes];
  const pieces = [];
  for (const node of nodes) {
    if (!isText(node)) {
      // A span longer than one request is repeated over its parts.
      if (node.children && sizeOf([node]) > limit) {
        chunkNodes(node.children, limit - 24).forEach((children, i) => {
          if (i) pieces.push(' ');
          pieces.push({ ...node, children });
        });
      } else pieces.push(node);
      continue;
    }
    for (let part of node.match(/[^。！？；!?;]*(?:[。！？；!?;]+[”’」』）)]*|$)/g) || []) {
      while (part.length > limit) {
        const head = part.slice(0, limit);
        let cut = Math.max(head.lastIndexOf('，'), head.lastIndexOf('、'), head.lastIndexOf(','), head.lastIndexOf(' '));
        cut = cut > limit / 3 ? cut + 1 : limit;
        pieces.push(part.slice(0, cut));
        part = part.slice(cut);
      }
      if (part) pieces.push(part);
    }
  }
  const chunks = [];
  let current = [];
  let size = 0;
  for (const piece of pieces) {
    const s = sizeOf([piece]);
    if (size && size + s > limit) { chunks.push(current); current = []; size = 0; }
    if (isText(piece) && isText(current.at(-1))) current[current.length - 1] += piece;
    else current.push(piece);
    size += s;
  }
  if (current.length) chunks.push(current);
  return chunks;
}

/** Keep a wrapper around the whole line, and fixed items at its ends, away from the engine. */
function peel(nodes) {
  const wraps = [];
  let list = nodes;
  while (list.length === 1 && list[0].children) { wraps.push(list[0]); list = list[0].children; }
  const fixed = (n) => !isText(n) && !n.children;
  let start = 0;
  let end = list.length;
  const gap = (n) => fixed(n) || (isText(n) && !n.trim());
  while (start < end && gap(list[start])) start++;
  while (end > start && gap(list[end - 1])) end--;
  return { wraps, head: list.slice(0, start), core: list.slice(start, end), tail: list.slice(end) };
}

const oneLine = (text) => String(text ?? '').replace(/\s*[\r\n]+\s*/g, ' ').trim();

/** An engine that hands the Chinese back has not translated. */
function untranslated(source, result) {
  const before = hanCount(source);
  if (!before || hanCount(result) < Math.max(1, before * 0.6)) return false;
  const words = result.replace(/<\s*\/?\s*(?:code|a)\b[^>]*>/gi, ' ').match(/[A-Za-z]{2,}/g) || [];
  return !words.some((w) => !source.includes(w));
}

export class TranslationError extends Error {
  constructor(message, { retry = false, code = '' } = {}) {
    super(message);
    this.name = 'TranslationError';
    this.retry = retry;
    this.code = code;
  }
}

export const abortError = () => Object.assign(new Error('cancelled'), { name: 'AbortError' });
export const checkAbort = (signal) => { if (signal?.aborted) throw abortError(); };

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(abortError()); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, ms);
    signal?.addEventListener('abort', stop, { once: true });
  });
}

async function withRetry(run, signal, delays) {
  for (let attempt = 0; ; attempt++) {
    checkAbort(signal);
    try {
      return await run();
    } catch (error) {
      checkAbort(signal);
      if (!error?.retry || attempt >= delays.length) throw error;
      await wait(delays[attempt], signal);
    }
  }
}

async function pool(items, width, run) {
  let next = 0;
  let failed = null;
  const worker = async () => {
    while (!failed && next < items.length) {
      const item = items[next++];
      try { await run(item); } catch (error) { failed ??= error; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, worker));
  if (failed) throw failed;
}

function batches(texts, { batchChars = 0, batchItems = 1 }) {
  const out = [];
  let current = [];
  let size = 0;
  for (const text of texts) {
    if (current.length && (current.length >= batchItems || size + text.length > batchChars)) { out.push(current); current = []; size = 0; }
    current.push(text);
    size += text.length;
  }
  if (current.length) out.push(current);
  return out;
}

function hashtags(nodes) {
  return nodes.map((node) => {
    if (isText(node) || !node.children) return node;
    if (node.kind !== 'hashtag') return { ...node, children: hashtags(node.children) };
    const words = plainOf(node.children).match(/[\p{L}\p{N}_]+/gu) || [];
    return atom(words.length ? `#${words.map((w) => w[0].toUpperCase() + w.slice(1)).join('')}` : node.raw, 'hashtag');
  });
}

/**
 * Fill in `result` on every unit of the plans.
 * engine: { placeholders, limit, batchChars, batchItems, concurrency, machine,
 *           translate(texts, signal) -> (string|null)[] }
 * `cache` keeps finished text, so a retry after a failure resumes.
 */
export async function runPlans(plans, engine, { signal, onProgress, cache = new Map(), delays = [800, 2500] } = {}) {
  const style = PLACEHOLDERS[engine.placeholders || 'brace'];
  const units = plans.flatMap((plan) => plan.units);
  const jobs = [];
  const known = (nodes) => (engine.machine && nodes.length === 1 && isText(nodes[0]) ? glossary(nodes[0]) : undefined);

  for (const u of units) {
    u.peeled = peel(u.nodes);
    u.jobs = chunkNodes(u.peeled.core, engine.limit).map((nodes) => {
      const job = { nodes, ...encode(nodes, style) };
      job.text = job.text.trim();
      if (!needsWork(nodes)) job.done = nodes;
      else if (known(nodes)) job.done = [known(nodes)];
      jobs.push(job);
      return job;
    });
  }

  const accept = (job, text) => {
    const line = oneLine(text);
    if (!line || untranslated(job.text, line)) return false;
    const nodes = decode(line, job.table, style);
    if (!nodes) return false;
    job.done = nodes;
    return true;
  };

  // Short table cells read better together.
  const groups = [];
  const grouped = new Set();
  if (engine.machine) {
    for (const row of new Set(units.map((u) => u.row).filter(Boolean))) {
      if (row.cells.some((u) => u.jobs.length > 1)) continue;
      const members = row.cells.map((u) => u.jobs[0]).filter((j) => !j.done);
      const text = members.map((j) => j.text).join(' | ');
      if (members.length < 2 || text.length > engine.limit) continue;
      members.forEach((j) => grouped.add(j));
      groups.push({ text, members });
    }
  }
  for (const job of jobs) if (!job.done && !grouped.has(job)) groups.push({ text: job.text, members: [job] });

  const total = groups.reduce((sum, g) => sum + g.text.length, 0) || 1;
  let finished = 0;
  const step = (n) => { finished += n; onProgress?.(Math.min(0.99, finished / total)); };

  const fetchAll = async (texts, progress) => {
    const weight = new Map();
    for (const t of texts) weight.set(t, (weight.get(t) || 0) + t.length);
    const todo = [...weight.keys()].filter((t) => !cache.has(t));
    if (progress) for (const [t, w] of weight) if (cache.has(t)) step(w);
    await pool(batches(todo, engine), engine.concurrency || 1, async (batch) => {
      const results = await withRetry(() => engine.translate(batch, signal), signal, delays);
      checkAbort(signal);
      batch.forEach((t, i) => {
        const r = oneLine(results?.[i]);
        if (r && !untranslated(t, r)) cache.set(t, r);
        if (progress) step(weight.get(t));
      });
    });
  };

  onProgress?.(0);
  await fetchAll(groups.map((g) => g.text), true);

  const retry = [];
  for (const g of groups) {
    const text = cache.get(g.text);
    if (g.members.length === 1) {
      if (text) accept(g.members[0], text);
      continue;
    }
    const parts = text ? text.split(/\s*[|｜]\s*/) : [];
    g.members.forEach((j, i) => {
      if (parts.length !== g.members.length || !accept(j, parts[i])) retry.push(j);
    });
  }
  if (retry.length) {
    await fetchAll(retry.map((j) => j.text), false);
    for (const j of retry) if (cache.has(j.text)) accept(j, cache.get(j.text));
  }

  // Try once more with the other kind of placeholder.
  const other = style === PLACEHOLDERS.html ? PLACEHOLDERS.brace : PLACEHOLDERS.html;
  const again = jobs.filter((j) => !j.done && j.table.length > 1 && cache.has(j.text))
    .map((job) => ({ job, ...encode(job.nodes, other) }));
  if (again.length) {
    await fetchAll(again.map((a) => a.text.trim()), false);
    for (const a of again) {
      const text = cache.get(a.text.trim());
      if (text) a.job.done = decode(text, a.table, other) || undefined;
    }
  }

  // Placeholders were lost: translate the pieces between them one by one.
  const broken = jobs.filter((j) => !j.done);
  let fallbacks = 0;
  if (broken.length) {
    const pieces = [];
    const collect = (nodes) => nodes.forEach((n) => {
      if (isText(n)) { if (hasChinese(n) && !known([n])) pieces.push(n.trim()); } else if (n.children) collect(n.children);
    });
    broken.forEach((j) => collect(j.nodes));
    await fetchAll(pieces, false);
    const fill = (nodes) => nodes.map((n) => {
      if (!isText(n)) return n.children ? { ...n, children: fill(n.children) } : n;
      if (!hasChinese(n)) return n;
      const r = known([n]) || cache.get(n.trim());
      if (!r) throw new TranslationError(`有一段没有得到英文译文（「${n.trim().slice(0, 16)}」），请重试或换一种翻译方式`, { code: 'empty' });
      return ` ${r} `;
    });
    for (const j of broken) {
      j.done = fill(j.nodes);
      if (j.table.length > 1) fallbacks++;
    }
  }
  checkAbort(signal);

  for (const u of units) {
    const { wraps, head, tail } = u.peeled;
    let nodes = [...head];
    u.jobs.forEach((j, i) => { if (i) nodes.push(' '); nodes.push(...j.done); });
    nodes.push(...tail);
    for (const w of [...wraps].reverse()) nodes = [{ ...w, children: nodes }];
    if (engine.machine) {
      const names = plainOf(u.nodes);
      nodes = mapText(nodes, (t) => keepNames(t, names));
    }
    let text = assemble(hashtags(nodes), u.mode, u.source).trim();
    if (engine.machine) text = capitalize(text);
    if (u.mode === 'line') text = guardStart(text);
    else if (u.mode === 'heading' && !/[。.]$/.test(u.source)) text = text.replace(/([a-z]{3})\.$/, '$1');
    u.result = text;
  }
  onProgress?.(1);
  return { fallbacks, units: units.length };
}
