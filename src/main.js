// ============================================================================
// WeChat Markdown Studio — Main Controller & MECE Customization Engine
// ============================================================================

import 'katex/dist/katex.min.css';
import './style.css';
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
import { renderWeChatHtml, applyPanguSpacing, loadCodeHighlighter, isWeChatArticleLink } from './wechatRenderer.js';

const STORAGE_KEY_DEFAULT_STYLE = 'wechat_md_studio_style_v2';
const STORAGE_KEY_ACTIVE_DOC = 'wechat_md_studio_active_doc_v2';
const STORAGE_KEY_DOCS = 'wechat_md_studio_docs_v2';
const STORAGE_KEY_USER_PRESETS = 'wechat_md_studio_user_presets_v2';

const articleScaleOptions = new Set([80, 90, 100, 110, 120, 130, 140, 150]);
const articleMetric = /^(?:font-size|line-height|letter-spacing|text-indent|text-underline-offset|(?:row-|column-)?gap|(?:margin|padding|border)(?:-|$))/;

function normalizedArticleScale(value) {
  const percent = Number(value);
  return articleScaleOptions.has(percent) ? percent : DEFAULT_STYLE_STATE.articleScale;
}

function mergeStyle(style) {
  const merged = {
    ...structuredClone(DEFAULT_STYLE_STATE),
    ...style,
    componentFonts: { ...DEFAULT_STYLE_STATE.componentFonts, ...style?.componentFonts },
    headingStyles: { ...DEFAULT_STYLE_STATE.headingStyles, ...style?.headingStyles },
  };
  merged.articleScale = normalizedArticleScale(style?.articleScale);
  for (const key of Object.keys(COMPONENT_STYLE_OPTIONS)) {
    merged[key] = componentStyleValue(merged, key);
  }
  return merged;
}

function loadInitialStyle() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_DEFAULT_STYLE);
    if (raw) return mergeStyle(JSON.parse(raw));
  } catch {
    // Use the theme defaults when local storage is unavailable.
  }
  return mergeStyle();
}

function loadInitialDocs() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_DOCS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // ignore
  }
  return structuredClone(BUILTIN_TEMPLATES);
}

function loadUserPresets() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_USER_PRESETS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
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
const initialDocs = loadInitialDocs().map((doc) => ({
  ...doc,
  style: mergeStyle(doc.style ?? initialDefaultStyle),
}));
let initialDoc = initialDocs[0];
try {
  initialDoc = initialDocs.find((doc) => doc.id === localStorage.getItem(STORAGE_KEY_ACTIVE_DOC)) || initialDoc;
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
  modalBtnDownloadMd: document.getElementById('modal-btn-download-md'),
  modalBtnDownloadHtml: document.getElementById('modal-btn-download-html'),
  modalBtnExportJson: document.getElementById('modal-btn-export-json'),

  toastRoot: document.getElementById('toast-root'),
};

function showToast(message) {
  const item = document.createElement('div');
  item.className = 'toast-item';
  item.textContent = message;
  dom.toastRoot.replaceChildren(item);
  setTimeout(() => {
    item.style.opacity = '0';
    item.style.transition = 'opacity 200ms ease';
    setTimeout(() => item.remove(), 220);
  }, 2400);
}

function persistState() {
  const activeDoc = state.docs.find((doc) => doc.id === state.activeDocId);
  if (activeDoc) {
    activeDoc.content = state.markdown;
    activeDoc.style = state.style;
  }
  const saveStatus = document.getElementById('doc-save-status');
  try {
    localStorage.setItem(STORAGE_KEY_ACTIVE_DOC, state.activeDocId);
    localStorage.setItem(STORAGE_KEY_DEFAULT_STYLE, JSON.stringify(state.defaultStyle));
    localStorage.setItem(STORAGE_KEY_DOCS, JSON.stringify(state.docs));
    localStorage.setItem(
      STORAGE_KEY_USER_PRESETS,
      JSON.stringify(state.userPresets)
    );
  } catch {
    saveStatus.textContent = '保存失败，请导出原稿';
    saveStatus.dataset.saveError = '';
    return;
  }
  saveStatus.textContent = '已保存到本机';
  delete saveStatus.dataset.saveError;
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
    apply.append(swatch, preset.name);
    const remove = document.createElement('button');
    remove.className = 'panel-close';
    remove.type = 'button';
    remove.dataset.delUserPreset = preset.id;
    remove.setAttribute('aria-label', `删除样式 ${preset.name}`);
    remove.textContent = '×';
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
    select.disabled = key === 'captionAlign' && s.showImageCaption === false;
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
  dom.customCssTag.textContent = s.customCss || '';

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
      remove.className = 'panel-close doc-item-del';
      remove.dataset.delDocId = doc.id;
      remove.setAttribute('aria-label', `删除文稿 ${title.textContent}`);
      remove.textContent = '×';
      row.append(remove);
    }
    return row;
  });
  dom.docListContainer.replaceChildren(...entries);
}

function renderTocList(toc) {
  if (!dom.tocListContainer) return;
  dom.tocCountBadge.textContent = String(toc.length);
  if (toc.length === 0) {
    dom.tocListContainer.innerHTML = `<div style="font-size: 12px; color: #A1A1AA; padding: 6px;">暂无标题结构</div>`;
    return;
  }
  dom.tocListContainer.replaceChildren(...toc.map((item) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `toc-item-btn toc-depth-${item.depth}`;
    button.dataset.tocId = item.id;
    button.textContent = item.text;
    return button;
  }));
}

// ============================================================================
// Render WeChat Live Preview
// ============================================================================

let codeHighlighterRequested = false;

function applyArticleScale(percent) {
  if (percent === 100) return;
  const ratio = percent / 100;
  dom.previewContent.querySelectorAll('[style]').forEach((node) => {
    if (!node.style || node.closest('[data-wechat-strip], .katex')) return;
    for (const property of Array.from(node.style)) {
      if (!articleMetric.test(property)) continue;
      const value = node.style.getPropertyValue(property);
      const scaled = value.replace(/(-?(?:\d*\.)?\d+)px\b/g, (_, length) => `${Number((Number(length) * ratio).toFixed(2))}px`);
      if (scaled !== value) node.style.setProperty(property, scaled, node.style.getPropertyPriority(property));
    }
  });
}

function renderPreview() {
  const style = state.beforeProof ? state.proofBaseline : state.style;
  const markdown = state.specimenActive ? COMPONENT_SPECIMENS[state.activeComponent] : state.markdown;
  const proofStyle = state.specimenActive ? { ...style, enableHeaderCard: false, enableFooterCard: false } : style;
  const result = renderWeChatHtml(markdown, proofStyle);
  dom.customCssTag.textContent = style.customCss || '';
  if (!state.specimenActive) state.lastToc = result.toc || [];
  dom.previewContent.innerHTML = result.html;
  applyArticleScale(style.articleScale);
  syncProofInfo(style);
  if (result.needsCodeHighlighter && !codeHighlighterRequested) {
    codeHighlighterRequested = true;
    loadCodeHighlighter().then(renderPreview, (error) => {
      console.warn('Code highlighting unavailable', error);
    });
  }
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
  const heading = state.lastToc.find((item) => item.depth === 1) || state.lastToc[0];
  if (activeDoc && heading?.text) activeDoc.title = heading.text;
  const activeTitle = activeDoc?.title || '未命名文稿';
  const titleLabel = document.getElementById('active-doc-title');
  titleLabel.textContent = activeTitle;
  titleLabel.title = activeTitle;
  persistState();
  renderDocList();
  renderTocList(state.lastToc);
}

// ============================================================================
// Inline the article for pasting into the official account editor.
function useWeChatCodeSnippets(article) {
  for (const card of article.querySelectorAll('.wechat-code-card')) {
    const copyButton = card.querySelector('.code-copy-btn');
    if (!copyButton) continue;

    const rawCode = decodeURIComponent(copyButton.dataset.rawCode);
    const label = copyButton.dataset.codeLanguage || '';
    const language = /^[a-z][a-z\d-]*$/.test(label) ? label : 'text';
    const snippet = document.createElement('section');
    snippet.className = 'code-snippet__js code-snippet__fix';
    snippet.dataset.lang = language;
    const pre = document.createElement('pre');
    pre.className = 'code-snippet__js code-snippet code-snippet_nowrap';
    pre.dataset.lang = language;
    pre.style.cssText = 'white-space: pre; overflow-x: auto; padding: 12px; background-color: #F6F8FA; color: #24292F; font-size: 13px; line-height: 1.6;';
    // WeChat treats adjacent code elements as separate rows and merges rows
    // when there are text nodes containing newlines between them.
    for (const line of rawCode.split('\n')) {
      const code = document.createElement('code');
      const text = document.createElement('span');
      text.setAttribute('leaf', '');
      text.textContent = line.replace(/^ +/, (indent) => '\u00A0'.repeat(indent.length)) || '\u00A0';
      code.append(text);
      pre.append(code);
    }
    snippet.append(pre);
    card.replaceWith(snippet);
  }
}

function buildWeChatCompatibleDomClone(sourceRootEl, { nativeCode = false } = {}) {
  const clone = sourceRootEl.cloneNode(true);

  // Copy the computed presentation before removing preview controls.
  const liveNodes = [sourceRootEl, ...sourceRootEl.querySelectorAll('*')];
  const cloneNodes = [clone, ...clone.querySelectorAll('*')];

  if (state.style.customCss?.trim()) {
    const propsToInline = [
      'color',
      'background-color',
      'font-family',
      'font-size',
      'font-weight',
      'font-style',
      'letter-spacing',
      'line-height',
      'text-align',
      'padding-top',
      'padding-right',
      'padding-bottom',
      'padding-left',
      'margin-top',
      'margin-bottom',
      'border-top',
      'border-right',
      'border-bottom',
      'border-left',
      'border-radius',
    ];
    for (let i = 0; i < liveNodes.length; i++) {
      const liveEl = liveNodes[i];
      const cloneEl = cloneNodes[i];
      if (!cloneEl || !cloneEl.style) continue;
      const cs = window.getComputedStyle(liveEl);
      for (const prop of propsToInline) {
        const val = cs.getPropertyValue(prop);
        if (!val || val === 'rgba(0, 0, 0, 0)' || val === 'transparent') continue;
        cloneEl.style.setProperty(prop, val);
      }
    }
  }

  // Formula layout relies on KaTeX stylesheets in the preview. Carry the
  // layout declarations into clipboard HTML so it can render outside the app.
  const mathLayoutProperties = [
    'display', 'position', 'vertical-align', 'white-space', 'font-family',
    'font-style', 'font-weight', 'line-height', 'font-size', 'text-align',
    'border-bottom-width', 'border-bottom-style', 'border-bottom-color',
    'table-layout', 'overflow', 'box-sizing', 'text-indent',
  ];
  for (let i = 0; i < liveNodes.length; i++) {
    const formulaNode = liveNodes[i];
    if (!formulaNode.closest('.katex, .katex-display')) continue;
    const computed = getComputedStyle(formulaNode);
    for (const property of mathLayoutProperties) {
      const value = computed.getPropertyValue(property);
      if (value) cloneNodes[i].style?.setProperty(property, value);
    }
  }

  if (nativeCode) useWeChatCodeSnippets(clone);

  // 1. Remove UI-only elements (like per-block pure-CSS hover "复制" buttons) so they don't appear in WeChat articles
  clone.querySelectorAll('[data-wechat-strip="true"]').forEach((el) => {
    el.remove();
  });

  // 2. Remove KaTeX MathML hidden accessibility nodes (WeChat strips clip/sr-only and prints duplicate raw math text!)
  clone.querySelectorAll('.katex-mathml').forEach((el) => {
    el.remove();
  });

  // 3. Battle-tested doocs/md WeChat structure fixes:
  //    (a) Flatten nested `li > ul, li > ol` so WeChat UEditor preserves nested list structure
  clone.querySelectorAll('li > ul, li > ol').forEach((nestedList) => {
    nestedList.parentElement?.insertAdjacentElement('afterend', nestedList);
  });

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

  // Keep the inline flex header and protect code indentation and line breaks.
  clone.querySelectorAll('.wechat-code-card').forEach((card) => {
    const pre = card.querySelector('pre');
    if (!pre) return;
    pre.setAttribute('data-ignore-width', '');
    pre.style.setProperty('-webkit-user-select', 'text');
    pre.style.userSelect = 'text';

    const code = pre.querySelector('code');
    const selectWholeBlock = code && !code.querySelector('[data-code-line-number], [data-code-ascii-table]');
    if (selectWholeBlock) {
      code.style.setProperty('-webkit-user-select', 'all');
      code.style.userSelect = 'all';
    }
    const header = card.querySelector('.code-window-header');
    if (header && !header.querySelector('.code-window-dots, .code-language')) header.remove();

    // Keep original whitespace in selectable code so pasted source still parses.
    // Preserve spacing with NBSP only in the existing display-oriented fallback.
    const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT, null);
    const textNodes = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.parentElement?.closest('[data-code-ascii-table="true"]')) continue;
      textNodes.push(node);
    }
    for (const tn of textNodes) {
      if (!tn.parentNode) continue;
      const original = tn.nodeValue || '';
      const left = tn.previousSibling;
      const right = tn.nextSibling;
      // Keep same-color phrases such as PARTITION BY in one run so a
      // whitespace-only node cannot be dropped between the highlighted words.
      if (/^[ \t]+$/.test(original)
        && left?.nodeName === 'SPAN' && right?.nodeName === 'SPAN'
        && !left.hasAttribute('data-code-line-number') && !right.hasAttribute('data-code-line-number')) {
        if (left.getAttribute('style') === right.getAttribute('style')) {
          left.append(tn, ...right.childNodes);
          right.remove();
          continue;
        }
        if (selectWholeBlock && right.firstChild?.nodeType === Node.TEXT_NODE) {
          right.firstChild.nodeValue = original + right.firstChild.nodeValue;
          tn.remove();
          continue;
        }
      }
      const preserved = selectWholeBlock ? original : original
        .replace(/\t/g, '    ')
        .replace(/^[ ]+/gm, (m) => '\u00A0'.repeat(m.length))
        .replace(/[ ]{2,}/g, (m) => '\u00A0'.repeat(m.length));

      if (preserved.includes('\n')) {
        const frag = document.createDocumentFragment();
        const parts = preserved.split('\n');
        parts.forEach((part, idx) => {
          if (part) frag.appendChild(document.createTextNode(part));
          if (idx < parts.length - 1) frag.appendChild(document.createElement('br'));
        });
        tn.replaceWith(frag);
      } else {
        tn.nodeValue = preserved;
      }
    }
    pre.normalize();
  });

  // 5. Wrap in outer section with doocs/md empty leading & trailing spacer <p> nodes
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

function appendExternalLinkReferences(article) {
  const references = new Map();
  for (const link of article.querySelectorAll('a[href]')) {
    const href = link.getAttribute('href');
    if (!/^https?:\/\//i.test(href) || isWeChatArticleLink(href)) continue;
    if (link.textContent.trim() === href) continue;

    if (!references.has(href)) {
      references.set(href, {
        number: references.size + 1,
        title: link.textContent.trim() || link.querySelector('img')?.alt || '',
      });
    }
    const marker = document.createElement('sup');
    marker.style.cssText = 'font-size: 0.75em; margin-left: 2px;';
    marker.textContent = `[${references.get(href).number}]`;
    link.after(marker);
  }

  if (!references.size) return;
  const section = document.createElement('section');
  section.style.cssText = 'margin-top: 24px; padding-top: 12px; border-top: 1px solid #E5E7EB;';
  const heading = document.createElement('p');
  heading.style.cssText = 'margin: 0 0 8px; font-weight: 600;';
  heading.textContent = '参考链接';
  section.append(heading);
  for (const [href, { number, title }] of references) {
    const item = document.createElement('p');
    item.style.cssText = 'margin: 0 0 8px; font-size: 0.9em; line-height: 1.6; word-break: break-all;';
    item.append(`[${number}]${title ? ` ${title}` : ''}`, document.createElement('br'), href);
    section.append(item);
  }
  article.append(section);
}

async function copyForWeChat({ nativeCode = false } = {}) {
  showCurrentProof();
  const publishArticle = buildPublishArticle({ nativeCode });
  appendExternalLinkReferences(publishArticle);
  const fullHtml = publishArticle.outerHTML;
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
  const plainText = publishArticle.innerText;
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
    showToast('已复制排版，可粘贴到公众号后台');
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
    showToast('已复制排版，可粘贴到公众号后台');
  } else {
    showToast('复制失败，请重试');
  }
}

// ============================================================================
// Export High-Resolution Long Image Poster (.png)
// ============================================================================

async function exportLongImagePoster() {
  if (dom.modalBtnExportPoster.disabled) return;
  dom.modalBtnExportPoster.disabled = true;
  showToast('正在生成预览长图…');
  const mount = document.createElement('div');
  mount.className = 'poster-export-mount';
  mount.inert = true;
  mount.setAttribute('aria-hidden', 'true');
  try {
    const filename = documentFilename('png', ' · 预览');
    const poster = dom.canvasCard.cloneNode(true);
    const backgroundColor = state.simDark ? '#191919' : '#FFFFFF';
    poster.querySelectorAll('[data-wechat-strip="true"]').forEach((element) => element.remove());
    mount.style.width = `${dom.canvasCard.offsetWidth}px`;
    mount.appendChild(poster);
    document.body.appendChild(mount);
    const { domToBlob } = await import('modern-screenshot');
    await document.fonts.ready;

    poster.querySelectorAll('.article-math').forEach((formula) => {
      const math = formula.querySelector('.katex');
      const glyphs = math?.querySelector('.katex-html');
      const computed = getComputedStyle(formula);
      const availableWidth = formula.clientWidth - parseFloat(computed.paddingLeft) - parseFloat(computed.paddingRight);
      const mathWidth = glyphs?.getBoundingClientRect().width;
      if (mathWidth > availableWidth && availableWidth > 0) {
        math.style.fontSize = `${(availableWidth / mathWidth) * 1.18}em`;
      }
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
    const png = await domToBlob(poster, {
      scale: 2,
      timeout: 5000,
      backgroundColor,
      features: { copyScrollbar: false },
    });
    if (!png?.size) throw new Error('Empty image');
    downloadBlob(png, filename, 'image/png');
    showToast('预览长图已生成');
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
    renderPreview();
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
    const file = event.dataTransfer?.files[0];
    if (!file) return;
    event.preventDefault();
    importDraft(file);
  });

  // Synchronized scroll between editor and preview
  dom.editorInput.addEventListener('scroll', () => {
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
      state.docs = state.docs.filter((d) => d.id !== delId);
      if (state.activeDocId === delId) {
        activateDraft(state.docs[0]);
      } else {
        renderPreview();
      }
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
    if (compactWorkspace.matches) setViewMode('preview');
    const headingEl = document.getElementById(btn.dataset.tocId);
    if (headingEl) {
      headingEl.scrollIntoView({ behavior: reducedMotion.matches ? 'instant' : 'smooth', block: 'start' });
    }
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
  });

  // Top-right Copy / Publish / Style drawer buttons
  dom.btnCopyWeChat.addEventListener('click', () => copyForWeChat());

  dom.btnPublishModal.addEventListener('click', () => {
    showCurrentProof();
    updateDeliveryDetails();
    dom.modalBtnCopyNativeCode.hidden = !dom.previewContent.querySelector('.wechat-code-card');
    dom.publishModal.showModal();
  });
  dom.btnCloseModal.addEventListener('click', () => dom.publishModal.close());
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
    if (event.key !== 'Escape' || dom.publishModal.open) return;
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
    dom.customCssTag.textContent = state.style.customCss;
    syncProofInfo(state.style);
    persistState();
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
    state.markdown = applyPanguSpacing(state.markdown);
    dom.editorInput.value = state.markdown;
    renderPreview();
    showToast('已完成中英文与数字自动空格美化（盘古之白）');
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
      await navigator.clipboard.writeText(buildPublishArticle().outerHTML);
      showToast('已复制全量内联 HTML 源码');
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
    const article = dom.previewContent.querySelector('#wechat-article-root');
    const title = document.getElementById('active-doc-title').textContent;
    const filename = documentFilename('html');
    const customCss = state.style.customCss || '';
    dom.modalBtnDownloadHtml.disabled = true;
    dom.publishModal.close();
    showToast('正在内嵌图片和公式资源…');
    try {
      const { exportOfflineArticle } = await import('./offlineExport.js');
      const standalone = await exportOfflineArticle(article, title, customCss);
      downloadBlob(standalone, filename, 'text/html;charset=utf-8');
      showToast('已导出可离线打开的 HTML 网页');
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
  state.componentIndex = -1;
  state.beforeProof = false;
  state.specimenActive = false;
  state.activeDocId = draft.id;
  state.markdown = draft.content ?? '';
  state.style = mergeStyle(draft.style ?? state.defaultStyle);
  if (state.viewMode === 'style') state.proofBaseline = structuredClone(state.style);
  dom.editorInput.value = state.markdown;
  dom.editorInput.scrollTop = 0;
  dom.previewScroll.scrollTop = 0;
  syncStylePanelUI();
  renderPreview();
}

function createDraft(content = '', title = '未命名文稿') {
  const draft = { id: `doc-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`, title, tag: '草稿', content };
  state.docs.unshift(draft);
  activateDraft(draft);
}

async function importDraft(file) {
  if (!/\.(md|markdown|txt|org)$/i.test(file.name)) {
    showToast('请选择 Markdown 或纯文本文件');
    return;
  }
  try {
    createDraft(await file.text(), file.name.replace(/\.[^.]+$/, ''));
    dom.editorInput.focus();
    showToast(`已导入为新文稿：${file.name}`);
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
    code: '.wechat-code-card',
    math: '.article-math',
    link: 'a, .article-footnotes',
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
}

function syncPanels(focusTarget) {
  dom.appShell.classList.toggle('drawer-closed', state.viewMode !== 'style');
  dom.sidebar.classList.toggle('hidden', !state.sidebarOpen);
  dom.btnToggleSidebar.classList.toggle('active', state.sidebarOpen);
  dom.btnToggleSidebar.setAttribute('aria-expanded', String(state.sidebarOpen));
  document.getElementById('workspace-scrim').classList.toggle('hidden', !state.sidebarOpen);
  document.querySelector('.top-navbar').inert = state.sidebarOpen;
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
  const status = `校样缩放 ${state.previewZoom}%`;
  if (dom.zoomStatus.textContent !== status) dom.zoomStatus.textContent = status;
  dom.zoomFit.setAttribute('aria-pressed', String(state.fitPreviewWidth));
  dom.zoomOut.disabled = state.previewZoom <= zoomSteps[0];
  dom.zoomIn.disabled = state.previewZoom >= zoomSteps.at(-1);
}

function updateCanvasSimulationClasses() {
  const classes = [`wechat-canvas-card`, `width-${state.deviceWidth}`];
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

function init() {
  buildStyleControls();
  dom.editorInput.value = state.markdown;
  syncStylePanelUI();
  syncPanels();
  syncPressedStates(document.querySelectorAll('[data-style-tab]'));
  updateCanvasSimulationClasses();
  new ResizeObserver(() => updatePreviewZoom()).observe(dom.previewScroll);
  renderPreview();
  bindEvents();
  watchForBuildUpdate();
}

init();
