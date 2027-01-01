import codeCopyScript from './offlineCodeCopy.js?raw';
import { restoreExternalLinks } from './wechatPublish.js';

const cssUrl = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"]+))\s*\)/gi;

function blobDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function embedCssUrls(css, getAsset) {
  const matches = [...css.matchAll(cssUrl)];
  const replacements = await Promise.all(matches.map(async (match) => {
    const url = (match[1] ?? match[2] ?? match[3]).trim();
    if (!url || /^(?:data:|#)/i.test(url)) return match[0];
    return `url("${await getAsset(url)}")`;
  }));
  let index = 0;
  return css.replace(cssUrl, () => replacements[index++]);
}

async function readImageBlob(path) {
  const url = new URL(path, document.baseURI);
  if (!['http:', 'https:', 'blob:', 'data:'].includes(url.protocol)) {
    throw new Error('图片地址无法读取');
  }
  const response = await fetch(url, { signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error(`资源读取失败（${response.status}）`);
  const blob = await response.blob();
  if (!blob.size || blob.type === 'text/html') throw new Error('资源地址没有返回可内嵌的文件');
  return blob;
}

async function imageElementDataUrl(image) {
  if (!image.naturalWidth || !image.naturalHeight) throw new Error('图片尚未显示');
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((value) => (value ? resolve(value) : reject(new Error('图片编码失败'))), 'image/png');
  });
  return blobDataUrl(blob);
}

/** Put readable pictures into the copied article as data URLs, never blob addresses. */
export async function embedClipboardImages(article) {
  const failed = [];
  await Promise.all([...article.querySelectorAll('img')].map(async (image) => {
    const path = image.getAttribute('src') || image.currentSrc || '';
    if (!path) return;
    if (/^data:image\//i.test(path)) {
      image.setAttribute('src', path);
      return;
    }
    try {
      image.setAttribute('src', await blobDataUrl(await readImageBlob(path)));
    } catch {
      try {
        image.setAttribute('src', await imageElementDataUrl(image));
      } catch {
        failed.push(image.getAttribute('alt') || path);
        if (/^(?:blob:|\.?\/?assets\/)/i.test(path)) image.removeAttribute('src');
      }
    }
    image.removeAttribute('srcset');
    image.removeAttribute('sizes');
  }));
  return failed;
}

export async function exportOfflineArticle(source, title, customCss) {
  const article = source.cloneNode(true);
  // Keep code controls and their container in the standalone reader.
  const copyButtons = article.querySelectorAll('button.code-copy-btn[data-raw-code]');
  for (const button of copyButtons) {
    button.removeAttribute('data-wechat-strip');
    button.closest('section')?.removeAttribute('data-wechat-strip');
  }
  article.querySelectorAll('[data-wechat-strip="true"]').forEach((node) => node.remove());
  restoreExternalLinks(article);
  article.querySelectorAll('[data-english-start]').forEach((mark) => mark.remove());
  const assets = new Map();
  const getAsset = (path) => {
    const url = new URL(path, document.baseURI);
    if (!['http:', 'https:', 'blob:', 'data:'].includes(url.protocol)) {
      throw new Error('图片或样式中的资源地址无法内嵌');
    }
    if (!assets.has(url.href)) {
      assets.set(url.href, (async () => {
        const response = await fetch(url, { signal: AbortSignal.timeout(12000) });
        if (!response.ok) throw new Error(`资源读取失败（${response.status}）`);
        const blob = await response.blob();
        if (!blob.size || blob.type === 'text/html') throw new Error('资源地址没有返回可内嵌的文件');
        return blobDataUrl(blob);
      })());
    }
    return assets.get(url.href);
  };

  if (/@import\b/i.test(customCss)) throw new Error('自定义 CSS 中的 @import 需要先改为本地样式');
  const rawImages = [...source.querySelectorAll('img')].filter((node) => !node.closest('[data-wechat-strip="true"]'));
  await Promise.all([...article.querySelectorAll('img')].map(async (image, index) => {
    const path = rawImages[index]?.currentSrc || image.getAttribute('src');
    if (!path) return;
    try {
      if (!/^data:/i.test(path)) image.setAttribute('src', await getAsset(path));
      else image.setAttribute('src', path);
      image.removeAttribute('srcset');
      image.removeAttribute('sizes');
    } catch {
      throw new Error(`图片「${image.alt || '未命名'}」无法内嵌。请换成当前可读取的图片后重试`);
    }
  }));
  article.querySelectorAll('picture source').forEach((node) => node.remove());

  await Promise.all([...article.querySelectorAll('[style]')].map(async (node) => {
    const inline = node.getAttribute('style');
    if (/url\(/i.test(inline)) node.setAttribute('style', await embedCssUrls(inline, getAsset));
  }));
  const localCustomCss = await embedCssUrls(customCss, getAsset);
  const pageTitle = document.createElement('title');
  pageTitle.textContent = title;
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
${pageTitle.outerHTML}
<style>
  body { margin: 0; padding: clamp(12px, 4vw, 32px); background: #f6f7f2; }
  .article-container { box-sizing: border-box; margin: auto; max-width: 677px; background: #fff; padding: clamp(16px, 4vw, 40px); overflow-wrap: anywhere; }
  #copy-status:not(:empty) { position: fixed; bottom: 16px; right: 16px; padding: 8px 12px; color: white; background: #24292f; border-radius: 6px; }
  dialog { max-width: min(90vw, 560px); }
  dialog textarea { display: block; box-sizing: border-box; width: min(80vw, 500px); height: 9em; margin-bottom: 12px; }
  ${localCustomCss.replace(/<\/style/gi, '<\\/style')}
</style>
</head>
<body>
  <article class="article-container">${article.outerHTML}</article>
  ${copyButtons.length ? `<div id="copy-status" role="status"></div><script>${codeCopyScript}</script>` : ''}
</body>
</html>`;
}
