import { theme, type ThemeConfig } from 'antd';

/** Design tokens shared by antd and custom components. Light, minimal, one accent color: the slate gray of the logo. */
export const palette = {
  primary: '#42525f',
  primarySoft: '#edf0f3',
  pageBg: '#f7f8fa',
  surface: '#ffffff',
  border: '#eceef2',
  textStrong: '#111827',
  text: '#374151',
  textMuted: '#6b7280',
  textSubtle: '#9ca3af',
  success: '#16a34a',
  warning: '#d97706',
  danger: '#dc2626',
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
    colorBorder: '#e2e5ea',
    colorBorderSecondary: palette.border,
    fontFamily: FONT_FAMILY,
    fontSize: 14,
    borderRadius: 8,
    borderRadiusLG: 12,
    controlHeight: 36,
    controlHeightLG: 44,
    boxShadow: '0 1px 2px rgba(16, 24, 40, 0.04), 0 1px 3px rgba(16, 24, 40, 0.06)',
    boxShadowSecondary: '0 8px 24px rgba(16, 24, 40, 0.08)',
    wireframe: false,
  },
  components: {
    Layout: {
      bodyBg: palette.pageBg,
      headerBg: palette.surface,
      siderBg: palette.surface,
      headerHeight: 64,
      headerPadding: '0 16px',
    },
    Menu: {
      itemBg: 'transparent',
      itemColor: palette.textMuted,
      itemHoverColor: palette.textStrong,
      itemHoverBg: '#f3f4f6',
      itemSelectedBg: palette.primarySoft,
      itemSelectedColor: palette.primary,
      itemBorderRadius: 8,
      itemHeight: 40,
      itemMarginInline: 12,
      iconSize: 16,
      groupTitleColor: palette.textSubtle,
      groupTitleFontSize: 11,
      activeBarBorderWidth: 0,
    },
    Card: {
      paddingLG: 24,
      headerFontSize: 15,
    },
    Table: {
      headerBg: '#fafbfc',
      headerColor: palette.textMuted,
      headerSplitColor: 'transparent',
      rowHoverBg: '#f9fafb',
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
      defaultBg: '#f3f4f6',
      defaultColor: palette.text,
    },
  },
};
