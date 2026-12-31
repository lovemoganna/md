/**
 * Imported drafts and style files can contain arbitrary HTML and CSS. Both are
 * limited to the article, so they cannot run scripts or restyle the editor.
 */

import createDOMPurify from 'dompurify';

const purifier = createDOMPurify(window);
const purifyOptions = {
  RETURN_DOM_FRAGMENT: true,
  // Otherwise a leading <style> lands in the head and goes unreported.
  FORCE_BODY: true,
  // Animations and account cards are common in official account layouts.
  ADD_TAGS: ['iframe', 'animate', 'set'],
  ADD_ATTR: ['from', 'to', 'allowfullscreen', 'frameborder', 'scrolling'],
  CUSTOM_ELEMENT_HANDLING: { tagNameCheck: /^mp-/, attributeNameCheck: /^(?!on)[\w-]+$/i },
  ALLOWED_URI_REGEXP: /^(?:(?:https?|ftps?|mailto|tel|sms|weixin):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i,
  FORBID_TAGS: ['style', 'form', 'input', 'textarea', 'select', 'option', 'dialog'],
  FORBID_ATTR: ['autofocus', 'autoplay', 'popover', 'popovertarget', 'popovertargetaction', 'contenteditable', 'accesskey'],
};
const videoFrame = /^(?:https:)?\/\/v\.qq\.com\//;

let articleContainer = null;

purifier.addHook('uponSanitizeElement', (node, { tagName }) => {
  const frameSources = ['src', 'data-src'].filter((name) => node.nodeType === 1 && node.hasAttribute(name));
  const unsafeFrame = tagName === 'iframe'
    && !(frameSources.length && frameSources.every((name) => videoFrame.test(node.getAttribute(name))));
  // An animation can write a script address into a link after the check.
  const unsafeAnimation = (tagName === 'animate' || tagName === 'set')
    && /href|^on|style/i.test(node.getAttribute('attributeName') || '');
  if (unsafeFrame || unsafeAnimation) {
    purifier.removed.push({ element: node });
    node.remove();
  }
});

let keepAnchors = false;
const ANCHOR = 'data-slide-target';

purifier.addHook('beforeSanitizeAttributes', (node) => {
  if (!keepAnchors || !node.hasAttribute) return;
  // The sanitizer drops ids such as "title" or "target". Slides still jump to them.
  const id = node.getAttribute('id') || (node.localName === 'a' && node.getAttribute('name'));
  if (id) node.setAttribute(ANCHOR, id);
});

purifier.addHook('afterSanitizeAttributes', (node) => {
  // An id that repeats one of the editor's own would break its controls.
  const existing = node.id && document.getElementById(node.id);
  if (existing && !articleContainer?.contains(existing)) node.removeAttribute('id');
});

/**
 * Returns the article and the names of elements that had to be left out.
 * `anchors` remembers every id in `data-slide-target`, for the slideshow only.
 */
export function sanitizeArticle({ openTag, content }, container, { anchors = false } = {}) {
  articleContainer = container;
  const article = purifier.sanitize(`${openTag}</section>`, purifyOptions);
  // Parsed on its own, so a stray closing tag cannot end the article early.
  keepAnchors = anchors;
  try {
    article.firstElementChild.append(purifier.sanitize(content, purifyOptions));
  } finally {
    keepAnchors = false;
  }
  const removed = purifier.removed
    .map(({ element }) => (element?.nodeType === 1 ? element.nodeName.toLowerCase() : ''))
    // FORCE_BODY adds a <remove> marker of its own.
    .filter((name) => name && name !== 'remove');
  return { article, removed: [...new Set(removed)] };
}

const PREVIEW = '.wechat-preview-content';
// Ancestors of the article that authors may have written in front of a selector.
const pagePrefix = /(^|[{},;]|\*\/)(\s*)(?:(?::root|html|body|#app-shell|#wechat-preview-content|\.wechat-canvas-card|\.wechat-preview-content)(?=[\s>,{])\s*(?:>\s*)?)+/g;
let lastCss = '';
let lastScopedCss = '';

function parseRules(css) {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  return [...sheet.cssRules];
}

export function scopeCustomCss(css) {
  const source = css || '';
  if (!source.trim()) return '';
  if (source === lastCss) return lastScopedCss;

  const scoped = typeof CSSScopeRule !== 'undefined';
  if (!scoped && !CSS.supports('selector(&)')) return source;
  const page = scoped ? ':scope' : '&';
  const wrap = (rules) => `${scoped ? `@scope (${PREVIEW})` : PREVIEW} {\n${rules}\n}`;
  const adapted = source.replace(pagePrefix, `$1$2${page} `);
  // A stray closing brace would end the wrapper early. Only then fall back to
  // the browser's own rewrite, which loses shorthands that use variables.
  const contained = parseRules(wrap(adapted)).length === 1;
  lastCss = source;
  lastScopedCss = wrap(contained ? adapted : parseRules(adapted).map((rule) => rule.cssText).join('\n'));
  return lastScopedCss;
}

/** The same custom CSS, applied to the pages that are previewed and exported. */
export function scopePageCss(css) {
  const scoped = scopeCustomCss(css);
  if (!scoped) return '';
  const rules = scoped.replace(/#wechat-article-root(?![\w-])/g, ':is(#wechat-article-root, .article-page-body)');
  if (rules.startsWith(`@scope (${PREVIEW})`)) return rules.replace(PREVIEW, '.article-page');
  if (rules.startsWith(`${PREVIEW} {`)) return rules.replace(PREVIEW, '.article-page');
  return rules;
}
