import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Badge, Button, Dropdown, Layout, Menu, Spin, type MenuProps } from 'antd';
import {
  AppstoreOutlined,
  CheckOutlined,
  ClockCircleOutlined,
  LineChartOutlined,
  OrderedListOutlined,
  DesktopOutlined,
  FileSearchOutlined,
  GlobalOutlined,
  HeartOutlined,
  IdcardOutlined,
  InboxOutlined,
  KeyOutlined,
  DownOutlined,
  HistoryOutlined,
  MedicineBoxOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  NotificationOutlined,
  SafetyCertificateOutlined,
  SettingOutlined,
  TeamOutlined,
  ThunderboltOutlined,
  TranslationOutlined,
} from '@ant-design/icons';
import type { Permission } from '@task1/shared';
import { getLanguage, getLocale, LANGUAGES, setLanguage, t } from '@/i18n';
import { useHumanTasks } from '@/hooks/useHumanTasks';
import { useIsAdminRole } from '@/hooks/useLicense';
import { useServerHealth } from '@/hooks/useServerHealth';
import { usePermissionsRefresh } from '@/hooks/useUsers';
import { LicenseBanner } from '@/components/License/LicenseBanner';
import { authService } from '@/services/authService';
import { useAuthStore } from '@/store/authStore';
import { palette } from '@/theme/themeConfig';
import { BrandMark } from './BrandMark';
import { ErrorBoundary } from './ErrorBoundary';
import { UserAvatar } from './UserAvatar';

const { Header, Sider, Content } = Layout;

interface NavItem {
  path: string;
  label: string;
  icon: ReactNode;
  /** Shown when the user has any of these permissions. */
  permissions?: Permission[];
  /** Shown only to members of the Admin role (the license). */
  adminRole?: boolean;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: t('Workspace'),
    items: [
      { path: '/dashboard', label: t('Dashboard'), icon: <AppstoreOutlined /> },
      { path: '/inbox', label: t('Inbox'), icon: <InboxOutlined /> },
      { path: '/tasks', label: t('Tasks'), icon: <ThunderboltOutlined />, permissions: ['tasks.edit'] },
      { path: '/executions', label: t('Executions'), icon: <HistoryOutlined />, permissions: ['tasks.run', 'executions.viewAll'] },
        { path: '/selector-health', label: t('Selector health'), icon: <MedicineBoxOutlined />, permissions: ['tasks.edit'] },
      { path: '/schedules', label: t('Schedules'), icon: <ClockCircleOutlined />, permissions: ['schedules.manage'] },
      { path: '/triggers', label: t('Triggers'), icon: <NotificationOutlined />, permissions: ['triggers.manage'] },
      { path: '/queues', label: t('Queues'), icon: <OrderedListOutlined />, permissions: ['tasks.run', 'queues.manage'] },
      { path: '/global-values', label: t('Global values'), icon: <GlobalOutlined />, permissions: ['globals.manage'] },
      { path: '/vaults', label: t('Vaults'), icon: <SafetyCertificateOutlined />, permissions: ['tasks.run', 'vaults.readAll', 'vaults.manage'] },
    ],
  },
  {
    label: t('Administration'),
    items: [
      { path: '/admin/users', label: t('Users'), icon: <TeamOutlined />, permissions: ['users.manage'] },
      { path: '/admin/roles', label: t('Roles'), icon: <IdcardOutlined />, permissions: ['users.manage'] },
      { path: '/admin/agents', label: t('Agents'), icon: <DesktopOutlined />, permissions: ['agents.manage'] },
      { path: '/admin/settings', label: t('Settings'), icon: <SettingOutlined />, permissions: ['settings.manage'] },
      { path: '/admin/performance', label: t('Performance'), icon: <LineChartOutlined />, permissions: ['performance.view'] },
      { path: '/admin/audit', label: t('Audit log'), icon: <FileSearchOutlined />, permissions: ['audit.view'] },
      { path: '/admin/health', label: t('System health'), icon: <HeartOutlined />, permissions: ['system.view'] },
      { path: '/admin/licenses', label: t('Licenses'), icon: <KeyOutlined />, adminRole: true },
    ],
  },
];

export function AppLayout() {
  const [collapsed, setCollapsed] = useState(false);
  const serverVersion = useServerHealth().data?.version;
  const navigate = useNavigate();
  const location = useLocation();
  const user = useAuthStore((state) => state.user);
  const can = useAuthStore((state) => state.can);
  const isAdminRole = useIsAdminRole();
  // Roles changed by an administrator show up when the user comes back to the tab.
  usePermissionsRefresh();
  // What waits for the signed-in user in the Inbox.
  const openTasks = useHumanTasks('open').data?.filter((task) => task.canComplete).length ?? 0;

  // The task editor uses the full width; give it room by collapsing the sidebar.
  const isFullBleed = /^\/tasks\/\d+/.test(location.pathname);
  useEffect(() => {
    if (isFullBleed) setCollapsed(true);
  }, [isFullBleed]);

  const activeKey = NAV_GROUPS.flatMap((group) => group.items)
    .map((item) => item.path)
    .find((path) => location.pathname === path || location.pathname.startsWith(`${path}/`));

  const menuItems: MenuProps['items'] = NAV_GROUPS.map((group) => ({
    type: 'group' as const,
    key: group.label,
    label: collapsed ? null : group.label.toLocaleUpperCase(getLocale()),
    children: group.items
      .filter((item) => (item.adminRole ? isAdminRole : !item.permissions || can(...item.permissions)))
      .map((item) => ({
        key: item.path,
        icon: item.icon,
        label:
          item.path === '/inbox' && openTasks > 0 ? (
            <span className="flex items-center justify-between gap-2">
              {item.label}
              <Badge count={openTasks} size="small" color={palette.primary} />
            </span>
          ) : (
            item.label
          ),
      })),
  })).filter((group) => group.children.length > 0);

  const userMenu: MenuProps['items'] = [
    {
      key: 'language',
      icon: <TranslationOutlined />,
      label: t('Language'),
      children: LANGUAGES.map((language) => ({
        key: `language-${language.value}`,
        label: language.label,
        icon: language.value === getLanguage() ? <CheckOutlined /> : <span style={{ display: 'inline-block', width: 14 }} />,
        onClick: () => setLanguage(language.value),
      })),
    },
    { type: 'divider' },
    {
      key: 'logout',
      icon: <LogoutOutlined />,
      label: t('Sign out'),
      onClick: async () => {
        await authService.logout();
        navigate('/login', { replace: true });
      },
    },
  ];

  const displayName = [user?.firstName, user?.lastName].filter(Boolean).join(' ') || user?.username;

  return (
    <Layout className="h-full">
      <Sider
        width={248}
        collapsedWidth={72}
        collapsed={collapsed}
        trigger={null}
        style={{ background: palette.sidebarBg }}
      >
        <div className="flex h-16 items-center gap-2" style={{ padding: collapsed ? '0 20px' : '0 24px' }}>
          <BrandMark withName={!collapsed} onDark />
          {!collapsed && serverVersion && (
            <span title={t('Server version')} style={{ fontSize: 11, lineHeight: 1, color: 'rgba(255, 255, 255, 0.55)', alignSelf: 'flex-end', marginBottom: 20 }}>
              v{serverVersion}
            </span>
          )}
        </div>
        <Menu
          theme="dark"
          mode="inline"
          selectedKeys={activeKey ? [activeKey] : []}
          items={menuItems}
          onClick={({ key }) => navigate(key)}
          style={{ borderInlineEnd: 'none', marginTop: 8 }}
        />
      </Sider>
      <Layout>
        <Header className="flex items-center justify-between" style={{ borderBottom: `1px solid ${palette.border}` }}>
          <Button
            type="text"
            aria-label={collapsed ? t('Expand sidebar') : t('Collapse sidebar')}
            icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
            onClick={() => setCollapsed((value) => !value)}
            style={{ color: palette.textMuted }}
          />
          <Dropdown menu={{ items: userMenu }} trigger={['click']} placement="bottomRight">
            <button
              type="button"
              className="flex cursor-pointer items-center gap-3 rounded-lg border-0 bg-transparent px-2 py-1 hover:bg-gray-100"
            >
              {user && <UserAvatar username={user.username} firstName={user.firstName} lastName={user.lastName} />}
              <span className="flex flex-col items-start leading-tight">
                <span style={{ fontWeight: 600, color: palette.textStrong, fontSize: 14 }}>{displayName}</span>
                <span style={{ color: palette.textSubtle, fontSize: 12 }}>{user?.roles.join(', ')}</span>
              </span>
              <DownOutlined style={{ fontSize: 10, color: palette.textSubtle }} />
            </button>
          </Dropdown>
        </Header>
        <LicenseBanner />
        <Content className={isFullBleed ? 'overflow-hidden' : 'overflow-auto'}>
          <Suspense
            fallback={
              <div className="flex h-full items-center justify-center">
                <Spin />
              </div>
            }
          >
            <ErrorBoundary key={location.pathname} area={t('page')}>
              {isFullBleed ? (
                <Outlet />
              ) : (
                <div className="w-full px-4 py-5">
                  <Outlet />
                </div>
              )}
            </ErrorBoundary>
          </Suspense>
        </Content>
      </Layout>
    </Layout>
  );
}
