/**
 * Publish title, digest and LinkedIn caption sit outside the article body.
 * WeChat and LinkedIn both ask for a title that is not the same thing as a
 * heading in the layout. WeChat also has a digest that is not body copy, and
 * a LinkedIn image-text post has a caption that is not the article itself.
 */

export const WECHAT_TITLE_LIMIT = 64;
export const WECHAT_DIGEST_LIMIT = 120;
export const LINKEDIN_TITLE_LIMIT = 150;
export const LINKEDIN_CAPTION_LIMIT = 3000;

export function charCount(text) {
  return Array.from(text || '').length;
}

function collapseSpace(text) {
  return (text || '').replace(/\s+/g, ' ').trim();
}

export function derivedTitle(toc, fallback = '未命名文稿') {
  const heading = toc?.find((item) => item.depth === 1) || toc?.[0];
  const text = collapseSpace(heading?.text);
  return text || fallback || '未命名文稿';
}

export function stripMarkdown(markdown) {
  let text = markdown || '';
  text = text.replace(/^\uFEFF?---[\s\S]*?\n(?:---|\.\.\.)\s*/, '');
  text = text.replace(/```[\s\S]*?```/g, ' ');
  text = text.replace(/\$\$[\s\S]*?\$\$/g, ' ');
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  text = text.replace(/^#{1,6}\s+/gm, '');
  text = text.replace(/[*_~`>#+\-[\]()]/g, '');
  return collapseSpace(text);
}

export function derivedDigest(markdown, title) {
  // An appended English translation is not part of the summary.
  let text = stripMarkdown((markdown || '').replace(/\n+<!-- english-translation -->[\s\S]*$/, ''));
  const heading = collapseSpace(title);
  if (heading && text.startsWith(heading)) text = text.slice(heading.length).trim();
  return Array.from(text).slice(0, WECHAT_DIGEST_LIMIT).join('');
}

export function resolvePublishTitle(doc, toc) {
  if (doc?.titleCustom) {
    const custom = collapseSpace(doc.title);
    if (custom) return custom;
  }
  if (typeof doc?.baseTitle !== 'string') return derivedTitle(toc, doc?.title || '未命名文稿');
  // A sample keeps its own name for as long as its first section is still there.
  const sample = doc.sampleHeading && collapseSpace(toc?.[0]?.text) === doc.sampleHeading;
  const headings = sample ? toc.filter((item) => item.depth === 1) : toc;
  return derivedTitle(headings, doc.baseTitle || '未命名文稿');
}

/**
 * `title` follows the headings. The name a draft was given is kept apart in
 * `baseTitle`, to return to when the headings are gone.
 */
export function withBaseTitle(doc, template) {
  if (typeof doc.baseTitle === 'string') return doc;
  if (template) {
    const content = template.content || '';
    const section = /^ {0,3}#\s/m.test(content) ? '' : collapseSpace(/^ {0,3}#{2,6}\s+(.+)$/m.exec(content)?.[1]);
    return section ? { ...doc, baseTitle: template.title, sampleHeading: section } : { ...doc, baseTitle: '' };
  }
  // Older drafts stored only the derived title, so it is kept when nothing else names them.
  const derived = !doc.titleCustom && /^ {0,3}#{1,6}\s/m.test(doc.content || '');
  return { ...doc, baseTitle: derived || doc.titleCustom ? '' : doc.title || '' };
}

export function resolvePublishDigest(doc, markdown, title) {
  if (doc?.digestCustom) return collapseSpace(doc.digest);
  return derivedDigest(markdown, title);
}

export function resolvePublishCaption(doc) {
  return typeof doc?.caption === 'string' ? doc.caption.replace(/\r\n?/g, '\n') : '';
}

export function resolvePublishCover(doc) {
  return typeof doc?.cover === 'string' ? doc.cover.trim() : '';
}

function headingPlain(text) {
  return collapseSpace(stripMarkdown(text));
}

/** First content heading when the article body itself starts with an H1. */
export function leadingH1Text(markdown) {
  let text = (markdown || '').replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '');
  text = text.replace(/^---\n[\s\S]*?\n(?:---|\.\.\.)\s*(?:\n|$)/, '');
  const lines = text.split('\n');
  let index = 0;
  while (index < lines.length && lines[index].trim() === '') index += 1;
  if (index >= lines.length) return '';
  const line = lines[index];
  const atx = /^ {0,3}#(?!#)(?:[ \t]+(.+?))?[ \t]*#*[ \t]*$/.exec(line);
  if (atx) return headingPlain(atx[1] || '');
  if (index + 1 < lines.length && /^ {0,3}=+[ \t]*$/.test(lines[index + 1]) && line.trim()) {
    return headingPlain(line);
  }
  return '';
}

export function leadingH1DuplicatesTitle(markdown, title) {
  const heading = leadingH1Text(markdown);
  const publishTitle = collapseSpace(title);
  return Boolean(heading && publishTitle && heading === publishTitle);
}

export function publishCheck(title, digest, extra = {}) {
  const caption = extra.caption || '';
  const markdown = extra.markdown || '';
  const cover = extra.cover || '';
  const titleLen = charCount(title);
  const digestLen = charCount(digest);
  const captionLen = charCount(caption);
  const issues = [];
  if (!title.trim()) issues.push('标题为空');
  if (titleLen > WECHAT_TITLE_LIMIT) issues.push(`标题 ${titleLen} 字，超过公众号 ${WECHAT_TITLE_LIMIT} 字`);
  if (titleLen > LINKEDIN_TITLE_LIMIT) issues.push(`标题超过 LinkedIn ${LINKEDIN_TITLE_LIMIT} 字`);
  if (digestLen > WECHAT_DIGEST_LIMIT) issues.push(`摘要 ${digestLen} 字，超过公众号 ${WECHAT_DIGEST_LIMIT} 字`);
  if (captionLen > LINKEDIN_CAPTION_LIMIT) issues.push(`配文 ${captionLen} 字，超过 LinkedIn ${LINKEDIN_CAPTION_LIMIT} 字`);
  if (leadingH1DuplicatesTitle(markdown, title)) issues.push('正文开头的一级标题与发布标题相同');
  const coverNote = cover ? '' : '未设置封面';
  if (issues.length) {
    return { ok: false, text: `发布核对：${[...issues, coverNote].filter(Boolean).join('；')}` };
  }
  return {
    ok: true,
    text: `发布核对：标题 ${titleLen}/${WECHAT_TITLE_LIMIT} · 摘要 ${digestLen}/${WECHAT_DIGEST_LIMIT} · 配文 ${captionLen}/${LINKEDIN_CAPTION_LIMIT}${coverNote ? ` · ${coverNote}` : ''}`,
  };
}
