// ============================================================================
// WeChat Markdown Studio — MECE Theme Presets & Component Style System
// Includes Full Component-Level Custom Font Selection Architecture
// ============================================================================

export const FONT_FAMILIES = [
  {
    id: 'sans',
    label: '无衬线',
    fullName: '现代无衬线 (苹方 / 思源黑 / Inter)',
    category: 'category',
    css: `-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Noto Sans SC', 'Microsoft YaHei', 'Helvetica Neue', Arial, sans-serif`,
  },
  {
    id: 'serif',
    label: '衬线',
    fullName: '人文衬线 (思源宋体 / 宋体 / Georgia)',
    category: 'category',
    css: `'Noto Serif SC', 'Songti SC', 'Source Han Serif SC', 'STSong', 'SimSun', Georgia, serif`,
  },
  {
    id: 'mono',
    label: '等宽',
    fullName: '极客等宽 (Sarasa Mono SC / JetBrains Mono / 等距更纱黑体)',
    category: 'category',
    css: `'Sarasa Mono SC', 'JetBrains Mono', 'Fira Code', 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, 'PingFang SC', 'Microsoft YaHei', monospace`,
  },
  {
    id: 'kaiti',
    label: '楷体',
    fullName: '东方书卷楷体 (霞鹜文楷 / 华文楷体 / 楷体)',
    category: 'specific',
    css: `'LXGW WenKai', 'Kaiti SC', 'STKaiti', 'KaiTi', 'BiauKai', Georgia, serif`,
  },
  {
    id: 'fangsong',
    label: '仿宋',
    fullName: '古典公文仿宋 (华文仿宋 / 仿宋)',
    category: 'specific',
    css: `'STFangsong', 'FangSong', 'FangSong_GB2312', 'Noto Serif SC', serif`,
  },
  {
    id: 'round',
    label: '圆体',
    fullName: '亲和现代圆体 (苹方圆 / 幼圆 / 琥珀)',
    category: 'specific',
    css: `'TsangerJinKai02', 'Yuanti SC', 'STYuanti', 'YouYuan', 'PingFang SC', sans-serif`,
  },
  {
    id: 'art-serif',
    label: '西文刊物',
    fullName: '纽约客刊物混排 (Playfair / Georgia + 思源宋)',
    category: 'specific',
    css: `'Playfair Display', 'Times New Roman', Georgia, 'Noto Serif SC', 'Songti SC', serif`,
  },
  {
    id: 'fira-code',
    label: 'Fira 等宽',
    fullName: 'Fira Code / Cascadia 编程字体',
    category: 'specific',
    css: `'Fira Code', 'Cascadia Code', 'JetBrains Mono', Consolas, Menlo, monospace`,
  },
];

// Component-level font targets (MECE coverage of every visual component in an article)
export const COMPONENT_FONT_TARGETS = [
  { id: 'heading', label: '各级标题 (H1-H4)', defaultFont: 'inherit' },
  { id: 'body', label: '正文段落与列表', defaultFont: 'inherit' },
  { id: 'quote', label: '引用块与提示卡', defaultFont: 'inherit' },
  { id: 'code', label: '代码块与行内代码', defaultFont: 'mono' },
  { id: 'table', label: '数据表格单元', defaultFont: 'inherit' },
  { id: 'caption', label: '图片图注与脚注', defaultFont: 'inherit' },
  { id: 'brand', label: '文首栏与文末名片', defaultFont: 'inherit' },
];

export const DEFAULT_COMPONENT_FONTS = {
  heading: 'inherit',
  body: 'inherit',
  quote: 'inherit',
  code: 'mono',
  table: 'inherit',
  caption: 'inherit',
  brand: 'inherit',
  customHeadingStack: '',
  customBodyStack: '',
  customCodeStack: '',
};

/**
 * Sanitize font-family string so it never contains double quotes that break style="..." attributes
 */
function sanitizeInlineFontStack(stackStr) {
  return (stackStr || '').replace(/"/g, "'");
}

/**
 * Resolve CSS font-family string for a given component key ('heading' | 'body' | 'quote' | 'code' | 'table' | 'caption' | 'brand')
 */
export function resolveComponentFontCss(componentKey, styleState) {
  const globalFontObj =
    FONT_FAMILIES.find((f) => f.id === styleState.fontFamily) ||
    FONT_FAMILIES[0];

  const compMap = styleState.componentFonts || DEFAULT_COMPONENT_FONTS;

  // Check if user entered a custom CSS font-family override string for key targets
  if (componentKey === 'heading' && compMap.customHeadingStack?.trim()) {
    return sanitizeInlineFontStack(compMap.customHeadingStack.trim());
  }
  if (componentKey === 'body' && compMap.customBodyStack?.trim()) {
    return sanitizeInlineFontStack(compMap.customBodyStack.trim());
  }
  if (componentKey === 'code' && compMap.customCodeStack?.trim()) {
    return sanitizeInlineFontStack(compMap.customCodeStack.trim());
  }

  const chosenId = compMap[componentKey] || 'inherit';
  if (chosenId === 'inherit') {
    return sanitizeInlineFontStack(globalFontObj.css);
  }

  const found = FONT_FAMILIES.find((f) => f.id === chosenId);
  return sanitizeInlineFontStack(found ? found.css : globalFontObj.css);
}

export const THEME_PRESETS = [
  {
    id: 'classic',
    name: '经典',
    subtitle: '端庄稳重，层次清晰，适合深度技术与商业长文',
    defaults: {
      fontFamily: 'sans',
      componentFonts: {
        ...DEFAULT_COMPONENT_FONTS,
        code: 'mono',
      },
      fontSize: '15px',
      lineHeight: '1.75',
      paragraphSpacing: '1',
      letterSpacing: '0.5px',
      linkColorMode: 'wechat',
      quoteBgMode: 'theme',
      primaryColor: '#1E4C9A',
      h1Style: 'centered-line',
      h2Style: 'left-bar',
      h3Style: 'dot-prefix',
      h4Style: 'minimal',
      codeTheme: 'monokai-sublime',
      macCodeBlock: true,
      codeLineNumbers: false,
      tableStyle: 'zebra',
      hrStyle: 'dashed',
      imageStyle: 'rounded',
      calloutStyle: 'soft-card',
      footnoteLinks: false,
      justifyText: true,
      firstLineIndent: false,
    },
  },
  {
    id: 'elegant',
    name: '优雅',
    subtitle: '宋体标题、清晰正文与舒展段距，适合公众号长文',
    defaults: {
      fontFamily: 'sans',
      componentFonts: {
        ...DEFAULT_COMPONENT_FONTS,
        heading: 'serif',
        code: 'mono',
      },
      fontSize: '16px',
      lineHeight: '1.9',
      paragraphSpacing: '1.15',
      letterSpacing: '0.5px',
      linkColorMode: 'wechat',
      quoteBgMode: 'theme',
      primaryColor: '#285849',
      h1Style: 'minimal',
      h2Style: 'left-accent',
      h3Style: 'left-accent',
      h4Style: 'minimal',
      codeTheme: 'monokai-sublime',
      macCodeBlock: true,
      codeLineNumbers: false,
      tableStyle: 'zebra',
      hrStyle: 'diamond',
      imageStyle: 'rounded',
      calloutStyle: 'soft-card',
      footnoteLinks: false,
      justifyText: false,
      firstLineIndent: false,
    },
  },
  {
    id: 'minimal',
    name: '简洁',
    subtitle: '克制纯粹，摒弃多余装饰，聚焦文字本身的力量',
    defaults: {
      fontFamily: 'sans',
      componentFonts: {
        ...DEFAULT_COMPONENT_FONTS,
        code: 'mono',
      },
      fontSize: '15px',
      lineHeight: '1.75',
      paragraphSpacing: '1',
      letterSpacing: '0px',
      linkColorMode: 'theme',
      quoteBgMode: 'none',
      primaryColor: '#232629',
      h1Style: 'minimal',
      h2Style: 'bottom-line',
      h3Style: 'minimal',
      h4Style: 'minimal',
      codeTheme: 'github-dark',
      macCodeBlock: true,
      codeLineNumbers: false,
      tableStyle: 'minimal',
      hrStyle: 'gradient',
      imageStyle: 'sharp',
      calloutStyle: 'left-line',
      footnoteLinks: false,
      justifyText: false,
      firstLineIndent: false,
    },
  },
  // Extended gallery themes ("探索更多主题...")
  {
    id: 'magazine',
    name: '刊物',
    subtitle: '纽约客 / Monocle 杂志风，标题刊物衬线 + 引用楷体',
    isGallery: true,
    defaults: {
      fontFamily: 'serif',
      componentFonts: {
        ...DEFAULT_COMPONENT_FONTS,
        heading: 'art-serif',
        body: 'serif',
        quote: 'kaiti',
        code: 'mono',
        table: 'sans',
        caption: 'kaiti',
        brand: 'art-serif',
      },
      fontSize: '16px',
      lineHeight: '1.9',
      paragraphSpacing: '1.15',
      letterSpacing: '0.8px',
      linkColorMode: 'theme',
      quoteBgMode: 'primary-tint',
      primaryColor: '#8B3A3A',
      h1Style: 'centered-line',
      h2Style: 'index-editorial',
      h3Style: 'dot-prefix',
      h4Style: 'tag-prefix',
      codeTheme: 'solarized-light',
      macCodeBlock: false,
      codeLineNumbers: false,
      tableStyle: 'academic',
      hrStyle: 'stars',
      imageStyle: 'polaroid',
      calloutStyle: 'editorial-frame',
      footnoteLinks: true,
      justifyText: true,
      firstLineIndent: false,
    },
  },
  {
    id: 'cyber-matrix',
    name: '极客',
    subtitle: '高对比度技术专栏风格，立体色块与终端质感',
    isGallery: true,
    defaults: {
      fontFamily: 'mono',
      componentFonts: {
        ...DEFAULT_COMPONENT_FONTS,
        heading: 'sans',
        body: 'sans',
        code: 'fira-code',
        table: 'mono',
      },
      fontSize: '14px',
      lineHeight: '1.65',
      paragraphSpacing: '0.9',
      letterSpacing: '0px',
      linkColorMode: 'theme',
      quoteBgMode: 'primary-tint',
      primaryColor: '#2E7D5B',
      h1Style: 'editorial-box',
      h2Style: 'gradient-block',
      h3Style: 'left-accent',
      h4Style: 'tag-prefix',
      codeTheme: 'dracula',
      macCodeBlock: true,
      codeLineNumbers: true,
      tableStyle: 'bold-header',
      hrStyle: 'dashed',
      imageStyle: 'rounded',
      calloutStyle: 'soft-card',
      footnoteLinks: false,
      justifyText: false,
      firstLineIndent: false,
    },
  },
  {
    id: 'morning-tea',
    name: '松风',
    subtitle: '东方侘寂美学，标题宋体 + 引用书卷楷体',
    isGallery: true,
    defaults: {
      fontFamily: 'serif',
      componentFonts: {
        ...DEFAULT_COMPONENT_FONTS,
        heading: 'serif',
        body: 'serif',
        quote: 'kaiti',
        code: 'mono',
        caption: 'kaiti',
        brand: 'serif',
      },
      fontSize: '15px',
      lineHeight: '1.9',
      paragraphSpacing: '1.15',
      letterSpacing: '1px',
      linkColorMode: 'theme',
      quoteBgMode: 'theme',
      primaryColor: '#5C6B3C',
      h1Style: 'centered-line',
      h2Style: 'bracket-title',
      h3Style: 'dot-prefix',
      h4Style: 'minimal',
      codeTheme: 'nord',
      macCodeBlock: true,
      codeLineNumbers: false,
      tableStyle: 'academic',
      hrStyle: 'diamond',
      imageStyle: 'polaroid',
      calloutStyle: 'editorial-frame',
      footnoteLinks: false,
      justifyText: true,
      firstLineIndent: false,
    },
  },
  {
    id: 'aurora-note',
    name: '极光',
    subtitle: '现代数字花园与独立博客质感，轻盈通透',
    isGallery: true,
    defaults: {
      fontFamily: 'sans',
      componentFonts: {
        ...DEFAULT_COMPONENT_FONTS,
        code: 'fira-code',
      },
      fontSize: '15px',
      lineHeight: '1.75',
      paragraphSpacing: '1',
      letterSpacing: '0.5px',
      linkColorMode: 'theme',
      quoteBgMode: 'primary-tint',
      primaryColor: '#6B4C7A',
      h1Style: 'bottom-highlight',
      h2Style: 'bottom-highlight',
      h3Style: 'left-accent',
      h4Style: 'minimal',
      codeTheme: 'one-dark-pro',
      macCodeBlock: true,
      codeLineNumbers: false,
      tableStyle: 'zebra',
      hrStyle: 'gradient',
      imageStyle: 'rounded',
      calloutStyle: 'soft-card',
      footnoteLinks: false,
      justifyText: true,
      firstLineIndent: false,
    },
  },
  {
    id: 'bauhaus',
    name: '包豪斯',
    subtitle: '瑞士几何构成主义，鲜明色块与结构张力',
    isGallery: true,
    defaults: {
      fontFamily: 'sans',
      componentFonts: {
        ...DEFAULT_COMPONENT_FONTS,
        heading: 'sans',
        table: 'mono',
      },
      fontSize: '15px',
      lineHeight: '1.75',
      paragraphSpacing: '1',
      letterSpacing: '0.5px',
      linkColorMode: 'theme',
      quoteBgMode: 'primary-tint',
      primaryColor: '#E0533C',
      h1Style: 'editorial-box',
      h2Style: 'pill-badge',
      h3Style: 'left-accent',
      h4Style: 'tag-prefix',
      codeTheme: 'monokai-sublime',
      macCodeBlock: true,
      codeLineNumbers: false,
      tableStyle: 'bold-header',
      hrStyle: 'diamond',
      imageStyle: 'sharp',
      calloutStyle: 'editorial-frame',
      footnoteLinks: false,
      justifyText: true,
      firstLineIndent: false,
    },
  },
];

export const FONT_SIZES = ['14px', '15px', '16px', '17px', '18px'];

export const LINE_HEIGHTS = [
  { label: '1.5', value: '1.5' },
  { label: '1.65', value: '1.65' },
  { label: '1.75', value: '1.75' },
  { label: '1.9', value: '1.9' },
  { label: '2.05', value: '2.05' },
];

export const PARAGRAPH_SPACINGS = [
  { label: '0.75×', value: '0.75' },
  { label: '0.9×', value: '0.9' },
  { label: '1×', value: '1' },
  { label: '1.15×', value: '1.15' },
  { label: '1.35×', value: '1.35' },
];

export const LETTER_SPACINGS = [
  { label: '紧凑', value: '0px' },
  { label: '标准', value: '0.5px' },
  { label: '舒展', value: '1px' },
  { label: '呼吸', value: '1.5px' },
];

export const LINK_COLOR_MODES = [
  { id: 'wechat', label: '微信蓝' },
  { id: 'theme', label: '主题色' },
  { id: 'text', label: '正文色' },
];

export const QUOTE_BG_MODES = [
  { id: 'theme', label: '跟随主题' },
  { id: 'none', label: '无背景' },
  { id: 'primary-tint', label: '主题色' },
];

export const COLOR_SWATCHES = [
  { id: 'classic-blue', name: '经典蓝', hex: '#1E4C9A' },
  { id: 'emerald-green', name: '翡翠绿', hex: '#2E7D5B' },
  { id: 'vibrant-orange', name: '活力橘', hex: '#E0533C' },
  { id: 'lemon-yellow', name: '柠檬黄', hex: '#D99B06' },
  { id: 'lavender-purple', name: '薰衣紫', hex: '#6B4C7A' },
  { id: 'sky-blue', name: '天空蓝', hex: '#3898EC' },
  { id: 'rose-gold', name: '玫瑰金', hex: '#B4647A' },
  { id: 'olive-green', name: '橄榄绿', hex: '#5C6B3C' },
  { id: 'graphite-black', name: '石墨黑', hex: '#232629' },
  { id: 'mist-gray', name: '雾烟灰', hex: '#8C939E' },
  { id: 'sakura-pink', name: '樱花粉', hex: '#EC87A8' },
  { id: 'cinnabar-red', name: '朱砂红', hex: '#8B3A3A' },
];

export const HEADING_LEVELS = [
  { id: 'h1', label: 'H1' },
  { id: 'h2', label: 'H2' },
  { id: 'h3', label: 'H3' },
  { id: 'h4', label: 'H4' },
];

export const HEADING_STYLES = {
  h1: [
    { id: 'default', label: '默认（跟随主题）' },
    { id: 'centered-line', label: '居中双线典藏' },
    { id: 'editorial-box', label: '线框宣言框' },
    { id: 'bottom-highlight', label: '底部荧光半高线' },
    { id: 'left-bar', label: '左侧厚重色标' },
    { id: 'minimal', label: '极简无修饰' },
  ],
  h2: [
    { id: 'default', label: '默认' },
    { id: 'left-bar-dotted', label: '左侧色条 + 底部虚线（优雅）' },
    { id: 'left-bar', label: '左侧立柱色条' },
    { id: 'index-editorial', label: '自动序号刊物风（01 / 标题）' },
    { id: 'bottom-line', label: '底部双色分割线' },
    { id: 'pill-badge', label: '胶囊反白标签' },
    { id: 'bottom-highlight', label: '底部荧光高光带' },
    { id: 'gradient-block', label: '渐变底纹卡片' },
    { id: 'bracket-title', label: '东方书括号居中' },
    { id: 'minimal', label: '极简纯净标题' },
  ],
  h3: [
    { id: 'default', label: '默认' },
    { id: 'left-accent', label: '左侧细竖线' },
    { id: 'dot-prefix', label: '几何圆点前缀' },
    { id: 'bottom-dashed', label: '底部轻虚线' },
    { id: 'minimal', label: '极简小标题' },
  ],
  h4: [
    { id: 'default', label: '默认' },
    { id: 'tag-prefix', label: '小徽标前缀' },
    { id: 'minimal', label: '极简加粗' },
  ],
};

// Component-Level Styling Dimensions (MECE Visual Layer)
export const TABLE_STYLES = [
  { id: 'zebra', label: '斑马纹' },
  { id: 'academic', label: '三线表' },
  { id: 'bold-header', label: '深色头' },
  { id: 'minimal', label: '极简线' },
];

export const HR_STYLES = [
  { id: 'dashed', label: '经典虚线' },
  { id: 'diamond', label: '菱形印记' },
  { id: 'stars', label: '星芒雕花' },
  { id: 'gradient', label: '流光渐变' },
];

export const IMAGE_STYLES = [
  { id: 'rounded', label: '柔光圆角' },
  { id: 'polaroid', label: '拍立得框' },
  { id: 'sharp', label: '利落直角' },
];

export const CALLOUT_STYLES = [
  { id: 'soft-card', label: '柔和色卡' },
  { id: 'editorial-frame', label: '刊物线框' },
  { id: 'left-line', label: '极简左线' },
];

export const FOOTER_CARD_STYLES = [
  { id: 'editorial', label: '刊物专栏' },
  { id: 'seal', label: '东方印章' },
  { id: 'dark-gold', label: '黑金名片' },
];

// Code highlighting token palettes for WeChat inline spans
export const CODE_THEMES = [
  {
    id: 'monokai-sublime',
    name: 'monokai-sublime',
    isDark: true,
    bg: '#23241F',
    fg: '#F8F8F2',
    border: '#1B1C18',
    headerBg: '#1D1E19',
    tokens: {
      keyword: '#F92672',
      built_in: '#66D9EF',
      type: '#66D9EF',
      literal: '#AE81FF',
      number: '#AE81FF',
      string: '#E6DB74',
      regexp: '#E6DB74',
      symbol: '#AE81FF',
      class: '#A6E22E',
      function: '#A6E22E',
      title: '#A6E22E',
      params: '#FD971F',
      comment: '#75715E',
      doctag: '#75715E',
      meta: '#75715E',
      attr: '#A6E22E',
      attribute: '#A6E22E',
      variable: '#F8F8F2',
      tag: '#F92672',
      name: '#F92672',
      operator: '#F92672',
      punctuation: '#F8F8F2',
    },
  },
  {
    id: 'one-dark-pro',
    name: 'one-dark-pro',
    isDark: true,
    bg: '#282C34',
    fg: '#ABB2BF',
    border: '#21252B',
    headerBg: '#21252B',
    tokens: {
      keyword: '#C678DD',
      built_in: '#E5C07B',
      type: '#E5C07B',
      literal: '#56B6C2',
      number: '#D19A66',
      string: '#98C379',
      regexp: '#98C379',
      symbol: '#56B6C2',
      class: '#E5C07B',
      function: '#61AFEF',
      title: '#61AFEF',
      params: '#ABB2BF',
      comment: '#5C6370',
      doctag: '#C678DD',
      meta: '#61AFEF',
      attr: '#D19A66',
      attribute: '#98C379',
      variable: '#E06C75',
      tag: '#E06C75',
      name: '#E06C75',
      operator: '#56B6C2',
      punctuation: '#ABB2BF',
    },
  },
  {
    id: 'github-dark',
    name: 'github-dark',
    isDark: true,
    bg: '#0D1117',
    fg: '#C9D1D9',
    border: '#30363D',
    headerBg: '#161B22',
    tokens: {
      keyword: '#FF7B72',
      built_in: '#FFA657',
      type: '#FF7B72',
      literal: '#79C0FF',
      number: '#79C0FF',
      string: '#A5D6FF',
      regexp: '#A5D6FF',
      symbol: '#79C0FF',
      class: '#FFA657',
      function: '#D2A8FF',
      title: '#D2A8FF',
      params: '#C9D1D9',
      comment: '#8B949E',
      doctag: '#8B949E',
      meta: '#79C0FF',
      attr: '#79C0FF',
      attribute: '#79C0FF',
      variable: '#FFA657',
      tag: '#7EE787',
      name: '#7EE787',
      operator: '#FF7B72',
      punctuation: '#C9D1D9',
    },
  },
  {
    id: 'dracula',
    name: 'dracula',
    isDark: true,
    bg: '#282A36',
    fg: '#F8F8F2',
    border: '#191A21',
    headerBg: '#21222C',
    tokens: {
      keyword: '#FF79C6',
      built_in: '#8BE9FD',
      type: '#8BE9FD',
      literal: '#BD93F9',
      number: '#BD93F9',
      string: '#F1FA8C',
      regexp: '#F1FA8C',
      symbol: '#BD93F9',
      class: '#50FA7B',
      function: '#50FA7B',
      title: '#50FA7B',
      params: '#FFB86C',
      comment: '#6272A4',
      doctag: '#6272A4',
      meta: '#FF79C6',
      attr: '#50FA7B',
      attribute: '#F1FA8C',
      variable: '#F8F8F2',
      tag: '#FF79C6',
      name: '#FF79C6',
      operator: '#FF79C6',
      punctuation: '#F8F8F2',
    },
  },
  {
    id: 'nord',
    name: 'nord',
    isDark: true,
    bg: '#2E3440',
    fg: '#D8DEE9',
    border: '#3B4252',
    headerBg: '#272C36',
    tokens: {
      keyword: '#81A1C1',
      built_in: '#88C0D0',
      type: '#8FBCBB',
      literal: '#81A1C1',
      number: '#B48EAD',
      string: '#A3BE8C',
      regexp: '#EBCB8B',
      symbol: '#B48EAD',
      class: '#8FBCBB',
      function: '#88C0D0',
      title: '#88C0D0',
      params: '#D8DEE9',
      comment: '#616E88',
      doctag: '#81A1C1',
      meta: '#5E81AC',
      attr: '#8FBCBB',
      attribute: '#A3BE8C',
      variable: '#D8DEE9',
      tag: '#81A1C1',
      name: '#81A1C1',
      operator: '#81A1C1',
      punctuation: '#ECEFF4',
    },
  },
  {
    id: 'github-light',
    name: 'github-light',
    isDark: false,
    bg: '#F6F8FA',
    fg: '#24292F',
    border: '#D0D7DE',
    headerBg: '#EAEEF2',
    tokens: {
      keyword: '#CF222E',
      built_in: '#953800',
      type: '#CF222E',
      literal: '#0550AE',
      number: '#0550AE',
      string: '#0A3069',
      regexp: '#0A3069',
      symbol: '#0550AE',
      class: '#953800',
      function: '#8250DF',
      title: '#8250DF',
      params: '#24292F',
      comment: '#6E7781',
      doctag: '#6E7781',
      meta: '#0550AE',
      attr: '#0550AE',
      attribute: '#0A3069',
      variable: '#953800',
      tag: '#116329',
      name: '#116329',
      operator: '#CF222E',
      punctuation: '#24292F',
    },
  },
  {
    id: 'solarized-light',
    name: 'solarized-light',
    isDark: false,
    bg: '#FDF6E3',
    fg: '#586E75',
    border: '#EEE8D5',
    headerBg: '#F5EFDC',
    tokens: {
      keyword: '#859900',
      built_in: '#B58900',
      type: '#B58900',
      literal: '#2AA198',
      number: '#D33682',
      string: '#2AA198',
      regexp: '#DC322F',
      symbol: '#6C71C4',
      class: '#268BD2',
      function: '#268BD2',
      title: '#268BD2',
      params: '#586E75',
      comment: '#93A1A1',
      doctag: '#93A1A1',
      meta: '#CB4B16',
      attr: '#B58900',
      attribute: '#2AA198',
      variable: '#268BD2',
      tag: '#268BD2',
      name: '#268BD2',
      operator: '#859900',
      punctuation: '#586E75',
    },
  },
];

export const COMPONENT_STYLE_OPTIONS = {
  headingRhythm: { standard: '标准', tight: '紧凑', open: '舒展' },
  unorderedMarker: { disc: '实心圆', circle: '空心圆', square: '方块' },
  orderedMarker: { decimal: '数字', 'lower-alpha': '小写字母', 'lower-roman': '小写罗马数字' },
  listDensity: { standard: '标准', tight: '紧凑', open: '舒展' },
  quoteEdge: { regular: '标准', thin: '细线', none: '无线' },
  imageWidth: { natural: '原始宽度', '100': '占满版心', '80': '版心的 80%', '60': '版心的 60%' },
  imageAlign: { center: '居中', left: '靠左', right: '靠右' },
  captionAlign: { center: '居中', left: '靠左', right: '靠右' },
  tableDensity: { standard: '标准', compact: '紧凑', spacious: '宽松' },
  tableLayout: { auto: '按内容分配', fixed: '等宽列，长词换行' },
  codeWordWrap: { auto: '自动（仅文本块）', wrap: '全部折行', nowrap: '保持长行' },
  codeTextSize: { scaled: '随正文字号', compact: '紧凑 12 px', large: '清晰 15 px' },
  mathAlign: { center: '居中', left: '靠左', right: '靠右' },
  mathScale: { '15': '标准 15 px', '13': '紧凑 13 px', '18': '放大 18 px' },
  mathFrame: { subtle: '浅底细框', plain: '无底框' },
  linkDecoration: { standard: '主题默认', underline: '文字下划线', none: '仅链接色' },
  dividerWidth: { auto: '样式默认', '100': '占满版心', '65': '版心的 65%', '35': '版心的 35%' },
};

export const COMPONENT_STYLE_DEFAULTS = {
  headingRhythm: 'standard',
  unorderedMarker: 'disc',
  orderedMarker: 'decimal',
  listDensity: 'standard',
  quoteEdge: 'regular',
  imageWidth: 'natural',
  imageAlign: 'center',
  captionAlign: 'center',
  tableDensity: 'standard',
  tableLayout: 'auto',
  codeWordWrap: 'auto',
  codeTextSize: 'scaled',
  mathAlign: 'center',
  mathScale: '15',
  mathFrame: 'subtle',
  linkDecoration: 'standard',
  dividerWidth: 'auto',
};

export function componentStyleValue(style, key) {
  const value = style[key];
  return Object.hasOwn(COMPONENT_STYLE_OPTIONS[key], value)
    ? String(value)
    : COMPONENT_STYLE_DEFAULTS[key];
}

const defaultTheme = THEME_PRESETS.find((theme) => theme.id === 'elegant').defaults;

export const DEFAULT_STYLE_STATE = {
  themeId: 'elegant',
  articleScale: 100,
  fontFamily: defaultTheme.fontFamily,
  componentFonts: structuredClone(defaultTheme.componentFonts),
  fontSize: defaultTheme.fontSize,
  lineHeight: defaultTheme.lineHeight,
  paragraphSpacing: defaultTheme.paragraphSpacing,
  letterSpacing: defaultTheme.letterSpacing,
  linkColorMode: defaultTheme.linkColorMode,
  quoteBgMode: defaultTheme.quoteBgMode,
  primaryColor: defaultTheme.primaryColor,
  activeHeadingLevel: 'h2',
  headingStyles: {
    h1: defaultTheme.h1Style,
    h2: defaultTheme.h2Style,
    h3: defaultTheme.h3Style,
    h4: defaultTheme.h4Style,
  },
  codeTheme: 'monokai-sublime',
  macCodeBlock: true,
  codeLineNumbers: false,
  ...COMPONENT_STYLE_DEFAULTS,
  hideOrgToc: false,
  tableStyle: 'zebra',
  hrStyle: defaultTheme.hrStyle,
  imageStyle: 'rounded',
  calloutStyle: 'soft-card',
  footnoteLinks: false,
  justifyText: defaultTheme.justifyText,
  firstLineIndent: false,
  showImageCaption: true,

  // WeChat Native Header / Footer Brand Components
  enableHeaderCard: false,
  headerTag: '原创 · 深度专栏',
  headerAuthor: '墨韵实验室',
  headerAccount: 'WeChat Studio',

  enableFooterCard: false,
  footerStyle: 'editorial',
  footerTitle: '墨韵 · 数字化排版美学实验室',
  footerDesc: '专注高审美技术写作、数据工程与设计系统研究。欢迎星标公众号，不错过每一篇深度长文。',
  footerCta: '点个「在看」与「赞」，分享给同行朋友',

  customCss: '',
};
