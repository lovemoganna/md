// Translation with stand-in engines. Nothing here reaches a real service.
import assert from 'node:assert/strict';
import test from 'node:test';
import { marked } from 'marked';
import {
  CAPTION_MARK, TRANSLATION_MARK, TranslationError, chunkNodes, hasChinese, parseInline, planArticle, planCaption,
  runPlans, sourceLanguage, splitCaption, splitTranslation, withCaption, withTranslation, withoutCaption, withoutTranslation,
} from '../src/markdownTranslate.js';
import {
  PROVIDERS, browserAvailability, chatEndpoint, detectLocalServer, myMemoryResult, openBrowserEngine, openChatEngine, openMyMemoryEngine, parseSegments,
} from '../src/translateEngines.js';
import { BUILTIN_TEMPLATES, DEFAULT_MARKDOWN } from '../src/defaultDoc.js';
import { derivedDigest } from '../src/publishFields.js';
import { DEFAULT_STYLE_STATE } from '../src/themes.js';
import { renderWeChatHtml } from '../src/wechatRenderer.js';

const fake = (text) => text.replace(/[\u3400-\u9fff]+/g, 'words').replace(/[，。]/g, '. ');
function engine(extra = {}, fn = fake) {
  const sent = [];
  return { placeholders: 'brace', limit: 400, sent, ...extra, async translate(texts, signal) { sent.push(...texts); return texts.map((t) => fn(t, signal)); } };
}
async function translate(md, e = engine(), options = {}) {
  const plan = planArticle(md);
  const stats = await runPlans([plan], e, { delays: [1, 1], ...options });
  return { out: plan.render(), sent: e.sent, ...stats };
}

const ARTICLE = [
  '---', 'title: 元数据', '---', '',
  '# 标题', '',
  '运行 `秘密代码()` 并计算 $x^2+y$，再看 \\(\\frac{a}{b}\\) 和[文档](https://example.com/a_(b) "题目")。', '',
  '访问 https://example.com/路径?q=1，或写信到 a.b@example.com 和 <https://example.org>。', '',
  '- 第一项 **加粗**', '  - 嵌套 *斜体* 与 ==高亮== 和 ~~删除~~', '1. 有序', '- [x] 完成', '',
  '> 引用', '> > 更深', '',
  '> [!WARNING]', '> 小心', '',
  '<!-- pagebreak -->', '',
  '<!--', '隐藏注释', '-->', '',
  '```python', '# 注释', 'print("代码")', '```', '',
  '$$', '\\text{面积} = \\pi r^2', '$$', '',
  '![示意图](assets/图.png)', '',
  '| 名称 | 值 |', '| :--- | ---: |', '| 甲 | `a` |', '',
  '<span style="color:red">红色</span>文字<br>换行', '',
  '脚注[^n]与[引用][ref]。', '',
  '[^n]: 脚注内容', '',
  '[ref]: https://example.com/ref',
].join('\n');

test('structure, code, formulas, addresses, images and comments survive', async () => {
  for (const placeholders of ['brace', 'html']) {
    const { out, sent, fallbacks } = await translate(ARTICLE, engine({ placeholders }));
    assert.equal(fallbacks, 0);
    for (const kept of [
      '# words', '`秘密代码()`', '$x^2+y$', '\\(\\frac{a}{b}\\)', '[words](https://example.com/a_(b) "题目")',
      'https://example.com/路径?q=1', 'a.b@example.com', '<https://example.org>',
      '- words **words**', '  - words *words* words ==words== words ~~words~~', '1. words', '- [x] words',
      '> words\n> > words', '> [!WARNING]\n> words', '<!-- pagebreak -->', '<!--\n隐藏注释\n-->',
      '```python\n# 注释\nprint("代码")\n```', '$$\n\\text{面积} = \\pi r^2\n$$', '![words](assets/图.png)',
      '| words | words |\n| :--- | ---: |\n| words | `a` |', '<span style="color:red">words</span>', '<br>',
      '[^n-en]', '[words][ref]', '[^n-en]: words', '[ref]: https://example.com/ref',
    ]) assert.ok(out.includes(kept), `${placeholders}: missing ${kept}\n${out}`);
    assert.ok(!out.includes('元数据'));
    const all = sent.join('\n');
    for (const secret of ['秘密代码', 'x^2', 'frac', 'example', '隐藏注释', 'print', '面积', 'assets', 'pagebreak', 'color:red', '元数据']) {
      assert.ok(!all.includes(secret), `${secret} was sent`);
    }
  }
});

// The app's own renderer, which also reads emphasis next to Chinese punctuation.
const shape = (md) => renderWeChatHtml(md, DEFAULT_STYLE_STATE).html.match(/<(?:h[1-6]|p|ul|ol|li|strong|em|code|pre|table|tr|td|th|blockquote|img|hr)\b/g);

test('built-in articles keep their Markdown shape', async () => {
  for (const md of [DEFAULT_MARKDOWN, ...BUILTIN_TEMPLATES.map((t) => t.content)]) {
    const { out } = await translate(md, engine({ machine: true, placeholders: 'html' }));
    assert.deepEqual(shape(out), shape(md));
  }
});

test('lost placeholders fall back to translating piece by piece', async () => {
  const { out, fallbacks } = await translate('先运行 `npm test` 再看**结果**。', engine({}, (t) => fake(t.replace(/\{\/?\d+\}|<[^>]+>/g, ''))));
  assert.equal(fallbacks, 1);
  assert.match(out, /words `npm test` words \*\*words\*\*/);
});

test('the second kind of placeholder rescues a lost one', async () => {
  const { out, fallbacks } = await translate('先运行 `x` 再看结果', engine({}, (t) => fake(t.replace(/\{\d+\}/g, ''))));
  assert.equal(fallbacks, 0);
  assert.equal(out, 'words `x` words');
});

test('engine output cannot add markup', async () => {
  const one = async (reply, md = '一句话') => (await translate(md, engine({}, () => reply))).out;
  assert.equal(await one('# Heading'), '\\# Heading');
  assert.equal(await one('1. First'), '1\\. First');
  assert.equal(await one('- item'), '\\- item');
  assert.equal(await one('> quote'), '\\> quote');
  assert.equal(await one('two\nlines'), 'two lines');
  assert.ok(!(await one('<img src=x onerror=alert(1)>')).includes('<img'));
  assert.ok(!(await one('<!-- pagebreak -->')).includes('<!--'));
  assert.ok(!(await one('[x](javascript:alert(1))')).includes(']('));
  assert.ok(!(await one('`code` **b**')).match(/`|(?<!\\)\*/));
  assert.equal(await one('a|b', '| 甲 |\n| --- |\n| 乙 |'), '| a\\|b |\n| --- |\n| a\\|b |');
  assert.equal(await one('pic [1]', '![图](a.png)'), '![pic 1](a.png)');
});

test('emphasis stays valid when the engine drops spaces', async () => {
  const { out } = await translate('这是**重点**内容', engine({}, () => 'This{1} key {/1}content'));
  assert.equal(out, 'This **key** content');
  assert.match(marked.parse(out), /<strong>key<\/strong>/);
});

test('machine engines get glossary labels, joined table rows and kept names', async () => {
  const e = engine({ machine: true }, (t) => fake(t).replace('DuckDB', 'duckdb'));
  const { out } = await translate('## 总结\n\n| 苹果 | 香蕉 | 是 |\n| --- | --- | --- |\n| 用 DuckDB 查询 | 1 | 否 |', e);
  assert.deepEqual(e.sent, ['苹果 | 香蕉', '用 DuckDB 查询']);
  assert.equal(out, '## Summary\n\n| Words | Words | Yes |\n| --- | --- | --- |\n| Words DuckDB words | 1 | No |');
});

test('anchors follow translated headings and the table of contents keeps its markers', async () => {
  const { out } = await translate('<!-- toc -->\n- [安装](#安装)\n<!-- /toc -->\n\n## 安装', engine({}, () => 'Install it'));
  assert.equal(out, '<!-- toc -->\n- [Install it](#install-it)\n<!-- /toc -->\n\n## Install it');
});

test('an untitled callout stays untitled', async () => {
  const { out } = await translate('> [!TIP]\n> 先测量。', engine({}, () => 'Measure first.'));
  assert.equal(out, '> [!TIP]\n> Measure first.');
});

test('the translation is appended once and can be removed', () => {
  const md = '# 标题\n\n正文';
  const once = withTranslation(md, '# Title\n\nBody');
  assert.equal(once, `${md}\n\n${TRANSLATION_MARK}\n\n<!-- pagebreak -->\n\n# Title\n\nBody\n`);
  const twice = withTranslation(once, 'Again');
  assert.equal(twice.split(TRANSLATION_MARK).length, 2);
  assert.ok(!twice.includes('Body'));
  assert.equal(splitTranslation(twice).original, md);
  assert.equal(withoutTranslation(twice), md);
  assert.equal(splitTranslation(`\`\`\`\n${TRANSLATION_MARK}\n\`\`\``).at, -1);
  assert.match(withTranslation('甲\n\n<!-- pagebreak -->\n\n乙', 'A'), /english-translation -->\n\n<!-- pagebreak -->/);
  const open = withTranslation('甲\n\n```\ncode', 'A');
  assert.ok(splitTranslation(open).at > 0);
  assert.equal(marked.lexer(open).at(-1).type, 'paragraph');
});

test('the marker is invisible and stays out of the summary', () => {
  const md = withTranslation('# 标题\n\n正文', '# Title\n\nBody');
  const { html } = renderWeChatHtml(md, DEFAULT_STYLE_STATE);
  assert.ok(!html.includes('english-translation'));
  assert.ok(html.includes('Body'));
  assert.equal(derivedDigest(md, '标题'), '正文');
});

test('the English section keeps the Chinese layout and its own labels', () => {
  const md = withTranslation(
    '## 问题\n\n> [!TIP]\n> 先测量。\n\n见注释[^池]和[文档](https://example.com/docs)。\n\n[^池]: 说明。',
    '## Problem\n\n> [!TIP]\n> Measure first.\n\nSee the note[^note] and the [docs](https://example.com/docs).\n\n[^note]: Detail.',
  );
  const { html } = renderWeChatHtml(md, { ...DEFAULT_STYLE_STATE, headingStyles: { ...DEFAULT_STYLE_STATE.headingStyles, h2: 'index-editorial' } });
  assert.ok(!html.includes('❖'));
  assert.match(html, /灵感提示/);
  assert.match(html, />Tip</);
  assert.match(html, />注释</);
  assert.match(html, />Notes</);
  assert.match(html, /\[注1\]/);
  assert.match(html, /Notes[\s\S]*\[1\]/);
  assert.doesNotMatch(html, /Notes[\s\S]*\[注1\]/);
  assert.match(html, /参考链接[\s\S]*文档/);
  assert.match(html, /References[\s\S]*docs/);
  assert.ok(html.indexOf('参考链接') < html.indexOf('Problem'));
  assert.ok(html.indexOf('注释') < html.indexOf('Problem'));
  assert.ok(html.indexOf('Problem') < html.indexOf('Notes'));
  assert.ok(html.indexOf('Problem') < html.indexOf('References'));
  assert.match(html, /data-english-start/);
  assert.deepEqual([...html.matchAll(/>(\d{2})<\/span>/g)].map((match) => match[1]), ['01', '01']);
});

test('captions keep links and hashtags', async () => {
  const plan = planCaption('分享经验 #排版设计 #Design\nhttps://example.com/x\n1、要点');
  await runPlans([plan], engine({}, (t) => t.replace('分享经验', 'Sharing').replace('排版设计', 'layout design').replace('要点', 'Point')));
  assert.equal(plan.render(), 'Sharing #LayoutDesign #Design\nhttps://example.com/x\n1. Point');
  assert.equal((await translate('# 解决方案', engine({}, () => 'Solution.'))).out, '# Solution');
  const once = withCaption('原文', 'One');
  assert.equal(once, `原文\n\n${CAPTION_MARK}\n\nOne`);
  assert.equal(withCaption(once, 'Two'), `原文\n\n${CAPTION_MARK}\n\nTwo`);
  assert.equal(withoutCaption(once), '原文');
  assert.equal(splitCaption('原文').at, -1);
});

test('languages are told apart', () => {
  assert.equal(sourceLanguage('我们这个时候'), 'zh');
  assert.equal(sourceLanguage('我們這個時候'), 'zh-Hant');
  assert.equal(planArticle('Only English `中文`').units.length, 0);
  assert.ok(!hasChinese('abc'));
});

test('long articles go out in pieces and batches', async () => {
  const long = '这是一个很长的句子，用来测试切分。'.repeat(200) + '无标点'.repeat(300);
  const chunks = chunkNodes(parseInline(long), 400);
  assert.ok(chunks.length > 8);
  assert.ok(chunks.every((c) => c.join('').length <= 400));
  assert.equal(chunks.map((c) => c.join('')).join(''), long);
  const calls = [];
  const e = { limit: 400, batchChars: 1000, batchItems: 10, concurrency: 3, async translate(t) { calls.push(t); return t.map(fake); } };
  const progress = [];
  const md = Array.from({ length: 100 }, (_, i) => `第${i}段${'内容'.repeat(30)}`).join('\n\n');
  const plan = planArticle(md);
  await runPlans([plan], e, { onProgress: (p) => progress.push(p) });
  assert.ok(calls.length > 5 && calls.every((c) => c.length <= 10 && c.join('').length <= 1000));
  assert.equal(plan.render().split('\n\n').length, 100);
  assert.equal(progress.at(-1), 1);
});

test('failures retry, stop, and resume from the cache', async () => {
  let n = 0;
  const flaky = { limit: 400, async translate([t]) { if (n++ < 2) throw new TranslationError('busy', { retry: true }); return [fake(t)]; } };
  assert.equal((await translate('你好', flaky)).out, 'words');

  const cache = new Map();
  const md = '第一段\n\n第二段';
  let calls = 0;
  const broken = { limit: 400, async translate([t]) { if (calls++) throw new TranslationError('down'); return [fake(t)]; } };
  await assert.rejects(translate(md, broken, { cache }), /down/);
  assert.equal(calls, 2);
  const again = await translate(md, engine(), { cache });
  assert.deepEqual(again.sent, ['第二段']);
  await assert.rejects(translate('你好世界', engine({}, (t) => t)), { code: 'empty' });
});

test('cancelling stops further requests', async () => {
  const controller = new AbortController();
  const e = engine({}, (t) => { controller.abort(); return fake(t); });
  await assert.rejects(translate('甲\n\n乙\n\n丙', e, { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(e.sent.length, 1);
});

const reply = (status, data) => ({ status, ok: status < 400, text: async () => JSON.stringify(data) });
const chat = (content, finish_reason = 'stop') => reply(200, { choices: [{ message: { content }, finish_reason }] });

test('the browser engine reports availability and failures', async () => {
  assert.equal(await browserAvailability('zh', {}), 'unavailable');
  assert.equal(await browserAvailability('zh', { Translator: { availability: async () => 'downloadable' } }), 'downloadable');
  let destroyed = 0;
  const scope = { Translator: { create: async (o) => ({ translate: async (t) => `${o.sourceLanguage}:${t}`, destroy: () => destroyed++ }) } };
  const e = await openBrowserEngine('zh', { scope });
  assert.deepEqual(await e.translate(['x']), ['zh:x']);
  e.close();
  assert.equal(destroyed, 1);
  const failing = (name) => ({ Translator: { create: () => Promise.reject(Object.assign(new Error('x'), { name })) } });
  await assert.rejects(openBrowserEngine('zh', { scope: failing('NotAllowedError') }), { code: 'gesture' });
  await assert.rejects(openBrowserEngine('zh', { scope: failing('NetworkError') }), { code: 'download' });
  await assert.rejects(openBrowserEngine('zh', { scope: { Translator: { create: () => new Promise(() => {}) } }, stall: 10 }), { code: 'download' });
});

test('MyMemory answers and errors are understood', async () => {
  assert.equal(myMemoryResult(200, { responseStatus: 200, responseData: { translatedText: 'It&#39;s' } }), "It's");
  assert.equal(myMemoryResult(200, { responseStatus: 200, responseData: { translatedText: 'odd' }, matches: [{ 'created-by': 'MT!', translation: 'good' }] }), 'good');
  assert.throws(() => myMemoryResult(429, null), { code: 'quota' });
  assert.throws(() => myMemoryResult(200, { responseStatus: 429, responseData: { translatedText: 'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS' } }), { code: 'quota' });
  assert.throws(() => myMemoryResult(200, { responseStatus: '403', responseData: { translatedText: 'QUERY LENGTH LIMIT' }, matches: '' }), TranslationError);
  let asked;
  const e = openMyMemoryEngine('zh-Hant', { fetcher: async (url, init) => { asked = [url, init]; return reply(200, { responseStatus: 200, responseData: { translatedText: 'Hi' } }); } });
  assert.deepEqual(await e.translate(['你好']), ['Hi']);
  assert.match(asked[0], /zh-TW%7Cen-US/);
  assert.equal(asked[1].credentials, 'omit');
});

test('a local server is found and loaded chat models come first', async () => {
  const fetcher = async (url) => {
    if (String(url).includes(':1234/')) throw new TypeError('offline');
    if (String(url).endsWith('/api/v0/models')) {
      return new Response(JSON.stringify({ data: [
        { id: 'embed', type: 'embeddings', state: 'loaded' },
        { id: 'chat-b', type: 'llm', state: 'not-loaded' },
        { id: 'chat-a', type: 'vlm', state: 'loaded' },
      ] }));
    }
    return new Response(JSON.stringify({ data: [{ id: 'embed' }, { id: 'chat-b' }, { id: 'chat-a' }] }));
  };
  const found = await detectLocalServer('', { fetcher });
  assert.equal(found.base, 'http://127.0.0.1:1235/v1');
  assert.ok(found.tried.includes('http://127.0.0.1:1234/v1'));
  assert.deepEqual(found.models.map((item) => item.id), ['chat-a', 'chat-b']);
  assert.equal(found.models[0].loaded, true);
});

test('chat addresses must be safe', () => {
  assert.equal(chatEndpoint('https://a.com/v1/').url, 'https://a.com/v1/chat/completions');
  assert.equal(chatEndpoint('https://a.com/v1/chat/completions').url, 'https://a.com/v1/chat/completions');
  assert.ok(chatEndpoint('http://localhost:1234/v1').local);
  for (const bad of ['http://a.com', 'ftp://a.com', 'https://u:p@a.com', 'nope', '']) assert.equal(chatEndpoint(bad), null);
  assert.throws(() => openChatEngine({ provider: 'deepseek' }), { code: 'config' });
  for (const p of PROVIDERS.filter((p) => p.base)) assert.ok(chatEndpoint(p.base) && p.model);
});

test('chat replies are split into segments', () => {
  assert.deepEqual(parseSegments('<think>[[1]] no</think>\n[[1]] One\nmore\n\n[[2]] Two', 2), ['One more', 'Two']);
  assert.deepEqual(parseSegments('Just text', 1), ['Just text']);
  assert.deepEqual(parseSegments('[[2]] Two', 2), [null, 'Two']);
});

test('the chat engine sends the key only to its provider and fills gaps', async () => {
  const seen = [];
  const e = openChatEngine({ provider: 'deepseek', key: 'test-key' }, {
    fetcher: async (url, init) => {
      const body = JSON.parse(init.body);
      seen.push({ url, init, body });
      const lines = body.messages[1].content.split('\n').map(fake);
      return chat(seen.length === 1 ? lines[0] : lines.join('\n'));
    },
  });
  assert.deepEqual(await e.translate(['甲', '乙', '丙']), ['words', 'words', 'words']);
  assert.equal(seen[0].url, 'https://api.deepseek.com/chat/completions');
  assert.equal(seen[0].init.headers.authorization, 'Bearer test-key');
  assert.equal(seen[0].init.redirect, 'error');
  assert.deepEqual(seen[0].body.thinking, { type: 'disabled' });
});

test('chat errors are explained without echoing the key', async () => {
  const run = (fetcher, timeout) => openChatEngine({ provider: 'deepseek', key: 'k' }, { fetcher, timeout }).translate(['甲']);
  await assert.rejects(run(async () => reply(401, { error: { message: 'bad key sk-abcdef123456' } })), (err) => err.code === 'auth' && !err.message.includes('abcdef'));
  await assert.rejects(run(async () => reply(402, {})), { code: 'balance' });
  await assert.rejects(run(async () => reply(429, {})), { code: 'rate', retry: true });
  await assert.rejects(run(async () => reply(200, {})), { code: 'format' });
  await assert.rejects(run(async () => chat('', 'content_filter')), { code: 'filter' });
  await assert.rejects(run(async () => { throw new TypeError('fetch'); }), { code: 'network', retry: true });
  await assert.rejects(run((url, init) => new Promise((_, no) => init.signal.addEventListener('abort', () => no(new Error('x')))), 10), { code: 'timeout' });
  const bodies = [];
  await run(async (url, init) => { bodies.push(JSON.parse(init.body)); return bodies.length === 1 ? reply(400, {}) : chat('[[1]] A'); });
  assert.ok(bodies[0].thinking && !bodies[1].thinking);
});
