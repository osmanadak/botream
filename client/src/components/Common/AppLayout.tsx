import { useState, type ReactNode } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Avatar, Dropdown, Layout, Menu, Typography, type MenuProps } from 'antd';
import { DashboardOutlined, LogoutOutlined, TeamOutlined, UserOutlined } from '@ant-design/icons';
import { APP_NAME, type RoleName } from '@task1/shared';
import { authService } from '@/services/authService';
import { useAuthStore } from '@/store/authStore';

const { Header, Sider, Content } = Layout;

interface NavItem {
  path: string;
  label: string;
  icon: ReactNode;
  roles?: RoleName[];
}

const NAV_ITEMS: NavItem[] = [
  { path: '/dashboard', label: 'Dashboard', icon: <DashboardOutlined /> },
  { path: '/admin/users', label: 'Users', icon: <TeamOutlined />, roles: ['Admin'] },
];

export function AppLayout() {
  const [collapsed, setCollapsed] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const user = useAuthStore((state) => state.user);
  const hasRole = useAuthStore((state) => state.hasRole);

  const menuItems: MenuProps['items'] = NAV_ITEMS.filter((item) => !item.roles || hasRole(...item.roles)).map(
    (item) => ({ key: item.path, icon: item.icon, label: item.label }),
  );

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
      <Sider collapsible collapsed={collapsed} onCollapse={setCollapsed} width={220}>
        <div className="flex h-16 items-center justify-center">
          <Typography.Title level={4} className="m-0 whitespace-nowrap">
            {collapsed ? 'T1' : `${APP_NAME} RPA`}
          </Typography.Title>
        </div>
        <Menu
          theme="dark"
          mode="inline"
          selectedKeys={[location.pathname]}
          items={menuItems}
          onClick={({ key }) => navigate(key)}
        />
      </Sider>
      <Layout>
        <Header className="flex items-center justify-end px-6">
          <Dropdown menu={{ items: userMenu }} trigger={['click']}>
            <button type="button" className="flex cursor-pointer items-center gap-2 border-0 bg-transparent">
              <Avatar icon={<UserOutlined />} />
              <Typography.Text>{displayName}</Typography.Text>
              <Typography.Text type="secondary">({user?.role})</Typography.Text>
            </button>
          </Dropdown>
        </Header>
        <Content className="overflow-auto p-6">
          <Outlet />
        </Content>
      </Layout>
    </Layout>
  );
}
