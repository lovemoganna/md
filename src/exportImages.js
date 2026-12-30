/**
 * Pictures from other sites can be shown on screen even when the browser may
 * not read their pixels. Exports read every such picture once, draw from that
 * copy, and report the ones that could not be read.
 */

import { waitLimits } from './imageWait.js';

const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const ADVICE = '请把图片下载到本地，再用编辑器的「图片」按钮插入或直接粘贴，然后重新导出。';

function dataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** The type of a picture served without a useful content type. */
export function sniffImageType(bytes) {
  const text = (from, to) => String.fromCharCode(...bytes.slice(from, to));
  if (bytes[0] === 0x89 && text(1, 4) === 'PNG') return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (text(0, 4) === 'GIF8') return 'image/gif';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'image/webp';
  if (text(4, 8) === 'ftyp' && /avi[fs]/.test(text(8, 12))) return 'image/avif';
  if (text(0, 2) === 'BM') return 'image/bmp';
  if (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1 && bytes[3] === 0) return 'image/x-icon';
  const head = text(0, 1024).trimStart();
  if (/^(?:\xef\xbb\xbf)?\s*<(?:\?xml|svg|!--|!DOCTYPE svg)/i.test(head) && /<svg[\s>]/i.test(text(0, 4096))) return 'image/svg+xml';
  return '';
}

async function readRemote(url) {
  const controller = new AbortController();
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => { controller.abort(); resolve(''); }, waitLimits.image);
  });
  try {
    return await Promise.race([fetchRemote(url, controller.signal), late]);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRemote(url, signal) {
  try {
    const response = await fetch(url, {
      cache: 'force-cache',
      headers: { accept: 'image/webp,image/svg+xml,image/*,*/*;q=0.8' },
      signal,
    });
    if (!response.ok) return '';
    let blob = await response.blob();
    if (!blob.size) return '';
    if (!/^image\//i.test(blob.type)) {
      const type = sniffImageType(new Uint8Array(await blob.slice(0, 4096).arrayBuffer()));
      if (!type) return '';
      blob = new Blob([blob], { type });
    }
    return await dataUrl(blob);
  } catch {
    return '';
  }
}

function remoteUrl(image) {
  const url = image.currentSrc || image.src || '';
  return /^https?:/i.test(url) ? url : '';
}

/**
 * A fresh copy of a remote picture may be fetched again. Lend `copy` the
 * pictures that `source` has already loaded. Returns how to give them back.
 */
export function lendRemoteImages(source, copy) {
  const copies = [...copy.querySelectorAll('img')];
  const moves = [];
  [...source.querySelectorAll('img')].forEach((image, i) => {
    if (!remoteUrl(image) || !image.complete || !image.naturalWidth || !copies[i]) return;
    const mark = source.ownerDocument.createComment('');
    image.replaceWith(mark);
    copies[i].replaceWith(image);
    moves.push([image, mark]);
  });
  return () => moves.forEach(([image, mark]) => mark.replaceWith(image));
}

function hiddenInFold(node) {
  for (let fold = node.closest('details:not([open])'); fold; fold = fold.parentElement?.closest('details:not([open])')) {
    const summary = fold.querySelector(':scope > summary');
    if (!summary?.contains(node)) return true;
  }
  return false;
}

function shortUrl(url) {
  try {
    const { host, pathname } = new URL(url);
    let path = pathname;
    try { path = decodeURIComponent(pathname); } catch { /* Keep the escaped form. */ }
    const parts = path.split('/').filter(Boolean);
    if (!parts.length) return host;
    return `${host}/${parts.length > 1 ? '…/' : ''}${parts.at(-1)}`;
  } catch {
    return url;
  }
}

const clip = (text, most) => {
  const chars = Array.from(text);
  return chars.length > most ? `${chars.slice(0, most - 1).join('')}…` : text;
};

/** Name a picture by its description and where it comes from. */
export function imageLabel({ alt = '', url = '' }) {
  const name = clip(alt.replace(/\s+/g, ' ').trim(), 40);
  const where = url ? clip(shortUrl(url), 60) : '';
  if (name && where && name !== url) return `${name}（${where}）`;
  return where || name || '未命名图片';
}

/** Reads each remote picture once for the length of one export. */
export function createExportImages() {
  const reads = new Map();
  const read = (url) => {
    if (!reads.has(url)) reads.set(url, readRemote(url));
    return reads.get(url);
  };
  const visible = (root) => [...root.querySelectorAll('img')].filter((image) => remoteUrl(image) && !hiddenInFold(image));

  return {
    /** Start reading all pictures of `roots` together. */
    async preload(roots) {
      await Promise.all(roots.flatMap(visible).map((image) => read(remoteUrl(image))));
    },


    /** Pictures in `root` that will be missing from what is drawn. */
    async missing(root) {
      const found = [];
      for (const node of root.querySelectorAll('img, .article-image-missing')) {
        if (hiddenInFold(node)) continue;
        if (node.localName !== 'img') {
          const alt = node.textContent.replace(/^图片无法显示：/, '');
          found.push({ key: node.getAttribute('data-src') || alt, alt, url: /^https?:/i.test(node.getAttribute('data-src') || '') ? node.getAttribute('data-src') : '', broken: true });
          continue;
        }
        const url = remoteUrl(node);
        if (url && !(await read(url))) found.push({ key: url, alt: node.getAttribute('alt') || '', url });
      }
      return found;
    },

    /** Options that make modern-screenshot draw from the same copies. */
    drawOptions: {
      async fetchFn(url) {
        if (!reads.has(url)) return false;
        const copy = await reads.get(url);
        if (!copy) throw new Error('Image cannot be read');
        return copy;
      },
      fetch: { placeholderImage: BLANK },
    },
  };
}

export function uniqueImages(list) {
  const seen = new Map();
  for (const item of list) if (!seen.has(item.key)) seen.set(item.key, item);
  return [...seen.values()];
}

/** A short warning for a toast and the full account for a lasting note. */
export function missingImagesWarning(list) {
  const images = uniqueImages(list);
  if (!images.length) return null;
  const labels = images.map(imageLabel);
  const named = labels.slice(0, 2).join('、') + (labels.length > 2 ? '等' : '');
  const blocked = images.some((item) => !item.broken);
  const cause = blocked
    ? '图片所在网站不允许跨域读取，或图片地址无法访问'
    : '图片地址无法访问，或本地图片已找不到';
  return {
    toast: `但有 ${images.length} 张图片未能导出：${named}。${ADVICE}`,
    title: `有 ${images.length} 张图片未能导出，原位置留空或只有提示文字`,
    labels: labels.slice(0, 8).concat(labels.length > 8 ? [`另有 ${labels.length - 8} 张`] : []),
    advice: `${cause}。${ADVICE}`,
  };
}
