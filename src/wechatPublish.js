/**
 * DOM changes applied to the article clone that is copied to the official
 * account editor. They target what mobile WeChat readers can do with links and
 * code. Kept free of app state so they can run in tests.
 */

import { componentStyleValue, resolveComponentFontCss } from './themes.js';
import { readableBehind } from './articleContrast.js';
import { formatNoteNumber, isExternalLink, noteMarkScale, renderLinkReferences, resolveNoteColor } from './wechatRenderer.js';

const LINE_NUMBER = '[data-code-line-number]';
const ASCII_TABLE = '[data-code-ascii-table]';

export function useWeChatCodeSnippets(article) {
  const document = article.ownerDocument;
  for (const card of article.querySelectorAll('.wechat-code-card')) {
    const copyButton = card.querySelector('.code-copy-btn');
    if (!copyButton) continue;

    const rawCode = decodeURIComponent(copyButton.dataset.rawCode);
    const label = copyButton.dataset.codeLanguage || '';
    const language = /^[a-z][a-z\d-]*$/.test(label) ? label : 'text';
    const snippet = document.createElement('section');
    snippet.className = 'code-snippet__js code-snippet__fix';
    snippet.dataset.lang = language;
    const pre = document.createElement('pre');
    pre.className = 'code-snippet__js code-snippet code-snippet_nowrap';
    pre.dataset.lang = language;
    pre.style.cssText = 'white-space: pre; overflow-x: auto; padding: 12px; background-color: #F6F8FA; color: #24292F; font-size: 13px; line-height: 1.6;';
    // WeChat treats adjacent code elements as separate rows and merges rows
    // when there are text nodes containing newlines between them.
    for (const line of rawCode.split('\n')) {
      const code = document.createElement('code');
      const text = document.createElement('span');
      text.setAttribute('leaf', '');
      text.textContent = line.replace(/^ +/, (indent) => '\u00A0'.repeat(indent.length)) || '\u00A0';
      code.append(text);
      pre.append(code);
    }
    snippet.append(pre);
    card.replaceWith(snippet);
  }
}

function textNodesIn(root) {
  const walker = root.ownerDocument.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  return nodes;
}

function replaceNewlinesWithBreaks(textNode) {
  const lines = textNode.nodeValue.split('\n');
  if (lines.length === 1) return;
  const document = textNode.ownerDocument;
  const fragment = document.createDocumentFragment();
  lines.forEach((line, index) => {
    if (index) fragment.append(document.createElement('br'));
    if (line) fragment.append(document.createTextNode(line));
  });
  textNode.replaceWith(fragment);
}

// Keep same-color phrases such as PARTITION BY in one run.
function joinSameStyleTokens(code) {
  for (const node of textNodesIn(code)) {
    const left = node.previousSibling;
    const right = node.nextSibling;
    if (!/^[ \t]+$/.test(node.nodeValue) || left?.nodeName !== 'SPAN' || right?.nodeName !== 'SPAN') continue;
    if (left.matches(LINE_NUMBER) || right.matches(LINE_NUMBER)) continue;
    if (left.getAttribute('style') !== right.getAttribute('style')) continue;
    left.append(node, ...right.childNodes);
    right.remove();
  }
}

// The WeChat editor is reported to drop runs that contain only spaces
// (doocs/md#894), which would remove the indentation in front of a highlighted
// token. Move such runs into the neighboring text on the same line.
function attachLooseWhitespace(code) {
  const walker = code.ownerDocument.createTreeWalker(code, 5 /* SHOW_ELEMENT | SHOW_TEXT */);
  const lines = [[]];
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.nodeName === 'BR') lines.push([]);
    else if (node.nodeType === 3 && !node.parentElement.closest(LINE_NUMBER)) lines.at(-1).push(node);
  }
  for (const line of lines) {
    line.forEach((node, index) => {
      if (!/^[ \t]+$/.test(node.nodeValue)) return;
      const next = line[index + 1];
      const previous = line[index - 1];
      if (next) next.nodeValue = node.nodeValue + next.nodeValue;
      else if (previous) previous.nodeValue += node.nodeValue;
      else return;
      const parent = node.parentElement;
      node.remove();
      if (parent !== code && !parent.childNodes.length) parent.remove();
    });
  }
}

// iOS needs the prefix, and Chrome drops it when it is set through element.style.
function setUserSelect(element, value) {
  const style = (element.getAttribute('style') || '').replace(/;?\s*$/, '');
  element.setAttribute('style', `${style}; -webkit-user-select: ${value}; user-select: ${value};`);
}

export function prepareCodeCards(article) {
  for (const card of article.querySelectorAll('.wechat-code-card')) {
    const header = card.querySelector('.code-window-header');
    if (header && !header.querySelector('.code-window-dots, .code-language')) header.remove();

    const pre = card.querySelector('pre');
    const code = pre?.querySelector('code');
    if (!code) continue;
    pre.setAttribute('data-ignore-width', '');
    setUserSelect(pre, 'text');

    if (code.querySelector(ASCII_TABLE) || card.hasAttribute('data-code-diagram')) {
      // Text drawings are for reading, so alignment wins over exact copies.
      for (const node of textNodesIn(code)) {
        if (node.parentElement.closest(ASCII_TABLE)) continue;
        node.nodeValue = node.nodeValue
          .replace(/\t/g, '    ')
          .replace(/^ +| {2,}/gm, (spaces) => '\u00A0'.repeat(spaces.length));
        replaceNewlinesWithBreaks(node);
      }
      continue;
    }

    // Readers copy this text, so it keeps the original spaces and tabs.
    setUserSelect(code, 'all');
    joinSameStyleTokens(code);
    textNodesIn(code).forEach(replaceNewlinesWithBreaks);
    code.normalize();
    attachLooseWhitespace(code);
  }
}

/**
 * The WeChat editor breaks lists inside list items, so they become siblings of
 * the item. Content after a nested list keeps its place in an unmarked item.
 */
export function flattenNestedLists(article) {
  for (const item of article.querySelectorAll('li')) {
    const nodes = [...item.childNodes];
    const first = nodes.findIndex((node) => /^[UO]L$/.test(node.nodeName));
    if (first === -1) continue;
    let position = item;
    let rest = null;
    for (const node of nodes.slice(first)) {
      if (/^[UO]L$/.test(node.nodeName)) {
        position.after(node);
        position = node;
        rest = null;
      } else if (rest) {
        rest.append(node);
      } else if (node.nodeType === 1 || node.nodeValue.trim()) {
        rest = item.cloneNode(false);
        rest.style.listStyleType = 'none';
        rest.append(node);
        position.after(rest);
        position = rest;
        // The unmarked item is counted too, so the next number is set explicitly.
        const list = item.parentElement;
        const next = [...list.children].slice([...list.children].indexOf(rest) + 1).find((child) => child.nodeName === 'LI');
        if (list.nodeName === 'OL' && next) next.dataset.follows = '';
      }
    }
  }
  for (const list of article.querySelectorAll('ol')) {
    let number = Number(list.getAttribute('start') || 1);
    for (const item of list.children) {
      if (item.nodeName !== 'LI' || item.style.listStyleType === 'none') continue;
      if (item.hasAttribute('data-follows')) item.setAttribute('value', String(number));
      item.removeAttribute('data-follows');
      number += 1;
    }
  }
}

/** Images the official account editor cannot fetch from the public web. */
export function countPrivateImages(article) {
  return [...article.querySelectorAll('img')].filter((image) => {
    const source = (image.getAttribute('src') || '').replace(/^\/\//, 'https://');
    if (!/^https?:\/\//i.test(source)) return true;
    try {
      return /^(?:localhost|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|\[::1\])/.test(new URL(source).hostname);
    } catch {
      return true;
    }
  }).length;
}

/**
 * Number external links and list their full addresses at the end, because most
 * accounts cannot publish links that open outside WeChat.
 */
function articleNodes(article) {
  const nodes = [];
  const walk = (node) => {
    nodes.push(node);
    for (const child of node.children || []) walk(child);
  };
  walk(article);
  return nodes;
}

const afterEnglishStart = (article, node) => {
  const nodes = articleNodes(article);
  const start = nodes.findIndex((item) => item.hasAttribute?.('data-english-start'));
  return start >= 0 && nodes.indexOf(node) > start;
};

function collectLinkReferences(article, links, style, mark) {
  const references = new Map();
  for (const link of links) {
    const url = link.getAttribute('href');
    if (!isExternalLink(url) || link.textContent.trim() === url) continue;

    if (!references.has(url)) {
      const title = link.textContent.trim() || link.querySelector('img')?.getAttribute('alt') || '';
      references.set(url, { number: references.size + 1, title, url });
    }
    const marker = article.ownerDocument.createElement('sup');
    const accent = style.primaryColor && !link.closest('[data-filled]') ? ` color: ${readableBehind(resolveNoteColor(style), link.parentElement)};` : '';
    marker.style.cssText = `font-size: ${Number((0.75 * noteMarkScale(style)).toFixed(2))}em; line-height: 1; font-weight: 600; margin-left: 2px; white-space: nowrap;${accent}`;
    marker.textContent = formatNoteNumber(references.get(url).number, mark);
    link.after(marker);
  }
  return [...references.values()];
}

export function appendExternalLinkReferences(article, style = {}) {
  const mark = componentStyleValue(style, 'footnoteMark');
  const listStyle = componentStyleValue(style, 'footnoteList');
  const start = article.querySelector('[data-english-start]');
  const links = [...article.querySelectorAll('a[href]')];
  const chineseLinks = start ? links.filter((link) => !afterEnglishStart(article, link)) : links;
  const englishLinks = start ? links.filter((link) => afterEnglishStart(article, link)) : [];
  const chinese = collectLinkReferences(article, chineseLinks, style, mark);
  const english = collectLinkReferences(article, englishLinks, style, mark);
  if (!chinese.length && !english.length) return null;
  const themed = style.primaryColor
    ? { accent: resolveNoteColor(style), fontCss: resolveComponentFontCss('caption', style) }
    : {};
  const options = {
    ...themed, listStyle, mark, size: componentStyleValue(style, 'footnoteSize'),
    hint: componentStyleValue(style, 'footnoteHint') === 'show',
  };
  if (chinese.length) {
    const html = renderLinkReferences(chinese, start ? { ...options, lang: 'zh' } : options);
    if (start) start.insertAdjacentHTML('beforebegin', html);
    else article.insertAdjacentHTML('beforeend', html);
  }
  if (english.length) {
    article.insertAdjacentHTML('beforeend', renderLinkReferences(english, {
      ...options, title: 'References', hintText: 'Press and hold the address to copy it, then open it in a browser.', lang: 'en',
    }));
  }
  return article.querySelector('.article-footnotes');
}

/** Browsers can open links that WeChat cannot, so a web page gets them back. */
export function restoreExternalLinks(article) {
  const document = article.ownerDocument;
  const link = (element, url) => {
    const anchor = document.createElement('a');
    anchor.setAttribute('href', url);
    anchor.setAttribute('style', `text-decoration: none; ${element.getAttribute('style') || ''}`);
    anchor.append(...element.childNodes);
    return anchor;
  };
  const addresses = [...article.querySelectorAll('.article-footnotes p')].filter((block) => isExternalLink(block.textContent));
  const urlsOf = (section) => [...(section?.querySelectorAll('p') || [])]
    .filter((block) => isExternalLink(block.textContent))
    .map((block) => block.textContent);
  const fallbackUrls = addresses.map((block) => block.textContent);
  const chineseSection = article.querySelector('.article-footnotes[data-article-lang="zh"]')
    || [...article.querySelectorAll('.article-footnotes')].find((section) => !afterEnglishStart(article, section));
  const englishSection = article.querySelector('.article-footnotes[data-article-lang="en"]')
    || [...article.querySelectorAll('.article-footnotes')].find((section) => afterEnglishStart(article, section));
  const chineseUrls = urlsOf(chineseSection);
  const englishUrls = urlsOf(englishSection);
  for (const note of article.querySelectorAll('[data-link-note]')) {
    const written = note.textContent.trim();
    const urls = afterEnglishStart(article, note) && englishUrls.length ? englishUrls : (chineseUrls.length ? chineseUrls : fallbackUrls);
    const url = urls[note.getAttribute('data-link-note') - 1]
      ?? (/^https?:\/\//i.test(written) ? written : `http://${written.replace(/^\/\//, '')}`);
    note.replaceWith(link(note, url));
  }
  for (const block of addresses) {
    const anchor = link(block, block.textContent);
    anchor.setAttribute('style', 'color: inherit;');
    block.append(anchor);
  }
}
