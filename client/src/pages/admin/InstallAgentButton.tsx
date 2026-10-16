import { useState } from 'react';
import { Alert, App, Button, Modal, Segmented, Tooltip, Typography, Upload } from 'antd';
import { CloudDownloadOutlined, DownloadOutlined, KeyOutlined, UploadOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { adminService } from '@/services/adminService';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { t } from '@/i18n';

const CODE_STYLE = { background: '#f8f9fb', fontFamily: "'Cascadia Code', Consolas, monospace", wordBreak: 'break-all' } as const;

/** The agent installer this server offers (also the version installed agents update to). */
export function useAgentInstaller(enabled = true) {
  return useQuery({ queryKey: ['admin', 'agent-installer'], queryFn: () => adminService.agentInstaller(), enabled, staleTime: 60_000 });
}

/** Whether x.y.z version `a` is older than `b`. */
export function isOlderVersion(a: string, b: string): boolean {
  const parse = (version: string) => version.split(/[.+-]/).slice(0, 3).map((part) => Number.parseInt(part, 10) || 0);
  const [x, y] = [parse(a), parse(b)];
  for (let i = 0; i < 3; i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0);
  }
  return false;
}

function formatSize(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(0)} MB`;
}

function isLoopback(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

function Section({ number, title, children }: { number: number; title: string; children: React.ReactNode }) {
  return (
    <section className="flex gap-3">
      <div
        className="flex shrink-0 items-center justify-center rounded-full"
        style={{ width: 24, height: 24, background: palette.primary, color: '#fff', fontSize: 12, fontWeight: 600 }}
      >
        {number}
      </div>
      <div className="min-w-0 flex-1">
        <div style={{ fontWeight: 600, marginBottom: 6 }}>{title}</div>
        {children}
      </div>
    </section>
  );
}

/**
 * Everything needed to add a machine: the agent installer from this server, the values its wizard
 * asks for, and the silent command for software deployment tools. The token is only fetched
 * (and audited) when the administrator asks to see it.
 */
export function InstallAgentButton() {
  const { message } = App.useApp();
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [loadingToken, setLoadingToken] = useState(false);
  const [mode, setMode] = useState<'workstation' | 'robot'>('workstation');
  const [uploading, setUploading] = useState(false);
  const queryClient = useQueryClient();
  const installer = useAgentInstaller(open);

  const serverUrl = window.location.origin;
  const fileName = installer.data?.fileName ?? 'Botream-Agent.msi';
  const shownToken = token ?? '<token>';
  const command =
    `msiexec /i ${fileName} /qn SERVER=${serverUrl} TOKEN=${shownToken}` +
    (mode === 'robot' ? ' MODE=robot ROBOTUSER=.\\robot ROBOTPASSWORD=<password>' : '');

  const showToken = async () => {
    setLoadingToken(true);
    try {
      setToken(await adminService.agentRegistrationToken());
    } catch (error) {
      message.error(getErrorMessage(error, t('The token could not be loaded')));
    } finally {
      setLoadingToken(false);
    }
  };

  const close = () => {
    setOpen(false);
    setToken(undefined);
  };

  return (
    <>
      <Button type="primary" icon={<CloudDownloadOutlined />} onClick={() => setOpen(true)}>
        {t('Install an agent')}
      </Button>
      <Modal open={open} title={t('Install an agent')} footer={null} onCancel={close} width={660} destroyOnHidden>
        <div className="flex flex-col gap-5 pt-2">
          <p style={{ color: palette.textMuted, margin: 0 }}>
            {t(
              'The agent runs tasks on a Windows machine. It installs as a service that starts with Windows, and connects to this server. Installed agents update themselves to the installer offered here (Settings → Agents).',
            )}
          </p>

          <Section number={1} title={t('Download the installer')}>
            <div className="flex flex-wrap items-center gap-2">
              {installer.data ? (
                <Button icon={<DownloadOutlined />} href={installer.data.url} download={installer.data.fileName}>
                  {installer.data.fileName} ({formatSize(installer.data.sizeBytes)})
                </Button>
              ) : (
                <Typography.Text type="secondary">
                  {installer.isLoading
                    ? t('Looking for the installer…')
                    : t('This server has no agent installer to offer. Build it with {script}; the server installer then includes it.', {
                        script: 'installer\\build-agent.ps1',
                      })}
                </Typography.Text>
              )}
              <Upload
                accept=".msi,.sig"
                multiple
                showUploadList={false}
                // The MSI and its signature are chosen together; the upload starts once for both.
                beforeUpload={(file, chosen) => {
                  if (file !== chosen[0]) return false;
                  const msi = chosen.find((candidate) => candidate.name.toLowerCase().endsWith('.msi'));
                  const sig = msi && chosen.find((candidate) => candidate.name.toLowerCase() === `${msi.name.toLowerCase()}.sig`);
                  if (!msi || !sig) {
                    message.error(t('Choose the installer together with its signature: {file} and {file}.sig from the same build', { file: msi?.name ?? 'Botream-Agent-x.y.z.msi' }));
                    return false;
                  }
                  setUploading(true);
                  void sig
                    .text()
                    .then((signature) => adminService.uploadAgentInstaller(msi, signature))
                    .then(
                      (uploaded) => {
                        setUploading(false);
                        void queryClient.invalidateQueries({ queryKey: ['admin', 'agent-installer'] });
                        message.success(
                          uploaded
                            ? t('{file} is now offered; agents with auto-update install it when idle', { file: uploaded.fileName })
                            : t('Uploaded'),
                        );
                      },
                      (error: unknown) => {
                        setUploading(false);
                        message.error(getErrorMessage(error, t('The installer could not be uploaded')));
                      },
                    );
                  return false;
                }}
              >
                <Tooltip
                  title={t('Upload a newer {file} together with its {signature}: installed agents update themselves to it (Settings → Agents → auto-update)', {
                    file: 'Botream-Agent-x.y.z.msi',
                    signature: '.sig',
                  })}
                >
                  <Button icon={<UploadOutlined />} loading={uploading}>
                    {t('Upload a newer version')}
                  </Button>
                </Tooltip>
              </Upload>
            </div>
          </Section>

          <Section number={2} title={t('Run it on the machine and enter')}>
            <div className="flex flex-col gap-2">
              <div>
                <Typography.Text type="secondary">{t('Server address')}</Typography.Text>
                <Typography.Paragraph copyable={{ text: serverUrl }} className="rounded-lg px-3 py-1" style={{ ...CODE_STYLE, marginBottom: 0 }}>
                  {serverUrl}
                </Typography.Paragraph>
                {isLoopback(window.location.hostname) && (
                  <Alert
                    className="mt-2"
                    type="warning"
                    showIcon
                    message={t("Other machines cannot reach “localhost”: use this server's name or IP address instead, with the same port.")}
                  />
                )}
              </div>
              <div>
                <Typography.Text type="secondary">{t('Registration token')}</Typography.Text>
                {token === undefined ? (
                  <div>
                    <Button size="small" icon={<KeyOutlined />} loading={loadingToken} onClick={() => void showToken()}>
                      {t('Show token')}
                    </Button>
                  </div>
                ) : token ? (
                  <Typography.Paragraph copyable={{ text: token }} className="rounded-lg px-3 py-1" style={{ ...CODE_STYLE, marginBottom: 0 }}>
                    {token}
                  </Typography.Paragraph>
                ) : (
                  <Typography.Paragraph type="danger" style={{ marginBottom: 0 }}>
                    {t('No token is configured on the server, so agents cannot connect.')}
                  </Typography.Paragraph>
                )}
              </div>
              <Typography.Text type="secondary">
                {t(
                  'The wizard also asks for the agent name and whether the machine is a workstation (the agent runs while someone is signed in) or an unattended robot (Windows signs in automatically with the account you enter).',
                )}
              </Typography.Text>
            </div>
          </Section>

          <Section number={3} title={t('Or install silently (software deployment)')}>
            <Segmented
              size="small"
              className="mb-2"
              value={mode}
              onChange={(value) => setMode(value as 'workstation' | 'robot')}
              options={[
                { label: t('Workstation'), value: 'workstation' },
                { label: t('Unattended robot'), value: 'robot' },
              ]}
            />
            <Typography.Paragraph copyable={{ text: command }} className="rounded-lg px-3 py-2" style={{ ...CODE_STYLE, marginBottom: 4 }}>
              {command}
            </Typography.Paragraph>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {t('Run it from an elevated prompt. Optional: {name} (default: the computer name), {extension} to skip the browser extension.', {
                name: 'AGENTNAME=…',
                extension: 'EXTENSION=0',
              })}
            </Typography.Text>
          </Section>
        </div>
      </Modal>
    </>
  );
}
