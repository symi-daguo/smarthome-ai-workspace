import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { theme as antdTheme } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { XProvider } from '@ant-design/x';
import zhCNX from '@ant-design/x/locale/zh_CN';
import { FONT_STACK_CSS } from './fonts.js';
import {
  BRAND_PRIMARY,
  BRAND_PRIMARY_DARK,
  CARD_SHADOW,
  ERROR_TEXT,
  INFO_TEXT,
  INK,
  INK_ON_BRAND,
  LINE,
  LINK_COLOR,
  RADIUS,
  SURFACE,
  TEXT_DESCRIPTION,
  TEXT_PLACEHOLDER,
  TEXT_TERTIARY,
} from './tokens.js';

export type ThemeMode = 'auto' | 'light' | 'dark';

const THEME_STORAGE_KEY = 'theme_mode';

interface ThemeContextValue {
  mode: ThemeMode;
  resolved: 'light' | 'dark';
  setMode: (mode: ThemeMode) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function systemPrefersDark(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function readStoredMode(): ThemeMode {
  const stored = localStorage.getItem(THEME_STORAGE_KEY);
  return stored === 'light' || stored === 'dark' || stored === 'auto' ? stored : 'auto';
}

/**
 * 明暗两套主题的唯一装配点。
 *
 * 所有页面的颜色都从 antd token 或 tokens.css 的语义 CSS 变量取，页面里不再写死颜色；
 * 这样「浅色白底黑字 / 深色黑底白字」只在这里定义一次。
 */
export function ThemeProvider({ children }: { children: ReactNode }): ReactNode {
  const [mode, setModeState] = useState<ThemeMode>(readStoredMode);
  const [systemDark, setSystemDark] = useState(systemPrefersDark);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent): void => setSystemDark(event.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    localStorage.setItem(THEME_STORAGE_KEY, next);
  }, []);

  const resolved: 'light' | 'dark' = mode === 'auto' ? (systemDark ? 'dark' : 'light') : mode;

  /**
   * 把主题模式同步给浏览器：color-scheme 决定原生滚动条、输入框与下拉面板的明暗，
   * data-theme 给 tokens.css / styles.css 里少数 antd 没暴露 token 的细节使用。
   */
  useEffect(() => {
    document.documentElement.style.colorScheme = resolved;
    document.documentElement.dataset.theme = resolved;
  }, [resolved]);

  const value = useMemo(() => ({ mode, resolved, setMode }), [mode, resolved, setMode]);
  const isDark = resolved === 'dark';
  const surface = isDark ? SURFACE.dark : SURFACE.light;
  const ink = isDark ? INK.dark : INK.light;
  const line = isDark ? LINE.dark : LINE.light;

  return (
    <ThemeContext.Provider value={value}>
      <XProvider
        locale={{ ...zhCNX, ...zhCN }}
        theme={{
          algorithm: isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
          token: {
            colorPrimary: isDark ? BRAND_PRIMARY_DARK : BRAND_PRIMARY,
            colorInfo: isDark ? BRAND_PRIMARY_DARK : BRAND_PRIMARY,
            colorLink: isDark ? LINK_COLOR.dark : LINK_COLOR.light,
            colorInfoText: isDark ? INFO_TEXT.dark : INFO_TEXT.light,
            colorErrorText: isDark ? ERROR_TEXT.dark : ERROR_TEXT.light,
            colorText: ink.text,
            colorTextSecondary: ink.secondary,
            colorTextDescription: isDark ? TEXT_DESCRIPTION.dark : TEXT_DESCRIPTION.light,
            colorTextTertiary: isDark ? TEXT_TERTIARY.dark : TEXT_TERTIARY.light,
            colorTextPlaceholder: isDark ? TEXT_PLACEHOLDER.dark : TEXT_PLACEHOLDER.light,
            colorBgLayout: surface.layout,
            colorBgContainer: surface.container,
            colorBgElevated: surface.elevated,
            colorBorder: line.border,
            colorBorderSecondary: line.borderSecondary,
            colorFillTertiary: surface.fill,
            colorFillQuaternary: surface.fill,
            borderRadius: RADIUS.button,
            borderRadiusLG: RADIUS.card,
            borderRadiusSM: RADIUS.input,
            fontFamily: FONT_STACK_CSS,
            fontSize: 14,
            lineHeight: 1.6,
            controlHeight: 36,
            wireframe: false,
          },
          components: {
            Layout: {
              headerBg: surface.container,
              bodyBg: surface.layout,
              siderBg: surface.container,
              headerHeight: 56,
              headerPadding: '0 24px',
            },
            Card: {
              boxShadowTertiary: CARD_SHADOW,
              headerBg: 'transparent',
              headerFontSize: 14,
              headerPadding: 20,
              bodyPadding: 20,
            },
            Menu: {
              itemBg: 'transparent',
              subMenuItemBg: 'transparent',
              itemHeight: 40,
              itemBorderRadius: RADIUS.button,
              itemMarginInline: 6,
              itemSelectedBg: isDark ? 'rgba(169, 180, 255, 0.14)' : 'rgba(63, 74, 181, 0.08)',
              itemSelectedColor: isDark ? BRAND_PRIMARY_DARK : BRAND_PRIMARY,
              groupTitleColor: isDark ? TEXT_DESCRIPTION.dark : TEXT_DESCRIPTION.light,
              collapsedWidth: 48,
            },
            Tabs: {
              itemSelectedColor: isDark ? BRAND_PRIMARY_DARK : BRAND_PRIMARY,
              inkBarColor: isDark ? BRAND_PRIMARY_DARK : BRAND_PRIMARY,
              titleFontSize: 14,
            },
            Button: {
              borderRadius: RADIUS.button,
              primaryShadow: 'none',
              defaultShadow: 'none',
              // 深色下主按钮底是浅靛蓝，白字只有 3.3:1，改用近黑墨色
              ...(isDark ? { primaryColor: INK_ON_BRAND } : {}),
            },
            Input: { borderRadius: RADIUS.input },
            InputNumber: { borderRadius: RADIUS.input },
            Select: { borderRadius: RADIUS.input },
            Table: {
              headerBg: isDark ? '#1A1A1D' : '#FAFAFA',
              headerColor: ink.secondary,
              headerSplitColor: 'transparent',
              rowHoverBg: isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(18, 18, 20, 0.025)',
              cellPaddingBlock: 10,
              cellPaddingInline: 12,
              borderColor: line.borderSecondary,
            },
            Tag: {
              defaultBg: surface.fill,
              defaultColor: ink.secondary,
            },
            Segmented: {
              trackBg: surface.fill,
              itemSelectedBg: surface.container,
            },
            Modal: {
              contentBg: surface.elevated,
              headerBg: surface.elevated,
            },
            Drawer: {
              colorBgElevated: surface.elevated,
            },
          },
        }}
      >
        {children}
      </XProvider>
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used within ThemeProvider');
  return context;
}
