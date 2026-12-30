/** Waiting for pictures, with an end even when a server never answers. */

export const waitLimits = {
  // How long pictures may take while none of them arrives.
  image: 20000,
  // How long an address that did not answer is given up at once.
  forget: 60000,
  // How long an export may go on without getting anywhere.
  stalled: 120000,
};

const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const started = new Map();
const stalled = new Map();
const givenUp = new WeakSet();
// Browsers open about this many connections to one site.
const CONNECTIONS = 6;

function siteOf(url) {
  try { return new URL(url).origin; } catch { return url; }
}

function addressOf(image) {
  const url = image.currentSrc || image.src || image.getAttribute('srcset') || '';
  return /^(?:data|blob):/i.test(url) ? '' : url;
}

function recentlyStalled(url) {
  const at = stalled.get(url);
  if (at === undefined) return false;
  if (Date.now() - at < waitLimits.forget) return true;
  stalled.delete(url);
  return false;
}

export function missingNote(document, alt, path) {
  const note = document.createElement('span');
  note.className = 'article-image-missing';
  note.setAttribute('role', 'note');
  note.textContent = `图片无法显示：${alt || path}`;
  if (path) note.setAttribute('data-src', path);
  return note;
}

function giveUp(image, url) {
  const note = missingNote(image.ownerDocument, image.getAttribute('alt'), url);
  // Free the connection, which other pictures may be queued behind.
  givenUp.add(image);
  image.removeAttribute('srcset');
  image.setAttribute('src', BLANK);
  image.replaceWith(note);
}

/**
 * Run `wait(image)` for every picture in `root`. Pictures from the network
 * that take too long are replaced by a note, so that nobody waits for them again.
 */
export async function waitWithin(root, wait) {
  const images = [...root.querySelectorAll('img')];
  const limit = waitLimits.image;
  const begin = Date.now();
  let progress = begin;
  const waiting = new Map();
  await Promise.all(images.map(async (image) => {
    const url = addressOf(image);
    if (!url) {
      await wait(image);
      return;
    }
    const arrived = () => image.complete && image.naturalWidth > 0;
    if (!arrived() && recentlyStalled(url)) {
      giveUp(image, url);
      return;
    }
    const since = Math.min(begin, started.get(url) ?? begin);
    started.set(url, since);
    const pending = !arrived();
    let grace = 0;
    if (pending) {
      const site = siteOf(url);
      const ahead = waiting.get(site) || 0;
      waiting.set(site, ahead + 1);
      // A picture queued behind silent ones gets a moment once they let go.
      if (ahead >= CONNECTIONS) grace = limit / 4;
    }
    let timer;
    const late = new Promise((resolve) => {
      const look = () => {
        // Queued pictures get more time while others keep arriving.
        const end = Math.min(Math.max(since, progress > begin ? progress : 0) + limit + grace, since + limit * 3);
        const left = end - Date.now();
        if (left <= 0) resolve(true);
        else timer = setTimeout(look, left);
      };
      look();
    });
    const work = Promise.resolve().then(() => wait(image)).then(() => false);
    try {
      const timedOut = await Promise.race([work, late]);
      // Another wait for the same picture gave it up first.
      if (givenUp.has(image)) return;
      if (timedOut && !image.naturalWidth) {
        work.catch(() => {});
        if (!recentlyStalled(url)) stalled.set(url, Date.now());
        giveUp(image, url);
        return;
      }
      stalled.delete(url);
      if (pending && arrived()) progress = Date.now();
    } finally {
      clearTimeout(timer);
      started.delete(url);
    }
  }));
}
