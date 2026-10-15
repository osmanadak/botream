import { useState, type ReactNode } from 'react';
import { Alert, App, Button, Card, Descriptions, Empty, Modal, Progress, Result, Skeleton, Table, Tag, Typography, Upload } from 'antd';
import { DesktopOutlined, EditOutlined, KeyOutlined, SafetyCertificateOutlined, TeamOutlined, UploadOutlined } from '@ant-design/icons';
import { LICENSE_FILE_MAX_LENGTH, type LicenseData, type LicenseDto, type LicenseStatus, type LicenseUsage } from '@task1/shared';
import { PageHeader } from '@/components/Common/PageHeader';
import { daysLeftText } from '@/components/License/LicenseBanner';
import { formatLicenseDate, useIsAdminRole, useLicenseInfo, useLicenseMutations } from '@/hooks/useLicense';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { formatDateTime } from '@/utils/format';

const STATUS_VIEW: Record<LicenseStatus, { label: string; color: string }> = {
  valid: { label: t('Valid'), color: 'success' },
  expiringSoon: { label: t('Expires soon'), color: 'warning' },
  expired: { label: t('Expired'), color: 'error' },
  trial: { label: t('Trial'), color: 'processing' },
  trialExpired: { label: t('Trial expired'), color: 'error' },
  none: { label: t('No license'), color: 'default' },
};

interface SeatView {
  key: keyof LicenseUsage;
  label: string;
  description: string;
  icon: ReactNode;
}

const SEATS: SeatView[] = [
  { key: 'administrators', label: t('Administrators'), description: t('Active users with the Manage users and roles permission'), icon: <TeamOutlined /> },
  { key: 'botCreators', label: t('Bot Creators'), description: t('Active users with the Edit tasks permission; members of the Admin role are not counted'), icon: <EditOutlined /> },
  { key: 'runners', label: t('Runners'), description: t('Approved unattended robot agents; workstation agents are not counted'), icon: <DesktopOutlined /> },
];

/** What is in use beyond a license's counts (in use keeps working; only additions are refused). */
function overuse(license: Pick<LicenseData, keyof LicenseUsage>, usage: LicenseUsage): string[] {
  return SEATS.filter((seat) => usage[seat.key] > license[seat.key]).map((seat) =>
    t('{label}: {used} in use, the license allows {allowed}. They keep working, but no more can be added.', { label: seat.label, used: usage[seat.key], allowed: license[seat.key] }),
  );
}

function daysUntil(date: string): number {
  return Math.ceil((Date.parse(`${date}T00:00:00Z`) + 86_400_000 - Date.now()) / 86_400_000) - 1;
}

function UsageRow({ seat, used, allowed }: { seat: SeatView; used: number; allowed: number | null }) {
  const over = allowed !== null && used > allowed;
  const percent = allowed === null ? 0 : allowed === 0 ? (used > 0 ? 100 : 0) : Math.min(100, Math.round((used / allowed) * 100));
  return (
    <div className="py-3" style={{ borderTop: `1px solid ${palette.border}` }}>
      <div className="flex items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg" style={{ background: palette.primarySoft, color: palette.primary }}>
            {seat.icon}
          </span>
          <div className="min-w-0">
            <div style={{ fontWeight: 600, color: palette.textStrong }}>{seat.label}</div>
            <div style={{ color: palette.textMuted, fontSize: 12 }}>{seat.description}</div>
          </div>
        </div>
        <span style={{ fontWeight: 600, color: over ? palette.danger : palette.textStrong, whiteSpace: 'nowrap' }}>
          {allowed === null ? t('{used} (no limit during the trial)', { used }) : t('{used} of {allowed}', { used, allowed })}
        </span>
      </div>
      {allowed !== null && <Progress percent={percent} showInfo={false} status={over ? 'exception' : percent >= 100 ? 'active' : 'normal'} size="small" className="mb-0 mt-2" />}
    </div>
  );
}

function LicenseSummary({ license }: { license: LicenseData }) {
  const left = daysUntil(license.expiresAt);
  return (
    <Descriptions size="small" column={1} bordered>
      <Descriptions.Item label={t('Customer')}>{license.customer}</Descriptions.Item>
      <Descriptions.Item label={t('Server key')}>
        <span style={{ fontFamily: 'Consolas, monospace', fontSize: 12 }}>{license.serverKey}</span>
      </Descriptions.Item>
      <Descriptions.Item label={t('License id')}>
        <span style={{ fontFamily: 'Consolas, monospace', fontSize: 12 }}>{license.licenseId}</span>
      </Descriptions.Item>
      <Descriptions.Item label={t('Issued')}>{formatDateTime(license.issuedAt)}</Descriptions.Item>
      <Descriptions.Item label={t('Expires')}>
        {formatLicenseDate(license.expiresAt)} ({daysLeftText(left)})
      </Descriptions.Item>
      <Descriptions.Item label={t('Administrators')}>{license.administrators}</Descriptions.Item>
      <Descriptions.Item label={t('Bot Creators')}>{license.botCreators}</Descriptions.Item>
      <Descriptions.Item label={t('Runners')}>{license.runners}</Descriptions.Item>
      {license.notes && <Descriptions.Item label={t('Notes')}>{license.notes}</Descriptions.Item>}
    </Descriptions>
  );
}

/** Administration → Licenses: the license in force, seats in use, uploading a new .lic file and the history. Admin role only. */
export default function LicensesPage() {
  const isAdmin = useIsAdminRole();
  const { data: info, isPending } = useLicenseInfo();
  const { check, upload } = useLicenseMutations();
  const { message, modal } = App.useApp();
  const [pending, setPending] = useState<{ content: string; fileName: string; license: LicenseData } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  if (!isAdmin) {
    return <Result status="403" title={t('Access denied')} subTitle={t('Only members of the Admin role can see and upload the license.')} />;
  }

  const chooseFile = async (file: File) => {
    setFileError(null);
    if (file.size > LICENSE_FILE_MAX_LENGTH) {
      setFileError(t('This is not a Botream license file (too large). Choose the .lic file you received.'));
      return;
    }
    try {
      const content = await file.text();
      const result = await check.mutateAsync(content);
      setPending({ content, fileName: file.name, license: result.license });
    } catch (error) {
      setFileError(getErrorMessage(error, t('The license file could not be read')));
    }
  };

  const install = async () => {
    if (!pending) return;
    try {
      const result = await upload.mutateAsync(pending.content);
      setPending(null);
      if (result.warnings.length > 0) {
        modal.warning({ title: t('License installed'), content: overuse(pending.license, result.info.usage).map((text) => <p key={text}>{text}</p>) });
      } else {
        message.success(t('License installed for {customer}', { customer: pending.license.customer }));
      }
    } catch (error) {
      setFileError(getErrorMessage(error, t('The license could not be installed')));
      setPending(null);
    }
  };

  const current = info?.license ?? null;
  const warnings = info && current ? overuse(current, info.usage) : [];
  const pendingWarnings = pending && info ? overuse(pending.license, info.usage) : [];
  const browse = (
    <Upload
      accept=".lic"
      showUploadList={false}
      beforeUpload={(file) => {
        void chooseFile(file);
        return false;
      }}
    >
      <Button type="primary" icon={<UploadOutlined />} loading={check.isPending}>
        {t('Browse…')}
      </Button>
    </Upload>
  );

  const columns = [
    { title: t('Customer'), dataIndex: 'customer', key: 'customer' },
    {
      title: t('Expires'),
      key: 'expiresAt',
      render: (_: unknown, row: LicenseDto) => (
        <span className="flex items-center gap-2">
          {formatLicenseDate(row.expiresAt)}
          {row.id === current?.id && <Tag color="green">{t('In force')}</Tag>}
        </span>
      ),
    },
    { title: t('Administrators'), dataIndex: 'administrators', key: 'administrators', align: 'right' as const },
    { title: t('Bot Creators'), dataIndex: 'botCreators', key: 'botCreators', align: 'right' as const },
    { title: t('Runners'), dataIndex: 'runners', key: 'runners', align: 'right' as const },
    { title: t('Issued'), key: 'issuedAt', render: (_: unknown, row: LicenseDto) => formatDateTime(row.issuedAt) },
    { title: t('Uploaded'), key: 'uploadedAt', render: (_: unknown, row: LicenseDto) => `${formatDateTime(row.uploadedAt)}${row.uploadedBy ? ` · ${row.uploadedBy}` : ''}` },
    {
      title: t('License id'),
      key: 'licenseId',
      render: (_: unknown, row: LicenseDto) => <span style={{ fontFamily: 'Consolas, monospace', fontSize: 12 }}>{row.licenseId}</span>,
    },
  ];

  return (
    <div>
      <PageHeader
        title={t('Licenses')}
        description={t('The Botream license of this server: how many Administrators, Bot Creators and Runners it allows, and until when.')}
        actions={browse}
      />
      {fileError && <Alert className="mb-4" type="error" showIcon closable onClose={() => setFileError(null)} message={t('The license was not installed')} description={fileError} />}
      {isPending || !info ? (
        <Card>
          <Skeleton active />
        </Card>
      ) : (
        <>
          <Card className="mb-4" size="small">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="flex items-center gap-2" style={{ fontWeight: 600, color: palette.textStrong }}>
                <KeyOutlined /> {t('Server key')}
              </span>
              <Typography.Text copyable={{ tooltips: [t('Copy'), t('Copied')] }} data-testid="server-key" style={{ fontFamily: 'Consolas, monospace', fontSize: 15, fontWeight: 600 }}>
                {info.serverKey}
              </Typography.Text>
            </div>
            <div style={{ color: palette.textMuted, fontSize: 13, marginTop: 4 }}>
              {t('Send this key when you ask for a license: the license file is made for this server and does not work on another one.')}
            </div>
          </Card>
          {warnings.length > 0 && (
            <Alert className="mb-4" type="warning" showIcon message={t('More in use than the license allows')} description={warnings.map((text) => <div key={text}>{text}</div>)} />
          )}
          <div className="mb-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Card
              title={
                <span className="flex items-center gap-2">
                  <SafetyCertificateOutlined />
                  {current ? current.customer : t('Trial')}
                </span>
              }
              extra={<Tag color={STATUS_VIEW[info.status].color}>{STATUS_VIEW[info.status].label}</Tag>}
            >
              {current ? (
                <Descriptions size="small" column={1}>
                  <Descriptions.Item label={t('License id')}>
                    <span style={{ fontFamily: 'Consolas, monospace', fontSize: 12 }}>{current.licenseId}</span>
                  </Descriptions.Item>
                  <Descriptions.Item label={t('Issued')}>{formatDateTime(current.issuedAt)}</Descriptions.Item>
                  <Descriptions.Item label={t('Expires')}>
                    <span style={{ color: info.status === 'expired' ? palette.danger : info.status === 'expiringSoon' ? palette.warning : undefined, fontWeight: 600 }}>
                      {formatLicenseDate(current.expiresAt)}
                    </span>
                    <span style={{ color: palette.textMuted, marginLeft: 8 }}>
                      {info.status === 'expired' ? t('expired') : daysLeftText(info.daysLeft)}
                    </span>
                  </Descriptions.Item>
                  <Descriptions.Item label={t('Uploaded')}>
                    {formatDateTime(current.uploadedAt)}
                    {current.uploadedBy ? ` · ${current.uploadedBy}` : ''}
                  </Descriptions.Item>
                  {current.notes && <Descriptions.Item label={t('Notes')}>{current.notes}</Descriptions.Item>}
                </Descriptions>
              ) : (
                <div>
                  <p style={{ marginTop: 0, color: palette.text }}>
                    {info.status === 'trialExpired'
                      ? t('The 30-day trial ended on {date}. Tasks cannot run until a license is installed.', { date: formatLicenseDate(info.expiresAt) })
                      : t('No license is installed: Botream runs as a 30-day trial until {date} ({left}), with no limits on users and agents.', {
                          date: formatLicenseDate(info.expiresAt),
                          left: daysLeftText(info.daysLeft),
                        })}
                  </p>
                  {info.trialStartedAt && (
                    <p style={{ marginBottom: 0, color: palette.textMuted, fontSize: 13 }}>{t('Trial started {date}', { date: formatDateTime(info.trialStartedAt) })}</p>
                  )}
                  <p style={{ marginBottom: 0, color: palette.textMuted, fontSize: 13 }}>{t('Choose Browse… to upload the .lic file you received.')}</p>
                </div>
              )}
            </Card>
            <Card title={t('Usage')}>
              <div style={{ marginTop: -12 }}>
                {SEATS.map((seat) => (
                  <UsageRow key={seat.key} seat={seat} used={info.usage[seat.key]} allowed={current ? current[seat.key] : null} />
                ))}
              </div>
            </Card>
          </div>
          <Card title={t('Uploaded licenses')}>
            {info.history.length === 0 ? (
              <Empty description={t('No license has been uploaded yet')} />
            ) : (
              <Table<LicenseDto> rowKey="id" size="small" columns={columns} dataSource={info.history} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: true }} />
            )}
          </Card>
        </>
      )}

      <Modal
        open={pending !== null}
        title={t('Install this license?')}
        okText={t('Install license')}
        onOk={() => void install()}
        okButtonProps={{ loading: upload.isPending }}
        onCancel={() => setPending(null)}
        destroyOnHidden
        width={560}
      >
        {pending && (
          <>
            <p style={{ color: palette.textMuted }}>{t('The signature of {file} is valid. Installing it replaces the license in force.', { file: pending.fileName })}</p>
            <LicenseSummary license={pending.license} />
            {pendingWarnings.length > 0 && (
              <Alert className="mt-4" type="warning" showIcon message={t('This license allows less than is in use')} description={pendingWarnings.map((text) => <div key={text}>{text}</div>)} />
            )}
          </>
        )}
      </Modal>
    </div>
  );
}
