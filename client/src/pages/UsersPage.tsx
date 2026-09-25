import { useState } from 'react';
import { App, Button, Card, Input, Popconfirm, Space, Table, Tag, Typography, type TableProps } from 'antd';
import { EditOutlined, PlusOutlined, StopOutlined } from '@ant-design/icons';
import type { RoleName, UserDto } from '@task1/shared';
import { UserFormModal } from '@/components/Users/UserFormModal';
import { useUserMutations, useUsers } from '@/hooks/useUsers';
import { useAuthStore } from '@/store/authStore';
import { getErrorMessage } from '@/utils/apiError';

const ROLE_COLORS: Record<RoleName, string> = {
  Admin: 'red',
  Developer: 'blue',
  Runner: 'green',
  User: 'default',
};

const DEFAULT_PAGE_SIZE = 20;

export default function UsersPage() {
  const { message } = App.useApp();
  const currentUserId = useAuthStore((state) => state.user?.id);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState<{ open: boolean; user: UserDto | null }>({ open: false, user: null });

  const { data, isFetching } = useUsers({ page, pageSize, ...(search ? { search } : {}) });
  const { deactivate } = useUserMutations();

  const handleDeactivate = async (user: UserDto) => {
    try {
      await deactivate.mutateAsync(user.id);
      message.success(`${user.username} deactivated`);
    } catch (error) {
      message.error(getErrorMessage(error));
    }
  };

  const columns: TableProps<UserDto>['columns'] = [
    { title: 'Username', dataIndex: 'username' },
    {
      title: 'Name',
      key: 'name',
      render: (_, user) => [user.firstName, user.lastName].filter(Boolean).join(' ') || '—',
    },
    { title: 'Email', dataIndex: 'email' },
    {
      title: 'Role',
      dataIndex: 'role',
      render: (role: RoleName) => <Tag color={ROLE_COLORS[role]}>{role}</Tag>,
    },
    {
      title: 'Status',
      dataIndex: 'isActive',
      render: (isActive: boolean) => (isActive ? <Tag color="success">Active</Tag> : <Tag>Inactive</Tag>),
    },
    {
      title: 'Last login',
      dataIndex: 'lastLoginAt',
      render: (value: string | null) => (value ? new Date(value).toLocaleString() : 'Never'),
    },
    {
      title: 'Actions',
      key: 'actions',
      align: 'right',
      render: (_, user) => (
        <Space>
          <Button size="small" icon={<EditOutlined />} onClick={() => setModal({ open: true, user })}>
            Edit
          </Button>
          <Popconfirm
            title={`Deactivate ${user.username}?`}
            description="The user will be signed out and can no longer log in."
            okText="Deactivate"
            okButtonProps={{ danger: true }}
            onConfirm={() => handleDeactivate(user)}
            disabled={!user.isActive || user.id === currentUserId}
          >
            <Button size="small" danger icon={<StopOutlined />} disabled={!user.isActive || user.id === currentUserId}>
              Deactivate
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <Card
      title={<Typography.Title level={4} className="m-0">Users</Typography.Title>}
      extra={
        <Space>
          <Input.Search
            placeholder="Search users"
            allowClear
            onSearch={(value) => {
              setSearch(value.trim());
              setPage(1);
            }}
            className="w-64"
          />
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setModal({ open: true, user: null })}>
            New user
          </Button>
        </Space>
      }
    >
      <Table<UserDto>
        rowKey="id"
        columns={columns}
        dataSource={data?.items}
        loading={isFetching}
        pagination={{
          current: page,
          pageSize,
          total: data?.total ?? 0,
          showSizeChanger: true,
          showTotal: (total) => `${total} users`,
          onChange: (nextPage, nextPageSize) => {
            setPage(nextPageSize === pageSize ? nextPage : 1);
            setPageSize(nextPageSize);
          },
        }}
      />
      <UserFormModal
        open={modal.open}
        user={modal.user}
        isSelf={modal.user?.id === currentUserId}
        onClose={() => setModal({ open: false, user: null })}
      />
    </Card>
  );
}
