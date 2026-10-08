import { useState } from 'react';
import { App, Button, Card, Dropdown, Input, Modal, Table, Tag, Tooltip, type MenuProps, type TableProps } from 'antd';
import { EditOutlined, MoreOutlined, PlusOutlined, SearchOutlined, StopOutlined } from '@ant-design/icons';
import type { RoleName, UserDto } from '@task1/shared';
import { PageHeader } from '@/components/Common/PageHeader';
import { UserAvatar } from '@/components/Common/UserAvatar';
import { RoleBadge } from '@/components/Users/RoleBadge';
import { UserFormModal } from '@/components/Users/UserFormModal';
import { useUserMutations, useUsers } from '@/hooks/useUsers';
import { t } from '@/i18n';
import { useAuthStore } from '@/store/authStore';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { formatDateTime, formatRelativeTime } from '@/utils/format';

const DEFAULT_PAGE_SIZE = 20;

function StatusIndicator({ active }: { active: boolean }) {
  return (
    <span className="inline-flex items-center gap-2" style={{ color: active ? palette.text : palette.textSubtle }}>
      <span
        className="inline-block h-2 w-2 rounded-full"
        style={{ background: active ? palette.success : '#d0d5dd' }}
      />
      {active ? t('Active') : t('Inactive')}
    </span>
  );
}

export default function UsersPage() {
  const { message } = App.useApp();
  const currentUserId = useAuthStore((state) => state.user?.id);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState<{ open: boolean; user: UserDto | null }>({ open: false, user: null });

  const { data, isFetching } = useUsers({ page, pageSize, ...(search ? { search } : {}) });
  const { deactivate } = useUserMutations();

  const confirmDeactivate = (user: UserDto) => {
    Modal.confirm({
      title: t('Deactivate {name}?', { name: user.username }),
      content: t('They will be signed out immediately and will no longer be able to log in. You can reactivate them later.'),
      okText: t('Deactivate'),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await deactivate.mutateAsync(user.id);
          message.success(t('{name} has been deactivated', { name: user.username }));
        } catch (error) {
          message.error(getErrorMessage(error));
        }
      },
    });
  };

  const rowActions = (user: UserDto): MenuProps['items'] => [
    { key: 'edit', icon: <EditOutlined />, label: t('Edit'), onClick: () => setModal({ open: true, user }) },
    {
      key: 'deactivate',
      icon: <StopOutlined />,
      label: t('Deactivate'),
      danger: true,
      disabled: !user.isActive || user.id === currentUserId,
      onClick: () => confirmDeactivate(user),
    },
  ];

  const columns: TableProps<UserDto>['columns'] = [
    {
      title: t('User'),
      key: 'user',
      render: (_, user) => {
        const fullName = [user.firstName, user.lastName].filter(Boolean).join(' ');
        return (
          <div className="flex items-center gap-3">
            <UserAvatar username={user.username} firstName={user.firstName} lastName={user.lastName} size={36} />
            <div className="min-w-0 leading-tight">
              <div style={{ fontWeight: 600, color: palette.textStrong }}>
                {fullName || user.username}
                {user.id === currentUserId && (
                  <span style={{ marginLeft: 8, color: palette.textSubtle, fontWeight: 400, fontSize: 12 }}>{t('(you)')}</span>
                )}
                {user.authSource === 'directory' && (
                  <Tooltip title={t('Signs in with the directory (Active Directory / LDAP) password; the role follows the directory groups')}>
                    <Tag bordered={false} color="blue" style={{ marginLeft: 8, fontWeight: 500 }}>
                      {t('Directory')}
                    </Tag>
                  </Tooltip>
                )}
              </div>
              <div style={{ color: palette.textMuted, fontSize: 13 }}>
                {fullName ? `@${user.username} · ` : ''}
                {user.email}
              </div>
            </div>
          </div>
        );
      },
    },
    { title: t('Role'), dataIndex: 'role', width: 140, render: (role: RoleName) => <RoleBadge role={role} /> },
    { title: t('Status'), dataIndex: 'isActive', width: 130, render: (active: boolean) => <StatusIndicator active={active} /> },
    {
      title: t('Last login'),
      dataIndex: 'lastLoginAt',
      width: 170,
      render: (value: string | null) =>
        value ? (
          <Tooltip title={formatDateTime(value)}>
            <span style={{ color: palette.textMuted }}>{formatRelativeTime(value)}</span>
          </Tooltip>
        ) : (
          <span style={{ color: palette.textSubtle }}>{t('Never')}</span>
        ),
    },
    {
      key: 'actions',
      width: 56,
      align: 'right',
      render: (_, user) => (
        <Dropdown menu={{ items: rowActions(user) }} trigger={['click']} placement="bottomRight">
          <Button type="text" icon={<MoreOutlined />} aria-label={t('Actions for {name}', { name: user.username })} />
        </Dropdown>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title={t('Users')}
        description={t('Manage who can access Botream and what they are allowed to do.')}
        actions={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setModal({ open: true, user: null })}>
            {t('Add user')}
          </Button>
        }
      />

      <Card styles={{ body: { padding: 0 } }}>
        <div className="flex items-center justify-between gap-4 px-5 py-4">
          <Input
            allowClear
            prefix={<SearchOutlined style={{ color: palette.textSubtle }} />}
            placeholder={t('Search by name, username or email')}
            className="max-w-sm"
            onChange={(event) => {
              setSearch(event.target.value.trim());
              setPage(1);
            }}
          />
          <span style={{ color: palette.textMuted, fontSize: 13 }}>
            {data ? (data.total === 1 ? t('1 user') : t('{count} users', { count: data.total })) : ''}
          </span>
        </div>
        <Table<UserDto>
          rowKey="id"
          columns={columns}
          dataSource={data?.items}
          loading={isFetching}
          locale={{ emptyText: search ? t('No users match your search') : t('No users yet') }}
          onRow={(user) => ({ onDoubleClick: () => setModal({ open: true, user }) })}
          pagination={{
            current: page,
            pageSize,
            total: data?.total ?? 0,
            hideOnSinglePage: true,
            showSizeChanger: true,
            onChange: (nextPage, nextPageSize) => {
              setPage(nextPageSize === pageSize ? nextPage : 1);
              setPageSize(nextPageSize);
            },
            style: { padding: '0 20px' },
          }}
        />
      </Card>

      <UserFormModal
        open={modal.open}
        user={modal.user}
        isSelf={modal.user?.id === currentUserId}
        onClose={() => setModal({ open: false, user: null })}
      />
    </>
  );
}
