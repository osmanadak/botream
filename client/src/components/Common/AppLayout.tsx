import { useState, type ReactNode } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Button, Dropdown, Layout, Menu, type MenuProps } from 'antd';
import {
  AppstoreOutlined,
  DownOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import type { RoleName } from '@task1/shared';
import { authService } from '@/services/authService';
import { useAuthStore } from '@/store/authStore';
import { palette } from '@/theme/themeConfig';
import { BrandMark } from './BrandMark';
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
    items: [{ path: '/dashboard', label: 'Dashboard', icon: <AppstoreOutlined /> }],
  },
  {
    label: 'Administration',
    items: [{ path: '/admin/users', label: 'Users', icon: <TeamOutlined />, roles: ['Admin'] }],
  },
];

export function AppLayout() {
  const [collapsed, setCollapsed] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const user = useAuthStore((state) => state.user);
  const hasRole = useAuthStore((state) => state.hasRole);

  const menuItems: MenuProps['items'] = NAV_GROUPS.map((group) => ({
    type: 'group' as const,
    key: group.label,
    label: collapsed ? null : group.label.toUpperCase(),
    children: group.items
      .filter((item) => !item.roles || hasRole(...item.roles))
      .map((item) => ({ key: item.path, icon: item.icon, label: item.label })),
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
          selectedKeys={[location.pathname]}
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
        <Content className="overflow-auto">
          <div className="mx-auto w-full max-w-7xl px-8 py-8">
            <Outlet />
          </div>
        </Content>
      </Layout>
    </Layout>
  );
}
