/**
 * Draft library in browser storage. Several tabs share it, and any of them can
 * write an outdated copy: while it is still rendering, after a refused write,
 * or because it runs an older version of the app. Drafts therefore carry the
 * time of their last edit, and merging always keeps the newest one.
 */

const RECOVERED_TITLE = '无法读取的文稿数据（原始内容）';
const DELETED_LIMIT = 200;

function parseDocs(raw) {
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error('Unexpected draft library');
  const docs = [];
  const rejected = [];
  for (const doc of parsed) {
    if (typeof doc?.id === 'string' && ['string', 'undefined'].includes(typeof doc.content)) {
      docs.push({
        ...doc,
        title: typeof doc.title === 'string' ? doc.title : '',
        caption: typeof doc.caption === 'string' ? doc.caption.replace(/\r\n?/g, '\n') : '',
        cover: typeof doc.cover === 'string' ? doc.cover.trim() : '',
        content: (doc.content ?? '').replace(/\r\n?/g, '\n'),
      });
    } else if (doc !== null) {
      rejected.push(doc);
    }
  }
  return { docs, rejected };
}

const recoveryDraft = (content) => ({ id: `doc-recovered-${Date.now()}`, title: RECOVERED_TITLE, tag: '恢复', content });

export const editTime = (doc) => (Number.isFinite(doc?.updatedAt) ? doc.updatedAt : 0);

export function createDocStore(storage, key) {
  const deletedKey = `${key}_deleted`;
  let lastRaw = null;

  return {
    deletedKey,

    /** Initial load. Unreadable data is kept as a draft, never overwritten. */
    load(templates) {
      let raw = null;
      try {
        raw = storage.getItem(key);
        lastRaw = raw;
        const { docs, rejected } = raw ? parseDocs(raw) : { docs: [], rejected: [] };
        const available = docs.length ? docs : templates;
        if (!rejected.length) return { docs: available, recovered: false };
        return { docs: [...available, recoveryDraft(JSON.stringify(rejected, null, 2))], recovered: true };
      } catch {
        if (!raw) return { docs: templates, recovered: false };
        return { docs: [recoveryDraft(raw), ...templates], recovered: true };
      }
    },

    /** Drafts written by another tab since the last read or write. */
    readChanges() {
      try {
        const raw = storage.getItem(key);
        if (!raw || raw === lastRaw) return [];
        const { docs } = parseDocs(raw);
        lastRaw = raw;
        return docs;
      } catch {
        return [];
      }
    },

    /** Throws when the browser refuses the write, for example on a full quota. */
    write(docs) {
      const raw = JSON.stringify(docs);
      if (raw !== storage.getItem(key)) storage.setItem(key, raw);
      lastRaw = raw;
    },

    /** A deletion is recorded, because a missing draft alone proves nothing. */
    markDeleted(id, at = Date.now()) {
      try {
        const deletions = this.deletions().filter((entry) => entry.id !== id);
        storage.setItem(deletedKey, JSON.stringify([...deletions, { id, at }].slice(-DELETED_LIMIT)));
      } catch {
        // Other tabs then keep their copy, which is the safe outcome.
      }
    },

    unmarkDeleted(id) {
      try {
        storage.setItem(deletedKey, JSON.stringify(this.deletions().filter((entry) => entry.id !== id)));
      } catch {
        // The draft stays anyway, because its last edit is newer.
      }
    },

    deletions() {
      try {
        const entries = JSON.parse(storage.getItem(deletedKey));
        return Array.isArray(entries) ? entries.filter((entry) => typeof entry?.id === 'string') : [];
      } catch {
        return [];
      }
    },
  };
}

/**
 * Newest version of every draft from both sides, without those deleted after
 * their last edit. `ahead` tells whether storage lacks something kept here.
 */
export function mergeDrafts(stored, local, deletions = []) {
  const deletedAt = new Map(deletions.map(({ id, at }) => [id, at]));
  const alive = (doc) => !(deletedAt.get(doc.id) >= editTime(doc));
  const localById = new Map(local.map((doc) => [doc.id, doc]));
  const storedIds = new Set(stored.map((doc) => doc.id));
  const missing = local.filter((doc) => !storedIds.has(doc.id) && alive(doc));
  let ahead = missing.length > 0;
  const known = stored.map((doc) => {
    const own = localById.get(doc.id);
    if (!own || editTime(own) <= editTime(doc)) return doc;
    ahead = true;
    return own;
  });
  const docs = [...missing, ...known.filter(alive)];
  return { docs, ahead: ahead || docs.length !== missing.length + known.length };
}
