import { useEffect, useState } from 'react';
import { App, Button, Card, Dropdown, Empty, Modal, Spin, Table, Tag, Tooltip, Typography, type TableProps } from 'antd';
import {
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  LockOutlined,
  MoreOutlined,
  PlusOutlined,
  SafetyCertificateOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import type { CredentialDto, VaultDto } from '@task1/shared';
import { PageHeader } from '@/components/Common/PageHeader';
import { CredentialFormModal } from '@/components/Vaults/CredentialFormModal';
import { VaultAccessDrawer } from '@/components/Vaults/VaultAccessDrawer';
import { VaultFormModal } from '@/components/Vaults/VaultFormModal';
import { useVaultCredentials, useVaultMutations, useVaults } from '@/hooks/useVaults';
import { useAuthStore } from '@/store/authStore';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { formatRelativeTime } from '@/utils/format';

function AccessTag({ vault }: { vault: VaultDto }) {
  if (vault.access.canWrite) return <Tag bordered={false} color="purple">Manage</Tag>;
  return <Tag bordered={false}>Use</Tag>;
}

/** The DSL line that reads a credential into a variable. */
function usageLine(vault: string, credential: string): string {
  const variable = credential.replace(/[^A-Za-z0-9]+(.)?/g, (_, next: string | undefined) => (next ? next.toUpperCase() : '')).replace(/^./, (first) => first.toLowerCase()) || 'credential';
  return `set --name:${/^[A-Za-z_]/.test(variable) ? variable : `cred${variable}`} --type:credential --vault:"${vault}" --credential:"${credential}"`;
}

export default function VaultsPage() {
  const { message, modal } = App.useApp();
  const isAdmin = useAuthStore((state) => state.hasRole('Admin'));
  const { data: vaults, isPending } = useVaults();
  const [selectedId, setSelectedId] = useState<number | undefined>();
  const selected = vaults?.find((vault) => vault.id === selectedId);
  const { data: credentials, isFetching: credentialsLoading } = useVaultCredentials(selected?.id);
  const { remove, removeCredential } = useVaultMutations();
  const [vaultForm, setVaultForm] = useState<{ open: boolean; vault: VaultDto | null }>({ open: false, vault: null });
  const [credentialForm, setCredentialForm] = useState<{ open: boolean; credential: CredentialDto | null }>({ open: false, credential: null });
  const [accessVault, setAccessVault] = useState<VaultDto | null>(null);

  // Keep a valid selection: the first vault by default, the next one after a delete.
  useEffect(() => {
    if (vaults && !vaults.some((vault) => vault.id === selectedId)) setSelectedId(vaults[0]?.id);
  }, [vaults, selectedId]);

  const confirmDeleteVault = (vault: VaultDto) =>
    modal.confirm({
      title: `Delete ${vault.name}?`,
      content: `Its ${vault.credentialCount} credential(s) are deleted too. Tasks that use them will fail.`,
      okText: 'Delete',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await remove.mutateAsync(vault.id);
          message.success(`${vault.name} deleted`);
        } catch (error) {
          message.error(getErrorMessage(error));
        }
      },
    });

  const confirmDeleteCredential = (credential: CredentialDto) =>
    modal.confirm({
      title: `Delete ${credential.name}?`,
      content: 'Tasks that use this credential will fail.',
      okText: 'Delete',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await removeCredential.mutateAsync(credential.id);
          message.success(`${credential.name} deleted`);
        } catch (error) {
          message.error(getErrorMessage(error));
        }
      },
    });

  const copyUsage = (credential: CredentialDto) => {
    if (!selected) return;
    void navigator.clipboard.writeText(usageLine(selected.name, credential.name));
    message.success('DSL line copied');
  };

  const columns: TableProps<CredentialDto>['columns'] = [
    {
      title: 'Name',
      dataIndex: 'name',
      render: (name: string, credential) => (
        <div className="min-w-0">
          <div style={{ fontWeight: 550, color: palette.textStrong }}>{name}</div>
          {credential.description && <div style={{ color: palette.textMuted, fontSize: 12 }}>{credential.description}</div>}
        </div>
      ),
    },
    { title: 'Username', dataIndex: 'username', render: (username: string | null) => username ?? <span style={{ color: palette.textSubtle }}>–</span> },
    {
      title: 'Password',
      key: 'password',
      width: 120,
      render: () => (
        <span style={{ color: palette.textSubtle, letterSpacing: 2 }}>
          <LockOutlined /> ••••••
        </span>
      ),
    },
    { title: 'Updated', dataIndex: 'updatedAt', width: 130, render: (value: string) => <span style={{ color: palette.textMuted }}>{formatRelativeTime(value)}</span> },
    {
      key: 'actions',
      width: 96,
      align: 'right',
      render: (_, credential) => (
        <div className="flex justify-end gap-1">
          <Tooltip title="Copy the DSL line that uses it">
            <Button type="text" icon={<CopyOutlined />} onClick={() => copyUsage(credential)} />
          </Tooltip>
          {selected?.access.canWrite && (
            <Dropdown
              trigger={['click']}
              menu={{
                items: [
                  { key: 'edit', icon: <EditOutlined />, label: 'Edit or replace password', onClick: () => setCredentialForm({ open: true, credential }) },
                  { key: 'delete', icon: <DeleteOutlined />, label: 'Delete', danger: true, onClick: () => confirmDeleteCredential(credential) },
                ],
              }}
            >
              <Button type="text" icon={<MoreOutlined />} />
            </Dropdown>
          )}
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Vaults"
        description="Credentials for your tasks. Passwords are encrypted and never shown; agents receive them only while running a task."
        actions={
          isAdmin && (
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setVaultForm({ open: true, vault: null })}>
              New vault
            </Button>
          )
        }
      />

      {isPending ? (
        <div className="flex justify-center py-16">
          <Spin />
        </div>
      ) : !vaults || vaults.length === 0 ? (
        <Card>
          <Empty
            image={<SafetyCertificateOutlined style={{ fontSize: 48, color: palette.textSubtle }} />}
            description={isAdmin ? 'No vaults yet. Create one to store credentials.' : 'No vault has been shared with you yet. Ask an admin for access.'}
          >
            {isAdmin && (
              <Button type="primary" icon={<PlusOutlined />} onClick={() => setVaultForm({ open: true, vault: null })}>
                New vault
              </Button>
            )}
          </Empty>
        </Card>
      ) : (
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
          <Card className="lg:w-72 lg:shrink-0" styles={{ body: { padding: 8 } }}>
            {vaults.map((vault) => {
              const active = vault.id === selectedId;
              return (
                <button
                  key={vault.id}
                  type="button"
                  onClick={() => setSelectedId(vault.id)}
                  className="flex w-full cursor-pointer items-start gap-3 rounded-lg border-0 px-3 py-2.5 text-left"
                  style={{ background: active ? palette.primarySoft : 'transparent' }}
                >
                  <SafetyCertificateOutlined style={{ color: active ? palette.primary : palette.textSubtle, marginTop: 3 }} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate" style={{ fontWeight: 550, color: active ? palette.primary : palette.textStrong }}>
                      {vault.name}
                    </span>
                    <span style={{ color: palette.textMuted, fontSize: 12 }}>
                      {vault.credentialCount} credential{vault.credentialCount === 1 ? '' : 's'}
                    </span>
                  </span>
                </button>
              );
            })}
          </Card>

          {selected && (
            <Card className="min-w-0 flex-1" styles={{ body: { padding: 0 } }}>
              <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-4 pb-3" style={{ borderBottom: `1px solid ${palette.border}` }}>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span style={{ fontSize: 17, fontWeight: 650, color: palette.textStrong }}>{selected.name}</span>
                    <AccessTag vault={selected} />
                  </div>
                  {selected.description && (
                    <Typography.Paragraph type="secondary" style={{ margin: '2px 0 0' }}>
                      {selected.description}
                    </Typography.Paragraph>
                  )}
                </div>
                <div className="flex gap-2">
                  {selected.access.canWrite && (
                    <Button type="primary" icon={<PlusOutlined />} onClick={() => setCredentialForm({ open: true, credential: null })}>
                      New credential
                    </Button>
                  )}
                  {isAdmin && (
                    <>
                      <Button icon={<TeamOutlined />} onClick={() => setAccessVault(selected)}>
                        Access
                      </Button>
                      <Dropdown
                        trigger={['click']}
                        menu={{
                          items: [
                            { key: 'edit', icon: <EditOutlined />, label: 'Rename or describe', onClick: () => setVaultForm({ open: true, vault: selected }) },
                            { key: 'delete', icon: <DeleteOutlined />, label: 'Delete vault', danger: true, onClick: () => confirmDeleteVault(selected) },
                          ],
                        }}
                      >
                        <Button icon={<MoreOutlined />} aria-label="More vault actions" />
                      </Dropdown>
                    </>
                  )}
                </div>
              </div>
              <Table<CredentialDto>
                rowKey="id"
                columns={columns}
                dataSource={credentials ?? []}
                loading={credentialsLoading && !credentials}
                pagination={false}
                locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No credentials in this vault" /> }}
              />
            </Card>
          )}
        </div>
      )}

      <VaultFormModal
        open={vaultForm.open}
        vault={vaultForm.vault}
        onClose={() => setVaultForm({ open: false, vault: null })}
        onSaved={(vault) => setSelectedId(vault.id)}
      />
      {selected && (
        <CredentialFormModal
          open={credentialForm.open}
          vaultId={selected.id}
          credential={credentialForm.credential}
          onClose={() => setCredentialForm({ open: false, credential: null })}
        />
      )}
      {isAdmin && <VaultAccessDrawer vault={accessVault} onClose={() => setAccessVault(null)} />}
    </div>
  );
}
