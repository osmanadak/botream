import { useEffect, useMemo, useState } from 'react';
import { App, Button, Checkbox, Drawer, Empty, Select, Spin, Tooltip } from 'antd';
import { DeleteOutlined, PlusOutlined, TeamOutlined, UserOutlined } from '@ant-design/icons';
import type { VaultDto } from '@task1/shared';
import { useRoles, useUsers } from '@/hooks/useUsers';
import { useVaultMutations, useVaultPermissions } from '@/hooks/useVaults';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { t } from '@/i18n';

interface Grant {
  key: string;
  /** "role:3" or "user:7". */
  principal?: string;
  canRead: boolean;
  canWrite: boolean;
}

let nextKey = 0;

interface VaultAccessDrawerProps {
  vault: VaultDto | null;
  onClose: () => void;
}

/** Who may use (read) or change (write) the credentials of a vault. Admins always may. */
export function VaultAccessDrawer({ vault, onClose }: VaultAccessDrawerProps) {
  const { message } = App.useApp();
  const open = vault !== null;
  const { data: permissions, isPending } = useVaultPermissions(vault?.id);
  const { data: roles = [] } = useRoles();
  const { data: users } = useUsers({ page: 1, pageSize: 100 });
  const { replacePermissions } = useVaultMutations();
  const [grants, setGrants] = useState<Grant[]>([]);

  useEffect(() => {
    if (!open || !permissions) return;
    setGrants(
      permissions.map((permission) => ({
        key: `g${nextKey++}`,
        principal: permission.roleId ? `role:${permission.roleId}` : `user:${permission.userId}`,
        canRead: permission.canRead,
        canWrite: permission.canWrite,
      })),
    );
  }, [open, permissions]);

  const taken = new Set(grants.map((grant) => grant.principal));
  const options = useMemo(
    () => [
      {
        label: t('Roles'),
        options: roles
          .filter((role) => role.name !== 'Admin')
          .map((role) => ({ value: `role:${role.id}`, label: <span><TeamOutlined /> {role.name}</span> })),
      },
      {
        label: t('Users'),
        options: (users?.items ?? [])
          .filter((user) => user.isActive && user.role !== 'Admin')
          .map((user) => ({ value: `user:${user.id}`, label: <span><UserOutlined /> {user.username}</span> })),
      },
    ],
    [roles, users],
  );

  const change = (key: string, patch: Partial<Grant>) =>
    setGrants((current) =>
      current.map((grant) => {
        if (grant.key !== key) return grant;
        const next = { ...grant, ...patch };
        // Write includes read; removing read removes write.
        if (patch.canWrite) next.canRead = true;
        if (patch.canRead === false) next.canWrite = false;
        return next;
      }),
    );

  const save = async () => {
    if (!vault) return;
    const complete = grants.filter((grant) => grant.principal && (grant.canRead || grant.canWrite));
    try {
      await replacePermissions.mutateAsync({
        id: vault.id,
        request: {
          permissions: complete.map((grant) => {
            const [kind, id] = grant.principal!.split(':');
            // Changing credentials is for admins only, so a grant never carries write access.
            return { ...(kind === 'role' ? { roleId: Number(id) } : { userId: Number(id) }), canRead: grant.canRead, canWrite: false };
          }),
        },
      });
      message.success(t('Access saved'));
      onClose();
    } catch (error) {
      message.error(getErrorMessage(error, t('Could not save the access')));
    }
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      width={520}
      title={vault ? t('Access to {name}', { name: vault.name }) : t('Access')}
      extra={
        <Button type="primary" loading={replacePermissions.isPending} onClick={() => void save()}>
          {t('Save')}
        </Button>
      }
    >
      <p style={{ color: palette.textMuted, marginTop: 0 }}>
        {t(
          'Tasks started by these roles and users may read the credentials of this vault. Admins and developers can use every vault without a grant; only admins add, change and delete credentials. Nobody can view a stored password.',
        )}
      </p>
      {isPending ? (
        <div className="flex justify-center py-8">
          <Spin />
        </div>
      ) : (
        <>
          {grants.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('Only admins and developers can use this vault')} />}
          <div className="flex flex-col gap-2">
            {grants.map((grant) => (
              <div key={grant.key} className="flex items-center gap-3 rounded-lg px-3 py-2" style={{ border: `1px solid ${palette.border}` }}>
                <Select
                  className="min-w-0 flex-1"
                  placeholder={t('Role or user')}
                  value={grant.principal}
                  onChange={(principal: string) => change(grant.key, { principal })}
                  options={options.map((group) => ({
                    ...group,
                    options: group.options.filter((option) => option.value === grant.principal || !taken.has(option.value)),
                  }))}
                  showSearch
                  optionFilterProp="value"
                />
                <Checkbox checked={grant.canRead} onChange={(event) => change(grant.key, { canRead: event.target.checked })}>
                  {t('Use')}
                </Checkbox>
                <Tooltip title={t('Remove')}>
                  <Button
                    type="text"
                    icon={<DeleteOutlined />}
                    onClick={() => setGrants((current) => current.filter((candidate) => candidate.key !== grant.key))}
                  />
                </Tooltip>
              </div>
            ))}
          </div>
          <Button
            icon={<PlusOutlined />}
            className="mt-3"
            onClick={() => setGrants((current) => [...current, { key: `g${nextKey++}`, canRead: true, canWrite: false }])}
          >
            {t('Add role or user')}
          </Button>
        </>
      )}
    </Drawer>
  );
}
