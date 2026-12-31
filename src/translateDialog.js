/** The dialog that appends an English translation, and the bar that undoes it. */
import {
  TranslationError, planArticle, planCaption, runPlans, splitCaption, splitTranslation,
  withCaption, withTranslation, withoutCaption, withoutTranslation,
} from './markdownTranslate.js';
import {
  MYMEMORY_DAILY, MYMEMORY_HOST, PROVIDERS, browserAvailability, chatEndpoint, detectLocalServer, localProbeBases,
  openBrowserEngine, openChatEngine, openMyMemoryEngine, providerById,
} from './translateEngines.js';
import { LINKEDIN_CAPTION_LIMIT, charCount } from './publishFields.js';
import { isUndoKey } from './slideDeck.js';

const SETTINGS_KEY = 'wechat_md_studio_translate_v1';
const SECRETS_KEY = 'wechat_md_studio_translate_keys_v1';
const ENGINES = ['browser', 'mymemory', 'local', 'chat'];

const read = (key) => {
  try { const v = JSON.parse(localStorage.getItem(key) || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
};
const write = (key, value) => {
  try {
    if (value && Object.keys(value).length) localStorage.setItem(key, JSON.stringify(value));
    else localStorage.removeItem(key);
  } catch { /* The choice still holds for this visit. */ }
};
const str = (v) => (typeof v === 'string' ? v : '');

/**
 * host: { snapshot() -> { id, markdown, caption, title }, apply({ markdown, caption }),
 *         reveal(offset), notify(text), onToggle() }
 */
export function createTranslateDialog(host) {
  const $ = (id) => document.getElementById(id);
  const dialog = $('translate-modal');
  const form = $('translate-form');
  const ui = {
    doc: $('translate-doc'), meta: $('translate-meta'), existing: $('translate-existing'), options: $('translate-options'),
    engine: $('translate-engine'), chat: $('translate-chat'), local: $('translate-local'), localStatus: $('translate-local-status'),
    localModel: $('translate-local-model'), localHelp: $('translate-local-help'),
    provider: $('translate-provider'), model: $('translate-model'),
    baseField: $('translate-base-field'), base: $('translate-base'), key: $('translate-key'), remember: $('translate-remember'),
    forget: $('btn-translate-forget'), keyNote: $('translate-key-note'), captionRow: $('translate-caption-row'), caption: $('translate-caption'),
    notice: $('translate-notice'), noticeTitle: $('translate-notice-title'), noticeText: $('translate-notice-text'), hint: $('translate-hint'),
    progressBox: $('translate-progress-box'), progress: $('translate-progress'), fill: $('translate-progress-fill'), status: $('translate-status'),
    error: $('translate-error'), cancel: $('btn-translate-cancel'), start: $('btn-translate-start'),
    locate: $('btn-translate-locate'), remove: $('btn-translate-remove'),
    bar: $('translate-bar'), barText: $('translate-bar-text'), undo: $('btn-translate-undo'),
  };
  ui.provider.append(...PROVIDERS.map((p) => new Option(p.name, p.id)));

  const stored = read(SETTINGS_KEY);
  const settings = {
    engine: ENGINES.includes(stored.engine) ? stored.engine : '',
    provider: providerById(stored.provider).id,
    models: stored.models && typeof stored.models === 'object' ? { ...stored.models } : {},
    base: str(stored.base),
    localBase: str(stored.localBase),
    localModel: str(stored.localModel),
    caption: stored.caption !== false,
  };
  const saved = read(SECRETS_KEY);
  const secrets = new Map(Object.entries(saved).filter(([, v]) => str(v)));
  const remembered = new Set(secrets.keys());
  const caches = new Map();

  let doc = null;
  let job = null;
  let last = null;
  let availability = 'unavailable';
  let opening = 0;
  let resuming = false;
  let localServer = null;
  let localProbe = 0;

  const pressed = (el) => el.getAttribute('aria-pressed') === 'true';
  const press = (el, on) => el.setAttribute('aria-pressed', String(Boolean(on)));
  const preset = () => providerById(ui.provider.value);
  const endpoint = () => chatEndpoint(preset().id === 'custom' ? ui.base.value : preset().base);
  // A key belongs to one host, so changing the address never sends it elsewhere.
  const slot = () => (preset().id === 'custom' ? `custom ${endpoint()?.host || ''}` : preset().id);
  let keySlot = '';

  function storeSecrets() {
    write(SECRETS_KEY, Object.fromEntries([...secrets].filter(([k]) => remembered.has(k))));
  }
  function keepKey() {
    if (!keySlot) return;
    const value = ui.key.value.trim();
    if (value) secrets.set(keySlot, value); else secrets.delete(keySlot);
    if (pressed(ui.remember) && value) remembered.add(keySlot); else remembered.delete(keySlot);
    storeSecrets();
  }
  function loadKey() {
    keySlot = slot();
    ui.key.value = secrets.get(keySlot) || '';
    press(ui.remember, remembered.has(keySlot));
  }
  function loadProvider() {
    const p = preset();
    ui.model.value = str(settings.models[p.id]) || p.model;
    ui.model.placeholder = p.model || '模型名称';
    ui.baseField.hidden = p.id !== 'custom';
    ui.base.value = settings.base;
    loadKey();
  }

  const withCap = () => !ui.captionRow.hidden && pressed(ui.caption);
  const replacing = () => doc.at >= 0;

  function showError(text) {
    ui.error.textContent = text || '';
    ui.error.hidden = !text;
    if (text) ui.error.scrollIntoView({ block: 'nearest' });
  }

  function sync() {
    if (!doc) return;
    const engine = ui.engine.value;
    const chars = doc.plan.chars + (withCap() ? doc.captionPlan.chars : 0);
    ui.meta.textContent = `约 ${chars} 字待翻译 · 代码、公式、网址和图片原样保留`;
    ui.chat.hidden = engine !== 'chat';
    ui.local.hidden = engine !== 'local';
    let title;
    let text;
    let hint = '机器翻译可能有误，发布前请通读一遍。';
    let remote = true;
    if (engine === 'browser') {
      remote = false;
      title = '文字只在这台设备上处理';
      text = availability === 'available'
        ? '使用浏览器内置的翻译模型，正文不会上传。'
        : '使用浏览器内置的翻译模型，正文不会上传。首次使用时浏览器会下载语言包。';
      hint = '内置翻译偏直译，适合先出初稿。想要更地道的英文，可以改用大模型 API。';
    } else if (engine === 'local') {
      remote = false;
      title = '文字只发给这台电脑';
      text = localServer
        ? `由本机的模型服务 ${new URL(localServer.base).host} 处理，不会上传。`
        : '正文只发送到这台电脑上的模型，不会上传到网上。';
      hint = localServer ? '代码块、公式和链接地址不会发送。' : '连不上本机模型时，按下面的步骤打开服务后再试。';
    } else if (engine === 'mymemory') {
      title = `文字将发送给第三方 MyMemory（${MYMEMORY_HOST}）`;
      text = '这是 Translated 公司的公共翻译服务，服务器在海外。未公开或敏感的内容请勿使用。';
      hint = chars > MYMEMORY_DAILY
        ? `免费额度每天约 ${MYMEMORY_DAILY} 字，这篇可能翻译不完，建议换一种方式。`
        : `免费额度每天约 ${MYMEMORY_DAILY} 字，在中国大陆连接可能不稳定。`;
    } else {
      const target = endpoint();
      const p = preset();
      if (!target) {
        title = '文字将发送给你填写的接口';
        text = '填写以 https:// 开头的 OpenAI 兼容接口地址。';
      } else if (target.local) {
        remote = false;
        title = `文字将发送给本机服务 ${target.host}`;
        text = '由你电脑上运行的模型服务处理。';
      } else {
        title = `文字将发送给第三方${p.id === 'custom' ? '' : ` ${p.name}`}（${target.host}）`;
        text = '费用从你的 API 账户扣除，内容按该服务商的条款处理。';
      }
      hint = '代码块、公式和链接地址不会发送。';
      ui.keyNote.textContent = pressed(ui.remember)
        ? '密钥以明文保存在这个浏览器里，同一域名下的其他页面也能读到。公用电脑上请勿开启。'
        : '密钥只留在当前页面，刷新后需要重新填写。';
      ui.forget.hidden = !ui.key.value;
      ui.key.placeholder = target?.local ? '本机服务可留空' : '粘贴你的 API Key';
    }
    if (availability === 'unavailable' && engine !== 'browser') hint = `当前浏览器没有内置翻译。${hint}`;
    ui.notice.toggleAttribute('data-remote', remote);
    ui.noticeTitle.textContent = title;
    ui.noticeText.textContent = text;
    ui.hint.textContent = hint;
    const verb = replacing() ? '重新翻译' : '翻译并追加';
    ui.start.textContent = job ? '正在翻译…' : remote ? `发送并${replacing() ? '重新翻译' : '翻译'}` : verb;
    if (!job) ui.start.disabled = !doc.plan.units.length || (engine === 'local' && (!localServer || !ui.localModel.value));
  }

  async function findLocal() {
    const turn = ++localProbe;
    localServer = null;
    ui.localModel.replaceChildren();
    ui.localModel.disabled = true;
    ui.localHelp.hidden = true;
    ui.localStatus.textContent = '正在查找本机模型…';
    ui.start.disabled = true;
    sync();
    const live = !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
    const found = await detectLocalServer(settings.localBase, { timeout: 1500, promptTimeout: live ? 120000 : 1500 });
    if (turn !== localProbe || !dialog.open || ui.engine.value !== 'local') return;
    if (!found.models.length) {
      ui.localStatus.textContent = '没有找到正在运行的本机模型。';
      ui.localHelp.textContent = localHelpText('', found.tried, live);
      ui.localHelp.hidden = false;
      sync();
      return;
    }
    localServer = found;
    const loaded = found.models.filter((item) => item.loaded);
    const choices = loaded.length ? loaded : found.models;
    ui.localModel.append(...choices.map((item) => new Option(item.loaded ? item.id : `${item.id}（未加载）`, item.id)));
    ui.localModel.disabled = false;
    ui.localModel.value = choices.some((item) => item.id === settings.localModel) ? settings.localModel : choices[0].id;
    ui.localStatus.textContent = `已找到 ${new URL(found.base).host}，已加载 ${loaded.length} 个模型。`;
    ui.localHelp.textContent = localHelpText(found.base, found.tried, false);
    ui.localHelp.hidden = false;
    ui.start.disabled = !doc?.plan.units.length;
    sync();
  }

  function localHelpText(foundBase, tried, liveMiss) {
    const checked = (tried?.length ? tried : localProbeBases(settings.localBase)).join('、');
    const address = foundBase
      ? `当前找到的本机地址是 ${foundBase}。`
      : `这次查找过 ${checked}，没有收到本机服务的回复。请确认 LM Studio 已启动本地服务器，并已加载可以对话的模型。`;
    const cors = '如果服务没有返回跨域头，再到服务器设置里打开 CORS。';
    const prompt = ' Chrome 的询问原文是「lovemoganna.github.io wants to Access other apps and services on this device」，按钮是 Allow 和 Block。';
    const allow = liveMiss ? ' 没有收到本机服务回复时，请选 Allow。' : '';
    return `${address}${cors}${prompt}${allow}`;
  }

  function setBusy(busy) {
    ui.options.disabled = busy;
    ui.start.disabled = busy;
    ui.remove.disabled = busy;
    ui.locate.disabled = busy;
    ui.progressBox.hidden = !busy;
    ui.cancel.textContent = busy ? '停止翻译' : '取消';
    dialog.toggleAttribute('aria-busy', busy);
    sync();
  }

  function progress(share, text) {
    const pct = Math.round(share * 100);
    ui.fill.style.width = `${pct}%`;
    ui.progress.setAttribute('aria-valuenow', String(pct));
    if (ui.status.textContent !== text) ui.status.textContent = text;
  }

  async function open() {
    if (dialog.open) return;
    const snap = host.snapshot();
    const { original, at } = splitTranslation(snap.markdown);
    const plan = planArticle(original);
    const captionPlan = planCaption(splitCaption(snap.caption).original);
    if (!plan.units.length && at < 0) {
      host.notify(snap.markdown.trim() ? '正文里没有需要翻译的中文' : '文章还没有内容，写点什么再翻译');
      return;
    }
    const turn = ++opening;
    doc = { ...snap, at, plan, captionPlan };
    ui.doc.textContent = snap.title;
    ui.existing.hidden = at < 0;
    $('translate-title').textContent = at < 0 ? '追加英文版' : '英文版';
    ui.captionRow.hidden = !captionPlan.units.length;
    press(ui.caption, settings.caption);
    ui.provider.value = settings.provider;
    loadProvider();
    showError('');
    resuming = false;
    const state = await browserAvailability(plan.language);
    if (turn !== opening || dialog.open) return;
    availability = state;
    const local = state !== 'unavailable';
    const option = ui.engine.querySelector('option[value="browser"]');
    option.disabled = !local;
    option.textContent = local ? '浏览器内置翻译（免费，本机完成）' : '浏览器内置翻译（当前浏览器不支持）';
    ui.engine.value = settings.engine && (settings.engine !== 'browser' || local) ? settings.engine : local ? 'browser' : 'mymemory';
    setBusy(false);
    if (ui.engine.value === 'local') findLocal();
    ui.start.disabled = !plan.units.length;
    dialog.showModal();
    host.onToggle?.();
    dialog.scrollTop = 0;
    // Sending text away takes a deliberate step, so a stray Enter does nothing.
    const remote = ui.notice.hasAttribute('data-remote');
    (ui.start.disabled || replacing() ? ui.locate : remote ? ui.engine : ui.start).focus({ preventScroll: true });
  }

  function stop() {
    if (!job) return;
    job.abort();
    job = null;
    resuming = true;
    setBusy(false);
  }

  function close() {
    stop();
    if (dialog.open) dialog.close();
  }

  function unchanged() {
    const now = host.snapshot();
    return now.id === doc.id && now.markdown === doc.markdown && now.caption === doc.caption;
  }

  function commit(change, message, offset, undoLabel = '撤销译文') {
    const before = { id: doc.id, markdown: doc.markdown, caption: doc.caption };
    close();
    host.apply(change);
    const after = host.snapshot();
    last = { before, after: { markdown: after.markdown, caption: after.caption } };
    ui.bar.hidden = false;
    ui.barText.textContent = message;
    ui.undo.textContent = undoLabel;
    host.reveal(offset);
  }

  function dismiss() {
    last = null;
    ui.bar.hidden = true;
    ui.barText.textContent = '';
  }

  /** The undo in the bar is only safe while nothing else has changed. */
  function refresh() {
    if (!last) return;
    const now = host.snapshot();
    if (now.id !== last.before.id || now.markdown !== last.after.markdown || now.caption !== last.after.caption) dismiss();
  }

  async function start() {
    if (job || !doc?.plan.units.length) return;
    showError('');
    if (!unchanged()) { showError('文章在别处被修改了，请关闭后重新打开。'); return; }
    const kind = ui.engine.value;
    const controller = new AbortController();
    const { signal } = controller;
    const language = doc.plan.language;
    let engine;
    let pending;
    let cacheKey = `${kind} ${language}`;
    try {
      if (kind === 'local') {
        if (!localServer || !ui.localModel.value) throw new TranslationError('还没有找到可用的本机模型', { code: 'config' });
        const config = { provider: 'custom', base: localServer.base, model: ui.localModel.value, key: '' };
        engine = openChatEngine(config);
        settings.localBase = localServer.base;
        settings.localModel = config.model;
        cacheKey = `chat ${chatEndpoint(config.base).url} ${config.model}`;
      } else if (kind === 'chat') {
        const config = { provider: preset().id, base: ui.base.value.trim(), model: ui.model.value.trim(), key: ui.key.value.trim() };
        engine = openChatEngine(config);
        keepKey();
        settings.provider = config.provider;
        settings.models[config.provider] = config.model;
        if (config.provider === 'custom') settings.base = config.base;
        cacheKey = `chat ${endpoint().url} ${config.model}`;
      } else if (kind === 'mymemory') {
        engine = openMyMemoryEngine(language);
      } else {
        pending = openBrowserEngine(language, { signal, onDownload: (share) => { if (job === controller) progress(share, `正在准备语言包 ${Math.round(share * 100)}%`); } });
      }
    } catch (error) {
      showError(error.message);
      if (error.code === 'config') (!endpoint() ? ui.base : !ui.model.value.trim() ? ui.model : ui.key).focus();
      return;
    }
    settings.engine = kind;
    if (!ui.captionRow.hidden) settings.caption = pressed(ui.caption);
    write(SETTINGS_KEY, settings);

    job = controller;
    setBusy(true);
    ui.cancel.focus({ preventScroll: true });
    progress(0, pending ? '正在准备翻译模型…' : '正在翻译 0%');
    ui.cancel.scrollIntoView({ block: 'nearest' });
    if (!caches.has(cacheKey)) caches.set(cacheKey, new Map());
    // Asking a language model again should give a fresh translation.
    if ((kind === 'chat' || kind === 'local') && replacing() && !resuming) caches.get(cacheKey).clear();
    resuming = false;
    const cache = caches.get(cacheKey);
    const includeCaption = withCap();
    try {
      if (pending) engine = await pending;
      progress(0, '正在翻译 0%');
      const plans = includeCaption ? [doc.plan, doc.captionPlan] : [doc.plan];
      const { fallbacks } = await runPlans(plans, engine, {
        signal, cache, onProgress: (share) => { if (job === controller) progress(share, `正在翻译 ${Math.round(share * 100)}%`); },
      });
      if (job !== controller) return;
      job = null;
      setBusy(false);
      if (!unchanged()) { showError('翻译期间文章在别处被修改了，译文没有写入。请关闭后重新打开。'); return; }
      const change = { markdown: withTranslation(doc.markdown, doc.plan.render()) };
      const notes = [replacing() ? '已更新英文版。' : '已在文末追加英文版。'];
      if (includeCaption) {
        const caption = withCaption(doc.caption, doc.captionPlan.render());
        if (charCount(caption) > LINKEDIN_CAPTION_LIMIT) notes.push(`配文加上译文有 ${charCount(caption)} 字，超过 LinkedIn 的 ${LINKEDIN_CAPTION_LIMIT} 字上限，配文未改动。`);
        else { change.caption = caption; notes.push('配文也已追加译文。'); }
      }
      if (fallbacks) notes.push(`有 ${fallbacks} 处是分段翻译的，请留意语序。`);
      notes.push('发布前请通读一遍。');
      commit(change, notes.join(''), splitTranslation(change.markdown).at);
    } catch (error) {
      if (job !== controller) return;
      job = null;
      resuming = true;
      setBusy(false);
      if (!(error instanceof TranslationError)) console.warn('Translation failed', error?.name);
      const reason = error instanceof TranslationError ? error.message : '翻译出错，请重试';
      showError(`${reason}。文章没有改动${cache.size ? '，重试会接着已完成的部分继续' : ''}。`);
      ui.start.textContent = ui.notice.hasAttribute('data-remote') ? '重新发送' : '重试';
      (error.code === 'auth' ? ui.key : ui.start).focus({ preventScroll: true });
    } finally {
      engine?.close();
    }
  }

  form.addEventListener('submit', (event) => { event.preventDefault(); start(); });
  ui.engine.addEventListener('change', () => { showError(''); sync(); if (ui.engine.value === 'local') findLocal(); });
  ui.localModel.addEventListener('change', () => { settings.localModel = ui.localModel.value; sync(); });
  ui.provider.addEventListener('change', () => { keepKey(); loadProvider(); showError(''); sync(); });
  ui.base.addEventListener('input', () => {
    if (slot() !== keySlot) {
      // A key typed before the address was complete goes with that address.
      const typed = keySlot === 'custom ' ? ui.key.value : '';
      if (!typed) keepKey(); else secrets.delete(keySlot);
      loadKey();
      if (typed && !ui.key.value) ui.key.value = typed;
    }
    sync();
  });
  ui.key.addEventListener('input', sync);
  ui.key.addEventListener('change', keepKey);
  ui.remember.addEventListener('click', () => { press(ui.remember, !pressed(ui.remember)); keepKey(); sync(); });
  ui.forget.addEventListener('click', () => {
    ui.key.value = '';
    press(ui.remember, false);
    keepKey();
    sync();
    ui.key.focus();
  });
  ui.caption.addEventListener('click', () => { press(ui.caption, !pressed(ui.caption)); sync(); });
  ui.cancel.addEventListener('click', () => {
    if (!job) { close(); return; }
    stop();
    host.notify('已停止翻译，文章没有改动');
    ui.start.focus({ preventScroll: true });
  });
  $('btn-close-translate').addEventListener('click', close);
  dialog.addEventListener('cancel', (event) => {
    if (!job) return;
    event.preventDefault();
    ui.cancel.click();
  });
  dialog.addEventListener('close', () => {
    stop();
    keepKey();
    host.onToggle?.();
  });
  dialog.addEventListener('keydown', (event) => {
    if (isUndoKey(event) && !(event.target instanceof HTMLInputElement)) event.preventDefault();
  });
  ui.locate.addEventListener('click', () => { const { at } = doc; close(); host.reveal(at); });
  ui.remove.addEventListener('click', () => {
    if (!unchanged()) { showError('文章在别处被修改了，请关闭后重新打开。'); return; }
    const change = { markdown: withoutTranslation(doc.markdown) };
    if (splitCaption(doc.caption).at >= 0) change.caption = withoutCaption(doc.caption);
    commit(change, change.caption === undefined ? '已删除英文版。' : '已删除正文和配文里的英文版。', change.markdown.length, '撤销删除');
  });
  ui.undo.addEventListener('click', () => {
    refresh();
    if (!last) return;
    const { before, after } = last;
    dismiss();
    host.apply({ markdown: before.markdown, caption: before.caption !== after.caption ? before.caption : undefined }, { undo: true });
    host.notify('已撤销');
  });
  $('btn-translate-dismiss').addEventListener('click', dismiss);

  return { open, refresh, isOpen: () => dialog.open };
}
