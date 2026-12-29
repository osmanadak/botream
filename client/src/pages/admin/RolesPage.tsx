import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, App, Button, Card, Checkbox, Drawer, Empty, Form, Input, Select, Table, Tag, Tooltip, type TableProps } from 'antd';
import { CheckCircleFilled, DeleteOutlined, EditOutlined, LockOutlined, PlusOutlined } from '@ant-design/icons';
import { PERMISSION_GROUPS, PERMISSIONS, type Permission, type PermissionGroup, type RoleDto } from '@botream/shared';
import { PageHeader } from '@/components/Common/PageHeader';
import { UserAvatar } from '@/components/Common/UserAvatar';
import { RoleBadge } from '@/components/Users/RoleBadge';
import { useRoleMutations } from '@/hooks/useAdmin';
import { useRoles, useUsers } from '@/hooks/useUsers';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage, toApiError } from '@/utils/apiError';

/** English label of a permission (translated where it is shown). */
const PERMISSION_LABELS = new Map<Permission, string>(PERMISSION_GROUPS.flatMap((group) => group.permissions.map((permission) => [permission.key, permission.label] as const)));

/** The labels of a role's permissions, in the order of the checklist. */
const permissionLabels = (permissions: readonly Permission[]) =>
  PERMISSIONS.filter((permission) => permissions.includes(permission)).map((permission) => t(PERMISSION_LABELS.get(permission) ?? permission));

// ─── Permission checklist ─────────────────────────────────────────────

interface PermissionChecklistProps {
  value?: Permission[];
  onChange?: (value: Permission[]) => void;
  /** The Admin role: everything ticked, nothing can change. */
  locked?: boolean;
}

function PermissionGroupBox({ group, selected, locked, onToggle }: { group: PermissionGroup; selected: ReadonlySet<Permission>; locked: boolean; onToggle: (keys: Permission[], checked: boolean) => void }) {
  const keys = group.permissions.map((permission) => permission.key);
  const count = keys.filter((key) => selected.has(key)).length;
  return (
    <div className="overflow-hidden rounded-lg" style={{ border: `1px solid ${palette.border}` }}>
      <div className="flex items-center justify-between gap-3 px-4 py-2.5" style={{ background: '#fafbfc', borderBottom: `1px solid ${palette.border}` }}>
        <Checkbox
          checked={count === keys.length}
          indeterminate={count > 0 && count < keys.length}
          disabled={locked}
          onChange={(event) => onToggle(keys, event.target.checked)}
          aria-label={t('All permissions of {group}', { group: t(group.label) })}
        >
          <span style={{ fontWeight: 600, color: palette.textStrong }}>{t(group.label)}</span>
        </Checkbox>
        <span style={{ color: count > 0 ? palette.text : palette.textSubtle, fontSize: 12.5 }}>{t('{count} of {total}', { count, total: keys.length })}</span>
      </div>
      <div className="flex flex-col">
        {group.permissions.map((permission, index) => (
          <label
            key={permission.key}
            className="flex items-start gap-3 px-4 py-2.5"
            style={{ borderTop: index === 0 ? undefined : `1px solid ${palette.border}`, cursor: locked ? 'default' : 'pointer' }}
          >
            <Checkbox checked={selected.has(permission.key)} disabled={locked} onChange={(event) => onToggle([permission.key], event.target.checked)} style={{ marginTop: 1 }} />
            <span className="min-w-0 leading-snug">
              <span className="block" style={{ fontWeight: 500, color: palette.textStrong }}>
                {t(permission.label)}
              </span>
              <span className="block" style={{ color: palette.textMuted, fontSize: 12.5 }}>
                {t(permission.description)}
              </span>
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}

/** The feature permissions in groups; a group's checkbox ticks or clears all of it. */
function PermissionChecklist({ value = [], onChange, locked = false }: PermissionChecklistProps) {
  const selected = useMemo(() => new Set<Permission>(locked ? PERMISSIONS : value), [locked, value]);
  const toggle = (keys: Permission[], checked: boolean) => {
    const next = new Set(selected);
    for (const key of keys) {
      if (checked) next.add(key);
      else next.delete(key);
    }
    // Keep the canonical order so the saved list is stable.
    onChange?.(PERMISSIONS.filter((permission) => next.has(permission)));
  };
  return (
    <div className="flex flex-col gap-3">
      {PERMISSION_GROUPS.map((group) => (
        <PermissionGroupBox key={group.key} group={group} selected={selected} locked={locked} onToggle={toggle} />
      ))}
    </div>
  );
}

// ─── Role drawer ──────────────────────────────────────────────────────

interface RoleFormValues {
  name: string;
  description?: string;
  permissions: Permission[];
  directoryGroups: string[];
}

function SectionTitle({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="mb-3 mt-6">
      <div style={{ fontSize: 15, fontWeight: 600, color: palette.textStrong }}>{title}</div>
      {hint && <div style={{ color: palette.textMuted, fontSize: 13 }}>{hint}</div>}
    </div>
  );
}

/** The users who have the role (read-only; roles are given on the Users page). */
function RoleMembers({ role }: { role: RoleDto }) {
  const { data, isPending } = useUsers({ page: 1, pageSize: 100 });
  const members = (data?.items ?? []).filter((user) => user.roles.includes(role.name));
  const more = data && data.total > data.items.length;

  if (isPending) return <div style={{ color: palette.textSubtle }}>{t('Loading…')}</div>;
  if (members.length === 0) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        style={{ margin: '8px 0' }}
        description={
          <span style={{ color: palette.textMuted }}>
            {t('Nobody has this role yet.')} <Link to="/admin/users">{t('Give it to users on the Users page')}</Link>
          </span>
        }
      />
    );
  }
  return (
    <div className="flex flex-col gap-1">
      {members.map((user) => {
        const fullName = [user.firstName, user.lastName].filter(Boolean).join(' ');
        return (
          <div key={user.id} className="flex items-center gap-3 rounded-lg px-2 py-1.5">
            <UserAvatar username={user.username} firstName={user.firstName} lastName={user.lastName} size={28} />
            <span className="min-w-0 flex-1 truncate" style={{ color: user.isActive ? palette.textStrong : palette.textSubtle }}>
              {fullName || user.username}
              {fullName && <span style={{ color: palette.textMuted, fontSize: 12.5 }}> · @{user.username}</span>}
            </span>
            {!user.isActive && <Tag bordered={false}>{t('Inactive')}</Tag>}
            {user.authSource === 'directory' && (
              <Tag bordered={false} color="blue">
                {t('Directory')}
              </Tag>
            )}
          </div>
        );
      })}
      {more && <div style={{ color: palette.textMuted, fontSize: 12.5, marginTop: 4 }}>{t('Only the first 100 users are checked; see the Users page for all.')}</div>}
    </div>
  );
}

interface RoleDrawerProps {
  open: boolean;
  /** The role to edit; null for a new role. */
  role: RoleDto | null;
  onClose: () => void;
}

function RoleDrawer({ open, role, onClose }: RoleDrawerProps) {
  const { message } = App.useApp();
  const [form] = Form.useForm<RoleFormValues>();
  const { create, update } = useRoleMutations();
  const isSystem = role?.isSystem ?? false;
  const permissions = Form.useWatch('permissions', form) ?? [];

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue(
      role
        ? { name: role.name, description: role.description ?? '', permissions: role.permissions, directoryGroups: role.directoryGroups }
        : { name: '', description: '', permissions: [], directoryGroups: [] },
    );
  }, [open, role, form]);

  const save = async (values: RoleFormValues) => {
    const description = values.description?.trim() || null;
    const directoryGroups = values.directoryGroups.map((group) => group.trim()).filter(Boolean);
    try {
      if (!role) {
        await create.mutateAsync({ name: values.name.trim(), description, permissions: values.permissions, directoryGroups });
        message.success(t('{name} created', { name: values.name.trim() }));
      } else if (isSystem) {
        await update.mutateAsync({ id: role.id, request: { description, directoryGroups } });
        message.success(t('{name} saved', { name: role.name }));
      } else {
        await update.mutateAsync({ id: role.id, request: { name: values.name.trim(), description, permissions: values.permissions, directoryGroups } });
        message.success(t('{name} saved', { name: values.name.trim() }));
      }
      onClose();
    } catch (error) {
      const apiError = toApiError(error);
      const nameIssue = apiError?.issues?.find((issue) => issue.path === 'name');
      if (nameIssue) form.setFields([{ name: 'name', errors: [t(nameIssue.message)] }]);
      // A duplicate name (409) belongs on the Name field, not in a toast.
      else if (apiError?.statusCode === 409 && /already exists/i.test(apiError.message)) form.setFields([{ name: 'name', errors: [t("A role named '{name}' already exists", { name: values.name.trim() })] }]);
      else message.error(getErrorMessage(error));
    }
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      width={640}
      destroyOnHidden
      title={role ? t('Edit role: {name}', { name: role.name }) : t('New role')}
      extra={
        <div className="flex gap-2">
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button type="primary" loading={create.isPending || update.isPending} onClick={() => form.submit()}>
            {role ? t('Save') : t('Create')}
          </Button>
        </div>
      }
    >
      <Form form={form} layout="vertical" onFinish={(values) => void save(values)} requiredMark={false}>
        <Form.Item
          name="name"
          label={t('Name')}
          extra={isSystem ? t('The Admin role cannot be renamed.') : undefined}
          rules={[
            { required: true, whitespace: true, message: t('Enter a name') },
            { max: 50, message: t('At most 50 characters') },
          ]}
        >
          <Input disabled={isSystem} maxLength={50} placeholder={t('e.g. Finance operator')} autoFocus={!role} />
        </Form.Item>
        <Form.Item name="description" label={t('Description')}>
          <Input.TextArea rows={2} maxLength={255} showCount placeholder={t('What people with this role do')} />
        </Form.Item>

        <SectionTitle
          title={t('Permissions')}
          hint={
            isSystem
              ? undefined
              : permissions.length === 0
                ? t('No permissions: people with only this role see the dashboard and their Inbox.')
                : t('{count} of {total} permissions. Everyone signed in also sees the dashboard and their Inbox.', { count: permissions.length, total: PERMISSIONS.length })
          }
        />
        {isSystem && (
          <Alert
            type="info"
            showIcon
            icon={<LockOutlined />}
            className="mb-3"
            message={t('All permissions — cannot be changed')}
            description={t('The Admin role always has every permission, including those added in later versions. At least one active user keeps it.')}
          />
        )}
        <Form.Item name="permissions" noStyle>
          <PermissionChecklist locked={isSystem} />
        </Form.Item>

        <SectionTitle title={t('Directory groups')} hint={t('Directory (LDAP) users in any of these groups get this role at every sign-in. Enter group names (CN) or full DNs; * gives it to every directory user.')} />
        <Form.Item name="directoryGroups">
          <Select
            mode="tags"
            open={false}
            suffixIcon={null}
            tokenSeparators={[';', '\n']}
            placeholder={t('Type a group name and press Enter')}
            aria-label={t('Directory groups')}
          />
        </Form.Item>

        {role && (
          <>
            <SectionTitle title={t('Users with this role')} hint={t('Give roles to users on the Users page.')} />
            <RoleMembers role={role} />
          </>
        )}
      </Form>
    </Drawer>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────

function PermissionSummary({ role }: { role: RoleDto }) {
  if (role.isSystem) {
    return (
      <Tag bordered={false} color="red" icon={<CheckCircleFilled />}>
        {t('All permissions')}
      </Tag>
    );
  }
  if (role.permissions.length === 0) return <span style={{ color: palette.textSubtle }}>{t('None (dashboard and Inbox only)')}</span>;
  const labels = permissionLabels(role.permissions);
  return (
    <Tooltip
      title={
        <ul style={{ margin: 0, paddingInlineStart: 16 }}>
          {labels.map((label) => (
            <li key={label}>{label}</li>
          ))}
        </ul>
      }
    >
      <span className="inline-flex items-center gap-2" style={{ cursor: 'default' }}>
        <span style={{ color: palette.textStrong, fontWeight: 500 }}>{t('{count} of {total}', { count: role.permissions.length, total: PERMISSIONS.length })}</span>
        <span className="hidden truncate md:inline" style={{ color: palette.textMuted, fontSize: 12.5, maxWidth: 260 }}>
          {labels.slice(0, 2).join(', ')}
          {labels.length > 2 ? ` +${labels.length - 2}` : ''}
        </span>
      </span>
    </Tooltip>
  );
}

export default function RolesPage() {
  const { message, modal } = App.useApp();
  const { data: roles = [], isPending } = useRoles();
  const { remove } = useRoleMutations();
  const [editing, setEditing] = useState<{ open: boolean; role: RoleDto | null }>({ open: false, role: null });

  // Admin first, then by name.
  const sorted = useMemo(() => [...roles].sort((a, b) => Number(b.isSystem) - Number(a.isSystem) || a.name.localeCompare(b.name)), [roles]);

  const confirmDelete = (role: RoleDto) =>
    modal.confirm({
      title: t('Delete the {name} role?', { name: role.name }),
      content: t('Nobody has this role now. Vault access given to it ends, and human tasks assigned to it can no longer be completed through it.'),
      okText: t('Delete'),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await remove.mutateAsync(role.id);
          message.success(t('{name} deleted', { name: role.name }));
        } catch (error) {
          message.error(getErrorMessage(error));
        }
      },
    });

  const deleteBlocker = (role: RoleDto) =>
    role.isSystem
      ? t('The Admin role cannot be deleted')
      : role.userCount > 0
        ? role.userCount === 1
          ? t('1 user has this role; remove it from them first')
          : t('{count} users have this role; remove it from them first', { count: role.userCount })
        : undefined;

  const columns: TableProps<RoleDto>['columns'] = [
    {
      title: t('Role'),
      key: 'role',
      render: (_, role) => (
        <div className="leading-tight">
          <div className="flex items-center gap-2">
            <RoleBadge role={role.name} />
            {role.isSystem && (
              <Tooltip title={t('Built in: cannot be renamed, changed or deleted')}>
                <LockOutlined style={{ color: palette.textSubtle, fontSize: 12 }} aria-label={t('Built in')} />
              </Tooltip>
            )}
          </div>
          <div style={{ marginTop: 4, color: role.description ? palette.textMuted : palette.textSubtle, fontSize: 12.5 }}>{role.description || t('No description')}</div>
        </div>
      ),
    },
    { title: t('Permissions'), key: 'permissions', render: (_, role) => <PermissionSummary role={role} /> },
    {
      title: t('Directory groups'),
      dataIndex: 'directoryGroups',
      responsive: ['lg'],
      render: (groups: string[]) =>
        groups.length === 0 ? (
          <span style={{ color: palette.textSubtle }}>–</span>
        ) : (
          <span className="inline-flex flex-wrap gap-1">
            {groups.slice(0, 2).map((group) => (
              <Tag key={group} bordered={false} style={{ maxWidth: 180 }} className="truncate">
                {group === '*' ? t('Everyone (*)') : group}
              </Tag>
            ))}
            {groups.length > 2 && (
              <Tooltip title={groups.slice(2).join(', ')}>
                <Tag bordered={false}>+{groups.length - 2}</Tag>
              </Tooltip>
            )}
          </span>
        ),
    },
    {
      title: t('Users'),
      dataIndex: 'userCount',
      width: 90,
      align: 'right',
      render: (count: number) => <span style={{ color: count > 0 ? palette.textStrong : palette.textSubtle }}>{count}</span>,
    },
    {
      key: 'actions',
      width: 96,
      align: 'right',
      render: (_, role) => {
        const blocker = deleteBlocker(role);
        return (
          <div className="flex justify-end gap-1">
            <Tooltip title={t('Edit')}>
              <Button type="text" icon={<EditOutlined />} onClick={() => setEditing({ open: true, role })} aria-label={t('Edit {name}', { name: role.name })} />
            </Tooltip>
            <Tooltip title={blocker ?? t('Delete')}>
              <Button type="text" danger icon={<DeleteOutlined />} disabled={blocker !== undefined} onClick={() => confirmDelete(role)} aria-label={t('Delete {name}', { name: role.name })} />
            </Tooltip>
          </div>
        );
      },
    },
  ];

  return (
    <div>
      <PageHeader
        title={t('Roles & permissions')}
        description={t('A role is a set of permissions. A user may have several roles and may do what any of them allows; everyone signed in sees the dashboard and their Inbox.')}
        actions={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing({ open: true, role: null })}>
            {t('New role')}
          </Button>
        }
      />
      <Card styles={{ body: { padding: 0 } }}>
        <Table<RoleDto>
          rowKey="id"
          columns={columns}
          dataSource={sorted}
          loading={isPending}
          pagination={false}
          onRow={(role) => ({ onDoubleClick: () => setEditing({ open: true, role }) })}
          locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('No roles yet')} /> }}
        />
      </Card>
      <RoleDrawer open={editing.open} role={editing.role} onClose={() => setEditing({ open: false, role: null })} />
    </div>
  );
}
