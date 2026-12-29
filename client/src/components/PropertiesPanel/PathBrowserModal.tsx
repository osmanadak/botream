import { useEffect, useState } from 'react';
import { Alert, Button, Empty, Input, Modal, Select, Spin, Tooltip } from 'antd';
import { ArrowUpOutlined, DatabaseOutlined, FileOutlined, FolderFilled, FolderOutlined, HddOutlined, ReloadOutlined } from '@ant-design/icons';
import type { DirectoryListing, FileEntry } from '@botream/shared';
import { useAgents } from '@/hooks/useExecutions';
import { getLocale, t } from '@/i18n';
import { captureService } from '@/services/captureService';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage, toApiError } from '@/utils/apiError';

interface PathBrowserModalProps {
  open: boolean;
  pathType: 'file' | 'folder';
  /** The command writes the file: a folder is chosen and the file name typed (it need not exist). */
  newFile?: boolean;
  initialPath: string | undefined;
  onPick: (path: string) => void;
  onClose: () => void;
}

/** The last part of a plain path (the file name), or nothing for variables and unfinished paths. */
function fileNameOf(path: string | undefined): string {
  const value = path?.trim() ?? '';
  if (!/^([A-Za-z]:\\|\\\\)/.test(value) || value.endsWith('\\')) return '';
  return value.slice(value.lastIndexOf('\\') + 1);
}

type State =
  | { name: 'loading' }
  | { name: 'choose-agent' }
  | { name: 'loaded'; listing: DirectoryListing }
  | { name: 'error'; message: string; offline: boolean };

/** The folder to open first: the folder of the current value, or the drives when it is empty or not a plain path. */
function startFolder(pathType: 'file' | 'folder', initialPath: string | undefined): string {
  const path = initialPath?.trim() ?? '';
  if (!/^([A-Za-z]:\\|\\\\)/.test(path) || /[$*?]/.test(path)) return '';
  if (pathType === 'folder') return path;
  const slash = path.lastIndexOf('\\');
  return slash > 2 ? path.slice(0, slash) : path.slice(0, 3);
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}

function EntryIcon({ kind }: { kind: FileEntry['kind'] }) {
  if (kind === 'drive') return <HddOutlined style={{ color: palette.textMuted }} />;
  if (kind === 'folder') return <FolderFilled style={{ color: '#f5b942' }} />;
  return <FileOutlined style={{ color: palette.textSubtle }} />;
}

/**
 * Chooses a path on the machine where the task runs (the agent), not the browser's machine:
 * browsers never reveal full local paths, and the agent's disk is what matters at run time.
 * Click selects, double-click opens a folder; the path can always be typed as well.
 */
export function PathBrowserModal({ open, pathType, newFile = false, initialPath, onPick, onClose }: PathBrowserModalProps) {
  const saving = pathType === 'file' && newFile;
  const [fileName, setFileName] = useState('');
  const { data: agents = [] } = useAgents(open);
  const online = agents.filter((agent) => agent.status !== 'Offline');
  const [agentId, setAgentId] = useState<number | undefined>();
  const [folder, setFolder] = useState('');
  const [folderInput, setFolderInput] = useState('');
  const [path, setPath] = useState('');
  const [state, setState] = useState<State>({ name: 'loading' });
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!open) return;
    const start = startFolder(pathType, initialPath);
    setPath(initialPath ?? '');
    setFileName(fileNameOf(initialPath));
    setFolder(start);
    setFolderInput(start);
  }, [open, pathType, initialPath]);

  // Saving: the path is the folder being shown plus the typed file name.
  const shownFolder = state.name === 'loaded' ? state.listing.path : undefined;
  useEffect(() => {
    if (!saving || !shownFolder || fileName.trim() === '') return;
    setPath(`${shownFolder.replace(/\\$/, '')}\\${fileName.trim()}`);
  }, [saving, shownFolder, fileName]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setState({ name: 'loading' });
    captureService.listFiles(agentId, folder, pathType).then(
      (listing) => {
        if (!active) return;
        setState({ name: 'loaded', listing });
        setFolderInput(listing.path ?? '');
      },
      (error: unknown) => {
        if (!active) return;
        const apiError = toApiError(error);
        if (apiError?.statusCode === 409 && apiError.message.startsWith('Several agents are online')) {
          setState({ name: 'choose-agent' });
          return;
        }
        const message = getErrorMessage(error, t('Could not list the folder'));
        setState({ name: 'error', message, offline: /no agent is online|offline|not approved|did not respond/i.test(message) });
      },
    );
    return () => {
      active = false;
    };
  }, [open, agentId, folder, pathType, reload]);

  const listing = state.name === 'loaded' ? state.listing : null;
  const goTo = (next: string) => {
    setFolder(next);
    setReload((value) => value + 1);
  };
  const choose = (value: string) => {
    if (!value.trim()) return;
    onPick(value.trim());
    onClose();
  };

  const selectEntry = (entry: FileEntry) => {
    // Saving over an existing file: its name is taken, the folder stays the one shown.
    if (saving && entry.kind === 'file') setFileName(entry.name);
    if (entry.kind === 'file' || pathType === 'folder') setPath(entry.path);
  };
  const openEntry = (entry: FileEntry) => {
    if (entry.kind === 'file') choose(entry.path);
    else goTo(entry.path);
  };

  return (
    <Modal
      open={open}
      title={
        saving
          ? t('Choose where to save the file on the agent machine')
          : pathType === 'file'
            ? t('Choose a file on the agent machine')
            : t('Choose a folder on the agent machine')
      }
      width={680}
      onCancel={onClose}
      destroyOnHidden
      footer={
        <div className="flex items-center gap-2">
          <Input
            value={path}
            placeholder={pathType === 'file' ? 'C:\\Reports\\invoice.xlsx' : 'C:\\Reports'}
            prefix={pathType === 'file' ? <FileOutlined style={{ color: palette.textSubtle }} /> : <FolderOutlined style={{ color: palette.textSubtle }} />}
            onChange={(event) => setPath(event.target.value)}
            onPressEnter={() => choose(path)}
          />
          {pathType === 'folder' && listing?.path && (
            <Button onClick={() => choose(listing.path!)}>{t('Use current folder')}</Button>
          )}
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button type="primary" disabled={path.trim() === ''} onClick={() => choose(path)}>
            {t('Use this path')}
          </Button>
        </div>
      }
    >
      {state.name === 'choose-agent' ? (
        <div className="py-2">
          <div style={{ color: palette.textMuted, marginBottom: 8 }}>{t('Several agents are online. Choose the one whose disk you want to browse:')}</div>
          <Select
            className="w-full"
            placeholder={t('Agent')}
            value={agentId}
            onChange={setAgentId}
            options={online.map((agent) => ({ value: agent.id, label: `${agent.name}${agent.machineName ? ` (${agent.machineName})` : ''}` }))}
          />
        </div>
      ) : (
        <>
          <div className="mb-3 flex items-center gap-2">
            <Tooltip title={t('Drives')}>
              <Button icon={<DatabaseOutlined />} aria-label={t('Drives')} onClick={() => goTo('')} />
            </Tooltip>
            <Tooltip title={t('Up one folder')}>
              <Button
                icon={<ArrowUpOutlined />}
                aria-label={t('Up one folder')}
                disabled={!listing?.path}
                onClick={() => goTo(listing?.parent ?? '')}
              />
            </Tooltip>
            <Input
              value={folderInput}
              placeholder={t('Drives')}
              onChange={(event) => setFolderInput(event.target.value)}
              onPressEnter={() => goTo(folderInput.trim())}
            />
            <Tooltip title={t('Refresh')}>
              <Button icon={<ReloadOutlined />} aria-label={t('Refresh')} onClick={() => setReload((value) => value + 1)} disabled={state.name === 'loading'} />
            </Tooltip>
          </div>
          {state.name === 'error' && (
            <Alert
              type={state.offline ? 'info' : 'warning'}
              showIcon
              className="mb-3"
              message={state.message}
              description={state.offline ? (pathType === 'file' ? t('Enter the file path below instead.') : t('Enter the folder path below instead.')) : undefined}
              action={
                !state.offline && folder ? (
                  <Button size="small" onClick={() => goTo('')}>
                    {t('Show drives')}
                  </Button>
                ) : undefined
              }
            />
          )}
          {state.name === 'loading' && (
            <div className="flex justify-center py-16">
              <Spin />
            </div>
          )}
          {listing && (
            <div className="-mx-1 h-80 overflow-y-auto rounded-lg border border-solid" style={{ borderColor: palette.border }}>
              {listing.entries.length === 0 ? (
                <Empty className="py-12" image={Empty.PRESENTED_IMAGE_SIMPLE} description={pathType === 'folder' ? t('No subfolders') : t('This folder is empty')} />
              ) : (
                listing.entries.map((entry) => {
                  const selected = entry.path === path.trim();
                  return (
                    <button
                      key={entry.path}
                      type="button"
                      title={entry.path}
                      onClick={() => selectEntry(entry)}
                      onDoubleClick={() => openEntry(entry)}
                      className="flex w-full cursor-pointer items-center gap-3 border-0 px-3 py-1.5 text-left select-none hover:bg-gray-100"
                      style={{ background: selected ? palette.primarySoft : 'transparent' }}
                    >
                      <EntryIcon kind={entry.kind} />
                      <span className="min-w-0 flex-1 truncate" style={{ color: palette.textStrong }}>
                        {entry.name}
                      </span>
                      {entry.kind === 'file' && typeof entry.size === 'number' && (
                        <span style={{ color: palette.textSubtle, fontSize: 12 }}>{formatSize(entry.size)}</span>
                      )}
                      {entry.modified && (
                        <span className="w-32 text-right" style={{ color: palette.textSubtle, fontSize: 12 }}>
                          {new Date(entry.modified).toLocaleString(getLocale(), { dateStyle: 'short', timeStyle: 'short' })}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          )}
          {listing?.truncated && (
            <div className="mt-2" style={{ color: palette.textMuted, fontSize: 12 }}>
              {t('Only the first entries are shown. Type the path if yours is not listed.')}
            </div>
          )}
          {saving && (
            <div className="mt-3 flex items-center gap-2">
              <span className="shrink-0" style={{ color: palette.textMuted }}>
                {t('File name')}
              </span>
              <Input
                value={fileName}
                placeholder={t('New file name, e.g. report.png')}
                aria-label={t('File name')}
                onChange={(event) => setFileName(event.target.value)}
                onPressEnter={() => choose(path)}
              />
            </div>
          )}
          <div className="mt-2" style={{ color: palette.textSubtle, fontSize: 12 }}>
            {saving
              ? t('Open the folder and type a file name; the file is created when the task runs. Click an existing file to replace it.')
              : pathType === 'file'
                ? t('Double-click a folder to open it, or a file to use it.')
                : t('Double-click a folder to open it.')}
          </div>
        </>
      )}
    </Modal>
  );
}
