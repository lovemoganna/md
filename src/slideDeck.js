/**
 * Rules of the slideshow that need no layout: where slides start, how large
 * they are laid out, and what a key or a gesture means.
 */

export const SPLIT_MODES = {
  auto: '自动',
  manual: '仅分页标记',
  divider: '分割线',
  h1: 'H1 标题',
  h2: 'H1–H2 标题',
  h3: 'H1–H3 标题',
};

/**
 * Logical width of a 16:9 slide. The article keeps its own font size; a narrower sheet shows it larger.
 * `small` is for screens that show a 16:9 slide narrower than 760 pixels.
 */
export const SLIDE_SIZES = {
  large: { label: '大', width: 672, small: 512, portrait: 300 },
  standard: { label: '标准', width: 768, small: 576, portrait: 340 },
  compact: { label: '紧凑', width: 960, small: 704, portrait: 400 },
};

export const AUTOPLAY_SECONDS = [3, 5, 10, 15, 30];

export const DEFAULT_SLIDE_SETTINGS = { split: 'auto', size: 'standard', shape: 'auto', seconds: 5, loop: false };

export function normalizeSlideSettings(input) {
  const value = input && typeof input === 'object' ? input : {};
  const pick = (key, allowed) => (allowed.includes(value[key]) ? value[key] : DEFAULT_SLIDE_SETTINGS[key]);
  return {
    split: pick('split', Object.keys(SPLIT_MODES)),
    size: pick('size', Object.keys(SLIDE_SIZES)),
    shape: pick('shape', ['auto', 'wide', 'fill']),
    seconds: pick('seconds', AUTOPLAY_SECONDS),
    loop: value.loop === true,
  };
}

/**
 * The sheet slides are laid out on. A phone held upright gets a sheet in its
 * own shape, because a 16:9 slide there would be too small to read.
 */
export function slideSheet({ size = 'standard', shape = 'auto' } = {}, view = { width: 1280, height: 720 }) {
  const chosen = SLIDE_SIZES[size] || SLIDE_SIZES.standard;
  const upright = view.width < 760 && view.height > view.width;
  const small = Math.min(view.width, (view.height * 16) / 9) < 760;
  const across = small ? chosen.small : chosen.width;
  if (shape === 'fill' || (shape === 'auto' && upright)) {
    const ratio = view.height / Math.max(1, view.width);
    let width = ratio >= 1 ? chosen.portrait : across;
    let height = Math.round(width * ratio);
    // For slides the paginator accepts sides from 240 by 200 up to 4096 pixels.
    const grow = Math.max(1, 240 / width, 200 / height);
    width = Math.min(4096, Math.round(width * grow));
    height = Math.min(4096, Math.max(200, Math.round(height * grow)));
    return { width, height, margin: ratio >= 1 || small ? 24 : 32, wide: false };
  }
  return { width: across, height: (across * 9) / 16, margin: Math.round(across / 20), wide: true };
}

/**
 * Deepest heading level that starts a slide. H1 and H2 always do. An article
 * with at most one of those is divided by the next level it uses.
 */
export function autoHeadingLevel(levels) {
  if (levels.filter((level) => level <= 2).length > 1) return 2;
  const deeper = levels.filter((level) => level > 2);
  return deeper.length ? Math.min(...deeper) : 2;
}

/** What actually divides slides in `mode`. */
export function splitRule(blocks, mode = 'auto') {
  const levels = blocks.filter((block) => block.kind === 'heading').map((block) => block.level);
  if (mode === 'manual') return { divider: false, level: 0 };
  if (mode === 'divider') return { divider: true, level: 0 };
  if (/^h[1-6]$/.test(mode)) return { divider: true, level: Number(mode[1]) };
  // Whoever placed page breaks has decided where slides start.
  if (blocks.some((block) => block.kind === 'break')) return { divider: false, level: 0 };
  return { divider: true, level: autoHeadingLevel(levels) };
}

export function describeRule({ divider, level }) {
  if (!divider) return '仅分页标记';
  if (!level) return '分割线';
  return level === 1 ? 'H1 标题和分割线' : `H1–H${level} 标题和分割线`;
}

/**
 * Group top-level blocks into sections. Each block is { kind, level } with
 * kind one of break, divider, heading, lead (a card above the article) or content.
 * Returns lists of indexes. Breaks and dividing rules are left out.
 */
export function splitSections(blocks, mode = 'auto') {
  const rule = splitRule(blocks, mode);
  const sections = [];
  let current = [];
  const close = () => {
    if (current.length) sections.push(current);
    current = [];
  };
  blocks.forEach((block, index) => {
    if (block.kind === 'break' || (block.kind === 'divider' && rule.divider)) {
      close();
      return;
    }
    if (block.kind === 'heading' && block.level <= rule.level && current.length) {
      const before = current.map((at) => blocks[at]);
      const onlyLead = before.every((item) => item.kind === 'lead');
      // A chapter heading directly above its first subsection stays with it.
      const parent = before.every((item) => item.kind === 'lead' || (item.kind === 'heading' && item.level > 1 && item.level < block.level));
      if (!onlyLead && !parent) close();
    }
    current.push(index);
  });
  close();
  if (sections.length > 1 && sections[0].every((at) => blocks[at].kind === 'lead')) {
    const lead = sections.shift();
    sections[0].unshift(...lead);
  }
  return sections;
}

const KEYS = {
  ArrowRight: 'next', ArrowDown: 'next', PageDown: 'next', Enter: 'next', n: 'next', j: 'next', l: 'next',
  ArrowLeft: 'prev', ArrowUp: 'prev', PageUp: 'prev', Backspace: 'prev', p: 'prev', k: 'prev', h: 'prev',
  Home: 'first', End: 'last', Escape: 'exit', f: 'fullscreen', a: 'autoplay', o: 'overview', g: 'overview',
  // Presentation clickers send these to start a show and to blank the screen.
  F5: 'start', b: 'blank', '.': 'blank', '。': 'blank',
};

/** The key meant, also while an input method or another keyboard layout hides it. */
function keyOf(key, code = '') {
  if (key === 'Process' || key === 'Unidentified' || !key) {
    const letter = /^Key([A-Z])$/.exec(code);
    if (letter) return letter[1].toLowerCase();
    return code === 'Period' ? '.' : code === 'Space' ? ' ' : code;
  }
  if (key.length === 1 && key > '\x7f' && /^Key[A-Z]$/.test(code)) return code[3].toLowerCase();
  return key;
}

export function keyAction({ key, code, shiftKey = false, ctrlKey = false, metaKey = false, altKey = false }) {
  if (ctrlKey || metaKey || altKey) return null;
  const name = keyOf(key, code);
  if (!name) return null;
  if (name === ' ' || name === 'Spacebar') return shiftKey ? 'prev' : 'next';
  const action = KEYS[name.length === 1 ? name.toLowerCase() : name];
  return typeof action === 'string' ? action : null;
}

/** Undo and redo would reach the editor behind the show in some browsers. */
export function isUndoKey({ key = '', code = '', ctrlKey = false, metaKey = false }) {
  return (ctrlKey || metaKey) && (/^[zy]$/i.test(key) || /^Key[ZY]$/.test(code));
}

const anchorKey = (text) => String(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * Which heading a #fragment points to. `headings` holds the text of each.
 * Matches the way common Markdown tools name anchors, then the link's own label.
 */
export function findHeading(fragment, headings, label = '') {
  const keys = headings.map(anchorKey);
  const wanted = anchorKey(fragment);
  if (wanted) {
    const exact = keys.indexOf(wanted);
    if (exact >= 0) return exact;
    const numbered = /^(.*?)[-_ ](\d+)$/.exec(fragment);
    if (numbered) {
      const same = keys.flatMap((key, i) => (key === anchorKey(numbered[1]) ? [i] : []));
      const at = same[Number(numbered[2])];
      if (at !== undefined) return at;
    }
  }
  const named = anchorKey(label);
  return named ? keys.indexOf(named) : -1;
}

/** A swipe to the left shows the next slide. */
export function swipeAction(dx, dy, width = 800) {
  const least = Math.max(30, Math.min(60, width * 0.08));
  if (Math.abs(dx) < least || Math.abs(dx) < Math.abs(dy) * 1.3) return null;
  return dx < 0 ? 'next' : 'prev';
}

/** The left third goes back, the rest goes on. */
export const clickAction = (x, width) => (x < width / 3 ? 'prev' : 'next');

export const clampIndex = (index, total) => Math.max(0, Math.min(total - 1, index));

/** The slide autoplay shows next, or -1 when the show has ended. */
export function autoplayNext(index, total, loop) {
  if (index < total - 1) return index + 1;
  return loop && total > 1 ? 0 : -1;
}

/** Where to stand after the slides were laid out again. */
export function relocate(before, after) {
  if (!before || !after.length) return 0;
  let found = -1;
  after.forEach((slide, index) => {
    if (slide.section === before.section && (found < 0 || slide.part <= before.part)) found = index;
  });
  if (found >= 0) return found;
  return clampIndex(Math.round((before.index / Math.max(1, before.total)) * after.length), after.length);
}
