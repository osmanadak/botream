import { Fragment, useState } from 'react';
import { App, Button, Card, Input, Modal, Skeleton, Tooltip } from 'antd';
import { CheckOutlined, EditOutlined, MinusOutlined } from '@ant-design/icons';
import { ROLE_CAPABILITIES, type RoleDto } from '@task1/shared';
import { PageHeader } from '@/components/Common/PageHeader';
import { ROLE_STYLES, RoleBadge } from '@/components/Users/RoleBadge';
import { useRoleMutations } from '@/hooks/useAdmin';
import { useRoles } from '@/hooks/useUsers';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { t } from '@/i18n';

function DescriptionModal({ role, onClose }: { role: RoleDto | null; onClose: () => void }) {
  const { message } = App.useApp();
  const { update } = useRoleMutations();
  const [description, setDescription] = useState('');

  return (
    <Modal
      title={role ? t('Describe the {role} role', { role: role.name }) : ''}
      open={role !== null}
      onCancel={onClose}
      afterOpenChange={(open) => open && setDescription(role?.description ?? '')}
      okText={t('Save')}
      okButtonProps={{ loading: update.isPending }}
      onOk={async () => {
        if (!role) return;
        try {
          await update.mutateAsync({ id: role.id, description: description.trim() || null });
          message.success(t('Description saved'));
          onClose();
        } catch (error) {
          message.error(getErrorMessage(error));
        }
      }}
    >
      <Input.TextArea value={description} onChange={(event) => setDescription(event.target.value)} maxLength={255} showCount rows={3} autoFocus />
    </Modal>
  );
}

export default function RolesPage() {
  const { data: roles, isPending } = useRoles();
  const [editing, setEditing] = useState<RoleDto | null>(null);
  const areas = [...new Set(ROLE_CAPABILITIES.map((entry) => entry.area))];

  return (
    <div>
      <PageHeader title={t('Roles & permissions')} description={t('Every user has one role. Roles are built in; assign them on the Users page.')} />
      {isPending || !roles ? (
        <Card>
          <Skeleton active />
        </Card>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {roles.map((role) => (
              <Card key={role.id} styles={{ body: { padding: 18 } }}>
                <div className="flex items-start justify-between">
                  <RoleBadge role={role.name} />
                  <Tooltip title={t('Edit description')}>
                    <Button type="text" size="small" icon={<EditOutlined />} onClick={() => setEditing(role)} aria-label={t('Edit {name}', { name: role.name })} />
                  </Tooltip>
                </div>
                <div style={{ marginTop: 10, fontSize: 22, fontWeight: 650, color: palette.textStrong }}>
                  {role.userCount} <span style={{ fontSize: 13, fontWeight: 400, color: palette.textMuted }}>{role.userCount === 1 ? t('active user') : t('active users')}</span>
                </div>
                <div style={{ marginTop: 4, minHeight: 20, color: role.description ? palette.textMuted : palette.textSubtle, fontSize: 13 }}>
                  {role.description ?? t('No description')}
                </div>
              </Card>
            ))}
          </div>

          <Card title={t('What each role can do')} styles={{ body: { padding: 0 } }}>
            <div className="overflow-x-auto">
              <table className="w-full" style={{ borderCollapse: 'collapse', fontSize: 14 }}>
                <thead>
                  <tr style={{ background: '#fafbfc', color: palette.textMuted }}>
                    <th className="px-5 py-3 text-left" style={{ fontWeight: 500 }}>
                      {t('Capability')}
                    </th>
                    {roles.map((role) => (
                      <th key={role.id} className="w-32 px-3 py-3 text-center" style={{ fontWeight: 500 }}>
                        {role.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {areas.map((area) => (
                    <Fragment key={area}>
                      <tr>
                        <td colSpan={roles.length + 1} className="px-5 pb-1 pt-4" style={{ fontSize: 11, fontWeight: 600, letterSpacing: 0.4, color: palette.textSubtle, textTransform: 'uppercase' }}>
                          {t(area)}
                        </td>
                      </tr>
                      {ROLE_CAPABILITIES.filter((entry) => entry.area === area).map((entry) => (
                        <tr key={entry.capability} style={{ borderTop: `1px solid ${palette.border}` }}>
                          <td className="px-5 py-2.5" style={{ color: palette.text }}>
                            {t(entry.capability)}
                          </td>
                          {roles.map((role) => (
                            <td key={role.id} className="px-3 py-2.5 text-center">
                              {entry.roles.includes(role.name) ? (
                                <CheckOutlined style={{ color: ROLE_STYLES[role.name].color }} aria-label={t('Allowed')} />
                              ) : (
                                <MinusOutlined style={{ color: '#d0d5dd' }} aria-label={t('Not allowed')} />
                              )}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
      <DescriptionModal role={editing} onClose={() => setEditing(null)} />
    </div>
  );
}
