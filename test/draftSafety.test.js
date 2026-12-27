import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { DEFAULT_STYLE_STATE } from '../src/themes.js';
import { renderWeChatHtml } from '../src/wechatRenderer.js';
import { countPrivateImages, flattenNestedLists } from '../src/wechatPublish.js';
import { createDocStore, mergeDrafts } from '../src/docStore.js';
import { mergeStyle } from '../src/styleState.js';
import { decodeText } from '../src/textDecoding.js';

const KEY = 'docs';
function memoryStorage(initial) {
  const values = new Map(initial === undefined ? [] : [[KEY, initial]]);
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}
const draft = (id, content = '') => ({ id, title: id, content });

test('two tabs on one library see each other\'s drafts', () => {
  const storage = memoryStorage(JSON.stringify([draft('a')]));
  const first = createDocStore(storage, KEY);
  const second = createDocStore(storage, KEY);
  first.load([]);
  second.load([]);
  first.write([draft('new'), draft('a')]);
  assert.deepEqual(first.readChanges(), []);
  const { docs, ahead } = mergeDrafts(second.readChanges(), [{ ...draft('a', '修改'), updatedAt: 5 }]);
  assert.deepEqual(docs.map((doc) => [doc.id, doc.content]), [['new', ''], ['a', '修改']]);
  assert.equal(ahead, true);
});

test('a damaged library is kept as a draft', () => {
  const damaged = '[{"id":"a","content":"珍贵文稿';
  const { docs, recovered } = createDocStore(memoryStorage(damaged), KEY).load([draft('template')]);
  assert.equal(recovered, true);
  assert.equal(docs[0].content, damaged);
  assert.equal(docs[1].id, 'template');
});

test('templates load on first use and without storage', () => {
  assert.equal(createDocStore(memoryStorage(), KEY).load([draft('t')]).docs[0].id, 't');
  assert.deepEqual(createDocStore(null, KEY).load([draft('t')]), { docs: [draft('t')], recovered: false });
});

test('unusable style values fall back to defaults', () => {
  const style = mergeStyle({
    primaryColor: 123, fontSize: '"><img>', customCss: 5, headingStyles: null, componentFonts: { body: 7, code: 'mono' },
    codeTheme: 'missing', articleScale: 'x', fontFamily: {}, headerTag: '我的栏目', unknown: 1,
  });
  for (const key of ['primaryColor', 'fontSize', 'customCss', 'headingStyles', 'codeTheme', 'articleScale', 'fontFamily']) {
    assert.deepEqual(style[key], DEFAULT_STYLE_STATE[key], key);
  }
  assert.equal(style.componentFonts.code, 'mono');
  assert.equal(style.headerTag, '我的栏目');
  assert.equal('unknown' in style, false);
  assert.deepEqual(mergeStyle(), mergeStyle(null));
});

test('text files decode as UTF-8, UTF-16 and GB18030', () => {
  assert.equal(decodeText(new TextEncoder().encode('\ufeff# 标题')), '# 标题');
  assert.equal(decodeText(Uint8Array.from([0xd6, 0xd0, 0xce, 0xc4])), '中文');
  assert.equal(decodeText(Uint8Array.from([0xff, 0xfe, 0x2d, 0x4e])), '中');
  assert.equal(decodeText(Uint8Array.from([0xfe, 0xff, 0x4e, 0x2d])), '中');
});

test('nested lists keep the written order and numbering', () => {
  const { document } = parseHTML(`<!DOCTYPE html><html><body>${renderWeChatHtml('1. 一\n   - 点甲\n   - 点乙\n\n   续段\n   1. 子一\n2. 二\n3. 三', DEFAULT_STYLE_STATE).html}</body></html>`);
  flattenNestedLists(document);
  assert.equal(document.querySelectorAll('li ul, li ol').length, 0);
  assert.equal(document.body.textContent.replace(/\s+/g, ''), '一点甲点乙续段子一二三');
  const items = [...document.querySelector('ol').children].filter((node) => node.nodeName === 'LI');
  assert.deepEqual(items.map((item) => item.getAttribute('value')), [null, null, '2', null]);
  assert.equal(items[1].style.listStyleType, 'none');
});

test('images without a public address are counted', () => {
  const { document } = parseHTML(`<!DOCTYPE html><html><body>${['https://a.com/1.png', '//a.com/2.png', '/local.png', 'C:\\a.png', 'data:image/png;base64,AA', 'http://localhost/a.png', 'http://192.168.1.2/a.png']
    .map((src) => `<img src="${src}">`).join('')}</body></html>`);
  assert.equal(countPrivateImages(document), 5);
});

test('the newest edit wins whichever tab writes last', () => {
  const older = { ...draft('a', '旧'), updatedAt: 1 };
  const newer = { ...draft('a', '新'), updatedAt: 2 };
  assert.deepEqual(mergeDrafts([older], [newer]), { docs: [newer], ahead: true });
  assert.deepEqual(mergeDrafts([newer], [older]), { docs: [newer], ahead: false });
  // Written by a version without edit times.
  assert.deepEqual(mergeDrafts([draft('a', '旧')], [newer]).docs, [newer]);
});

test('only recorded deletions remove drafts, and later edits outlive them', () => {
  const local = [{ ...draft('new'), updatedAt: 9 }, draft('a'), { ...draft('b'), updatedAt: 3 }, { ...draft('c'), updatedAt: 8 }];
  const deletions = [{ id: 'b', at: 5 }, { id: 'c', at: 5 }];
  assert.deepEqual(mergeDrafts([draft('a')], local, deletions).docs.map((doc) => doc.id), ['new', 'c', 'a']);
  const brought = mergeDrafts([draft('a'), local[2]], [draft('a')], deletions);
  assert.deepEqual([brought.docs.map((doc) => doc.id), brought.ahead], [['a'], true]);
});

test('clearing storage does not count as saved', () => {
  const storage = memoryStorage();
  const store = createDocStore(storage, KEY);
  store.write([draft('a')]);
  storage.setItem(KEY, '');
  store.write([draft('a')]);
  assert.match(storage.getItem(KEY), /"a"/);
});

test('unusable entries move to a recovery draft next to the good ones', () => {
  const stored = JSON.stringify([draft('a', '好'), { title: '没有编号', content: '甲' }, { id: 7, content: '乙' }, null]);
  const { docs, recovered } = createDocStore(memoryStorage(stored), KEY).load([]);
  assert.equal(recovered, true);
  assert.equal(docs.length, 2);
  assert.match(docs[1].content, /没有编号[\s\S]*乙/);
});

test('one damaged byte does not garble a UTF-8 file, and line endings are unified', () => {
  const bytes = new TextEncoder().encode('第一行中文内容\r\n第二行中文内容');
  bytes[4] = 0xff;
  const decoded = decodeText(bytes);
  assert.match(decoded, /行中文内容\n第二行中文内容$/);
});

test('lists under task items are flattened too', () => {
  const { document } = parseHTML(`<!DOCTYPE html><html><body>${renderWeChatHtml('- [x] 任务\n  - 子项\n- [ ] 下一项', DEFAULT_STYLE_STATE).html}</body></html>`);
  flattenNestedLists(document);
  assert.equal(document.querySelectorAll('li ul').length, 0);
  assert.equal(document.body.textContent.replace(/\s+/g, ''), '✓任务子项下一项');
});
