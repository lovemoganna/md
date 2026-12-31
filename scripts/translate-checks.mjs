// Runs inside the editor for test/pageLayout.test.js. Every translation service here is a stand-in.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const $ = (id) => document.getElementById(id);
const realFetch = window.fetch.bind(window);
const MARK = '<!-- english-translation -->';
const DOC = '# 标题\n\n第一段正文 `code`。\n\n第二段正文。';

async function until(read, what, timeout = 15000) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}. Error: ${$('translate-error')?.textContent} Toast: ${$('toast-root')?.textContent}`);
    await sleep(30);
  }
}

const fake = (text) => text.replace(/[\u3400-\u9fff]+/g, 'words').replace(/[，。]/g, '.');
const json = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const memory = (text) => json(200, { responseStatus: 200, responseData: { translatedText: text } });
const completion = (body, fn = fake) => json(200, { choices: [{ message: { content: body.messages[1].content.split('\n').map(fn).join('\n') }, finish_reason: 'stop' }] });
const hang = (signal) => new Promise((_, no) => signal.addEventListener('abort', () => no(new DOMException('stop', 'AbortError'))));

let service;
let calls;
window.fetch = async (url, init = {}) => {
  const target = new URL(url, location.href);
  if (target.origin === location.origin) return realFetch(url, init);
  const call = { host: target.host, q: target.searchParams.get('q'), init, body: init.body ? JSON.parse(init.body) : null };
  calls.push(call);
  return service(call);
};
const working = (call) => (call.body ? completion(call.body) : memory(fake(call.q)));
const useTranslator = (value) => Object.defineProperty(window, 'Translator', { value, configurable: true, writable: true });

function write(text, id = 'md-editor-input') {
  $(id).value = text;
  $(id).dispatchEvent(new Event('input', { bubbles: true }));
}
const text = () => $('md-editor-input').value;
const caption = () => $('input-publish-caption').value;
const count = (s, part) => s.split(part).length - 1;
function choose(id, value) { $(id).value = value; $(id).dispatchEvent(new Event('change', { bubbles: true })); }
async function open(engine) {
  $('btn-translate').click();
  await until(() => $('translate-modal').open, 'the dialog');
  if (engine) choose('translate-engine', engine);
}
const start = () => $('btn-translate-start').click();
const done = () => until(() => !$('translate-modal').open, 'the translation');
const failed = () => until(() => !$('translate-error').hidden && $('translate-error').textContent, 'an error');
const stored = () => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });

let serial = 0;
async function fresh(doc = DOC, cap = '') {
  // A new wording each time, so nothing comes from the cache.
  serial++;
  write(`${doc === DOC ? doc.replace(/。/g, `${serial}。`) : doc}\n\n结尾${serial}`);
  write(cap, 'input-publish-caption');
  calls = [];
  service = working;
  useTranslator(undefined);
  await sleep(50);
  return text();
}
const expect = (pairs) => Object.entries(pairs).filter(([, ok]) => !ok).map(([name]) => name);

const checks = {
  async nothingToTranslate() {
    write('Only English here.');
    $('btn-translate').click();
    await until(() => $('toast-root').textContent.includes('没有需要翻译的中文'), 'a refusal');
    return expect({ 'dialog opened': !$('translate-modal').open });
  },
  async browserDefault() {
    const before = await fresh();
    let destroyed = false;
    useTranslator({ availability: async () => 'available', create: async () => ({ translate: async (t) => fake(t), destroy: () => { destroyed = true; } }) });
    await open();
    const picked = $('translate-engine').value;
    const focused = document.activeElement?.id;
    start();
    await done();
    return expect({
      'browser engine not chosen': picked === 'browser',
      'start not focused': focused === 'btn-translate-start',
      'original changed': text().startsWith(before),
      'no translation': text().includes('# Words') && text().includes('`code`'),
      'preview not updated': $('wechat-article-root').textContent.includes('Words'),
      'sent something': calls.length === 0,
      'translator left open': destroyed,
    });
  },
  async consentAndUndo() {
    const before = await fresh(DOC, '分享一下 #写作');
    await open();
    const notice = $('translate-notice').textContent;
    const label = $('btn-translate-start').textContent;
    const quiet = calls.length === 0;
    const focused = document.activeElement?.id;
    start();
    await done();
    const added = text().includes(MARK) && caption().includes('#Words');
    $('btn-translate-undo').click();
    return expect({
      'no notice': notice.includes('第三方') && notice.includes('api.mymemory.translated.net'),
      'unclear button': label === '发送并翻译',
      'sent before consent': quiet,
      'Enter would send': focused !== 'btn-translate-start',
      'not appended': added,
      'undo failed': text() === before && caption() === '分享一下 #写作',
      'bar stayed': $('translate-bar').hidden,
    });
  },
  async editorUndo() {
    const before = await fresh();
    await open('mymemory');
    start();
    await done();
    $('md-editor-input').focus();
    document.execCommand('undo');
    await sleep(50);
    return expect({ 'editor undo failed': text() === before, 'bar stayed': $('translate-bar').hidden });
  },
  async onlyOnce() {
    const before = await fresh(DOC, '配文内容');
    await open('mymemory');
    start();
    start();
    await done();
    await open();
    const shown = !$('translate-existing').hidden;
    start();
    await done();
    const once = count(text(), MARK) === 1 && count(caption(), '— English —') === 1;
    await open();
    $('btn-translate-remove').click();
    await done();
    const removed = text() === before && caption() === '配文内容';
    $('btn-translate-undo').click();
    return expect({ 'existing not shown': shown, 'appended twice': once, 'not removed': removed, 'removal not undone': text().includes(MARK) });
  },
  async cancel() {
    const before = await fresh();
    service = (call) => hang(call.init.signal);
    await open('mymemory');
    start();
    await until(() => calls.length, 'a request');
    const busy = !$('translate-progress-box').hidden && $('translate-options').disabled;
    $('btn-translate-cancel').click();
    await sleep(50);
    const stopped = calls.every((c) => c.init.signal.aborted) && $('translate-modal').open && !$('btn-translate-start').disabled;
    calls = [];
    start();
    await until(() => calls.length, 'a second request');
    $('btn-close-translate').click();
    await sleep(50);
    return expect({ 'no progress': busy, 'not stopped': stopped, 'closing did not stop': calls.every((c) => c.init.signal.aborted), changed: text() === before });
  },
  async failureAndRetry() {
    const before = await fresh();
    let n = 0;
    service = (call) => (n++ === 0 ? working(call) : json(429, { responseStatus: 429, quotaFinished: true }));
    await open('mymemory');
    start();
    const error = await failed();
    const first = calls[0].q;
    const untouched = text() === before;
    calls = [];
    service = working;
    start();
    await done();
    return expect({ 'quota not explained': error.includes('额度'), changed: untouched, 'asked again': !calls.some((c) => c.q === first), 'retry failed': text().includes(MARK) });
  },
  async changedMeanwhile() {
    await fresh();
    let release;
    const gate = new Promise((r) => { release = r; });
    service = async (call) => { await gate; return working(call); };
    await open('mymemory');
    start();
    await until(() => calls.length, 'a request');
    write('别处改过的内容');
    release();
    const error = await failed();
    $('btn-close-translate').click();
    return expect({ 'not explained': error.includes('修改'), overwritten: text() === '别处改过的内容' });
  },
  async localModel() {
    await fresh();
    service = (call) => {
      if (String(call.host).includes('1234')) throw new TypeError('offline');
      if (!call.body) return json(200, { data: [{ id: 'local-chat' }] });
      return completion(call.body);
    };
    await open('local');
    await until(() => $('translate-local-model').value === 'local-chat', 'the local model');
    const notice = $('translate-notice').textContent;
    start();
    await done();
    const call = calls.find((item) => item.body);
    return expect({
      'text left the computer': notice.includes('这台电脑') && !notice.includes('第三方'),
      'wrong host': call?.host === '127.0.0.1:1235',
      'model missing': call?.body?.model === 'local-chat',
      'key sent': !call?.init?.headers?.authorization,
      'not appended': text().includes(MARK),
      'found address missing': $('translate-local-help').textContent.includes('127.0.0.1:1235'),
      'chrome prompt missing': $('translate-local-help').textContent.includes('lovemoganna.github.io wants to Access other apps and services on this device'),
    });
  },
  async chatKey() {
    await fresh();
    await open('chat');
    choose('translate-provider', 'deepseek');
    start();
    const missing = await failed();
    write('test-secret-value', 'translate-key');
    service = () => json(401, { error: { message: 'invalid' } });
    start();
    await until(() => $('translate-error').textContent.includes('拒绝'), 'an auth error');
    service = working;
    start();
    await done();
    const call = calls.at(-1);
    const kept = !stored().includes('test-secret-value');
    await open('chat');
    const inMemory = $('translate-key').value === 'test-secret-value';
    choose('translate-provider', 'bailian');
    const separate = $('translate-key').value === '';
    choose('translate-provider', 'deepseek');
    $('translate-remember').click();
    const saved = stored().includes('test-secret-value');
    $('btn-translate-forget').click();
    const forgotten = !stored().includes('test-secret-value') && !$('translate-key').value;
    $('btn-close-translate').click();
    return expect({
      'missing key accepted': missing.includes('API Key'),
      'wrong request': call.host === 'api.deepseek.com' && call.init.headers.authorization === 'Bearer test-secret-value',
      'code was sent': !call.init.body.includes('`code`'),
      'key stored by default': kept, 'key lost': inMemory, 'key shared': separate, 'key not saved': saved, 'key not forgotten': forgotten,
    });
  },
  async longArticle() {
    const doc = Array.from({ length: 120 }, (_, i) => `第${i}段，${'这是一段比较长的正文内容。'.repeat(4)}`).join('\n\n');
    await fresh(doc);
    await open('chat');
    write('another-test-value', 'translate-key');
    start();
    await done();
    return expect({ 'not batched': calls.length > 2, 'lost paragraphs': count(text(), 'words') >= 120 * 5 });
  },
  async captionTooLong() {
    const cap = '很长的配文'.repeat(400);
    await fresh(DOC, cap);
    service = (call) => memory('long words '.repeat(call.q.length > 100 ? 150 : 1));
    await open('mymemory');
    start();
    await done();
    return expect({ 'caption overflowed': caption() === cap, 'not explained': $('translate-bar-text').textContent.includes('上限') });
  },
};

async function run() {
  await until(() => $('wechat-article-root') && document.querySelector('[data-doc-id]'), 'the editor');
  const results = {};
  for (const [name, check] of Object.entries(checks)) {
    try { results[name] = await check(); } catch (error) { results[name] = [`${error.message}\n${error.stack}`]; }
    if ($('translate-modal').open) $('btn-close-translate').click();
    await sleep(20);
  }
  return results;
}

run().catch((error) => ({ setup: [String(error.stack || error)] }))
  .then((results) => realFetch('/__results', { method: 'POST', body: JSON.stringify(results) }));
