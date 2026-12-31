/** Plays the article as slides in a dialog that covers the window. */

import { fontsChangedSince } from './articlePages.js';
import {
  AUTOPLAY_SECONDS, SLIDE_SIZES, SPLIT_MODES, autoplayNext, clampIndex, clickAction, isUndoKey, keyAction,
  normalizeSlideSettings, relocate, slideSheet, swipeAction,
} from './slideDeck.js';
import { hasSlides, layOutSlides, slideOfAnchor } from './slideLayout.js';

const STORE_KEY = 'wechat_md_studio_slides_v1';
const INTERACTIVE = 'a[href], button, video, audio, iframe, summary, label';

function readSettings() {
  try {
    return normalizeSlideSettings(JSON.parse(localStorage.getItem(STORE_KEY) || 'null'));
  } catch {
    return normalizeSlideSettings();
  }
}

function saveSettings(settings) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(settings)); } catch { /* Settings then last for this visit. */ }
}

const fullscreenElement = () => document.fullscreenElement || document.webkitFullscreenElement || null;
const canFullscreen = () => Boolean(document.fullscreenEnabled || document.webkitFullscreenEnabled);

/**
 * `load` resolves to { article, dark, customCss, headings } once the article is complete,
 * or to null. `notify` shows a message. `onToggle` runs after opening and closing.
 */
export function createSlideshow({ load, isEmpty, notify, onToggle = () => {}, reducedMotion = () => false }) {
  const $ = (id) => document.getElementById(id);
  const dialog = $('slideshow');
  const stage = $('slide-stage');
  const frame = $('slide-frame');
  const message = $('slide-message');
  const progress = $('slide-progress');
  const fill = $('slide-progress-fill');
  const count = $('slide-count');
  const status = $('slide-status');
  const prev = $('slide-prev');
  const next = $('slide-next');
  const autoplay = $('slide-autoplay');
  const fullscreen = $('slide-fullscreen');
  const darkToggle = $('slide-dark');
  const overviewList = $('slide-overview-list');
  const panels = { overview: [$('slide-overview'), $('slide-overview-toggle')], settings: [$('slide-settings'), $('slide-settings-toggle')] };
  const fields = { split: $('slide-split'), size: $('slide-size'), shape: $('slide-shape'), seconds: $('slide-seconds'), loop: $('slide-loop') };

  let settings = readSettings();
  let source = null;
  let dark = false;
  let deck = { slides: [], config: null, sheet: null };
  let index = 0;
  let session = 0;
  let job = 0;
  let playing = false;
  let timer = 0;
  let resizeTimer = 0;
  let opener = null;
  let ownsFullscreen = false;
  let leavingFullscreen = false;
  let press = null;
  let touched = false;
  let active = false;
  let blank = false;
  // The toggle a keyboard user opened a panel from. Everyone else returns to the show.
  let returnTo = null;
  // Until when leaving fullscreen is blamed on a link that opened another tab.
  let awayUntil = 0;

  const rest = () => dialog.focus({ preventScroll: true });
  const options = (select, entries) => select.replaceChildren(...entries.map(([value, label]) => new Option(label, value)));
  options(fields.split, Object.entries(SPLIT_MODES));
  options(fields.size, Object.entries(SLIDE_SIZES).map(([key, { label }]) => [key, label]));
  options(fields.seconds, AUTOPLAY_SECONDS.map((seconds) => [String(seconds), `${seconds} 秒`]));

  const setIcon = (button, name) => button.querySelector('use').setAttribute('href', `#icon-${name}`);
  const view = () => ({ width: stage.clientWidth || innerWidth, height: stage.clientHeight || innerHeight });

  function syncFields() {
    fields.split.value = settings.split;
    fields.size.value = settings.size;
    fields.shape.value = settings.shape;
    fields.seconds.value = String(settings.seconds);
    fields.loop.value = settings.loop ? 'loop' : 'stop';
    darkToggle.setAttribute('aria-pressed', String(dark));
  }

  function say(text) {
    message.hidden = !text;
    message.textContent = text;
  }

  function fit() {
    const slide = deck.slides[index];
    if (!slide) return;
    const { width, height } = deck.config;
    const room = view();
    const scale = Math.min(room.width / width, room.height / height);
    frame.style.width = `${Math.floor(width * scale)}px`;
    frame.style.height = `${Math.floor(height * scale)}px`;
    slide.page.style.transformOrigin = 'top left';
    slide.page.style.transform = `scale(${scale})`;
  }

  // Disabled buttons would drop the focus, so the ends are only marked.
  const mark = (button, off) => button.setAttribute('aria-disabled', String(off));

  function sync() {
    const total = deck.slides.length;
    const at = total ? index + 1 : 0;
    count.textContent = `${at} / ${total}`;
    count.setAttribute('aria-label', `${at} / ${total}，打开幻灯片目录`);
    progress.setAttribute('aria-valuemax', String(Math.max(1, total)));
    progress.setAttribute('aria-valuenow', String(at));
    progress.setAttribute('aria-valuetext', `第 ${at} 页，共 ${total} 页`);
    fill.style.width = `${total ? (at / total) * 100 : 0}%`;
    mark(prev, index <= 0);
    mark(next, index >= total - 1);
    mark(autoplay, total < 2);
    mark(panels.overview[1], !total);
    mark(count, !total);
    autoplay.setAttribute('aria-pressed', String(playing));
    setIcon(autoplay, playing ? 'pause' : 'play');
    const full = Boolean(fullscreenElement());
    fullscreen.setAttribute('aria-pressed', String(full));
    setIcon(fullscreen, full ? 'shrink' : 'expand');
    [...overviewList.querySelectorAll('button')].forEach((button, i) => {
      if (i === index) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    });
  }

  function show(target, { animate = true } = {}) {
    const total = deck.slides.length;
    if (!total) {
      frame.replaceChildren();
      sync();
      return;
    }
    index = clampIndex(target, total);
    const { page, label } = deck.slides[index];
    if (frame.firstElementChild !== page) {
      // Focus inside the old slide would be lost with it.
      if (frame.contains(document.activeElement)) rest();
      frame.replaceChildren(page);
      if (animate && !reducedMotion()) page.animate({ opacity: [0.4, 1] }, { duration: 160, easing: 'ease-out' });
    }
    fit();
    sync();
    status.textContent = `第 ${index + 1} 页，共 ${total} 页${label ? `：${label}` : ''}`;
    schedule();
  }

  function schedule() {
    clearTimeout(timer);
    if (!playing) return;
    const target = autoplayNext(index, deck.slides.length, settings.loop);
    if (target < 0) {
      playing = false;
      sync();
      status.textContent = `${status.textContent}。自动播放已结束`;
      return;
    }
    timer = setTimeout(() => show(target), settings.seconds * 1000);
  }

  function setPlaying(on) {
    playing = on && deck.slides.length > 1;
    if (playing && index === deck.slides.length - 1) show(0);
    schedule();
    sync();
  }

  function setBlank(on) {
    if (on === blank) return;
    blank = on;
    dialog.toggleAttribute('data-blank', on);
    if (on) {
      setPanel(null, { restore: false });
      if (playing) setPlaying(false);
      rest();
    }
    status.textContent = on ? '已黑屏，再按一次 B 或翻页键恢复' : `已恢复，第 ${index + 1} 页`;
  }

  /** Turning a page by hand takes over from autoplay. */
  function go(target) {
    if (!deck.slides.length) return;
    if (playing) setPlaying(false);
    show(target);
  }

  function openPanel() {
    return Object.keys(panels).find((name) => !panels[name][0].hidden) || null;
  }

  function setPanel(name, { restore = true, from = null } = {}) {
    const before = openPanel();
    if (name) returnTo = from;
    for (const [key, [panel, toggle]] of Object.entries(panels)) {
      panel.hidden = key !== name;
      toggle.setAttribute('aria-expanded', String(key === name));
    }
    if (name) {
      if (playing) setPlaying(false);
      const target = name === 'overview' ? overviewList.querySelector('[aria-current]') : fields.split;
      target?.focus({ preventScroll: true });
      if (name === 'overview' && target) {
        const panel = panels.overview[0];
        panel.scrollTop = Math.max(0, target.offsetTop - panel.clientHeight / 2);
      }
    } else if (before) {
      const back = returnTo;
      returnTo = null;
      if (restore) (back?.getClientRects().length ? back : dialog).focus({ preventScroll: true });
    }
  }

  const togglePanel = (name, from = null) => {
    if (name === 'overview' && !deck.slides.length) return;
    setPanel(openPanel() === name ? null : name, { from });
  };

  function fillOverview() {
    overviewList.replaceChildren(...deck.slides.map((slide, i) => {
      const item = document.createElement('li');
      const button = Object.assign(document.createElement('button'), { type: 'button', className: 'toc-item-btn slide-item' });
      button.dataset.slide = String(i);
      const number = Object.assign(document.createElement('span'), { className: 'slide-item-number', textContent: String(i + 1) });
      const label = Object.assign(document.createElement('span'), { className: 'slide-item-label', textContent: slide.label || `第 ${i + 1} 页` });
      button.append(number, label);
      item.append(button);
      return item;
    }));
  }

  async function layOut({ keep = 'section' } = {}) {
    if (!source) return;
    const mine = ++job;
    const sheet = slideSheet(settings, view());
    dialog.setAttribute('aria-busy', 'true');
    try {
      const result = await layOutSlides(source.article, sheet, { split: settings.split, dark, customCss: source.customCss, headings: source.headings });
      if (mine !== job || !dialog.open) return;
      const old = deck.slides[index];
      const before = old && { section: keep === 'section' ? old.section : -1, part: old.part, index, total: deck.slides.length };
      deck = { ...result, sheet };
      $('slide-split-hint').textContent = `当前按${result.rule}换页，放不下的内容自动续到下一页。`;
      const refocus = overviewList.contains(document.activeElement);
      fillOverview();
      say(result.slides.length ? '' : '文章还没有可以放映的内容。');
      if (result.slides.length < 2) playing = false;
      show(relocate(before, result.slides), { animate: false });
      if (refocus) overviewList.querySelector('[aria-current]')?.focus({ preventScroll: true });
      followShape();
    } catch (error) {
      if (mine !== job) return;
      console.warn('Slides could not be laid out', error);
      say('幻灯片排版出错，请退出后重试。');
    } finally {
      if (mine === job) dialog.removeAttribute('aria-busy');
    }
  }

  /** A sheet that follows the screen is laid out again when the screen turns. */
  function followShape() {
    if (!dialog.open || !deck.sheet) return;
    const wanted = slideSheet(settings, view());
    if (wanted.width !== deck.sheet.width || wanted.height !== deck.sheet.height) layOut();
  }

  async function enterFullscreen() {
    if (!canFullscreen() || fullscreenElement()) return;
    const root = document.documentElement;
    try {
      ownsFullscreen = true;
      await (root.requestFullscreen ? root.requestFullscreen({ navigationUI: 'hide' }) : root.webkitRequestFullscreen());
      // The show may have been closed while the browser was switching.
      if (!dialog.open) leaveFullscreen();
    } catch {
      ownsFullscreen = false;
    }
    sync();
  }

  function leaveFullscreen() {
    if (!fullscreenElement()) return;
    leavingFullscreen = true;
    ownsFullscreen = false;
    try {
      Promise.resolve(document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen()).catch(() => { leavingFullscreen = false; });
    } catch {
      leavingFullscreen = false;
    }
  }

  function toggleFullscreen() {
    if (fullscreenElement()) leaveFullscreen();
    else enterFullscreen();
  }

  function onFullscreenChange() {
    if (!fullscreenElement()) {
      // Browsers keep Escape for themselves in fullscreen. It still ends the show.
      const away = performance.now() < awayUntil || document.hidden;
      awayUntil = 0;
      const escaped = ownsFullscreen && !leavingFullscreen && !away;
      ownsFullscreen = false;
      leavingFullscreen = false;
      if (escaped && dialog.open) {
        if (openPanel()) setPanel(null);
        else close();
      }
    }
    sync();
    fit();
  }

  async function open() {
    if (dialog.open) return;
    if (isEmpty()) {
      notify('文章还没有内容，写点什么再放映');
      return;
    }
    const mine = ++session;
    active = true;
    opener = document.activeElement;
    source = null;
    deck = { slides: [], config: null, sheet: null };
    index = 0;
    playing = false;
    press = null;
    touched = false;
    blank = false;
    dialog.removeAttribute('data-blank');
    awayUntil = 0;
    frame.removeAttribute('style');
    frame.replaceChildren();
    overviewList.replaceChildren();
    status.textContent = '';
    $('slide-split-hint').textContent = '';
    fullscreen.hidden = !canFullscreen();
    setPanel(null, { restore: false });
    say('正在准备幻灯片…');
    syncFields();
    sync();
    dialog.showModal();
    rest();
    onToggle(true);
    // Fullscreen needs the click that opened the show, so it is asked for at once.
    await Promise.race([enterFullscreen(), new Promise((resolve) => setTimeout(resolve, 600))]);
    let loaded = null;
    try {
      loaded = await load();
    } catch (error) {
      console.warn('The article could not be prepared', error);
    }
    if (mine !== session || !dialog.open) return;
    if (!loaded) {
      close();
      return;
    }
    if (!hasSlides(loaded.article)) {
      close();
      notify('文章还没有内容，写点什么再放映');
      return;
    }
    source = loaded;
    dark = Boolean(loaded.dark);
    syncFields();
    await layOut();
  }

  function close() {
    if (dialog.open) dialog.close();
    cleanUp();
  }

  function cleanUp() {
    if (!active) return;
    active = false;
    session++;
    job++;
    playing = false;
    clearTimeout(timer);
    clearTimeout(resizeTimer);
    if (ownsFullscreen && fullscreenElement()) leaveFullscreen();
    source = null;
    deck = { slides: [], config: null, sheet: null };
    frame.replaceChildren();
    overviewList.replaceChildren();
    dialog.removeAttribute('aria-busy');
    setPanel(null, { restore: false });
    say('');
    const back = opener;
    opener = null;
    onToggle(false);
    if (back?.isConnected) back.focus({ preventScroll: true });
  }

  const actions = {
    next: () => go(index + 1),
    prev: () => go(index - 1),
    first: () => go(0),
    last: () => go(deck.slides.length - 1),
    fullscreen: toggleFullscreen,
    autoplay: () => { setPanel(null, { restore: false }); setPlaying(!playing); },
    overview: () => togglePanel('overview'),
    blank: () => { if (deck.slides.length) setBlank(!blank); },
    // The show is already running. The key must not reload the page.
    start: () => {
      if (openPanel()) setPanel(null, { restore: false });
      rest();
    },
    exit: () => (openPanel() ? setPanel(null) : close()),
  };

  // Capture on the window, so that no key reaches the editor behind the show.
  window.addEventListener('keydown', (event) => {
    if (!dialog.open) return;
    event.stopPropagation();
    if (isUndoKey(event)) event.preventDefault();
    if (event.isComposing) return;
    const target = event.target instanceof Element ? event.target : dialog;
    const action = keyAction(event);
    if (!action) return;
    if (blank) {
      event.preventDefault();
      if (!event.repeat) {
        setBlank(false);
        if (action === 'fullscreen') toggleFullscreen();
      }
      return;
    }
    if (action === 'start') {
      event.preventDefault();
      actions.start();
      return;
    }
    if (action !== 'exit') {
      if (target.closest('.slide-panel')) {
        if (action === 'overview' && openPanel() === 'overview') {
          event.preventDefault();
          setPanel(null);
        } else if (openPanel() === 'overview' && /^Arrow(Up|Down)$/.test(event.key)) {
          event.preventDefault();
          const items = [...overviewList.querySelectorAll('button')];
          items[clampIndex(items.indexOf(target) + (event.key === 'ArrowDown' ? 1 : -1), items.length)]?.focus();
        }
        return;
      }
      // Enter and Space press the focused control.
      if ((event.key === 'Enter' || event.key === ' ') && target.closest('button, a[href], summary')) return;
      if (event.repeat && !['next', 'prev'].includes(action)) {
        event.preventDefault();
        return;
      }
    }
    event.preventDefault();
    actions[action]();
  }, true);

  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    actions.exit();
  });
  dialog.addEventListener('close', () => { if (!dialog.open) cleanUp(); });

  const onPress = (button, run) => button.addEventListener('click', (event) => {
    run();
    // After a click the keys turn pages again.
    if (event.detail > 0 && dialog.open && !openPanel()) rest();
  });
  onPress(prev, actions.prev);
  onPress(next, actions.next);
  onPress(autoplay, actions.autoplay);
  onPress(fullscreen, actions.fullscreen);
  onPress($('slide-exit'), close);
  for (const [button, name] of [[panels.overview[1], 'overview'], [count, 'overview'], [panels.settings[1], 'settings']]) {
    button.addEventListener('click', (event) => togglePanel(name, event.detail > 0 ? null : button));
  }
  overviewList.addEventListener('click', (event) => {
    const item = event.target.closest('[data-slide]');
    if (!item) return;
    setPanel(null, { restore: false });
    rest();
    go(Number(item.dataset.slide));
  });

  panels.settings[0].addEventListener('change', (event) => {
    const before = settings;
    settings = normalizeSlideSettings({
      split: fields.split.value, size: fields.size.value, shape: fields.shape.value,
      seconds: Number(fields.seconds.value), loop: fields.loop.value === 'loop',
    });
    saveSettings(settings);
    if (settings.split !== before.split) layOut({ keep: 'share' });
    else if (event.target === fields.size || event.target === fields.shape) layOut();
  });
  darkToggle.addEventListener('click', () => {
    dark = !dark;
    syncFields();
    layOut();
  });

  const controlAt = (event) => {
    const control = event.target instanceof Element ? event.target.closest(INTERACTIVE) : null;
    return control && frame.contains(control) ? control : null;
  };
  const turnAt = (x) => {
    const box = stage.getBoundingClientRect();
    actions[clickAction(x - box.left, box.width)]();
  };

  // Touches act when the finger lifts: browsers drop the click that follows a quick swipe.
  stage.addEventListener('pointerdown', (event) => {
    touched = false;
    press = event.isPrimary && event.pointerType !== 'mouse'
      ? { x: event.clientX, y: event.clientY, id: event.pointerId, time: event.timeStamp } : null;
  });
  stage.addEventListener('pointercancel', () => { press = null; });
  stage.addEventListener('pointerup', (event) => {
    if (!press || press.id !== event.pointerId) return;
    if (blank) {
      press = null;
      touched = true;
      setBlank(false);
      return;
    }
    const dx = event.clientX - press.x;
    const dy = event.clientY - press.y;
    const held = event.timeStamp - press.time > 500;
    press = null;
    const action = swipeAction(dx, dy, stage.clientWidth);
    if (!action && controlAt(event) && !openPanel()) return;
    touched = true;
    if (openPanel()) {
      setPanel(null, { restore: false });
      rest();
    } else if (action) actions[action]();
    else if (!held && Math.hypot(dx, dy) < 16) turnAt(event.clientX);
  });
  stage.addEventListener('click', (event) => {
    // A click from the keyboard has no detail.
    if (touched && event.detail > 0) {
      touched = false;
      return;
    }
    if (blank) {
      event.preventDefault();
      setBlank(false);
      return;
    }
    if (openPanel()) {
      event.preventDefault();
      setPanel(null, { restore: false });
      rest();
      return;
    }
    const control = controlAt(event);
    if (control) {
      const href = control.getAttribute('href') || '';
      if (control.localName === 'summary') event.preventDefault();
      if (href.startsWith('#')) {
        event.preventDefault();
        const found = slideOfAnchor(deck.slides, href);
        if (found >= 0) go(found);
      } else if (href) leaveForLink();
      // After a click Space turns the page again. Media keeps its own keys.
      if (event.detail > 0 && control.matches('a[href], button, summary, label')) rest();
      return;
    }
    if (String(getSelection() || '').trim()) return;
    turnAt(event.clientX);
  });

  /** Some browsers leave fullscreen when a link opens a tab. The show stays. */
  function leaveForLink() {
    awayUntil = performance.now() + 3000;
    if (playing) setPlaying(false);
  }
  stage.addEventListener('auxclick', (event) => {
    const href = controlAt(event)?.getAttribute('href') || '';
    if (href && !href.startsWith('#')) leaveForLink();
  });

  new ResizeObserver(() => {
    if (!dialog.open) return;
    fit();
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(followShape, 200);
  }).observe(stage);

  document.addEventListener('fullscreenchange', onFullscreenChange);
  document.addEventListener('webkitfullscreenchange', onFullscreenChange);
  document.fonts?.addEventListener('loadingdone', () => {
    if (dialog.open && deck.slides[0] && fontsChangedSince(deck.slides[0].page)) layOut();
  });

  return { open, close, get isOpen() { return dialog.open; }, element: dialog };
}
