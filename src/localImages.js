/**
 * Local pictures live in IndexedDB. Markdown keeps a stable ./assets/ path,
 * never a blob URL, so a reopened draft can show the same pictures.
 */

const DB = 'moyun-assets-v1';
const STORE = 'images';
const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_EDGE = 8192;

const urls = new Map();

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'path' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('浏览器存储无法打开'));
  });
}

function requestOf(mode, run) {
  return openDb().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const store = tx.objectStore(STORE);
    const request = run(store);
    tx.oncomplete = () => resolve(request?.result);
    // During the error event the transaction often has no error of its own yet.
    const fail = () => reject(request?.error || tx.error || new Error('浏览器存储读写中断'));
    tx.onerror = fail;
    tx.onabort = fail;
  }));
}

export const assetPath = (name) => `./assets/${name}`;

export function safeAssetName(name, taken) {
  const cleaned = String(name || 'image')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/^\.+/, '')
    .slice(0, 80) || 'image';
  const dot = cleaned.lastIndexOf('.');
  const stem = (dot > 0 ? cleaned.slice(0, dot) : cleaned) || 'image';
  const ext = dot > 0 ? cleaned.slice(dot).toLowerCase() : '';
  let candidate = `${stem}${ext}`;
  let n = 2;
  while (taken.has(candidate)) candidate = `${stem}-${n++}${ext}`;
  return candidate;
}

export async function listAssets() {
  return (await requestOf('readonly', (store) => store.getAll())) || [];
}

export async function readAsset(path) {
  return requestOf('readonly', (store) => store.get(path));
}

async function decode(file) {
  if (!TYPES.has(file.type)) throw new Error('只支持 JPEG、PNG 和 WebP');
  if (file.size > MAX_BYTES) throw new Error('图片超过 20 MB');
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('图片已损坏或无法读取'); });
  const { width, height } = bitmap;
  bitmap.close();
  if (!width || !height) throw new Error('图片尺寸无效');
  if (width > MAX_EDGE || height > MAX_EDGE) throw new Error('图片边长超过 8192 像素');
  return { width, height };
}

export async function storeImage(file) {
  const size = await decode(file);
  let record;
  try {
    const taken = new Set((await listAssets()).map((item) => item.name));
    const name = safeAssetName(file.name || `image.${file.type.split('/')[1]}`, taken);
    record = { path: assetPath(name), name, type: file.type, blob: file, ...size, savedAt: Date.now() };
    await requestOf('readwrite', (store) => store.put(record));
  } catch (error) {
    console.warn('Image was not stored', error);
    throw new Error(error?.name === 'QuotaExceededError' ? '浏览器存储空间已满，图片没有保存' : '图片没能存入浏览器存储，请检查存储空间或退出无痕模式后重试');
  }
  urls.delete(record.path);
  return record;
}

export async function assetUrl(path) {
  if (urls.has(path)) return urls.get(path);
  const record = await readAsset(path);
  if (!record) return '';
  // Another caller may have finished the same lookup meanwhile.
  if (urls.has(path)) return urls.get(path);
  const url = URL.createObjectURL(record.blob);
  urls.set(path, url);
  return url;
}

export function isLocalAsset(src) {
  return /^\.?\/?assets\//i.test(decodeURIComponent(src || '').replace(/\\/g, '/'));
}

export function normalizeAssetRef(src) {
  const path = decodeURIComponent(src || '').replace(/\\/g, '/').replace(/^\.\//, '');
  return path.startsWith('assets/') ? `./${path}` : '';
}

function localRef(src) {
  try {
    return normalizeAssetRef(src);
  } catch {
    return '';
  }
}

/**
 * Stored pictures have no file on the server. Take their path off before the
 * article is shown, so the browser does not ask for it.
 */
export function holdLocalImages(root) {
  for (const image of root.querySelectorAll('img')) {
    const ref = localRef(image.getAttribute('src'));
    if (!ref) continue;
    image.dataset.asset = ref;
    if (urls.has(ref)) image.setAttribute('src', urls.get(ref));
    else image.removeAttribute('src');
  }
}

/** Point local pictures at stored blobs. Missing files stay visible as a note. */
export async function resolveLocalImages(root) {
  const missing = [];
  for (const image of root.querySelectorAll('img')) {
    const ref = image.hasAttribute('src') ? localRef(image.getAttribute('src')) : image.dataset.asset;
    if (!ref) continue;
    image.dataset.asset = ref;
    const url = await assetUrl(ref).catch(() => '');
    if (!url) {
      missing.push(ref);
      image.replaceWith(missingNote(image.ownerDocument, image.getAttribute('alt'), ref));
      continue;
    }
    // Assigning src again would cancel a decode that is already waiting.
    if (image.getAttribute('src') !== url) image.src = url;
  }
  return missing;
}

function missingNote(document, alt, path) {
  const note = document.createElement('span');
  note.className = 'article-image-missing';
  note.setAttribute('role', 'note');
  note.textContent = `图片无法显示：${alt || path}`;
  if (path) note.setAttribute('data-src', path);
  return note;
}

export async function waitForImages(root) {
  await Promise.all([...root.querySelectorAll('img')].map(async (image) => {
    if (image.getAttribute('loading') === 'lazy') image.setAttribute('loading', 'eager');
    try {
      await image.decode();
      return;
    } catch {
      // A refused decode does not always mean a broken picture.
    }
    if (!image.complete) {
      await new Promise((resolve) => {
        image.addEventListener('load', resolve, { once: true });
        image.addEventListener('error', resolve, { once: true });
      });
    }
    if (image.naturalWidth) return;
    const note = missingNote(image.ownerDocument, image.getAttribute('alt'), image.getAttribute('src'));
    image.replaceWith(note);
  }));
}

export function referencedAssets(markdown) {
  return [...String(markdown || '').matchAll(/!\[[^\]]*]\(\s*<?(\.?\/?assets\/[^)\s>]+)>?/gi)]
    .map((match) => normalizeAssetRef(match[1]))
    .filter(Boolean);
}
