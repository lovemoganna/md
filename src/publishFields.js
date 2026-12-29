/**
 * Publish title and digest sit outside the article body. WeChat and LinkedIn
 * both ask for a title that is not the same thing as a heading in the layout,
 * and WeChat also has a digest that is not body copy.
 */

export const WECHAT_TITLE_LIMIT = 64;
export const WECHAT_DIGEST_LIMIT = 120;
export const LINKEDIN_TITLE_LIMIT = 150;

export function charCount(text) {
  return Array.from(text || '').length;
}

export function derivedTitle(toc, fallback = '未命名文稿') {
  const heading = toc?.find((item) => item.depth === 1) || toc?.[0];
  const text = (heading?.text || '').replace(/\s+/g, ' ').trim();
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
  return text.replace(/\s+/g, ' ').trim();
}

export function derivedDigest(markdown, title) {
  let text = stripMarkdown(markdown);
  const heading = (title || '').replace(/\s+/g, ' ').trim();
  if (heading && text.startsWith(heading)) text = text.slice(heading.length).trim();
  return Array.from(text).slice(0, WECHAT_DIGEST_LIMIT).join('');
}

export function resolvePublishTitle(doc, toc) {
  if (doc?.titleCustom) {
    const custom = (doc.title || '').replace(/\s+/g, ' ').trim();
    if (custom) return custom;
  }
  return derivedTitle(toc, doc?.title || '未命名文稿');
}

export function resolvePublishDigest(doc, markdown, title) {
  if (doc?.digestCustom) return (doc.digest || '').replace(/\s+/g, ' ').trim();
  return derivedDigest(markdown, title);
}

export function publishCheck(title, digest) {
  const titleLen = charCount(title);
  const digestLen = charCount(digest);
  const issues = [];
  if (!title.trim()) issues.push('标题为空');
  if (titleLen > WECHAT_TITLE_LIMIT) issues.push(`标题 ${titleLen} 字，超过公众号 ${WECHAT_TITLE_LIMIT} 字`);
  if (titleLen > LINKEDIN_TITLE_LIMIT) issues.push(`标题超过 LinkedIn ${LINKEDIN_TITLE_LIMIT} 字`);
  if (digestLen > WECHAT_DIGEST_LIMIT) issues.push(`摘要 ${digestLen} 字，超过公众号 ${WECHAT_DIGEST_LIMIT} 字`);
  if (issues.length) return { ok: false, text: `发布核对：${issues.join('；')}` };
  return {
    ok: true,
    text: `发布核对：标题 ${titleLen}/${WECHAT_TITLE_LIMIT} · 摘要 ${digestLen}/${WECHAT_DIGEST_LIMIT}`,
  };
}
