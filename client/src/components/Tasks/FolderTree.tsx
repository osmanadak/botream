import { useState } from 'react';
import { App, Button, Dropdown, Tooltip, type MenuProps } from 'antd';
import {
  AppstoreOutlined,
  DeleteOutlined,
  DownOutlined,
  EditOutlined,
  FolderAddOutlined,
  FolderOpenOutlined,
  FolderOutlined,
  MoreOutlined,
  RightOutlined,
} from '@ant-design/icons';
import type { FolderDto } from '@botream/shared';
import { useFolderMutations } from '@/hooks/useTasks';
import { palette } from '@/theme/themeConfig';
import { getLocale, t } from '@/i18n';
import { getErrorMessage } from '@/utils/apiError';
import { NameDialog, type NameDialogConfig } from './NameDialog';

/** `all` = every task (with or without a folder), number = a folder. */
export type FolderSelection = 'all' | number;

interface FolderTreeProps {
  folders: FolderDto[];
  totalTasks: number | undefined;
  selected: FolderSelection;
  onSelect: (selection: FolderSelection) => void;
}

const INDENT = 16;

export function FolderTree({ folders, totalTasks, selected, onSelect }: FolderTreeProps) {
  const { message, modal } = App.useApp();
  const { create, update, remove } = useFolderMutations();
  const [dialog, setDialog] = useState<NameDialogConfig | null>(null);
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const selectedFolder = typeof selected === 'number' ? folders.find((folder) => folder.id === selected) : undefined;

  const createFolder = (parentFolderId: number | null) =>
    setDialog({
      title: parentFolderId
        ? t('New folder in {name}', { name: folders.find((folder) => folder.id === parentFolderId)?.name ?? t('folder') })
        : t('New folder'),
      okText: t('Create'),
      onSubmit: async (name) => {
        const folder = await create.mutateAsync({ name, parentFolderId });
        if (parentFolderId) setCollapsed((current) => new Set([...current].filter((id) => id !== parentFolderId)));
        onSelect(folder.id);
      },
    });

  const renameFolder = (folder: FolderDto) =>
    setDialog({
      title: t('Rename folder'),
      okText: t('Rename'),
      initialValue: folder.name,
      onSubmit: async (name) => {
        await update.mutateAsync({ id: folder.id, request: { name } });
      },
    });

  const deleteFolder = (folder: FolderDto) =>
    modal.confirm({
      title: t('Delete “{name}”?', { name: folder.name }),
      okText: t('Delete'),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await remove.mutateAsync(folder.id);
          if (selected === folder.id) onSelect('all');
        } catch (error) {
          message.error(getErrorMessage(error));
        }
      },
    });

  const folderMenu = (folder: FolderDto): MenuProps => {
    const isEmpty = folder.taskCount === 0 && folder.subFolderCount === 0;
    return {
      items: [
        { key: 'sub', icon: <FolderAddOutlined />, label: t('New subfolder'), onClick: () => createFolder(folder.id) },
        { key: 'rename', icon: <EditOutlined />, label: t('Rename'), onClick: () => renameFolder(folder) },
        { type: 'divider' },
        {
          key: 'delete',
          icon: <DeleteOutlined />,
          danger: true,
          disabled: !isEmpty,
          label: isEmpty ? t('Delete') : <Tooltip title={t('Move or delete its tasks and subfolders first')}>{t('Delete (not empty)')}</Tooltip>,
          onClick: () => deleteFolder(folder),
        },
      ],
      onClick: ({ domEvent }) => domEvent.stopPropagation(),
    };
  };

  const rowStyle = (isSelected: boolean) => ({
    background: isSelected ? palette.primarySoft : undefined,
    color: isSelected ? palette.primary : palette.text,
    fontWeight: isSelected ? 600 : 400,
  });

  const renderLevel = (parentId: number | null, depth: number) =>
    folders
      .filter((folder) => folder.parentFolderId === parentId)
      .map((folder) => {
        const isSelected = selected === folder.id;
        const hasChildren = folder.subFolderCount > 0;
        const isOpen = hasChildren && !collapsed.has(folder.id);
        return (
          <div key={folder.id}>
            <Dropdown trigger={['contextMenu']} menu={folderMenu(folder)}>
              <div
                role="button"
                tabIndex={0}
                onClick={() => onSelect(folder.id)}
                onKeyDown={(event) => event.key === 'Enter' && onSelect(folder.id)}
                className="group flex h-9 cursor-pointer items-center gap-2 rounded-lg pr-1 hover:bg-gray-50"
                style={{ paddingLeft: 8 + depth * INDENT, ...rowStyle(isSelected) }}
              >
                <span
                  className="flex w-4 shrink-0 items-center justify-center"
                  style={{ color: palette.textSubtle, fontSize: 10 }}
                  onClick={(event) => {
                    if (!hasChildren) return;
                    event.stopPropagation();
                    setCollapsed((current) => {
                      const next = new Set(current);
                      if (next.has(folder.id)) next.delete(folder.id);
                      else next.add(folder.id);
                      return next;
                    });
                  }}
                >
                  {hasChildren && (isOpen ? <DownOutlined /> : <RightOutlined />)}
                </span>
                {isSelected ? <FolderOpenOutlined /> : <FolderOutlined style={{ color: palette.textMuted }} />}
                <span className="min-w-0 flex-1 truncate">{folder.name}</span>
                <span className="group-hover:hidden" style={{ color: palette.textSubtle, fontSize: 12, fontWeight: 400 }}>
                  {folder.taskCount || ''}
                </span>
                <Tooltip title={t('New subfolder')}>
                  <Button
                    size="small"
                    type="text"
                    icon={<FolderAddOutlined />}
                    aria-label={t('New subfolder in {name}', { name: folder.name })}
                    className="hidden group-hover:inline-flex"
                    onClick={(event) => {
                      event.stopPropagation();
                      createFolder(folder.id);
                    }}
                  />
                </Tooltip>
                <Dropdown trigger={['click']} menu={folderMenu(folder)} placement="bottomRight">
                  <Button
                    size="small"
                    type="text"
                    icon={<MoreOutlined />}
                    aria-label={t('Actions for {name}', { name: folder.name })}
                    className="hidden group-hover:inline-flex"
                    onClick={(event) => event.stopPropagation()}
                  />
                </Dropdown>
              </div>
            </Dropdown>
            {isOpen && renderLevel(folder.id, depth + 1)}
          </div>
        );
      });

  return (
    <div>
      <div
        role="button"
        tabIndex={0}
        onClick={() => onSelect('all')}
        onKeyDown={(event) => event.key === 'Enter' && onSelect('all')}
        className="flex h-9 cursor-pointer items-center gap-2 rounded-lg px-2 hover:bg-gray-50"
        style={rowStyle(selected === 'all')}
      >
        <AppstoreOutlined />
        <span className="flex-1">{t('All tasks')}</span>
        <span style={{ color: palette.textSubtle, fontSize: 12, fontWeight: 400 }}>{totalTasks ?? ''}</span>
      </div>

      <div className="mt-4 mb-1 flex items-center justify-between px-2">
        <span style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.06em', color: palette.textSubtle }}>{t('Folders').toLocaleUpperCase(getLocale())}</span>
        <Tooltip title={selectedFolder ? t('New folder in {name}', { name: selectedFolder.name }) : t('New folder')}>
          <Button
            size="small"
            type="text"
            icon={<FolderAddOutlined />}
            // Inside the selected folder, so folders can be nested to any depth.
            onClick={() => createFolder(selectedFolder?.id ?? null)}
            aria-label={t('New folder')}
          />
        </Tooltip>
      </div>

      {folders.length > 0 ? (
        renderLevel(null, 0)
      ) : (
        <button
          type="button"
          onClick={() => createFolder(null)}
          className="mt-1 flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg px-3 py-3"
          style={{ border: `1px dashed #d0d5dd`, background: 'transparent', color: palette.textMuted, fontSize: 13 }}
        >
          <FolderAddOutlined /> {t('Create your first folder')}
        </button>
      )}

      <NameDialog config={dialog} onClose={() => setDialog(null)} />
    </div>
  );
}
