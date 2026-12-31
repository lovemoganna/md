import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SLIDE_SETTINGS, SLIDE_SIZES, autoHeadingLevel, autoplayNext, clampIndex, clickAction, keyAction,
  findHeading, isUndoKey, normalizeSlideSettings, relocate, slideSheet, splitRule, splitSections, swipeAction,
} from '../src/slideDeck.js';
import { normalizePageConfig } from '../src/articlePages.js';
import { renderWeChatHtml } from '../src/wechatRenderer.js';
import { DEFAULT_STYLE_STATE } from '../src/themes.js';

/** 'h2 c --- | lead' describes blocks: c is content, --- a divider, | a page break. */
const blocks = (spec) => spec.split(' ').map((word) => {
  if (/^h\d$/.test(word)) return { kind: 'heading', level: Number(word[1]) };
  return { kind: { '---': 'divider', '|': 'break', lead: 'lead' }[word] || 'content' };
});
const split = (spec, mode) => splitSections(blocks(spec), mode);

test('slides start at headings and dividers', () => {
  assert.deepEqual(split('h1 c h2 c h3 c h2 c'), [[0, 1], [2, 3, 4, 5], [6, 7]]);
  assert.deepEqual(split('c --- c --- --- c ---'), [[0], [2], [5]]);
  assert.deepEqual(split('c h2 c --- h2 c'), [[0], [1, 2], [4, 5]]);
  assert.deepEqual(split('c c c'), [[0, 1, 2]]);
  assert.deepEqual(splitSections([]), []);
  assert.deepEqual(split('| |'), []);
  assert.deepEqual(split('--- | ---', 'divider'), []);
});

test('the heading level follows the article', () => {
  assert.equal(autoHeadingLevel([1, 2, 3]), 2);
  assert.equal(autoHeadingLevel([1, 3, 3, 4]), 3);
  assert.equal(autoHeadingLevel([4, 4]), 4);
  assert.equal(autoHeadingLevel([]), 2);
  assert.deepEqual(split('h1 c h3 c h3 c'), [[0, 1], [2, 3], [4, 5]]);
});

test('a title alone is a cover, a bare chapter heading stays with its first part', () => {
  assert.deepEqual(split('h1 h2 c'), [[0], [1, 2]]);
  assert.deepEqual(split('h2 h3 c h3 c', 'h3'), [[0, 1, 2], [3, 4]]);
  assert.deepEqual(split('lead h1 c h2 c'), [[0, 1, 2], [3, 4]]);
  assert.deepEqual(split('lead --- c'), [[0, 2]]);
});

test('page breaks always divide and take over in automatic mode', () => {
  assert.deepEqual(split('h1 c h2 c | c --- c'), [[0, 1, 2, 3], [5, 6, 7]]);
  assert.deepEqual(split('h2 c | c h2 c', 'h2'), [[0, 1], [3], [4, 5]]);
  assert.deepEqual(split('h2 c | c --- c', 'manual'), [[0, 1], [3, 4, 5]]);
  assert.deepEqual(split('h2 c h2 c --- c', 'divider'), [[0, 1, 2, 3], [5]]);
  assert.deepEqual(splitRule(blocks('h2 c | c')), { divider: false, level: 0 });
});

test('sheets are 16:9 except on an upright phone, and smaller on small screens', () => {
  for (const size of Object.keys(SLIDE_SIZES)) {
    const wide = slideSheet({ size }, { width: 1440, height: 850 });
    assert.equal(wide.width * 9, wide.height * 16);
    assert.ok(slideSheet({ size }, { width: 667, height: 320 }).wide);
    assert.ok(slideSheet({ size, shape: 'wide' }, { width: 375, height: 600 }).wide);
    const tall = slideSheet({ size }, { width: 375, height: 600 });
    assert.ok(!tall.wide && tall.height > tall.width);
    const kept = normalizePageConfig({ preset: 'custom', ...wide });
    assert.deepEqual([kept.width, kept.height, kept.margin], [wide.width, wide.height, wide.margin]);
    const phone = slideSheet({ size }, { width: 667, height: 320 });
    assert.equal(phone.width * 9, phone.height * 16);
    assert.ok(phone.width < wide.width);
    for (const sheet of [phone, tall, slideSheet({ size, shape: 'fill' }, { width: 2400, height: 500 })]) {
      assert.ok(sheet.width >= 240 && sheet.height >= 200 && sheet.margin >= 16);
    }
  }
});

test('stored settings fall back to defaults', () => {
  assert.deepEqual(normalizeSlideSettings(null), DEFAULT_SLIDE_SETTINGS);
  assert.deepEqual(normalizeSlideSettings({ split: 'x', size: 'toString', seconds: 0, loop: 'yes', shape: 3 }), DEFAULT_SLIDE_SETTINGS);
  assert.equal(normalizeSlideSettings({ seconds: 10, loop: true }).seconds, 10);
});

test('keys, swipes and clicks', () => {
  for (const key of ['ArrowRight', 'ArrowDown', ' ', 'PageDown', 'Enter', 'n', 'N']) assert.equal(keyAction({ key }), 'next');
  for (const key of ['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'p']) assert.equal(keyAction({ key }), 'prev');
  assert.equal(keyAction({ key: ' ', shiftKey: true }), 'prev');
  assert.deepEqual(['Home', 'End', 'Escape', 'f', 'a', 'o'].map((key) => keyAction({ key })), ['first', 'last', 'exit', 'fullscreen', 'autoplay', 'overview']);
  assert.equal(keyAction({ key: 'f', ctrlKey: true }), null);
  assert.equal(keyAction({ key: 'ArrowLeft', altKey: true }), null);
  assert.equal(keyAction({ key: 'x' }), null);
  assert.equal(swipeAction(-80, 10, 375), 'next');
  assert.equal(swipeAction(80, 10, 375), 'prev');
  assert.equal(swipeAction(10, 0, 375), null);
  assert.equal(swipeAction(60, 100, 375), null);
  assert.equal(clickAction(100, 900), 'prev');
  assert.equal(clickAction(500, 900), 'next');
});

test('autoplay stops or loops, and a new layout keeps the place', () => {
  assert.equal(autoplayNext(0, 3, false), 1);
  assert.equal(autoplayNext(2, 3, false), -1);
  assert.equal(autoplayNext(2, 3, true), 0);
  assert.equal(autoplayNext(0, 1, true), -1);
  assert.equal(clampIndex(9, 3), 2);
  const after = [{ section: 0, part: 0 }, { section: 1, part: 0 }, { section: 1, part: 1 }, { section: 2, part: 0 }];
  assert.equal(relocate({ section: 1, part: 5, index: 7, total: 9 }, after), 2);
  assert.equal(relocate({ section: -1, part: 0, index: 5, total: 10 }, after), 2);
  assert.equal(relocate(null, after), 0);
});

test('clicker keys and keys hidden by an input method', () => {
  assert.equal(keyAction({ key: 'F5' }), 'start');
  assert.equal(keyAction({ key: 'F5', shiftKey: true }), 'start');
  assert.equal(keyAction({ key: 'F5', ctrlKey: true }), null);
  for (const key of ['b', 'B', '.', '。']) assert.equal(keyAction({ key }), 'blank');
  assert.equal(keyAction({ key: 'Process', code: 'KeyN' }), 'next');
  assert.equal(keyAction({ key: 'Process', code: 'Period' }), 'blank');
  assert.equal(keyAction({ key: 'Process', code: 'Escape' }), 'exit');
  assert.equal(keyAction({ key: 'т', code: 'KeyN' }), 'next');
  assert.equal(keyAction({ key: 'x', code: 'KeyN' }), null);
  assert.equal(keyAction({ key: 'Process', code: 'constructor' }), null);
  assert.equal(keyAction({}), null);
  assert.ok(isUndoKey({ key: 'z', ctrlKey: true }) && isUndoKey({ key: 'Z', metaKey: true }));
  assert.ok(!isUndoKey({ key: 'z' }) && !isUndoKey({ key: 'c', ctrlKey: true }));
});

test('anchors find their heading', () => {
  const headings = ['Getting Started', '第二节：方法', '小结', '小结'];
  assert.equal(findHeading('getting-started', headings), 0);
  assert.equal(findHeading('第二节方法', headings), 1);
  assert.equal(findHeading('小结-1', headings), 3);
  assert.equal(findHeading('org1a2b', headings, '小结'), 2);
  assert.equal(findHeading('missing', headings, '别处'), -1);
});

test('links are live on slides only', () => {
  const md = '[外链](https://example.com) https://example.org [锚点](#part)\n\n## Part';
  const article = renderWeChatHtml(md, DEFAULT_STYLE_STATE);
  assert.equal(article.footnotesCount, 1);
  assert.match(article.html, /article-footnotes/);
  assert.match(article.html, /article-anchor/);
  assert.doesNotMatch(article.html, /<a /);
  const live = renderWeChatHtml(md, DEFAULT_STYLE_STATE, { liveLinks: true });
  assert.equal(live.footnotesCount, 0);
  assert.doesNotMatch(live.html, /article-footnotes|data-link-note|article-anchor/);
  for (const href of ['https://example.com', 'https://example.org', '#part']) assert.ok(live.html.includes(`<a href="${href}"`), href);
  assert.equal(renderWeChatHtml(md, DEFAULT_STYLE_STATE).html, article.html);
});