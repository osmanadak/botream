import { theme, type ThemeConfig } from 'antd';

/**
 * Design tokens shared by antd and custom components. Light and calm, one accent color: a slightly
 * bluer, deeper take on the slate of the logo. White surfaces sit on a cool gray page so cards and
 * panels stand apart without heavy shadows.
 */
export const palette = {
  primary: '#2b64a3',
  primarySoft: '#e4edf9',
  /** The dark navigation sidebar. */
  sidebarBg: '#16202e',
  sidebarText: '#b4c0d1',
  sidebarMuted: '#6c7d94',
  pageBg: '#f0f3f7',
  surface: '#ffffff',
  border: '#e2e7ee',
  textStrong: '#0f172a',
  text: '#334155',
  textMuted: '#5b6779',
  textSubtle: '#8a94a6',
  success: '#15955a',
  warning: '#d47b06',
  danger: '#d63c3c',
} as const;

const FONT_FAMILY =
  "'Inter Variable', Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

export const themeConfig: ThemeConfig = {
  algorithm: theme.defaultAlgorithm,
  token: {
    colorPrimary: palette.primary,
    colorSuccess: palette.success,
    colorWarning: palette.warning,
    colorError: palette.danger,
    colorInfo: palette.primary,
    colorTextBase: palette.textStrong,
    colorText: palette.text,
    colorTextSecondary: palette.textMuted,
    colorTextTertiary: palette.textSubtle,
    colorBgLayout: palette.pageBg,
    colorBgContainer: palette.surface,
    colorBorder: '#d5dce6',
    colorBorderSecondary: palette.border,
    // Preset colors (Run, Save, Push buttons, colored tags): calmer shades in the palette's tone.
    green: palette.success,
    blue: '#3a6ea5',
    orange: palette.warning,
    gold: '#d9900f',
    // Info alerts and badges: a light blue wash of the accent instead of antd's derived gray.
    colorInfoBg: '#ebf2fa',
    colorInfoBorder: '#cddcec',
    colorInfoText: palette.primary,
    colorLink: palette.primary,
    colorLinkHover: '#4a74a0',
    fontFamily: FONT_FAMILY,
    fontSize: 14,
    borderRadius: 8,
    borderRadiusLG: 12,
    controlHeight: 36,
    controlHeightLG: 44,
    boxShadow: '0 1px 2px rgba(15, 23, 42, 0.05), 0 2px 6px rgba(15, 23, 42, 0.05)',
    boxShadowSecondary: '0 10px 28px rgba(15, 23, 42, 0.10)',
    wireframe: false,
  },
  components: {
    Layout: {
      bodyBg: palette.pageBg,
      headerBg: palette.surface,
      siderBg: palette.sidebarBg,
      headerHeight: 64,
      headerPadding: '0 16px',
    },
    Menu: {
      itemBg: 'transparent',
      itemColor: palette.textMuted,
      itemHoverColor: palette.textStrong,
      itemHoverBg: '#eef2f7',
      itemSelectedBg: palette.primarySoft,
      itemSelectedColor: palette.primary,
      itemBorderRadius: 8,
      itemHeight: 40,
      itemMarginInline: 12,
      iconSize: 16,
      groupTitleColor: palette.textSubtle,
      groupTitleFontSize: 11,
      activeBarBorderWidth: 0,
      // The sidebar menu (theme="dark").
      darkItemBg: palette.sidebarBg,
      darkSubMenuItemBg: palette.sidebarBg,
      darkItemColor: palette.sidebarText,
      darkItemHoverColor: '#ffffff',
      darkItemHoverBg: 'rgba(255, 255, 255, 0.07)',
      darkItemSelectedBg: palette.primary,
      darkItemSelectedColor: '#ffffff',
      darkGroupTitleColor: palette.sidebarMuted,
    },
    Card: {
      paddingLG: 24,
      headerFontSize: 15,
    },
    Table: {
      headerBg: '#f6f8fb',
      headerColor: palette.textMuted,
      headerSplitColor: 'transparent',
      rowHoverBg: '#f4f7fb',
      borderColor: palette.border,
      cellPaddingBlock: 14,
    },
    Button: {
      primaryShadow: 'none',
      defaultShadow: 'none',
      fontWeight: 500,
    },
    Input: {
      activeShadow: `0 0 0 3px ${palette.primarySoft}`,
    },
    Select: {
      optionSelectedBg: palette.primarySoft,
    },
    Modal: {
      titleFontSize: 18,
    },
    Tag: {
      defaultBg: '#eef2f6',
      defaultColor: palette.text,
    },
  },
};
