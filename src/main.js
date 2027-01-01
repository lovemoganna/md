// ============================================================================
// WeChat Markdown Studio — Main Controller & MECE Customization Engine
// ============================================================================

import './tokens.css';
import './style.css';
import './preview.css';
import {
  THEME_PRESETS,
  FONT_FAMILIES,
  DEFAULT_COMPONENT_FONTS,
  COMPONENT_STYLE_OPTIONS,
  COMPONENT_STYLE_DEFAULTS,
  componentStyleValue,
  FONT_SIZES,
  LINE_HEIGHTS,
  PARAGRAPH_SPACINGS,
  LETTER_SPACINGS,
  LINK_COLOR_MODES,
  QUOTE_BG_MODES,
  COLOR_SWATCHES,
  HEADING_STYLES,
  TABLE_STYLES,
  HR_STYLES,
  IMAGE_STYLES,
  CALLOUT_STYLES,
  FOOTER_CARD_STYLES,
  CODE_THEMES,
  DEFAULT_STYLE_STATE,
} from './themes.js';
import { COMPONENT_SPECIMENS } from './componentSpecimens.js';
import { DEFAULT_MARKDOWN, BUILTIN_TEMPLATES } from './defaultDoc.js';
import { badgeColors, countUnreadableText, parseColor, readableOn } from './articleContrast.js';
import { renderWeChatHtml, applyPanguSpacing, loadCodeHighlighter, loadMathRenderer, isExternalLink } from './wechatRenderer.js';
import { useWeChatCodeSnippets, prepareCodeCards, appendExternalLinkReferences, flattenNestedLists, countPrivateImages } from './wechatPublish.js';
import { mergeStyle, normalizedArticleScale } from './styleState.js';
import { preparePosterFonts } from './posterFonts.js';
import { createDocStore, editTime, mergeDrafts } from './docStore.js';
import { sanitizeArticle, scopeCustomCss, scopePageCss } from './articleSafety.js';
import { decodeText } from './textDecoding.js';
import { DEFAULT_PAGE_CONFIG, normalizePageConfig, pagePixels, paginateLoadedArticle, settleFonts } from './articlePages.js';
import { holdLocalImages, referencedAssets, resolveLocalImages, storeImage, waitForImages, readAsset, assetUrl } from './localImages.js';
import { findNextIndex, replaceAllText } from './editorFind.js';
import { bindEditorHighlight } from './editorHighlight.js';
import { collectOutline, formatMarkdown, hasTocBlock, headingOffset, upsertToc } from './markdownFormat.js';
import {
  LINKEDIN_CAPTION_LIMIT,
  WECHAT_DIGEST_LIMIT,
  WECHAT_TITLE_LIMIT,
  charCount,
  publishCheck,
  resolvePublishCaption,
  resolvePublishCover,
  resolvePublishDigest,
  resolvePublishTitle,
  withBaseTitle,
} from './publishFields.js';
import { pageFilename, renderPages } from './pageExport.js';
import { createExportLock } from './exportLock.js';
import { createExportImages, missingImagesWarning } from './exportImages.js';
import { pdfFromPageImages } from './pagePdf.js';
import { zipStore } from './zipStore.js';
import { createSlideshow } from './slideshow.js';
import { createTranslateDialog } from './translateDialog.js';

const STORAGE_KEY_DEFAULT_STYLE = 'wechat_md_studio_style_v2';
const STORAGE_KEY_ACTIVE_DOC = 'wechat_md_studio_active_doc_v2';
const STORAGE_KEY_DOCS = 'wechat_md_studio_docs_v2';
const STORAGE_KEY_LINK_NOTES = 'wechat_md_studio_link_notes_v1';
const STORAGE_KEY_USER_PRESETS = 'wechat_md_studio_user_presets_v2';
const STORAGE_KEY_PAGE = 'wechat_md_studio_page_v1';

const docStore = createDocStore(localStorageOrNull(), STORAGE_KEY_DOCS);
const articleMetric = /^(?:font-size|line-height|letter-spacing|text-indent|text-underline-offset|(?:row-|column-)?gap|(?:margin|padding|border)(?:-|$))/;

// Reading the property throws when the browser blocks site data.
function localStorageOrNull() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function loadInitialStyle() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_DEFAULT_STYLE);
    if (raw) {
      const style = mergeStyle(JSON.parse(raw));
      if (!localStorage.getItem(STORAGE_KEY_LINK_NOTES)) {
        // Saved before link notes became the default. Turning them off later stays.
        style.footnoteLinks = true;
        localStorage.setItem(STORAGE_KEY_DEFAULT_STYLE, JSON.stringify(style));
      }
      localStorage.setItem(STORAGE_KEY_LINK_NOTES, '1');
      return style;
    }
    localStorage.setItem(STORAGE_KEY_LINK_NOTES, '1');
  } catch {
    // Use the theme defaults when local storage is unavailable.
  }
  return mergeStyle();
}

function loadUserPresets() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_USER_PRESETS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter((preset) => typeof preset?.id === 'string');
    }
  } catch {
    // ignore
  }
  return [
    {
      id: 'preset-monocle',
      name: '琥珀暖刊',
      color: '#8B3A3A',
      style: {
        ...DEFAULT_STYLE_STATE,
        themeId: 'magazine',
        fontFamily: 'serif',
        fontSize: '15px',
        lineHeight: '1.9',
        primaryColor: '#8B3A3A',
        tableStyle: 'academic',
        hrStyle: 'diamond',
      },
    },
  ];
}

const compactWorkspace = matchMedia('(max-width: 759px)');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const initialDefaultStyle = loadInitialStyle();
const loadedDocs = docStore.load(structuredClone(BUILTIN_TEMPLATES));
const withStyle = (doc, fallback) => ({
  ...withBaseTitle(doc, BUILTIN_TEMPLATES.find((template) => template.id === doc.id)),
  style: mergeStyle(doc.style ?? fallback),
});
const initialDocs = loadedDocs.docs.map((doc) => withStyle(doc, initialDefaultStyle));
let initialDoc = initialDocs[0];
try {
  // Each tab reopens its own draft. A new tab starts with the last one used.
  const lastId = sessionStorage.getItem(STORAGE_KEY_ACTIVE_DOC) ?? localStorage.getItem(STORAGE_KEY_ACTIVE_DOC);
  initialDoc = initialDocs.find((doc) => doc.id === lastId) || initialDoc;
} catch {
  // The editor remains usable when browser storage is unavailable.
}

const canvasWidths = { mobile: 420, plus: 540, pc: 677 };
const zoomSteps = [50, 67, 75, 90, 100, 110, 125, 150, 175, 200, 250];

const state = {
  style: mergeStyle(initialDoc.style),
  defaultStyle: initialDefaultStyle,
  docs: initialDocs,
  activeDocId: initialDoc.id,
  markdown: initialDoc.content ?? DEFAULT_MARKDOWN,
  userPresets: loadUserPresets(),
  deviceWidth: 'mobile', // 'mobile' | 'plus' | 'pc'
  previewZoom: 100,
  fitPreviewWidth: false,
  simChrome: false,
  simDark: false,
  sidebarOpen: false,
  viewMode: 'split',
  previousViewMode: 'split',
  proofBaseline: null,
  beforeProof: false,
  activeComponent: 'heading',
  componentIndex: -1,
  specimenActive: false,
  documentScroll: 0,
  lastToc: [],
  removedTags: [],
  frontMatterHidden: false,
};

// DOM References
const dom = {
  appShell: document.getElementById('app-shell'),
  sidebar: document.getElementById('doc-outline-sidebar'),
  btnToggleSidebar: document.getElementById('btn-toggle-sidebar'),
  docListContainer: document.getElementById('doc-list-container'),
  tocListContainer: document.getElementById('toc-list-container'),
  tocCountBadge: document.getElementById('toc-count-badge'),
  btnNewDoc: document.getElementById('btn-new-doc'),
  btnInsertToc: document.getElementById('btn-insert-toc'),
  btnFormatMarkdown: document.getElementById('btn-format-markdown'),

  editorInput: document.getElementById('md-editor-input'),
  previewPane: document.getElementById('preview-pane'),
  previewContent: document.getElementById('wechat-preview-content'),
  previewScroll: document.getElementById('preview-scroll-container'),
  canvasCard: document.getElementById('wechat-canvas-card'),
  zoomStage: document.getElementById('preview-zoom-stage'),
  zoomOut: document.getElementById('btn-zoom-out'),
  zoomIn: document.getElementById('btn-zoom-in'),
  zoomReset: document.getElementById('btn-zoom-reset'),
  zoomFit: document.getElementById('btn-zoom-fit'),
  zoomStatus: document.getElementById('preview-zoom-status'),
  previewDimensions: document.getElementById('preview-dimensions'),
  simHeader: document.getElementById('wechat-sim-header'),
  simFooter: document.getElementById('wechat-sim-footer'),
  docStatsPill: document.getElementById('doc-stats-pill'),
  customCssTag: document.getElementById('user-custom-css-tag'),

  // Top Bar Controls
  btnViewSplit: document.getElementById('btn-view-split'),
  btnViewPreview: document.getElementById('btn-view-preview'),
  btnSimChrome: document.getElementById('btn-sim-chrome'),
  btnSimDark: document.getElementById('btn-sim-dark'),
  btnCopyWeChat: document.getElementById('btn-copy-wechat'),
  btnPublishModal: document.getElementById('btn-publish-modal'),
  btnToggleDrawer: document.getElementById('btn-toggle-style-drawer'),
  btnScrollTop: document.getElementById('btn-scroll-top'),
  btnCompareStyle: document.getElementById('btn-compare-style'),
  styleDrawer: document.getElementById('style-drawer'),
  proofInfo: document.getElementById('proof-info'),
  proofVersion: document.getElementById('proof-version'),
  proofType: document.getElementById('proof-type'),
  btnComponentSpecimen: document.getElementById('btn-component-specimen'),
  btnLocateComponent: document.getElementById('btn-locate-component'),
  selectComponent: document.getElementById('select-component'),
  articleScale: document.getElementById('select-article-scale'),
  btnRevertComponent: document.getElementById('btn-revert-component'),
  componentOccurrences: document.getElementById('component-occurrences'),
  componentPosition: document.getElementById('component-position'),
  btnComponentPrevious: document.getElementById('btn-component-previous'),
  btnComponentNext: document.getElementById('btn-component-next'),
  componentOptions: document.querySelectorAll('[data-component-option]'),
  componentButtons: document.querySelectorAll('[data-component]'),
  componentPanels: document.querySelectorAll('[data-component-panel]'),

  // Style Drawer Sections
  ctrlThemeMain: document.getElementById('ctrl-theme-main'),
  ctrlThemeGallery: document.getElementById('ctrl-theme-gallery'),
  btnExploreThemes: document.getElementById('btn-explore-themes'),
  galleryThemesBox: document.getElementById('gallery-themes-box'),
  themeSubtitleHint: document.getElementById('theme-subtitle-hint'),
  btnResetStyle: document.getElementById('btn-reset-style'),

  ctrlFontFamily: document.getElementById('ctrl-font-family'),
  btnResetCompFonts: document.getElementById('btn-reset-comp-fonts'),
  inputCustomHeadingFont: document.getElementById('input-custom-heading-font'),
  inputCustomBodyFont: document.getElementById('input-custom-body-font'),

  ctrlFontSize: document.getElementById('ctrl-font-size'),
  ctrlLineHeight: document.getElementById('ctrl-line-height'),
  ctrlParaSpacing: document.getElementById('ctrl-para-spacing'),
  ctrlLetterSpacing: document.getElementById('ctrl-letter-spacing'),
  ctrlLinkColor: document.getElementById('ctrl-link-color'),
  ctrlQuoteBg: document.getElementById('ctrl-quote-bg'),
  ctrlColorSwatches: document.getElementById('ctrl-color-swatches'),

  inputCustomColor: document.getElementById('input-custom-color'),
  customColorPreview: document.getElementById('custom-color-preview'),
  inputCustomHex: document.getElementById('input-custom-hex'),

  selectHeadingLevel: document.getElementById('select-heading-level'),
  selectHeadingVariant: document.getElementById('select-heading-variant'),
  selectCodeTheme: document.getElementById('select-code-theme'),

  ctrlTableStyle: document.getElementById('ctrl-table-style'),
  ctrlHrStyle: document.getElementById('ctrl-hr-style'),
  ctrlImageStyle: document.getElementById('ctrl-image-style'),
  ctrlCalloutStyle: document.getElementById('ctrl-callout-style'),

  toggleMacCode: document.getElementById('toggle-mac-code'),
  toggleLineNumbers: document.getElementById('toggle-line-numbers'),
  toggleJustify: document.getElementById('toggle-justify'),
  toggleIndent: document.getElementById('toggle-indent'),
  toggleFootnotes: document.getElementById('toggle-footnotes'),
  toggleImgCaption: document.getElementById('toggle-img-caption'),
  toggleHideOrgToc: document.getElementById('toggle-hide-org-toc'),

  // Brand Header / Footer Card Controls
  toggleHeaderCard: document.getElementById('toggle-header-card'),
  headerCardFields: document.getElementById('header-card-fields'),
  inputHeaderTag: document.getElementById('input-header-tag'),
  inputHeaderAuthor: document.getElementById('input-header-author'),
  inputHeaderAccount: document.getElementById('input-header-account'),

  toggleFooterCard: document.getElementById('toggle-footer-card'),
  footerCardFields: document.getElementById('footer-card-fields'),
  ctrlFooterStyle: document.getElementById('ctrl-footer-style'),
  inputFooterTitle: document.getElementById('input-footer-title'),
  inputFooterDesc: document.getElementById('input-footer-desc'),
  inputFooterCta: document.getElementById('input-footer-cta'),

  // User Saved Presets & Custom CSS
  btnSaveUserPreset: document.getElementById('btn-save-user-preset'),
  userPresetsList: document.getElementById('user-presets-list'),
  customCssInput: document.getElementById('custom-css-input'),
  btnExportConfig: document.getElementById('btn-export-config'),
  btnImportConfig: document.getElementById('btn-import-config'),
  configImportInput: document.getElementById('config-import-input'),

  // Editor Toolbar
  btnPanguFormat: document.getElementById('btn-pangu-format'),
  btnImportMd: document.getElementById('btn-import-md'),
  fileImportInput: document.getElementById('file-import-input'),

  // Publish Modal
  publishModal: document.getElementById('publish-modal'),
  btnCloseModal: document.getElementById('btn-close-modal'),
  modalBtnCopyRich: document.getElementById('modal-btn-copy-rich'),
  modalBtnCopyNativeCode: document.getElementById('modal-btn-copy-native-code'),
  modalBtnExportPoster: document.getElementById('modal-btn-export-poster'),
  modalBtnCopyHtml: document.getElementById('modal-btn-copy-html'),
  modalContentNote: document.getElementById('modal-content-note'),
  modalImageNote: document.getElementById('modal-image-note'),
  modalExternalLinkNote: document.getElementById('modal-external-link-note'),
  modalBtnDownloadMd: document.getElementById('modal-btn-download-md'),
  modalBtnDownloadHtml: document.getElementById('modal-btn-download-html'),
  modalBtnExportJson: document.getElementById('modal-btn-export-json'),

  toastRoot: document.getElementById('toast-root'),
};

const iconMarkup = (name) => `<svg class="icon" aria-hidden="true"><use href="#icon-${name}"/></svg>`;
const editorHighlight = bindEditorHighlight(
  dom.editorInput,
  document.getElementById('md-editor-highlight'),
);

// An open dialog is in the top layer and would cover the message. The live region
// moves only when it has to, because screen readers may miss one that was just inserted.
function placeToasts() {
  const show = document.getElementById('slideshow');
  const translate = document.getElementById('translate-modal');
  const host = show.open ? show : dom.publishModal.open ? dom.publishModal : translate.open ? translate : dom.appShell;
  if (dom.toastRoot.parentElement !== host) host.append(dom.toastRoot);
}

function showToast(message, duration = 2400) {
  const item = document.createElement('div');
  item.className = 'toast-item';
  item.textContent = message;
  placeToasts();
  dom.toastRoot.replaceChildren(item);
  if (!reducedMotion.matches) item.animate({ opacity: [0, 1], transform: ['translateY(8px)', 'none'] }, 160);
  setTimeout(() => {
    item.style.opacity = '0';
    item.style.transition = 'opacity 200ms ease';
    setTimeout(() => item.remove(), 220);
  }, duration);
}

const writtenSettings = new Map();
function writeSetting(key, value) {
  const raw = JSON.stringify(value);
  if (writtenSettings.get(key) === raw) return;
  localStorage.setItem(key, raw);
  writtenSettings.set(key, raw);
}

let recordedStyle = JSON.stringify(state.style);

/** Move the editor's text and style into its draft and stamp real edits. */
function recordEdit() {
  const draft = state.docs.find((doc) => doc.id === state.activeDocId);
  if (!draft) return;
  const style = JSON.stringify(state.style);
  if (draft.content !== state.markdown || style !== recordedStyle) {
    draft.updatedAt = Math.max(Date.now(), editTime(draft) + 1);
  }
  draft.content = state.markdown;
  draft.style = state.style;
  recordedStyle = style;
}

function stampDraft(draft) {
  draft.updatedAt = Math.max(Date.now(), editTime(draft) + 1);
}

function activeDraft() {
  return state.docs.find((doc) => doc.id === state.activeDocId);
}

function currentPublishFields() {
  const draft = activeDraft();
  const title = resolvePublishTitle(draft, state.lastToc);
  return {
    draft,
    title,
    digest: resolvePublishDigest(draft, state.markdown, title),
    caption: resolvePublishCaption(draft),
    cover: resolvePublishCover(draft),
  };
}

function fillPublishField(input, value) {
  if (document.activeElement === input) return;
  if (input.value !== value) input.value = value;
}

function publishSnapshot(doc) {
  return JSON.stringify([
    doc?.title || '',
    Boolean(doc?.titleCustom),
    doc?.digest || '',
    Boolean(doc?.digestCustom),
    resolvePublishCaption(doc),
    resolvePublishCover(doc),
  ]);
}

function syncPublishFields() {
  const titleInput = document.getElementById('input-publish-title');
  const digestInput = document.getElementById('input-publish-digest');
  const captionInput = document.getElementById('input-publish-caption');
  if (!titleInput || !digestInput || !captionInput) return;
  const { draft, title, digest, caption, cover } = currentPublishFields();
  const titleValue = draft?.titleCustom ? (draft.title || '') : title;
  const digestValue = draft?.digestCustom ? (draft.digest || '') : '';
  fillPublishField(titleInput, titleValue);
  if (document.activeElement !== digestInput) {
    digestInput.value = digestValue;
    digestInput.placeholder = digest && !draft?.digestCustom ? digest : '未单独填写时取正文开头';
  }
  fillPublishField(captionInput, caption);
  const titleCount = document.getElementById('publish-title-count');
  const digestCount = document.getElementById('publish-digest-count');
  const captionCount = document.getElementById('publish-caption-count');
  titleCount.textContent = `${charCount(title)}/${WECHAT_TITLE_LIMIT}`;
  digestCount.textContent = `${charCount(digest)}/${WECHAT_DIGEST_LIMIT}`;
  captionCount.textContent = `${charCount(caption)}/${LINKEDIN_CAPTION_LIMIT}`;
  titleCount.toggleAttribute('data-over', charCount(title) > WECHAT_TITLE_LIMIT);
  digestCount.toggleAttribute('data-over', charCount(digest) > WECHAT_DIGEST_LIMIT);
  captionCount.toggleAttribute('data-over', charCount(caption) > LINKEDIN_CAPTION_LIMIT);
  const check = publishCheck(title, digest, { caption, markdown: state.markdown, cover });
  syncCoverPreview(cover);
  const checkEl = document.getElementById('publish-check');
  checkEl.textContent = check.text;
  checkEl.toggleAttribute('data-warn', !check.ok);
  const simTitle = document.querySelector('.sim-title');
  if (simTitle) {
    simTitle.textContent = title || '公众号文章';
    simTitle.title = title || '公众号文章';
  }
}

let coverSync = 0;

async function paintCoverImage(image, path) {
  if (!image) return;
  if (!path) {
    image.hidden = true;
    image.removeAttribute('src');
    return;
  }
  const url = await assetUrl(path);
  if (!url) {
    image.hidden = true;
    image.removeAttribute('src');
    return;
  }
  image.src = url;
  image.hidden = false;
}

async function syncCoverPreview(cover) {
  const job = ++coverSync;
  const thumb = document.getElementById('publish-cover-thumb');
  const status = document.getElementById('publish-cover-status');
  const preview = document.getElementById('preview-cover');
  const previewImage = document.getElementById('preview-cover-image');
  const clearBtn = document.getElementById('btn-clear-cover');
  if (clearBtn) clearBtn.disabled = !cover;
  if (status) status.textContent = cover ? '已选择' : '未选择';
  await paintCoverImage(thumb, cover);
  if (job !== coverSync) return;
  if (preview) preview.hidden = !cover;
  await paintCoverImage(previewImage, cover);
  if (job !== coverSync) return;
  if (cover && thumb?.hidden && status) status.textContent = '封面图片无法显示';
  if (cover && preview && previewImage?.hidden) preview.hidden = true;
}

function replaceEditorRange(start, end, text) {
  const area = dom.editorInput;
  area.focus({ preventScroll: true });
  area.setSelectionRange(start, end);
  if (document.execCommand('insertText', false, text)) return;
  area.setRangeText(text, start, end, 'end');
  state.markdown = area.value;
  renderPreview();
}

function setFindStatus(text) {
  const status = document.getElementById('find-status');
  if (status) status.textContent = text;
}

function openFindBar() {
  const bar = document.getElementById('editor-find');
  const input = document.getElementById('input-find');
  if (!bar || !input) return;
  bar.hidden = false;
  const selected = dom.editorInput.value.slice(dom.editorInput.selectionStart, dom.editorInput.selectionEnd);
  if (selected && !selected.includes('\n')) input.value = selected;
  input.focus();
  input.select();
}

function closeFindBar() {
  const bar = document.getElementById('editor-find');
  if (!bar || bar.hidden) return false;
  bar.hidden = true;
  setFindStatus('');
  dom.editorInput.focus({ preventScroll: true });
  return true;
}

function findNextMatch() {
  const query = document.getElementById('input-find')?.value || '';
  const area = dom.editorInput;
  const from = area.selectionEnd;
  const index = findNextIndex(area.value, query, from);
  if (index < 0) {
    setFindStatus(query ? '没有找到' : '请输入查找内容');
    return -1;
  }
  area.focus({ preventScroll: true });
  area.setSelectionRange(index, index + query.length);
  setFindStatus('');
  return index;
}

function replaceCurrentMatch() {
  const query = document.getElementById('input-find')?.value || '';
  const replacement = document.getElementById('input-replace')?.value || '';
  const area = dom.editorInput;
  if (!query) {
    setFindStatus('请输入查找内容');
    return;
  }
  const selected = area.value.slice(area.selectionStart, area.selectionEnd);
  if (selected !== query) {
    findNextMatch();
    return;
  }
  replaceEditorRange(area.selectionStart, area.selectionEnd, replacement);
  findNextMatch();
}

function replaceAllMatches() {
  const query = document.getElementById('input-find')?.value || '';
  const replacement = document.getElementById('input-replace')?.value || '';
  if (!query) {
    setFindStatus('请输入查找内容');
    return;
  }
  const { text, count } = replaceAllText(dom.editorInput.value, query, replacement);
  if (!count) {
    setFindStatus('没有找到');
    return;
  }
  replaceEditorRange(0, dom.editorInput.value.length, text);
  setFindStatus(`已替换 ${count} 处`);
}

async function copyPublishText(text, ok) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      showToast(ok);
      return;
    }
  } catch {
    // Some browsers refuse the async clipboard; fall back to a selected field.
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.cssText = 'position:fixed;left:-9999px;top:0';
  document.body.append(area);
  area.select();
  const copied = document.execCommand('copy');
  area.remove();
  showToast(copied ? ok : '复制失败，请手动选中文字');
}

/** Swap in text saved by another tab and keep the caret beside the same words. */
function replaceEditorText(text) {
  const input = dom.editorInput;
  const old = input.value;
  if (old === text) return;
  const limit = Math.min(old.length, text.length);
  let start = 0;
  while (start < limit && old[start] === text[start]) start++;
  let end = 0;
  while (end < limit - start && old.at(-1 - end) === text.at(-1 - end)) end++;
  const move = (position) => {
    if (position <= start) return position;
    if (position >= old.length - end) return position + text.length - old.length;
    // Several places changed at once: look for the words before the caret.
    for (const length of [24, 12, 6, 3]) {
      const before = old.slice(Math.max(0, position - length), position);
      const found = [text.indexOf(before, position - before.length), text.lastIndexOf(before, position - before.length)]
        .filter((index) => index >= 0)
        .sort((a, b) => Math.abs(a - position) - Math.abs(b - position));
      if (found.length) return found[0] + before.length;
    }
    return Math.min(position, text.length - end);
  };
  const { scrollTop, selectionStart, selectionEnd } = input;
  input.value = text;
  input.setSelectionRange(move(selectionStart), move(selectionEnd));
  input.scrollTop = scrollTop;
  editorHighlight.paint();
}

/**
 * Merge what other tabs saved. Returns whether this tab has something newer,
 * and whether the open draft was replaced, which renders and saves again.
 */
function syncStoredDocs() {
  recordEdit();
  const localPublish = publishSnapshot(state.docs.find((doc) => doc.id === state.activeDocId));
  const deletions = docStore.deletions();
  const stored = docStore.readChanges().map((doc) => withStyle(doc, state.defaultStyle));
  if (!stored.length && !deletions.some(({ id }) => state.docs.some((doc) => doc.id === id))) return {};
  const { docs, ahead } = mergeDrafts(stored, state.docs, deletions);
  state.docs = docs;

  const open = docs.find((doc) => doc.id === state.activeDocId);
  if (!open) {
    clearRenderTimer();
    if (docs.length) activateDraft(docs[0]);
    else createDraft();
    showToast('这篇文稿已在另一个标签页删除');
    return { ahead, replaced: true };
  }
  if (deletions.some(({ id }) => id === open.id) && !stored.some((doc) => doc.id === open.id)) {
    docStore.unmarkDeleted(open.id);
    showToast('这篇文稿在另一个标签页被删除过，这里有更新的改动，已保留');
  }
  if (open.content === state.markdown && JSON.stringify(open.style) === recordedStyle && publishSnapshot(open) === localPublish) return { ahead };
  const unsaved = 'saveError' in document.getElementById('doc-save-status').dataset;
  if (unsaved && open.content !== state.markdown) {
    const copy = { ...open, id: `doc-${Date.now()}`, title: `${open.title}（未保存的版本）`, baseTitle: `${open.title}（未保存的版本）`, sampleHeading: undefined, content: state.markdown, style: state.style, updatedAt: Date.now() };
    docs.splice(docs.indexOf(open) + 1, 0, copy);
    showToast('另一个标签页改了这篇文稿，这里未保存的版本单独留成了一篇');
  }
  state.markdown = open.content;
  state.style = open.style;
  recordedStyle = JSON.stringify(open.style);
  replaceEditorText(state.markdown);
  syncStylePanelUI();
  renderPreview();
  return { ahead, replaced: true };
}

function persistState() {
  if (syncStoredDocs().replaced) return;
  const saveStatus = document.getElementById('doc-save-status');
  try {
    docStore.write(state.docs);
    sessionStorage.setItem(STORAGE_KEY_ACTIVE_DOC, state.activeDocId);
    localStorage.setItem(STORAGE_KEY_ACTIVE_DOC, state.activeDocId);
    writeSetting(STORAGE_KEY_DEFAULT_STYLE, state.defaultStyle);
    writeSetting(STORAGE_KEY_USER_PRESETS, state.userPresets);
  } catch {
    saveStatus.textContent = '保存失败，请导出原稿';
    saveStatus.dataset.saveError = '';
    return;
  }
  saveStatus.textContent = '已保存到本机';
  delete saveStatus.dataset.saveError;
}

function adoptOtherTabChanges(event) {
  if (event.key === STORAGE_KEY_DEFAULT_STYLE) {
    state.defaultStyle = loadInitialStyle();
    writtenSettings.set(event.key, JSON.stringify(state.defaultStyle));
  } else if (event.key === STORAGE_KEY_USER_PRESETS) {
    state.userPresets = loadUserPresets();
    writtenSettings.set(event.key, JSON.stringify(state.userPresets));
    renderUserPresetsList();
  } else if (event.key === STORAGE_KEY_DOCS || event.key === docStore.deletedKey) {
    const { ahead, replaced } = syncStoredDocs();
    if (replaced) return;
    if (ahead) persistState();
    renderDocList();
  }
}

// ============================================================================
// Apply Theme Preset
// ============================================================================

function applyThemePreset(themeId) {
  const preset = THEME_PRESETS.find((t) => t.id === themeId);
  if (!preset) return;

  const d = preset.defaults;
  state.style.themeId = preset.id;
  state.style.fontFamily = d.fontFamily;
  state.style.componentFonts = structuredClone(
    d.componentFonts || DEFAULT_COMPONENT_FONTS
  );
  state.style.fontSize = d.fontSize;
  state.style.lineHeight = d.lineHeight;
  state.style.paragraphSpacing = d.paragraphSpacing;
  state.style.letterSpacing = d.letterSpacing || '0.5px';
  state.style.linkColorMode = d.linkColorMode;
  state.style.quoteBgMode = d.quoteBgMode;
  state.style.primaryColor = d.primaryColor;
  state.style.codeTheme = d.codeTheme;
  state.style.macCodeBlock = d.macCodeBlock;
  state.style.codeLineNumbers = d.codeLineNumbers;
  state.style.tableStyle = d.tableStyle || 'zebra';
  state.style.hrStyle = d.hrStyle || 'dashed';
  state.style.imageStyle = d.imageStyle || 'rounded';
  state.style.calloutStyle = d.calloutStyle || 'soft-card';
  state.style.footnoteLinks = d.footnoteLinks;
  state.style.justifyText = d.justifyText;
  state.style.firstLineIndent = d.firstLineIndent;

  state.style.headingStyles = {
    h1: 'default',
    h2: 'default',
    h3: 'default',
    h4: 'default',
  };

  syncStylePanelUI();
  renderPreview();
  showToast(`已切换至「${preset.name}」主题`);
}

// ============================================================================
// Build & Sync Right-Side Customization Panel Controls
// ============================================================================

function buildStyleControls() {
  const mainThemes = THEME_PRESETS.filter((t) => !t.isGallery);
  const galleryThemes = THEME_PRESETS.filter((t) => t.isGallery);

  const themeCard = (theme) => `<button type="button" class="seg-pill" data-theme-id="${theme.id}" title="${theme.subtitle}">
    <span class="theme-specimen" style="--theme-ink: ${theme.defaults.primaryColor}" aria-hidden="true">字</span>
    <span>${theme.name}</span>
  </button>`;
  dom.ctrlThemeMain.innerHTML = mainThemes.map(themeCard).join('');
  dom.ctrlThemeGallery.innerHTML = galleryThemes.map(themeCard).join('');

  dom.ctrlFontFamily.innerHTML = FONT_FAMILIES.map(
    (f) =>
      `<button type="button" class="seg-pill" data-font="${f.id}" title="${f.fullName}">${f.label}</button>`
  ).join('');

  document.querySelectorAll('[data-comp-font-select]').forEach((select) => {
    select.append(new Option('跟随默认字体', 'inherit'));
    for (const font of FONT_FAMILIES) {
      const item = new Option(font.label, font.id);
      item.title = font.fullName;
      select.append(item);
    }
  });

  dom.componentButtons.forEach((button) => {
    dom.selectComponent.append(new Option(button.textContent, button.dataset.component));
  });

  dom.componentOptions.forEach((select) => {
    const choices = COMPONENT_STYLE_OPTIONS[select.dataset.componentOption];
    const defaultValue = COMPONENT_STYLE_DEFAULTS[select.dataset.componentOption];
    select.append(new Option(choices[defaultValue], defaultValue));
    for (const [value, label] of Object.entries(choices)) {
      if (value === defaultValue) continue;
      select.append(new Option(label, value));
    }
    select.value = componentStyleValue(state.style, select.dataset.componentOption);
  });

  dom.ctrlFontSize.innerHTML = FONT_SIZES.map(
    (size) =>
      `<button type="button" class="seg-pill" data-size="${size}">${size}</button>`
  ).join('');

  dom.ctrlLineHeight.innerHTML = LINE_HEIGHTS.map(
    (lh) =>
      `<button type="button" class="seg-pill" data-lh="${lh.value}">${lh.label}</button>`
  ).join('');

  dom.ctrlParaSpacing.innerHTML = PARAGRAPH_SPACINGS.map(
    (ps) =>
      `<button type="button" class="seg-pill" data-ps="${ps.value}">${ps.label}</button>`
  ).join('');

  dom.ctrlLetterSpacing.innerHTML = LETTER_SPACINGS.map(
    (ls) =>
      `<button type="button" class="seg-pill" data-ls="${ls.value}">${ls.label}</button>`
  ).join('');

  dom.ctrlLinkColor.innerHTML = LINK_COLOR_MODES.map(
    (lc) =>
      `<button type="button" class="seg-pill" data-link-color="${lc.id}">${lc.label}</button>`
  ).join('');

  dom.ctrlQuoteBg.innerHTML = QUOTE_BG_MODES.map(
    (qb) =>
      `<button type="button" class="seg-pill" data-quote-bg="${qb.id}">${qb.label}</button>`
  ).join('');

  dom.ctrlColorSwatches.innerHTML = COLOR_SWATCHES.map(
    (sw) =>
      `<button type="button" class="seg-pill" data-color-hex="${sw.hex}">
        <span class="swatch-dot" style="background-color: ${sw.hex};"></span>
        <span>${sw.name}</span>
      </button>`
  ).join('');

  dom.selectCodeTheme.innerHTML = CODE_THEMES.map(
    (ct) => `<option value="${ct.id}">${ct.name}</option>`
  ).join('');

  dom.ctrlTableStyle.innerHTML = TABLE_STYLES.map(
    (ts) =>
      `<button type="button" class="seg-pill" data-table-style="${ts.id}">${ts.label}</button>`
  ).join('');

  dom.ctrlHrStyle.innerHTML = HR_STYLES.map(
    (hs) =>
      `<button type="button" class="seg-pill" data-hr-style="${hs.id}">${hs.label}</button>`
  ).join('');

  dom.ctrlImageStyle.innerHTML = IMAGE_STYLES.map(
    (is) =>
      `<button type="button" class="seg-pill" data-image-style="${is.id}">${is.label}</button>`
  ).join('');

  dom.ctrlCalloutStyle.innerHTML = CALLOUT_STYLES.map(
    (cs) =>
      `<button type="button" class="seg-pill" data-callout-style="${cs.id}">${cs.label}</button>`
  ).join('');

  dom.ctrlFooterStyle.innerHTML = FOOTER_CARD_STYLES.map(
    (fs) =>
      `<button type="button" class="seg-pill" data-footer-style="${fs.id}">${fs.label}</button>`
  ).join('');
}

function populateHeadingVariantOptions() {
  const level = state.style.activeHeadingLevel || 'h2';
  const options = HEADING_STYLES[level] || HEADING_STYLES.h2;
  const currentVal = state.style.headingStyles?.[level] || 'default';

  dom.selectHeadingVariant.innerHTML = options
    .map(
      (opt) =>
        `<option value="${opt.id}" ${opt.id === currentVal ? 'selected' : ''}>${opt.label}</option>`
    )
    .join('');
}

function renderUserPresetsList() {
  if (!dom.userPresetsList) return;
  const entries = state.userPresets.map((preset) => {
    const row = document.createElement('div');
    row.className = 'preset-row';
    const apply = document.createElement('button');
    apply.type = 'button';
    apply.className = 'user-preset-pill';
    apply.dataset.applyUserPreset = preset.id;
    const swatch = document.createElement('span');
    swatch.className = 'swatch-dot';
    swatch.style.backgroundColor = preset.color || '#232629';
    const name = document.createElement('span');
    name.className = 'preset-name';
    name.textContent = preset.name;
    apply.append(swatch, name);
    const remove = document.createElement('button');
    remove.className = 'panel-close';
    remove.type = 'button';
    remove.dataset.delUserPreset = preset.id;
    remove.setAttribute('aria-label', `删除样式 ${preset.name}`);
    remove.innerHTML = iconMarkup('trash');
    row.append(apply, remove);
    return row;
  });
  dom.userPresetsList.replaceChildren(...entries);
}

function syncStylePanelUI() {
  const s = state.style;
  dom.articleScale.value = String(s.articleScale);

  document.querySelectorAll('[data-theme-id]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.themeId === s.themeId);
  });

  const activeThemeObj = THEME_PRESETS.find((t) => t.id === s.themeId);
  if (activeThemeObj?.isGallery) {
    dom.galleryThemesBox.classList.remove('hidden');
  }
  syncThemeGallery();
  if (dom.themeSubtitleHint && activeThemeObj) {
    dom.themeSubtitleHint.textContent = activeThemeObj.subtitle;
  }

  dom.ctrlFontFamily.querySelectorAll('[data-font]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.font === s.fontFamily);
  });

  // Each font override has a single control in its owning section.
  const compFonts = s.componentFonts || DEFAULT_COMPONENT_FONTS;
  document.querySelectorAll('[data-comp-font-select]').forEach((sel) => {
    const compId = sel.dataset.compFontSelect;
    sel.value = compFonts[compId] || 'inherit';
  });

  if (
    dom.inputCustomHeadingFont &&
    dom.inputCustomHeadingFont.value !== (compFonts.customHeadingStack || '')
  ) {
    dom.inputCustomHeadingFont.value = compFonts.customHeadingStack || '';
  }
  if (
    dom.inputCustomBodyFont &&
    dom.inputCustomBodyFont.value !== (compFonts.customBodyStack || '')
  ) {
    dom.inputCustomBodyFont.value = compFonts.customBodyStack || '';
  }

  dom.ctrlFontSize.querySelectorAll('[data-size]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.size === s.fontSize);
  });

  dom.ctrlLineHeight.querySelectorAll('[data-lh]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.lh === s.lineHeight);
  });

  dom.ctrlParaSpacing.querySelectorAll('[data-ps]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.ps === s.paragraphSpacing);
  });

  dom.ctrlLetterSpacing.querySelectorAll('[data-ls]').forEach((btn) => {
    btn.classList.toggle(
      'active',
      btn.dataset.ls === (s.letterSpacing || '0.5px')
    );
  });

  dom.ctrlLinkColor.querySelectorAll('[data-link-color]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.linkColor === s.linkColorMode);
  });

  dom.ctrlQuoteBg.querySelectorAll('[data-quote-bg]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.quoteBg === s.quoteBgMode);
  });

  const normalizedHex = (s.primaryColor || '#232629').toUpperCase();
  dom.ctrlColorSwatches.querySelectorAll('[data-color-hex]').forEach((btn) => {
    btn.classList.toggle(
      'active',
      btn.dataset.colorHex.toUpperCase() === normalizedHex
    );
  });

  dom.inputCustomColor.value = normalizedHex;
  dom.customColorPreview.style.backgroundColor = normalizedHex;
  dom.inputCustomHex.value = normalizedHex;
  const textInk = readableOn(normalizedHex);
  const colorHint = document.getElementById('color-contrast-hint');
  colorHint.hidden = textInk === normalizedHex;
  if (!colorHint.hidden) {
    const badge = badgeColors(normalizedHex);
    colorHint.textContent = `为保证清晰，这个颜色用作文字时会加深为 ${textInk}${badge.dark ? '，实心标签改用深色文字' : ''}。`;
  }

  dom.selectHeadingLevel.value = s.activeHeadingLevel || 'h2';
  populateHeadingVariantOptions();

  dom.selectCodeTheme.value = s.codeTheme || 'monokai-sublime';

  dom.ctrlTableStyle.querySelectorAll('[data-table-style]').forEach((btn) => {
    btn.classList.toggle(
      'active',
      btn.dataset.tableStyle === (s.tableStyle || 'zebra')
    );
  });

  dom.ctrlHrStyle.querySelectorAll('[data-hr-style]').forEach((btn) => {
    btn.classList.toggle(
      'active',
      btn.dataset.hrStyle === (s.hrStyle || 'dashed')
    );
  });

  dom.ctrlImageStyle.querySelectorAll('[data-image-style]').forEach((btn) => {
    btn.classList.toggle(
      'active',
      btn.dataset.imageStyle === (s.imageStyle || 'rounded')
    );
  });

  dom.ctrlCalloutStyle
    .querySelectorAll('[data-callout-style]')
    .forEach((btn) => {
      btn.classList.toggle(
        'active',
        btn.dataset.calloutStyle === (s.calloutStyle || 'soft-card')
      );
    });

  dom.ctrlFooterStyle.querySelectorAll('[data-footer-style]').forEach((btn) => {
    btn.classList.toggle(
      'active',
      btn.dataset.footerStyle === (s.footerStyle || 'editorial')
    );
  });

  dom.toggleMacCode.classList.toggle('active', !!s.macCodeBlock);
  dom.toggleLineNumbers.classList.toggle('active', !!s.codeLineNumbers);
  dom.componentOptions.forEach((select) => {
    const key = select.dataset.componentOption;
    select.value = componentStyleValue(s, key);
    select.disabled = key.startsWith('caption') && s.showImageCaption === false;
  });
  dom.toggleJustify.classList.toggle('active', !!s.justifyText);
  dom.toggleIndent.classList.toggle('active', !!s.firstLineIndent);
  dom.toggleFootnotes.classList.toggle('active', !!s.footnoteLinks);
  dom.toggleImgCaption.classList.toggle(
    'active',
    s.showImageCaption !== false
  );
  if (dom.toggleHideOrgToc) {
    dom.toggleHideOrgToc.classList.toggle('active', !!s.hideOrgToc);
  }

  // Header & Footer Brand Cards
  dom.toggleHeaderCard.classList.toggle('active', !!s.enableHeaderCard);
  dom.toggleHeaderCard.textContent = s.enableHeaderCard ? '已开启' : '开启文首栏';
  dom.headerCardFields.classList.toggle('hidden', !s.enableHeaderCard);
  dom.inputHeaderTag.value = s.headerTag || '原创 · 深度专栏';
  dom.inputHeaderAuthor.value = s.headerAuthor || '墨韵实验室';
  dom.inputHeaderAccount.value = s.headerAccount || 'WeChat Studio';

  dom.toggleFooterCard.classList.toggle('active', !!s.enableFooterCard);
  dom.toggleFooterCard.textContent = s.enableFooterCard ? '已开启' : '开启文末卡';
  dom.footerCardFields.classList.toggle('hidden', !s.enableFooterCard);
  dom.inputFooterTitle.value =
    s.footerTitle || '墨韵 · 数字化排版美学实验室';
  dom.inputFooterDesc.value =
    s.footerDesc ||
    '专注高审美技术写作、数据工程与设计系统研究。欢迎星标公众号，不错过每一篇深度长文。';
  dom.inputFooterCta.value =
    s.footerCta || '点个「在看」与「赞」，分享给同行朋友';

  if (dom.customCssInput.value !== (s.customCss || '')) {
    dom.customCssInput.value = s.customCss || '';
  }
  dom.customCssTag.textContent = scopeCustomCss(s.customCss);

  renderUserPresetsList();
  syncPressedStates(dom.appShell.querySelectorAll('.style-drawer .seg-pill, .style-drawer button[id^="toggle-"]'));
}

// ============================================================================
// Render Sidebar Documents & Live TOC Outline
// ============================================================================

function renderDocList() {
  const entries = state.docs.map((doc) => {
    const row = document.createElement('div');
    row.className = 'doc-row';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'doc-item-btn';
    button.dataset.docId = doc.id;
    if (doc.id === state.activeDocId) {
      button.classList.add('active');
      button.setAttribute('aria-current', 'true');
    }
    const title = document.createElement('span');
    title.className = 'doc-item-title';
    title.textContent = doc.title || '未命名文稿';
    const tag = document.createElement('span');
    tag.className = 'doc-item-tag';
    tag.textContent = doc.tag || '文稿';
    button.append(title, tag);
    row.append(button);
    if (state.docs.length > 1) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'panel-close';
      remove.dataset.delDocId = doc.id;
      remove.setAttribute('aria-label', `删除文稿 ${title.textContent}`);
      remove.innerHTML = iconMarkup('trash');
      row.append(remove);
    }
    return row;
  });
  dom.docListContainer.replaceChildren(...entries);
}

function renderTocList(toc) {
  if (!dom.tocListContainer) return;
  dom.tocCountBadge.textContent = String(toc.length);
  if (dom.btnInsertToc) dom.btnInsertToc.textContent = hasTocBlock(state.markdown) ? '更新目录' : '插入目录';
  if (toc.length === 0) {
    dom.tocListContainer.innerHTML = `<p class="toc-empty">暂无标题结构</p>`;
    return;
  }
  dom.tocListContainer.replaceChildren(...toc.map((item, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `toc-item-btn toc-depth-${item.depth}`;
    button.dataset.tocId = item.id;
    button.dataset.tocIndex = String(index);
    button.title = '定位到正文标题';
    button.textContent = item.text;
    return button;
  }));
}

function revealEditorOffset(offset) {
  const area = dom.editorInput;
  const start = Math.max(0, Math.min(offset, area.value.length));
  const lineEnd = area.value.indexOf('\n', start);
  area.focus({ preventScroll: true });
  area.setSelectionRange(start, lineEnd === -1 ? area.value.length : lineEnd);
  const mirror = document.createElement('div');
  const style = getComputedStyle(area);
  mirror.setAttribute('aria-hidden', 'true');
  mirror.style.cssText = [
    'position:absolute',
    'left:-9999px',
    'top:0',
    'visibility:hidden',
    'white-space:pre-wrap',
    'overflow-wrap:anywhere',
    `width:${area.clientWidth}px`,
    `box-sizing:${style.boxSizing}`,
    `padding:${style.padding}`,
    `border:${style.borderWidth} ${style.borderStyle} ${style.borderColor}`,
    `font:${style.font}`,
    `letter-spacing:${style.letterSpacing}`,
    `line-height:${style.lineHeight}`,
  ].join(';');
  mirror.textContent = area.value.slice(0, start);
  const marker = document.createElement('span');
  marker.textContent = '\u200b';
  mirror.append(marker);
  document.body.append(mirror);
  const top = marker.offsetTop;
  mirror.remove();
  area.scrollTop = Math.max(0, top - Math.round(area.clientHeight / 3));
  editorHighlight.sync();
}

function collectHasHeading() {
  return headingOffset(state.markdown, 0) >= 0;
}

function applyDocumentEdit(next) {
  const area = dom.editorInput;
  const { scrollTop, selectionStart } = area;
  area.focus({ preventScroll: true });
  area.select();
  if (!document.execCommand('insertText', false, next)) {
    area.value = next;
    state.markdown = next;
    editorHighlight.paint();
    renderPreview();
  }
  const caret = Math.max(0, Math.min(selectionStart, area.value.length));
  area.setSelectionRange(caret, caret);
  area.scrollTop = scrollTop;
}

// ============================================================================
// Render WeChat Live Preview
// ============================================================================

const SLOW_RENDER_MS = 30;
let lastRenderCost = 0;
let renderTimer = 0;
const failedLoaders = new Set();
let assetsLoading = null;

function clearRenderTimer() {
  clearTimeout(renderTimer);
  renderTimer = 0;
}

/** Render typing at once in normal articles, and after a short pause in long ones. */
function scheduleRender() {
  if (lastRenderCost < SLOW_RENDER_MS) {
    renderPreview();
    return;
  }
  clearTimeout(renderTimer);
  renderTimer = setTimeout(renderPreview, Math.min(400, lastRenderCost * 3));
}

function flushRender() {
  if (renderTimer) renderPreview();
}

async function retry(load, delays = [400, 1200]) {
  try {
    return await load();
  } catch (error) {
    if (!delays.length) throw error;
    await new Promise((resolve) => setTimeout(resolve, delays[0]));
    return retry(load, delays.slice(1));
  }
}

function loadRenderAssets({ needsCodeHighlighter, needsMathRenderer }) {
  const loaders = [
    needsCodeHighlighter && loadCodeHighlighter,
    needsMathRenderer && loadMathRenderer,
  ].filter((loader) => loader && !failedLoaders.has(loader));
  if (!loaders.length || assetsLoading) return;
  assetsLoading = Promise.all(loaders.map((loader) => retry(loader).catch((error) => {
    failedLoaders.add(loader);
    console.warn('Article asset unavailable', error);
    if (loader === loadMathRenderer) showToast('公式组件加载失败，刷新页面后重试');
  }))).then(() => {
    assetsLoading = null;
    renderPreview();
  });
}

const ASSET_WAIT_MS = 4500;

/**
 * Bring the live article up to date, including formulas and highlighting.
 * Returns false when the author has moved on to another draft meanwhile.
 */
async function finishArticle() {
  flushRender();
  showCurrentProof();
  if (failedLoaders.size) {
    failedLoaders.clear();
    renderPreview();
  }
  await refreshPages();
  if (!assetsLoading) return true;

  const draftId = state.activeDocId;
  const deadline = performance.now() + ASSET_WAIT_MS;
  showToast('正在等待公式和代码高亮加载…');
  while (assetsLoading && performance.now() < deadline) {
    await Promise.race([assetsLoading, new Promise((resolve) => setTimeout(resolve, deadline - performance.now()))]);
  }
  if (state.activeDocId === draftId) {
    // The author may have opened a comparison or a specimen while waiting.
    flushRender();
    showCurrentProof();
    return true;
  }
  showToast('文稿已切换，请重新操作');
  return false;
}

function showDeliveryToast(message) {
  const article = dom.previewContent;
  const broken = article.querySelectorAll('.article-math-error').length;
  if (article.querySelector('.article-math-pending')) showToast(`${message}，但公式组件未加载，公式仍是源码`);
  else if (broken) showToast(`${message}，但有 ${broken} 处公式写法有误，已标红`);
  else showToast(message);
}

function applyArticleScale(percent, root = dom.previewContent) {
  if (percent === 100) return;
  const ratio = percent / 100;
  [root, ...root.querySelectorAll('[style]')].filter((node) => node.hasAttribute('style')).forEach((node) => {
    if (!node.style || node.closest('[data-wechat-strip]')) return;
    for (const property of Array.from(node.style)) {
      if (!articleMetric.test(property)) continue;
      const value = node.style.getPropertyValue(property);
      const scaled = value.replace(/(-?(?:\d*\.)?\d+)px\b/g, (_, length) => `${Number((Number(length) * ratio).toFixed(2))}px`);
      if (scaled !== value) node.style.setProperty(property, scaled, node.style.getPropertyPriority(property));
    }
  });
}

let contrastTimer = 0;

/** Author HTML and custom CSS keep their colours, so low contrast there is reported. */
const colorCss = /(?:^|[{;\s])(?:color|background(?:-color|-image)?|opacity)\s*:/i;
const customColors = () => colorCss.test(dom.customCssTag.textContent);

let colorProbe;
const probed = new Map();
function computedColor(value) {
  const plain = parseColor(value);
  if (plain) return plain;
  if (probed.has(value)) return probed.get(value);
  colorProbe ??= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  colorProbe.clearRect(0, 0, 1, 1);
  colorProbe.fillStyle = value;
  colorProbe.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = colorProbe.getImageData(0, 0, 1, 1).data;
  const color = [r, g, b, a / 255];
  if (probed.size > 500) probed.clear();
  probed.set(value, color);
  return color;
}

function unreadableAuthorText() {
  const article = dom.previewContent.querySelector('#wechat-article-root');
  if (!article || (!customColors() && !state.hasAuthorStyles)) return 0;
  const dark = dom.canvasCard.classList.contains('wechat-dark-sim');
  if (!dark) return countUnreadableText(article, (element) => getComputedStyle(element), computedColor);
  const still = document.createElement('style');
  still.textContent = '#wechat-canvas-card, #wechat-canvas-card * { transition: none !important; }';
  document.head.append(still);
  dom.canvasCard.classList.remove('wechat-dark-sim');
  try {
    return countUnreadableText(article, (element) => getComputedStyle(element), computedColor);
  } finally {
    dom.canvasCard.classList.add('wechat-dark-sim');
    getComputedStyle(article).color;
    still.remove();
  }
}

const contrastNote = (count) => `自定义 CSS 或手写 HTML 让 ${count} 处文字与底色的对比度低于 4.5:1，可能难以阅读。`;

let contrastStale = false;
function syncContrastHint() {
  clearTimeout(contrastTimer);
  const hint = document.getElementById('css-contrast-hint');
  const custom = customColors();
  // Measuring reads every element's style, so it waits until the hint can be seen.
  contrastStale = custom && (state.viewMode !== 'style' || dom.customCssInput.closest('[data-cat-group]').classList.contains('hidden'));
  if (contrastStale) return;
  const count = custom ? unreadableAuthorText() : 0;
  hint.hidden = !count;
  hint.textContent = count ? contrastNote(count) : '';
}

function scheduleContrastCheck() {
  clearTimeout(contrastTimer);
  contrastTimer = setTimeout(syncContrastHint, 600);
}

const removedContentNote = (tags) => `出于安全，文稿里的部分 ${tags.map((tag) => `<${tag}>`).join('、')} 标签已移除，请核对文章内容。`;

function renderPreview() {
  clearRenderTimer();
  editorHighlight.paint();
  translateDialog?.refresh();
  const started = performance.now();
  const style = state.beforeProof ? state.proofBaseline : state.style;
  const markdown = state.specimenActive ? COMPONENT_SPECIMENS[state.activeComponent] : state.markdown;
  const proofStyle = state.specimenActive ? { ...style, enableHeaderCard: false, enableFooterCard: false } : style;
  let result;
  try {
    result = renderWeChatHtml(markdown, proofStyle);
  } catch (error) {
    // Text that cannot be rendered must still be saved.
    persistState();
    showToast('排版出错，文字已保存');
    throw error;
  }
  dom.customCssTag.textContent = scopeCustomCss(style.customCss);
  if (!state.specimenActive) state.lastToc = result.toc || [];
  const { article, removed } = sanitizeArticle(result, dom.previewContent);
  holdLocalImages(article);
  dom.previewContent.replaceChildren(article);
  syncExportWarning();
  if (removed.some((tag) => !state.removedTags.includes(tag))) showToast(removedContentNote(removed));
  state.removedTags = removed;
  if (result.frontMatterHidden && !state.frontMatterHidden) showToast('文首的 YAML 信息不会出现在文章里');
  state.frontMatterHidden = result.frontMatterHidden;
  applyArticleScale(style.articleScale);
  const localRoot = dom.previewContent.querySelector('#wechat-article-root');
  if (localRoot) resolveLocalImages(localRoot).catch((error) => console.error(error));
  syncCoverPreview(resolvePublishCover(activeDraft()));
  schedulePagePreview();
  state.hasAuthorStyles = result.hasAuthorStyles;
  scheduleContrastCheck();
  syncProofInfo(style);
  loadRenderAssets(result);
  if (!markdown.trim() && !style.enableHeaderCard && !style.enableFooterCard) {
    const empty = document.createElement('p');
    empty.className = 'preview-empty';
    empty.textContent = '开始写作后，排版会显示在这里。';
    dom.previewContent.append(empty);
  }
  if (state.specimenActive) {
    if (!state.beforeProof) persistState();
    return;
  }

  if (state.beforeProof) {
    renderTocList(state.lastToc);
    return;
  }

  dom.docStatsPill.textContent = result.wordCount ? `${result.wordCount} 字 · 约 ${result.readingMinutes} 分钟阅读` : '0 字';
  const activeDoc = state.docs.find((doc) => doc.id === state.activeDocId);
  if (activeDoc && !activeDoc.titleCustom) activeDoc.title = resolvePublishTitle(activeDoc, state.lastToc);
  const activeTitle = resolvePublishTitle(activeDoc, state.lastToc);
  const titleLabel = document.getElementById('active-doc-title');
  titleLabel.textContent = activeTitle;
  titleLabel.title = activeTitle;
  syncPublishFields();
  persistState();
  renderDocList();
  schedulePagePreview();
  renderTocList(state.lastToc);
  lastRenderCost = performance.now() - started;
}

// ============================================================================
const customCssProperties = [
  'color', 'background-color', 'background-image', 'font-family', 'font-size', 'font-weight', 'font-style',
  'letter-spacing', 'line-height', 'text-align', 'text-indent', 'text-decoration-line',
  'text-decoration-color', 'text-decoration-style', 'text-transform',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'border-top', 'border-right', 'border-bottom', 'border-left',
  'border-top-left-radius', 'border-top-right-radius', 'border-bottom-left-radius', 'border-bottom-right-radius',
  'box-shadow', 'opacity', 'display',
];

/** Write only what the custom CSS changes, so untouched styles stay relative. */
function inlineCustomCss(liveNodes, cloneNodes) {
  const read = () => liveNodes.map((node) => {
    if (node instanceof SVGElement) return null;
    const computed = getComputedStyle(node);
    return customCssProperties.map((property) => computed.getPropertyValue(property));
  });
  const customized = read();
  dom.customCssTag.disabled = true;
  let original;
  try {
    original = read();
  } finally {
    dom.customCssTag.disabled = false;
  }
  customized.forEach((values, index) => {
    values?.forEach((value, position) => {
      if (value !== original[index][position]) cloneNodes[index].style.setProperty(customCssProperties[position], value);
    });
  });
}

// Inline the article for pasting into the official account editor.
function buildWeChatCompatibleDomClone(sourceRootEl, { nativeCode = false } = {}) {
  const clone = sourceRootEl.cloneNode(true);

  // Copy the computed presentation before removing preview controls.
  const liveNodes = [sourceRootEl, ...sourceRootEl.querySelectorAll('*')];
  const cloneNodes = [clone, ...clone.querySelectorAll('*')];

  if (dom.customCssTag.textContent.trim()) inlineCustomCss(liveNodes, cloneNodes);

  if (nativeCode) useWeChatCodeSnippets(clone);

  // 1. Remove UI-only elements (like per-block pure-CSS hover "复制" buttons) so they don't appear in WeChat articles
  clone.querySelectorAll('[data-wechat-strip="true"]').forEach((el) => {
    el.remove();
  });

  // 2. WeChat structure fixes known from doocs/md:
  //    (a) Nested lists become siblings of their item
  flattenNestedLists(clone);

  //    (b) Replace `<blockquote>` with `<section>` keeping all inline styles so WeChat doesn't draw a duplicate gray rail
  clone.querySelectorAll('blockquote').forEach((quote) => {
    const section = document.createElement('section');
    for (const attr of [...quote.attributes]) {
      section.setAttribute(attr.name, attr.value);
    }
    section.append(...quote.childNodes);
    quote.replaceWith(section);
  });

  //    (c) Exempt tables and <pre> blocks from WeChat's mobile width shrink checker
  clone.querySelectorAll('table').forEach((table) => {
    table.setAttribute('data-ignore-width', '');
    if (table.parentElement?.tagName === 'SECTION') {
      table.parentElement.setAttribute('data-ignore-width', '');
    }
  });

  // Readers may not be able to expand a folded block.
  clone.querySelectorAll('details').forEach((block) => block.setAttribute('open', ''));

  prepareCodeCards(clone);
  const references = appendExternalLinkReferences(clone, state.style);
  if (references) {
    for (const section of clone.querySelectorAll('.article-footnotes')) {
      applyArticleScale(normalizedArticleScale(state.style.articleScale), section);
    }
  }
  clone.querySelectorAll('[data-link-note]').forEach((link) => link.removeAttribute('data-link-note'));
  clone.querySelectorAll('[data-code-fill]').forEach((code) => code.removeAttribute('data-code-fill'));
  clone.querySelectorAll('[data-page-break], [data-english-start]').forEach((mark) => mark.remove());
  clone.querySelectorAll('.article-image-missing[data-src]').forEach((note) => note.removeAttribute('data-src'));

  // 3. Wrap in outer section with doocs/md empty leading & trailing spacer <p> nodes
  //    so WeChat UEditor never swallows top/bottom section margins or backgrounds on paste
  const createWeChatSpacer = () => {
    const p = document.createElement('p');
    p.style.cssText = 'font-size: 0; line-height: 0; margin: 0; padding: 0;';
    p.innerHTML = '&nbsp;';
    return p;
  };

  const wrapper = document.createElement('section');
  wrapper.setAttribute('data-tool', 'WeChat Markdown Studio');
  wrapper.setAttribute(
    'style',
    'margin: 0; padding: 4px 2px; background-color: #FFFFFF; color: #2B2F36; word-wrap: break-word; -webkit-font-smoothing: antialiased;'
  );
  wrapper.append(createWeChatSpacer(), clone, createWeChatSpacer());
  return wrapper;
}

function buildPublishArticle({ nativeCode = false } = {}) {
  const source = dom.previewContent.querySelector('#wechat-article-root');
  const darkPreview = dom.canvasCard.classList.contains('wechat-dark-sim');
  dom.canvasCard.classList.remove('wechat-dark-sim');
  try {
    return buildWeChatCompatibleDomClone(source, { nativeCode });
  } finally {
    dom.canvasCard.classList.toggle('wechat-dark-sim', darkPreview);
  }
}

async function copyForWeChat({ nativeCode = false } = {}) {
  if (!(await finishArticle())) return;
  const publishArticle = buildPublishArticle({ nativeCode });
  if (nativeCode) {
    // Give plain-text clipboard readers the same row boundaries as WeChat.
    publishArticle.querySelectorAll('.code-snippet > code').forEach((row) => {
      row.style.display = 'block';
    });
  }
  const mount = document.createElement('div');
  mount.style.cssText = 'position: fixed; left: -99999px; top: 0; opacity: 0; pointer-events: none;';
  mount.appendChild(publishArticle);
  document.body.appendChild(mount);
  showToast('正在把图片写入剪贴板…');
  let failedImages = [];
  try {
    await Promise.all([...publishArticle.querySelectorAll('img')].map((image) => image.decode().catch(() => {})));
    const { embedClipboardImages } = await import('./offlineExport.js');
    failedImages = await embedClipboardImages(publishArticle);
  } catch (error) {
    console.error(error);
    mount.remove();
    showToast('图片无法写入剪贴板，请重试');
    return;
  }
  if ([...publishArticle.querySelectorAll('img')].some((image) => /^blob:/i.test(image.getAttribute('src') || ''))) {
    mount.remove();
    showToast('图片仍是临时地址，没有复制。请重试');
    return;
  }
  const missingNotes = [...publishArticle.querySelectorAll('.article-image-missing')].map((note) => note.textContent.replace(/^图片无法显示：/, '') || '未命名');
  const unreadImages = [...new Set([...failedImages, ...missingNotes])];
  const fullHtml = publishArticle.outerHTML;
  const plainRoot = publishArticle.cloneNode(true);
  // SVG formulas carry no text, so plain-text readers get the TeX source.
  plainRoot.querySelectorAll('[role="math"]').forEach((formula) => {
    const mark = formula.classList.contains('article-math') ? '$$' : '$';
    formula.textContent = `${mark}${formula.getAttribute('aria-label')}${mark}`;
  });
  mount.appendChild(plainRoot);
  const plainText = plainRoot.innerText;
  plainRoot.remove();
  let copied = false;
  if (navigator.clipboard && window.ClipboardItem) {
    try {
      await navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([fullHtml], { type: 'text/html' }),
        'text/plain': new Blob([plainText], { type: 'text/plain' }),
      })]);
      copied = true;
    } catch {
      // Fall back to the native copy event when ClipboardItem is unavailable.
    }
  }
  if (copied) {
    mount.remove();
    showDeliveryToast(unreadImages.length
      ? `已复制排版，但有 ${unreadImages.length} 张图片无法写入剪贴板：${unreadImages.join('、')}`
      : '已复制排版，可粘贴到公众号后台');
    return;
  }

  // Select the same article when the browser requires a native copy event.
  mount.setAttribute('contenteditable', 'true');

  const range = document.createRange();
  range.selectNodeContents(mount);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);

  // Intercept the copy event to guarantee both text/html and text/plain are populated with full inline HTML
  const onCopyHandler = (e) => {
    if (e.clipboardData) {
      e.clipboardData.setData('text/html', fullHtml);
      e.clipboardData.setData('text/plain', plainText);
      e.preventDefault();
      copied = true;
    }
  };

  document.addEventListener('copy', onCopyHandler, true);
  try {
    const ok = document.execCommand('copy');
    if (ok) copied = true;
  } catch {
    // A browser may disable the legacy copy command.
  } finally {
    document.removeEventListener('copy', onCopyHandler, true);
    selection.removeAllRanges();
    mount.remove();
  }

  if (copied) {
    showDeliveryToast(unreadImages.length
      ? `已复制排版，但有 ${unreadImages.length} 张图片无法写入剪贴板：${unreadImages.join('、')}`
      : '已复制排版，可粘贴到公众号后台');
  } else {
    showToast('复制失败，请重试');
  }
}

// ============================================================================
// Export High-Resolution Long Image Poster (.png)
// ============================================================================

// In page mode the paper is hidden and has no measured width.
function posterWidth() {
  if (dom.canvasCard.offsetWidth) return dom.canvasCard.offsetWidth;
  updatePreviewZoom();
  return parseFloat(dom.zoomStage.style.getPropertyValue('--canvas-width')) || canvasWidths[state.deviceWidth] || canvasWidths.mobile;
}

function hasPngSize(header) {
  if (header.byteLength < 24) return false;
  const view = new DataView(header);
  return view.getUint32(0) === 0x89504e47 && view.getUint32(16) > 0 && view.getUint32(20) > 0;
}

async function exportLongImagePoster() {
  if (dom.modalBtnExportPoster.disabled) return;
  dom.modalBtnExportPoster.disabled = true;
  showToast('正在生成预览长图…');
  const mount = document.createElement('div');
  mount.className = 'poster-export-mount';
  mount.inert = true;
  mount.setAttribute('aria-hidden', 'true');
  try {
    if (!(await finishArticle())) return;
    const filename = documentFilename('png', ' · 预览');
    const poster = dom.canvasCard.cloneNode(true);
    poster.hidden = false;
    const backgroundColor = state.simDark ? '#191919' : '#FFFFFF';
    poster.querySelectorAll('[data-wechat-strip="true"]').forEach((element) => element.remove());
    poster.querySelectorAll('details').forEach((block) => block.setAttribute('open', ''));
    mount.style.width = `${posterWidth()}px`;
    mount.appendChild(poster);
    document.body.appendChild(mount);
    if (!poster.offsetWidth || !poster.offsetHeight) throw new Error('Empty poster');
    const { domToBlob } = await import('modern-screenshot');
    await Promise.race([document.fonts.ready, new Promise((resolve) => setTimeout(resolve, 4000))]);
    const fontCss = await preparePosterFonts(poster);

    // A static image cannot scroll, so wide formulas shrink to the page.
    poster.querySelectorAll('[role="math"] svg').forEach((formula) => {
      formula.style.setProperty('max-width', '100%', 'important');
      formula.style.height = 'auto';
    });
    poster.querySelectorAll('.article-table').forEach((container) => {
      const table = container.querySelector('table');
      if (table && table.scrollWidth > container.clientWidth) {
        table.style.tableLayout = 'fixed';
        table.querySelectorAll('th, td').forEach((cell) => {
          cell.style.overflowWrap = 'anywhere';
        });
      }
    });
    // Slightly wide code shrinks to keep its lines; drawings always keep theirs.
    poster.querySelectorAll('.wechat-code-card pre').forEach((pre) => {
      const code = pre.querySelector('code');
      if (!code || pre.style.whiteSpace === 'pre-wrap') return;
      const drawing = pre.parentElement.hasAttribute('data-code-diagram') || code.querySelector('[data-code-ascii-table]');
      const nodes = [pre, code];
      nodes.forEach((node) => node.style.setProperty('white-space', 'pre', 'important'));
      const available = pre.clientWidth;
      const needed = code.scrollWidth;
      if (needed <= available) {
        nodes.forEach((node) => node.style.removeProperty('white-space'));
        return;
      }
      const padding = 32;
      const ratio = (available - padding) / (needed - padding);
      const size = parseFloat(getComputedStyle(code).fontSize);
      const floor = drawing ? 0.4 : 0.8;
      if (drawing || ratio >= floor) {
        const fitted = Math.floor(size * Math.max(ratio, floor) * 0.98 * 10) / 10;
        [pre, ...pre.querySelectorAll('[style*="font-size"]')].forEach((node) => {
          const own = parseFloat(node.style.fontSize);
          if (own && node.style.fontSize.endsWith('px')) node.style.fontSize = `${(own * fitted / size).toFixed(1)}px`;
        });
      }
      if (!drawing && ratio < floor) nodes.forEach((node) => node.style.removeProperty('white-space'));
    });
    const images = createExportImages();
    await images.preload([poster]);
    const missing = await images.missing(poster);
    const png = await domToBlob(poster, {
      ...images.drawOptions,
      scale: 2,
      timeout: 5000,
      backgroundColor,
      font: fontCss ? { cssText: fontCss } : false,
      features: { copyScrollbar: false },
    });
    if (!png?.size || !hasPngSize(await png.slice(0, 24).arrayBuffer())) throw new Error('Empty image');
    downloadBlob(png, filename, 'image/png');
    if (!warnMissingImages('预览长图已生成', missing)) showDeliveryToast('预览长图已生成');
  } catch (err) {
    console.error(err);
    showToast('长图生成失败，请重试');
  } finally {
    mount.remove();
    dom.modalBtnExportPoster.disabled = false;
  }
}

// ============================================================================
// Markdown Quick Insert Helpers
// ============================================================================

function insertMarkdownSnippet(type) {
  const textarea = dom.editorInput;
  const start = textarea.selectionStart;
  const end = textarea.selectionEnd;
  const selected = textarea.value.slice(start, end);

  let replacement = '';

  switch (type) {
    case 'bold':
      replacement = `**${selected || '加粗重点'}**`;
      break;
    case 'italic':
      replacement = `*${selected || '斜体强调'}*`;
      break;
    case 'highlight':
      replacement = `==${selected || '高亮文字'}==`;
      break;
    case 'h2':
      replacement = `\n## ${selected || '章节标题'}\n`;
      break;
    case 'h3':
      replacement = `\n### ${selected || '小节标题'}\n`;
      break;
    case 'callout':
      replacement = `\n> [!TIP] 提示\n> ${selected || '输入提示内容。'}\n`;
      break;
    case 'quote':
      replacement = `\n> ${selected || '在此输入引用或导读语...'}\n`;
      break;
    case 'codeblock':
      replacement = `\n\`\`\`sql\n${selected || 'SELECT account_id, balance FROM account WHERE balance > 0;'}\n\`\`\`\n`;
      break;
    case 'math':
      replacement = `\n$$\\mathcal{L}(\\theta) = \\frac{1}{N}\\sum_{i=1}^{N} \\left( y_i - f_\\theta(x_i) \\right)^2$$\n`;
      break;
    case 'task':
      replacement = `\n- [x] 已完成核心模块验证\n- [ ] 待推进灰度上线检查\n`;
      break;
    case 'table':
      replacement = `\n| 维度 | 指标 | 状态 |\n| :--- | :--- | :---: |\n| \`延迟\` | 12.4ms | 正常 |\n| \`吞吐\` | 9,800 QPS | 优秀 |\n`;
      break;
    case 'hr':
      replacement = `\n---\n`;
      break;
    case 'link':
      replacement = selected ? `[${selected}](https://)` : `[链接文字](https://)`;
      break;
    default:
      return;
  }

  textarea.focus({ preventScroll: true });
  textarea.setSelectionRange(start, end);
  // The browser editing command groups the insertion into one native undo step.
  if (document.execCommand('insertText', false, replacement)) return;
  textarea.setRangeText(replacement, start, end, 'end');
  state.markdown = textarea.value;
  renderPreview();
}

function documentFilename(extension, suffix = '') {
  const title = document.getElementById('active-doc-title').textContent;
  const stem = Array.from(title.replace(/[\x00-\x1f<>:"/\\|?*]/g, ' ').replace(/\s+/g, ' ').trim())
    .slice(0, 78).join('').replace(/[ .]+$/, '');
  const safeStem = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem) ? `文稿 ${stem}` : stem;
  return `${safeStem || '未命名文稿'}${suffix}.${extension}`;
}

function updateDeliveryDetails() {
  document.getElementById('delivery-title').textContent = document.getElementById('active-doc-title').textContent;
  const theme = THEME_PRESETS.find((item) => item.id === state.style.themeId);
  const proportion = state.style.articleScale === 100 ? '' : `全文 ${state.style.articleScale}%`;
  document.getElementById('delivery-meta').textContent = [theme?.name || '自定义样式', dom.docStatsPill.textContent, proportion].filter(Boolean).join(' · ');
  const width = dom.canvasCard.offsetWidth;
  document.getElementById('delivery-poster-meta').textContent = [
    width ? `${width} px 画布` : '跟随预览宽度',
    state.simDark ? '深色' : '浅色',
    state.simChrome ? '微信界面' : '',
  ].filter(Boolean).join(' · ');
}

function downloadBlob(content, filename, mimeType) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ============================================================================
// Bind Event Listeners
// ============================================================================

function bindEvents() {
  // Markdown editor live typing
  dom.editorInput.addEventListener('input', () => {
    state.markdown = dom.editorInput.value;
    editorHighlight.paint();
    translateDialog?.refresh();
    scheduleRender();
  });

  const titleInput = document.getElementById('input-publish-title');
  const digestInput = document.getElementById('input-publish-digest');
  const captionInput = document.getElementById('input-publish-caption');
  titleInput.addEventListener('input', () => {
    const draft = activeDraft();
    if (!draft) return;
    const value = titleInput.value.replace(/[\r\n]+/g, ' ');
    if (titleInput.value !== value) titleInput.value = value;
    draft.title = value.replace(/\s+/g, ' ').trim();
    draft.titleCustom = Boolean(draft.title);
    stampDraft(draft);
    renderPreview();
  });
  digestInput.addEventListener('input', () => {
    const draft = activeDraft();
    if (!draft) return;
    const value = digestInput.value.replace(/[\r\n]+/g, ' ');
    if (digestInput.value !== value) digestInput.value = value;
    draft.digest = value.replace(/\s+/g, ' ').trim();
    draft.digestCustom = Boolean(draft.digest);
    stampDraft(draft);
    renderPreview();
  });
  captionInput.addEventListener('input', () => {
    const draft = activeDraft();
    if (!draft) return;
    const value = captionInput.value.replace(/\r\n?/g, '\n');
    if (captionInput.value !== value) captionInput.value = value;
    draft.caption = value;
    stampDraft(draft);
    renderPreview();
  });
  document.getElementById('btn-copy-publish-title').addEventListener('click', () => {
    copyPublishText(currentPublishFields().title, '已复制发布标题');
  });
  document.getElementById('btn-copy-publish-digest').addEventListener('click', () => {
    copyPublishText(currentPublishFields().digest, '已复制摘要');
  });
  document.getElementById('btn-copy-publish-caption').addEventListener('click', () => {
    copyPublishText(currentPublishFields().caption, '已复制配文');
  });
  document.getElementById('btn-choose-cover').addEventListener('click', () => {
    document.getElementById('file-cover-input').click();
  });
  document.getElementById('file-cover-input').addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    const draft = activeDraft();
    if (!file || !draft) return;
    try {
      const saved = await storeImage(file);
      draft.cover = saved.path;
      stampDraft(draft);
      persistState();
      syncCoverPreview(draft.cover);
      syncPublishFields();
    } catch (error) {
      showToast(`${file.name || '封面'}：${error?.message || '无法读取'}`);
    }
  });
  document.getElementById('btn-clear-cover').addEventListener('click', () => {
    const draft = activeDraft();
    if (!draft) return;
    draft.cover = '';
    stampDraft(draft);
    persistState();
    syncPublishFields();
  });
  document.getElementById('btn-find-next').addEventListener('click', findNextMatch);
  document.getElementById('btn-replace-one').addEventListener('click', replaceCurrentMatch);
  document.getElementById('btn-replace-all').addEventListener('click', replaceAllMatches);
  document.getElementById('btn-find-close').addEventListener('click', closeFindBar);
  document.getElementById('input-find').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      findNextMatch();
    }
  });
  document.getElementById('input-replace').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      replaceCurrentMatch();
    }
  });

  // Keep Tab available for keyboard navigation.
  dom.editorInput.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey) {
      const k = e.key.toLowerCase();
      if (k === 'b') {
        e.preventDefault();
        insertMarkdownSnippet('bold');
      } else if (k === 'i') {
        e.preventDefault();
        insertMarkdownSnippet('italic');
      } else if (k === 'k') {
        e.preventDefault();
        insertMarkdownSnippet('highlight');
      }
    }
  });

  dom.editorInput.addEventListener('dragover', (event) => {
    if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
  });
  dom.editorInput.addEventListener('drop', (event) => {
    const files = [...(event.dataTransfer?.files || [])];
    if (!files.length) return;
    event.preventDefault();
    if (files.some((file) => file.type.startsWith('image/'))) importImages(files);
    else importDraft(files[0]);
  });

  // Synchronized scroll between editor and preview
  dom.editorInput.addEventListener('scroll', () => {
    editorHighlight.sync();
    const ratio =
      dom.editorInput.scrollTop /
      Math.max(1, dom.editorInput.scrollHeight - dom.editorInput.clientHeight);
    dom.previewScroll.scrollTop =
      ratio *
      Math.max(
        0,
        dom.previewScroll.scrollHeight - dom.previewScroll.clientHeight
      );
  });

  dom.btnToggleSidebar.addEventListener('click', () => {
    state.sidebarOpen = !state.sidebarOpen;
    syncPanels(state.sidebarOpen ? dom.sidebar.querySelector('[data-close-panel]') : dom.btnToggleSidebar);
  });

  dom.btnNewDoc.addEventListener('click', () => {
    createDraft();
    closeOverlay();
    setViewMode('split');
    dom.editorInput.focus();
    showToast('已创建新文稿');
  });

  dom.docListContainer.addEventListener('click', (e) => {
    const delBtn = e.target.closest('[data-del-doc-id]');
    if (delBtn) {
      e.stopPropagation();
      if (state.docs.length <= 1) return;
      const delId = delBtn.dataset.delDocId;
      const title = state.docs.find((doc) => doc.id === delId)?.title || '未命名文稿';
      if (!window.confirm(`删除「${title}」？`)) return;
      flushRender();
      if (!state.docs.some((doc) => doc.id !== delId)) return;
      // An edit time in the future, after a clock change, must not outlive this.
      const deletedAt = Math.max(Date.now(), editTime(state.docs.find((doc) => doc.id === delId)));
      docStore.markDeleted(delId, deletedAt);
      state.docs = state.docs.filter((d) => d.id !== delId);
      if (state.activeDocId === delId) {
        activateDraft(state.docs[0]);
      } else {
        renderPreview();
      }
      persistState();
      // A full storage refuses the first record, and saving has freed space now.
      docStore.markDeleted(delId, deletedAt);
      dom.docListContainer.querySelector('[aria-current]')?.focus();
      showToast('已删除文稿');
      return;
    }
    const btn = e.target.closest('[data-doc-id]');
    if (!btn) return;
    const targetDoc = state.docs.find((d) => d.id === btn.dataset.docId);
    if (!targetDoc) return;
    if (targetDoc.id !== state.activeDocId) activateDraft(targetDoc);
    closeOverlay();
  });

  dom.tocListContainer.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-toc-id]');
    if (!btn) return;
    showCurrentProof();
    closeOverlay();
    if (compactWorkspace.matches) setViewMode('split');
    const headings = collectOutline(state.markdown, { skipToc: false });
    const index = Number(btn.dataset.tocIndex);
    const matched = headings[index] && headings[index].text === btn.textContent ? index : headings.findIndex((item) => item.text === btn.textContent);
    const offset = headingOffset(state.markdown, matched >= 0 ? matched : index);
    if (offset >= 0) revealEditorOffset(offset);
    const headingEl = document.getElementById(btn.dataset.tocId);
    if (headingEl) {
      headingEl.scrollIntoView({ behavior: reducedMotion.matches ? 'instant' : 'smooth', block: 'start' });
    }
  });

  dom.btnInsertToc.addEventListener('click', () => {
    const result = upsertToc(state.markdown);
    if (!result.changed) {
      showToast(collectHasHeading() ? '目录已是最新' : '正文里还没有可列入目录的标题');
      return;
    }
    closeOverlay();
    applyDocumentEdit(result.text);
    const tocAt = result.text.indexOf('<!-- toc -->');
    if (tocAt >= 0) revealEditorOffset(tocAt);
    showToast(hasTocBlock(state.markdown) ? '已写入正文目录，可以撤销' : '已插入目录，可以撤销');
  });

  dom.btnFormatMarkdown.addEventListener('click', () => {
    const formatted = formatMarkdown(state.markdown);
    if (formatted === state.markdown) {
      showToast('正文已经是整理后的排版');
      return;
    }
    closeOverlay();
    applyDocumentEdit(formatted);
    showToast('已格式化正文，可以撤销');
  });

  dom.btnViewSplit.addEventListener('click', () => setViewMode('split'));
  dom.btnViewPreview.addEventListener('click', () => setViewMode('preview'));

  dom.zoomOut.addEventListener('click', () => stepPreviewZoom(-1));
  dom.zoomIn.addEventListener('click', () => stepPreviewZoom(1));
  dom.zoomReset.addEventListener('click', () => setPreviewZoom(100));
  dom.zoomFit.addEventListener('click', () => {
    state.fitPreviewWidth = true;
    updatePreviewZoom(true);
  });
  dom.previewScroll.addEventListener('keydown', (event) => {
    if (event.target !== dom.previewScroll || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === '+' || event.key === '=') stepPreviewZoom(1);
    else if (event.key === '-' || event.key === '−') stepPreviewZoom(-1);
    else if (event.key === '0') setPreviewZoom(100);
    else return;
    event.preventDefault();
  });

  // Device width switchers
  document.querySelectorAll('[data-width]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const w = btn.dataset.width;
      state.deviceWidth = w;
      document
        .querySelectorAll('[data-width]')
        .forEach((b) => b.classList.toggle('active', b === btn));
      updateCanvasSimulationClasses();
    });
  });

  // Environment simulation toggles: WeChat App Chrome & WeChat Dark Mode
  dom.btnSimChrome.addEventListener('click', () => {
    state.simChrome = !state.simChrome;
    dom.btnSimChrome.classList.toggle('active', state.simChrome);
    updateCanvasSimulationClasses();
  });

  dom.btnSimDark.addEventListener('click', () => {
    state.simDark = !state.simDark;
    dom.btnSimDark.classList.toggle('active', state.simDark);
    updateCanvasSimulationClasses();
    schedulePagePreview();
  });

  // Top-right Copy / Publish / Style drawer buttons
  dom.btnCopyWeChat.addEventListener('click', () => copyForWeChat());

  dom.btnPublishModal.addEventListener('click', () => {
    flushRender();
    showCurrentProof();
    updateDeliveryDetails();
    dom.modalBtnCopyNativeCode.hidden = !dom.previewContent.querySelector('.wechat-code-card');
    dom.modalContentNote.hidden = !state.removedTags.length;
    dom.modalContentNote.textContent = removedContentNote(state.removedTags);
    const privateImages = countPrivateImages(dom.previewContent);
    dom.modalImageNote.hidden = !privateImages;
    dom.modalImageNote.textContent = `有 ${privateImages} 张本地或临时图片。复制排版时会把能读取的图片一起写入剪贴板；读不到的图片会单独提示。`;
    const unreadable = unreadableAuthorText();
    const contrastHint = document.getElementById('modal-contrast-note');
    contrastHint.hidden = !unreadable;
    contrastHint.textContent = unreadable ? contrastNote(unreadable) : '';
    dom.modalExternalLinkNote.hidden = !dom.previewContent.querySelector('.article-footnotes')
      && ![...dom.previewContent.querySelectorAll('a[href]')].some((link) => isExternalLink(link.getAttribute('href')));
    dom.publishModal.showModal();
    placeToasts();
  });
  dom.btnCloseModal.addEventListener('click', () => dom.publishModal.close());
  dom.publishModal.addEventListener('close', placeToasts);
  dom.publishModal.addEventListener('click', (e) => {
    if (e.target === dom.publishModal) dom.publishModal.close();
  });

  dom.btnToggleDrawer.addEventListener('click', () => {
    if (state.viewMode !== 'style') setViewMode('style');
  });
  dom.btnCompareStyle.addEventListener('click', () => {
    state.beforeProof = !state.beforeProof;
    renderPreview();
  });
  // Editing any style control returns the canvas to the live proof.
  const resumeProof = (event) => {
    if (!state.beforeProof || event.target.closest('#btn-compare-style, #btn-component-specimen, #select-component, [data-component]')) return;
    state.beforeProof = false;
    renderPreview();
  };
  dom.styleDrawer.addEventListener('click', resumeProof, true);
  dom.styleDrawer.addEventListener('input', resumeProof, true);
  document.getElementById('workspace-scrim').addEventListener('click', closeOverlay);
  document.querySelectorAll('[data-close-panel]').forEach((button) => {
    button.addEventListener('click', closeOverlay);
  });
  const more = document.getElementById('editor-more');
  document.addEventListener('click', (event) => {
    if (more.open && !more.contains(event.target)) more.open = false;
    if (event.target.closest('.editor-more-options button')) more.open = false;
  });
  document.addEventListener('keydown', (event) => {
    if (translateDialog?.isOpen()) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f' && !dom.publishModal.open) {
      const editorVisible = document.getElementById('editor-pane')?.checkVisibility();
      if (editorVisible) {
        event.preventDefault();
        openFindBar();
        return;
      }
    }
    if (event.key !== 'Escape' || dom.publishModal.open) return;
    if (closeFindBar()) return;
    if (more.open) {
      more.open = false;
      more.querySelector('summary').focus();
    } else {
      closeOverlay();
    }
  });

  dom.previewScroll.addEventListener('scroll', () => {
    dom.btnScrollTop.classList.toggle('hidden', dom.previewScroll.scrollTop < 160);
  }, { passive: true });

  dom.btnScrollTop.addEventListener('click', () => {
    dom.previewScroll.focus({ preventScroll: true });
    dom.previewScroll.scrollTo({ top: 0, behavior: reducedMotion.matches ? 'instant' : 'smooth' });
  });

  // Delegated click handler for per-code-block quick "复制" button inside preview canvas
  dom.previewContent.addEventListener('click', async (e) => {
    const copyBtn = e.target.closest('.code-copy-btn');
    if (!copyBtn) return;
    e.preventDefault();
    e.stopPropagation();

    const rawEncoded = copyBtn.getAttribute('data-raw-code') || '';
    const rawCode = decodeURIComponent(rawEncoded);

    try {
      await navigator.clipboard.writeText(rawCode);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = rawCode;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      let copied = false;
      try {
        copied = document.execCommand('copy');
      } finally {
        ta.remove();
        copyBtn.focus();
      }
      if (!copied) {
        showToast('复制失败，请选中代码后手动复制');
        return;
      }
    }

    const origText = copyBtn.textContent;
    copyBtn.textContent = '✓ 已复制';
    copyBtn.classList.add('copied');
    showToast('已复制代码块源码');

    setTimeout(() => {
      copyBtn.textContent = origText;
      copyBtn.classList.remove('copied');
    }, 1800);
  });

  // MECE Style Drawer Category Filter Tabs
  document.querySelectorAll('[data-style-tab]').forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      const targetCat = tabBtn.dataset.styleTab;
      if (targetCat !== 'component' && targetCat !== 'all') setComponentSpecimen(false);
      document
        .querySelectorAll('[data-style-tab]')
        .forEach((b) => b.classList.toggle('active', b === tabBtn));

      syncPressedStates(document.querySelectorAll('[data-style-tab]'));
      document.querySelector('.style-drawer-scroll').scrollTop = 0;
      document.querySelectorAll('[data-cat-group]').forEach((grp) => {
        if (targetCat === 'all' || grp.dataset.catGroup === targetCat) {
          grp.classList.remove('hidden');
        } else {
          grp.classList.add('hidden');
        }
      });
      if (contrastStale) scheduleContrastCheck();
    });
  });

  dom.componentButtons.forEach((button) => {
    button.addEventListener('click', () => selectComponent(button.dataset.component));
  });
  dom.selectComponent.addEventListener('change', () => selectComponent(dom.selectComponent.value));
  dom.btnLocateComponent.addEventListener('click', () => locateComponent(0));
  dom.btnComponentPrevious.addEventListener('click', () => locateComponent(-1));
  dom.btnComponentNext.addEventListener('click', () => locateComponent(1));
  dom.btnRevertComponent.addEventListener('click', revertComponent);
  dom.articleScale.addEventListener('change', () => {
    state.style.articleScale = normalizedArticleScale(dom.articleScale.value);
    renderPreview();
  });
  dom.btnComponentSpecimen.addEventListener('click', () => setComponentSpecimen(!state.specimenActive));
  dom.componentOptions.forEach((select) => {
    select.addEventListener('change', () => {
      const key = select.dataset.componentOption;
      state.style[key] = select.value;
      renderPreview();
    });
  });

  // Style Panel Delegated Clicks
  dom.ctrlThemeMain.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-theme-id]');
    if (btn) applyThemePreset(btn.dataset.themeId);
  });

  dom.ctrlThemeGallery.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-theme-id]');
    if (btn) applyThemePreset(btn.dataset.themeId);
  });

  dom.btnExploreThemes.addEventListener('click', () => {
    dom.galleryThemesBox.classList.toggle('hidden');
    syncThemeGallery();
  });

  dom.btnResetStyle.addEventListener('click', () => {
    state.style.articleScale = DEFAULT_STYLE_STATE.articleScale;
    Object.assign(state.style, COMPONENT_STYLE_DEFAULTS);
    applyThemePreset(state.style.themeId || 'elegant');
  });

  dom.ctrlFontFamily.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-font]');
    if (!btn) return;
    state.style.fontFamily = btn.dataset.font;
    syncStylePanelUI();
    renderPreview();
  });

  // Reset all component fonts to inherit from global base font
  if (dom.btnResetCompFonts) {
    dom.btnResetCompFonts.addEventListener('click', () => {
      state.style.componentFonts = structuredClone(DEFAULT_COMPONENT_FONTS);
      syncStylePanelUI();
      renderPreview();
      showToast('已重置字体覆盖');
    });
  }

  // Delegate change events for any [data-comp-font-select] dropdown
  document.addEventListener('change', (e) => {
    const sel = e.target.closest('[data-comp-font-select]');
    if (!sel) return;
    const compId = sel.dataset.compFontSelect;
    if (!state.style.componentFonts) {
      state.style.componentFonts = structuredClone(DEFAULT_COMPONENT_FONTS);
    }
    state.style.componentFonts[compId] = sel.value;
    syncStylePanelUI();
    renderPreview();
  });

  // Custom local/web font-family stack inputs
  if (dom.inputCustomHeadingFont) {
    dom.inputCustomHeadingFont.addEventListener('input', (e) => {
      if (!state.style.componentFonts) {
        state.style.componentFonts = structuredClone(DEFAULT_COMPONENT_FONTS);
      }
      state.style.componentFonts.customHeadingStack = e.target.value;
      renderPreview();
    });
  }

  if (dom.inputCustomBodyFont) {
    dom.inputCustomBodyFont.addEventListener('input', (e) => {
      if (!state.style.componentFonts) {
        state.style.componentFonts = structuredClone(DEFAULT_COMPONENT_FONTS);
      }
      state.style.componentFonts.customBodyStack = e.target.value;
      renderPreview();
    });
  }

  dom.ctrlFontSize.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-size]');
    if (!btn) return;
    state.style.fontSize = btn.dataset.size;
    syncStylePanelUI();
    renderPreview();
  });

  dom.ctrlLineHeight.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-lh]');
    if (!btn) return;
    state.style.lineHeight = btn.dataset.lh;
    syncStylePanelUI();
    renderPreview();
  });

  dom.ctrlParaSpacing.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ps]');
    if (!btn) return;
    state.style.paragraphSpacing = btn.dataset.ps;
    syncStylePanelUI();
    renderPreview();
  });

  dom.ctrlLetterSpacing.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ls]');
    if (!btn) return;
    state.style.letterSpacing = btn.dataset.ls;
    syncStylePanelUI();
    renderPreview();
  });

  dom.ctrlLinkColor.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-link-color]');
    if (!btn) return;
    state.style.linkColorMode = btn.dataset.linkColor;
    syncStylePanelUI();
    renderPreview();
  });

  dom.ctrlQuoteBg.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-quote-bg]');
    if (!btn) return;
    state.style.quoteBgMode = btn.dataset.quoteBg;
    syncStylePanelUI();
    renderPreview();
  });

  dom.ctrlColorSwatches.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-color-hex]');
    if (!btn) return;
    state.style.primaryColor = btn.dataset.colorHex;
    syncStylePanelUI();
    renderPreview();
  });

  // Custom Color Input
  dom.inputCustomColor.addEventListener('input', (e) => {
    state.style.primaryColor = e.target.value.toUpperCase();
    syncStylePanelUI();
    renderPreview();
  });

  dom.inputCustomHex.addEventListener('change', (e) => {
    let val = e.target.value.trim();
    if (!val.startsWith('#')) val = '#' + val;
    if (/^#[0-9A-Fa-f]{6}$/.test(val)) {
      state.style.primaryColor = val.toUpperCase();
      syncStylePanelUI();
      renderPreview();
    } else {
      dom.inputCustomHex.value = state.style.primaryColor;
    }
  });

  // Heading Level & Style Dropdowns
  dom.selectHeadingLevel.addEventListener('change', (e) => {
    state.style.activeHeadingLevel = e.target.value;
    populateHeadingVariantOptions();
  });

  dom.selectHeadingVariant.addEventListener('change', (e) => {
    const lvl = state.style.activeHeadingLevel || 'h2';
    state.style.headingStyles[lvl] = e.target.value;
    renderPreview();
  });

  // Code Theme Dropdown
  dom.selectCodeTheme.addEventListener('change', (e) => {
    state.style.codeTheme = e.target.value;
    renderPreview();
  });

  // Component Styling Controls (Table, HR, Image, Callout)
  dom.ctrlTableStyle.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-table-style]');
    if (!btn) return;
    state.style.tableStyle = btn.dataset.tableStyle;
    syncStylePanelUI();
    renderPreview();
  });

  dom.ctrlHrStyle.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-hr-style]');
    if (!btn) return;
    state.style.hrStyle = btn.dataset.hrStyle;
    syncStylePanelUI();
    renderPreview();
  });

  dom.ctrlImageStyle.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-image-style]');
    if (!btn) return;
    state.style.imageStyle = btn.dataset.imageStyle;
    syncStylePanelUI();
    renderPreview();
  });

  dom.ctrlCalloutStyle.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-callout-style]');
    if (!btn) return;
    state.style.calloutStyle = btn.dataset.calloutStyle;
    syncStylePanelUI();
    renderPreview();
  });

  // Toggles
  dom.toggleMacCode.addEventListener('click', () => {
    state.style.macCodeBlock = !state.style.macCodeBlock;
    syncStylePanelUI();
    renderPreview();
  });

  dom.toggleLineNumbers.addEventListener('click', () => {
    state.style.codeLineNumbers = !state.style.codeLineNumbers;
    syncStylePanelUI();
    renderPreview();
  });

  if (dom.toggleHideOrgToc) {
    dom.toggleHideOrgToc.addEventListener('click', () => {
      state.style.hideOrgToc = !state.style.hideOrgToc;
      syncStylePanelUI();
      renderPreview();
    });
  }

  dom.toggleJustify.addEventListener('click', () => {
    state.style.justifyText = !state.style.justifyText;
    syncStylePanelUI();
    renderPreview();
  });

  dom.toggleIndent.addEventListener('click', () => {
    state.style.firstLineIndent = !state.style.firstLineIndent;
    syncStylePanelUI();
    renderPreview();
  });

  dom.toggleFootnotes.addEventListener('click', () => {
    state.style.footnoteLinks = !state.style.footnoteLinks;
    syncStylePanelUI();
    renderPreview();
  });

  dom.toggleImgCaption.addEventListener('click', () => {
    state.style.showImageCaption = state.style.showImageCaption === false;
    syncStylePanelUI();
    renderPreview();
  });

  // Brand Header & Footer Card Controls
  dom.toggleHeaderCard.addEventListener('click', () => {
    state.style.enableHeaderCard = !state.style.enableHeaderCard;
    syncStylePanelUI();
    renderPreview();
  });

  [dom.inputHeaderTag, dom.inputHeaderAuthor, dom.inputHeaderAccount].forEach(
    (inp) => {
      inp.addEventListener('input', () => {
        state.style.headerTag = dom.inputHeaderTag.value;
        state.style.headerAuthor = dom.inputHeaderAuthor.value;
        state.style.headerAccount = dom.inputHeaderAccount.value;
        renderPreview();
      });
    }
  );

  dom.toggleFooterCard.addEventListener('click', () => {
    state.style.enableFooterCard = !state.style.enableFooterCard;
    syncStylePanelUI();
    renderPreview();
  });

  dom.ctrlFooterStyle.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-footer-style]');
    if (!btn) return;
    state.style.footerStyle = btn.dataset.footerStyle;
    syncStylePanelUI();
    renderPreview();
  });

  [dom.inputFooterTitle, dom.inputFooterDesc, dom.inputFooterCta].forEach(
    (inp) => {
      inp.addEventListener('input', () => {
        state.style.footerTitle = dom.inputFooterTitle.value;
        state.style.footerDesc = dom.inputFooterDesc.value;
        state.style.footerCta = dom.inputFooterCta.value;
        renderPreview();
      });
    }
  );

  // Save & Apply User Custom Presets
  dom.btnSaveUserPreset.addEventListener('click', () => {
    const activeTheme =
      THEME_PRESETS.find((t) => t.id === state.style.themeId)?.name || '自定义';
    const presetName = `${activeTheme} · ${state.style.fontSize}`;
    const newPreset = {
      id: `user-preset-${Date.now()}`,
      name: presetName,
      color: state.style.primaryColor,
      style: structuredClone(state.style),
    };
    state.userPresets.push(newPreset);
    persistState();
    renderUserPresetsList();
    showToast(`已收藏当前样式方案：「${presetName}」`);
  });

  dom.userPresetsList.addEventListener('click', (e) => {
    const delBtn = e.target.closest('[data-del-user-preset]');
    if (delBtn) {
      e.stopPropagation();
      const id = delBtn.dataset.delUserPreset;
      state.userPresets = state.userPresets.filter((p) => p.id !== id);
      persistState();
      renderUserPresetsList();
      dom.btnSaveUserPreset.focus();
      showToast('已移除收藏方案');
      return;
    }
    const pill = e.target.closest('[data-apply-user-preset]');
    if (pill) {
      const found = state.userPresets.find(
        (p) => p.id === pill.dataset.applyUserPreset
      );
      if (found) {
        state.style = mergeStyle(found.style);
        syncStylePanelUI();
        renderPreview();
        dom.userPresetsList.querySelector('[data-apply-user-preset]')?.focus();
        showToast(`已应用收藏方案：「${found.name}」`);
      }
    }
  });

  // Custom CSS Live Injection
  dom.customCssInput.addEventListener('input', () => {
    state.style.customCss = dom.customCssInput.value;
    dom.customCssTag.textContent = scopeCustomCss(state.style.customCss);
    scheduleContrastCheck();
    schedulePagePreview();
    syncProofInfo(state.style);
    persistState();
  });

  dom.customCssInput.addEventListener('change', () => {
    if (/@import\b/i.test(dom.customCssInput.value)) showToast('自定义 CSS 不支持 @import，公众号也不会加载外部样式');
  });

  document.getElementById('btn-set-default-style').addEventListener('click', () => {
    state.defaultStyle = mergeStyle(state.style);
    persistState();
    showToast('当前样式已设为新文稿默认');
  });
  document.getElementById('btn-apply-default-style').addEventListener('click', () => {
    state.style = mergeStyle(state.defaultStyle);
    syncStylePanelUI();
    renderPreview();
    showToast('已将默认样式应用于当前文稿');
  });

  // Export & Import JSON Style Preset
  dom.btnExportConfig.addEventListener('click', () => {
    const json = JSON.stringify(state.style, null, 2);
    downloadBlob(json, documentFilename('json', ' · 样式'), 'application/json');
    showToast('已导出样式配置 JSON');
  });

  dom.btnImportConfig.addEventListener('click', () => {
    dom.configImportInput.click();
  });

  dom.configImportInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const imported = JSON.parse(String(reader.result));
        if (!imported || typeof imported !== 'object' || Array.isArray(imported)) {
          throw new Error('Invalid style preset');
        }
        state.style = mergeStyle(imported);
        syncStylePanelUI();
        renderPreview();
        showToast('成功导入自定义样式配置');
      } catch {
        showToast('配置文件格式无效');
      }
    };
    reader.onerror = () => showToast('配置文件读取失败');
    reader.readAsText(file);
    e.target.value = '';
  });

  // Editor Toolbar Quick Actions
  document.querySelectorAll('[data-md]').forEach((btn) => {
    btn.addEventListener('click', () => {
      insertMarkdownSnippet(btn.dataset.md);
    });
  });

  // Pangu CJK auto-spacing button
  dom.btnPanguFormat.addEventListener('click', () => {
    const spaced = applyPanguSpacing(state.markdown);
    if (spaced === state.markdown) {
      showToast('没有需要补充的空格');
      return;
    }
    const { scrollTop, selectionStart } = dom.editorInput;
    const caret = applyPanguSpacing(state.markdown.slice(0, selectionStart)).length;
    dom.editorInput.focus({ preventScroll: true });
    dom.editorInput.select();
    // The editing command keeps the change on the browser's undo stack.
    if (!document.execCommand('insertText', false, spaced)) {
      dom.editorInput.value = spaced;
      state.markdown = spaced;
      editorHighlight.paint();
      renderPreview();
    }
    dom.editorInput.setSelectionRange(caret, caret);
    dom.editorInput.scrollTop = scrollTop;
    showToast('已补充中英文之间的空格，可以撤销');
  });

  dom.btnImportMd.addEventListener('click', () => {
    dom.fileImportInput.click();
  });

  dom.fileImportInput.addEventListener('change', (event) => {
    const file = event.target.files?.[0];
    if (file) importDraft(file);
    event.target.value = '';
  });

  // Modal export actions
  dom.modalBtnCopyRich.addEventListener('click', () => {
    dom.publishModal.close();
    copyForWeChat();
  });

  dom.modalBtnCopyNativeCode.addEventListener('click', () => {
    dom.publishModal.close();
    copyForWeChat({ nativeCode: true });
  });

  dom.modalBtnExportPoster.addEventListener('click', () => {
    dom.publishModal.close();
    if (compactWorkspace.matches && state.viewMode === 'split') setViewMode('preview');
    exportLongImagePoster();
  });

  dom.modalBtnCopyHtml.addEventListener('click', async () => {
    try {
      if (!(await finishArticle())) return;
      const article = buildPublishArticle();
      const { embedClipboardImages } = await import('./offlineExport.js');
      const failedImages = await embedClipboardImages(article);
      if ([...article.querySelectorAll('img')].some((image) => /^blob:/i.test(image.getAttribute('src') || ''))) {
        throw new Error('图片仍是临时地址');
      }
      const missingNotes = [...article.querySelectorAll('.article-image-missing')].map((note) => note.textContent.replace(/^图片无法显示：/, '') || '未命名');
      const unreadImages = [...new Set([...failedImages, ...missingNotes])];
      await navigator.clipboard.writeText(article.outerHTML);
      showDeliveryToast(unreadImages.length
        ? `已复制 HTML 源码，但有 ${unreadImages.length} 张图片无法写入：${unreadImages.join('、')}`
        : '已复制全量内联 HTML 源码');
    } catch {
      showToast('复制失败');
    }
    dom.publishModal.close();
  });

  dom.modalBtnDownloadMd.addEventListener('click', () => {
    downloadBlob(
      state.markdown,
      documentFilename('md'),
      'text/markdown;charset=utf-8'
    );
    showToast('已下载 Markdown 原稿');
    dom.publishModal.close();
  });

  dom.modalBtnDownloadHtml.addEventListener('click', async () => {
    if (dom.modalBtnDownloadHtml.disabled) return;
    dom.modalBtnDownloadHtml.disabled = true;
    dom.publishModal.close();
    try {
      if (!(await finishArticle())) return;
      const article = dom.previewContent.querySelector('#wechat-article-root');
      const title = document.getElementById('active-doc-title').textContent;
      const filename = documentFilename('html');
      const customCss = state.style.customCss || '';
      showToast('正在内嵌图片资源…');
      const { exportOfflineArticle } = await import('./offlineExport.js');
      const standalone = await exportOfflineArticle(article, title, customCss);
      downloadBlob(standalone, filename, 'text/html;charset=utf-8');
      showDeliveryToast('已导出可离线打开的 HTML 网页');
    } catch (error) {
      console.error(error);
      showToast(error.message || '资源内嵌失败，请重试');
    } finally {
      dom.modalBtnDownloadHtml.disabled = false;
    }
  });

  dom.modalBtnExportJson.addEventListener('click', () => {
    const json = JSON.stringify(state.style, null, 2);
    downloadBlob(json, documentFilename('json', ' · 样式'), 'application/json');
    showToast('已备份主题样式配置 JSON');
    dom.publishModal.close();
  });
}

function activateDraft(draft) {
  flushRender();
  state.componentIndex = -1;
  state.beforeProof = false;
  state.specimenActive = false;
  state.activeDocId = draft.id;
  state.markdown = draft.content ?? '';
  state.style = mergeStyle(draft.style ?? state.defaultStyle);
  recordedStyle = JSON.stringify(state.style);
  if (state.viewMode === 'style') state.proofBaseline = structuredClone(state.style);
  dom.editorInput.value = state.markdown;
  dom.editorInput.scrollTop = 0;
  editorHighlight.paint();
  dom.previewScroll.scrollTop = 0;
  syncStylePanelUI();
  renderPreview();
}

function createDraft(content = '', title = '未命名文稿') {
  flushRender();
  const draft = { id: `doc-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`, title, baseTitle: title === '未命名文稿' ? '' : title, tag: '草稿', content, updatedAt: Date.now() };
  state.docs.unshift(draft);
  activateDraft(draft);
}

async function importDraft(file) {
  if (!/\.(md|markdown|txt|org)$/i.test(file.name)) {
    showToast('请选择 Markdown 或纯文本文件');
    return;
  }
  try {
    createDraft(decodeText(await file.arrayBuffer()), file.name.replace(/\.[^.]+$/, ''));
    dom.editorInput.focus();
    showToast(state.removedTags.length ? `已导入。${removedContentNote(state.removedTags)}` : `已导入为新文稿：${file.name}`);
  } catch {
    showToast('读取文件失败，请重试');
  }
}

function syncPressedStates(buttons) {
  buttons.forEach((button) => button.setAttribute('aria-pressed', String(button.classList.contains('active'))));
}

function syncThemeGallery() {
  const open = !dom.galleryThemesBox.classList.contains('hidden');
  dom.btnExploreThemes.setAttribute('aria-expanded', String(open));
  dom.btnExploreThemes.querySelector('span').textContent = open ? '收起主题' : '更多主题';
}

function selectComponent(component) {
  state.activeComponent = component;
  state.componentIndex = -1;
  dom.selectComponent.value = component;
  dom.componentButtons.forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.component === component));
  });
  dom.componentPanels.forEach((panel) => {
    panel.hidden = panel.dataset.componentPanel !== component;
  });
  if (state.specimenActive) {
    renderPreview();
    dom.previewScroll.scrollTop = 0;
  } else {
    syncProofInfo(state.style);
  }
}

function componentTargets() {
  const selectors = {
    heading: dom.selectHeadingLevel.value,
    list: 'ul, ol',
    quote: 'blockquote, .article-callout',
    image: '.article-image, .article-inline-image',
    table: '.article-table',
    code: '.wechat-code-card, code:not(pre > code)',
    math: '.article-math, .article-inline-math',
    emphasis: ':is(strong, em, del, .article-highlight):not(.article-brand *)',
    link: 'a, [data-link-note], .article-footnotes, .article-note-ref, .article-notes',
    divider: '.article-divider',
  };
  return dom.previewContent.querySelectorAll(selectors[state.activeComponent]);
}

function syncComponentPosition() {
  const count = state.componentIndex >= 0 && !state.specimenActive ? componentTargets().length : 0;
  state.componentIndex = Math.min(state.componentIndex, count - 1);
  dom.componentOccurrences.hidden = state.componentIndex < 0;
  if (dom.componentOccurrences.hidden) return;
  dom.componentPosition.textContent = `${state.componentIndex + 1} / ${count}`;
  dom.btnComponentPrevious.disabled = state.componentIndex === 0;
  dom.btnComponentNext.disabled = state.componentIndex >= count - 1;
}

function locateComponent(direction) {
  showCurrentProof();
  const targets = componentTargets();
  if (!targets.length) {
    state.componentIndex = -1;
    syncComponentPosition();
    showToast('当前文稿没有此组件，可打开样张试调');
    return;
  }
  const start = Math.max(0, state.componentIndex);
  state.componentIndex = Math.max(0, Math.min(targets.length - 1, start + direction));
  syncComponentPosition();
  const scroller = dom.previewScroll;
  const offset = targets[state.componentIndex].getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  scroller.scrollTo({
    top: scroller.scrollTop + offset - 14,
    behavior: reducedMotion.matches ? 'instant' : 'smooth',
  });
}

function componentChanges() {
  if (!state.proofBaseline) return [];
  const extras = {
    heading: ['headingStyles', 'componentFonts.heading', 'componentFonts.customHeadingStack'],
    list: [],
    quote: ['quoteBgMode', 'calloutStyle', 'componentFonts.quote'],
    image: ['imageStyle', 'showImageCaption'],
    table: ['tableStyle', 'componentFonts.table'],
    code: ['codeTheme', 'macCodeBlock', 'codeLineNumbers', 'componentFonts.code', 'componentFonts.customCodeStack'],
    math: [],
    emphasis: [],
    link: ['linkColorMode', 'footnoteLinks'],
    divider: ['hrStyle'],
  };
  const panel = document.getElementById(`component-${state.activeComponent}`);
  const paths = [...panel.querySelectorAll('[data-component-option]')].map((select) => select.dataset.componentOption);
  return [...paths, ...extras[state.activeComponent]].flatMap((path) => {
    const [key, child] = path.split('.');
    const current = child ? state.style[key][child] : state.style[key];
    const original = child ? state.proofBaseline[key][child] : state.proofBaseline[key];
    return JSON.stringify(current) === JSON.stringify(original) ? [] : [{ key, child, original }];
  });
}

function revertComponent() {
  for (const { key, child, original } of componentChanges()) {
    if (child) state.style[key][child] = structuredClone(original);
    else state.style[key] = structuredClone(original);
  }
  syncStylePanelUI();
  renderPreview();
  const selected = [...dom.componentButtons].find((button) => button.dataset.component === state.activeComponent);
  (compactWorkspace.matches ? dom.selectComponent : selected)?.focus({ preventScroll: true });
}

function setComponentSpecimen(active) {
  if (state.specimenActive === active) return;
  if (active) state.documentScroll = dom.previewScroll.scrollTop;
  state.specimenActive = active;
  if (active) state.componentIndex = -1;
  renderPreview();
  dom.previewScroll.scrollTop = active ? 0 : state.documentScroll;
}

function showCurrentProof() {
  const wasComparing = state.beforeProof;
  state.beforeProof = false;
  if (state.specimenActive) setComponentSpecimen(false);
  else if (wasComparing) renderPreview();
}

function syncProofInfo(style) {
  const inProof = state.viewMode === 'style';
  dom.proofInfo.hidden = !inProof;
  if (inProof) {
    const theme = THEME_PRESETS.find((item) => item.id === style.themeId);
    const proofLabel = state.beforeProof ? '调整前' : '当前校样';
    dom.proofVersion.textContent = state.specimenActive ? `样张 · ${proofLabel}` : proofLabel;
    const proportion = style.articleScale === 100 ? '' : `全文 ${style.articleScale}%`;
    dom.proofType.textContent = [theme?.name || '自定义', style.fontSize, `行距 ${style.lineHeight}`, proportion].filter(Boolean).join(' / ');
    syncComponentPosition();
  }
  dom.btnComponentSpecimen.setAttribute('aria-pressed', String(state.specimenActive));
  dom.btnComponentSpecimen.textContent = state.specimenActive ? '返回当前文稿' : '查看组件样张';
  dom.btnRevertComponent.disabled = componentChanges().length === 0;
  const styleSignature = (value) => JSON.stringify(value, (key, stored) => key === 'activeHeadingLevel' ? undefined : stored);
  dom.btnCompareStyle.disabled = !state.proofBaseline || styleSignature(state.style) === styleSignature(state.proofBaseline);
  dom.btnCompareStyle.setAttribute('aria-pressed', String(state.beforeProof));
}

function setViewMode(mode) {
  if (mode === state.viewMode) return;
  const wasPreviewing = state.beforeProof || state.specimenActive;
  if (mode === 'style') {
    state.previousViewMode = state.viewMode;
    state.proofBaseline = structuredClone(state.style);
  } else {
    state.componentIndex = -1;
    state.proofBaseline = null;
    state.beforeProof = false;
  }

  state.viewMode = mode;
  for (const name of ['split', 'style', 'preview']) {
    dom.appShell.classList.toggle(`mode-${name}`, name === mode);
  }
  dom.btnViewSplit.classList.toggle('active', mode === 'split');
  dom.btnToggleDrawer.classList.toggle('active', mode === 'style');
  dom.btnViewPreview.classList.toggle('active', mode === 'preview');
  syncPressedStates([dom.btnViewSplit, dom.btnToggleDrawer, dom.btnViewPreview]);
  syncPanels();
  if (state.specimenActive) setComponentSpecimen(false);
  else if (wasPreviewing) renderPreview();
  else syncProofInfo(state.style);
  if (mode === 'style' && contrastStale) scheduleContrastCheck();
}

function syncPanels(focusTarget) {
  dom.appShell.classList.toggle('drawer-closed', state.viewMode !== 'style');
  dom.sidebar.classList.toggle('hidden', !state.sidebarOpen);
  dom.btnToggleSidebar.setAttribute('aria-expanded', String(state.sidebarOpen));
  document.getElementById('workspace-scrim').classList.toggle('hidden', !state.sidebarOpen);
  document.querySelector('.top-navbar').inert = state.sidebarOpen;
  document.getElementById('build-update').inert = state.sidebarOpen;
  document.getElementById('editor-pane').inert = state.sidebarOpen;
  dom.previewPane.inert = state.sidebarOpen;
  dom.styleDrawer.inert = state.sidebarOpen;
  focusTarget?.focus();
}

function closeOverlay() {
  if (state.sidebarOpen) {
    state.sidebarOpen = false;
    syncPanels(dom.btnToggleSidebar);
  } else if (state.viewMode === 'style') {
    setViewMode(state.previousViewMode);
    dom.btnToggleDrawer.focus();
  }
}

function setPreviewZoom(percent) {
  state.fitPreviewWidth = false;
  state.previewZoom = percent;
  updatePreviewZoom(true);
}

function stepPreviewZoom(direction) {
  const current = state.previewZoom;
  const step = direction > 0
    ? zoomSteps.find((percent) => percent > current)
    : zoomSteps.findLast((percent) => percent < current);
  if (step !== undefined) setPreviewZoom(step);
}

function updatePreviewZoom(keepPosition = false) {
  const scroller = dom.previewScroll;
  if (!scroller.clientWidth) return;
  const inset = getComputedStyle(scroller);
  const horizontalPadding = parseFloat(inset.paddingLeft) + parseFloat(inset.paddingRight);
  const available = Math.max(1, Math.floor(scroller.clientWidth - horizontalPadding));
  const baseWidth = Math.min(available, canvasWidths[state.deviceWidth]);
  if (state.fitPreviewWidth) {
    state.previewZoom = Math.min(zoomSteps.at(-1), Math.floor(100 * available / baseWidth));
  }

  const oldRatio = Number(dom.zoomStage.style.getPropertyValue('--canvas-scale')) || 1;
  const newRatio = state.previewZoom / 100;
  const verticalPadding = parseFloat(inset.paddingTop);
  const oldScrollTop = scroller.scrollTop;
  const documentTop = Math.max(0, (oldScrollTop - verticalPadding) / oldRatio);
  const stageLeft = scroller.getBoundingClientRect().left + scroller.clientWidth / 2;
  const paperX = (stageLeft - dom.canvasCard.getBoundingClientRect().left) / oldRatio;

  dom.zoomStage.style.setProperty('--canvas-width', `${baseWidth}px`);
  dom.zoomStage.style.setProperty('--canvas-scale', String(newRatio));
  if (keepPosition && oldRatio !== newRatio) {
    if (oldScrollTop > verticalPadding) {
      scroller.scrollTop = verticalPadding + documentTop * newRatio;
    }
    if (scroller.scrollWidth > scroller.clientWidth) {
      const newLeft = dom.canvasCard.getBoundingClientRect().left;
      scroller.scrollLeft += newLeft + paperX * newRatio - stageLeft;
    }
  }

  dom.previewDimensions.textContent = `${baseWidth} px`;
  dom.zoomReset.textContent = `${state.previewZoom}%`;
  dom.zoomReset.setAttribute('aria-label', `${state.previewZoom}%，恢复 100% 缩放`);
  const status = `校样缩放 ${state.previewZoom}%`;
  if (dom.zoomStatus.textContent !== status) dom.zoomStatus.textContent = status;
  dom.zoomFit.setAttribute('aria-pressed', String(state.fitPreviewWidth));
  dom.zoomOut.disabled = state.previewZoom <= zoomSteps[0];
  dom.zoomIn.disabled = state.previewZoom >= zoomSteps.at(-1);
}

function updateCanvasSimulationClasses() {
  const classes = ['wechat-canvas-card'];
  if (state.simChrome) classes.push('with-wechat-chrome');
  if (state.simDark) classes.push('wechat-dark-sim');
  dom.canvasCard.className = classes.join(' ');
  syncPressedStates(document.querySelectorAll('.device-width-switcher button, .env-sim-switcher button'));

  dom.simHeader.classList.toggle('hidden', !state.simChrome);
  dom.simFooter.classList.toggle('hidden', !state.simChrome);
  dom.previewPane.classList.toggle('sim-chrome-bg', state.simChrome && !state.simDark);
  dom.previewPane.classList.toggle('sim-dark-bg', state.simDark);
  updatePreviewZoom();
}

// ============================================================================
// Initialize Application
// ============================================================================

function watchForBuildUpdate() {
  if (!import.meta.env.PROD || !/^https?:$/.test(location.protocol)) return;
  const moduleSelector = 'script[type="module"][src]';
  const loadedEntry = document.querySelector(moduleSelector)?.getAttribute('src');
  if (!loadedEntry) return;

  const notice = document.getElementById('build-update');
  document.getElementById('btn-reload-build').addEventListener('click', () => {
    persistState();
    if (document.getElementById('doc-save-status').hasAttribute('data-save-error')) {
      showToast('文稿尚未保存，请先导出原稿');
      return;
    }
    location.reload();
  });

  let checking = false;
  const check = async () => {
    if (checking || !notice.hidden || document.visibilityState !== 'visible') return;
    checking = true;
    try {
      const response = await fetch(location.pathname, { cache: 'no-store' });
      if (!response.ok) return;
      const latest = new DOMParser().parseFromString(await response.text(), 'text/html');
      const latestEntry = latest.querySelector(moduleSelector)?.getAttribute('src');
      if (latestEntry && latestEntry !== loadedEntry) notice.hidden = false;
    } catch {
      // Production builds remain usable without a network connection.
    } finally {
      checking = false;
    }
  };
  document.addEventListener('visibilitychange', check);
  window.addEventListener('focus', check);
  window.addEventListener('vite:preloadError', check);
  window.setInterval(check, 30000);
}

const PAGE_CONFIG_KEY = STORAGE_KEY_PAGE;
let pageConfig = normalizePageConfig(readPageConfig());
let pageMode = false;
let pageIndex = 0;
let pageNodes = [];
let pageTimer = 0;
let pageJob = 0;

function readPageConfig() {
  try {
    return JSON.parse(localStorage.getItem(PAGE_CONFIG_KEY) || 'null') || DEFAULT_PAGE_CONFIG;
  } catch {
    return DEFAULT_PAGE_CONFIG;
  }
}

function savePageConfig() {
  localStorage.setItem(PAGE_CONFIG_KEY, JSON.stringify(pageConfig));
}

function schedulePagePreview() {
  clearTimeout(pageTimer);
  pageTimer = setTimeout(() => { refreshPages().catch((error) => console.error(error)); }, 40);
}

// scrollIntoView would also shift the clipped panes around the canvas.
function revealPage(index) {
  const frame = document.getElementById('page-preview-stage').children[index];
  if (!frame) return;
  const scroller = dom.previewScroll;
  const view = scroller.getBoundingClientRect();
  const warning = document.getElementById('page-export-warning');
  if (index === 0 && warning.getClientRects().length) {
    // The export warning above the first page comes before the page itself.
    const top = warning.getBoundingClientRect().top;
    if (top < view.top || top > view.bottom - 60) scroller.scrollTop += top - view.top - 8;
    return;
  }
  const box = frame.getBoundingClientRect();
  if (box.top >= view.top && box.bottom <= view.bottom) return;
  if (box.top < view.top && box.bottom > view.bottom) return;
  const tall = box.height > view.height;
  scroller.scrollTop += (box.top < view.top) !== tall ? box.top - view.top : box.bottom - view.bottom;
}

function applyPageCss() {
  const pageCss = scopePageCss((state.beforeProof ? state.proofBaseline : state.style).customCss);
  let pageCssTag = document.getElementById('page-custom-css-tag');
  if (!pageCssTag) {
    pageCssTag = Object.assign(document.createElement('style'), { id: 'page-custom-css-tag' });
    dom.customCssTag.after(pageCssTag);
  }
  if (pageCssTag.textContent !== pageCss) pageCssTag.textContent = pageCss;
  return pageCss;
}

async function refreshPages() {
  const job = ++pageJob;
  const article = dom.previewContent.querySelector('#wechat-article-root');
  if (!article) return;
  const missing = await resolveLocalImages(article);
  await waitForImages(article);
  if (pageMode) await settleFonts();
  if (job !== pageJob) return;
  if (missing.length) showToast(`有 ${missing.length} 张本地图片找不到，已在原文位置标明`);
  const card = document.getElementById('wechat-canvas-card');
  const preview = document.getElementById('page-preview');
  card.hidden = pageMode;
  preview.hidden = !pageMode;
  if (!pageMode) return;
  pageConfig = normalizePageConfig({ ...pageConfig, background: state.simDark ? '#191919' : '#FFFFFF' });
  const pageCss = applyPageCss();
  const result = await paginateLoadedArticle(article, pageConfig, { dark: Boolean(state.simDark), customCss: Boolean(pageCss) });
  if (job !== pageJob || !pageMode) return;
  pageNodes = result.pages;
  pageIndex = Math.min(pageIndex, pageNodes.length - 1);
  const stage = document.getElementById('page-preview-stage');
  const room = Math.max(240, document.getElementById('preview-scroll-container').clientWidth - 48);
  const scale = Math.min(1, room / pageConfig.width);
  stage.replaceChildren(...pageNodes.map((page) => {
    const frame = document.createElement('div');
    frame.className = 'article-page-frame';
    frame.style.width = `${pageConfig.width * scale}px`;
    frame.style.height = `${pageConfig.height * scale}px`;
    const copy = page.cloneNode(true);
    copy.style.transform = `scale(${scale})`;
    copy.style.transformOrigin = 'top left';
    frame.append(copy);
    return frame;
  }));
  document.getElementById('page-preview-status').textContent = `${pageIndex + 1} / ${pageNodes.length}`;
  const note = document.getElementById('page-preview-note');
  const many = pageConfig.preset === 'linkedin' && pageNodes.length > 20;
  note.hidden = !many;
  note.textContent = many ? `共 ${pageNodes.length} 页。普通 LinkedIn 多图帖最多 20 张，导出不会截断。` : '';
  revealPage(pageIndex);
  stage.querySelectorAll('.article-page').forEach((page, index) => { page.dataset.previewIndex = String(index); });
}

function insertAtCursor(text) {
  const area = dom.editorInput;
  const start = area.selectionStart;
  area.focus({ preventScroll: true });
  area.setSelectionRange(start, area.selectionEnd);
  if (!document.execCommand('insertText', false, text)) {
    area.setRangeText(text, start, area.selectionEnd, 'end');
    state.markdown = area.value;
    renderPreview();
  }
}

async function importImages(files) {
  const images = [...files].filter((file) => file.type.startsWith('image/'));
  if (!images.length) return false;
  const lines = [];
  for (const file of images) {
    try {
      const saved = await storeImage(file);
      const alt = saved.name.replace(/\.[^.]+$/, '');
      lines.push(`![${alt}](${saved.path})`);
    } catch (error) {
      showToast(`${file.name || '图片'}：${error?.message || '无法读取'}`);
    }
  }
  if (lines.length) {
    const area = dom.editorInput;
    const before = area.value.slice(0, area.selectionStart);
    const after = area.value.slice(area.selectionEnd);
    const lead = !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    const tail = !after ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
    insertAtCursor(`${lead}${lines.join('\n\n')}${tail}`);
  }
  return true;
}

function togglePageBreak() {
  const area = dom.editorInput;
  const value = area.value;
  const lineStart = value.lastIndexOf('\n', area.selectionStart - 1) + 1;
  const lineEnd = value.indexOf('\n', area.selectionStart);
  const line = value.slice(lineStart, lineEnd === -1 ? value.length : lineEnd);
  if (/^\s*<!--\s*pagebreak\s*-->\s*$/.test(line)) {
    const end = lineEnd === -1 ? value.length : lineEnd + 1;
    area.setSelectionRange(lineStart, end);
    if (!document.execCommand('insertText', false, '')) {
      area.setRangeText('', lineStart, end, 'start');
      state.markdown = area.value;
      renderPreview();
    }
    return;
  }
  insertAtCursor('\n<!-- pagebreak -->\n');
}

function fillPageConfigForm() {
  document.getElementById('page-preset').value = pageConfig.preset;
  document.getElementById('page-width').value = pageConfig.width;
  document.getElementById('page-height').value = pageConfig.height;
  document.getElementById('page-resolution').value = pageConfig.resolution;
  document.getElementById('page-margin').value = pageConfig.margin;
  document.getElementById('page-numbers').checked = pageConfig.pageNumbers;
  document.getElementById('page-format').value = pageConfig.format;
  document.getElementById('page-quality').value = pageConfig.quality;
}

function readPageConfigForm() {
  pageConfig = normalizePageConfig({
    ...pageConfig,
    preset: document.getElementById('page-preset').value,
    width: document.getElementById('page-width').value,
    height: document.getElementById('page-height').value,
    resolution: document.getElementById('page-resolution').value,
    margin: document.getElementById('page-margin').value,
    pageNumbers: document.getElementById('page-numbers').checked,
    format: document.getElementById('page-format').value,
    quality: document.getElementById('page-quality').value,
    background: state.simDark ? '#191919' : '#FFFFFF',
  });
  savePageConfig();
  schedulePagePreview();
}

async function layOutPages() {
  clearTimeout(pageTimer);
  let job;
  do {
    const pending = refreshPages();
    job = pageJob;
    await pending;
  } while (job !== pageJob && pageMode);
  return pageNodes;
}

function articleIsEmpty() {
  const article = dom.previewContent.querySelector('#wechat-article-root');
  return !article || (!article.textContent.trim() && !article.querySelector('img, svg, hr, canvas, video, iframe'));
}

async function readyPages() {
  if (!(await finishArticle())) return null;
  if (articleIsEmpty()) {
    showToast('文章还没有内容，写点什么再导出');
    return null;
  }
  if (!pageMode) {
    pageMode = true;
    document.getElementById('btn-preview-pages').classList.add('active');
    document.getElementById('btn-preview-flow').classList.remove('active');
    syncPressedStates(document.querySelectorAll('#btn-preview-flow, #btn-preview-pages'));
  }
  return layOutPages();
}

let exportWarningFor = null;
const exportWarningKey = () => `${state.activeDocId}\n${state.markdown}`;

function syncExportWarning() {
  if (exportWarningFor === null || exportWarningFor === exportWarningKey()) return;
  showExportWarning(null);
}

function showExportWarning(warning) {
  exportWarningFor = warning ? exportWarningKey() : null;
  for (const note of document.querySelectorAll('[data-export-warning]')) {
    note.hidden = !warning;
    note.replaceChildren();
    if (!warning) continue;
    const title = Object.assign(document.createElement('strong'), { textContent: warning.title });
    const list = document.createElement('ul');
    list.append(...warning.labels.map((label) => Object.assign(document.createElement('li'), { textContent: label })));
    note.append(title, list, Object.assign(document.createElement('p'), { textContent: warning.advice }));
  }
}

/** Tell which pictures are missing from an export. False when none are. */
function warnMissingImages(done, missing) {
  const warning = missingImagesWarning(missing);
  showExportWarning(warning);
  if (!warning) return false;
  showToast(`${done}，${warning.toast}`, 10000);
  if (dom.publishModal.open) document.getElementById('modal-export-warning').scrollIntoView({ block: 'nearest' });
  if (pageMode && pageIndex === 0) revealPage(0);
  return true;
}

// One page export at a time, so a double click downloads once.
const pageExports = createExportLock({
  onBusy: () => showToast('正在导出，请稍候…'),
  onStalled: () => showToast('导出长时间没有进展，已停止，请重试'),
});

function onceExporting(run) {
  flushRender();
  return pageExports.run(exportWarningKey(), (job) => {
    showExportWarning(null);
    return run(job);
  });
}

function drawPages(pages, config, job, choose) {
  const draft = state.activeDocId;
  return renderPages(pages, config, {
    choose,
    onStep: job.step,
    onRelayout: () => showToast('正在按新加载的字体重新分页…'),
    relayout: async () => (state.activeDocId === draft && pageMode ? layOutPages() : null),
  });
}

const missingIn = (rendered) => rendered.flatMap((page) => page.missing);
const readableReason = (error) => (/[\u4e00-\u9fff]/.test(error?.message || '') ? error.message : '');

function exportPages(mode) {
  return onceExporting(async (job) => {
    try {
      const pages = await readyPages();
      job.step();
      if (!pages?.length) return;
      const config = { ...pageConfig };
      let first = mode === 'current' ? pageIndex : 0;
      showToast('正在导出页面…');
      const rendered = await drawPages(pages, config, job, (all) => {
        if (mode !== 'current') return all;
        first = Math.min(first, all.length - 1);
        return [all[first]];
      });
      const notes = [];
      const files = rendered.map((page, i) => {
        const index = first + i + 1;
        if (page.adjusted) notes.push(`第 ${index} 页超过 5 MB，JPEG 质量已调到 ${page.quality}`);
        if (page.overLimit) notes.push(`第 ${index} 页仍超过 5 MB，请改用标准清晰度或 PNG 以外的更低分辨率`);
        return { name: pageFilename(index, config.format), data: page.blob };
      });
      const zip = mode === 'zip' ? await zipStore(files) : null;
      job.step();
      if (zip) downloadBlob(zip, 'article-pages.zip', 'application/zip');
      else files.forEach((file) => downloadBlob(file.data, file.name, file.data.type));
      const pixels = pagePixels(config);
      const done = `已导出 ${files.length} 张 ${pixels.width}×${pixels.height} 图片`;
      if (!warnMissingImages(done, missingIn(rendered))) showToast(notes[0] || done);
    } catch (error) {
      if (!job.live) return;
      console.warn('Page export failed', error);
      const reason = readableReason(error);
      showToast(`${mode === 'zip' ? 'ZIP' : '图片'}导出失败${reason ? `（${reason}）` : ''}，请重试`);
    }
  });
}

function exportPdf() {
  return onceExporting(async (job) => {
    try {
      const pages = await readyPages();
      job.step();
      if (!pages?.length) return;
      const config = { ...pageConfig };
      showToast('正在导出 PDF…');
      const rendered = await drawPages(pages, { ...config, format: 'jpeg' }, job);
      const notes = [];
      const images = rendered.map((page, i) => {
        if (page.adjusted) notes.push(`第 ${i + 1} 页超过 5 MB，JPEG 质量已调到 ${page.quality}`);
        if (page.overLimit) notes.push(`第 ${i + 1} 页仍超过 5 MB，请改用标准清晰度`);
        return { image: page.blob, texts: page.texts };
      });
      // The font is large, and a slow download is still progress.
      const pdf = await pdfFromPageImages(images, config, { onProgress: () => { if (job.live) job.step(); } });
      job.step();
      downloadBlob(pdf, documentFilename('pdf'), 'application/pdf');
      const done = `已导出 ${images.length} 页 PDF`;
      if (!warnMissingImages(done, missingIn(rendered))) showToast(notes[0] || done);
    } catch (error) {
      if (!job.live) return;
      console.warn('PDF export failed', error);
      showToast(readableReason(error) || 'PDF 导出失败，请检查网络后重试');
    }
  });
}

async function exportMarkdownBundle() {
  const paths = [...new Set(referencedAssets(state.markdown))];
  const files = [{ name: 'article.md', data: new Blob([state.markdown], { type: 'text/markdown' }) }];
  for (const path of paths) {
    const record = await readAsset(path);
    if (!record) {
      showToast(`缺少图片 ${path}`);
      continue;
    }
    files.push({ name: path.replace(/^\.\//, ''), data: record.blob });
  }
  downloadBlob(await zipStore(files), documentFilename('zip', ' · 图文'), 'application/zip');
}

function bindPublishing() {
  // Pages laid out before a web font arrived no longer match it.
  document.fonts?.addEventListener('loadingdone', () => {
    if (pageMode && !pageExports.busy) schedulePagePreview();
  });
  document.getElementById('btn-preview-flow').addEventListener('click', () => {
    pageMode = false;
    document.getElementById('btn-preview-flow').classList.add('active');
    document.getElementById('btn-preview-pages').classList.remove('active');
    syncPressedStates(document.querySelectorAll('#btn-preview-flow, #btn-preview-pages'));
    schedulePagePreview();
  });
  document.getElementById('btn-preview-pages').addEventListener('click', () => {
    pageMode = true;
    document.getElementById('btn-preview-pages').classList.add('active');
    document.getElementById('btn-preview-flow').classList.remove('active');
    syncPressedStates(document.querySelectorAll('#btn-preview-flow, #btn-preview-pages'));
    schedulePagePreview();
  });
  document.getElementById('btn-page-prev').addEventListener('click', () => {
    pageIndex = Math.max(0, pageIndex - 1);
    document.getElementById('page-preview-status').textContent = `${pageIndex + 1} / ${pageNodes.length}`;
    revealPage(pageIndex);
  });
  document.getElementById('btn-page-next').addEventListener('click', () => {
    pageIndex = Math.min(pageNodes.length - 1, pageIndex + 1);
    document.getElementById('page-preview-status').textContent = `${pageIndex + 1} / ${pageNodes.length}`;
    revealPage(pageIndex);
  });
  document.getElementById('btn-page-config').addEventListener('click', () => {
    fillPageConfigForm();
    document.getElementById('page-config-modal').showModal();
  });
  document.getElementById('btn-close-page-config').addEventListener('click', () => document.getElementById('page-config-modal').close());
  document.getElementById('page-config-modal').addEventListener('change', readPageConfigForm);
  document.getElementById('btn-insert-image').addEventListener('click', () => document.getElementById('file-image-input').click());
  document.getElementById('file-image-input').addEventListener('change', (event) => {
    importImages(event.target.files);
    event.target.value = '';
  });
  document.getElementById('btn-page-break').addEventListener('click', togglePageBreak);
  dom.editorInput.addEventListener('paste', (event) => {
    const files = [...(event.clipboardData?.files || [])];
    const itemFiles = [...(event.clipboardData?.items || [])]
      .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter(Boolean);
    const images = (files.length ? files : itemFiles).filter((file) => file.type.startsWith('image/'));
    if (!images.length) return;
    event.preventDefault();
    importImages(images);
  });
  document.getElementById('modal-btn-export-page').addEventListener('click', () => exportPages('current'));
  document.getElementById('modal-btn-export-pages').addEventListener('click', () => exportPages('all'));
  document.getElementById('modal-btn-export-pages-zip').addEventListener('click', () => exportPages('zip'));
  document.getElementById('modal-btn-export-pages-pdf').addEventListener('click', exportPdf);
  document.getElementById('modal-btn-export-assets').addEventListener('click', exportMarkdownBundle);
}

/** Slides are made from a copy, so the article, its style and the page settings stay as they are. */
async function loadSlideSource() {
  if (!(await finishArticle())) return null;
  const article = dom.previewContent.querySelector('#wechat-article-root');
  if (!article) return null;
  let copy = article.cloneNode(true);
  if (article.querySelector('[data-link-note], .article-anchor, a[href^="#"]')) {
    // Links that are footnotes or plain text in the article can be clicked on slides.
    const live = sanitizeArticle(renderWeChatHtml(state.markdown, state.style, { liveLinks: true }), dom.previewContent, { anchors: true }).article;
    // Images do not load in the document the sanitizer builds in.
    const root = document.importNode(live, true).querySelector('#wechat-article-root');
    if (root) {
      holdLocalImages(root);
      applyArticleScale(state.style.articleScale, root);
      copy = root;
    }
  }
  await resolveLocalImages(copy);
  await waitForImages(copy);
  await settleFonts();
  return { article: copy, dark: Boolean(state.simDark), customCss: Boolean(applyPageCss()), headings: state.lastToc };
}

function bindSlideshow() {
  const slideshow = createSlideshow({
    load: loadSlideSource,
    isEmpty: () => {
      flushRender();
      showCurrentProof();
      return articleIsEmpty();
    },
    notify: showToast,
    onToggle: placeToasts,
    reducedMotion: () => reducedMotion.matches,
  });
  document.getElementById('btn-slideshow').addEventListener('click', () => slideshow.open());
  document.addEventListener('keydown', (event) => {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.code !== 'KeyP') return;
    if (event.isComposing || state.sidebarOpen || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    slideshow.open();
  });
}

let translateDialog = null;

/** Change only the part that differs, as one step on the editor's undo stack. */
function editEditorText(next) {
  const area = dom.editorInput;
  const old = area.value;
  if (old === next) return;
  let start = 0;
  const limit = Math.min(old.length, next.length);
  while (start < limit && old[start] === next[start]) start++;
  let end = 0;
  while (end < limit - start && old[old.length - 1 - end] === next[next.length - 1 - end]) end++;
  const stop = old.length - end;
  const insert = next.slice(start, next.length - end);
  area.focus({ preventScroll: true });
  area.setSelectionRange(start, stop);
  document.execCommand(insert ? 'insertText' : 'delete', false, insert);
  if (area.value !== next) {
    area.value = next;
    editorHighlight.paint();
  }
  state.markdown = area.value;
}

function bindTranslation() {
  translateDialog = createTranslateDialog({
    snapshot: () => {
      const { title, caption } = currentPublishFields();
      return { id: state.activeDocId, markdown: dom.editorInput.value, caption, title };
    },
    apply({ markdown, caption }, { undo = false } = {}) {
      const draft = activeDraft();
      if (caption !== undefined && draft) {
        draft.caption = caption;
        stampDraft(draft);
      }
      if (undo && dom.editorInput.value !== markdown) {
        dom.editorInput.focus({ preventScroll: true });
        document.execCommand('undo');
        if (dom.editorInput.value !== markdown) {
          dom.editorInput.value = markdown;
          editorHighlight.paint();
        }
        state.markdown = markdown;
      } else editEditorText(markdown);
      renderPreview();
    },
    reveal(offset) {
      const area = dom.editorInput;
      const line = area.value.indexOf('\n---\n', offset);
      const target = line >= 0 && line - offset < 80 ? Math.min(area.value.length, line + 6) : offset;
      revealEditorOffset(target);
      area.setSelectionRange(target, target);
    },
    notify: showToast,
    onToggle: placeToasts,
  });
  document.getElementById('btn-translate').addEventListener('click', () => {
    flushRender();
    showCurrentProof();
    translateDialog.open();
  });
}

function init() {
  window.addEventListener('storage', adoptOtherTabChanges);
  window.addEventListener('pagehide', flushRender);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushRender();
  });
  buildStyleControls();
  dom.editorInput.value = state.markdown;
  syncStylePanelUI();
  syncPanels();
  syncPressedStates(document.querySelectorAll('[data-style-tab]'));
  updateCanvasSimulationClasses();
  new ResizeObserver(() => updatePreviewZoom()).observe(dom.previewScroll);
  renderPreview();
  bindEvents();
  bindPublishing();
  bindSlideshow();
  bindTranslation();
  watchForBuildUpdate();
  if (loadedDocs.recovered) showToast('文稿库数据已损坏，原始内容已保留为一篇文稿');
}

init();
