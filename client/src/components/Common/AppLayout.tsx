import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Badge, Button, Dropdown, Layout, Menu, Spin, type MenuProps } from 'antd';
import {
  AppstoreOutlined,
  BookOutlined,
  ClockCircleOutlined,
  LineChartOutlined,
  OrderedListOutlined,
  DesktopOutlined,
  FileSearchOutlined,
  GlobalOutlined,
  HeartOutlined,
  IdcardOutlined,
  InboxOutlined,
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
} from '@ant-design/icons';
import type { RoleName } from '@task1/shared';
import { useHumanTasks } from '@/hooks/useHumanTasks';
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
  roles?: RoleName[];
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Workspace',
    items: [
      { path: '/dashboard', label: 'Dashboard', icon: <AppstoreOutlined /> },
      { path: '/inbox', label: 'Inbox', icon: <InboxOutlined /> },
      { path: '/tasks', label: 'Tasks', icon: <ThunderboltOutlined />, roles: ['Admin', 'Developer'] },
      { path: '/executions', label: 'Executions', icon: <HistoryOutlined />, roles: ['Admin', 'Developer', 'Runner'] },
        { path: '/selector-health', label: 'Selector health', icon: <MedicineBoxOutlined />, roles: ['Admin', 'Developer'] },
      { path: '/schedules', label: 'Schedules', icon: <ClockCircleOutlined />, roles: ['Admin', 'Developer'] },
      { path: '/triggers', label: 'Triggers', icon: <NotificationOutlined />, roles: ['Admin', 'Developer'] },
      { path: '/queues', label: 'Queues', icon: <OrderedListOutlined />, roles: ['Admin', 'Developer', 'Runner'] },
      { path: '/global-values', label: 'Global values', icon: <GlobalOutlined />, roles: ['Admin', 'Developer'] },
      { path: '/vaults', label: 'Vaults', icon: <SafetyCertificateOutlined />, roles: ['Admin', 'Developer', 'Runner'] },
      { path: '/help/commands', label: 'Command reference', icon: <BookOutlined />, roles: ['Admin', 'Developer', 'Runner'] },
    ],
  },
  {
    label: 'Administration',
    items: [
      { path: '/admin/users', label: 'Users', icon: <TeamOutlined />, roles: ['Admin'] },
      { path: '/admin/roles', label: 'Roles', icon: <IdcardOutlined />, roles: ['Admin'] },
      { path: '/admin/agents', label: 'Agents', icon: <DesktopOutlined />, roles: ['Admin'] },
      { path: '/admin/settings', label: 'Settings', icon: <SettingOutlined />, roles: ['Admin'] },
      { path: '/admin/performance', label: 'Performance', icon: <LineChartOutlined />, roles: ['Admin'] },
      { path: '/admin/audit', label: 'Audit log', icon: <FileSearchOutlined />, roles: ['Admin'] },
      { path: '/admin/health', label: 'System health', icon: <HeartOutlined />, roles: ['Admin'] },
    ],
  },
];

export function AppLayout() {
  const [collapsed, setCollapsed] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const user = useAuthStore((state) => state.user);
  const hasRole = useAuthStore((state) => state.hasRole);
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
    label: collapsed ? null : group.label.toUpperCase(),
    children: group.items
      .filter((item) => !item.roles || hasRole(...item.roles))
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
      key: 'logout',
      icon: <LogoutOutlined />,
      label: 'Sign out',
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
        style={{ borderRight: `1px solid ${palette.border}` }}
      >
        <div className="flex h-16 items-center" style={{ padding: collapsed ? '0 20px' : '0 24px' }}>
          <BrandMark withName={!collapsed} />
        </div>
        <Menu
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
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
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
                <span style={{ color: palette.textSubtle, fontSize: 12 }}>{user?.role}</span>
              </span>
              <DownOutlined style={{ fontSize: 10, color: palette.textSubtle }} />
            </button>
          </Dropdown>
        </Header>
        <Content className={isFullBleed ? 'overflow-hidden' : 'overflow-auto'}>
          <Suspense
            fallback={
              <div className="flex h-full items-center justify-center">
                <Spin />
              </div>
            }
          >
            <ErrorBoundary key={location.pathname} area="page">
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
