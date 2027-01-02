/**
 * 设计 token（1.7.6 黑白体系）
 *
 * 视觉口径：
 * - 以黑白为主：浅色白底黑字，深色黑底白字；容器之间只靠 1px 描边与轻微阴影分层。
 * - 全站只保留一个强调色（深靛蓝），只用于主操作、链接、选中态与键盘焦点，
 *   不再使用大面积渐变、彩色卡片或装饰性色块。
 * - 圆角、间距、字号收敛到固定阶梯，页面与共享组件都从这里取值。
 *
 * 颜色分两套：中性色给界面，语义色（成功/警告/错误）只表达状态，不参与装饰。
 */

/** 唯一强调色（浅色主题）。白底对比度约 7.4:1，满足正文与按钮文字。 */
export const BRAND_PRIMARY = '#3F4AB5';

/**
 * 深色主题下的强调色。
 *
 * 深色底上直接把 #3F4AB5 当文字色只有 2.1:1；提亮到这一档后
 * 选中菜单、链接与焦点环都能达到 4.5:1 以上，色相仍是同一个靛蓝。
 */
export const BRAND_PRIMARY_DARK = '#A9B4FF';

/** 表面与文字（明暗两套；与 tokens.css 同名语义 token 同值，check:design 校验） */
export const SURFACE = {
  light: {
    layout: '#F6F6F7',
    container: '#FFFFFF',
    elevated: '#FFFFFF',
    fill: 'rgba(18, 18, 20, 0.04)',
    fillStrong: 'rgba(18, 18, 20, 0.07)',
    tableHeader: '#FAFAFA',
  },
  dark: {
    layout: '#08080A',
    container: '#141416',
    elevated: '#1B1B1E',
    fill: 'rgba(255, 255, 255, 0.06)',
    fillStrong: 'rgba(255, 255, 255, 0.10)',
    tableHeader: '#1A1A1D',
  },
} as const;

export const INK = {
  light: {
    text: '#121214',
    secondary: 'rgba(18, 18, 20, 0.72)',
    description: 'rgba(18, 18, 20, 0.62)',
    tertiary: 'rgba(18, 18, 20, 0.52)',
    placeholder: 'rgba(18, 18, 20, 0.42)',
  },
  dark: {
    text: '#F4F4F5',
    secondary: 'rgba(244, 244, 245, 0.74)',
    description: 'rgba(244, 244, 245, 0.66)',
    tertiary: 'rgba(244, 244, 245, 0.56)',
    placeholder: 'rgba(244, 244, 245, 0.46)',
  },
} as const;

export const LINE = {
  light: {
    border: 'rgba(18, 18, 20, 0.12)',
    borderSecondary: 'rgba(18, 18, 20, 0.07)',
  },
  dark: {
    border: 'rgba(255, 255, 255, 0.16)',
    borderSecondary: 'rgba(255, 255, 255, 0.08)',
  },
} as const;

/** 次要文字（页面说明、菜单分组标题、空态说明） */
export const TEXT_DESCRIPTION = { light: INK.light.description, dark: INK.dark.description } as const;

/** 再次一级的小字（顶栏辅助操作、表格 meta） */
export const TEXT_TERTIARY = { light: INK.light.tertiary, dark: INK.dark.tertiary } as const;

/** 占位符文字 */
export const TEXT_PLACEHOLDER = { light: INK.light.placeholder, dark: INK.dark.placeholder } as const;

/** 链接色跟随唯一强调色 */
export const LINK_COLOR = { light: BRAND_PRIMARY, dark: BRAND_PRIMARY_DARK } as const;

/** 信息提示文字：浅色用更深的靛蓝，深色用提亮后的强调色 */
export const INFO_TEXT = { light: '#333D9E', dark: BRAND_PRIMARY_DARK } as const;

/** 错误文字：语义色，两套都保证 4.5:1 */
export const ERROR_TEXT = { light: '#B42318', dark: '#FF8A80' } as const;

/** 深色下强调色被提亮，压在上面的文字改用近黑墨色 */
export const INK_ON_BRAND = '#101014';

/** 纯黑白实心面（登录品牌区、媒体预览底）：不随主题反转 */
export const INK_SOLID = '#0B0B0C';

/**
 * 默认对话模型（与后端 apps/api/src/llm/llm.constants.ts 保持一致）。
 *
 * 只是「客户还没在模型配置页填自己的模型」时的兜底展示与请求默认值；
 * 客户自部署时换成自己的云端或本地模型（Ollama / LM Studio / vLLM 等 OpenAI 兼容端点）即可。
 */
export const DEFAULT_CHAT_MODEL = 'MiniMax-M3.1-Flash';

/** 卡片阴影：只做 1px 级别的浮起，不使用彩色投影 */
export const CARD_SHADOW = '0 1px 2px rgba(0, 0, 0, .04)';

/** 圆角阶梯：卡片 12、按钮/输入 8，与 antd 的 borderRadius 对齐 */
export const RADIUS = { card: 12, button: 8, input: 8 } as const;

/** 8px 网格间距阶梯 */
export const SPACE = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

/** 字号阶梯 */
/** 正文四档字号阶梯：12 辅助 / 14 正文 / 16 标题 / 24 页标题与大数字（图标尺寸另算） */
export const TYPE = { pageTitle: 24, sectionTitle: 16, body: 14, caption: 12 } as const;

/**
 * 全站内容区统一流式布局：卡片随视口等比拉宽（768 收缩 → 4K 2560+ 铺满），
 * 不设固定封顶留白；两侧弹性 padding 保证极端超宽下正文行长可读。
 * 页面内表单/步骤条等窄元素自行限制 maxWidth，卡片/表格/网格一律铺满。
 *
 * 这里刻意不加 minHeight / display:flex：全局加 flex column 后各页面根节点
 * 默认 flex-shrink: 1，在 minHeight 约束下会被压缩。
 */
export const pageContainerStyle = {
  width: '100%',
  margin: '0 auto',
  paddingBottom: SPACE.xl,
} as const;

/** 页面外边距：1366 约 22px、1920 约 30px、2K/4K 封顶 32px（与 tokens.css 的 --layout-page-gutter 同值） */
export const PAGE_GUTTER = 'clamp(16px, 1.6vw, 32px)';

/**
 * 对话流型页面的撑高容器（左侧消息流 + 右侧参数区）。
 * 只给需要撑满视口高度的页面用，不放进 pageContainerStyle。
 */
export const fillHeightContainerStyle = {
  ...pageContainerStyle,
  minHeight: 'calc(100dvh - var(--app-header-height) - 2 * var(--app-page-gutter))',
  display: 'flex',
  flexDirection: 'column',
} as const;

/**
 * 固定语义色（不随明暗主题反转）：只用于「固定深色媒体面 / 叠加在彩色图或深色面」的场景。
 * 普通页面文字与表面不要用这里 —— 一律用上面的 INK / SURFACE 或 CSS 的 --color-* token。
 */
export const FIXED_COLOR = {
  onDark: '#FFFFFF',
  onDarkStrong: '#FFFFFFB0',
  onDarkBright: '#FFFFFFCC',
  onDarkDense: '#FFFFFFD9',
  onDarkMedium: '#FFFFFFA6',
  onDarkSoft: '#FFFFFF73',
  onDarkFaint: '#FFFFFF59',
  onDarkRing: '#FFFFFF2E',
  mediaBlack: '#000000',
  surfaceDark: '#0B0C0E',
  surfaceInk: '#101214',
  surfacePanelDark: '#14161A',
  surfacePanelAlt: '#141417',
  surfaceDeep: '#070708',
  surfaceSlate: '#303038',
  surfaceMapDark: '#262A33',
  surfaceLightWarm: '#ECEAE6',
  ringOnLight: '#00000018',
  docRule: '#1B1B1B',
  overlayWarmDeep: 'rgba(16, 12, 8, 0.55)',
  modalScrimWarm: 'rgba(28, 27, 46, 0.82)',
  mapTooltipBg: 'rgba(8, 8, 10, 0.72)',
  overlayNight62: 'rgba(8, 8, 10, 0.62)',
  brandOverlay85: 'rgba(79, 70, 229, 0.85)',
  brandTintSoft: 'rgba(91, 91, 240, 0.08)',
} as const;

/** 叠加层透明度色（白字压暗底用 whiteAlpha，黑底遮罩用 blackAlpha / warmOverlayAlpha） */
export function whiteAlpha(alpha: number): string {
  return `rgba(255, 255, 255, ${alpha})`;
}
export function blackAlpha(alpha: number): string {
  return `rgba(0, 0, 0, ${alpha})`;
}
export function warmOverlayAlpha(alpha: number): string {
  return `rgba(15, 10, 5, ${alpha})`;
}

/** 产品自定义色板预设（品类/产品标签色候选） */
export const PRODUCT_COLOR_CHOICES = [
  '#4FA8E0', '#5BA86B', '#D9A036', '#8E7CC3', '#D06A5A', '#5AA8A0', '#C37FB0', '#7A8CA8', '#B07A4A', '#4A90A8',
];

/** 趋势图三条线的语义色（明暗两套，对卡片底色对比度 ≥ 4.5:1） */
export const TREND_SERIES_COLORS = {
  light: { leads: BRAND_PRIMARY, quotes: '#B45309', deals: '#15803D' },
  dark: { leads: BRAND_PRIMARY_DARK, quotes: '#FCD34D', deals: '#86EFAC' },
} as const;

/** WiFi 信号档位色（好 / 一般 / 弱） */
export const WIFI_TIER_COLORS = {
  good: '#52C41A',
  fair: '#FAAD14',
  weak: '#CF1322',
} as const;
